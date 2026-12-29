import type { Timeline } from "../../src/narration/timeline";
import { defaultCaptionStyle, type CaptionStyle } from "../../src/narration/model";
import { renderExtensions, runtime } from "../plugins/state";
import { current, state } from "./studio";
import type { GpuGraphics } from "./gpuGraphics";

function drawCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  override?: Partial<CaptionStyle>,
) {
  const { width, height } = ctx.canvas;
  const style = { ...defaultCaptionStyle, ...override };
  const scale = height / 1080;
  ctx.save();
  ctx.resetTransform();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const maxWidth = width * 0.86;
  let size = Math.max(1, Math.round(style.size * scale));
  let lines: string[];
  do {
    ctx.font = "600 " + size + 'px "' + style.font + '", "Microsoft YaHei", "Segoe UI", sans-serif';
    lines = [""];
    for (const word of text.split(/([\s\u3000-\u9fff])/u)) {
      if (word === "\n" || ctx.measureText(lines.at(-1) + word).width > maxWidth) lines.push("");
      if (word !== "\n") lines[lines.length - 1] += word;
    }
    if (
      lines.length <= (current()?.settings?.linesPerCue ?? 2) ||
      size <= height / 36 ||
      override?.size !== undefined
    )
      break;
    size -= 2;
  } while (true);
  const step = size * 1.34;
  const top = Math.max(0, height * (1 - style.bottom / 100) - step * lines.length);
  ctx.fillStyle = style.background;
  ctx.globalAlpha = style.backgroundOpacity / 100;
  const box = Math.min(maxWidth, Math.max(...lines.map((l) => ctx.measureText(l).width))) + size;
  ctx.fillRect((width - box) / 2, top, box, step * lines.length);
  ctx.globalAlpha = 1;
  ctx.fillStyle = style.color;
  ctx.strokeStyle = style.outlineColor;
  ctx.lineWidth = 2 * style.outline * scale;
  ctx.lineJoin = "round";
  let minY = top, maxY = top + step * lines.length;
  lines.forEach((line, i) => {
    const y = top + step * (i + 0.5);
    const bounds = ctx.measureText(line.trim());
    minY = Math.min(minY, y - bounds.actualBoundingBoxAscent);
    maxY = Math.max(maxY, y + bounds.actualBoundingBoxDescent);
    if (style.outline) ctx.strokeText(line.trim(), width / 2, y, maxWidth);
    ctx.fillText(line.trim(), width / 2, y, maxWidth);
  });
  ctx.restore();
  const pad = Math.ceil(style.outline * scale) + 2;
  const start = Math.max(0, Math.min(height - 1, Math.floor(minY) - pad));
  return { top: start, height: Math.max(1, Math.min(height, Math.ceil(maxY) + pad) - start) };
}

export function sized(canvas: HTMLCanvasElement, size: HTMLCanvasElement) {
  if (canvas.width !== size.width) canvas.width = size.width;
  if (canvas.height !== size.height) canvas.height = size.height;
  return canvas;
}
const overlays = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

function captionAt(track: Timeline, t: number) {
  const cue = track.captions && track.captionTrackVisible && track.cues.find(c => t >= c.start && t < c.end);
  if (cue) {
    const line = state.peek()?.script.lines.find(line => line.id === cue.lineId);
    const style = line?.styles?.[track.locale] ?? line?.style;
    return { cue, style };
  }
}

export function finishGraphics(ctx: CanvasRenderingContext2D, track: Timeline, t: number, graphics: GpuGraphics) {
  const caption = captionAt(track, t);
  if (!caption) return;
  const { cue, style } = caption;
  const key = JSON.stringify([cue.text, style]);
  graphics.caption(key, ctx.canvas, () => {
    ctx.reset();
    return drawCaption(ctx, cue.text, style);
  });
}

export async function finishFrame(context: CanvasRenderingContext2D, track: Timeline, t: number, monitor: boolean) {
  const pipeline = runtime.grading?.pipeline(track.settings);
  const overlay = pipeline && ((draw: (ctx: CanvasRenderingContext2D) => void) => {
    const layer = overlays.get(context.canvas) ?? document.createElement("canvas");
    overlays.set(context.canvas,layer);
    const graphics = pipeline.context(sized(layer,context.canvas));
    graphics.reset();
    graphics.save();
    try { draw(graphics); } finally { graphics.restore(); }
    pipeline.graphics(graphics);
    context.save();
    context.resetTransform();
    context.drawImage(layer,0,0);
    context.restore();
  });
  renderExtensions(context, t, track.locale, "beforeColor", overlay);
  const project = state.peek()!.script.project;
  const grading = runtime.grading;
  if (!grading?.monitor.inspect?.matte || !grading.monitor.inspect.target)
    await runtime.providers.color?.apply(context, project, track.settings);
  const nodes = grading?.readGrade("", track.timelineGrade);
  if (grading && nodes) await grading.renderGrade(context, project, "", nodes, pipeline?.working.space);
  if (monitor) {
    grading?.monitor.frame?.(context.canvas);
    if (grading?.monitor.grab) {
      if (pipeline) {
        const still = sized(document.createElement("canvas"),context.canvas);
        pipeline.display(context.canvas,still.getContext("2d")!);
        grading.monitor.grab(still);
      } else grading.monitor.grab(context.canvas);
    }
  }
  if (grading?.monitor.inspect?.matte) return;
  renderExtensions(context, t, track.locale, "afterColor", overlay);
  const caption = captionAt(track, t);
  if (caption) {
    const { cue, style } = caption;
    // Matching sRGB exports need no separate full-size float canvas for text.
    const direct = window.__scenotionRequest?.srgbComposition && !runtime.frames.length &&
      pipeline?.isSrgbSdr(pipeline.working);
    if (overlay && !direct) overlay(layer => drawCaption(layer, cue.text, style));
    else drawCaption(context, cue.text, style);
  }
  renderExtensions(context, t, track.locale, "afterCaptions", overlay);
}
