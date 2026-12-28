import { expect, it } from "vitest";
import { PixelPacker } from "../src/narration/pixelDelta";
import { PixelUnpacker } from "../server/pixelDelta";

it("restores exact RGBA bytes on unchanged, sparse, dense and discontinuous frames", () => {
  const packer = new PixelPacker();
  const unpacker = new PixelUnpacker({ width: 64, height: 16 });
  const view = new Uint32Array(1024);
  function send(index: number) {
    const data = view.slice();
    const packet = Buffer.from(packer.encode(data.buffer, index));
    const pixels = unpacker.decode(packet, index);
    expect(pixels.equals(Buffer.from(data.buffer))).toBe(true);
    return packet.length;
  }
  expect(send(73)).toBe(4096);
  expect(send(74)).toBe(4);
  view[0] = 0xffffffff;
  view[6] = 0x22ff0800;
  view[1023] = 0xefebffee;
  expect(send(75)).toBeLessThan(100);
  view.fill(0x108acbfd,30,200);
  expect(send(76)).toBeLessThan(1024);
  view.fill(0xff773311);
  expect(send(77)).toBe(4096);
  expect(send(79)).toBe(4096);
  expect(send(80)).toBe(4);
});

it("round trips motion with changing run lengths, partial rows and new pages", () => {
  let packer = new PixelPacker();
  const unpacker = new PixelUnpacker({ width: 71, height: 23 });
  const pixels = new Uint32Array(71 * 23);
  for (let frame = 0; frame < 150; frame++) {
    if (frame % 37 === 0) packer = new PixelPacker();
    for (let i = 0; i < pixels.length; i += 1 + (frame % 84)) pixels[i] = (frame * 68389 + i) >>> 0;
    const buffer = pixels.slice().buffer;
    const payload = Buffer.from(packer.encode(buffer, frame));
    expect(unpacker.decode(payload, frame).equals(Buffer.from(buffer))).toBe(true);
  }
});

it("rejects stale, truncated, overlapping and out-of-range data and requires a new key frame", () => {
  const decoder = new PixelUnpacker({ width: 100, height: 1 });
  const packet = (...words: number[]) => {
    const bytes = Buffer.alloc(4 * words.length);
    words.forEach((word, i) => bytes.writeUInt32LE(word, 4 * i));
    return bytes;
  };
  expect(() => decoder.decode(packet(2), 3)).toThrow("reference");
  for (const bad of [Buffer.alloc(0), Buffer.alloc(10), Buffer.alloc(388), packet(1), packet(2,1),
    packet(2,10,0), packet(2,0,2,7), packet(2,100,1,7), packet(2,2,1,7,2,1,8)]) {
    decoder.decode(Buffer.alloc(400), 2);
    expect(() => decoder.decode(bad, 3)).toThrow();
    expect(() => decoder.decode(packet(2), 3)).toThrow("reference");
  }
});
