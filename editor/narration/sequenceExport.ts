import { runtime } from "../plugins/state";
import { PixelPacker } from "../../src/narration/pixelDelta";
import type { FrameRequest, FrameTiming } from "../../src/narration/delivery";
import type { ComposedFrame, openLayerComposer } from "./gpuLayers";
import type { Timeline } from "../../src/narration/timeline";
import { SequenceRenderer, withSceneLanguage } from "./sources";
import { finishFrame, finishGraphics } from "./composite";
import { cacheFrames } from "./cacheFrames";
import { openVideoExport } from "./webCodecsExport";
import { ordered } from "./frameQueue";
import { RenderContextLost } from "./floatCanvas";
import { deferredGraphics } from "./gpuGraphics";
import { state } from "./studio";

export async function outputFrames(request: FrameRequest, fps: number, last: number) {
  const send = window.__scenotionFrame;
  if (!send) throw Error("Missing video encoder");
  const encoder = request.webCodecs && await openVideoExport(request.webCodecs, fps, send);
  const uploads = request.compositeSequence && ordered();
  const thumbnail = document.createElement("canvas");
  const packer = (request.rgba || request.rgb48) && new PixelPacker();
  function failedYuv(error: unknown): never {
    throw Error("WebGPU YUV420: " + String(error));
  }
  const yuv = request.yuv420 && await import("./gpuYuv")
    .then(({ openGpuYuv }) => openGpuYuv(request.yuv420!.width, request.yuv420!.height, request.yuv420!.reducedQueue)).catch(failedYuv);
  const graphics = yuv && request.srgbComposition && uploads && request.gpuLayers !== false && !runtime.frames.length
    ? deferredGraphics(yuv) : undefined;
  let nextPreview = 0;
  const push = async (canvas: HTMLCanvasElement, frame: number, encodedFrame?: CanvasRenderingContext2D,
    drawMs?: number, composed?: ComposedFrame) => {
    const packedAt = composed?.packedAt ?? performance.now();
    // Motion Canvas also emits a second frame for single-frame ranges.
    if (frame > last) return;
    function lost(): never {
      if (uploads) throw new RenderContextLost("Render canvas lost");
      document.body.dataset.render = "context-lost";
      throw Error("Render canvas lost");
    }
    const context = composed ? undefined : canvas.getContext("2d");
    if (!composed && (!context || context.isContextLost?.())) lost();
    if (yuv && uploads) {
      if (!encodedFrame || composed) throw Error("Missing managed YUV surface");
      const show = performance.now() >= nextPreview || frame === last;
      if (show) nextPreview = performance.now() + 160;
      const textureUploadBytes = graphics?.current?.bytes;
      let read;
      try { read = yuv.submit(encodedFrame.canvas, frame, show ? thumbnail : undefined, !!textureUploadBytes); }
      catch (error) { return failedYuv(error); }
      // Submit the next draw while the previous GPU mapping or POST is pending.
      uploads.add(async () => {
        const packet = await read().catch(failedYuv);
        if (encodedFrame.isContextLost?.()) lost();
        await send(packet.pixels, fps, frame, packet.preview, {
          drawMs, packMs: performance.now() - packedAt, readback: "webgpu", readbackBytes: packet.readbackBytes,
          ...(textureUploadBytes && { gpuLayers: true, textureUploadBytes }),
        });
      });
      return uploads.untilBelow(yuv.depth);
    }
    let preview: string | undefined;
    if (!request.review && (request.options || new URLSearchParams(location.search).has("cover")) && (performance.now() >= nextPreview || frame === last)) {
      if (composed) {
        try { preview = composed.preview(); }
        catch (error) { console.warn("Skipping export thumbnail", error); }
      } else {
        const ratio = Math.min(1, 800 / canvas.width, 450 / canvas.height);
        thumbnail.width = Math.round(canvas.width * ratio);
        thumbnail.height = Math.round(canvas.height * ratio);
        thumbnail.getContext("2d")!.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
        preview = thumbnail.toDataURL("image/jpeg", 0.8);
      }
      nextPreview = performance.now() + 160;
    }
    if (encoder) return encoder.push(canvas, frame, preview, drawMs, packedAt);
    const publish = async (image: Blob, extra?: Partial<FrameTiming>) => {
      const timing = { drawMs, ...extra, packMs: performance.now() - packedAt };
      if (!uploads) return send(image, fps, frame, preview, timing);
      // Blob snapshots the packed bytes. Draw the next frame while this POST drains.
      uploads.add(() => send(image, fps, frame, preview, timing));
      await uploads.untilBelow(2);
    };
    if (composed) return publish(composed.pixels, {
      readback: composed.readback, readbackBytes: composed.readbackBytes, gpuLayers: true,
      sourceBytes: composed.sourceBytes, textureUploadBytes: composed.textureUploadBytes, sourceMs: composed.sourceMs,
    });
    if (request.managedOutput) {
      if (!runtime.grading || !encodedFrame) throw Error("Missing managed output frame");
      if (request.rgb48 && packer) {
        const { width, height } = request.rgb48;
        if (encodedFrame.canvas.width !== width || encodedFrame.canvas.height !== height)
          throw Error("Unexpected RGB48 dimensions");
        if (encodedFrame.isContextLost?.()) lost();
        const data = await runtime.grading.rgb48(encodedFrame, request.gpuDelta ? frame : undefined);
        if (encodedFrame.isContextLost?.()) lost();
        const { pixels, readback, readbackBytes } = data;
        const packet = pixels instanceof Blob ? pixels : new Blob([packer.encode(pixels.buffer, frame)]);
        await publish(packet, { readback, readbackBytes });
      } else await publish(new Blob([runtime.grading.ppm(encodedFrame)]));
    } else if (request.rgba && packer) {
      if (!context) lost();
      const { width, height } = request.rgba;
      if (canvas.width !== width || canvas.height !== height) throw Error("Unexpected RGBA dimensions");
      const rgba = context.getImageData(0, 0, width, height);
      if (context.isContextLost?.()) lost();
      await publish(new Blob([packer.encode(rgba.data.buffer as ArrayBuffer, frame)]));
    } else {
      if (!context) lost();
      const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      if (!image || context.isContextLost?.()) lost();
      await publish(image);
    }
  };
  return {
    push: Object.assign(push, { graphics, drain: uploads ? () => uploads.untilBelow(1) : undefined }),
    async finish(success: boolean) {
      try {
        if (uploads) await uploads.untilBelow(1).catch(error => { if (success) throw error; });
        if (success) await encoder?.finish();
      } finally {
        yuv?.close();
        await encoder?.close();
      }
    },
  };
}

