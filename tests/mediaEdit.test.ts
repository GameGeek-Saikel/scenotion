import { describe, expect, it } from "vitest";
import { pasteAttributes } from "../src/narration/clipAttributes";
import { copyMedia, pasteMedia } from "../src/narration/clipClipboard";
import { moveClips, dropMedia } from "../src/narration/clipSelection";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";
import { arrange } from "../src/narration/video";
import { commitCut } from "../src/narration/languageCuts";
import { VOICE_LANE } from "../src/narration/lanes";
import { validateScript } from "../server/scriptFormat";

const source = "take-12345678-1234-1234-1234-123456789abc.mp4";
const clip = { source, in: 0, out: 1, speed: 1 };
const title = { ...clip, source: "LocalizedTitle", id: "title", lane: 2, out: 3,
  graphic: { text: { "zh-CN": "标题", "en-US": "Title" }, position: "right" as const } };
const view = (s: NarrationScript) => timeline(s, defaultTakeManifest("demo", "zh-CN"));
function project(): NarrationScript {
  return {
    version: 1, project: "demo", lines: [],
    video: [
      { ...clip, id: "left", out: 6, speed: 2, transform: { zoom: 150 } },
      { ...clip, id: "after" },
      { ...clip, id: "moving", lane: 1 },
    ],
    originals: [
      { ...clip, id: "sound", start: 0, out: 3, videoId: "left", lane: 0 },
      { ...clip, id: "other", start: 1, lane: 1 },
    ],
  };
}
const move = (s: NarrationScript, at: number, insert = false) =>
  moveClips(s, view(s), s.video!, new Set(["video:moving"]), at, -1, "video", { insert });

