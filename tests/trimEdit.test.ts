import { expect, it } from "vitest";
import { applyTrim, prepareTrim, type TrimMode } from "../src/narration/trimEdit";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";
import { arrange } from "../src/narration/video";
import { validateScript } from "../server/scriptFormat";

function example(): NarrationScript {
  const source = "take-12345678-1234-1234-1234-123456789abc.mp4";
  const video = [
    { id: "a", source, in: 0, out: 2, speed: 2 },
    { id: "b", source, in: 1, out: 3, speed: 1 },
    { id: "c", source, in: 3, out: 4, speed: 1 },
  ];
  const originals = arrange(video).flatMap(({ clip, start }) => [0, 1].map(lane => ({
    ...clip, id: clip.id + lane, videoId: clip.id, start, lane, stream: lane,
  })));
  return { version: 1, project: "demo", lines: [], video, originals };
}
function plan(s: NarrationScript, mode: TrimMode, key = "video:b") {
  return prepareTrim(s, timeline(s, defaultTakeManifest("demo", "zh-CN")), s.video!, key, mode, "in", 30, () => 5);
}
function perform(s: NarrationScript, mode: TrimMode, frames: number, key?: string) {
  const prepared = plan(s, mode, key);
  if (typeof prepared === "string") throw Error(prepared);
  const preview = prepared.preview(frames);
  applyTrim(s, s.video!, preview);
  validateScript("demo", s);
  return preview;
}

it("rolls both sides of a cut at different speeds and keeps two linked streams in sync", () => {
  const s = example();
  perform(s, "roll", 15, "original:b1");
  expect(arrange(s.video!).map(c => [c.start, c.end])).toEqual([[0, 1.5], [1.5, 3], [3, 4]]);
  expect(s.video![0].out).toBe(3);
  expect(s.video![1].in).toBe(1.5);
  for (const c of s.originals!.filter(c => c.videoId === "b")) expect(c).toMatchObject({ start: 1.5, in: 1.5, out: 3 });
});

it("slips a trimmed source without moving the clip and clamps against its head", () => {
  const s = example();
  const result = perform(s, "slip", -55);
  expect(result).toMatchObject({ frames: -30, limited: true });
  expect(s.video![1]).toMatchObject({ in: 0, out: 2 });
  expect(s.originals![2]).toMatchObject({ in: 0, out: 2, start: 1 });
  expect(arrange(s.video!).at(-1)!.end).toBe(4);
});

it("slides a whole clip between its neighbors, preserving the center source range", () => {
  const s = example();
  perform(s, "slide", 9);
  expect(s.video![1]).toMatchObject({ in: 1, out: 3 });
  expect(s.originals![2]).toMatchObject({ start: 1.3, in: 1, out: 3 });
  expect(s.video![2].in).toBeCloseTo(3.3);
  expect(arrange(s.video!).at(-1)!.end).toBeCloseTo(4);
});

it("does not modify the script on preview, gap, linked lock, or cancelled gesture", () => {
  const s = example();
  const before = structuredClone(s);
  const result = plan(s, "roll");
  if (typeof result !== "string") result.preview(18);
  expect(s).toEqual(before);
  s.trackLocks = { audio: [1] };
  expect(plan(s, "roll")).toBe("trackMoveLocked");
  s.video![1].gap = 0.2;
  expect(plan(s, "slide")).toBe("trimNeighbors");
  expect(plan(s, "roll")).toBe("trimNeighbors");
});

it("edits independent audio cuts while keeping one frame on each side", () => {
  const s = example();
  for (const c of s.originals!) delete c.videoId;
  const result = perform(s, "roll", -60, "original:b0");
  expect(result.frames).toBe(-29);
  expect(s.originals![2].start).toBeCloseTo(1 / 30);
  expect(s.originals![3].start).toBe(1);
  expect(s.video![0].out).toBe(2);
});

it("limits the trim to the shortest regional stream and respects caption locks", () => {
  const s = example();
  s.settings = {
    width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
    retime: "sample", background: "#000000", guides: false, grid: false, quality: 1,
    sampleRate: 48000, channels: 2, regions: { "fr-FR": { sounds: { b1: "short.mp4" } } },
  };
  const track = timeline(s, defaultTakeManifest("demo", "zh-CN"));
  const trim = prepareTrim(s, track, s.video!, "video:b", "slip", "in", 30,
    source => source === "short.mp4" ? 3.2 : 5);
  if (typeof trim === "string") throw Error(trim);
  expect(trim.preview(20)).toMatchObject({ limited: true, frames: 6 });
  s.lines.push({ id: "line", scene: "Footage", start: 1, end: 2, text: { "fr-FR": "Bonjour" },
    binding: { "fr-FR": { kind: "original", id: "b1" } } });
  s.trackLocks = { caption: true };
  expect(plan(s, "slip")).toBe("trackMoveLocked");
});