export type OutputFrame = Awaited<ReturnType<typeof outputFrames>>["push"];

/** Render explicit timelines without allocating Motion Canvas's two transition buffers.
 * Scene decoders, track effects, grading and captions are the same as the editor's.
 */
export async function sequenceFrames(
  track: Timeline, fps: number, width: number, height: number, first: number, last: number,
  frames: number[] | undefined, send: OutputFrame,
) {
  const renderer = new SequenceRenderer(send.drain);
  const pipeline = runtime.grading?.pipeline(track.settings);
  const buffer = document.createElement("canvas");
  buffer.width = width;
  buffer.height = height;
  const request = window.__scenotionRequest;
  let compositor: Awaited<ReturnType<typeof openLayerComposer>>;
  const studio = state.peek();
  if (request?.gpuLayers && request.rgb48 && !frames && studio && pipeline && !runtime.frames.length) {
    try {
      compositor = await (await import("./gpuLayers")).openLayerComposer({
        project: studio.script.project, videos: studio.videos, track,
      }, width, height);
    } catch (error) {
      console.warn("WebGPU composition unavailable", error);
    }
  }
  // Only direct SDR proxies and 8-bit browser encodes can skip the floating-point surface.
  const direct = (request?.previewCache || request?.webCodecs) && pipeline?.direct;
  const ctx = pipeline && !direct ? pipeline.context(buffer) : buffer.getContext("2d")!;
  const output = request?.compositeSequence && request.managedOutput;
  // Identical sRGB working and output profiles can share the float16 surface.
  // Both RGB48 packers clamp at the output, including out-of-range effects.
  const reuse = request?.srgbComposition && output && pipeline?.isSrgbSdr(pipeline.working) && pipeline.isSrgbSdr(output);
  const encoded = reuse ? ctx : output && pipeline
    ? pipeline.context(Object.assign(document.createElement("canvas"), { width, height })) : undefined;
  const previewOutput = output && output.space === "srgb" && output.range === "sdr" && encoded;
  const display = previewOutput ? previewOutput.canvas : pipeline && !pipeline.direct ? document.createElement("canvas") : buffer;
  if (display !== buffer) {
    display.width = width;
    display.height = height;
  }
  const cache = request?.previewCache && request.cacheTransport && frames
    ? await cacheFrames(request, fps, width, height, send) : undefined;
  async function draw(frame: number) {
    const started = performance.now();
    if (compositor) {
      let composed: ComposedFrame | undefined;
      try {
        composed = await compositor.draw(frame, fps, () => renderer.pause());
      } catch (error) {
        // Neither the packet nor its frame number has been sent. Redraw this
        // frame with the regular compositor and force a fresh delta reference.
        compositor.close();
        compositor = undefined;
        console.warn("Retrying the frame with the canvas compositor", error);
      }
      if (composed) return send(buffer, frame, undefined, composed.drawMs, composed);
      compositor?.pause();
    }
    const time = frame / fps;
    const graphics = reuse ? send.graphics : undefined;
    // Direct graphics only need the floating canvas when refreshing text.
    if (!graphics) ctx.reset();
    await renderer.draw(ctx, track, time, fps, false, false, graphics);
    if (graphics?.current?.bytes) finishGraphics(ctx, track, time, graphics.current);
    else await finishFrame(ctx, track, time, false);
    if (ctx.isContextLost?.()) throw new RenderContextLost("Render canvas lost");
    if (encoded && output && encoded !== ctx) pipeline!.output(buffer, encoded, output);
    if (display !== buffer && !previewOutput) {
      const target = display.getContext("2d", { colorSpace: "srgb" })!;
      if (request?.webCodecs) pipeline!.output(buffer, target, { space: "srgb", range: "sdr" });
      else pipeline!.display(buffer, target);
    }
    if (cache) await cache.push(display, frame, performance.now() - started);
    else await send(display, frame, encoded, performance.now() - started);
  }
  try {
    await withSceneLanguage(track.locale, async () => {
      if (frames) for (const frame of frames) await draw(frame);
      else for (let frame = first; frame <= last; frame++) await draw(frame);
      await cache?.finish();
    });
  } finally {
    compositor?.close();
    cache?.close();
    renderer.dispose();
  }
}
