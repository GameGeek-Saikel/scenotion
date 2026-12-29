import { motionMap } from "../../src/narration/opticalFlow";

type Sample = { width: number; height: number; plane: Float32Array; opaque: boolean };

/** Keep the small luminance plane when the next frame becomes the current frame. */
export class FlowSamples {
  private readonly samples = new WeakMap<HTMLCanvasElement, Sample>();
  private context?: CanvasRenderingContext2D;

  invalidate(canvas: HTMLCanvasElement) {
    this.samples.delete(canvas);
  }

  private sample(image: HTMLCanvasElement, width: number, height: number, background?: HTMLCanvasElement) {
    const cached = this.samples.get(image);
    if (!background && cached?.width === width && cached.height === height) return cached;

    const ctx = this.context ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    if (ctx.canvas.width !== width) ctx.canvas.width = width;
    if (ctx.canvas.height !== height) ctx.canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    if (background) ctx.drawImage(background, 0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    const plane = new Float32Array(width * height);
    let opaque = true;
    for (let i = 0; i < plane.length; i++) {
      const p = i * 4;
      if (data[p + 3] !== 255) opaque = false;
      plane[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) / 256;
    }
    const sample = { width, height, plane, opaque };
    if (!background) this.samples.set(image, sample);
    return sample;
  }

  estimate(a: HTMLCanvasElement, b: HTMLCanvasElement) {
    const scale = Math.min(1, 160 / Math.max(a.width, a.height));
    const width = Math.max(8, Math.round(a.width * scale));
    const height = Math.max(8, Math.round(a.height * scale));
    const first = this.sample(a, width, height);
    const next = this.sample(b, width, height);
    // The original sampler drew B over A. That composite belongs only to this pair.
    const second = next.opaque ? next : this.sample(b, width, height, a);
    return { pixels: motionMap(first.plane, second.plane, width, height), width, height };
  }
}
