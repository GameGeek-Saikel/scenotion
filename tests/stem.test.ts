import { afterEach, expect, it, vi } from "vitest";
import { Stem } from "../editor/narration/stem";

afterEach(() => vi.unstubAllGlobals());

it("schedules reverse PCM across chunk boundaries and restores forward sample order", async () => {
  const channels = 2;
  const sampleRate = 2;
  const frames = 20;
  const pcm = new Float32Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    pcm[i * channels] = i;
    pcm[i * channels + 1] = 100 + i;
  }
  vi.stubGlobal("fetch", async (_url: string, request: RequestInit) => {
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec((request.headers as { Range: string }).Range)!;
    return new Response(pcm.buffer.slice(Number(start), Number(end) + 1), {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end}/${pcm.byteLength}` },
    });
  });

  const scheduled: { when: number; offset: number; left: number[]; right: number[] }[] = [];
  const context = {
    sampleRate,
    currentTime: 20,
    createBuffer: (count: number, length: number) => {
      const data = Array.from({ length: count }, () => new Float32Array(length));
      return { duration: length / sampleRate, numberOfChannels: count, getChannelData: (c: number) => data[c] };
    },
    createBufferSource: () => ({
      buffer: null as AudioBuffer | null,
      connect() {},
      stop() {},
      start(when: number, offset: number) {
        scheduled.push({
          when, offset,
          left: Array.from(this.buffer!.getChannelData(0)),
          right: Array.from(this.buffer!.getChannelData(1)),
        });
      },
    }),
  } as unknown as AudioContext;
  const onError = vi.fn();
  const stem = new Stem(context, channels, "/stem", new AbortController().signal, onError);
  const node = {} as AudioNode;
  await stem.load();
  stem.play(node, 20, 9, -1);
  await vi.waitFor(() => expect(scheduled).toHaveLength(2));
  expect(scheduled).toContainEqual({ when: 20, offset: 1, left: [19, 18, 17, 16], right: [119, 118, 117, 116] });
  const earlier = scheduled.find((entry) => entry.when === 21)!;
  expect(earlier.offset).toBe(0);
  expect(earlier.left).toEqual(Array.from({ length: 16 }, (_, i) => 15 - i));

  scheduled.length = 0;
  stem.play(node, 20, 7, 1);
  expect(scheduled.map(({ when, offset }) => [when, offset])).toEqual([[20, 7], [21, 0]]);
  expect(scheduled[0].left).toEqual(Array.from({ length: 16 }, (_, i) => i));
  expect(scheduled[1].right).toEqual([116, 117, 118, 119]);
  expect(onError).not.toHaveBeenCalled();
  stem.stop();
});
