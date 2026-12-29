import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { encode } from "../server/media";
import { mixdown, stem } from "../server/mixdown";
import * as mixProvider from "../server/mixProvider";
import { channel } from "../src/narration/audioModel";
import { defaultTakeManifest } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";
import { builtins, ids } from "../src/plugins/catalog";

const mixer = builtins.find(p => p.id === ids.audio)!;
const source = "take-40880a2c-b24e-4c16-817d-4ce3414d289a.mp4";
const track = timeline({
  version: 1, project: "test", lines: [],
  originals: [
    { id: "first", source, in: 0, out: 1.4, start: 0, speed: 1, lane: 0 },
    { id: "key", source, in: 0, out: 1.2, start: 0.08, speed: 1, lane: 1 },
    { id: "later", source, in: 0, out: 0.5, start: 1.4, speed: 1, lane: 0 },
  ],
  audioTracks: [
    { mix: { ...channel(), dynamics: true, sidechain: 1, threshold: -30 } },
    { channels: 1 },
  ],
  master: { ...channel(), dynamics: true, limiter: true, ceiling: -18 },
}, defaultTakeManifest("test", "zh-CN"));

// Each comparison runs several real FFmpeg processes, including a full reference mix.
const mixOptions = { timeout: 30_000 };
let fixtures: string;
let root: string;
let cache: string;
let prefix: { end: number; directory: string };
const resolve = () => path.join(fixtures, "tone.wav");

beforeAll(async () => {
  fixtures = await mkdtemp(path.join(tmpdir(), "scenotion-audio-"));
  await encode(["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=1.5", resolve()]);
});

afterAll(async () => {
  if (fixtures) await rm(fixtures, { recursive: true, force: true });
});

beforeEach(async () => {
  root = await mkdtemp(path.join(fixtures, "case-"));
  cache = path.join(root, "cache");
  prefix = { end: 0.205, directory: path.join(root, "job") };
});

afterEach(() => { vi.restoreAllMocks(); });

async function pcm(file: string) {
  const wav = await readFile(file);
  const offset = wav.indexOf("data");
  expect(offset).toBeGreaterThan(0);
  return wav.subarray(offset + 8);
}

it.each([
  { mode: "built-in mixer", plugin: mixer },
  { mode: "plain mix", plugin: undefined },
])("keeps the same PCM through the out point without filling the full cache ($mode)", mixOptions, async ({ plugin }) => {
  const partial = (await mixdown(cache, track, resolve, plugin, prefix))!;
  expect(path.dirname(partial)).toBe(prefix.directory);
  expect(await readdir(root)).not.toContain("cache");
  const short = await pcm(partial);
  expect(short.length).toBeGreaterThan(prefix.end * 48000 * 4);
  expect(short.length).toBeLessThan(48000 * 4);
  const full = (await mixdown(cache, track, resolve, plugin))!;
  const reference = await pcm(full);
  expect(reference.length).toBeGreaterThan(1.8 * 48000 * 4);
  expect(reference.subarray(0, short.length).equals(short)).toBe(true);
  expect(await mixdown(cache, track, resolve, plugin, prefix)).toBe(full);
});

it("bounds mixer work even with full-length stems already available", mixOptions, async () => {
  for (const lane of [0, 1]) await stem(cache, track, lane, resolve);
  const partial = (await mixdown(cache, track, resolve, mixer, prefix))!;
  expect(await readdir(prefix.directory)).toEqual([path.basename(partial)]);
  expect((await pcm(partial)).length).toBe(3 * 8192 * 4);
});

it("uses complete files for third-party processors and ranges near the end", mixOptions, async () => {
  vi.spyOn(mixProvider, "openMixer").mockResolvedValueOnce(await mixProvider.openMixer(mixer));
  const thirdParty = { ...mixer, digest: "external" };
  const full = (await mixdown(cache, track, resolve, thirdParty, prefix))!;
  expect(path.dirname(full)).toBe(cache);
  expect((await pcm(full)).length).toBeGreaterThan(1.8 * 48000 * 4);
  const nearEnd = (await mixdown(cache, track, resolve, undefined, { ...prefix, end: 1.4 }))!;
  expect(path.dirname(nearEnd)).toBe(cache);
  expect(await readdir(root)).not.toContain("job");
});
