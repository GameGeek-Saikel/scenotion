// Keep only the current and upcoming PCM blocks in the browser. Use sample
// offsets for seeks and schedule all sources against the same context clock.
const seconds = 8;
type Block = { buffer: AudioBuffer; direction: 1 | -1 };

export class Stem {
  private data = new Map<number, Block>();
  private pending = new Set<number>();
  private sources = new Map<number, AudioBufferSourceNode>();
  private startTime = 0;
  private offset = 0;
  private direction: 1 | -1 = 1;
  private active = false;
  private node?: AudioNode;
  private index = 0;
  duration = 0;
  constructor(
    private context: AudioContext,
    private count: number,
    private url: string,
    private signal: AbortSignal,
    private fail: (e: unknown) => void,
  ) {}
  async load(index = 0) {
    const size = seconds * this.context.sampleRate * this.count * 4;
    const start = index * size;
    this.pending.add(index);
    try {
      const response = await fetch(this.url, {
        signal: this.signal,
        headers: { Range: "bytes=" + start + "-" + (start + size - 1) },
      });
      if (response.status === 404 && !index) return;
      if (response.status !== 206) throw Error("Audio preview · HTTP " + response.status);
      const bytes = Number(response.headers.get("content-range")?.split("/")[1]);
      this.duration = bytes / (this.context.sampleRate * this.count * 4);
      const location = response.headers.get("Content-Location");
      if (location) this.url = location;
      const pcm = new Float32Array(await response.arrayBuffer());
      if (this.signal.aborted || (index !== this.index && index !== this.index + this.direction))
        return;
      const buffer = this.context.createBuffer(
        this.count,
        pcm.length / this.count,
        this.context.sampleRate,
      );
      for (let c = 0; c < this.count; c++) {
        const data = buffer.getChannelData(c);
        for (let j = 0; j < data.length; j++) data[j] = pcm[j * this.count + c];
      }
      const block: Block = { buffer, direction: 1 };
      this.data.set(index, block);
      if (this.active) this.schedule(index, block);
    } finally {
      this.pending.delete(index);
    }
  }
  private schedule(i: number, block: Block) {
    if (this.sources.has(i)) return;
    const { buffer } = block;
    const edge = i * seconds + (this.direction === 1 ? 0 : buffer.duration);
    const when = this.startTime + (edge - this.offset) * this.direction;
    const late = Math.max(0, this.context.currentTime - when);
    if (late >= buffer.duration) return;
    if (block.direction !== this.direction) {
      for (let c = 0; c < buffer.numberOfChannels; c++) buffer.getChannelData(c).reverse();
      block.direction = this.direction;
    }
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.node!);
    source.start(Math.max(when, this.context.currentTime), late);
    this.sources.set(i, source);
  }
  stop() {
    this.active = false;
    this.sources.forEach((s) => s.stop());
    this.sources.clear();
  }
  play(node: AudioNode, when: number, offset: number, direction: 1 | -1) {
    this.stop();
    this.node = node;
    this.startTime = when;
    this.offset = offset;
    this.direction = direction;
    this.active = true;
    this.advance(offset);
  }
  advance(time: number) {
    this.index = this.direction === 1 ? Math.floor(time / seconds) : Math.ceil(time / seconds) - 1;
    const next = this.index + this.direction;
    for (const key of this.data.keys()) {
      if (key !== this.index && key !== next) {
        this.data.delete(key);
        this.sources.get(key)?.stop();
        this.sources.delete(key);
      }
    }
    for (const i of [this.index, next]) {
      if (i < 0 || i * seconds >= this.duration) continue;
      const block = this.data.get(i);
      if (block) this.schedule(i, block);
      else if (!this.pending.has(i)) {
        this.load(i).catch((e) => {
          if (!this.signal.aborted) {
            this.duration = 0;
            this.fail(e);
          }
        });
      }
    }
  }
}
