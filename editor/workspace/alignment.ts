import type { Transform } from "../../src/narration/video";
import { imageSize, type ProjectSettings } from "../../src/narration/projectSettings";

type Axis = "x" | "y";
export type Guides = Partial<Record<Axis, number>>;
type Anchors = Record<Axis, number[]>;

export function geometry(
  box: { width: number; height: number },
  w: number,
  h: number,
  t: Transform,
  source?: { width?: number; height?: number },
  fit?: ProjectSettings["fit"],
  parent?: DOMMatrix,
) {
  const base = imageSize(w, h, source?.width || w, source?.height || h, fit);
  const iw = (base.width * t.zoom * t.width) / 10000;
  const ih = (base.height * t.zoom * t.height) / 10000;
  const origin = new DOMMatrix().translate((box.width - w) / 2, (box.height - h) / 2);
  if (parent) origin.multiplySelf(parent);
  const matrix = origin.translate(w * (0.5 + t.x / 100), h * (0.5 + t.y / 100))
    .rotate(t.rotate).skewX(t.skewX).skewY(t.skewY);
  const left = iw * (t.cropLeft / 100 - 0.5),
    right = iw * (0.5 - t.cropRight / 100);
  const top = ih * (t.cropTop / 100 - 0.5),
    bottom = ih * (0.5 - t.cropBottom / 100);
  const points = [left, right].flatMap((x) =>
    [top, bottom].map((y) => matrix.transformPoint({ x, y })),
  );
  const axis = (k: Axis) => {
    const values = points.map((p) => p[k]);
    const a = Math.min(...values),
      b = Math.max(...values);
    return [a, (a + b) / 2, b];
  };
  return {
    iw,
    ih,
    cx: matrix.e,
    cy: matrix.f,
    origin,
    matrix,
    left,
    right,
    top,
    bottom,
    anchors: { x: axis("x"), y: axis("y") },
  };
}

export function alignment(box: ReturnType<typeof geometry>, targets: Anchors, enabled: boolean) {
  const guides: Guides = {};
  function shift(axis: Axis, delta: number, anchors = box.anchors[axis]) {
    if (!enabled) return delta;
    let best = 6;
    let result = delta;
    // Prefer the center guide when several edges align at the same distance.
    const ordered = anchors.length === 3 ? [anchors[1], anchors[0], anchors[2]] : anchors;
    for (const source of ordered)
      for (const target of targets[axis]) {
        const error = target - source - delta;
        if (Math.abs(error) < best) {
          best = Math.abs(error);
          guides[axis] = target;
          result = target - source;
        }
      }
    return result;
  }
  function scale(ratio: number) {
    if (!enabled) return ratio;
    let best = 6,
      result = ratio;
    let matched: Axis | undefined;
    for (const axis of ["x", "y"] as const) {
      const center = axis === "x" ? box.cx : box.cy;
      for (const anchor of box.anchors[axis]) {
        const radius = anchor - center;
        if (Math.abs(radius) < 8) continue;
        for (const target of targets[axis]) {
          const error = Math.abs(target - center - radius * ratio);
          if (error < best && (target - center) / radius > 0) {
            best = error;
            result = (target - center) / radius;
            if (matched) delete guides[matched];
            matched = axis;
            guides[axis] = target;
          }
        }
      }
    }
    return result;
  }
  function crop(edge: string, dx: number, dy: number) {
    const { left, right, top, bottom, matrix } = box;
    const across = /[lr]/.test(edge),
      down = /[tb]/.test(edge);
    const x = edge.includes("l") ? left : edge.includes("r") ? right : (left + right) / 2;
    const y = edge.includes("t") ? top : edge.includes("b") ? bottom : (top + bottom) / 2;
    const inverse = matrix.inverse();
    const local = inverse.transformPoint({ x: dx, y: dy, w: 0 });
    const point = matrix.transformPoint({ x, y });
    const move = matrix.transformPoint({ x: across ? local.x : 0, y: down ? local.y : 0, w: 0 });
    if (across && down)
      return inverse.transformPoint({
        x: shift("x", move.x, [point.x]),
        y: shift("y", move.y, [point.y]),
        w: 0,
      });
    // A single edge moves along one local axis, even on a rotated clip.
    const a = across ? matrix.a : matrix.c,
      b = across ? matrix.b : matrix.d;
    const delta =
      Math.abs(a) > Math.abs(b)
        ? shift("x", move.x, [point.x]) / a
        : shift("y", move.y, [point.y]) / b;
    return { x: across ? delta : 0, y: down ? delta : 0 };
  }
  return { guides, shift, scale, crop };
}
