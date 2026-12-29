import type { Page } from "playwright-core";
import { build } from "esbuild";
import { isSrgbSdr } from "../src/narration/colorSpaces.ts";
import { pictureTrack, type FrameRequest } from "../src/narration/delivery.ts";
import { toFrame } from "../src/narration/frames.ts";
import type { Studio } from "../src/narration/timeline";
import { builtins, ids } from "../src/plugins/catalog.ts";

// These render entries do not register onFrame handlers. New render plugins
// must run in the regular editor until their frame contributions are known.
const renderPlugins = new Set<string>([
  ids.videoTracks, ids.code, ids.three, ids.math, ids.video, ids.color, ids.effects,
]);

let runtime: Promise<string> | undefined;

/** Keep the page independent of the editor's dev-server module graph. */
async function documentSource() {
  const result = await build({
    entryPoints: ["editor/narration/gpuExport.ts"], bundle: true, write: false,
    format: "iife", globalName: "ScenotionGpu", minify: true, target: "es2022",
  });
  const script = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><meta charset="utf-8"><body data-render="running">
<script type="module">
  ${script}
  ScenotionGpu.run().catch(error => {
    console.warn("Deferring WebGPU export to the editor", error);
    document.body.dataset.render = "deferred";
  });
</script></body>`;
}

/** Load only the layer compositor when the requested range needs no editor services. */
export async function prepareGpuPage(
  page: Page, url: string, snapshot: Studio, request: FrameRequest,
): Promise<boolean> {
  const { options, end, managedOutput } = request;
  if (!request.gpuLayers || !request.rgb48 || !managedOutput || !isSrgbSdr(managedOutput) ||
      !options || end === undefined || request.review || request.previewCache || request.cacheTransport ||
      request.cacheIntra || request.cacheStep || request.cacheWebGL || request.useStage ||
      request.webCodecs || request.nativeGraphics) return false;
  const enabled = snapshot.plugins?.enabled;
  if (!enabled?.includes(ids.color) || !enabled.includes(ids.hardware) || enabled.some(id => {
    const plugin = builtins.find(p => p.id === id);
    return !plugin || (plugin.entries?.render && !renderPlugins.has(id));
  })) return false;

  const params = new URL(url).searchParams;
  const locale = params.get("locale");
  if (!locale || !Object.hasOwn(snapshot.tracks, locale) || snapshot.tracks[locale].locale !== locale ||
      params.get("revision") !== snapshot.revision || params.has("cover")) return false;
  const track = pictureTrack(snapshot.tracks[locale], request);
  const { settings } = track;
  const decoder = settings?.codecs?.exportDecoder;
  if (!settings || settings.retime !== "sample" || !["nearest", "bilinear"].includes(settings.filter) ||
      (decoder && decoder !== "browser" && decoder !== "cpu") || !/^#[0-9a-f]{6}$/i.test(settings.background) ||
      (settings.lut && settings.lut !== "none" && settings.lutMix !== 0) ||
      track.implicitScenes || !track.video?.length || track.videoMaster ||
      track.timelineGrade?.some(n => !n.disabled && n.mix !== 0)) return false;

  const { fps } = options;
  const first = Math.max(0, toFrame(request.start, fps));
  const last = Math.max(first, toFrame(end, fps) - 1);
  if (track.captions && track.captionTrackVisible &&
      track.cues.some(c => c.start <= last / fps && c.end > first / fps)) return false;
  // During an audio tail the picture holds its last frame, but captions keep advancing.
  const hold = Math.max(0, toFrame(track.pictureEnd, fps) - 1);
  const start = Math.min(first, hold) / fps + 1e-8;
  const stop = Math.min(last, hold) / fps + 1e-8;
  if (track.transitions.some(t => t.kind === "video" && t.start <= stop && t.end > start)) return false;
  const assets = new Map(snapshot.videos.map(a => [a.file, a]));
  let visible = false;
  for (const item of track.video) {
    const { clip } = item;
    if (item.hidden || item.start > stop || item.end <= start ||
        (clip.graphic && !clip.graphic.text[locale])) continue;
    const asset = assets.get(clip.source);
    if (!asset?.fps || !asset.width || !asset.height || asset.offline || asset.audioOnly || asset.direct ||
        !asset.file.endsWith(".mp4") || clip.graphic || track.videoTracks?.[clip.lane ?? 0]?.transform ||
        clip.grade?.some(n => !n.disabled && n.mix !== 0)) return false;
    visible = true;
  }
  if (!visible) return false;

  const html = await (runtime ??= documentSource()).catch(() => {
    runtime = undefined;
    return undefined;
  });
  if (!html) return false;
  const videos = snapshot.videos.map(({ file, duration, width, height, fps, offline, direct,
    colorTags, primaries, transfer, colorMatrix }) => ({
    file, duration, width, height, fps, offline, direct, colorTags, primaries, transfer, colorMatrix,
  }));
  await page.addInitScript(({ address, layers }) => {
    if (window === window.top && location.href === address)
      Object.assign(window, { __scenotionLayers: layers });
  }, { address: url, layers: { track, project: snapshot.script.project, videos } });
  // Remove interception immediately so frame uploads don't go through DevTools.
  await page.route(url, async route => {
    const req = route.request();
    if (!req.isNavigationRequest() || req.method() !== "GET" || req.frame() !== page.mainFrame())
      return route.fallback();
    await route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
  }, { times: 1 });
  return true;
}