describe("timeline overwrite and insert", () => {
  it("splits a retimed clip and its linked sound without rippling the next clip", () => {
    const s = project();
    s.lines.push({ id: "phrase", scene: "Footage", start: 0, end: 1, text: { "zh-CN": "词" },
      binding: { "zh-CN": { kind: "original", id: "sound", range: { in: 2.1, out: 2.5 } } } });
    expect(move(s, 1)).toBeUndefined();
    const items = arrange(s.video!);
    expect(items.map(c => [c.start, c.end, c.clip.in, c.clip.out])).toEqual([
      [0, 1, 0, 2], [1, 2, 0, 1], [2, 3, 4, 6], [3, 4, 0, 1],
    ]);
    expect(items[2].clip.transform).toEqual({ zoom: 150 });
    expect(s.originals![1]).toMatchObject({ videoId: items[2].clip.id, start: 2, in: 2, out: 3 });
    expect(view(s).clips[0].captionStart).toBeCloseTo(2.1);
    expect(s.lines[0].binding!["zh-CN"]).toMatchObject({ id: s.originals![1].id });
    validateScript("demo", s);
  });
  it("can leave one frame and cuts both neighbors at the actual drop edges", () => {
    const s = project();
    expect(move(s, 3 - 1 / 60)).toBeUndefined();
    expect(s.video![0].out).toBeCloseTo(6 - 2 / 60);
    expect(s.video!.at(-1)!.in).toBeCloseTo(1 - 1 / 60);
    expect(arrange(s.video!).at(-1)!.end).toBeCloseTo(4);
    validateScript("demo", s);
  });
  it("rejects an overwrite through a locked linked stream before any changes", () => {
    const s = project();
    s.trackLocks = { audio: [0] };
    const before = structuredClone(s);
    expect(move(s, 1)).toBe("trackMoveLocked");
    expect(s).toEqual(before);
  });
  it("chooses the near edge, keeping source ranges and unrelated tracks intact", () => {
    const s = project();
    s.video!.push(title);
    s.video!.push({ ...clip, id: "behind", lane: 1 });
    expect(move(s, 1, true)).toBeUndefined();
    expect(arrange(s.video!).map(c => [c.clip.id, c.start, c.end])).toEqual([
      ["moving", 0, 1], ["left", 1, 4], ["after", 4, 5], ["behind", 1, 2], ["title", 0, 3],
    ]);
    expect(s.video![1]).toMatchObject({ in: 0, out: 6, speed: 2, transform: { zoom: 150 } });
    expect(s.originals!.map(c => [c.start, c.in, c.out])).toEqual([[1, 0, 3], [1, 0, 1]]);
    expect(s.video!.at(-1)).toEqual(title);
    validateScript("demo", s);
  });
  it.each([
    ["c", 0.8, "acbd"],
    ["c", 1.2, "acbd"],
    ["a", 1.8, "bacd"],
    ["b", 3.9, "acdb"],
  ] as const)("reorders %s at %s and closes the original slot", (id, point, order) => {
    const s = project();
    s.video = [..."abcd"].map(id => ({ ...clip, id }));
    s.originals = s.video.map(({ id }, start) => ({ ...clip, id: "a" + id, start, videoId: id }));
    const delta = point - "abcd".indexOf(id);
    expect(moveClips(s, view(s), s.video, new Set(["video:" + id]), delta, 0, "video", { insert: true }))
      .toBeUndefined();
    expect(arrange(s.video).map(c => [c.clip.id, c.start])).toEqual([...order].map((id, i) => [id, i]));
    expect(s.originals.map(c => c.start)).toEqual([..."abcd"].map(id => order.indexOf(id)));
    validateScript("demo", s);
  });
  it("rejects an insertion when a linked stream would move on a locked track", () => {
    const s = project();
    s.trackLocks = { audio: [0] };
    const before = structuredClone(s);
    expect(move(s, 1, true)).toBe("trackMoveLocked");
    expect(s).toEqual(before);
    expect(move(s, 2, true)).toBeUndefined();
    expect(s.video!.map(c => c.id)).toEqual(["left", "moving", "after"]);
  });
  it("inserts a library clip at a seam shared by a picture and a title", () => {
    const s = project();
    s.video!.splice(1, 1);
    s.video!.push({ ...title, lane: 0, out: 2 });
    expect(dropMedia(s, view(s), s.video!, { ...clip, id: "added" }, 3.1, { insert: true })).toBeUndefined();
    expect(arrange(s.video!)[1]).toMatchObject({ start: 3, end: 4, clip: { id: "added" } });
    expect(arrange(s.video!)[2]).toMatchObject({ start: 4, end: 6 });
    expect(s.originals).toEqual(project().originals);
  });
  it("moves a selection as a block and leaves the following clips at their old times", () => {
    const s = project();
    s.originals = [];
    s.video = [..."abcde"].map(id => ({ ...clip, id }));
    const keys = new Set(["video:d", "video:b"]);
    expect(moveClips(s, view(s), s.video, keys, -1, 0, "video", { insert: true })).toBeUndefined();
    expect(arrange(s.video).map(c => [c.clip.id, c.start])).toEqual([
      ["b", 0], ["d", 1], ["a", 2], ["c", 3], ["e", 4],
    ]);
  });
  it("keeps a free drop position when there are no other clips on the row", () => {
    const s = project();
    expect(moveClips(s, view(s), s.video!, new Set(["video:moving"]), 2, 0, "video", { insert: true }))
      .toBeUndefined();
    expect(s.video!.at(-1)).toMatchObject({ id: "moving", gap: 2 });
  });
  it("inserts on an audio track without moving the other audio lanes or cutting video", () => {
    const s = project();
    s.originals!.push({ ...clip, id: "tail", lane: 1, start: 2 });
    const added = { ...clip, id: "music", lane: 1, start: 1.9 };
    expect(dropMedia(s, view(s), s.video!, added, added.start, { insert: true })).toBeUndefined();
    expect(s.originals!.map(c => [c.id, c.start])).toEqual([
      ["sound", 0], ["other", 1], ["tail", 3], ["music", 2],
    ]);
    expect(s.video).toEqual(project().video);
  });
  it("rejects collisions with unrelated material on a linked track without overwriting it", () => {
    const s = project();
    s.originals!.push({ ...clip, id: "unrelated", lane: 0, start: 3 });
    const before = structuredClone(s);
    expect(move(s, 1, true)).toBe("clipCollision");
    expect(s).toEqual(before);
  });
  it("uses the same cuts for library audio and linked picture", () => {
    const s = project();
    expect(dropMedia(s, view(s), s.video!, { ...clip, start: 1, id: "added", lane: 0 }, 1, {})).toBeUndefined();
    expect(s.originals!.at(-1)).toMatchObject({ id: "added", start: 1, lane: 0 });
    expect(s.video![0].out).toBe(2);
    expect(s.video![1].in).toBe(4);
    expect(s.originals![1].videoId).toBe(s.video![1].id);
    validateScript("demo", s);
  });
  it("splits text only on the target video lane and keeps its style", () => {
    const s = project();
    s.video!.push(title, { ...title, id: "above", lane: 3 });
    const added = { ...clip, id: "added", lane: 2 };
    expect(dropMedia(s, view(s), s.video!, added, 1, {})).toBeUndefined();
    const labels = arrange(s.video!).filter(c => c.clip.graphic);
    expect(labels.map(c => [c.clip.lane, c.start, c.end])).toEqual([[2, 0, 1], [2, 2, 3], [3, 0, 3]]);
    expect(labels[1].clip.graphic).toEqual(title.graphic);
    validateScript("demo", s);
  });
  it("detaches a caption at its original time when the whole bound stream is overwritten", () => {
    const s = project();
    s.lines.push({ id: "line", scene: "Footage", start: 0, end: 1, text: { "zh-CN": "字幕" },
      binding: { "zh-CN": { kind: "original", id: "sound" } } });
    const added = { ...clip, out: 3, id: "added", lane: 0 };
    expect(dropMedia(s, view(s), s.video!, added, 0, {})).toBeUndefined();
    expect(s.originals!.map(c => c.id)).toEqual(["other"]);
    expect(s.lines[0].binding!["zh-CN"]).toEqual({ kind: "free", start: 0, end: 3 });
    validateScript("demo", s);
  });
  it("cuts only occupied intervals of a multi-clip overwrite and preserves the gap", () => {
    const s = project();
    s.video!.push({ ...clip, id: "second", lane: 1, gap: 1 });
    const keys = new Set(["video:moving", "video:second"]);
    expect(moveClips(s, view(s), s.video!, keys, 0, -1, "video")).toBeUndefined();
    expect(s.video!.map(c => c.id)).toEqual(["moving", "left", "second", "after"]);
    expect(s.video![1]).toMatchObject({ in: 2, out: 4 });
    expect(s.originals![0]).toMatchObject({ start: 1, in: 1, out: 2 });
  });
});

