export const maxNodes = 16;
export const maxStills = 100;
export const maxRecentLuts = 16;
export const maxPoints = 24;
export const maxSamples = 8;
export const secondaryCurves = ["hueHue", "hueSat", "hueLum", "lumSat", "satSat", "satLum"] as const;
export type SecondaryCurve = typeof secondaryCurves[number];
export type CurveMode = "custom" | SecondaryCurve;
export const channels = ["y", "r", "g", "b"] as const;
export const wheels = ["lift", "gamma", "gain", "offset"] as const;
export const bandHues = { red: 0, orange: 30, yellow: 60, green: 120, cyan: 180, blue: 240, purple: 270, magenta: 300 };
export const bands = Object.keys(bandHues) as (keyof typeof bandHues)[];
export type Band = keyof typeof bandHues;
export type Channel = typeof channels[number];
export type Wheel = typeof wheels[number];
export type Point = [number, number];
export type Triple = [number, number, number];
export type Balance = [number, number, number, number];
export type WindowMask = {
  shape: "ellipse" | "rectangle";
  x: number; y: number; width: number; height: number;
  feather: number; invert?: boolean;
};
export type KeySample = {
  color: Triple;
  // HSL center in degrees and percentages. Omit to follow the original sample.
  center?: Triple;
  hue: number; saturation: number; lightness: number;
};
export type Qualifier = KeySample & {
  samples?: (KeySample & { subtract?: boolean })[];
  softness: number;
  black?: number; white?: number; blur?: number; denoise?: number;
  invert?: boolean;
};
export type CustomLook = { preset: "custom"; cube: string; name: string };
export type Look = { preset: "contrast" | "warm" | "mono" } | CustomLook;

export const primaryRanges = {
  // Minimum, maximum, neutral value and input step.
  temperature: [-100, 100, 0, 1],
  tint: [-100, 100, 0, 1],
  exposure: [-5, 5, 0, .01],
  contrast: [0, 2, 1, .01],
  pivot: [0, 1, .435, .001],
  vibrance: [-100, 100, 0, 1],
  shadows: [-100, 100, 0, 1],
  highlights: [-100, 100, 0, 1],
  saturation: [0, 200, 100, 1],
  hue: [-180, 180, 0, 1],
} as const;

export type Primary = keyof typeof primaryRanges;
export type ColorNode = Partial<Record<Primary, number>> & Partial<Record<Wheel, Balance>> & {
  name?: string;
  locked?: boolean;
  disabled?: boolean;
  mix?: number;
  curves?: Partial<Record<Channel, Point[]>>;
  secondary?: Partial<Record<SecondaryCurve, Point[]>>;
  bands?: Partial<Record<Band, Triple>>;
  qualifier?: Qualifier;
  window?: WindowMask;
  look?: Look;
  lutMix?: number;
};
export type GradeStill = { file: string; name: string; nodes: ColorNode[] };
export const identityCurve: Point[] = [[0, 0], [1, 1]];
export const flatCurve: Point[] = [[0, .5], [1, .5]];
export const neutral: Balance = [0, 0, 0, 0];

export function rgbToHsl([r, g, b]: Triple): Triple {
  const lo = Math.min(r, g, b), hi = Math.max(r, g, b);
  const d = hi - lo, l = (hi + lo) / 2;
  if (!d) return [0, 0, l];
  const h = hi === r ? (g - b) / d : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h + 6) % 6) * 60, d / (1 - Math.abs(2 * l - 1)), l];
}

export function sampleCenter(sample: KeySample): Triple {
  if (sample.center) return sample.center;
  const [h, s, l] = rgbToHsl(sample.color);
  return [h, s * 100, l * 100];
}

export function huePosition(hue: number) {
  return ((hue + 30) % 360) / 360;
}

export function curvePosition(mode: SecondaryCurve, color: Triple) {
  if (mode === "lumSat") return color[0] * .2126 + color[1] * .7152 + color[2] * .0722;
  const [h, s] = rgbToHsl(color);
  return mode.startsWith("hue") ? huePosition(h) : s;
}

// Interpolate each segment without overshooting the adjacent control points.
export function sampleCurve(points: Point[], x: number) {
  let i = 0;
  while (i < points.length - 2 && points[i + 1][0] < x) i++;
  const [x0, y0] = points[i], [x1, y1] = points[i + 1];
  const slope = (k: number) => (points[k + 1][1] - points[k][1]) / (points[k + 1][0] - points[k][0]);
  const tangent = (k: number) => {
    if (!k) return slope(0);
    if (k === points.length - 1) return slope(k - 1);
    const a = slope(k - 1), b = slope(k);
    return a * b > 0 ? 2 * a * b / (a + b) : 0;
  };
  const dx = x1 - x0, t = (x - x0) / dx;
  return y0 + (y1 - y0) * t * t * (3 - 2 * t) +
    dx * t * (1 - t) * ((1 - t) * tangent(i) - t * tangent(i + 1));
}

export function curveTable(curves: ColorNode["curves"]) {
  const bytes = new Uint8ClampedArray(256 * 4);
  channels.forEach((key, c) => {
    const points = curves?.[key];
    for (let i = 0; i < 256; i++) bytes[i * 4 + c] = points ? sampleCurve(points, i / 255) * 255 : i;
  });
  return bytes;
}

// Store the six adjustments in two RGB rows. Byte 128 represents exactly zero.
export function secondaryTable(curves: NonNullable<ColorNode["secondary"]>) {
  const bytes = new Uint8Array(512 * 6).fill(128);
  secondaryCurves.forEach((key, c) => {
    const points = curves[key];
    if (!points) return;
    const start = c < 3 ? c : 512 * 3 + c - 3;
    for (let i = 0; i < 512; i++)
      bytes[start + i * 3] = Math.round(128 + (sampleCurve(points, i / 511) - .5) * 254);
  });
  return bytes;
}

// Anchor both neighbors so that adjusting a picked color leaves distant colors alone.
export function isolateRange(points: Point[], x: number, cyclic: boolean) {
  const next = points.slice();
  const nearby = (at: number) => next.findIndex(p => Math.abs(p[0] - at) < .008);
  const anchor = (at: number) => {
    if (at < 0 || at > 1) {
      if (!cyclic) return;
      at = (at + 1) % 1;
    }
    if (nearby(at) === -1 && next.length < maxPoints)
      next.push([at, sampleCurve(points, at)]);
  };
  anchor(x);
  anchor(x - 1 / 12);
  anchor(x + 1 / 12);
  next.sort((a, b) => a[0] - b[0]);
  return { points: next, index: nearby(x) };
}
