import type { ColorNode, Triple } from "./grading";

const limit = (value: number, bound: number) => Math.max(-bound, Math.min(bound, value));

// Invert the two white-balance controls while keeping their average gain at 1.
export function whiteBalance(sample: Triple) {
  if (Math.min(...sample) < .018) return;
  const [r, g, b] = sample.map(v => 1 / v);
  const mean = (r + g + b) / 3;
  return {
    temperature: Math.round(limit((r - b) / mean * 150, 100)),
    tint: Math.round(limit((1 - g / mean) * 400, 100)),
  };
}

// Use the current node input. Avoid estimating a cast from black bars, clipped
// highlights, transparent pixels or objects with strongly saturated colors.
export function autoColor(data: Uint8ClampedArray): ColorNode | undefined {
  const bins = new Uint32Array(256);
  let count = 0, weight = 0;
  const average: Triple = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (data[i + 3] < 128 || Math.max(r, g, b) <= 3) continue;
    const y = Math.round(.2126 * r + .7152 * g + .0722 * b);
    bins[y]++;
    count++;
    const high = Math.max(r, g, b), low = Math.min(r, g, b);
    if (y < 28 || high > 248 || low < high * .62) continue;
    const w = (low / high) ** 4;
    weight += w;
    average[0] += r * w;
    average[1] += g * w;
    average[2] += b * w;
  }
  if (!count) return;
  const quantile = (fraction: number) => {
    let acc = 0;
    for (let i = 0; i < bins.length; i++) {
      acc += bins[i];
      if (acc >= fraction * count) return i / 255;
    }
    return 1;
  };
  const low = quantile(.01), mid = quantile(.5), high = quantile(.99);
  const balance = weight > count * .025
    ? whiteBalance(average.map(n => n / (weight * 255)) as Triple) : undefined;
  const exposure = limit(Math.min(.7 * Math.log2(.46 / Math.max(.03, mid)), Math.log2(.98 / high)), 1.5);
  const gain = 2 ** exposure;
  const pivot = Math.max(.12, Math.min(.8, mid * gain));
  const contrast = high - low < .08 ? 1 : Math.max(1, Math.min(1.35,
    .9 / ((high - low) * gain), (.99 - pivot) / Math.max(.01, high * gain - pivot)));
  return {
    ...balance, exposure: +exposure.toFixed(2), contrast: +contrast.toFixed(2), pivot: +pivot.toFixed(3),
  };
}
