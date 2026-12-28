import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ids } from "../src/plugins/catalog.ts";
import type { Studio } from "../src/narration/timeline";
import { HttpError } from "./files.ts";
import { managed, projectFolder } from "./projectFiles.ts";
import { mediaFile, mediaRoot } from "./storage.ts";
import { segmentWriter } from "./segmentWriter.ts";
import { previewBackends, renderWorkers, type PreviewBackend } from "./previewAcceleration.ts";
import type { Browser } from "playwright-core";
import { openRenderBrowser } from "./render.ts";
import { renderPage, renderUrl } from "./renderFrames.ts";
import { PixelUnpacker } from "./pixelDelta.ts";
import { previewPlan, type PreviewPlan } from "./previewPlan.ts";

export const cacheRoot = (project: string) =>
  managed(project)
    ? path.join(projectFolder(project), "Cache", "Timeline")
    : path.join(mediaRoot(project), ".cache", "timeline");

export const proxyRoot = (project: string) =>
  managed(project)
    ? path.join(projectFolder(project), "Cache", "Proxies")
    : path.join(mediaRoot(project), ".cache", "proxies");

export async function mediaVersions(state: Studio) {
  const versions: Record<string, string> = {};
  await Promise.all(state.videos.filter(a => !a.audioOnly && !a.offline).map(async asset => {
    const stat = await fs.stat(mediaFile(state.script.project, asset));
    versions[asset.file] = stat.size + "/" + stat.mtimeMs;
  }));
  return versions;
}

type Segment = PreviewPlan["segments"][number];

class Session {
  ready = new Set<string>();
  dirty = new Set<string>();
  retired = false;
  job?: Promise<void>;
  error = "";
  cancelled = false;
  seen = Date.now();
  paused = false;
  frame = 0;
  manual = false;
  readonly revision: string;
  readonly locale: string;
  readonly plan: PreviewPlan;

  constructor(revision: string, locale: string, plan: PreviewPlan) {
    this.revision = revision;
    this.locale = locale;
    this.plan = plan;
  }

  encoder = "";
  professionalEncoder = "";
  metrics = {
    drawMs: 0,
    packMs: 0,
    writeMs: 0,
    bytes: 0,
    frames: 0,
    starts: 0,
    webgpu: 0,
    rawBytes: 0,
    intraFrames: 0,
  };
  speed = 0;
  private framesPlanned = 0;
  get remainingSeconds() {
    if (this.framesDone < 15 || this.speed <= 0) return undefined;
    return Math.ceil((this.framesPlanned - this.framesDone) / this.speed);
  }
  private started = 0;
  private framesDone = 0;
  private pausedAt = 0;

  pause(value: boolean) {
    if (value === this.paused) return;
    this.paused = value;
    if (value) this.pausedAt = Date.now();
    else this.started += Date.now() - this.pausedAt;
  }

  private inactive() {
    return this.cancelled || Date.now() - this.seen >= 12000;
  }

  async run(state: Studio, port: number) {
    const root = cacheRoot(state.script.project);
    const { width, height, format, count, step, segments } = this.plan;
    const backends = await previewBackends(
      !!state.plugins?.enabled.includes(ids.hardware),
      state.tracks[this.locale].settings?.codecs,
      format,
      width * height,
      width === 1920 && height === 1080,
    );
    if (this.inactive() || this.paused) return;
    const browser = await openRenderBrowser();
    try {
      for (const backend of backends) {
        if (this.inactive() || this.paused) return;
        const pivot = Math.floor(this.frame / step) * step;
        const priority = (s: Segment) =>
          s.first + (s.first < pivot ? count : 0) - (!this.manual && this.dirty.has(s.key) ? count : 0);
        const missing = segments.filter((s) => !this.ready.has(s.key)).sort((a, b) => priority(a) - priority(b));
        if (!missing.length) return;
        this.encoder = backend.encoder;
        this.professionalEncoder = backend.intra
          ? "WebGPU " + backend.intra
          : format === "h264"
            ? ""
            : format.startsWith("dnxhr")
              ? "dnxhd"
              : backend.vulkan !== undefined
                ? "prores_ks_vulkan"
                : "prores_ks";
        this.framesPlanned = missing.reduce((n, s) => n + s.last - s.first, 0);
        this.started = Date.now();
        this.framesDone = this.speed = 0;
        // Keep contiguous runs on one decoder. A failed worker stops its peers at the next frame.
        const workers = renderWorkers(backend, missing.length, width * height, this.manual);
        backend.workers = workers;
        const block = Math.min(6, Math.ceil(missing.length / workers));
        let failure: unknown;
        await Promise.all(
          Array.from({ length: workers }, async (_, i) => {
            const work = missing.filter((_, n) => Math.floor(n / block) % workers === i);
            try {
              await this.render(browser, port, root, state, backend, work, () => !!failure);
            } catch (error) {
              failure ??= error;
            }
          }),
        );
        if (!failure || this.inactive() || this.paused) return;
        // Retry the same hardware with one page before degrading to a software backend.
        if (workers > 1) backends.splice(backends.indexOf(backend) + 1, 0, { ...backend, workers: 1 });
        else if (backend.transport === "yuyv422" && !backend.webGL)
          backends.splice(backends.indexOf(backend) + 1, 0, { ...backend, webGL: true });
        if (
          backend === backends.at(-1) ||
          /disk full|ENOSPC|Inactive preview|reloaded|stale revision/i.test(String(failure))
        )
          throw failure;
        console.warn(
          "[preview] Retrying missing segments after",
          backend.encoder,
          backend.transport,
          String(failure).slice(-320),
        );
      }
    } finally {
      await browser.close();
    }
  }