describe("project clipboard", () => {
  it("copies linked streams once and preserves offsets, speed and transforms across repeated pastes", () => {
    const s = project();
    const snapshot = copyMedia(s, view(s), s.video!, new Set(["original:sound", "video:left", "original:other"]))!;
    expect(snapshot.items).toHaveLength(3);
    s.video![0].transform!.zoom = 180;
    for (const at of [5, 9]) {
      const track = view(s);
      const keys = pasteMedia(s, { "zh-CN": track }, track, s.video!, snapshot, at);
      expect(keys).toBeInstanceOf(Set);
      const placed = arrange(s.video!).find(c => c.start === at)!;
      expect(placed.clip).toMatchObject({ speed: 2, transform: { zoom: 150 } });
      expect(placed.clip.id).not.toBe("left");
      expect(s.originals!.find(c => c.start === at)!.videoId).toBe(placed.clip.id);
      expect(s.originals!.find(c => c.start === at + 1)!.lane).toBe(1);
      validateScript("demo", s);
    }
  });
  it("keeps the original intact when one destination is locked or the project differs", () => {
    const s = project();
    const snap = copyMedia(s, view(s), s.video!, new Set(["video:left"]))!;
    s.trackLocks = { audio: [0] };
    const before = structuredClone(s);
    expect(pasteMedia(s, {}, view(s), s.video!, snap, 5)).toBe("trackMoveLocked");
    expect(pasteMedia(s, {}, view(s), s.video!, { ...snap, project: "other" }, 5)).toBe("clipboardEmpty");
    expect(copyMedia(s, view(s), s.video!, new Set(["video:left", "caption:line"]))).toBeUndefined();
    expect(s).toEqual(before);
  });
  it("keeps translated sources on both sides of a linked overwrite and on the pasted clip", () => {
    const s = project();
    const region = { pictures: { left: "long.mp4", after: "short.mp4" }, sounds: { sound: "track.wav" } };
    s.settings = {
      width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
      retime: "sample", background: "#000000", guides: false, grid: false, quality: 1,
      sampleRate: 48000, channels: 2, regions: { "fr-FR": region },
    };
    const snap = copyMedia(s, view(s), s.video!, new Set(["video:after"]))!;
    region.pictures.after = "changed.mp4";
    expect(pasteMedia(s, {}, view(s), s.video!, snap, 1)).toBeInstanceOf(Set);
    const locale = s.settings.regions!["fr-FR"];
    const [left, paste, right] = s.video!;
    expect(locale.pictures![paste.id]).toBe("short.mp4");
    expect(locale.pictures![right.id]).toBe(locale.pictures![left.id]);
    expect(locale.sounds![s.originals![1].id]).toBe("track.wav");
    expect(s.originals![1].videoId).toBe(right.id);
  });
});

