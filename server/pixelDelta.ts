/** Reuse one backing frame only after the preceding FFmpeg write has completed. */
export class PixelUnpacker {
  private pixels?: Buffer;
  private index = -1;
  private readonly size: number;

  constructor({ width, height }: { width: number; height: number }, bytesPerPixel: 1.5 | 4 | 6 = 4) {
    this.size = width * height * bytesPerPixel;
  }

  decode(packet: Buffer, frame: number) {
    if (packet.length === this.size) {
      this.index = frame;
      return this.pixels = packet;
    }
    const pixels = this.pixels;
    this.pixels = undefined;
    if (!pixels || packet.length > this.size / 2 || packet.length < 4 || packet.length % 4 ||
        packet.readUInt32LE(0) !== this.index || frame !== this.index + 1)
      throw Error("Invalid pixel reference");
    let end = 0;
    for (let offset = 4; offset < packet.length;) {
      if (offset + 8 > packet.length) throw Error("Incomplete pixel run");
      const start = 4 * packet.readUInt32LE(offset);
      const length = 4 * packet.readUInt32LE(offset + 4);
      offset += 8;
      if (start < end || !length || start + length > this.size || offset + length > packet.length)
        throw Error("Invalid pixel run");
      packet.copy(pixels, start, offset, offset + length);
      end = start + length;
      offset += length;
    }
    this.index = frame;
    this.pixels = pixels;
    return pixels;
  }
}