  private async render(
    browser: Browser,
    port: number,
    root: string,
    state: Studio,
    backend: PreviewBackend,
    missing: Segment[],
    failed: () => boolean,
  ) {
    const track = state.tracks[this.locale];
    const url = renderUrl(port, state, this.locale, randomUUID(), true);
    const { width, height, count, fps, step, segments } = this.plan;
    const size = { width, height };
    const unpack = new PixelUnpacker({ width: backend.transport === "yuyv422" ? width / 2 : width, height });
    const frames = missing.flatMap((s) => Array.from({ length: s.last - s.first }, (_, i) => s.first + i));
    const hidden = track.videoTracks?.flatMap((t, i) => (t.disabled ? [i] : [])) ?? [];
    let position = 0;
    let output: ReturnType<typeof segmentWriter> | undefined;
    let batchEnd = -1;
    let nextSegment = 0;
    // Keep the HTTP stream flowing while FFmpeg consumes the last packet. Decode deltas only
    // after the preceding write, because PixelUnpacker reuses its reference frame.
    let writes = Promise.resolve();
    let pending = 0;
    let writeError: unknown;
    try {
      await renderPage(
        browser,
        url,
        {
          previewCache: true,
          cacheTransport: backend.transport,
          cacheStep: step,
          cacheWebGL: backend.webGL,
          cacheIntra: backend.intra,
          start: 0,
          end: count / fps,
          rgba: size,
          review: { frames, ...size },
          options: {
            fps,
            scale: 1,
            hidden,
            captions: track.captions,
            burn: track.captionTrackVisible,
            decoder: backend.decoder,
          },
        },
        async (data, rate, index, _preview, timing) => {
          while (this.paused && !this.inactive() && !failed() && Date.now() - this.pausedAt < 30000)
            await new Promise((resolve) => setTimeout(resolve, 100));
          if (this.paused || this.inactive() || failed()) throw new HttpError(409, "Inactive preview");
          if (writeError) throw writeError;
          if (frames[position++] !== index || rate !== fps) throw Error("Unexpected cache frame");
          const segment = segments[Math.floor(index / step)];
          if (segment.first === index) {
            const disk = await fs.statfs(root);
            if (disk.bavail * disk.bsize < 1024 ** 3) throw Error("Preview cache disk full");
            if (!output) {
              const batch = missing.slice(nextSegment, nextSegment + 128);
              nextSegment += batch.length;
              batchEnd = batch.at(-1)!.last;
              output = segmentWriter(root, this.plan, batch, backend, this.manual, (key) => this.ready.add(key));
              this.metrics.starts++;
            }
          }
          const active = output!;
          pending++;
          writes = writes
            .then(async () => {
              if (writeError) return;
              const at = performance.now();
              await active.write(backend.transport === "avc" ? data : unpack.decode(data, index));
              this.metrics.drawMs += timing?.drawMs ?? 0;
              this.metrics.packMs += timing?.packMs ?? 0;
              this.metrics.bytes += data.length;
              if (backend.transport !== "avc") this.metrics.rawBytes += data.length;
              if (backend.intra) this.metrics.intraFrames++;
              this.metrics.frames++;
              if (timing?.readback === "webgpu") this.metrics.webgpu++;
              this.metrics.writeMs += performance.now() - at;
              this.speed = Math.round((++this.framesDone * 10000) / Math.max(1, Date.now() - this.started)) / 10;
            })
            .catch((e) => {
              writeError = e;
            })
            .finally(() => {
              pending--;
            });
          const last = index + 1 === batchEnd;
          if (pending >= 3 || last) await writes;
          if (writeError) throw writeError;
          if (last) {
            await active.finish();
            output = undefined;
          }
        },
      );
      if (position !== frames.length || output) throw Error("Incomplete preview");
    } finally {
      await output?.abort();
      await writes;
    }
  }
}

