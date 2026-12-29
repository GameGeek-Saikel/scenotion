import { afterEach, describe, expect, it, vi } from "vitest";
import { framePackets } from "../server/framePackets";
import { FramePackets, patchPixels } from "../editor/narration/framePackets";
import { NativeFrames } from "../editor/narration/frames";

vi.mock("../editor/i18n/messages", () => ({ t: (key: string) => key }));
afterEach(() => vi.unstubAllGlobals());

const size = 2048;

async function* chunks(bytes: Uint8Array, step = 317) {
  for (let i = 0; i < bytes.length; i += step) yield bytes.subarray(i, i + step);
}

async function pack(frames: Buffer[]) {
  const packets: Buffer[] = [];
  for await (const packet of framePackets(chunks(Buffer.concat(frames)), size)) packets.push(packet);
  return packets;
}

function unpack(bytes: Uint8Array, step = 11) {
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + step));
      offset += step;
    },
  });
  return new FramePackets(stream.getReader(), size);
}

describe("lossless RGBA64 frame packets", () => {
  it("aligns single-channel updates to whole pixels and splits long GPU runs", async () => {
    const length = patchPixels * 8 * 8;
    const a = Buffer.alloc(length);
    const b = Buffer.from(a).fill(9, 4, patchPixels * 8 * 2 + 1);
    b.writeUInt16LE(65535, length - 2);
    const bytes = Buffer.concat([a, b, b]);
    const packets: Buffer[] = [];
    for await (const packet of framePackets(chunks(bytes), length)) packets.push(packet);
    const reader = new FramePackets(new Response(new Uint8Array(Buffer.concat(packets))).body!.getReader(), length);
    expect(await reader.nextTexture()).toBeInstanceOf(Uint16Array);
    const update = await reader.nextTexture();
    if (update instanceof Uint16Array) throw Error("Expected a patch");
    const { words, blocks } = update;
    expect(blocks.length).toBe(8);
    const image = new Uint32Array(length / 4);
    for (let i = 0; i < blocks.length; i += 2) {
      const header = blocks[i], offset = blocks[i + 1] * 2;
      expect((words[header] | words[header + 1]) % 2).toBe(0);
      const stop = Math.min(offset + patchPixels * 2, words[header + 1]);
      image.set(words.subarray(header + 2 + offset, header + 2 + stop), words[header] + offset);
    }
    expect(Buffer.from(image.buffer).equals(b)).toBe(true);
    const unchanged = await reader.nextTexture();
    expect(!(unchanged instanceof Uint16Array) && !unchanged.blocks.length).toBe(true);
  });

  it("accepts legacy 32-bit runs on CPU but rejects them as incomplete GPU pixels", async () => {
    const [key] = await pack([Buffer.alloc(size)]);
    const packet = Buffer.alloc(20);
    packet.writeUInt32LE(16, 0);
    packet.writeUInt32LE(1, 8);
    packet.writeUInt32LE(1, 12);
    packet.writeUInt32LE(23, 16);
    const bytes = Buffer.concat([key, packet]);
    const cpu = unpack(bytes), gpu = unpack(bytes);
    await cpu.next();
    await gpu.nextTexture();
    expect((await cpu.next())[2]).toBe(23);
    await expect(gpu.nextTexture()).rejects.toThrow("Unaligned");
  });

  it("round trips fragmented frames, sparse edits, dense cuts and repeated images", async () => {
    const first = Buffer.alloc(size);
    for (let i = 0; i < size; i += 2) first.writeUInt16LE((i * 257) & 65535, i);
    const second = Buffer.from(first);
    second.writeUInt16LE(65535);
    second.writeUInt16LE(17, size - 2);
    const cut = Buffer.alloc(size, 250);
    const frames = [first, second, second, cut, first, second];
    const packets = await pack(frames);
    expect(packets[0].length).toBe(size + 4);
    expect(packets[1].length).toBeLessThan(50);
    expect(packets[2].length).toBe(8);
    expect(packets[3].length).toBe(size + 4);
    for (const step of [3, 8192]) {
      const reader = unpack(Buffer.concat(packets), step);
      for (const [i, frame] of frames.entries()) {
        const result = await reader.next();
        expect(reader.lastBytes).toBe(packets[i].length);
        expect(Buffer.from(result.buffer).equals(frame)).toBe(true);
      }
      await expect(reader.next()).rejects.toThrow("Incomplete RGBA64 packet");
    }
  });

  it("reports the original size error on a corrupt prefetched packet", async () => {
    const [key] = await pack([Buffer.alloc(size)]);
    const reader = unpack(Buffer.concat([key, Buffer.alloc(4, 255)]));
    await reader.next();
    await expect(reader.next()).rejects.toThrow("Invalid RGBA64 packet size");
  });

  it("starts new streams at a keyframe and rejects truncated or corrupt references", async () => {
    const frames = [Buffer.alloc(size), Buffer.alloc(size, 1).fill(0, 8)];
    const [key, delta] = await pack(frames);
    await expect(unpack(delta).next()).rejects.toThrow();
    await expect(unpack(key.subarray(0, -1)).next()).rejects.toThrow();
    for (const index of [0, 4, 8, 12]) {
      const corrupt = Buffer.from(delta);
      corrupt.writeUInt32LE(0xffff_ffff, index);
      const reader = unpack(Buffer.concat([key, corrupt]));
      await reader.next();
      await expect(reader.next()).rejects.toThrow();
    }
    const decoder = framePackets(chunks(key.subarray(4, -1)), size);
    await expect(decoder.next()).rejects.toThrow("Incomplete RGBA64 input");
  });

  it("prefetches one packet without mutating the current upload or draining the entire stream", async () => {
    const frames = Array.from({ length: 5 }, (_, n) => Buffer.alloc(size).fill(n, 0, 32));
    const packets = await pack(frames);
    let reads = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (reads < packets.length) controller.enqueue(packets[reads++]);
        else controller.close();
      },
    }, { highWaterMark: 0 });
    const reader = new FramePackets(stream.getReader(), size);
    const current = await reader.next();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(reads).toBe(2);
    expect(Buffer.from(current.buffer).equals(frames[0])).toBe(true);
    expect(Buffer.from((await reader.next()).buffer).equals(frames[1])).toBe(true);
  });

  it("restarts an invalid packet stream as raw 16-bit video at the requested source frame", async () => {
    const [first, next] = [Buffer.alloc(size, 31), Buffer.alloc(size, 67)];
    const [key] = await pack([first]);
    const headers = {
      "X-Frame-Width": "16", "X-Frame-Height": "16", "X-Frame-Depth": "16",
    };
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(new Uint8Array(key), {
        headers: { ...headers, "X-Frame-Format": "RGBA64-delta-v1" },
      }))
      .mockResolvedValueOnce(new Response(new Uint8Array(next), { headers }));
    vi.stubGlobal("window", { __scenotionRequest: { compositeSequence: true }, setTimeout, clearTimeout });
    vi.stubGlobal("document", { body: { dataset: { render: "running" } } });
    vi.stubGlobal("fetch", fetch);
    const source = new NativeFrames();
    const canvas = {} as HTMLCanvasElement;
    const frames: Buffer[] = [];
    try {
      for (const frame of [10, 11])
        await source.draw(canvas, "test", "asset.mp4", 0, frame, 30, "cpu",
          data => frames.push(Buffer.from(data.buffer)));
      expect(frames[0].equals(first)).toBe(true);
      expect(frames[1].equals(next)).toBe(true);
      expect(source.lastBytes).toBe(size);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(fetch.mock.calls[0][0]).toContain("delta=1");
      const retry = new URL(fetch.mock.calls[1][0], "http://localhost");
      expect(retry.searchParams.has("delta")).toBe(false);
      expect(Number(retry.searchParams.get("start"))).toBeCloseTo(10.9 / 30);
    } finally {
      source.close();
    }
  });
});
