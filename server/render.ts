import { defaultManagement, outputProfile } from "../src/narration/colorSpaces.ts";
import { ids, requiredForExport, pluginSignature } from "../src/plugins/catalog.ts";
import { exportDefaults, missingMediaPlugin, extendedImage } from "../src/plugins/media.ts";
import { coverOutput, coverPixels, coverShortEdge, fitsCover, sizeKey, type CoverOutput } from "../src/narration/cover.ts";
import { requirePlugins } from "./pluginPolicy.ts";
import { pluginCatalog, planFor, runServerPlugins } from "./plugins.ts";
import { audioCode } from "../src/narration/lanes.ts";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import type { Browser } from "playwright-core";
import { localeFolder, videoLanguages, type NarrationLocale } from "../src/narration/model.ts";
import { cutFor } from "../src/narration/languageCuts.ts";
import { subtitles, type Studio, type Timeline } from "../src/narration/timeline.ts";
import {
  nativeGraphics,
  audioArgs,
  allDeliveryLanguages,
  audioOutputs,
  selectedLanes,
  subtitleCodec,
  audioExt,
  clipAudio,
  deliveryTrack,
  renderParts,
  segmentCues,
  type Delivery,
  type Encoding,
  type RenderJob,
  type FrameRequest,
} from "../src/narration/delivery.ts";
import { HttpError, mix, studio } from "./storage.ts";
import { selectedEncoder, projectGpus, isSoftware } from "../src/narration/encoding.ts";
import { hardwareInfo } from "./codecs.ts";
import { containerArgs } from "./videoExport.ts";
import { deltaSize, renderFrames } from "./renderFrames.ts";
import { bindRenderSnapshot, renderPage, renderUrl } from "./renderPage.ts";
import { durationOf, encode } from "./media.ts";
import { chapterIntervals, chapterMetadata, chapterStarts } from "../src/narration/chapters.ts";
import { languageCode, subtitleFile } from "./subtitleExport.ts";
import { managed, registry } from "./projectFiles.ts";
import { deliveryMedia, outputFolder, validateDelivery } from "./delivery.ts";
import { cancelJob, checkCancellation, markRender, runBatch, stopBatch } from "./renderQueue.ts";

const jobs = new Map<string, RenderJob>();
export function isRendering(project: string) {
  return [...jobs.values()].some(job => job.project === project && job.status === "running");
}

let running = false;
export function renderJob(id: string | null) {
  const job = jobs.get(id ?? "");
  if (!job) throw new HttpError(404, "Unknown render job");
  return job;
}

export function queue(project: string) {
  return [...jobs.values()].filter((job) => job.options && job.project === project);
}

function checkExport(state: Studio, options?: Delivery) {
  const settings = state.script.settings;
  const enabled = state.plugins?.enabled;
  if (enabled && options) {
    const missing = missingMediaPlugin(options, enabled.includes(ids.hardware), enabled.includes(ids.formats));
    if (missing) requirePlugins([missing]);
  }
  requirePlugins(requiredForExport(state.plugins?.missing ?? [],
    settings?.sourceLanguage ?? videoLanguages(settings)[0], options, state.plugins?.motionPlugins, state.plugins?.transitionPlugins));
}

export async function openRenderBrowser() {
  const { chromium } = createRequire(import.meta.url)(
    "playwright-core",
  ) as typeof import("playwright-core");
  return chromium.launch({
    chromiumSandbox: true,
    args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ...(process.env.SCENOTION_SOFTWARE_CANVAS === "1" ? ["--disable-accelerated-2d-canvas"] : [])],
    ...(process.env.SCENOTION_BROWSER
      ? { executablePath: process.env.SCENOTION_BROWSER }
      : { channel: process.platform === "win32" ? "msedge" : "chrome" }),
  });
}

/** Review the live revision without publishing an export or adding a queue entry. */
export async function sampleFrames(
  state: Studio, port: number, locale: string, request: FrameRequest,
  receive: Parameters<typeof renderPage>[3],
) {
  if (running) throw new HttpError(409, "Renderer busy");
  checkExport(state);
  running = true;
  try {
    const url = renderUrl(port, state, locale, randomUUID(), true);
    const browser = await openRenderBrowser();
    try {
      await renderPage(browser, url, request, receive, state);
    } finally {
      await browser.close();
    }
  } finally {
    running = false;
  }
}

