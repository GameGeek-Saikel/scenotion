import { describe, expect, it } from "vitest";
import { nativeTimeline } from "../server/nativeTimeline";
import { defaultManagement } from "../src/narration/colorSpaces";
import { pictureTrack, type FrameRequest } from "../src/narration/delivery";
import { layersAt } from "../src/narration/layers";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import type { ProjectSettings } from "../src/narration/projectSettings";
import { timeline, type VideoAsset } from "../src/narration/timeline";
import type { VideoClip } from "../src/narration/video";

const settings: ProjectSettings = {
  width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear", retime: "sample",
  background: "#000", guides: false, grid: false, quality: 1, sampleRate: 48000, channels: 2,
  management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
};
const file = "take.mp4";
const movie: VideoClip = { id: "movie", source: file, in: 0, out: 4, speed: 1 };
const overlay: VideoClip = {
  ...movie, id: "overlay", lane: 1, gap: 1.5, out: 1, transform: { zoom: 25 },
};
const asset: VideoAsset = {
  file, name: "source", width: 1920, height: 1080, fps: 30, duration: 4, audio: true,
};
const options = { fps: 30, scale: 1, captions: true, burn: true, hidden: [] };
const request: FrameRequest = {
  start: 0, end: 4, managedOutput: { space: "srgb", range: "sdr" }, options,
};
const track = (video: VideoClip[] = [movie], change?: Partial<NarrationScript>) => timeline({
  project: "demo", version: 1, lines: [], video, settings, ...change,
}, defaultTakeManifest("demo", "zh-CN"));
const direct = [{ start: 0, end: 120, file, sourceStart: 0 }];

