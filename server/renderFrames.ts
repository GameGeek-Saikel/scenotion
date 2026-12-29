import type { Browser, Page } from "playwright-core";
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
import type { Encoding, FrameRequest, FrameTiming, RenderJob, RenderStats } from "../src/narration/delivery";
import { toFrame } from "../src/narration/frames.ts";
import { bindFrameTransport } from "./frameTransport.ts";
import { prepareGpuPage } from "./gpuPage.ts";
import { PixelUnpacker } from "./pixelDelta.ts";
import { createVideoEncoder } from "./videoExport.ts";
import { checkCancellation, markRender, RenderCancelled } from "./renderQueue.ts";
import { managed } from "./projectFiles.ts";

/** Avoid retaining two full frames on small previews or very large custom canvases. */
export function deltaSize(size: { width: number; height: number }, scale: number, setting?: string) {
  const width = Math.floor(size.width * scale);
  const height = Math.floor(size.height * scale);
  const area = width * height;
  if (setting === "0" || area > 8192 * 4320 || (setting !== "1" && area < 1920 * 1080)) return;
  return { width, height };
}

/** Only advance after FFmpeg accepts the entire image. Frame numbers are absolute. */
export class FrameSequence {
  private rate?: number;
  private next?: number;
  private writing = false;

  private readonly request: FrameRequest;

  constructor(request: FrameRequest) {
    this.request = request;
  }

  get position() {
    return this.next === undefined ? this.request.start : this.next / this.rate!;
  }

  get canResume() { return !this.writing; }

  get complete() {
    return this.rate !== undefined && this.request.end !== undefined &&
      this.next! >= Math.max(toFrame(this.request.start, this.rate) + 1, toFrame(this.request.end, this.rate));
  }

  range(batch: number): FrameRequest {
    const start = this.position;
    const fps = this.rate ?? this.request.options?.fps;
    let end = this.request.end;
    if (fps && batch > 0 && end !== undefined)
      end = Math.min(end, (toFrame(start, fps) + batch) / fps);
    return { ...this.request, start, end };
  }

  async append(fps: number, frame: number, write: () => Promise<void>, count = 1) {
    const expected = this.next ?? toFrame(this.request.start, fps);
    const rate = this.rate ?? this.request.options?.fps;
    if (this.writing || (rate !== undefined && fps !== rate) || frame !== expected || this.complete)
      throw Error("Non-contiguous stream. Expected frame " + expected + ", received " + frame + " at " + fps + " fps");
    this.writing = true;
    try {
      await write();
      this.rate = fps;
      this.next = frame + count;
    } finally {
      this.writing = false;
    }
  }
}

/** Measure one part and pass. The first frame includes page startup, so omit it from the ETA. */
export class FrameMeter {
  private frames = 0;
  private gpuPackedFrames = 0;
  private gpuCompositeFrames = 0;
  private gpuReadbackBytes = 0;
  private sourceBytes = 0;
  private textureUploadBytes = 0;
  private sourceMs = 0;
  private bytes = 0;
  private draw = 0;
  private drawn = 0;
  private pack = 0;
  private packed = 0;
  private write = 0;
  private first = 0;
  private latest = 0;
  private period = 0;

  private readonly start: number;
  private readonly end?: number;
  private readonly pass?: 1 | 2;

  constructor(start: number, end?: number, pass?: 1 | 2) {
    this.start = start;
    this.end = end;
    this.pass = pass;
  }

