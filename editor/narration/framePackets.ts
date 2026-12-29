export type SourcePatch = {
  words: Uint32Array<ArrayBuffer>;
  // Pairs of run header offsets and pixel offsets inside the run.
  blocks: Uint32Array<ArrayBuffer>;
};
export const patchPixels = 1024;

/** Consume one backpressured RGBA64 stream. A seek creates a fresh reader. */
export class FramePackets {
  private remainder: Uint8Array = new Uint8Array(0);
  private header = new Uint8Array(4);
  private current = new Uint8Array(0);
  private staging = new Uint8Array(0);
  private blocks = new Uint32Array(0);
  private index = 0;
  private pending?: Promise<number>;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly size: number;
  lastBytes = 0;

  constructor(reader: ReadableStreamDefaultReader<Uint8Array>, size: number) {
    this.reader = reader;
    this.size = size;
  }

  private async read(target: Uint8Array, length: number) {
    let offset = 0;
    while (offset < length) {
      if (!this.remainder.length) {
        const chunk = await this.reader.read();
        if (chunk.done) throw Error("Incomplete RGBA64 packet");
        this.remainder = chunk.value;
      }
      const count = Math.min(length - offset, this.remainder.length);
      target.set(this.remainder.subarray(0, count), offset);
      offset += count;
      this.remainder = this.remainder.subarray(count);
    }
  }

  private async packet() {
    await this.read(this.header, 4);
    const n = new DataView(this.header.buffer).getUint32(0, true);
    if (n !== this.size && (n < 4 || n % 4 || n > this.size / 2 || !this.index))
      throw Error("Invalid RGBA64 packet size");
    if (this.staging.length < n) {
      const capacity = Math.min(this.size, Math.max(n, 2 * this.staging.length));
      this.staging = new Uint8Array(capacity);
    }
    await this.read(this.staging, n);
    return n;
  }

  next(): Promise<Uint16Array<ArrayBuffer>> {
    return this.consume(false);
  }

  // The consumer must upload the result before asking for another packet.
  nextTexture() {
    return this.consume(true);
  }

  private consume(texture: false): Promise<Uint16Array<ArrayBuffer>>;
  private consume(texture: true): Promise<Uint16Array<ArrayBuffer> | SourcePatch>;
  private async consume(texture: boolean) {
    const n = await (this.pending ?? this.packet());
    this.pending = undefined;
    let patch: SourcePatch | undefined;
    if (n !== this.size) {
      const view = new DataView(this.staging.buffer, 0, n);
      if (view.getUint32(0, true) !== this.index - 1) throw Error("Invalid RGBA64 reference");
      let end = 0;
      let used = 0;
      for (let offset = 4; offset < n;) {
        if (offset + 8 > n) throw Error("Incomplete RGBA64 run");
        const start = view.getUint32(offset, true) * 4;
        const length = view.getUint32(offset + 4, true) * 4;
        offset += 8;
        if (!length || start < end || start + length > this.size || offset + length > n)
          throw Error("Invalid RGBA64 run");
        if (texture) {
          if ((start | length) & 7) throw Error("Unaligned RGBA64 texture patch");
          // Split long runs into bounded workgroups. Keep short runs in one group.
          for (let pixel = 0; pixel < length / 8; pixel += patchPixels) {
            if (used === this.blocks.length) {
              const next = new Uint32Array(Math.max(256, used * 2));
              next.set(this.blocks);
              this.blocks = next;
            }
            this.blocks[used++] = offset / 4 - 2;
            this.blocks[used++] = pixel;
          }
        } else this.current.set(this.staging.subarray(offset, offset + length), start);
        offset += length;
        end = start + length;
      }
      if (texture) patch = { words: new Uint32Array(this.staging.buffer, 0, n / 4), blocks: this.blocks.subarray(0, used) };
    }
    if (texture || n === this.size) [this.current, this.staging] = [this.staging, this.current];
    this.lastBytes = n + 4;
    this.index++;
    // Only fill staging. The current pixels remain stable throughout compositing.
    // Closing the layer or reaching EOF can abort an unused speculative read.
    this.pending = this.packet();
    // Handle an unused read, but preserve its error for the next consumer.
    void this.pending.catch(() => {});
    return patch ?? new Uint16Array(this.current.buffer);
  }
}