describe("insert paste and destination tracks", () => {
  it("inserts inside a retimed picture without losing either side or duplicating its linked stream", () => {
    const s = project();
    const snap = copyMedia(s, view(s), s.video!, new Set(["video:after"]))!;
    const keys = pasteMedia(s, {}, view(s), s.video!, snap, 1, { insert: true });
    expect(keys).toBeInstanceOf(Set);
    const clips = arrange(s.video!);
    expect(clips.map(c => [c.start, c.end, c.clip.in, c.clip.out])).toEqual([
      [0, 1, 0, 2], [1, 2, 0, 1], [2, 4, 2, 6], [4, 5, 0, 1], [0, 1, 0, 1],
    ]);
    expect(s.originals!.map(c => [c.start, c.in, c.out])).toEqual([[0, 0, 1], [2, 1, 3], [1, 0, 1]]);
    expect(s.originals![1].videoId).toBe(clips[2].clip.id);
    validateScript("demo", s);
  });
  it("routes picture and audio independently and leaves unrelated tracks alone", () => {
    const s = project();
    const snap = copyMedia(s, view(s), s.video!, new Set(["video:left"]))!;
    const keys = pasteMedia(s, {}, view(s), s.video!, snap, 1, { insert: true, videoLane: 1, audioLane: 1 });
    expect(keys).toBeInstanceOf(Set);
    const picture = arrange(s.video!).at(-1)!;
    expect(picture).toMatchObject({ start: 1, end: 4, clip: { lane: 1 } });
    expect(s.originals!.at(-1)).toMatchObject({ start: 1, lane: 1, videoId: picture.clip.id });
    expect(s.originals!.find(c => c.id === "other")!.start).toBe(4);
    expect(s.originals![0]).toMatchObject({ start: 0, videoId: "left", out: 3 });
    validateScript("demo", s);
  });
  it("rejects locked linked destinations and tiny cut fragments before mutating anything", () => {
    const s = project();
    const snap = copyMedia(s, view(s), s.video!, new Set(["video:after"]))!;
    const original = structuredClone(s);
    expect(pasteMedia(s, {}, view(s), s.video!, snap, 0.001, { insert: true })).toBe("insertShortEdge");
    expect(s).toEqual(original);
    s.trackLocks = { audio: [0] };
    expect(pasteMedia(s, {}, view(s), s.video!, snap, 1, { insert: true })).toBe("trackMoveLocked");
    expect(s.video).toEqual(original.video);
    expect(s.originals).toEqual(original.originals);
  });
});

describe("paste selected attributes", () => {
  it("fits selected curves to the new trim and keeps other attributes, sources and timing", () => {
    const s = project();
    s.video![0].keys = { zoom: [{ time: 0, value: 100, ease: "linear" }, { time: 6, value: 180, ease: "hold" }] };
    s.video![1].transform = { cropLeft: 10, blur: 20 };
    const snap = copyMedia(s, view(s), s.video!, new Set(["video:left"]))!;
    expect(pasteAttributes(s, view(s), s.video!, snap, new Set(["video:after"]),
      new Set(["transform", "attributeKeys"]))).toBeUndefined();
    expect(s.video![1]).toMatchObject({ id: "after", in: 0, out: 1, speed: 1,
      transform: { zoom: 150, cropLeft: 10, blur: 20 } });
    expect(s.video![1].keys!.zoom!.map(k => k.time)).toEqual([0, 1]);
    validateScript("demo", s);
  });
  it("applies gain alone and refuses writes to a locked stream", () => {
    const s = project();
    Object.assign(s.originals![0], { gainDb: -5, muted: true });
    const snap = copyMedia(s, view(s), s.video!, new Set(["original:sound"]))!;
    const picked = new Set(["original:other"]);
    expect(pasteAttributes(s, view(s), s.video!, snap, picked, new Set(["gain"]))).toBeUndefined();
    expect(s.originals![1].gainDb).toBe(-5);
    expect(s.originals![1].muted).toBeUndefined();
    s.trackLocks = { audio: [1] };
    expect(pasteAttributes(s, view(s), s.video!, snap, picked, new Set(["audioOff"]))).toBe("trackMoveLocked");
    expect(s.originals![1].muted).toBeUndefined();
  });
});

