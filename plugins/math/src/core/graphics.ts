import { Layout, Latex, Node, type LayoutProps } from "@motion-canvas/2d";
import { createComputed, easeInOutCubic, type TimingFunction } from "@motion-canvas/core";
import type { MotionObject } from "../../../../src/motion/schema";
import type { MotionFrame } from "../../../../src/motion/animation";
import { fftTrace, type Complex } from "./algorithms";
import { formulaTerms } from "../../../../src/motion/terms";

export type Point = [number, number];
type Ctx = CanvasRenderingContext2D;
type MathObject = Exclude<MotionObject, { kind: "mesh" | "ray" | "voxels" | "light" | "text" }>;
type Graphic = Exclude<MathObject, { kind: "formula" }>;

export function sampleCurve(fn: (x: number) => number, [min, max]: Point, segments = 256): Point[] {
  if (!Number.isInteger(segments) || segments < 1 || segments > 65536 || min >= max)
    throw RangeError("Invalid sampling interval");
  return Array.from({ length: segments + 1 }, (_, i) => {
    const x = min + i * (max - min) / segments;
    const y = fn(x);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw RangeError("Nonfinite point at " + x);
    return [x, y];
  });
}

/** Transform matched LaTeX fragments on an existing Motion Canvas node. */
export function* derive(node: Latex, lines: readonly (string | string[])[], duration = .6,
                       easing: TimingFunction = easeInOutCubic) {
  if (!lines.length) return;
  node.tex(lines[0]);
  for (const line of lines.slice(1)) yield* node.tex(line, duration, easing);
}

function pointsFor(obj: Extract<Graphic, { kind: "plot" | "function" }>) {
  if (obj.kind === "plot") return obj.closed ? [...obj.points, obj.points[0]] : obj.points;
  return sampleCurve(x => {
    const t = (obj.frequency ?? 1) * x + (obj.phase ?? 0);
    const y = obj.fn === "polynomial" ? obj.coefficients!.reduceRight((v, c) => v * t + c, 0) : Math[obj.fn](t);
    return (obj.amplitude ?? 1) * Math.min(1e6, Math.max(-1e6, y));
  }, obj.domain, 512);
}

function stroke(ctx: Ctx, start: Point, end: Point) {
  ctx.beginPath();
  ctx.moveTo(...start);
  ctx.lineTo(...end);
  ctx.stroke();
}
function drawAxes(ctx: Ctx, obj: Extract<Graphic, { kind: "axes" }>, progress: number) {
  const u = obj.unit;
  ctx.save();
  ctx.globalAlpha *= progress;
  const alpha = ctx.globalAlpha;
  const width = ctx.lineWidth;
  ctx.font = '22px "Segoe UI", sans-serif';
  for (const horizontal of [true, false]) {
    const [start, end] = horizontal ? obj.x : obj.y;
    const [low, high] = horizontal ? obj.y : obj.x;
    const axis = Math.max(low, Math.min(0, high));
    const point = (i: number, j: number): Point => horizontal ? [i * u, -j * u] : [j * u, -i * u];
    ctx.lineWidth = width;
    stroke(ctx, point(start, axis), point(end, axis));
    const every = Math.max(1, Math.ceil(58 / u));
    for (let i = Math.ceil(start / every) * every; i <= end; i += every) {
      ctx.lineWidth = 1;
      if (obj.grid !== false && i !== 0) {
        ctx.globalAlpha = alpha * .22;
        stroke(ctx, point(i, low), point(i, high));
        ctx.globalAlpha = alpha;
      }
      const [x, y] = point(i, axis);
      if (horizontal) stroke(ctx, [x, y - 5], [x, y + 5]);
      else stroke(ctx, [x - 5, y], [x + 5, y]);
      if (i || horizontal) {
        ctx.textAlign = horizontal ? "center" : "right";
        ctx.fillText(String(i), x - (horizontal ? 0 : 12), y + (horizontal ? 28 : 7));
      }
    }
  }
  ctx.restore();
}

