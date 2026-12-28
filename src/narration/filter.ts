export const dbGain = (db: number) => 10 ** (db / 20);
export const toDb = (x: number) => 20 * Math.log10(Math.max(1e-9, x));

export class Filter {
  private x = 0;
  private y = 0;
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;

  constructor(b0: number, b1: number, b2: number, a1: number, a2: number) {
    this.b0 = b0;
    this.b1 = b1;
    this.b2 = b2;
    this.a1 = a1;
    this.a2 = a2;
  }
  tick(v: number) {
    const out = v * this.b0 + this.x;
    this.x = v * this.b1 - out * this.a1 + this.y;
    this.y = v * this.b2 - out * this.a2;
    return out;
  }
  magnitude(w: number) {
    const power = (a: number, b: number, c: number) =>
      (a + b * Math.cos(w) + c * Math.cos(2 * w)) ** 2 +
      (b * Math.sin(w) + c * Math.sin(2 * w)) ** 2;
    return Math.sqrt(power(this.b0, this.b1, this.b2) / power(1, this.a1, this.a2));
  }
}
