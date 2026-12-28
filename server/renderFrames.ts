import type { Browser, Page } from "playwright-core";
import type { Studio } from "../src/narration/timeline";
import type { Encoding, FrameRequest, FrameTiming, RenderJob, RenderStats } from "../src/narration/delivery";
import { toFrame } from "../src/narration/frames.ts";
import { bindFrameTransport } from "./frameTransport.ts";
import { PixelUnpacker } from "./pixelDelta.ts";
import { createVideoEncoder } from "./videoExport.ts";
import { checkCancellation, RenderCancelled } from "./renderQueue.ts";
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

  async append(fps: number, frame: number, write: () => Promise<void>) {
    const expected = this.next ?? toFrame(this.request.start, fps);
    const rate = this.rate ?? this.request.options?.fps;
    if (this.writing || (rate !== undefined && fps !== rate) || frame !== expected || this.complete)
      throw Error("Non-contiguous stream. Expected frame " + expected + ", received " + frame + " at " + fps + " fps");
    this.writing = true;
    try {
      await write();
      this.rate = fps;
      this.next = frame + 1;
    } finally {
      this.writing = false;
    }
  }
}

/** Measure one part and pass. The first frame includes page startup, so omit it from the ETA. */
export class FrameMeter {
  private frames = 0;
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

  record(now: number, fps: number, bytes: number, writeMs: number, timing?: FrameTiming): RenderStats {
    this.bytes += bytes;
    this.write += writeMs;
    if (timing) {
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
    this.frames++;
    const total = this.end === undefined ? undefined : Math.max(1, toFrame(this.end, fps) - toFrame(this.start, fps));
    const average = (total: number, count: number) => Math.round(10 * total / count) / 10;
    return {
      frames: this.frames, totalFrames: total, pass: this.pass,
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
  await page.route(base + "studio" + query, async route => {
    const req = route.request();
    if (req.method() !== "GET" || req.frame() !== page.mainFrame()) return route.abort();
    await route.fulfill({ json: snapshot });
  });
  await page.route(base + "native-frame" + query, async route => {
    const req = route.request();
    if (req.method() !== "POST" || req.frame() !== page.mainFrame()) return route.abort();
    try {
      const { nativeFrame } = await import("./nativeMotion.ts");
      const { bytes, format } = await nativeFrame(project, req.postDataJSON(), snapshot);
      await route.fulfill({ contentType: format, body: bytes });
    } catch (e) {
      await route.fulfill({ status: 422, body: String(e) }).catch(() => {});
    }
  });
}

export async function renderPage(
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
    if (snapshot) await bindRenderSnapshot(page, Number(new URL(url).port), snapshot);
    if (process.env.SCENOTION_NATIVE_BITMAP !== "0") {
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
    if (status === "context-lost") throw new Interrupted("Render browser lost its canvas");
    if (status !== "done") throw Error(status || "Rendering failed");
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

/** A fresh renderer can resume a live encoder without a second lossy pass. */
export async function renderFrames(
  browser: Browser, port: number, job: RenderJob, snapshot: Studio, o: Encoding, file: string,
  request: FrameRequest, draft: boolean, report: (fraction: number) => void, pixels: number, pass?: 1 | 2,
) {
  checkCancellation(job);
  if (!pass && o.tuning?.multipass === "twopass") {
    for (const n of [1, 2] as const)
      await renderFrames(browser, port, job, snapshot, o, file, request, draft, value => report((n - 1 + value) / 2), pixels, n);
    return;
  }
  const url = renderUrl(port, snapshot, job.locale!, job.id, draft);
  const limit = request.end ?? job.options?.scenes.at(-1)?.end;
  const encoder = await createVideoEncoder(file, o, pixels, pass, request.nativeGraphics, request.rgba);
  const sequence = new FrameSequence(request);
  const unpacker = request.rgba && new PixelUnpacker(request.rgba);
  const meter = new FrameMeter(request.start, limit, pass);
  job.renderStats = undefined;
  const batch = Number(process.env.SCENOTION_RENDER_BATCH_FRAMES);
  let retries = 0;
  let success = false;
  try {
    do {
      checkCancellation(job);
      const range = sequence.range(Number.isSafeInteger(batch) ? batch : 0);
      try {
        await renderPage(browser, url, range, async (bytes, fps, frame, preview, timing) => {
          checkCancellation(job);
          const started = performance.now();
          await sequence.append(fps, frame, () => encoder.write(unpacker?.decode(bytes, frame) ?? bytes, fps));
          const now = performance.now();
          job.renderStats = meter.record(now, fps, bytes.length, now - started, timing);
          job.time = frame / fps;
          if (preview) job.preview = preview;
          if (limit && limit > request.start)
            report(.05 + .87 * Math.min(1, Math.max(0, job.time - request.start) / (limit - request.start)));
        }, snapshot);
      } catch (error) {
        if (error instanceof Interrupted) checkCancellation(job);
        if (!(error instanceof Interrupted) || !browser.isConnected() || !sequence.canResume || retries >= 2)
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
    await encoder.finish(success);
  }
}
