import { signal } from "@preact/signals";
import { lazy } from "preact/compat";
import type { Context } from "../../../src/plugins/sdk";
import type { Timeline } from "../../../src/narration/timeline";
import { videoTransform, type VideoTarget, type VideoTransform } from "../../../src/narration/videoTracks";

export const draft = signal<{ target: VideoTarget; transform: VideoTransform } | null>(null);

function read(track: Timeline, target: VideoTarget) {
  const preview = draft.value;
  return preview?.target === target ? preview.transform : videoTransform(track, target);
}

function matrix(t: VideoTransform, w: number, h: number) {
  const zoom = (t.zoom ?? 100) / 100;
  return new DOMMatrix()
    .translate(w * (0.5 + (t.x ?? 0) / 100), h * (0.5 + (t.y ?? 0) / 100))
    .rotate(t.rotate ?? 0)
    .scale(zoom * (t.width ?? 100) / 100, zoom * (t.height ?? 100) / 100)
    .translate(-w / 2, -h / 2);
}

function draw(ctx: CanvasRenderingContext2D, frame: HTMLCanvasElement, transform?: VideoTransform) {
  if (!transform) return ctx.drawImage(frame, 0, 0);
  ctx.save();
  try {
    ctx.setTransform(matrix(transform, frame.width, frame.height));
    ctx.globalAlpha = (transform.opacity ?? 100) / 100;
    ctx.drawImage(frame, 0, 0);
  } finally {
    ctx.restore();
  }
}

export default function activate(ctx: Context) {
  return {
    read, draw, matrix, draft,
    Inspector: ctx.exporting ? undefined : lazy(() => import("./VideoTrackInspector")),
  };
}
