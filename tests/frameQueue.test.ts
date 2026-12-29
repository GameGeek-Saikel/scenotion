import { expect, it, vi } from "vitest";
import { ordered } from "../editor/narration/frameQueue";

it("releases one upload slot at a time and drains in submission order", async () => {
  const queue = ordered();
  const starts: number[] = [];
  let finish!: () => void;
  for (const frame of [1, 2]) queue.add(() => new Promise<void>(resolve => {
    starts.push(frame);
    finish = resolve;
  }));
  await Promise.resolve();
  expect(starts).toEqual([1]);
  const slot = queue.untilBelow(2);
  finish();
  await slot;
  expect(starts).toEqual([1, 2]);
  finish();
  await queue.untilBelow(1);
});

it("preserves even an empty rejection and skips all subsequent frame writes", async () => {
  const queue = ordered();
  const write = vi.fn(async () => {});
  queue.add(() => Promise.reject(undefined));
  queue.add(write);
  await expect(queue.untilBelow(1)).rejects.toBeUndefined();
  queue.add(write);
  await expect(queue.untilBelow(3)).rejects.toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});

it("rejects a zero queue limit instead of waiting forever", async () => {
  await expect(ordered().untilBelow(0)).rejects.toThrow(RangeError);
});
