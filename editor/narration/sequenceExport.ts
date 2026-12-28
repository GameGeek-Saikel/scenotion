import { runtime } from "../plugins/state";
import { PixelPacker } from "../../src/narration/pixelDelta";
import type { FrameRequest } from "../../src/narration/delivery";
import type { Timeline } from "../../src/narration/timeline";
import { SequenceRenderer, withSceneLanguage } from "./sources";
import { finishFrame } from "./composite";
import { cacheFrames } from "./cacheFrames";

export function outputFrames(request: FrameRequest, fps: number, last: number) {
  const send = window.__scenotionFrame;
  if (!send) throw Error("Missing video encoder");
  const thumbnail = document.createElement("canvas");
  const packer = request.rgba && new PixelPacker();
  let nextPreview = 0;
  return async (canvas: HTMLCanvasElement, frame: number, encodedFrame?: CanvasRenderingContext2D, drawMs?: number) => {
    const packedAt = performance.now();
    // Motion Canvas also emits a second frame for single-frame ranges.
    if (frame > last) return;
    function lost(): never {
      document.body.dataset.render = "context-lost";
      throw Error("Render canvas lost");
    }
    const context = canvas.getContext("2d");
    if (!context || context.isContextLost?.()) lost();
    let preview: string | undefined;
    if (!request.review && (request.options || new URLSearchParams(location.search).has("cover")) && (performance.now() >= nextPreview || frame === last)) {
      const ratio = Math.min(1, 800 / canvas.width, 450 / canvas.height);
      thumbnail.width = Math.round(canvas.width * ratio);
      thumbnail.height = Math.round(canvas.height * ratio);
      thumbnail.getContext("2d")!.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
      preview = thumbnail.toDataURL("image/jpeg", 0.8);
      nextPreview = performance.now() + 160;
    }
    const publish = (image: Blob) => send(image, fps, frame, preview, { drawMs, packMs: performance.now() - packedAt });
    if (request.managedOutput) {
      if (!runtime.grading || !encodedFrame) throw Error("Missing managed output frame");
      await publish(new Blob([runtime.grading.ppm(encodedFrame)]));
    } else if (request.rgba && packer) {
      const { width, height } = request.rgba;
      if (canvas.width !== width || canvas.height !== height) throw Error("Unexpected RGBA dimensions");
      const rgba = context.getImageData(0, 0, width, height);
      if (context.isContextLost?.()) lost();
      await publish(new Blob([packer.encode(rgba.data.buffer as ArrayBuffer, frame)]));
    } else {
      const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      if (!image || context.isContextLost?.()) lost();
      await publish(image);
    }
  };
}

/** Render explicit timelines without allocating Motion Canvas's two transition buffers.
 * Scene decoders, track effects, grading and captions are the same as the editor's.
 */
export async function sequenceFrames(
  track: Timeline, fps: number, width: number, height: number, first: number, last: number,
  frames: number[] | undefined, send: ReturnType<typeof outputFrames>,
) {
  const renderer = new SequenceRenderer();
  const pipeline = runtime.grading?.pipeline(track.settings);
  const buffer = document.createElement("canvas");
  buffer.width = width;
  buffer.height = height;
  // Direct SDR proxies are packed into 8-bit samples. Keep wide and export paths at full precision.
  const directPreview = window.__scenotionRequest?.previewCache && pipeline?.direct;
  const ctx = pipeline && !directPreview ? pipeline.context(buffer) : buffer.getContext("2d")!;
  const display = pipeline && !pipeline.direct ? document.createElement("canvas") : buffer;
  if (display !== buffer) {
    display.width = width;
    display.height = height;
  }
  const request = window.__scenotionRequest;
  const cache = request?.previewCache && request.cacheTransport && frames
    ? await cacheFrames(request, fps, width, height, send) : undefined;
  async function draw(frame: number) {
    const started = performance.now();
    const time = frame / fps;
    ctx.reset();
    await renderer.draw(ctx, track, time, fps, false, false);
    await finishFrame(ctx, track, time, false);
    if (ctx.isContextLost?.()) {
      document.body.dataset.render = "context-lost";
      throw Error("Render canvas lost");
    }
    if (display !== buffer) pipeline!.display(buffer, display.getContext("2d")!);
    if (cache) await cache.push(display, frame, performance.now() - started);
    else await send(display, frame, undefined, performance.now() - started);
  }
  try {
    await withSceneLanguage(track.locale, async () => {
      if (frames) for (const frame of frames) await draw(frame);
      else for (let frame = first; frame <= last; frame++) await draw(frame);
      await cache?.finish();
    });
  } finally {
    cache?.close();
    renderer.dispose();
  }
}
