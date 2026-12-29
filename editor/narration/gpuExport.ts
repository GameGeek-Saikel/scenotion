import { toFrame } from "../../src/narration/frames";
import { ordered } from "./frameQueue";
import { openLayerComposer, type LayerProject } from "./gpuLayers";

declare global {
  interface Window { __scenotionLayers?: LayerProject }
}

/** Render a video-only range without loading the editor or Motion Canvas. */
export async function run() {
  const request = window.__scenotionRequest;
  const send = window.__scenotionFrame;
  const project = window.__scenotionLayers;
  if (!request?.options || request.end === undefined || !request.rgb48 || !project || !send)
    throw Error("Missing GPU render request");
  const { width, height } = request.rgb48;
  const { fps } = request.options;
  const first = Math.max(0, toFrame(request.start, fps));
  const end = Math.max(first + 1, toFrame(request.end, fps));
  const compositor = await openLayerComposer(project, width, height, end);
  if (!compositor) {
    document.body.dataset.render = "deferred";
    return;
  }
  const uploads = ordered();
  let nextPreview = 0;
  let frame = first;
  try {
    for (; frame < end; frame++) {
      const result = await compositor.draw(frame, fps);
      if (!result) break;
      let preview: string | undefined;
      if (performance.now() >= nextPreview || frame === end - 1) {
        try { preview = result.preview(); }
        catch (error) { console.warn("Skipping export thumbnail", error); }
        nextPreview = performance.now() + 160;
      }
      const image = result.pixels;
      const index = frame;
      const { sourceBytes, textureUploadBytes, sourceMs, drawMs, readback, readbackBytes } = result;
      const packMs = performance.now() - result.packedAt;
      uploads.add(() => send(image, fps, index, preview, {
        gpuLayers: true, sourceBytes, textureUploadBytes, sourceMs, drawMs, packMs, readback, readbackBytes,
      }));
      await uploads.untilBelow(2);
    }
  } finally {
    compositor.close();
    // A new page must resume after the last acknowledged frame, including on a device error.
    await uploads.untilBelow(1);
  }
  document.body.dataset.render = frame === end ? "done" : "deferred";
}
