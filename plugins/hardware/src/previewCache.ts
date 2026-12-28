import { signal } from "@preact/signals";

export function capacity(mb: number, width: number, height: number) {
  if (width <= 0 || height <= 0 || mb <= 0) return 0;
  return Math.floor((mb * 1024 ** 2) / (width * height * 4));
}

// A foreground seek always wins. Finish the in-flight decode before handing
// the same layer decoders back to the player.
export class PreviewCache {
  readonly available = signal(false);
  readonly progress = signal<number | null>(null);
  private generation = 0;
  private pending?: Promise<void>;
  private prepare?: (valid: () => boolean, report: (n: number) => void) => Promise<void>;

  offer(prepare: PreviewCache["prepare"]) {
    this.prepare = prepare;
    this.available.value = !!prepare && !this.pending;
  }
  cancel() {
    this.generation++;
    this.progress.value = null;
    return this.pending;
  }
  async start() {
    if (!this.prepare || this.pending) return;
    const generation = ++this.generation;
    const valid = () => generation === this.generation;
    this.available.value = false;
    this.progress.value = 0;
    try {
      this.pending = this.prepare(valid, n => {
        if (valid()) this.progress.value = Math.round(n * 100);
      });
      await this.pending;
    } finally {
      this.pending = undefined;
      this.available.value = !!this.prepare;
      this.progress.value = null;
    }
  }
}
