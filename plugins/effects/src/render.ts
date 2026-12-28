import { isFloat, floatContext } from "../../../editor/narration/floatCanvas";
import type { Context, TransitionRenderer } from "../../../src/plugins/sdk";

// Add weighted premultiplied pixels on the isolated lane, including its alpha.
const dissolve: TransitionRenderer = ({ context: ctx, outgoing, incoming, progress: p }) => {
  ctx.globalAlpha = 1 - p;
  ctx.drawImage(outgoing, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = p;
  ctx.drawImage(incoming, 0, 0);
};

function dip(color: string): TransitionRenderer {
  return ({ context: ctx, outgoing, incoming, progress: p, workingSpace }) => {
    const alpha = Math.abs(1 - 2 * p);
    ctx.globalAlpha = alpha;
    ctx.drawImage(p < 0.5 ? outgoing : incoming, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    // Graphics white at 203 cd/m² in the PQ working signal.
    ctx.fillStyle = color === "#fff" && workingSpace?.range === "pq"
      ? "color(srgb 0.580689 0.580689 0.580689)" : color;
    ctx.globalAlpha = 1 - alpha;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  };
}

const push: TransitionRenderer = ({ context: ctx, outgoing, incoming, progress, params }) => {
  const { width, height } = ctx.canvas;
  const x = [-width, width, 0, 0][params.direction];
  const y = [0, 0, -height, height][params.direction];
  const dx = Math.round(x * progress), dy = Math.round(y * progress);
  ctx.drawImage(outgoing, dx, dy);
  ctx.drawImage(incoming, dx - x, dy - y);
};

function wipe(): TransitionRenderer {
  let scratch: HTMLCanvasElement;
  return ({ context: ctx, outgoing, incoming, progress, params }) => {
    const { width, height } = ctx.canvas;
    const horizontal = params.direction < 2;
    const reverse = params.direction % 2 === 0;
    const size = horizontal ? width : height;
    const feather = Math.max(1, size * params.softness / 100);
    const edge = progress * (size + feather) - feather;
    const a = reverse ? size - edge : edge;
    const b = reverse ? a - feather : a + feather;
    const mask = horizontal ? ctx.createLinearGradient(a, 0, b, 0) : ctx.createLinearGradient(0, a, 0, b);
    mask.addColorStop(0, "#fff");
    mask.addColorStop(1, "transparent");
    const wide = isFloat(ctx.canvas);
    if (!scratch || isFloat(scratch) !== wide) scratch = document.createElement("canvas");
    if (scratch.width !== width) scratch.width = width;
    if (scratch.height !== height) scratch.height = height;
    const layer = wide ? floatContext(scratch) : scratch.getContext("2d")!;
    layer.globalCompositeOperation = "copy";
    layer.drawImage(incoming, 0, 0);
    layer.globalCompositeOperation = "destination-in";
    layer.fillStyle = mask;
    layer.fillRect(0, 0, width, height);
    ctx.drawImage(outgoing, 0, 0);
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(scratch, 0, 0);
  };
}

export default function activate(ctx: Context) {
  ctx.transition(ctx.id + "/dissolve", dissolve);
  ctx.transition(ctx.id + "/black", dip("#000"));
  ctx.transition(ctx.id + "/white", dip("#fff"));
  ctx.transition(ctx.id + "/wipe", wipe());
  ctx.transition(ctx.id + "/push", push);
}
