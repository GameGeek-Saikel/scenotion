import { Filter, dbGain, toDb } from "./filter.ts";
import { defaultTarget, Meter } from "./loudness.ts";
import { type Band, type Channel, type EqShape, type EqType, type EffectType, effectTypes } from "./audioModel.ts";
export * from "./audioModel.ts";
export function eqShapeOf(band: Band, index: number): EqShape {
  return band.shape ?? (index === 0 ? "highPass" : index === 5 ? "lowPass" : "peak");
}

export function isCutoff(shape: EqShape): shape is "highPass" | "lowPass" {
  return shape === "highPass" || shape === "lowPass";
}
export function effectOrder(c: Channel): EffectType[] {
  return (
    c.order ??
    effectTypes.filter((k) =>
      k === "pan" ? !!(c.pan || c.depth || c.rotation || c.width !== 100) : c[k],
    )
  );
}

export function eqTypeOf(c: Pick<Channel, "eqType" | "proportionalQ">): EqType {
  return c.eqType ?? (c.proportionalQ ? "focusrite" : "digital");
}
export { dbGain, toDb } from "./filter.ts";
export function reduction(db: number, c: Channel) {
  const diff = db - c.threshold,
    k = c.knee * 0.24;
  const over = Math.abs(diff) * 2 < k ? (diff + k / 2) ** 2 / (2 * k) : Math.max(0, diff);
  return over * (1 - 1 / c.ratio);
}

