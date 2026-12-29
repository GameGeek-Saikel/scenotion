import type { Browser } from "playwright-core";
import path from "node:path";
import { videoLabel } from "../src/narration/delivery.ts";
import { automaticAv1, encoderName, projectGpus } from "../src/narration/encoding.ts";
import { av1Candidates } from "./av1.ts";
import { hardwareInfo, softwareInfo } from "./codecs.ts";
import { fastExportPlan } from "../src/narration/fastExport.ts";
import { defaultManagement, isSrgbSdr, workingProfile } from "../src/narration/colorSpaces.ts";
import { ids } from "../src/plugins/catalog.ts";
import type { Studio, Timeline } from "../src/narration/timeline";
import { mkdir } from "node:fs/promises";
import {
  planNativeVideo, directVideo, decodeNativeSpan, timelineGraph, verifyNativeVideo, type Span, type NativeSpan,
} from "./nativeVideo.ts";
import { createPassCache, PassCacheError, type PassCache } from "./passCache.ts";
import type { Encoding, FrameRequest, FrameTiming, RenderJob } from "../src/narration/delivery";
import { frameRange, toFrame } from "../src/narration/frames.ts";
import { RenderInterrupted, renderPage, renderUrl } from "./renderPage.ts";
import { FrameMeter, FrameSequence } from "./renderProgress.ts";
import { PixelUnpacker } from "./pixelDelta.ts";
import { createVideoEncoder } from "./videoExport.ts";
import { checkCancellation, markRender, RenderCancelled } from "./renderQueue.ts";

/** Avoid retaining two full frames on small previews or very large custom canvases. */
export function deltaSize(size: { width: number; height: number }, scale: number, setting?: string) {
  const width = Math.floor(size.width * scale);
  const height = Math.floor(size.height * scale);
  const area = width * height;
  if (setting === "0" || area > 8192 * 4320 || (setting !== "1" && area < 1920 * 1080)) return;
  return { width, height };
}

function canRetryAv1(error: unknown) {
  if (error instanceof RenderCancelled || /disk full|no space left|ENOSPC|EACCES|stale revision|source decode|missing media/i.test(String(error)))
    return false;
  // A new encoder cannot fix the composition, a missing asset or a failed render page.
  return /encoder unavailable|unsupported encoder setting|error (?:opening|initializing) encoder|libsvtav1|svt\[error\]|error parsing option|av1_(?:amf|qsv|nvenc|vaapi)|hwupload|device creation failed|FFmpeg (?:stopped|timed out)|EPIPE|AV1 output failed/i.test(String(error));
}

export async function renderFrames(
  browser: Browser | (() => Promise<Browser>), port: number, job: RenderJob, snapshot: Studio, o: Encoding, file: string,
  request: FrameRequest, draft: boolean, report: (fraction: number) => void, pixels: number,
  track?: Timeline,
) {
  const getBrowser = typeof browser === "function" ? browser : async () => browser;
  const settings = snapshot.tracks[job.locale!].settings ?? snapshot.script.settings;
  const hardware = !!snapshot.plugins?.enabled.includes(ids.hardware);
  const autoAv1 = automaticAv1(job.options ?? o);
  const webCodecs = !job.videoFallback && fastExportPlan(o, settings, hardware);
  if (webCodecs) {
    // Keep a partial bitstream isolated. A fallback starts this part again from its first frame.
    const fastFile = path.join(path.dirname(file), "browser." + o.container);
    job.videoEncoder = "WebCodecs · " + videoLabel[o.codec];
    let active: Browser | undefined;
    try {
      active = await getBrowser();
      await renderStream(getBrowser, port, job, snapshot, o, fastFile, {
        ...request, webCodecs, managedOutput: undefined, rgba: undefined,
      }, draft, report, pixels);
      return fastFile;
    } catch (error) {
      checkCancellation(job);
      if (error instanceof RenderCancelled || (!autoAv1 && !active?.isConnected()) ||
          /disk full|no space left|ENOSPC|EACCES|stale revision/i.test(String(error))) throw error;
      job.videoFallback = (error instanceof Error ? error.message : String(error)).slice(-320);
      job.warnings.push("WebCodecs → FFmpeg · " + job.videoFallback);
      job.time = request.start;
      delete job.preview;
    }
  }
  if (!autoAv1)
    return renderLocal(getBrowser, port, job, snapshot, o, file, request, draft, report, pixels, track);

  const allowed = projectGpus(settings?.codecs);
  const info = hardware && allowed?.length !== 0
    ? await hardwareInfo().catch(() => softwareInfo()) : await softwareInfo();
  const plans = av1Candidates(o, info.outputs, pixels, allowed);
  if (!plans.length) throw Error(o.tuning?.bitDepth === 10 ? "No verified 10-bit AV1 encoder" : "AV1 encoder unavailable");
  for (const [index, plan] of plans.entries()) {
    checkCancellation(job);
    const dir = path.join(path.dirname(file), "av1-" + index);
    await mkdir(dir);
    try {
      // Enable native timeline scheduling for a local fallback without modifying the saved preset.
      return await renderLocal(getBrowser, port, job, snapshot, { ...plan, exportMode: "advanced" },
        path.join(dir, path.basename(file)), request, draft, report, pixels, track);
    } catch (error) {
      checkCancellation(job);
      if (!plans[index + 1] || !canRetryAv1(error)) throw error;
      job.warnings.push(encoderName(plan.encoder, "av1") + " → " +
        encoderName(plans[index + 1].encoder, "av1") + " · " + String(error).slice(-320));
      job.time = request.start;
      delete job.preview;
    }
  }
  throw Error("AV1 encoder unavailable");
}

