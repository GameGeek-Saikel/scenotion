import { describe, expect, it } from "vitest";
import { validateScript } from "../server/storage";
import { mixArgs } from "../server/media";
import { defaultTakeManifest } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";
import { editFromSound, followVideo } from "../src/narration/linkedMedia";
import { moveSound } from "../src/narration/links";
import {
  arrange,
  clipDuration,
  moveVideo,
  placeVideo,
  resizeVideo,
  removeOriginal,
  removeVideo,
  sample,
  splitVideo,
  transformAt,
  zoomFactor,
  transferVideo,
  type VideoClip,
} from "../src/narration/video";

const source = "take-40880a2c-b24e-4c16-817d-4ce3414d289a.mp4";
const scene: VideoClip = {
  id: "first",
  source: "local/Chapter",
  in: 1,
  out: 5,
  speed: 2,
  transform: { rotate: 15 },
  keys: {
    zoom: [
      { time: 1, value: 100, ease: "smooth" },
      { time: 5, value: 150, ease: "linear" },
    ],
  },
};
const movie = { id: "second", source, in: 0, out: 3, speed: 1 };
const audio = { ...movie, id: "sound", start: 2 };
const script = {
  version: 1,
  project: "test",
  video: [scene, movie],
  originals: [audio],
  lines: [],
};