function createJob(state: Studio, options?: Delivery, id: string = randomUUID()) {
  checkExport(state, options);
  const job: RenderJob = {
    id,
    project: state.script.project,
    revision: state.revision,
    options,
    media: options && deliveryMedia(state, options),
    status: "queued",
    stage: "prepare",
    time: 0,
    progress: 0,
    files: [],
    warnings: [],
  };
  jobs.set(job.id, job);
  return job;
}

export function updateQueue(state: Studio, port: number, body: Record<string, unknown>) {
  const project = state.script.project;
  if (body.action === "add" || body.action === "update") {
    if (state.revision !== body.revision)
      throw new HttpError(409, "Project changed. Refresh and retry.");
    const options = validateDelivery(body.options, state, registry.grants[project + "/export"]);
    if (body.action === "update") {
      const job = queue(project).find((j) => j.id === body.id);
      if (!job || ["running", "waiting"].includes(job.status))
        throw new HttpError(409, "Cannot edit this job.");
      return createJob(state, options, job.id);
    }
    return createJob(state, options);
  }
  const list = queue(project);
  if (body.action === "stop") return stopBatch(list, body.attempts);
  const selected = list.find((j) => j.id === body.id);
  if (body.action === "cancel" && selected) return cancelJob(selected, body.attempt);
  if (body.action === "remove" && selected && !["running", "waiting"].includes(selected.status)) {
    jobs.delete(selected.id);
    return selected;
  }
  const next =
    body.action === "all"
      ? list.filter((j) => j.status === "queued")
      : body.action === "run" && selected && ["queued", "error", "cancelled"].includes(selected.status)
        ? [selected]
        : [];
  if (!next.length) throw new HttpError(400, "No runnable jobs.");
  if (running) throw new HttpError(409, "Renderer busy");
  void execute(next, port);
  return next[0];
}

// The existing automation API renders the configured languages immediately.
export function startRender(state: Studio, port: number, draft: boolean, options?: Delivery) {
  if (running) throw new HttpError(409, "Renderer busy");
  const job = createJob(state, options);
  job.draft = draft;
  void execute([job], port, state);
  return job;
}

async function execute(batch: RenderJob[], port: number, approved?: Studio) {
  running = true;
  try {
    await runBatch(batch, async job => {
      // Queued jobs still have to match their revision when they start.
      const state = approved ?? await studio(job.project);
      markRender(job, "snapshot");
      checkCancellation(job);
      if (state.revision !== job.revision) throw Error("Project changed. Add this task again.");
      await render(job, state, port, job.draft ?? false);
    });
  } finally {
    running = false;
  }
}

export function legacyOptions(state: Studio): Encoding {
  const settings = state.script.settings;
  const active = state.plugins?.enabled;
  return {
    video: true,
    container: "mp4",
    ...exportDefaults(settings?.codecs, active?.includes(ids.hardware) ?? true, active?.includes(ids.formats) ?? true),
    bitrate: 0,
    scale: 1,
    fps: settings?.exportFps ?? 30,
    audio: true,
    audioCodec: "aac",
    audioRate: settings?.aac ?? 192,
    sampleRate: settings?.sampleRate ?? 48000,
    channels: settings?.channels ?? 2,
    burn: true,
    sidecar: "srt",
  };
}

