import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import type { streamDurations } from "../server/media";
import { inspectAssets, mediaProbe } from "../server/mediaProbe";

it("coalesces concurrent probes and invalidates stale, evicted or failed results", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "scenotion-probe-"));
  const first = path.join(dir, "one");
  const second = path.join(dir, "two");
  try {
    const inspect = vi.fn<typeof streamDurations>().mockResolvedValue({
      duration: 2, audio: false, audioDuration: 0, streams: [], audioOnly: false,
      primaries: undefined, transfer: undefined, colorMatrix: undefined,
      width: 1920, height: 1080, fps: 30,
    });
    const probe = mediaProbe(inspect, 1);
    expect(await probe(first)).toBeNull();
    await writeFile(first, "first");
    await writeFile(second, "second");
    const [one, two] = await Promise.all([probe(first), probe(first)]);
    expect(one).toBe(two);
    expect(inspect).toHaveBeenCalledTimes(1);
    await writeFile(first, "replacement");
    await probe(first);
    expect(inspect).toHaveBeenCalledTimes(2);
    await probe(second);
    inspect.mockRejectedValueOnce(Error("Decoder is busy"));
    expect(await probe(first)).toBeNull();
    expect((await probe(first))?.fps).toBe(30);
    expect(inspect).toHaveBeenCalledTimes(5);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("bounds metadata workers and inspects each item once", async () => {
  let active = 0;
  let peak = 0;
  const seen: number[] = [];
  const files = Array.from({ length: 23 }, (_, i) => i);
  await inspectAssets(files, async file => {
    peak = Math.max(peak, ++active);
    seen.push(file);
    await Promise.resolve();
    active--;
  });
  expect(peak).toBe(3);
  expect(seen).toEqual(files);
});
