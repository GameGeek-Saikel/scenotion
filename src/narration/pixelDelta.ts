// A packet exactly as long as the RGBA canvas is a key frame. Shorter packets
// start with the previous frame index followed by [first pixel, length, RGBA…] runs.
// Offsets and lengths are little-endian. Pixel bytes are never color converted.
export class PixelPacker {
  private previous?: Uint32Array<ArrayBuffer>;
  private index = -1;
  private scratch?: Uint32Array<ArrayBuffer>;

  /** The caller must copy the result before packing another frame. */
  encode(buffer: ArrayBuffer, frame: number): Uint8Array<ArrayBuffer> {
    const old = this.previous;
    const index = this.index;
    const data = new Uint32Array(buffer);
    this.previous = data;
    this.index = frame;
    const full = () => new Uint8Array(buffer);
    if (!old || old.length !== data.length || index + 1 !== frame || index > 0xffffffff || data.length < 64)
      return full();
    // Dense changes (e.g. a full-frame transition) use a key frame instead.
    const capacity = Math.floor(data.length / 2);
    if (this.scratch?.length !== capacity) this.scratch = new Uint32Array(capacity);
    const output = this.scratch;
    const header = new DataView(output.buffer);
    header.setUint32(0, index, true);
    let size = 1;
    let cursor = 0;
    while (cursor < data.length) {
      while (cursor < data.length && data[cursor] === old[cursor]) cursor++;
      if (cursor === data.length) break;
      const start = cursor++;
      let end = cursor;
      // Retain short unchanged gaps instead of creating many tiny ranges.
      while (cursor < data.length && cursor < end + 12) {
        if (data[cursor] !== old[cursor]) end = cursor + 1;
        cursor++;
      }
      const length = end - start;
      if (size + 2 + length > capacity) return full();
      header.setUint32(4 * size++, start, true);
      header.setUint32(4 * size++, length, true);
      if (length < 32) {
        for (let i = start; i < end; i++) output[size++] = data[i];
      } else {
        output.set(data.subarray(start, end), size);
        size += length;
      }
    }
    return new Uint8Array(output.buffer, 0, 4 * size);
  }
}