const sessions = new Map<string, Session>();
const writers = new Map<Session, string>();

// A replaced session can still be flushing its last pair of files.
export async function retirePreviews(project: string, revision: string) {
  // Undo can restore the same revision after its files have been removed.
  for (const [slot, session] of sessions)
    if (slot.startsWith(project + "/") && session.revision !== revision) session.retired = true;
  const pending = [];
  for (const [session, owner] of writers) {
    if (owner !== project || session.revision === revision) continue;
    session.cancelled = true;
    pending.push(session.job);
  }
  await Promise.allSettled(pending);
}

export async function cacheStatus(state: Studio, port: number, body: Record<string, unknown>) {
  const { locale, revision, command, frame } = body;
  const project = state.script.project;
  if (revision !== state.revision) throw new HttpError(409, "Stale preview");
  const track = typeof locale === "string" && Object.hasOwn(state.tracks, locale) && state.tracks[locale];
  if (
    !track ||
    typeof locale !== "string" ||
    !track.video?.length ||
    !track.settings?.proxy ||
    track.settings.cacheMode === "off" ||
    !Number.isSafeInteger(frame)
  )
    throw new HttpError(400, "Invalid preview request");
  const slot = project + "/" + locale;
  for (const [key, value] of sessions) {
    if (!value.job && Date.now() - value.seen > 60_000) sessions.delete(key);
  }
  let current = sessions.get(slot);
  if (!current || current.retired || current.revision !== revision) {
    const root = cacheRoot(project);
    await fs.mkdir(root, { recursive: true });
    const files = new Set(await fs.readdir(root));
    const versions = await mediaVersions(state);
    current = sessions.get(slot);
    if (!current || current.retired || current.revision !== revision) {
      const previous = current;
      if (previous) previous.cancelled = true;
      current = new Session(state.revision, locale, previewPlan(state, locale, versions));
      for (const [i, { key }] of current.plan.segments.entries()) {
        if (files.has(key + ".mp4") && (current.plan.format === "h264" || files.has(key + ".mov")))
          current.ready.add(key);
        else if (previous && previous.plan.segments[i]?.key !== key) current.dirty.add(key);
      }
      sessions.set(slot, current);
    }
  }
  const session = current;
  session.frame = Number(frame);
  session.seen = Date.now();
  if (command === "stop") {
    session.cancelled = true;
    session.manual = false;
  }
  if (command === "start") {
    if (session.cancelled && session.job) await session.job;
    session.manual = true;
    session.error = "";
  }
  session.pause(body.idle !== true && !session.manual);
  if (
    !session.job &&
    (command === "start" || (command === "auto" && track.settings.cacheMode === "auto" && !session.cancelled)) &&
    !session.error &&
    session.ready.size < session.plan.segments.length
  ) {
    session.cancelled = false;
    writers.set(session, project);
    session.job = session
      .run(state, port)
      .catch((e) => {
        if (
          !session.cancelled &&
          !session.paused &&
          Date.now() - session.seen < 12000 &&
          !String(e).includes("Inactive preview")
        )
          session.error = String(e).slice(-500);
      })
      .finally(() => {
        writers.delete(session);
        session.job = undefined;
        session.manual = false;
      });
  }
  return {
    encoder: session.encoder,
    professionalEncoder: session.professionalEncoder,
    metrics: session.metrics,
    speed: session.speed,
    remainingSeconds: session.remainingSeconds,
    step: session.plan.step,
    format: session.plan.format,
    height: session.plan.height,
    keys: session.plan.segments.map((s) => (session.ready.has(s.key) ? s.key : null)),
    running: !!session.job && !session.cancelled,
    paused: session.paused,
    manual: session.manual,
    error: session.error,
  };
}