type Part = ReturnType<typeof renderParts>[number];
async function renderCovers(browser: Browser, port: number, job: RenderJob, state: Studio, design: CoverOutput, temp: string) {
  const entry = state.library?.entry ?? job.project;
  const params = new URLSearchParams({ cover: "export", revision: job.revision, locale: job.locale!,
    ...(managed(job.project) && { library: job.project }) });
  const pending = design.outputs.map(layout => {
    const size = coverPixels(layout, design.resolution);
    if (!fitsCover(size)) throw Error("Cover resolution exceeds the maximum pixel dimensions");
    return sizeKey(size);
  });
  const copies = new Map<string, number>();
  const outputs: string[] = [];
  const page = await browser.newPage();
  // Give each image its own timeout. Slow AVIF and JPEG XL presets scale with pixel count.
  const scale = extendedImage(design.format) ? coverShortEdge[design.resolution] / coverShortEdge["1080p"] : 1;
  let timedOut = false;
  const watchdog = setTimeout(() => {
    timedOut = true;
    void page.close().catch(() => {});
  }, 180000 * scale * scale);
  try {
    await bindRenderSnapshot(page, port, state);
    await page.addInitScript(settings => { Object.assign(window, { __scenotionCoverOptions: settings }); }, design);
    await page.exposeFunction("__scenotionCover", async (size: string, base64: string) => {
      if (timedOut || !pending.length || pending.shift() !== size || !base64 || base64.length > 200 * 1024 * 1024)
        throw Error("Unexpected cover output");
      watchdog.refresh();
      const ext = design.format === "jpeg" ? "jpg" : design.format ?? "png";
      // Different preview layouts can share an aspect ratio and produce the same output dimensions.
      const copy = (copies.get(size) ?? 0) + 1;
      copies.set(size, copy);
      const file = path.join(temp, "cover-" + size + (copy === 1 ? "" : "-" + copy) + "." + ext);
      await fs.writeFile(file, Buffer.from(base64, "base64"), { flag: "wx" });
      outputs.push(file);
    });
    await page.goto("http://localhost:" + port + "/src/projects/" + entry + "?" + params);
    await page.waitForFunction(() => document.body.dataset.render && document.body.dataset.render !== "running",
      undefined, { timeout: 0 });
    const status = await page.evaluate(() => document.body.dataset.render);
    if (status !== "done" || pending.length) throw Error(status || "Cover rendering failed");
    return outputs;
  } catch (e) {
    if (timedOut) throw Error("Cover encoding timed out: " + design.format + " " + (pending[0] ?? design.resolution));
    throw e;
  } finally {
    clearTimeout(watchdog);
    await page.close().catch(() => {});
  }
}

// Reserve a common basename for the media, covers and subtitles. Never replace a previous export.
async function publish(job: RenderJob, base: string, outputs: string[]) {
  // A later autosave belongs to the next export. These files use the original job revision.
  for (let i = 1; i <= 10000; i++) {
    const name = base + (i === 1 ? "" : " (" + i + ")");
    const destinations = outputs.map((file) => {
      const lane = /^stem-(A\d+|VO)\./.exec(path.basename(file));
      const cover = /^(cover-\d+x\d+(?:-\d+)?)\./.exec(path.basename(file));
      if (cover) return name + "-" + cover[1] + path.extname(file);
      return name + (lane ? "-" + lane[1] : "") + path.extname(file);
    });
    if (
      (await Promise.all(destinations.map((file) => fs.stat(file).catch(() => null)))).some(Boolean)
    )
      continue;
    checkCancellation(job);
    job.stage = "publish";
    for (const [index, file] of outputs.entries()) {
      if (!(await fs.stat(file)).size) throw Error("Encoder produced an empty file");
      const target = destinations[index];
      await fs.copyFile(file, target, fs.constants.COPYFILE_EXCL);
      job.files.push(target.replaceAll("\\", "/"));
    }
    return;
  }
  throw Error("Too many files with the same name.");
}

