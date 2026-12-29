import { expect, it, vi } from "vitest";
import { FrameMeter, FrameSequence } from "../server/renderProgress";
import { frameRange } from "../src/narration/frames";

it("uses half-open frame ranges for fractional rates, stills and open-ended scenes", () => {
  const fps = 30000 / 1001;
  expect(frameRange(7 / fps, 12 / fps, fps)).toEqual({ first: 7, limit: 12, count: 5 });
  expect(frameRange(0.101, 0.102, fps)).toEqual({ first: 4, limit: 5, count: 1 });
  expect(frameRange(0, undefined, fps)).toEqual({ first: 0, limit: Infinity, count: Infinity });
});

it("rejects invalid native spans before writing and accepts a retry through the last frame", async () => {
  const stream = new FrameSequence({ start: 0.101, end: 0.5 });
  const write = vi.fn(async () => {});
  for (const count of [0, -1, 1.5, NaN, 12])
    await expect(stream.append(30, 4, write, count)).rejects.toThrow("Invalid frame count");
  expect(write).not.toHaveBeenCalled();
  expect(stream.position).toBe(0.101);
  await stream.append(30, 4, write, 10);
  expect(stream.position).toBe(14 / 30);
  await stream.append(30, 14, write);
  expect(stream.complete).toBe(true);
});

it("resumes on the exact next frame at fractional frame rates across exclusive batch ends", async () => {
  const fps = 60000 / 1001;
  const stream = new FrameSequence({ start: 0.101, end: 12 / fps });
  const write = vi.fn(async () => {});
  await expect(stream.append(fps, 6, write)).rejects.toThrow(/Expected frame 7/);
  await stream.append(fps, 7, write);
  expect(stream.range(2)).toEqual({ start: 8 / fps, end: 10 / fps });
  for (const frame of [7, 9]) await expect(stream.append(fps, frame, write)).rejects.toThrow(/Expected frame 8/);
  await expect(stream.append(60, 8, write)).rejects.toThrow(/Non-contiguous/);
  for (const frame of [8, 9, 10]) await stream.append(fps, frame, write);
  expect(stream.range(2)).toEqual({ start: 11 / fps, end: 12 / fps });
  expect(stream.complete).toBe(false);
  await stream.append(fps, 11, write);
  expect(stream.complete).toBe(true);
  await expect(stream.append(fps, 12, write)).rejects.toThrow(/Non-contiguous/);
  expect(write).toHaveBeenCalledTimes(5);
});

it("never advances past a failed write or opens a second page during a pending write", async () => {
  const stream = new FrameSequence({ start: 3, end: 3.001 });
  let fail!: (error: Error) => void;
  const pending = stream.append(60, 180, () => new Promise((_, reject) => { fail = reject; }));
  expect(stream.canResume).toBe(false);
  await expect(stream.append(60, 180, async () => {})).rejects.toThrow(/Non-contiguous/);
  fail(Error("broken pipe"));
  await expect(pending).rejects.toThrow("broken pipe");
  expect(stream.position).toBe(3);
  expect(stream.canResume).toBe(true);
  await stream.append(60, 180, async () => {});
  expect(stream.complete).toBe(true);
});

it("computes pass progress using actual frame boundaries and excludes startup from the ETA", () => {
  const meter = new FrameMeter(0.101, 1.101, 2);
  const stats = Array.from({ length: 12 }, (_, i) => meter.record(
    40_000 + i * 250, 60, 200 + 2 * i, i, { drawMs: i === 0 ? undefined : 10, packMs: 20 },
  ));
  expect(stats[0].fps).toBe(0);
  expect(stats[10].secondsLeft).toBeUndefined();
  expect(stats[11]).toEqual({ frames: 12, totalFrames: 60, fps: 4, pass: 2, secondsLeft: 12,
    bytesPerFrame: 211, averageDrawMs: 10, averagePackMs: 20, averageWriteMs: 5.5 });
});

it("excludes the first native span from the rate and counts every frame in later batches", () => {
  const meter = new FrameMeter(0, 2);
  const record = (ms: number, count: number) => meter.record(ms, 30, 0, 0, undefined, count);
  expect(record(10_000, 20)).toMatchObject({ frames: 20, fps: 0, secondsLeft: undefined });
  expect(record(11_000, 10)).toMatchObject({ frames: 30, fps: 10, secondsLeft: 3 });
  expect(record(11_100, 1)).toMatchObject({ frames: 31, fps: 10, secondsLeft: 3 });
  expect(record(14_000, 29)).toMatchObject({ frames: 60, fps: 10, secondsLeft: 0 });
});
