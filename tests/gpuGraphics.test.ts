import { expect, it } from "vitest";
import { supportsGraphics } from "../editor/narration/gpuGraphics";
import { layersAt } from "../src/narration/layers";
import { defaultTakeManifest } from "../src/narration/model";
import { timeline, type Timeline } from "../src/narration/timeline";
import type { VideoClip } from "../src/narration/video";

const base: VideoClip = { id: "base", source: "project/relief", in: 0, out: 2, speed: 1 };
const overlay: VideoClip = { ...base, id: "titles", source: "project/front", lane: 1 };
const track = (...video: VideoClip[]) => timeline({
  project: "demo", version: 1, lines: [], video, settings: {
    width: 3840, height: 2160, fps: 30, exportFps: 60, fit: "contain", filter: "bicubic", retime: "flow",
    background: "#112233", guides: false, grid: false, quality: 1, sampleRate: 48000, channels: 2,
  },
}, defaultTakeManifest("demo", "zh-CN"));
const eligible = (picture: Timeline, time = 1) => supportsGraphics(picture, layersAt(picture, time, 60, () => true));

it("accepts layered graphics with opacity and one active primary grade per layer", () => {
  const picture = track({ ...base, grade: [{ contrast: 1.05, vibrance: 12, highlights: -14 }] },
    { ...overlay, transform: { opacity: 55 }, grade: [{ hue: 10, disabled: true }, { exposure: 1, mix: 50 }] });
  expect(eligible(picture)).toBe(true);
  expect(eligible(track())).toBe(false);
});

it("falls back for the whole frame if any layer needs unsupported processing", () => {
  for (const patch of [
    { source: "take.mp4" }, { transform: { blur: 1 } }, { transform: { cropLeft: 5 } },
    { transform: { rotate: 3 } }, { grade: [{ hue: 10 }] }, { grade: [{ exposure: 1 }, { contrast: 1.2 }] },
  ] satisfies Partial<VideoClip>[]) {
    expect(eligible(track(base, { ...overlay, ...patch })), JSON.stringify(patch)).toBe(false);
  }
});

it("requires a supported background and no active timeline grade or LUT", () => {
  const picture = track(base);
  const settings = picture.settings!;
  expect(eligible({ ...picture, settings: { ...settings, background: "transparent" } })).toBe(false);
  expect(eligible({ ...picture, settings: { ...settings, lut: "warm" } })).toBe(false);
  expect(eligible({ ...picture, timelineGrade: [{ exposure: 1 }] })).toBe(false);
  expect(eligible({ ...picture, timelineGrade: [{ exposure: 1, mix: 0 }] })).toBe(true);
});

it("uses the regular compositor only while a transition is active", () => {
  const picture = track(base, { ...overlay, lane: 0 });
  picture.transitions = [{
    kind: "video", left: base.id, right: overlay.id, lane: 0, cut: 2, before: .5, after: .5,
    start: 1.5, end: 2.5, spec: { preset: "fade", duration: 1 }, localized: false,
  }];
  expect(eligible(picture, 1)).toBe(true);
  expect(eligible(picture, 2)).toBe(false);
  expect(eligible(picture, 2.5)).toBe(true);
});
