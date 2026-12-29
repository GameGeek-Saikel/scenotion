import { VOICE_LANE } from "../src/narration/lanes";
import { describe, expect, it } from "vitest";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";
import {
  clipAudio,
  deliveryResolutions,
  deliveryTrack,
  orderedVideo,
  renderParts,
  pictureTrack,
  segmentCues,
} from "../src/narration/delivery";

const movie = { id: "movie", source: "clip.mp4", gap: 6, in: 1, out: 5, speed: 2 };
const script: NarrationScript = {
  project: "demo",
  version: 1,
  lines: [],
  video: [movie, { ...movie, id: "top", gap: 5, lane: 1 }],
  originals: [
    { id: "sync", videoId: "movie", source: "sync.m4a", start: 5.5, in: 3, out: 9, speed: 2 },
    { id: "music", source: "music.m4a", start: 0, in: 0, out: 10, speed: 1, lane: 1 },
  ],
};
const track = timeline(script, defaultTakeManifest("demo", "zh-CN"));
const options = { muted: [0], hidden: [1], captions: false };
const asset = { file: movie.source, duration: 9, name: "source", audio: true };

describe("delivery", () => {
  it("keeps a fixed UHD choice and sorts actual output sizes independently of the timeline option", () => {
    const sizes = deliveryResolutions({ width: 3840, height: 2160 }, 1);
    expect(sizes.map(size => [size.label, size.standard])).toEqual([
      ["854 × 480", "SD"], ["960 × 540", "qHD"], ["1280 × 720", "HD"],
      ["1920 × 1080", "FHD"], ["2560 × 1440", "QHD"], ["2880 × 1620", "3K"],
      ["3840 × 2160", "UHD"], ["5120 × 2880", "5K"], ["5760 × 3240", "6K"],
      ["7680 × 4320", "8K"],
    ]);
    expect(sizes.find(item => item.scale === 1)?.edge).toBe(2160);
  });
  it("labels portrait outputs and respects the encoder size limits without losing custom scales", () => {
    const sizes = deliveryResolutions({ width: 2160, height: 3840 }, .4);
    expect(sizes.find(size => size.scale === .4)?.label).toBe("864 × 1536");
    expect(sizes.find(size => size.scale === .5)?.standard).toBe("FHD");
    expect(sizes.find(size => size.scale === 1)).toMatchObject({ label: "2160 × 3840", standard: "UHD" });
    expect(deliveryResolutions({ width: 4096, height: 2160 }, 1).find(size => size.scale === 1)?.standard)
      .toBe("DCI 4K");
    const square = deliveryResolutions({ width: 1080, height: 1080 }, 1);
    expect(square.find(size => size.scale === 1)?.standard).toBe("1080p");
    expect(deliveryResolutions({ width: 8192, height: 4320 }, 1).at(-1)?.standard).toBe("DCI 8K");
    expect(deliveryResolutions({ width: 320, height: 180 }, 1).every(size => size.scale <= 4)).toBe(true);
  });
  it("includes measured base scenes in an unsaved legacy project's individual exports", () => {
    const source = timeline({ ...script, implicitScenes: true, originals: [], video: [
      { id: "title", source: "LocalizedTitle", lane: 1, gap: 1, in: 0, out: 1, speed: 1,
        graphic: { text: { "zh-CN": "标题" }, position: "left" } },
    ] }, defaultTakeManifest("demo", "zh-CN"));
    const scenes = [{ start: 0, end: 3 }, { start: 3, end: 5 }];
    const parts = (hidden: number[]) => renderParts(source, { hidden, scenes, individual: true })
      .map(p => [p.sceneId ?? p.item?.clip.id, p.start, p.end]);
    expect(parts([])).toEqual([["scene-0", 0, 3], ["title", 1, 2], ["scene-1", 3, 5]]);
    expect(parts([0])).toEqual([["title", 1, 2]]);
    expect(parts([1])).toEqual([["scene-0", 0, 3], ["scene-1", 3, 5]]);
  });
  it("uses the video lane for text visibility and gives narration its own solo channel", () => {
    const graphic = { text: { "zh-CN": "标题" }, position: "center" as const };
    const source = timeline({
      ...script,
      narration: { "zh-CN": true },
      video: [...script.video!, { id: "label", source: "LocalizedTitle", lane: 2, gap: 5,
        in: 0, out: 1, speed: 1, graphic }],
    }, defaultTakeManifest("demo", "zh-CN"));
    expect(source.videoCount).toBe(3);
    expect(source.video!.map((item) => item.clip.lane ?? 0)).toEqual([0, 1, 2]);
    const choice = { ...options, solo: VOICE_LANE };
    const preview = deliveryTrack(source, choice);
    expect(preview.video!.map((item) => item.hidden)).toEqual([false, true, false]);
    expect(preview.voiceTrack?.disabled).toBe(false);
    expect(preview.originals.every((c) => c.muted)).toBe(true);
    const render = pictureTrack(source, {
      start: 0,
      options: { ...choice, burn: true, fps: 30, scale: 1 },
    });
    expect(render.video).toEqual(preview.video);
    const parts = (lang: string) => renderParts({ ...source, locale: lang },
      { hidden: [], individual: true, scenes: [] }).map(p => p.item?.clip.id);
    expect(parts("zh-CN")).toContain("label");
    expect(parts("en-US")).not.toContain("label");
    expect(source.video!.every((item) => !item.hidden)).toBe(true);
  });

  it("trims overlapping cuts to the render range and offsets their source audio", () => {
    const param = {
      ...options,
      hidden: [],
      individual: true,
      scenes: [],
      range: { start: 6.25, end: 7.5 },
    };
    const parts = renderParts(track, param);
    expect(parts.map((p) => [p.item?.clip.id, p.start, p.end])).toEqual([
      ["top", 6.25, 7],
      ["movie", 6.25, 7.5],
    ]);
    expect(clipAudio(track, track.video![1], asset, { start: 6.25, end: 7 })[0]).toMatchObject({
      in: 3.5,
      out: 5,
    });
    expect(clipAudio(track, track.video![0], asset, param.range)[0]).toMatchObject({
      in: 4.5,
      out: 7,
      start: 0,
    });
    expect(renderParts(track, { ...param, hidden: [1], range: { start: 0, end: 6 } })).toEqual([]);
  });

  it("applies delivery solo without modifying the original tracks", () => {
    const preview = deliveryTrack(track, { ...options, muted: [], solo: 1 }, script.originals);
    expect(preview.originals.map((c) => c.muted)).toEqual([true, false]);
    expect(track.originals[0].muted).toBeFalsy();
  });
  it("does not mutate the edit or change time when hiding a layer", () => {
    const preview = deliveryTrack(track, options, script.originals);
    expect(orderedVideo(preview).map((i) => i.clip.id)).toEqual(["top", "movie"]);
    expect(preview.video![1].hidden).toBe(true);
    expect(track.video![1].hidden).toBe(false);
    expect(preview.originals[0].muted).toBe(true);
    expect(track.originals[0].muted).toBeFalsy();
    expect(preview.pictureEnd).toBe(track.pictureEnd);
  });

  it("isolates the source and retains trims, offsets and muted linked sound", () => {
    const picture = pictureTrack(track, {
      start: 6,
      end: 8,
      clipId: "movie",
      options: { ...options, hidden: [], burn: true, fps: 30, scale: 1 },
    });
    expect(picture.video!.map((i) => i.hidden)).toEqual([false, true]);
    const preview = deliveryTrack(track, options, script.originals);
    const audio = clipAudio(preview, preview.video![0], asset);
    expect(audio).toHaveLength(1);
    expect(audio[0]).toMatchObject({
      source: "sync.m4a",
      start: 0,
      in: 4,
      out: 8,
      speed: 2,
      muted: true,
    });
  });

  it("uses the source stream when no audio is linked", () => {
    expect(clipAudio(track, track.video![1], asset)[0]).toMatchObject({
      source: movie.source,
      start: 0,
      in: 1,
      out: 5,
      speed: 2,
    });
    expect(clipAudio(track, track.video![1], { ...asset, audio: false })).toEqual([]);
  });

  it("clips captions on both sides and starts a new clock for each file", () => {
    const cue = { start: 2, end: 7, text: "Test", lineId: "one" };
    expect(segmentCues([cue], 3, 5)).toEqual([{ ...cue, start: 0, end: 2 }]);
    expect(segmentCues([cue], 7, 8)).toEqual([]);
  });
});