function drawCells(ctx: Ctx, obj: Extract<Graphic, { kind: "array" | "matrix" }>, p: number) {
  const rows = obj.kind === "array" ? [obj.values] : obj.values;
  const font = obj.fontSize ?? 42;
  const w = font * 2.35, h = font * 1.6;
  const left = -w * rows[0].length / 2, top = -h * rows.length / 2;
  const active = Math.min(rows.length * rows[0].length - 1, Math.floor(p * rows.length * rows[0].length));
  ctx.font = '500 ' + font + 'px "Cambria Math", serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  for (const side of [-1, 1]) {
    const x = -side * left;
    ctx.beginPath();
    ctx.moveTo(x - side * 12, top);
    ctx.lineTo(x, top);
    ctx.lineTo(x, -top);
    ctx.lineTo(x - side * 12, -top);
    ctx.stroke();
  }
  rows.forEach((row, i) => row.forEach((v, j) => {
    const x = left + (j + .5) * w, y = top + (i + .5) * h;
    ctx.save();
    if (obj.progress !== undefined && active === i * row.length + j) {
      ctx.fillRect(x - w * .46, y - h * .45, w * .92, h * .9);
      ctx.fillStyle = "#121c30";
    }
    ctx.fillText(String(v), x, y, w * .88);
    ctx.restore();
  }));
}
const pretty = (n: number) => String(Math.round(n * 100) / 100);
function complex([a, b]: Complex) {
  if (Math.abs(b) < .005) return pretty(a);
  return pretty(a) + (b < 0 ? "−" : "+") + pretty(Math.abs(b)) + "i";
}

function drawFFT(ctx: Ctx, fft: ReturnType<typeof fftTrace>, progress: number) {
  const { stages, initial, order, output } = fft;
  const h = Math.min(78, 780 / initial.length);
  const y = (i: number) => h * (i - (initial.length - 1) / 2);
  const stride = 1120 / stages.length;
  const x = (i: number) => -560 + i * stride;
  const cursor = Math.min(stages.length, progress * (stages.length + 1));
  const peak = Math.max(1e-10, ...output.map(c => Math.hypot(...c)));
  const font = Math.min(26, .76 * h);
  ctx.textBaseline = "middle";
  ctx.font = '500 ' + font + 'px "Consolas", monospace';
  ctx.lineWidth = Math.min(3.5, h / 10);
  const edge = (i: number, a: number, b: number) => {
    const p = Math.max(0, Math.min(1, cursor - i));
    ctx.save();
    ctx.globalAlpha *= .22;
    stroke(ctx, [x(i), y(a)], [x(i + 1), y(b)]);
    ctx.restore();
    if (p > 0) stroke(ctx, [x(i), y(a)], [x(i + p), y(a) + p * (y(b) - y(a))]);
  };
  stages.forEach(({ butterflies }, i) => {
    for (const { a, b } of butterflies) {
      edge(i, a, a); edge(i, b, b); edge(i, a, b); edge(i, b, a);
    }
  });
  const colors = ctx.fillStyle;
  for (const [j, values] of [initial, ...stages.map(s => s.values)].entries()) {
    if (j > cursor + 1e-8) continue;
    values.forEach((value, i) => {
      ctx.save();
      if (!j) {
        ctx.textAlign = "right";
        ctx.fillText("x[" + order[i] + "]", x(j) - 94, y(i));
      }
      const text = complex(value);
      const width = Math.min(stride * .8, ctx.measureText(text).width + 22);
      ctx.fillStyle = "#14263b";
      ctx.fillRect(x(j) - width / 2, y(i) - font * .6, width, font * 1.2);
      ctx.fillStyle = colors;
      ctx.textAlign = "center";
      ctx.fillText(text, x(j), y(i), width - 8);
      if (j === stages.length) {
        ctx.textAlign = "left";
        ctx.fillText("|X[" + i + "]|", 655, y(i));
        ctx.fillStyle = "#ffc06c";
        ctx.fillRect(765, y(i) - h * .17, 130 * Math.hypot(...value) / peak, h * .34);
      }
      ctx.restore();
    });
  }
}

/** Coordinates use a mathematical y-axis. Position the node itself in canvas pixels. */
export class MathGraphic extends Layout {
  private readonly points?: Point[];
  private readonly fft?: ReturnType<typeof fftTrace>;
  constructor(private readonly obj: Graphic, private readonly read: () => Pick<MotionFrame, "color" | "progress">,
              props: LayoutProps = {}) {
    super({ size: [1920, 1080], ...props });
    if (obj.kind === "plot" || obj.kind === "function") this.points = pointsFor(obj);
    if (obj.kind === "fft") this.fft = fftTrace(obj.samples);
  }