describe("native timeline planning", () => {
  it("uses the requested tracks and seeks an independently trimmed inset", () => {
    const picture = track([movie, overlay]);
    expect(nativeTimeline(picture, [asset], request)).toEqual([
      { start: 0, end: 45, file, sourceStart: 0 },
      { start: 45, end: 75, file, sourceStart: 45, foreground: { file, sourceStart: 0 },
        overlay: { x: 720, y: 405, width: 480, height: 270, factor: 4 } },
      { start: 75, end: 120, file, sourceStart: 75 },
    ]);
    expect(nativeTimeline(picture, [asset], { ...request, clipId: "movie" })).toEqual(direct);
    expect(nativeTimeline(picture, [asset], { ...request, clipId: "overlay" })).toBeUndefined();
    expect(nativeTimeline(picture, [asset], { ...request, options: { ...options, hidden: [1] } })).toEqual(direct);
  });

  it("composes synchronous insets only above an unmodified full-screen base", () => {
    const inset = { ...overlay, in: 1.5, out: 2.5 };
    const picture = track([movie, inset]);
    const rectangle = { x: 720, y: 405, width: 480, height: 270, factor: 4 };
    expect(nativeTimeline(picture, [asset], request)).toEqual([
      { start: 0, end: 45, file, sourceStart: 0 },
      { start: 45, end: 75, file, sourceStart: 45, overlay: rectangle },
      { start: 75, end: 120, file, sourceStart: 75 },
    ]);
    expect(nativeTimeline(picture, [asset], { ...request, start: 1.7, end: 2 })).toEqual([
      { start: 51, end: 60, file, sourceStart: 51, overlay: rectangle },
    ]);
    expect(nativeTimeline(picture, [asset], request, false)?.[1]).toEqual({ start: 45, end: 75 });
    expect(nativeTimeline(picture, [asset], { ...request, clipId: "overlay" })).toBeUndefined();
    expect(nativeTimeline(track([{ ...movie, lane: 2 }, inset]), [asset], request)?.[1].file).toBeUndefined();
    const other = { ...asset, file: "other.mp4" };
    expect(nativeTimeline(track([movie, { ...inset, source: other.file }]), [asset, other], request)?.[1])
      .toEqual({ start: 45, end: 75, file, sourceStart: 45, overlay: rectangle,
        foreground: { file: other.file, sourceStart: 45 } });
    expect(nativeTimeline(track([movie, { ...inset, transform: { zoom: 25, opacity: 99 } }]), [asset], request)?.[1])
      .toMatchObject({ overlay: { ...rectangle, opacity: 99 } });
    for (const patch of [
      { transform: { zoom: 25, opacity: 0 } }, { keys: { opacity: [{ time: 1.7, value: 50, ease: "linear" }] } },
      { transform: { zoom: 25, x: 0.01 } }, { transform: { zoom: 25, y: 45 } },
      { transform: { zoom: 24 } }, { transform: { zoom: 25, cropRight: 1 } },
      { keys: { zoom: [{ time: 1.7, value: 50, ease: "linear" }] } },
    ] satisfies Partial<VideoClip>[]) {
      expect(nativeTimeline(track([movie, { ...inset, ...patch }]), [asset], request)?.[1])
        .toEqual({ start: 45, end: 75 });
    }
    for (const filter of ["nearest", "bicubic"] as const)
      expect(nativeTimeline(picture, [asset], { ...request, options: { ...options, filter } })?.[1])
        .toEqual({ start: 45, end: 75 });
  });

  it("samples position keys in source time, rebases partial ranges and leaves fractional motion to WebGPU", () => {
    const motion = (pixels: number): VideoClip => ({
      ...overlay, transform: { zoom: 25, opacity: 75 }, keys: { x: [
        { time: 0, value: 0, ease: "linear" }, { time: 1, value: pixels * 100 / settings.width, ease: "linear" },
      ] },
    });
    const moving = track([movie, motion(60)]);
    const trimmed = { ...request, start: 1.6, end: 1.8 };
    expect(nativeTimeline(moving, [asset], trimmed)).toEqual([{
      start: 48, end: 54, file, sourceStart: 48, foreground: { file, sourceStart: 3 },
      overlay: { x: 726, y: 405, width: 480, height: 270, factor: 4, opacity: 75,
        motion: { x: { distance: 10, crop: "10-2*n" }, y: { distance: 0, crop: "0" } } },
    }]);
    expect(nativeTimeline(track([movie, motion(59)]), [asset], trimmed)).toBeUndefined();
    expect(nativeTimeline(moving, [asset], trimmed, false)).toBeUndefined();
  });

  it("joins contiguous source trims and preserves jumps, gaps, holds and range offsets", () => {
    const picture = track([
      { ...movie, in: 1, out: 2 },
      { ...movie, id: "second", in: 2, out: 3 },
      { ...movie, id: "third", gap: 0.5, out: 1 },
    ]);
    expect(nativeTimeline(picture, [asset], { ...request, start: 0.2 })).toEqual([
      { start: 6, end: 60, file, sourceStart: 36 },
      { start: 60, end: 75 },
      { start: 75, end: 105, file, sourceStart: 0 },
      { start: 105, end: 120 },
    ]);
    expect(nativeTimeline(picture, [asset], { ...request, start: 3.6 })).toBeUndefined();
    expect(nativeTimeline(track(), [asset], { ...request, start: 0.2, end: 0.201 })).toEqual([
      { start: 6, end: 7, file, sourceStart: 6 },
    ]);
  });

  it("matches layersAt and sample decoding at fractional frame rates and off-grid cuts", () => {
    const fps = 29.97;
    const picture = track([
      { ...movie, in: 0.042, out: 1.131 },
      { ...movie, id: "next", source: "other.mp4", in: 0.333, out: 1.626 },
      { ...movie, id: "last", in: 0.323, out: 2 },
    ]);
    const range = { ...request, options: { ...options, fps } };
    const spans = nativeTimeline(picture, [{ ...asset, fps }, { ...asset, file: "other.mp4", fps }], range)!;
    expect(spans.length).toBe(3);
    const rendered = pictureTrack(picture, range);
    for (let frame = 0; frame < 120; frame++) {
      const [layer] = layersAt(rendered, frame / fps, fps);
      const span = spans.find(s => s.start <= frame && frame < s.end)!;
      expect(span.file).toBe(layer.clip.source);
      expect(span.sourceStart! + frame - span.start).toBe(Math.floor(layer.seconds * fps + 1e-6));
    }
  });

  it("reserves exactly the burn-in interval including subtitle offset", () => {
    const picture = track();
    picture.cues = [{ start: 0.9, end: 1.9, lineId: "text", text: "Title" }];
    expect(nativeTimeline(picture, [asset], { ...request, options: { ...options, subtitleOffset: 100 } })).toEqual([
      { start: 0, end: 30, file, sourceStart: 0 },
      { start: 30, end: 60 },
      { start: 60, end: 120, file, sourceStart: 60 },
    ]);
    expect(nativeTimeline(picture, [asset], { ...request, options: { ...options, burn: false } })).toEqual(direct);
  });

  it("does not change untagged source matrices when browser color management is off", () => {
    const plain = { ...request, managedOutput: undefined };
    expect(nativeTimeline(track(), [asset], plain)).toBeUndefined();
    expect(nativeTimeline(track(), [asset], { ...plain, options: { ...options, decoder: "cpu" } })).toEqual(direct);
  });

  it("reserves transition handles on both sides of a cut", () => {
    const picture = track([{ ...movie, out: 2 }, { ...movie, id: "next", in: 2 }]);
    picture.transitions = [{
      kind: "video", left: movie.id, right: "next", lane: 0, cut: 2, before: 0.5, after: 0.5,
      start: 1.5, end: 2.5, spec: { preset: "fade", duration: 1 }, localized: false,
    }];
    expect(nativeTimeline(picture, [asset], request)).toEqual([
      { start: 0, end: 45, file, sourceStart: 0 },
      { start: 45, end: 75 },
      { start: 75, end: 120, file, sourceStart: 75 },
    ]);
  });

  it("preserves grades, transforms, color management, decoder selection and retiming", () => {
    for (const patch of [
      { transform: { cropLeft: 10 } }, { speed: 2 }, { grade: [{ mix: 0.5 }] },
      { keys: { opacity: [{ time: 0, value: 90, ease: "hold" }] } },
      { dynamicZoom: { from: 100, to: 120, start: 0, end: 3 } },
    ] satisfies Partial<VideoClip>[]) {
      expect(nativeTimeline(track([{ ...movie, ...patch }]), [asset], request)).toBeUndefined();
    }
    for (const patch of [
      { videoTracks: [{ transform: { zoom: 110 } }] }, { timelineGrade: [{}] }, { videoMaster: { opacity: 90 } },
      { settings: { ...settings, management: defaultManagement } }, { settings: { ...settings, lut: "warm" } },
      { implicitScenes: true }, { settings: { ...settings, zoom: 125 } },
    ] satisfies Partial<NarrationScript>[]) {
      expect(nativeTimeline(track([movie], patch), [asset], request)).toBeUndefined();
    }
    for (const patch of [
      { fps: 60 }, { width: 1280 }, { height: 720 }, { offline: true }, { duration: 3 },
      { transfer: "smpte2084" }, { transfer: "bt709" },
    ]) expect(nativeTimeline(track(), [{ ...asset, ...patch }], request)).toBeUndefined();
    for (const patch of [
      { scale: 0.5 }, { decoder: "hardware" }, { retime: "flow" },
    ] satisfies Partial<NonNullable<FrameRequest["options"]>>[]) {
      expect(nativeTimeline(track(), [asset], { ...request, options: { ...options, ...patch } })).toBeUndefined();
    }
    expect(nativeTimeline(track(), [asset], { ...request, managedOutput: { space: "rec2020", range: "pq" } }))
      .toBeUndefined();
  });
});