/** Avoid replacing native splices, a GPU-only layer pass, or a second resize.
 * The shader only implements the encoder's 8-bit sRGB/BT.709 output pair.
 */
export function gpuYuvSize(request: FrameRequest, o: Encoding, graphicsOnly: boolean) {
  const size = request.rgb48;
  if (!size || size.width % 8 || size.height % 2 || !request.gpuDelta || !request.srgbComposition ||
      !request.managedOutput || !isSrgbSdr(request.managedOutput) ||
      !o.managedOutput || !isSrgbSdr(o.managedOutput) || o.codec !== "av1" || o.encoder !== "svt" ||
      o.tuning?.bitDepth === 10 || o.tuning?.profile === "main10" || o.tuning?.rateControl === "lossless" ||
      (o.scale !== 1 && o.outputFilter && o.outputFilter !== "native")) return;
  if (o.retime === "flow" || o.filter === "bicubic" || graphicsOnly) return size;
}

async function renderLocal(
  getBrowser: () => Promise<Browser>, port: number, job: RenderJob, snapshot: Studio, o: Encoding,
  file: string, request: FrameRequest, draft: boolean, report: (fraction: number) => void, pixels: number,
  track?: Timeline,
) {
  const settings = snapshot.tracks[job.locale!].settings ?? snapshot.script.settings;
  const hardware = !!snapshot.plugins?.enabled.includes(ids.hardware);
  job.videoEncoder = "FFmpeg · " + encoderName(o.encoder, o.codec);
  if (o.exportMode === "advanced" && track?.video && !track.implicitScenes &&
      request.managedOutput && request.options && !request.useStage && request.end !== undefined)
    request = { ...request, compositeSequence: true,
      srgbComposition: process.env.SCENOTION_SRGB_COMPOSITION !== "0" && isSrgbSdr(request.managedOutput) &&
        isSrgbSdr(workingProfile(settings?.management ?? defaultManagement)),
    };
  // Each RGB48 delta retains the preceding frame. Bound it to a 4K surface and whole 32-bit words.
  if (hardware && !projectGpus(settings?.codecs) && request.managedOutput && settings && request.options) {
    const width = Math.floor(settings.width * request.options.scale);
    const height = Math.floor(settings.height * request.options.scale);
    if (width % 2 === 0 && width * height <= 4096 * 2160)
      request = { ...request, rgb48: { width, height } };
  }
  const spans = track && !draft ? await planNativeVideo(snapshot, track, request, o, job) : undefined;
  markRender(job, "routeReady");
  if (request.compositeSequence && request.rgb48) {
    request.gpuDelta = process.env.SCENOTION_GPU_DELTA !== "0";
    request.gpuLayers = request.gpuDelta && process.env.SCENOTION_GPU_LAYERS !== "0";
  }
  const passes = o.tuning?.multipass === "twopass" ? [1, 2] as const : [undefined];
  const full = spans && spans.length <= 8 && spans.every((s): s is NativeSpan => !!s.source);
  if (spans && !full && !request.managedOutput && settings)
    request = { ...request, rgba: { width: settings.width, height: settings.height } };
  const raw = request.rgb48 ?? request.rgba;
  async function run(target: string, segments?: Span[], input = request) {
    const size = raw ? raw.width * raw.height * (input.yuv420 ? 1.5 : input.rgb48 ? 6 : 4) : pixels * 6;
    const estimate = segments
      ? segments.reduce((sum, span) => sum + (span.source ? 0 : span.end - span.start), 0)
      : request.end === undefined ? undefined : frameRange(request.start, request.end, o.fps).count;
    const cache = passes.length === 2
      ? await createPassCache(target, estimate, size, settings?.cacheMB) : undefined;
    if (cache) markRender(job, "passCache");
    try {
      for (const pass of passes) {
        const use = pass === 2 && !await cache?.finish() ? undefined : cache;
        await renderStream(getBrowser, port, job, snapshot, o, target, input, draft,
          value => report(((pass ?? 1) - 1 + value) / passes.length), pixels, pass, segments, use);
      }
    } finally {
      await cache?.close();
    }
  }
  if (spans && (full || raw)) {
    // Isolate partial files and pass logs from a retry through the compositor.
    const dir = path.join(path.dirname(file), "timeline");
    await mkdir(dir);
    const target = path.join(dir, path.basename(file));
    try {
      if (full) {
        const count = spans.at(-1)!.end - spans[0].start;
        const overlayFrames = (frames: number) => spans.reduce((sum, span) => sum + (span.overlay
          ? Math.max(0, Math.min(span.end, spans[0].start + frames) - span.start) : 0), 0);
        for (const pass of passes) {
          const started = performance.now();
          job.renderStats = undefined;
          await directVideo(target, spans, o, pixels, job, (frames, nativePixelFormat) => {
            const fps = frames * 1000 / Math.max(1, performance.now() - started);
            job.renderStats = {
              pass, frames, nativeFrames: frames, nativePixelFormat, totalFrames: count, bytesPerFrame: 0, averageWriteMs: 0,
              nativeOverlayFrames: overlayFrames(frames) || undefined,
              fps: Math.round(fps * 100) / 100, secondsLeft: fps ? Math.ceil((count - frames) / fps) : undefined,
            };
            job.time = (spans[0].start + Math.max(0, frames - 1)) / o.fps;
            report(.05 + .87 * (((pass ?? 1) - 1 + frames / count) / passes.length));
          }, pass);
        }
      } else await run(target, spans);
      return target;
    } catch (error) {
      checkCancellation(job);
      if (error instanceof RenderCancelled || /disk full|no space left|ENOSPC|EACCES|stale revision/i.test(String(error)) ||
          (o.codec === "av1" && canRetryAv1(error)))
        throw error;
      job.warnings.push("FFmpeg → compositor · " + String(error).slice(-320));
      job.time = request.start;
      delete job.preview;
    }
  }
  const size = !spans && !draft && process.env.SCENOTION_GPU_YUV !== "0" &&
    gpuYuvSize(request, o, !!track?.video?.every(item => !item.clip.source.endsWith(".mp4")));
  if (size) {
    // A failed device can leave both a partial bitstream and pass logs. Retry
    // through the original RGB48 pipeline in a separate directory.
    const dir = path.join(path.dirname(file), "gpu-yuv");
    await mkdir(dir, { recursive: true });
    const target = path.join(dir, path.basename(file));
    try {
      await run(target, undefined, { ...request, yuv420: size, rgb48: undefined, gpuLayers: process.env.SCENOTION_GPU_LAYERS !== "0" });
      return target;
    } catch (error) {
      checkCancellation(job);
      if (!String(error).includes("WebGPU YUV420:")) throw error;
      job.warnings.push("WebGPU YUV420 → RGB48 · " + String(error).slice(-320));
      job.time = request.start;
      delete job.preview;
    }
  }
  await run(file);
  return file;
}