  record(now: number, fps: number, bytes: number, writeMs: number, timing?: FrameTiming, count = 1): RenderStats {
    this.bytes += bytes;
    this.write += writeMs;
    if (timing) {
      if (timing.readback === "webgpu") this.gpuPackedFrames++;
      if (timing.gpuLayers) this.gpuCompositeFrames++;
      this.gpuReadbackBytes += timing.readbackBytes ?? 0;
      this.sourceBytes += timing.sourceBytes ?? 0;
      this.textureUploadBytes += timing.textureUploadBytes ?? 0;
      this.sourceMs += timing.sourceMs ?? 0;
      this.pack += timing.packMs;
      this.packed++;
      if (timing.drawMs !== undefined) {
        this.draw += timing.drawMs;
        this.drawn++;
      }
    }
    if (this.frames === 0) this.first = now;
    else this.period += (now - this.latest - this.period) / Math.min(this.frames, 48);
    this.latest = now;
    this.frames += count;
    const total = this.end === undefined ? undefined : Math.max(1, toFrame(this.end, fps) - toFrame(this.start, fps));
    const average = (total: number, count: number) => Math.round(10 * total / count) / 10;
    return {
      frames: this.frames, totalFrames: total, pass: this.pass,
      ...(this.gpuPackedFrames && { gpuPackedFrames: this.gpuPackedFrames }),
      ...(this.gpuReadbackBytes && { gpuReadbackBytes: this.gpuReadbackBytes }),
      ...(this.gpuCompositeFrames && {
        gpuCompositeFrames: this.gpuCompositeFrames, sourceBytes: this.sourceBytes,
        textureUploadBytes: this.textureUploadBytes,
        averageSourceMs: average(this.sourceMs, this.gpuCompositeFrames),
      }),
      fps: now === this.first ? 0 : Math.round(100_000 * (this.frames - 1) / (now - this.first)) / 100,
      secondsLeft: total !== undefined && this.frames >= 12
        ? Math.max(0, Math.ceil((total - this.frames) * this.period / 1000)) : undefined,
      bytesPerFrame: Math.round(this.bytes / this.frames),
      averageDrawMs: this.drawn ? average(this.draw, this.drawn) : undefined,
      averagePackMs: this.packed ? average(this.pack, this.packed) : undefined,
      averageWriteMs: average(this.write, this.frames),
    };
  }
}

class Interrupted extends Error {}

export function renderUrl(port: number, state: Studio, locale: string, id: string, draft: boolean) {
  const { script: { project }, revision } = state;
  const entry = state.library?.entry ?? (project === "code-viewport" ? "code-scroll" : project);
  const params = new URLSearchParams({
    locale, exportId: id, revision, draft: String(draft),
    ...(managed(project) && { library: project }),
  });
  return "http://localhost:" + port + "/src/projects/" + entry + "?" + params;
}

/** Keep the approved studio private to this compositor, including PNG fallback and cover pages. */
export async function bindRenderSnapshot(page: Page, port: number, snapshot: Studio) {
  const project = snapshot.script.project;
  const base = "http://localhost:" + port + "/__scenotion/narration/";
  const query = "?project=" + encodeURIComponent(project);
  const studio = base + "studio" + query;
  const native = base + "native-frame" + query;
  // Playwright's page.route pauses every request, including 50 MB UHD uploads.
  // Filter in Chromium so only the two snapshot endpoints reach this session.
  const session = await page.context().newCDPSession(page);
  const { frameTree } = await session.send("Page.getFrameTree");
  session.on("Fetch.requestPaused", async ({ requestId, frameId, request }) => {
    const reply = (responseCode: number, type: string, body: Buffer) => session.send("Fetch.fulfillRequest", {
      requestId, responseCode, body: body.toString("base64"),
      responseHeaders: [{ name: "Content-Type", value: type }, { name: "Cache-Control", value: "no-store" }],
    });
    try {
      if (request.url !== studio && request.url !== native)
        return await session.send("Fetch.continueRequest", { requestId });
      if (frameId !== frameTree.frame.id || request.method !== (request.url === studio ? "GET" : "POST"))
        return await session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      if (request.url === studio)
        return await reply(200, "application/json; charset=utf-8", Buffer.from(JSON.stringify(snapshot)));
      const body = request.postDataEntries?.length
        ? Buffer.concat(request.postDataEntries.map(entry => Buffer.from(entry.bytes ?? "", "base64"))).toString("utf8")
        : request.postData ?? "";
      const { nativeFrame } = await import("./nativeMotion.ts");
      const { bytes, format } = await nativeFrame(project, JSON.parse(body), snapshot);
      await reply(200, format, bytes);
    } catch (e) {
      // The compositor can close while a fallback frame is still rendering.
      await reply(422, "text/plain; charset=utf-8", Buffer.from(String(e))).catch(() => {});
    }
  });
  await session.send("Fetch.enable", {
    patterns: [studio, native].map(url => ({ urlPattern: url.replace("?", "\\?") })),
  });
}