describe("video sequence", () => {
  it("leaves a video gap on Delete and closes the removed duration on ripple delete", () => {
    const clips = [
      { ...scene, gap: 1 },
      { ...movie, lane: 1 },
      { ...movie, id: "next", gap: 0.5 },
    ];
    const starts = (ripple: boolean) => arrange(removeVideo(clips, scene.id, ripple))
      .map(({ clip, start }) => [clip.id, start]);
    expect(starts(false)).toEqual([["second", 0], ["next", 3.5]]);
    expect(starts(true)).toEqual([["second", 0], ["next", 1.5]]);
    const sound = { ...audio, videoId: "next", start: 3.5 };
    expect(followVideo(clips, removeVideo(clips, scene.id), [sound], [])).toEqual([sound]);
    expect(followVideo(clips, removeVideo(clips, scene.id, true), [sound], []))
      .toEqual([{ ...sound, start: 1.5 }]);
  });

  it("ripples unlinked originals on the same track up to the next linked picture", () => {
    const clips = [
      audio,
      { ...audio, id: "next", start: 6 },
      { ...audio, id: "other-track", start: 6, lane: 1 },
      { ...audio, id: "linked", start: 9, videoId: movie.id },
      { ...audio, id: "after-linked", start: 12 },
    ];
    expect(removeOriginal(clips, audio.id).map((clip) => clip.start)).toEqual([6, 6, 9, 12]);
    expect(removeOriginal(clips, audio.id, true).map((clip) => clip.start)).toEqual([3, 6, 9, 12]);
  });

  it("moves the entire picture group through a caption linked to an original", () => {
    const first = { ...audio, videoId: movie.id, start: 0 };
    const other = { ...audio, videoId: movie.id, id: "alt", start: 0.25 };
    const data = validateScript("test", { ...script, video: [movie], originals: [first, other] });
    const track = timeline(data, defaultTakeManifest("test", "zh-CN"));
    moveSound(data, track, { kind: "original", id: first.id }, 1);
    expect(data.video?.[0].gap).toBe(1);
    expect(data.originals?.map((a) => a.start)).toEqual([1, 1.25]);
  });

  it("keeps dynamic zoom continuous when a clip is split", () => {
    const dynamicZoom = { from: 100, to: 150, start: 1, end: 5 };
    const [a, b] = splitVideo([{ ...scene, dynamicZoom }], 1, "after")!;
    expect(zoomFactor(a, 1)).toBe(1);
    expect(zoomFactor(a, 3)).toBe(1.25);
    expect(zoomFactor(b, 3)).toBe(1.25);
    expect(zoomFactor(b, 5)).toBe(1.5);
    expect(() =>
      validateScript("test", {
        ...script,
        video: [{ ...scene, dynamicZoom: { ...dynamicZoom, end: 1 } }],
      }),
    ).toThrow();
  });

  it("keeps linked streams offset in both edit directions and leaves independent sounds untouched", () => {
    const picture = { ...movie, gap: 2 };
    const first = { ...audio, videoId: movie.id, start: 1.5 };
    const other = { ...first, id: "sfx", start: 2.2, stream: 1 };
    const music = { ...audio, id: "music" };
    const sounds = [first, other, music];
    const edit = editFromSound(
      [picture],
      other,
      { ...other, start: 4.2 },
      [],
      () => 10,
      () => "new",
    )!;
    expect(edit.video[0].gap).toBeCloseTo(4);
    const sync = (video: VideoClip[]) =>
      followVideo(
        [picture],
        video,
        sounds,
        [],
        () => 10,
        () => "new",
      );
    expect(sync(edit.video)!.map((c) => c.start)).toEqual([3.5, 4.2, 2]);
    expect(sync([{ ...picture, gap: 0 }])).toBeNull();
    expect(sync([{ ...picture, gap: 2.4, in: 0.4, out: 2 }])![0]).toMatchObject({
      start: 1.9,
      in: 0.4,
      out: 2,
    });
    expect(sync([])).toEqual([music]);
    const remove = editFromSound(
      [picture],
      first,
      undefined,
      [],
      () => 10,
      () => "new",
    )!;
    expect(remove.video).toEqual([]);
    expect(() =>
      validateScript("test", { ...script, originals: [{ ...first, videoId: "missing" }] }),
    ).toThrow();
  });

  it("cuts every linked stream at the same timeline time when cutting audio", () => {
    const first = { ...audio, videoId: movie.id, start: 0 };
    const second = { ...first, id: "alt", start: 0.25 };
    const right = { ...first, id: "sound-right", start: 1, in: 1 };
    const edit = editFromSound(
      [movie],
      first,
      { ...first, out: 1 },
      [],
      () => 3,
      () => "right",
      right,
    )!;
    const synced = followVideo(
      [movie],
      edit.video,
      [first, second],
      [],
      () => 3,
      () => "alt-right",
      edit.cut,
    )!;
    expect(synced.map((s) => [s.id, s.videoId, s.in, s.out])).toEqual([
      ["sound", movie.id, 0, 1],
      ["sound-right", "right", 1, 3],
      ["alt", movie.id, 0, 0.75],
      ["alt-right", "right", 0.75, 3],
    ]);
    expect(
      validateScript("test", { ...script, video: edit.video, originals: synced }).originals,
    ).toEqual(synced);
  });

  it("preserves scene variables and animated filters on both sides of a cut", () => {
    const variables = { chapterText: "42", canvasColor: "#128455", seedRadius: 210 };
    const clip: VideoClip = {
      ...scene,
      variables,
      keys: {
        ...scene.keys,
        brightness: [
          { time: 1, value: 100, ease: "linear" },
          { time: 5, value: 50, ease: "linear" },
        ],
      },
    };
    const value = validateScript("test", { ...script, video: [clip] });
    const split = splitVideo(value.video!, 1, "after")!;
    expect(split).toHaveLength(2);
    for (const part of split) {
      expect(part.variables).toEqual(variables);
      expect(transformAt(part, 3)).toMatchObject({ brightness: 75, zoom: 125 });
    }
    for (const invalid of [
      { ...scene, variables: { seedRadius: 1000 } },
      { ...scene, variables: { canvasColor: "invalid" } },
      { ...scene, variables: { constructor: "ignored" } },
      { ...movie, variables },
      { ...movie, transform: { brightness: 301 } },
    ]) {
      expect(() => validateScript("test", { ...script, video: [invalid] })).toThrow();
    }
  });

  it("stores markers and individual caption styles with project data", () => {
    const style = { font: "SimSun", outline: 3, color: "#ffc120" };
    const cue = { id: "cue", scene: "Chapter", start: 0, end: 1, text: { "zh-CN": "交换" }, style };
    const data = { ...script, lines: [cue], markers: [0, 1 / 30, 2.5] };
    const result = validateScript("test", data);
    expect(result.markers).toEqual(data.markers);
    expect(result.lines[0].style).toEqual(style);
    expect(() => validateScript("test", { ...data, markers: [-1] })).toThrow();
    for (const invalid of [{ size: 0 }, { font: "unknown" }, { backgroundOpacity: 101 }]) {
      expect(() =>
        validateScript("test", { ...data, lines: [{ ...cue, style: invalid }] }),
      ).toThrow();
    }
  });

  it("moves a clip across layers without shifting neighboring media or limiting the end", () => {
    const moved = transferVideo([scene, movie, { ...scene, id: "pip", lane: 1 }], "first", 1, 32);
    expect(arrange(moved).map((i) => [i.clip.id, i.start, i.end])).toEqual([
      ["second", 2, 5],
      ["pip", 0, 2],
      ["first", 32, 34],
    ]);
    const track = timeline(
      validateScript("test", {
        ...script,
        video: moved,
        videoTracks: [{}, { disabled: true }, {}],
      }),
      defaultTakeManifest("test", "zh-CN"),
    );
    expect(track.videoCount).toBe(3);
    expect(track.video?.map((v) => v.hidden)).toEqual([false, true, true]);
    expect(track.pictureEnd).toBe(34);
  });
  it("mixes twenty simultaneous sounds and mutes only the chosen lane", () => {
    const originals = Array.from({ length: 20 }, (_, i) => ({
      ...audio,
      id: "audio-" + i,
      role: i < 10 ? "music" : "sfx",
    }));
    const value = validateScript("test", {
      ...script,
      originals,
      audioTracks: [{}, { disabled: true }],
    });
    const track = timeline(value, defaultTakeManifest("test", "zh-CN"));
    expect(track.audioCount).toBe(20);
    expect(track.originals.map((c) => c.lane)).toEqual(originals.map((_, i) => i));
    expect(track.originals.filter((c) => c.muted).map((c) => c.id)).toEqual(["audio-1"]);
    expect(mixArgs("test/zh-CN", track, "out.wav")?.join(" ")).toContain("amix=inputs=19:");
    expect(value.originals?.[1].muted).toBeUndefined();
  });
  it("uses source time for keyframes across cuts and speed changes", () => {
    const clips = splitVideo([movie, scene], 4, "after")!;
    expect(clips.map((c) => [c.in, c.out])).toEqual([
      [0, 3],
      [1, 3],
      [3, 5],
    ]);
    expect(transformAt(clips[1], 3)).toMatchObject({ rotate: 15, zoom: 125 });
    expect(transformAt(clips[2], 3)).toEqual(transformAt(clips[1], 3));
    expect(arrange(clips).at(-1)?.end).toBe(5);
    expect(splitVideo(clips, 4, "too-short")).toBeNull();
    const stretched = resizeVideo(clips[2], "stretch", 1, 5);
    expect(stretched.speed).toBe(1);
    expect(transformAt(stretched, 4)).toEqual(transformAt(scene, 4));
  });
  it("interpolates values and holds the nearest endpoint", () => {
    for (const [ease, expected] of [
      ["linear", 10],
      ["smooth", 6.25],
      ["hold", 0],
    ] as const) {
      const keys = [
        { time: 1, value: 0, ease },
        { time: 5, value: 40, ease },
      ];
      expect(sample(keys, 0)).toBe(0);
      expect(sample(keys, 2)).toBe(expected);
      expect(sample(keys, 5)).toBe(40);
    }
  });
  it("clamps trim and speed, and closes gaps after moving a clip", () => {
    expect(resizeVideo(scene, "in", -2, 6).in).toBe(0);
    expect(resizeVideo(scene, "out", 5, 6).out).toBe(6);
    expect(clipDuration(resizeVideo(scene, "out", -3, 6))).toBeCloseTo(0.04);
    expect(resizeVideo(scene, "stretch", 50, 6).speed).toBe(0.25);
    expect(resizeVideo(scene, "stretch", -4, 6).speed).toBe(4);
    const clips = moveVideo(script.video, 0, 2);
    expect(arrange(clips).map((i) => [i.clip.id, i.start, i.end])).toEqual([
      ["second", 0, 3],
      ["first", 3, 5],
    ]);
    expect(script.video[0]).toBe(scene);
  });
  it("retains original audio independently and excludes muted sources from the tail", () => {
    const manifest = defaultTakeManifest("test", "zh-CN");
    const short = validateScript("test", { ...script, video: [scene] });
    const track = timeline(short, manifest);
    expect(track.pictureEnd).toBe(2);
    expect(track.audioEnd).toBe(5);
    expect(mixArgs("test/zh-CN", track, "out.wav")!.join(" ")).toContain("adelay=2000");
    const silent = timeline({ ...short, originals: [{ ...audio, muted: true }] }, manifest);
    expect(silent.audioEnd).toBe(0);
    expect(mixArgs("test/zh-CN", silent, "out.wav")).toBeNull();
  });
  it("rejects invalid sources, duplicate IDs, short clips and corrupt curves", () => {
    for (const patch of [
      { source: "../Chapter" },
      { id: "second" },
      { out: 1.001 },
      { speed: 0 },
      { transform: { width: -1 } },
      { keys: { unknown: [] } },
      { keys: { zoom: [...scene.keys!.zoom!].reverse() } },
    ]) {
      expect(() =>
        validateScript("test", { ...script, video: [{ ...scene, ...patch }, movie] }),
      ).toThrow();
    }
  });
});

it("moves freely into a gap, snaps to the cursor and splits on local source time", () => {
  const moved = placeVideo([scene, movie], "second", 3.97, 0.05, 4);
  expect(arrange(moved)[1]).toMatchObject({ start: 4, end: 7 });
  expect(splitVideo(moved, 3, "invalid")).toBeNull();
  const cut = splitVideo(moved, 5, "third")!;
  expect(cut[2].in).toBe(1);
  expect(arrange(cut)[2]).toMatchObject({ start: 5, end: 7 });
  expect(arrange(placeVideo(cut, "first", 0.9, 0, 0))[1].start).toBe(4);
  expect(() => validateScript("test", { ...script, video: [{ ...scene, gap: -1 }] })).toThrow();
});
