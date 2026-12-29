import { PixelPacker } from "../src/narration/pixelDelta.ts";

/** Frame lengths are little-endian. Each new seek starts with a complete RGBA64 frame. */
export async function* framePackets(chunks: AsyncIterable<Uint8Array>, size: number) {
  const packer = new PixelPacker();
  const frames = [new Uint8Array(size), new Uint8Array(size)];
  let index = 0;
  let offset = 0;
  for await (const chunk of chunks) {
    for (let cursor = 0; cursor < chunk.length;) {
      const n = Math.min(size - offset, chunk.length - cursor);
      const frame = frames[index % 2];
      frame.set(chunk.subarray(cursor, cursor + n), offset);
      offset += n;
      cursor += n;
      if (offset !== size) continue;
      const delta = packer.encode(frame.buffer, index++, true);
      // The socket can retain a packet across subsequent reads. Own the bytes
      // before reusing either the delta scratch space or a reference frame.
      const packet = Buffer.allocUnsafe(4 + delta.byteLength);
      packet.writeUInt32LE(delta.byteLength);
      packet.set(delta, 4);
      yield packet;
      offset = 0;
    }
  }
  if (offset) throw Error("Incomplete RGBA64 input");
}
