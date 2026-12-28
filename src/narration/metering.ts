// Three fractional phases plus the original samples estimate 4x intersample peaks.
const phases = [0.25, 0.5, 0.75].map((t) => {
  const coefficients = Array.from({ length: 16 }, (_, i) => {
    const x = Math.PI * (i - 7 - t);
    return (Math.sin(x) / x) * (0.5 + 0.5 * Math.cos(x / 8));
  });
  const sum = coefficients.reduce((a, b) => a + b, 0);
  return coefficients.map((c) => c / sum);
});
export class PeakDetector {
  private history = new Float32Array(16);
  private pos = 0;
  peak = 0;
  update(value: number) {
    this.history[this.pos] = value;
    this.pos = (this.pos + 1) & 15;
    this.peak = Math.max(this.peak, Math.abs(value));
    for (let j = 0; j < 3; j++) {
      let x = 0;
      for (let i = 0; i < 16; i++) x += phases[j][i] * this.history[(this.pos + i) & 15];
      this.peak = Math.max(this.peak, Math.abs(x));
    }
  }
}

// Follow the sample peak in dB, independently of the integrated true peak.
export class PeakHold {
  private db = -Infinity;
  private releaseAt = 0;

  push(db: number, seconds: number) {
    const falling = this.db - Math.max(0, seconds - this.releaseAt) * 12;
    if (db >= falling) {
      this.releaseAt = seconds + 1.5;
      this.db = db;
    } else if (seconds > this.releaseAt) {
      this.releaseAt = seconds;
      this.db = falling;
    }
    return this.db;
  }
}

export class LoudnessRange {
  private bins = new Uint32Array(1201);
  private count = 0;
  private total = 0;
  push(short: number) {
    if (short >= -70) {
      this.bins[Math.min(1200, Math.round((short + 70) * 10))]++;
      this.total += 10 ** (short / 10);
      this.count++;
    }
    if (!this.count) return NaN;
    const start = Math.max(0, Math.round((10 * Math.log10(this.total / this.count) + 50) * 10));
    let count = this.count;
    for (let i = 0; i < start; i++) count -= this.bins[i];
    let n = 0,
      low = -1;
    for (let i = start; i < this.bins.length; i++) {
      n += this.bins[i];
      if (low < 0 && n >= count * 0.1) low = i;
      if (n >= count * 0.95) return (i - low) / 10;
    }
    return NaN;
  }
}