  protected override draw(ctx: Ctx) {
    const obj = this.obj, { color, progress: p } = this.read();
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.lineWidth = ("stroke" in obj && obj.stroke) || (obj.kind === "axes" ? 2 : 5);
    switch (obj.kind) {
      case "axes": drawAxes(ctx, obj, p); break;
      case "fft": drawFFT(ctx, this.fft!, p); break;
      case "matrix": case "array": drawCells(ctx, obj, p); break;
      case "circle":
        ctx.beginPath();
        ctx.arc(0, 0, obj.radius, 0, -p * 2 * Math.PI, true);
        ctx.stroke();
        break;
      case "plot": case "function": {
        const points = this.points!, end = (points.length - 1) * p;
        ctx.beginPath();
        ctx.moveTo(points[0][0] * obj.unit, -points[0][1] * obj.unit);
        for (let i = 1; i <= Math.ceil(end); i++) {
          const [x, y] = points[i - 1], t = Math.min(1, end - i + 1);
          ctx.lineTo((x + t * (points[i][0] - x)) * obj.unit, -(y + t * (points[i][1] - y)) * obj.unit);
        }
        ctx.stroke();
        break;
      }
      case "vector": {
        const [a, b] = obj.from ?? [0, 0];
        const dx = obj.to[0] - a, dy = obj.to[1] - b;
        const length = p * Math.hypot(dx, dy) * obj.unit;
        const tip = Math.min(length, Math.max(16, ctx.lineWidth * 4));
        ctx.translate(a * obj.unit, -b * obj.unit);
        ctx.rotate(Math.atan2(-dy, dx));
        stroke(ctx, [0, 0], [length - tip * .6, 0]);
        ctx.beginPath();
        ctx.moveTo(length, 0); ctx.lineTo(length - tip, tip * .46); ctx.lineTo(length - tip, -tip * .46);
        ctx.fill();
        break;
      }
    }
    ctx.restore();
    super.draw(ctx);
  }
}

export function mathLayer(spec: MathObject, read: () => MotionFrame) {
  // Motion Canvas caches each translucent node separately. Bound a circle's
  // cache to its outer stroke instead of allocating a full design frame per dot.
  if (spec.kind === "circle") {
    const diameter = Math.ceil(2 * spec.radius + (spec.stroke ?? 5));
    return new MathGraphic(spec, read, { size: [Math.min(1920, diameter), Math.min(1080, diameter)] });
  }
  if (spec.kind !== "formula") return new MathGraphic(spec, read);
  const root = new Node({});
  const fontSize = spec.fontSize ?? 72;
  const terms = new Map<string, Latex>();
  // Match the nth occurrence of each explicit {{fragment}} across adjacent lines.
  const rows = spec.lines.map(line => {
    const counts = new Map<string, number>();
    return formulaTerms(line).map(tex => {
      const index = counts.get(tex) ?? 0;
      counts.set(tex, index + 1);
      const key = index + ":" + tex;
      let node = terms.get(key);
      if (!node) {
        node = new Latex({ tex, fontSize, fill: () => read().color });
        terms.set(key, node);
        root.add(node);
      }
      return node;
    });
  });
  const positions = createComputed(() => rows.map(row => {
    const gap = fontSize * .14;
    let x = -(row.reduce((sum, node) => sum + node.width(), 0) + (row.length - 1) * gap) / 2;
    return new Map(row.map(node => {
      const center = x + node.width() / 2;
      x += node.width() + gap;
      return [node, center] as const;
    }));
  }));
  for (const node of terms.values()) {
    const state = createComputed(() => {
      const cursor = read().progress * (rows.length - 1);
      const i = Math.floor(cursor), t = cursor - i;
      const a = positions()[i].get(node), b = positions()[i + 1]?.get(node);
      if (a !== undefined && b !== undefined) {
        const moved = rows[i].indexOf(node) !== rows[i + 1].indexOf(node);
        const y = moved ? Math.sign(b - a) * Math.sin(t * Math.PI) * fontSize * 1.35 : 0;
        return { x: a + (b - a) * t, y, opacity: 1 };
      }
      if (a !== undefined) return { x: a, y: -fontSize * t, opacity: 1 - t };
      return { x: b ?? 0, y: fontSize * (1 - t), opacity: b === undefined ? 0 : t };
    });
    node.position(() => [state().x, state().y]);
    node.opacity(() => state().opacity);
  }
  return root;
}