/** Exactly one encoder per pass, including cuts between decoded and composited frames. */
async function renderStream(
  getBrowser: () => Promise<Browser>, port: number, job: RenderJob, snapshot: Studio, o: Encoding, file: string,
  request: FrameRequest, draft: boolean, report: (fraction: number) => void, pixels: number, pass?: 1 | 2,
  spans?: Span[], cache?: PassCache,
) {
  checkCancellation(job);
  const url = renderUrl(port, snapshot, job.locale!, job.id, draft);
  const limit = request.end ?? job.options?.scenes.at(-1)?.end;
  // Bound the number of simultaneous decoders. Longer edits stream one clip at a time.
  const splice = spans && spans.length <= 8
    ? { ...timelineGraph(spans, o), cancelled: () => !!job.cancelRequested } : undefined;
  const encoder = await createVideoEncoder(file, o, pixels, request, pass, splice);
  markRender(job, "encoderPlan");
  const sequence = new FrameSequence(request);
  const unpacker = request.yuv420 ? new PixelUnpacker(request.yuv420, 1.5) :
    request.rgb48 ? new PixelUnpacker(request.rgb48, 6) : request.rgba && new PixelUnpacker(request.rgba);
  const meter = new FrameMeter(request.start, limit, pass);
  job.renderStats = undefined;
  const batch = request.webCodecs ? 0 : Number(process.env.SCENOTION_RENDER_BATCH_FRAMES);
  let retries = 0;
  let success = false;
  let browserFrames = 0, nativeFrames = 0, reusedFrames = 0, nativeOverlayFrames = 0;
  let cursor = 0;
  function current() {
    if (!spans) return;
    const frame = toFrame(sequence.position, o.fps);
    while (spans[cursor] && spans[cursor].end <= frame) cursor++;
    return spans[cursor];
  }

  async function send(
    kind: "browser" | "native" | "reuse", bytes: Buffer, fps: number, frame: number,
    preview?: string, timing?: FrameTiming, count = 1,
  ) {
    checkCancellation(job);
    const started = performance.now();
    const span = current();
    if (spans && (!span || frame >= span.end || !!span.source !== (kind === "native")))
      throw Error("Unexpected frame in native timeline");
    const first = !browserFrames && !nativeFrames && !reusedFrames;
    if (first) markRender(job, "firstInput");
    await sequence.append(fps, frame, async () => {
      if (splice && kind === "native") return;
      if (pass === 1 && cache && kind === "browser") await cache.add(bytes, fps, frame);
      const pixels = kind === "native" ? bytes : unpacker?.decode(bytes, frame) ?? bytes;
      await encoder.write(pixels, fps);
    }, count);
    if (first) markRender(job, "firstWrite");
    if (job.timings && sequence.complete) markRender(job, "lastWrite");
    if (kind === "browser") browserFrames++;
    else if (kind === "native") {
      nativeFrames += count;
      if (span?.source && span.overlay) nativeOverlayFrames += count;
    }
    else reusedFrames++;
    const now = performance.now();
    job.renderStats = {
      ...meter.record(now, fps, kind === "browser" ? bytes.length : 0, now - started, timing, count),
      ...(browserFrames && { browserFrames }), ...(nativeFrames && { nativeFrames }), ...(reusedFrames && { reusedFrames }),
      ...(request.yuv420 && browserFrames && { gpuYuvFrames: browserFrames }),
      ...(nativeOverlayFrames && { nativeOverlayFrames }),
    };
    job.time = (frame + count - 1) / fps;
    if (preview) job.preview = preview;
    if (limit && limit > request.start)
      report(.05 + .87 * Math.min(1, Math.max(0, job.time - request.start) / (limit - request.start)));
  }
  async function nativeRuns() {
    for (let span = current(); span?.source; span = current()) {
      if (splice) {
        await send("native", Buffer.alloc(0), o.fps, span.start, undefined, undefined, span.end - span.start);
        continue;
      }
      await decodeNativeSpan(span, o.fps, (request.rgb48 ?? request.rgba)!, !!request.rgb48, job,
        (bytes, frame) => send("native", bytes, o.fps, frame));
    }
  }

  try {
    if (cache && pass === 2) {
      try {
        await cache.replay(async (bytes, fps, frame) => {
          if (current()?.source) await nativeRuns();
          await send("reuse", bytes, fps, frame);
        });
        if (current()?.source) await nativeRuns();
        if (request.end !== undefined && !sequence.complete) throw new PassCacheError("Incomplete cache");
        checkCancellation(job);
        success = true;
        return;
      } catch (error) {
        if (!(error instanceof PassCacheError)) throw error;
        // Resume from the first missing packet. A new page begins with a full frame.
        job.warnings.push("Pass cache → compositor · " + error.message);
      }
    }
    do {
      checkCancellation(job);
      if (current()?.source) await nativeRuns();
      if (sequence.complete) break;
      const range = sequence.range(Number.isSafeInteger(batch) ? batch : 0);
      // A replacement page starts with a full frame. Leave more GPU memory
      // for the source and grading buffers after an interrupted render.
      if (retries && range.yuv420) range.yuv420 = { ...range.yuv420, reducedQueue: true };
      const span = current();
      if (span) range.end = Math.min(range.end ?? Infinity, span.end / o.fps);
      const browser = await getBrowser();
      try {
        await renderPage(browser, url, range, (bytes, fps, frame, preview, timing) =>
          send("browser", bytes, fps, frame, preview, timing), snapshot);
      } catch (error) {
        if (error instanceof RenderInterrupted) checkCancellation(job);
        if (request.webCodecs || !(error instanceof RenderInterrupted) || !browser.isConnected() || !sequence.canResume || retries >= 2)
          throw error;
        job.recoveries = (job.recoveries ?? 0) + 1;
        retries++;
        continue;
      }
      if (range.end === undefined) break;
      if (sequence.position <= range.start || sequence.position < range.end - 1e-6)
        throw Error("Render ended before the requested frame range at " + sequence.position.toFixed(3) + " s");
    } while (!sequence.complete);
    checkCancellation(job);
    success = true;
  } finally {
    markRender(job, "inputClosed");
    await encoder.finish(success);
    markRender(job, "videoReady");
    if (success && spans && pass !== 1)
      await verifyNativeVideo(file, o, spans.at(-1)!.end - spans[0].start, (request.rgb48 ?? request.rgba)!);
  }
}