async function render(job: RenderJob, state: Studio, port: number, draft: boolean) {
  const options = job.options;
  checkExport(state, options);
  let o: Encoding = options ?? legacyOptions(state);
  if (o.video && !isSoftware(o.encoder)) {
    const selected = selectedEncoder((await hardwareInfo()).outputs, o, projectGpus(state.script.settings?.codecs));
    if (!selected) throw Error("Encoder unavailable on selected GPUs: " + o.encoder + " " + o.codec);
    o = { ...o, encoder: selected.device };
  }
  const locales =
    options && options.language !== allDeliveryLanguages
      ? [options.language]
      : videoLanguages(state.script.settings);
  const plan = planFor(await pluginCatalog(job.project));
  if (state.plugins && pluginSignature(plan) !== state.plugins.signature)
    throw Error("Plugins changed. Add this task again.");
  if (plan.active.some(p => p.id === ids.color)) {
    const { outputSpace, management = defaultManagement } = state.script.settings ?? {};
    if (o.video && !["gif","webp","mjpeg"].includes(o.codec)) {
      const managedOutput = outputProfile(management, outputSpace);
      if (managedOutput.range !== "sdr") {
        if (!management.hdr) throw Error("Enable HDR working range for PQ or HLG output");
        if (o.codec !== "hevc" && o.codec !== "prores" && o.codec !== "av1")
          throw Error("PQ and HLG require 10-bit AV1, HEVC Main 10 or ProRes");
        if (o.codec === "av1") {
          if (o.tuning?.bitDepth === 8) throw Error("PQ and HLG require 10-bit AV1");
          o = { ...o, tuning: { ...o.tuning, bitDepth: 10 } };
        }
        if (o.codec === "hevc") o = { ...o, tuning: { ...o.tuning, profile: "main10" } };
      }
      o = { ...o, managedOutput };
    }
  }
  checkCancellation(job);
  await runServerPlugins(plan.active, job.project, job.revision, locales);
  markRender(job, "plugins");
  checkCancellation(job);
  const withCovers = !draft && (options?.covers ?? o.video) && !!state.plugins?.enabled.includes(ids.cover);
  let browser: Browser | undefined;
  // A native-only export needs no browser installation or GPU canvas.
  const getBrowser = async () => {
    if (!browser?.isConnected()) {
      markRender(job, "browserStart");
      browser = await openRenderBrowser();
      markRender(job, "browserReady");
    }
    return browser;
  };
  try {
    for (const [index, locale] of locales.entries()) {
      checkCancellation(job);
      job.locale = locale;
      const original = state.tracks[locale];
      if (!original) throw Error("Video language unavailable: " + locale);
      const track = options ? deliveryTrack(original, options, cutFor(state.script, locale).originals) : original;
      const design = withCovers && coverOutput(state.script, locale, options?.coverOptions);
      const timeline = o.video || o.audio || (options?.captions && o.sidecar !== "off" && track.cues.length > 0);
      if (!timeline && !design) continue;
      if (timeline && track.video && track.audioEnd > track.pictureEnd + 0.001)
        job.warnings.push(locale + (track.pictureEnd ? " · audio-tail" : " · audio-only"));
      if (timeline) for (const clip of track.clips)
        if (clip.warnings.length) job.warnings.push([locale, clip.id, ...clip.warnings].join(" "));
      const ranges = timeline ? renderParts(track, options) : [{ start: 0 }];
      if (!ranges.length) throw Error("No visible clips in the render range.");
      const folder =
        state.library && !options?.folder
          ? state.library.exportFolder
          : !options && track.settings?.languages
            ? path.join(outputFolder(), job.project, localeFolder(locale))
            : outputFolder(options?.folder, registry.grants[job.project + "/export"]);
      await fs.mkdir(folder, { recursive: true });
      for (const [i, part] of ranges.entries()) {
        job.stage = "prepare";
        checkCancellation(job);
        const report = (progress: number) => {
          job.progress = Math.min(0.999, (index + (i + progress) / ranges.length) / locales.length);
        };
        const filename = options
          ? options.name +
            (locales.length > 1 ? "-" + locale : "") +
            (timeline && options.individual ? "-" + String(i + 1).padStart(3, "0") : "")
          : job.project + "-" + locale + "-" + job.id;
        const temp = await fs.mkdtemp(path.join(folder, ".scenotion-"));
        try {
          const outputs = timeline ? await renderPart(
            job,
            state,
            track,
            locale,
            o,
            getBrowser,
            port,
            part,
            temp,
            draft,
            report,
          ) : [];
          checkCancellation(job);
          job.stage = "finish";
          markRender(job, "mediaReady");
          if (design) {
            const fallback = extendedImage(design.format) && !state.plugins?.enabled.includes(ids.formats);
            if (fallback) job.warnings.push(locale + " · " + ids.formats + " · PNG");
            outputs.push(...await renderCovers(await getBrowser(), port, job, state, fallback ? { ...design, format: "png" } : design, temp));
            markRender(job, "coverReady");
            report(1);
          }
          checkCancellation(job);
          if (outputs.length) await publish(job, path.join(folder, filename), outputs);
          else job.warnings.push(locale + " " + filename + " no-output");
          markRender(job, "published");
        } finally {
          await fs.rm(temp, { recursive: true, force: true });
        }
      }
    }
  } finally {
    await browser?.close();
  }
}

