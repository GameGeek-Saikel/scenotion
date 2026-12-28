import { Filter, toDb } from "./filter.ts";
import { PeakDetector, LoudnessRange } from "./metering.ts";

import type { Reading } from "./audioModel.ts";
export { standards, defaultTarget, loudnessTargetRange, targetFor, type Reading, type Standard } from "./audioModel.ts";

// BS.1770 K weighting. Derive coefficients at the actual processing rate.
function weighting(rate: number) {
  const k = Math.tan((Math.PI * 1681.974450955533) / rate),
    q = 0.7071752369554196;
  const vh = 10 ** (3.999843853973347 / 20),
    vb = vh ** 0.4996667741545416;
  const a = 1 + k / q + k * k;
  const shelf = new Filter(
    (vh + (vb * k) / q + k * k) / a,
    (2 * (k * k - vh)) / a,
    (vh - (vb * k) / q + k * k) / a,
    (2 * (k * k - 1)) / a,
    (1 - k / q + k * k) / a,
  );
  const h = Math.tan((Math.PI * 38.13547087602444) / rate),
    r = 0.5003270373238773,
    d = 1 + h / r + h * h;
  const high = new Filter(1, -2, 1, (2 * (h * h - 1)) / d, (1 - h / r + h * h) / d);
  return (v: number) => high.tick(shelf.tick(v));
}
const lu = (v: number) => -0.691 + 10 * Math.log10(v);
export class Meter {
  private l;
  private r;
  private samples = 0;
  private power = 0;
  private lp = 0;
  private rp = 0;
  private history: number[] = [];
  private absolute = 0;
  private blocks = 0;
  private total = 0;
  private elapsed = 0;
  // 0.1 LU bins keep relative gating bounded on long sessions.
  private counts = new Uint32Array(1201);
  private sums = new Float64Array(1201);
  private range = new LoudnessRange();
  private peakL?: PeakDetector;
  private peakR?: PeakDetector;
  private rate: number;
  private gated: boolean;

  constructor(rate: number, gated = true, truePeak = false) {
    this.rate = rate;
    this.gated = gated;
    if (truePeak) {
      this.peakL = new PeakDetector();
      this.peakR = new PeakDetector();
    }
    this.l = weighting(rate);
    this.r = weighting(rate);
  }
  push(left: Float32Array, right?: Float32Array, n = left.length) {
    let reading: Reading | undefined;
    for (let i = 0; i < n; i++) {
      const x = left[i],
        y = right ? right[i] : 0;
      this.peakL?.update(x);
      if (right) this.peakR?.update(y);
      this.lp = Math.max(this.lp, Math.abs(x));
      this.rp = Math.max(this.rp, Math.abs(y));
      this.power += this.l(x) ** 2 + this.r(y) ** 2;
      if (++this.samples < this.rate / 10) continue;
      const block = this.power / this.samples;
      this.total += block;
      this.elapsed++;
      const h = this.history;
      h.push(block);
      if (h.length > 30) h.shift();
      const mean = (length: number) =>
        h.length >= length ? h.slice(-length).reduce((a, b) => a + b, 0) / length : 0;
      const m = mean(4);
      let integrated = lu(this.total / this.elapsed);
      if (this.gated) {
        if (lu(m) > -70) {
          const bin = Math.min(1200, Math.round((lu(m) + 70) * 10));
          this.counts[bin]++;
          this.sums[bin] += m;
          this.absolute += m;
          this.blocks++;
        }
        let sum = 0,
          count = 0;
        if (this.blocks) {
          const from = Math.max(0, Math.floor((lu(this.absolute / this.blocks) + 60) * 10) + 1);
          for (let j = from; j < this.counts.length; j++) {
            sum += this.sums[j];
            count += this.counts[j];
          }
        }
        integrated = lu(count ? sum / count : 0);
      }
      const short = lu(mean(30));
      reading = {
        peak: toDb(Math.max(this.peakL?.peak ?? this.lp, this.peakR?.peak ?? this.rp)),
        lra: this.range.push(short),
        left: toDb(this.lp),
        right: toDb(this.rp),
        momentary: lu(m),
        short,
        integrated,
        gr: 0,
        ess: 0,
      };
      this.lp = this.rp = this.samples = this.power = 0;
    }
    return reading;
  }
}
