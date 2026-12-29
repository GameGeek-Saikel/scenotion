import type { FrameRequest, FrameTiming, RenderStats } from "../src/narration/delivery";
import { frameRange, toFrame } from "../src/narration/frames.ts";

/** Only advance after FFmpeg accepts the entire image. Frame numbers are absolute. */
export class FrameSequence {
  private rate?: number;
  private next?: number;
  private limit = Infinity;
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
    return this.next !== undefined && this.next >= this.limit;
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
    const { first, limit } = frameRange(this.request.start, this.request.end, fps);
    const expected = this.next ?? first;
    const rate = this.rate ?? this.request.options?.fps;
    if (this.writing || (rate !== undefined && fps !== rate) || frame !== expected || this.complete)
      throw Error("Non-contiguous stream. Expected frame " + expected + ", received " + frame + " at " + fps + " fps");
    if (!Number.isSafeInteger(count) || count < 1 || frame + count > limit)
      throw Error("Invalid frame count " + count + " at frame " + frame);
    this.writing = true;
    try {
      await write();
      this.rate = fps;
      this.limit = limit;
      this.next = frame + count;
    } finally {
      this.writing = false;
    }
  }
}

/** Measure one part and pass, excluding page startup from the ETA. */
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
  private firstCount = 0;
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
    // A native splice can acknowledge an entire span at once. Exclude the whole
    // first batch from the rate and weight subsequent samples by frame count.
    if (this.frames === 0) {
      this.first = now;
      this.firstCount = count;
    } else {
      const samples = this.frames - this.firstCount + count;
      const weight = Math.min(1, count / Math.min(samples, 48));
      this.period += ((now - this.latest) / count - this.period) * weight;
    }
    this.latest = now;
    this.frames += count;
    const total = this.end === undefined ? undefined : frameRange(this.start, this.end, fps).count;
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
      fps: now === this.first ? 0 : Math.round(100_000 * (this.frames - this.firstCount) / (now - this.first)) / 100,
      secondsLeft: total !== undefined && this.frames >= 12 && this.frames > this.firstCount
        ? Math.max(0, Math.ceil((total - this.frames) * this.period / 1000)) : undefined,
      bytesPerFrame: Math.round(this.bytes / this.frames),
      averageDrawMs: this.drawn ? average(this.draw, this.drawn) : undefined,
      averagePackMs: this.packed ? average(this.pack, this.packed) : undefined,
      averageWriteMs: average(this.write, this.frames),
    };
  }
}