function biquad(
  rate: number,
  hz: number,
  q: number,
  kind: "peak" | "band" | "low" | "high",
  db = 0,
) {
  const w = 2 * Math.PI * Math.min(0.49, hz / rate),
    cos = Math.cos(w),
    alpha = Math.sin(w) / (2 * q);
  const a = dbGain(db / 2),
    d = 1 + alpha / a;
  const pair =
    kind === "peak"
      ? [1 + alpha * a, -2 * cos, 1 - alpha * a]
      : kind === "band"
        ? [alpha, 0, -alpha]
        : kind === "high"
          ? [(1 + cos) / 2, -1 - cos, (1 + cos) / 2]
          : [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
  return new Filter(pair[0] / d, pair[1] / d, pair[2] / d, (-2 * cos) / d, (1 - alpha / a) / d);
}

function shelf(rate: number, b: Band, q: number, shape: "lowShelf" | "highShelf") {
  const w = 2 * Math.PI * Math.min(0.49, b.hz / rate);
  const a = dbGain(b.db / 2),
    plus = a + 1,
    minus = a - 1;
  const sign = shape === "lowShelf" ? 1 : -1;
  const cos = sign * Math.cos(w),
    beta = (Math.sqrt(a) * Math.sin(w)) / q;
  const den = plus + minus * cos + beta;
  return new Filter(
    (a * (plus - minus * cos + beta)) / den,
    (2 * sign * a * (minus - plus * cos)) / den,
    (a * (plus - minus * cos - beta)) / den,
    (-2 * sign * (minus + plus * cos)) / den,
    (plus + minus * cos - beta) / den,
  );
}

export function equalizer(rate: number, bands: Band[], type: EqType = "digital") {
  const filters: Filter[] = [];
  for (const [i, b] of bands.entries()) {
    if (!b.on) continue;
    const shape = eqShapeOf(b, i);
    if (!isCutoff(shape)) {
      let q = b.q;
      if (type === "ssl4k") q *= 0.7;
      else if (type === "nevev") q *= shape === "peak" ? 0.9 : 0.6;
      else if (type === "focusrite") q *= dbGain(Math.abs(b.db) / 2) * 1.15;
      filters.push(
        shape === "peak" ? biquad(rate, b.hz, q, "peak", b.db) : shelf(rate, b, q, shape),
      );
    } else {
      // Cascade Butterworth sections, including a first-order section for odd slopes.
      const order = b.slope / 6;
      const low = shape === "lowPass";
      if (order % 2) {
        const k = Math.tan(Math.PI * Math.min(0.49, b.hz / rate)),
          g = (low ? k : 1) / (1 + k);
        filters.push(new Filter(g, low ? g : -g, 0, (k - 1) / (1 + k), 0));
      }
      for (let j = 0; j < Math.floor(order / 2); j++) {
        const q = 1 / (2 * Math.sin(((2 * j + 1) * Math.PI) / (2 * order)));
        filters.push(biquad(rate, b.hz, q, low ? "low" : "high"));
      }
    }
  }
  return filters;
}

// Link the two detectors to preserve the stereo image during a dynamic cut.
class DynamicBand {
  private env = 0;
  private left;
  private right;
  private attack;
  private release;
  private threshold;
  private depth;
  x = 0;
  y = 0;
  constructor(rate: number, b: Band) {
    this.left = biquad(rate, b.hz, b.q, "band");
    this.right = biquad(rate, b.hz, b.q, "band");
    this.threshold = dbGain(b.threshold ?? -24);
    this.depth = 1 - dbGain(-(b.dynamic ?? 0));
    this.attack = 1 - Math.exp(-1 / (rate * 0.006));
    this.release = 1 - Math.exp(-1 / (rate * 0.12));
  }
  tick(a: number, b: number) {
    const x = this.left.tick(a),
      y = this.right.tick(b);
    const level = Math.max(Math.abs(x), Math.abs(y));
    this.env += (level - this.env) * (level > this.env ? this.attack : this.release);
    const cut = this.env > this.threshold ? this.depth * (1 - this.threshold / this.env) : 0;
    this.x = x * cut;
    this.y = y * cut;
  }
}

class Envelope {
  private value = 0;
  private hold = 0;
  private attack = 1;
  private release = 1;
  private duration = 0;
  configure(rate: number, attack: number, hold: number, release: number) {
    this.attack = 1 - Math.exp(-1000 / (rate * attack));
    this.duration = (rate * hold) / 1000;
    this.release = 1 - Math.exp(-1000 / (rate * release));
  }
  tick(level: number) {
    if (level > this.value) {
      this.value += (level - this.value) * this.attack;
      this.hold = this.duration;
    } else if (this.hold > 0) this.hold--;
    else this.value += (level - this.value) * this.release;
    return this.value;
  }
}

export class Strip {
  private dynamic: DynamicBand[] = [];
  private bands: Filter[][] = [];
  private detectors: Filter[] = [];
  private env = 0;
  private sib = 0;
  private edge = 0;
  private delay = 0;
  private gain = 1;
  private attack = 0;
  private release = 0;
  private rise = 0;
  private fall = 0;
  private left = 1;
  private right = 1;
  private last = "";
  private target = 1;
  private makeup = 1;
  private trim = 1;
  private order: EffectType[] = [];
  private settings!: Channel;
  private listen = false;
  private normalizer?: Meter;
  private goal = defaultTarget;
  private adjustment = 1;
  private adjusted = 1;
  private block = 0;
  private initializing = true;
  private gateEnv = new Envelope();
  private limiterEnv = new Envelope();
  keyPeak = 0;
  inputPeak = 0;
  gateGr = 0;
  limitGr = 0;
  gr = 0;
  ess = 0;

  private rate: number;

  constructor(rate: number, c: Channel) {
    this.rate = rate;
    this.configure(c);
    this.gain = this.target;
  }
  configure(c: Channel, muted = false, listen = false, goal = defaultTarget) {
    this.goal = goal;
    this.order = c.bypass
      ? []
      : effectOrder(c).filter((k) => (k === "pan" ? c.panEnabled !== false : c[k]));
    if (this.order.includes("normalize")) this.normalizer ??= new Meter(this.rate);
    else {
      this.normalizer = undefined;
      this.adjusted = this.adjustment = 1;
      this.block = 0;
    }
    const ms = (value: number) => 1 - Math.exp(-1000 / (this.rate * value));
    this.gateEnv.configure(this.rate, c.gateAttack ?? 0.5, c.gateHold ?? 0, c.gateRelease ?? 93);
    this.limiterEnv.configure(
      this.rate,
      c.limitAttack ?? 0.71,
      c.limitHold ?? 0,
      c.limitRelease ?? 93,
    );
    this.attack = ms(c.attack);
    this.release = ms(c.release);
    const speed = { slow: 2, medium: 1, fast: 0.4 }[c.response];
    this.rise = ms(1.2 * speed);
    this.fall = ms(65 * speed);
    const key = JSON.stringify([
      c.bands,
      eqTypeOf(c),
      c.range,
      c.frequency,
      c.eq,
      c.deEss,
      c.bypass,
    ]);
    if (key !== this.last) {
      this.dynamic = c.bands
        .filter((b, i) => b.dynamic && b.on && !isCutoff(eqShapeOf(b, i)))
        .map((b) => new DynamicBand(this.rate, b));
      this.bands = [0, 1].map(() => equalizer(this.rate, c.bands, eqTypeOf(c)));
      this.detectors = [0, 1].map(() =>
        biquad(
          this.rate,
          c.frequency,
          c.range === "narrow" ? 3 : c.range === "wide" ? 1 : Math.SQRT1_2,
          c.range === "high" ? "high" : "band",
        ),
      );
      this.last = key;
    }
    this.target = muted ? 0 : dbGain(c.db);
    if (this.initializing) this.gain = this.target;
    this.trim = dbGain(c.trim);
    this.makeup = dbGain(c.makeup);
    const angle = (c.rotation * Math.PI) / 180;
    const p = Math.max(
      -1,
      Math.min(1, (c.pan / 100) * Math.cos(angle) + (1 - c.depth / 50) * Math.sin(angle)),
    );
    const depth =
      (1 - (1 - c.depth / 50) * Math.cos(angle) + (c.pan / 100) * Math.sin(angle)) / 2;
    const distance = dbGain(-6 * Math.max(0, depth));
    const diffuse = (c.spread ?? 0) / 100;
    this.left = distance * Math.min(1, 1 - p * (1 - diffuse));
    this.right = distance * Math.min(1, 1 + p * (1 - diffuse));
    this.settings = c;
    this.listen = listen;
    this.gr = this.ess = this.gateGr = this.limitGr = 0;
  }
  process(
    l: Float32Array,
    r: Float32Array | undefined,
    n = l.length,
    keyL?: Float32Array,
    keyR?: Float32Array,
    monoInput = false,
  ) {
    this.initializing = false;
    const c = this.settings;
    const outputRight = r;
    if (monoInput) r = undefined;
    for (const kind of this.order) {
      if (kind === "normalize") {
        this.normalize(l, r, n);
        continue;
      }
      if (kind === "pan") {
        if (!r && outputRight) {
          r = outputRight;
          r.set(l.subarray(0, n));
        }
        const width =
          c.width * (c.extend === undefined || c.extend <= -60 ? 1 : 1 + dbGain(c.extend));
        if (r)
          for (let i = 0; i < n; i++) {
            const mid = (l[i] + r[i]) * 0.5,
              side = ((l[i] - r[i]) * width) / 200;
            l[i] = (mid + side) * this.left;
            r[i] = (mid - side) * this.right;
          }
        continue;
      }
      const limit = dbGain(c.ceiling);
      const threshold = dbGain(c.floor);
      const minimumGateGain = dbGain(-(c.gateRange ?? 60));
      for (let i = 0; i < n; i++) {
        let a = l[i],
          b = r ? r[i] : a;
        if (kind === "deEss") {
          const x = this.detectors[0].tick(a),
            y = this.detectors[1].tick(b);
          const high = Math.max(Math.abs(x), Math.abs(y)),
            level = Math.max(Math.abs(a), Math.abs(b));
          this.sib += (high - this.sib) * (high > this.sib ? this.rise : this.fall);
          this.edge += (level - this.edge) * (level > this.edge ? this.rise : this.fall);
          const amount =
            (c.amount / 100) *
            Math.min(1, Math.max(0, ((this.sib - 0.002) / (this.edge + 0.0001)) * 1.5 - 0.18));
          this.ess = -toDb(1 - amount);
          a = this.listen ? x * amount : a - x * amount;
          b = this.listen ? y * amount : b - y * amount;
        }
        if (kind === "dynamics") {
          const level = Math.max(Math.abs(a), Math.abs(b));
          this.inputPeak = Math.max(this.inputPeak, level);
          const detector =
            c.sidechain === undefined
              ? level
              : Math.max(Math.abs(keyL?.[i] ?? 0), Math.abs(keyR?.[i] ?? 0));
          this.keyPeak = Math.max(this.keyPeak, detector);
          if (detector > this.env) {
            this.env += (detector - this.env) * this.attack;
            this.delay = (this.rate * c.hold) / 1000;
          } else if (this.delay > 0) this.delay--;
          else this.env += (detector - this.env) * this.release;
          this.gr = c.compressor ? reduction(toDb(this.env), c) : 0;
          const gate = c.gate
            ? Math.max(
                minimumGateGain,
                Math.min(
                  1,
                  (this.gateEnv.tick(level) / threshold) **
                    (c.expander ? (c.gateRatio ?? 2) - 1 : 2),
                ),
              )
            : 1;
          this.gateGr = -toDb(gate);
          const wet = dbGain(-this.gr) * gate * this.makeup;
          let g = wet + ((1 - wet) * c.dry) / 100;
          if (c.limiter) {
            const envelope = this.limiterEnv.tick(level * g);
            const attenuation = Math.min(1, limit / Math.max(level * g, envelope, 1e-12));
            this.limitGr = -toDb(attenuation);
            g *= attenuation;
          }
          a *= g;
          b *= g;
        }
        if (kind === "eq") {
          for (let j = 0; j < this.bands[0].length; j++) {
            a = this.bands[0][j].tick(a);
            b = this.bands[1][j].tick(b);
          }
          for (let j = 0; j < this.dynamic.length; j++) {
            const band = this.dynamic[j];
            band.tick(a, b);
            a -= band.x;
            b -= band.y;
          }
          a *= this.trim;
          b *= this.trim;
        }
        l[i] = a;
        if (r) r[i] = b;
      }
    }
    for (let i = 0; i < n; i++) {
      this.gain += (this.target - this.gain) * 0.01;
      l[i] *= this.gain;
      if (r) r[i] *= this.gain;
    }
    if (!r && outputRight) outputRight.set(l.subarray(0, n));
  }

  private normalize(l: Float32Array, r: Float32Array | undefined, n: number) {
    // Follow the recent K-weighted signal, limiting the correction to ±12 dB.
    let start = 0;
    while (start < n) {
      const end = this.normalizer ? Math.min(n, start + this.rate / 10 - this.block) : n;
      let measurement;
      if (this.normalizer) {
        measurement = this.normalizer.push(l.subarray(start, end), r?.subarray(start, end));
        this.block = (this.block + end - start) % (this.rate / 10);
      }
      for (let i = start; i < end; i++) {
        this.adjusted += ((this.adjustment - this.adjusted) * 4) / this.rate;
        l[i] *= this.adjusted;
        if (r) r[i] *= this.adjusted;
      }
      start = end;
      if (measurement) {
        const level = Number.isFinite(measurement.short)
          ? measurement.short
          : measurement.momentary;
        if (level > -60) this.adjustment = dbGain(Math.max(-12, Math.min(12, this.goal - level)));
      }
    }
  }
}
