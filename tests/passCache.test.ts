import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPassCache, PassCacheError } from "../server/passCache";
import { PixelUnpacker } from "../server/pixelDelta";
import { PixelPacker } from "../src/narration/pixelDelta";

const free = vi.hoisted(() => vi.fn(() => 32 * 1024 ** 3));
vi.mock("node:fs/promises", async (original) => ({
  ...await original<typeof import("node:fs/promises")>(),
  statfs: async () => ({ bsize: 1, bavail: free() }),
}));

const fps = 30000 / 1001;
let root: string;
let file: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "scenotion-pass-"));
  file = path.join(root, "picture.mp4");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it.each([4, 6] as const)("replays mutable %i-byte pixels across cuts and preserves absolute times", async (depth) => {
  const size = { width: 20, height: 12 };
  const pixels = new Uint8Array(size.width * size.height * depth);
  const packer = new PixelPacker();
  const decoder = new PixelUnpacker(size, depth);
  const cache = (await createPassCache(file, 300, pixels.length))!;
  const frames = [100, 101, 102, 292, 293];
  const expected: Buffer[] = [];
  try {
    for (const frame of frames) {
      pixels[frame] = 90;
      const packet = Buffer.from(packer.encode(pixels.slice().buffer, frame));
      await cache.add(packet, fps, frame);
      expected.push(Buffer.from(decoder.decode(packet, frame)));
    }
    expect(await cache.finish()).toBe(true);
    expect(await readdir(root)).toEqual([]);
    const second = new PixelUnpacker(size, depth);
    let i = 0;
    await cache.replay(async (packet, rate, frame) => {
      expect(rate).toBe(fps);
      expect(frame).toBe(frames[i]);
      expect(second.decode(packet, frame).equals(expected[i++])).toBe(true);
    });
    expect(i).toBe(frames.length);
  } finally {
    await cache.close();
  }
});

it("spills unchanged packets to disk and removes only its own spool", async () => {
  const cache = (await createPassCache(file, undefined, 123, 1))!;
  const packets = [Buffer.from("P6\n"), Buffer.alloc(1024 ** 2 + 1, 42), Buffer.from([0, 1, 2])];
  await writeFile(file, "existing");
  try {
    for (const [i, packet] of packets.entries()) await cache.add(packet, fps, i);
    expect(await cache.finish()).toBe(true);
    expect(await readdir(root)).toHaveLength(2);
    let done = 0;
    await cache.replay(async (packet, rate, frame) => {
      expect(rate).toBe(fps);
      expect(frame).toBe(done);
      expect(packet.equals(packets[frame])).toBe(true);
      await Promise.resolve();
      done++;
    });
    expect(done).toBe(packets.length);
  } finally {
    await cache.close();
  }
  expect(await readdir(root)).toEqual(["picture.mp4"]);
});

it("abandons a partial recording when the disk reserve would be exceeded", async () => {
  free.mockReturnValueOnce(512 * 1024 ** 2);
  const cache = (await createPassCache(file, 2, 1024, 1))!;
  await cache.add(Buffer.from([1]), fps, 1);
  await cache.add(Buffer.alloc(1024 ** 2), fps, 2);
  expect(await cache.finish()).toBe(false);
  await expect(cache.replay(vi.fn())).rejects.toThrow(PassCacheError);
  await cache.close();
  expect(await readdir(root)).toEqual([]);
});

it("detects corrupted cached packets before feeding them to the second pass", async () => {
  const cache = (await createPassCache(file, 2, 2, 0))!;
  try {
    await cache.add(Buffer.from([3, 4]), fps, 1);
    await cache.add(Buffer.from([5, 6]), fps, 2);
    expect(await cache.finish()).toBe(true);
    await writeFile(path.join(root, (await readdir(root))[0]), Buffer.from([3, 4, 5, 7]));
    const output = vi.fn();
    await expect(cache.replay(output)).rejects.toThrow(PassCacheError);
    expect(output).toHaveBeenCalledOnce();
  } finally {
    await cache.close();
  }
});

it("propagates cancellation and encoder failures without triggering a cache retry", async () => {
  const cache = (await createPassCache(file, 2, 1, 0))!;
  const error = Error("Cancelled");
  try {
    await cache.add(Buffer.from([3]), fps, 0);
    await cache.add(Buffer.from([4]), fps, 1);
    expect(await cache.finish()).toBe(true);
    const output = vi.fn(async () => { throw error; });
    await expect(cache.replay(output)).rejects.toBe(error);
    expect(output).toHaveBeenCalledOnce();
  } finally {
    await cache.close();
  }
  expect(await readdir(root)).toEqual([]);
});

it("closes the spool after a pending first-pass write on cancellation", async () => {
  const cache = (await createPassCache(file, undefined, 1, 0))!;
  const writing = cache.add(Buffer.from([1]), fps, 9);
  await cache.close();
  await writing;
  expect(await cache.finish()).toBe(false);
  expect(await readdir(root)).toEqual([]);
});