export async function renderPage(
  browser: Browser, url: string, request: FrameRequest,
  receive: Parameters<typeof bindFrameTransport>[1],
  snapshot?: Studio,
) {
  let resume = request.start;
  const deferred = await renderDocument(browser, url, request, async (...args) => {
    await receive(...args);
    resume = (args[2] + 1) / args[1];
  }, snapshot);
  if (deferred && (request.end === undefined || resume < request.end - 1e-6))
    await renderDocument(browser, url, { ...request, start: resume, gpuLayers: false }, receive, snapshot);
}

async function renderDocument(
  browser: Browser, url: string, request: FrameRequest,
  receive: Parameters<typeof bindFrameTransport>[1],
  snapshot?: Studio,
) {
  const page = await browser.newPage();
  let reason = "";
  let frameError: Error | undefined;
  let lastFrame = Date.now();
  let interrupted = false;
  const watchdog = setInterval(() => {
    if (interrupted || Date.now() - lastFrame < 120_000) return;
    interrupted = true;
    reason = "No new frame for 120 seconds. Check the source decoder and video encoder.";
    void page.close().catch(() => {});
  }, 2000);
  // A development server reload recreates the original page request. Stop it before
  // the new document can replay accepted frames into the same encoder.
  let documentStarted = false;
  page.on("framenavigated", frame => {
    if (frame !== page.mainFrame() || frame.url() !== url || interrupted) return;
    if (documentStarted) {
      interrupted = true;
      reason = "Render page reloaded";
      void page.close().catch(() => {});
    }
    documentStarted = true;
  });
  page.on("crash", () => {
    interrupted = true;
    reason = "Render browser crashed";
  });
  page.on("pageerror", e => { reason ||= e.message; });
  if (request.previewCache) page.on("requestfailed", req => {
    if (req.url().endsWith("/narration/frame")) reason ||= "Frame upload failed " + req.failure()?.errorText;
  });
  let disconnect: Awaited<ReturnType<typeof bindFrameTransport>> | undefined;
  try {
    const lightweight = snapshot && await prepareGpuPage(page, url, snapshot, request);
    if (snapshot && !lightweight) await bindRenderSnapshot(page, Number(new URL(url).port), snapshot);
    if (!lightweight && process.env.SCENOTION_NATIVE_BITMAP !== "0") {
      const { bindNativeBitmaps } = await import("./nativeBitmaps.ts");
      await bindNativeBitmaps(page, url, snapshot);
    }
    disconnect = await bindFrameTransport(page, async (...frame) => {
      if (interrupted) throw new Interrupted(reason);
      try {
        await receive(...frame);
        lastFrame = Date.now();
      } catch (error) {
        // Preserve the host error instead of returning a generic HTTP failure from the page.
        const message = error instanceof Error ? error.message : String(error);
        frameError = error instanceof RenderCancelled ? error : Error("Frame " + frame[2] + " at " + frame[1] + " fps: " + message);
        throw error;
      }
    });
    await page.addInitScript(value => {
      if (window !== window.top) return;
      (window as Window & { __scenotionRequest?: FrameRequest }).__scenotionRequest = value;
    }, request);
    await page.goto(url);
    await page.waitForFunction(
      () => !!document.body.dataset.render && document.body.dataset.render !== "running",
      undefined, { timeout: 0 },
    );
    const status = await page.evaluate(() => document.body.dataset.render);
    if (frameError) throw frameError;
    if (lightweight && status === "deferred") return true;
    if (status === "context-lost") throw new Interrupted("Render browser lost its canvas");
    if (status !== "done") throw Error(status || "Rendering failed");
    return false;
  } catch (error) {
    if (frameError) throw frameError;
    if (interrupted) throw new Interrupted(reason);
    if (error instanceof Interrupted) throw error;
    throw reason ? Error(reason) : error;
  } finally {
    clearInterval(watchdog);
    await disconnect?.();
    await page.close().catch(() => {});
  }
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
      : request.end === undefined ? undefined : Math.max(1, toFrame(request.end, o.fps) - toFrame(request.start, o.fps));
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
        if (error instanceof Interrupted) checkCancellation(job);
        if (request.webCodecs || !(error instanceof Interrupted) || !browser.isConnected() || !sequence.canResume || retries >= 2)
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