it("preserves the active part of a zoom and samples a zoom trimmed out of the source", () => {
  const s = project();
  const snap = copyMedia(s, view(s), s.video!, new Set(["video:left"]))!;
  const paste = () => pasteAttributes(s, view(s), s.video!, snap, new Set(["video:after"]), new Set(["dynamicZoom"]));
  snap.pictures[0].dynamicZoom = { start: 1.5, end: 4.5, from: 100, to: 200 };
  expect(paste()).toBeUndefined();
  expect(s.video![1].dynamicZoom).toEqual({ start: 0.25, end: 0.75, from: 100, to: 200 });
  snap.pictures[0].in = 5;
  expect(paste()).toBeUndefined();
  expect(s.video![1].dynamicZoom).toEqual({ start: 0, end: 1, from: 200, to: 200 });
  validateScript("demo", s);
});

it("moves the translated picture, sound and bound caption together across an inserted gap", () => {
  const s = project();
  s.settings = {
    width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
    retime: "sample", background: "#000000", guides: false, grid: false, quality: 1,
    sampleRate: 48000, channels: 2, regions: {
      "fr-FR": { pictures: { left: "picture.mp4" }, sounds: { sound: "audio.mp4" } },
    },
  };
  s.lines.push({ id: "phrase", scene: "Footage", start: 0, end: 1, text: { "zh-CN": "词" },
    binding: { "zh-CN": { kind: "original", id: "sound", range: { in: 2.1, out: 2.5 } } } });
  const snap = copyMedia(s, view(s), s.video!, new Set(["video:after"]))!;
  s.trackLocks = { caption: true };
  expect(pasteMedia(s, {}, view(s), s.video!, snap, 1, { insert: true })).toBe("trackMoveLocked");
  delete s.trackLocks;
  expect(pasteMedia(s, {}, view(s), s.video!, snap, 1, { insert: true })).toBeInstanceOf(Set);
  const region = s.settings.regions!["fr-FR"];
  expect(region.pictures![s.video![2].id]).toBe("picture.mp4");
  expect(region.sounds![s.originals![1].id]).toBe("audio.mp4");
  expect(s.lines[0].binding!["zh-CN"]).toMatchObject({ id: s.originals![1].id });
  expect(view(s).clips[0].captionStart).toBeCloseTo(3.1);
});