async function renderPart(
  job: RenderJob,
  state: Studio,
  track: Timeline,
  locale: NarrationLocale,
  o: Encoding,
  getBrowser: () => Promise<Browser>,
  port: number,
  part: Part,
  temp: string,
  draft: boolean,
  report: (fraction: number) => void,
) {
  const { start, end, item } = part;
  const options = job.options;
  job.time = start;
  job.clipId = item?.clip.id ?? part.sceneId;
  job.stage = "mix";
  markRender(job, "mixStart");
  delete job.preview;
  report(0.01);
  const audioTrack = item
    ? {
        ...track,
        clips: [],
        transitions: [],
        originals: clipAudio(
          track,
          item,
          state.videos.find((a) => a.file === item.clip.source),
          { start, end: end! },
        ),
      }
    : options?.individual
      ? { ...track, clips: [], originals: [] }
      : track;
  const outputs: string[] = [];
  const length = end === undefined ? undefined : end - start;
  const mode = audioOutputs(o);
  const mixTrack = (source: Timeline) => {
    checkCancellation(job);
    const settings = source.settings && { ...source.settings, channels: o.channels };
    return mix(
      { ...state, tracks: { ...state.tracks, [locale]: { ...source, settings } } },
      locale,
      options?.individual,
      !item && options?.range && end !== undefined ? { end, directory: temp } : undefined,
    );
  };
  const streams: { file: string; title: string }[] = [];
  const stems: { file: string; title: string }[] = [];
  if (o.audio && mode.mix) {
    const file = await mixTrack(audioTrack);
    if (file) streams.push({ file, title: "Mix" });
  }
  if (o.audio && options && (mode.files || mode.tracks)) {
    for (const lane of selectedLanes(options, track.audioCount, track.narration)) {
      const file = await mixTrack({
        ...audioTrack,
        master: undefined,
        clips: audioTrack.clips.filter((c) => (c.lane ?? 0) === lane),
        originals: audioTrack.originals.filter((c) => (c.lane ?? 0) === lane),
      });
      if (file) (mode.files ? stems : streams).push({ file, title: audioCode(lane) });
    }
  }
  checkCancellation(job);
  markRender(job, "mixReady");
  // Source clips have already been rebased. A timeline mix still starts at zero.
  const filters = [
    ...(!item && options?.range
      ? ["atrim=start=" + start + ":end=" + end, "asetpts=PTS-STARTPTS"]
      : []),
    ...(o.normalize ? ["loudnorm=I=" + o.normalize + ":TP=-1.5:LRA=11"] : []),
  ];
  const offset = (o.subtitleOffset ?? 0) / 1000;
  const cues =
    track.captionTrackVisible && track.captions
      ? segmentCues(track.cues, start - offset, (end ?? Infinity) - offset)
      : [];
  let duration = length;
  if (o.video) {
    job.stage = "frames";
    const native = nativeGraphics(track, o);
    const scale = o.outputFilter && o.outputFilter !== "native" ? 1 : o.scale;
    const rgba = native && options && track.settings
      ? deltaSize(track.settings, scale, process.env.SCENOTION_RENDER_RGBA) : undefined;
    const video = await renderFrames(
      getBrowser,
      port,
      job,
      state,
      o,
      path.join(temp, "picture." + o.container),
      {
        start,
        end,
        clipId: job.clipId,
        nativeGraphics: native,
        rgba,
        useStage: process.env.SCENOTION_RENDER_STAGE === "1",
        managedOutput: native ? undefined : o.managedOutput,
        options: options && {
          fps: o.fps,
          scale,
          filter: o.filter,
          decoder: o.decoder,
          retime: o.retime,
          subtitleOffset: o.subtitleOffset,
          hidden: options.hidden,
          captions: options.captions,
          burn: o.burn,
        },
      },
      draft,
      report,
      (track.settings?.width ?? 1920) * (track.settings?.height ?? 1080) * o.scale ** 2,
      track,
    );
    checkCancellation(job);
    job.stage = "finish";
    report(0.94);
    const embed = o.embed && cues.length && subtitleCodec[o.container];
    if (streams.length || embed || stems.length || o.chapters) duration = await durationOf(video);
    markRender(job, "durationReady");
    const chapters = o.chapters ? chapterIntervals(chapterStarts(state.script, o.chapters), start, duration!) : [];
    if (o.chapters && !chapters.length) job.warnings.push(locale + " · no-chapters-in-range");
    if (streams.length || embed || chapters.length) {
      const file = path.join(temp, "mux." + o.container);
      const subtitle = path.join(temp, "embedded.srt");
      if (embed) await fs.writeFile(subtitle, subtitles(cues, "srt"));
      const metadata = path.join(temp, "chapters.ffmeta");
      if (chapters.length) await fs.writeFile(metadata, chapterMetadata(chapters));
      await encode(
        [
          "-i",
          video,
          ...streams.flatMap((s) => ["-i", s.file]),
          ...(embed ? ["-i", subtitle] : []),
          ...(chapters.length ? ["-f", "ffmetadata", "-i", metadata,
            "-map_chapters", String(1 + streams.length + Number(!!embed))] : []),
          "-map",
          "0:v",
          "-c:v",
          "copy",
          ...streams.flatMap((s, i) => [
            "-map",
            i + 1 + ":a:0",
            "-metadata:s:a:" + i,
            "title=" + s.title,
            "-metadata:s:a:" + i,
            "handler_name=" + s.title,
            "-metadata:s:a:" + i,
            "language=" + languageCode(locale),
          ]),
          ...(streams.length ? [...audioArgs(o), "-af", [...filters, "apad"].join(",")] : []),
          ...(embed
            ? [
                "-map",
                streams.length + 1 + ":s:0",
                "-c:s",
                embed,
                "-disposition:s:0",
                "0",
                "-metadata:s:s:0",
                "language=" + languageCode(locale),
              ]
            : []),
          "-t",
          String(duration),
          ...containerArgs(o),
          file,
        ],
        undefined,
        (time) => report(0.94 + 0.04 * Math.min(1, time / duration!)),
      );
      outputs.push(file);
    } else outputs.push(video);
  } else if (
    !streams.length &&
    !stems.length &&
    o.audio &&
    !options?.individual &&
    options?.language !== allDeliveryLanguages
  ) {
    throw Error("No audible clips in the selected tracks.");
  }
  const separate = o.video ? stems : [...streams, ...stems];
  for (const [i, source] of separate.entries()) {
    checkCancellation(job);
    const file = path.join(
      temp,
      (source.title === "Mix" ? "sound" : "stem-" + source.title) + "." + audioExt[o.audioCodec],
    );
    const total = duration ?? (await durationOf(source.file));
    await encode(
      [
        "-i",
        source.file,
        "-vn",
        ...audioArgs(o),
        ...(duration
          ? ["-af", [...filters, "apad"].join(","), "-t", String(duration)]
          : filters.length
            ? ["-af", filters.join(",")]
            : []),
        file,
      ],
      undefined,
      (time) => {
        const progress = (i + Math.min(1, time / total)) / separate.length;
        if (!o.video) job.time = start + time;
        report(o.video ? 0.98 + 0.01 * progress : 0.05 + 0.94 * progress);
      },
    );
    outputs.push(file);
  }
  if (o.sidecar !== "off" && cues.length) {
    const file = path.join(temp, "captions." + o.sidecar);
    await fs.writeFile(file, subtitleFile(cues, o.sidecar, o.textEncoding));
    outputs.push(file);
  }
  return outputs;
}
