export type Complex = readonly [real: number, imaginary: number];
export type Vec3 = readonly [number, number, number];

export function stepAt<T>(steps: readonly T[], progress: number) {
  if (!steps.length || !Number.isFinite(progress)) throw RangeError("Expected steps and finite progress");
  const cursor = Math.max(0, Math.min(1, progress)) * steps.length;
  const index = Math.min(steps.length - 1, Math.floor(cursor));
  return { index, step: steps[index], fraction: cursor - index };
}

/** Radix-2, forward transform. Each stage records the input indices and twiddle of every butterfly. */
export function fftTrace(samples: readonly (number | Complex)[]) {
  const n = samples.length;
  if (!n || n > 65536 || (n & (n - 1))) throw RangeError("Expected 1–65536 samples, power of two");
  const bits = Math.log2(n);
  const order = Array.from({ length: n }, (_, i) => {
    let reversed = 0;
    for (let b = 0; b < bits; b++, i >>= 1) reversed = reversed * 2 + (i & 1);
    return reversed;
  });
  const input = samples.map((s): Complex => {
    const value: Complex = typeof s === "number" ? [s, 0] : s;
    if (!value.every(Number.isFinite)) throw RangeError("Expected finite samples");
    return value;
  });
  const values = order.map(i => input[i]);
  const initial = values.slice();
  const stages = [];
  for (let size = 2; size <= n; size *= 2) {
    const butterflies = [];
    for (let start = 0; start < n; start += size) for (let k = 0; k < size / 2; k++) {
      const a = start + k, b = a + size / 2;
      const angle = -2 * Math.PI * k / size;
      const twiddle: Complex = [Math.cos(angle), Math.sin(angle)];
      const [re, im] = values[a], [x, y] = values[b];
      const u = twiddle[0] * x - twiddle[1] * y;
      const v = twiddle[1] * x + twiddle[0] * y;
      values[a] = [re + u, im + v];
      values[b] = [re - u, im - v];
      butterflies.push({ a, b, twiddle });
    }
    stages.push({ size, butterflies, values: values.slice() });
  }
  return { input, order, initial, stages, output: values };
}

const axes = [0, 1, 2] as const;
const vec = (fn: (axis: 0 | 1 | 2) => number): Vec3 => [fn(0), fn(1), fn(2)];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit(direction: Vec3) {
  const length = Math.hypot(...direction);
  if (!(length > 0 && Number.isFinite(length))) throw RangeError("Expected a nonzero direction");
  return vec(i => direction[i] / length);
}

/** Traverse unit cells in [0, size). Distances are measured from the ray origin. */
export function voxelTrace(origin: Vec3, direction: Vec3, size: Vec3) {
  if (!origin.every(Number.isFinite) || !size.every(n => Number.isInteger(n) && n > 0 && n <= 4096))
    throw RangeError("Invalid grid");
  const ray = unit(direction);
  const steps: { cell: Vec3; enter: number; exit: number }[] = [];
  let enter = 0, end = Infinity;
  for (const i of axes) {
    if (!ray[i]) {
      if (origin[i] < 0 || origin[i] >= size[i]) return steps;
      continue;
    }
    const a = -origin[i] / ray[i], b = (size[i] - origin[i]) / ray[i];
    enter = Math.max(enter, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
  }
  if (enter >= end) return steps;
  const cell = axes.map(i => {
    const p = origin[i] + enter * ray[i];
    return Math.max(0, Math.min(size[i] - 1, ray[i] < 0 ? Math.ceil(p) - 1 : Math.floor(p)));
  });
  const next = axes.map(i => ray[i] === 0 ? Infinity :
    (cell[i] + Number(ray[i] > 0) - origin[i]) / ray[i]);
  while (axes.every(i => cell[i] >= 0 && cell[i] < size[i])) {
    const exit = Math.min(...next, end);
    if (exit > enter) steps.push({ cell: vec(i => cell[i]), enter, exit });
    if (exit >= end) break;
    // Advance tied axes together to skip cells touched only at an edge or corner.
    for (const i of axes) if (next[i] <= exit + 8 * Number.EPSILON * Math.max(1, Math.abs(exit))) {
      cell[i] += Math.sign(ray[i]);
      next[i] += Math.abs(1 / ray[i]);
    }
    enter = exit;
  }
  return steps;
}

export type Sphere = { center: Vec3; radius: number };

/** Follow specular reflections. A final miss has no sphere or surface normal. */
export function rayTrace(origin: Vec3, direction: Vec3, spheres: readonly Sphere[], maxBounces = 4) {
  if (!Number.isInteger(maxBounces) || maxBounces < 0 || maxBounces > 256 || !origin.every(Number.isFinite) ||
      spheres.some(s => !s.center.every(Number.isFinite) || !Number.isFinite(s.radius) || s.radius <= 0))
    throw RangeError("Invalid ray or sphere");
  let ray = unit(direction);
  const steps: { origin: Vec3; direction: Vec3; hit?: {
    sphere: number; distance: number; point: Vec3; normal: Vec3; reflected: Vec3;
  } }[] = [];
  for (let bounce = 0; bounce <= maxBounces; bounce++) {
    let distance = Infinity, sphere = -1;
    for (const [index, s] of spheres.entries()) {
      const offset = vec(i => origin[i] - s.center[i]);
      const halfB = dot(offset, ray);
      const delta = halfB ** 2 - dot(offset, offset) + s.radius ** 2;
      if (delta < 0) continue;
      for (const t of [-halfB - Math.sqrt(delta), -halfB + Math.sqrt(delta)]) {
        if (t > 1e-7 && t < distance) { distance = t; sphere = index; }
      }
    }
    if (sphere < 0) { steps.push({ origin, direction: ray }); break; }
    const point = vec(i => origin[i] + ray[i] * distance);
    const normal = unit(vec(i => point[i] - spheres[sphere].center[i]));
    const reflected = unit(vec(i => ray[i] - 2 * dot(normal, ray) * normal[i]));
    steps.push({ origin, direction: ray, hit: { sphere, distance, point, normal, reflected } });
    origin = point;
    ray = reflected;
  }
  return steps;
}
