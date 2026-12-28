import { expect, it } from "vitest";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { replacePicture, sourceRange } from "../src/narration/sourceEdit";
import { timeline, type VideoAsset } from "../src/narration/timeline";
import { validateScript } from "../server/scriptFormat";

const movie: VideoAsset = {
  file: "take-12345678-1234-1234-1234-123456789abc.mp4", duration: 6, audio: true,
  name: "Test", streams: [{ duration: 5 }, { duration: 6 }],
};
const base = (): NarrationScript => ({ project: "demo", version: 1, lines: [], video: [] });
const view = (s: NarrationScript) => timeline(s, defaultTakeManifest("demo", "zh-CN"));
const target = { videoLane: 0, audioLane: 0, at: 1, insert: true };

it("uses the trimmed source and routes short audio streams separately on a new timeline", () => {
  const script = base();
  const result = sourceRange(script, {}, view(script), [], movie, { start: 2, end: 6 }, target);
  expect(result).toBeInstanceOf(Set);
  const clip = script.video![0];
  expect(clip).toMatchObject({ in: 2, out: 6, gap: 1 });
  expect(script.originals).toMatchObject([
    { videoId: clip.id, in: 2, out: 5, start: 1, lane: 0 },
    { videoId: clip.id, in: 2, out: 6, start: 1, lane: 1, muted: true },
  ]);
  expect(view(script).audioCount).toBe(2);
  validateScript("demo", script);
});

it("uses an independent picture-only overwrite when audio is not targeted", () => {
  const script = base();
  sourceRange(script, {}, view(script), [], movie, { start: 0, end: 4 }, target);
  const second = { ...movie, file: "take-22345678-1234-1234-1234-123456789abc.mp4" };
  sourceRange(script, {}, view(script), script.video!, second, { start: 1, end: 2 },
    { videoLane: 0, at: 2, insert: false });
  expect(view(script).video!.map(item => [item.start, item.end])).toEqual([[1, 2], [2, 3], [3, 5]]);
  expect(script.originals!.every(sound => sound.source === movie.file)).toBe(true);
  validateScript("demo", script);
});

it("replaces picture only, moving source keys with the new in point and retaining linked sound", () => {
  const script = base();
  sourceRange(script, {}, view(script), [], movie, { start: 0, end: 2 }, target);
  const before = structuredClone(script.originals);
  const clip = script.video![0];
  clip.keys = { x: [{ value: 2, time: 1, ease: "linear" }] };
  const second = { ...movie, file: "take-32345678-1234-1234-1234-123456789abc.mp4" };
  expect(replacePicture(script, script.video!, clip.id, second, { start: 5, end: 6 })).toBe("sourceTooShort");
  expect(script.video![0]).toEqual(clip);
  expect(replacePicture(script, script.video!, clip.id, second, { start: 2, end: 6 })).toBeUndefined();
  expect(script.video![0]).toMatchObject({ id: clip.id, in: 2, out: 4, gap: 1, keys: { x: [{ time: 3 }] } });
  expect(script.originals).toEqual(before);
  validateScript("demo", script);
});

it("plays the first available stream when an earlier stream ends before the in point", () => {
  const s = base();
  const range = { start: 5, end: 6 };
  expect(sourceRange(s, {}, view(s), [], movie, range, target)).toBeInstanceOf(Set);
  expect(s.originals).toMatchObject([{ stream: 1, lane: 0, muted: false, in: 5, out: 6 }]);
  validateScript("demo", s);
});

it("inserts and overwrites independent audio from an explicitly chosen stream", () => {
  const s = base();
  const mono = { ...movie, audioOnly: true, streams: undefined, file: movie.file.replace(".mp4", ".m4a") };
  const first = sourceRange(s, {}, view(s), [], mono, { start: 1, end: 4 }, target);
  expect(first).toBeInstanceOf(Set);
  expect(s.originals).toMatchObject([{ start: 1, in: 1, out: 4, stream: 0, lane: 0 }]);
  s.trackLocks = { video: [0] };
  expect(sourceRange(s, {}, view(s), [], movie, { start: 5, end: 6 }, {
    ...target, stream: 1, at: 2, insert: false,
  })).toBeInstanceOf(Set);
  expect(s.video).toEqual([]);
  const clips = [...s.originals!].sort((a,b) => a.start - b.start);
  expect(clips).toMatchObject([
    { start: 1, in: 1, out: 2, stream: 0 }, { start: 2, in: 5, out: 6, stream: 1 },
    { start: 3, in: 3, out: 4, stream: 0 },
  ]);
  expect(clips.every(c => !c.videoId)).toBe(true);
  validateScript("demo", s);
});

it("checks stream bounds and audio locks before changing any lane", () => {
  const s = base();
  s.trackLocks = { audio: [0] };
  const before = structuredClone(s);
  const slice = (stream: number) => sourceRange(s, {}, view(s), [], movie, { start: 5, end: 6 }, { ...target, stream });
  expect(slice(0)).toBe("sourceBounds");
  expect(slice(1)).toBe("trackMoveLocked");
  expect(slice(2)).toBe("sourceNoAudio");
  expect(slice(-1)).toBe("sourceNoAudio");
  expect(s).toEqual(before);
});

it("rejects locked audio lanes, locked picture replacements and regional overrides atomically", () => {
  const s = base();
  const range = { start: 0, end: 2 };
  s.trackLocks = { audio: [1] };
  expect(sourceRange(s, {}, view(s), [], movie, range, target)).toBe("trackMoveLocked");
  expect(s.video).toEqual([]);
  expect(s.originals).toBeUndefined();
  delete s.trackLocks;
  sourceRange(s, {}, view(s), [], movie, range, target);
  const id = s.video![0].id;
  const before = structuredClone(s.video);
  s.trackLocks = { video: [0] };
  expect(replacePicture(s, s.video!, id, movie, { start: 2, end: 4 })).toBe("trackMoveLocked");
  delete s.trackLocks;
  s.settings = {
    width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
    retime: "sample", background: "#000000", guides: false, grid: false, quality: 1,
    sampleRate: 48000, channels: 2, regions: { "fr-FR": { pictures: { [id]: "other.mp4" } } },
  };
  expect(replacePicture(s, s.video!, id, movie, { start: 2, end: 4 })).toBe("sourceRegional");
  expect(s.video).toEqual(before);
});