describe("localized caption clipboard", () => {
  function setup() {
    const s = project();
    s.lines = [{ id: "phrase", scene: "Footage", start: .3, end: 2.3,
      text: { "zh-CN": "花盘", "en-US": "Flower head" },
      styles: { "en-US": { size: 34 } }, translationStatus: { "en-US": "reviewed" } }];
    const manifests = ["zh-CN","en-US"].map(locale => ({
      ...defaultTakeManifest(s.project, locale),
      lines: { phrase: { takes: ["first","last"].map(id => ({
        id, lineId: "phrase", locale, file: id + ".wav", mimeType: "audio/wav",
        duration: 2, size: 1, createdAt: "", trimStart: 0, trimEnd: locale === "zh-CN" ? .9 : 1.8,
        gainDb: 0, fadeIn: 0, fadeOut: 0, active: id === "last", offset: 0,
      })) } },
    }));
    const tracks = Object.fromEntries(manifests.map(m => [m.locale, timeline(s, m)]));
    return { s, tracks, track: tracks["zh-CN"], manifests };
  }

  it("pastes one shared ID with independent output timings and leaves active takes untouched", () => {
    const { s, tracks, track, manifests } = setup();
    const takeSnapshot = structuredClone(manifests);
    const original = structuredClone(s.lines[0]);
    const copy = copyMedia(s, track, s.video!, new Set(["caption:phrase"]), tracks)!;
    const keys = pasteMedia(s, tracks, track, s.video!, copy, 1.5);
    const line = s.lines[1];
    expect(keys).toEqual(new Set(["caption:" + line.id]));
    expect(line.id).not.toBe("phrase");
    expect(line.translationStatus).toEqual(original.translationStatus);
    expect(line.styles).toEqual(original.styles);
    expect(line.text).toEqual(original.text);
    for (const manifest of manifests) {
      const t = timeline(s, manifest);
      expect(t.clips[0].take?.id).toBe("last");
      expect(t.clips[1].take).toBeUndefined();
      expect(t.clips[1].captionStart).toBe(1.5);
      expect(t.clips[1].captionEnd).toBeCloseTo(manifest.locale === "zh-CN" ? 2.4 : 3.3);
      expect(t.pictureEnd).toEqual(tracks[manifest.locale].pictureEnd);
    }
    line.text["en-US"] = "Disk";
    line.styles!["en-US"]!.size = 42;
    expect(s.lines[0]).toEqual(original);
    expect(manifests).toEqual(takeSnapshot);
    expect(validateScript(s.project, s).lines).toHaveLength(2);
  });

  it("only reuses recordings on request, and rejects a stale take or locked destination atomically", () => {
    const { s, tracks, track, manifests } = setup();
    const copy = copyMedia(s, track, s.video!, new Set(["caption:phrase"]), tracks)!;
    const place = () => pasteMedia(s, tracks, track, s.video!, copy, 1.5, { linkVoice: true });
    s.trackLocks = { audio: [VOICE_LANE] };
    expect(place()).toEqual("trackMoveLocked");
    delete s.trackLocks;
    const before = structuredClone(s);
    const english = tracks["en-US"].clips[0].take!;
    english.id = "new-recording";
    expect(place()).toEqual("pasteStale");
    expect(s).toEqual(before);
    english.id = "last";
    expect(place()).toBeInstanceOf(Set);
    for (const m of manifests) {
      const t = timeline(s,m);
      expect(t.clips[1].link).toEqual({ kind: "voice", id: "phrase" });
      expect(t.clips[1].captionStart).toBe(t.clips[0].start);
      expect(t.clips[1].captionEnd).toBe(t.clips[0].end);
      expect(t.clips.filter(c => c.take).length).toEqual(1);
    }
  });

  it("rebuilds copied source ranges and falls back to independent timings on a solo cut", () => {
    const s = project();
    const link = { kind: "original" as const, id: "sound", range: { in: .2, out: .9 } };
    s.lines.push({ id: "phrase", scene: "Footage", start: 0, end: 1,
      text: { "zh-CN": "花盘", "en-US": "Flower head" }, binding: { "zh-CN": link, "en-US": link } });
    const track = view(s);
    const tracks = { "zh-CN": track, "en-US": timeline(s, defaultTakeManifest("demo", "en-US")) };
    const copy = copyMedia(s, track, s.video!, new Set(["caption:phrase","original:sound"]), tracks)!;
    for (const locked of [{ caption: true }, { audio: [0] }, { video: [0] }]) {
      const draft = structuredClone({ ...s, trackLocks: locked });
      const before = structuredClone(draft);
      expect(pasteMedia(draft, tracks, track, draft.video!, copy, 5)).toBe("trackMoveLocked");
      expect(draft).toEqual(before);
    }
    const draft = structuredClone(s);
    expect(pasteMedia(draft, tracks, track, draft.video!, copy, 5)).toBeInstanceOf(Set);
    const sound = draft.originals!.find(c => c.start === 5)!;
    expect(sound.id).not.toBe(link.id);
    for (const code of Object.keys(tracks)) expect(draft.lines[1].binding?.[code]).toEqual({ ...link, id: sound.id });
    const local = commitCut(s, draft, "zh-CN", true);
    expect(local.lines[1].binding?.["en-US"]).toEqual({ kind: "free", start: 5.2, end: 5.9 });
    expect(local.lines[1].binding?.["zh-CN"]).toEqual({ ...link, id: sound.id });
    expect(local.lines[0]).toEqual(s.lines[0]);
    expect(validateScript(s.project, local).lines).toHaveLength(2);
  });
});
