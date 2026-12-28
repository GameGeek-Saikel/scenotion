import { describe, expect, it } from "vitest";
import { VOICE_LANE } from "../src/narration/lanes";
import { clipItems, linkedClips, moveClips, deleteClips } from "../src/narration/clipSelection";
import { channel } from "../src/narration/mixer";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";
import { blockedTrackEdit, editMediaTrack, linkedTracks, type TrackEdit } from "../src/narration/trackEdit";

const media = { source: "clip.mp4", in: 0, out: 2, speed: 1 };
const sound = { ...media, start: 0, videoId: "picture" };
const script: NarrationScript = {
  version: 1,
  project: "demo",
  videoTracks: [{ name: "main" }, { name: "notes" }],
  video: [{ ...media, id: "picture" }, { ...media, id: "later", gap: 1 }],
  audioTracks: [
    { channels: 1, name: "speech", mix: { ...channel(), sidechain: VOICE_LANE } },
    { name: "music", mix: { ...channel(), sidechain: 0 } },
    { name: "effects", disabled: true },
  ],
  voiceTrack: { mix: { ...channel(), sidechain: 1 } },
  master: { ...channel(), sidechain: 2 },
  originals: [{ ...sound, id: "left" }, { ...sound, id: "right", stream: 1 }],
  lines: [{
    id: "line", scene: "Footage", start: 0, end: 2,
    text: { "zh-CN": "标题", "en-US": "Title" },
    binding: {
      "zh-CN": { kind: "original", id: "left", range: { in: 0.2, out: 1.5 } },
      "en-US": { kind: "original", id: "right" },
    },
  }],
};
const create = (s: NarrationScript, locale = "zh-CN") => timeline(s, defaultTakeManifest("demo", locale));
function apply(change: TrackEdit, linked?: "unlink" | "remove") {
  const next = structuredClone(script);
  const track = create(script);
  editMediaTrack(next, { "zh-CN": track, "en-US": create(script, "en-US") }, track, [], change, linked);
  return next;
}

describe("track drag", () => {
  it("moves a mixed selection in time but changes lanes only in the dragged group", () => {
    const draft = structuredClone(script);
    const selected = new Set(["video:picture", "original:left", "original:right"]);
    const track = create(draft);
    expect(moveClips(draft, track, draft.video!, selected, 0.5, 1, "video")).toBeUndefined();
    const moved = create(draft);
    expect(moved.video?.find((c) => c.clip.id === "picture")?.clip.lane).toBe(1);
    expect(moved.originals.map((c) => [c.lane, c.start])).toEqual([[0, 0.5], [1, 0.5]]);
    expect(moved.clips[0].captionStart).toBeCloseTo(0.7);
    expect(moveClips(draft, moved, draft.video!, selected, 0.5, 1, "audio")).toBeUndefined();
    const shifted = create(draft);
    expect(shifted.video?.find((c) => c.clip.id === "picture")?.clip.lane).toBe(1);
    expect(shifted.originals.map((c) => [c.lane, c.start])).toEqual([[1, 1], [2, 1]]);
  });
  it("expands a marquee through picture, sound streams and captions without moving other clips", () => {
    const track = create(script);
    const picked = new Set(["original:left", "original:right"]);
    const all = linkedClips(clipItems(track, script.video!), picked);
    expect(all).toEqual(new Set([...picked, "video:picture", "caption:line"]));
    const draft = structuredClone(script);
    expect(moveClips(draft, track, script.video!, picked, 0.5)).toBeUndefined();
    const result = create(draft);
    expect(result.video?.map((item) => item.start)).toEqual([0.5, 3]);
    expect(result.originals.map((item) => item.start)).toEqual([0.5, 0.5]);
    expect(result.clips[0].captionStart).toBeCloseTo(0.7);
    expect(moveClips(draft, result, draft.video!, picked, 0.8)).toBeUndefined();
    const later = create(draft).video!.find(item => item.clip.id === "later")!;
    expect(later.start).toBeCloseTo(3.3);
    expect(later.clip.in).toBeCloseTo(0.3);
    expect(later.end).toBeCloseTo(5);
    draft.trackLocks = { video: [0] };
    expect(moveClips(draft, result, draft.video!, picked, 0.1)).toBe("trackMoveLocked");
    const kept = structuredClone(script);
    deleteClips(kept, { "zh-CN": track, "en-US": create(script, "en-US") }, track, script.video!, picked, false);
    expect(kept.originals).toEqual([]);
    expect(kept.video).toEqual(script.video);
    expect(create(kept).cues).toEqual(track.cues);
  });
  it("keeps the relative placement of video and text on different tracks", () => {
    const draft = structuredClone(script);
    const graphic = { text: { "zh-CN": "标题", "en-US": "Title" }, position: "left" as const };
    draft.video!.push({ ...media, source: "LocalizedTitle", id: "b", lane: 1, graphic });
    const selected = new Set(["video:picture", "video:b"]);
    expect(moveClips(draft, create(draft), draft.video!, selected, 0.5)).toBeUndefined();
    for (const lang of ["en-US", "zh-CN"]) {
      const pictures = create(draft, lang).video!;
      expect(pictures[0].start).toBe(0.5);
      expect(pictures[2]).toMatchObject({ start: 0.5, clip: { graphic } });
    }
    const track = create(draft);
    editMediaTrack(draft, { "zh-CN": track }, track, [], { kind: "video", from: 1, to: null });
    expect(draft.video!.map(c => c.id)).toEqual(["picture", "later"]);
  });
  it("moves video and names as a unit without retiming linked audio", () => {
    const moved = apply({ kind: "video", from: 0, to: 1 });
    expect(moved.videoTracks?.map((t) => t.name)).toEqual(["notes", "main"]);
    expect(moved.video?.map((c) => c.lane)).toEqual([1, 1]);
    expect(moved.originals).toEqual(script.originals);
  });
  it("maps implicit audio lanes, mixer settings and sidechain inputs by track", () => {
    const moved = apply({ kind: "audio", from: 0, to: 2 });
    expect(moved.originals?.map((a) => a.lane)).toEqual([2, 0]);
    expect(moved.audioTracks?.map((a) => a.name)).toEqual(["music", "effects", "speech"]);
    expect(moved.audioTracks?.[2]).toEqual(script.audioTracks![0]);
    expect(moved.audioTracks?.[0].mix?.sidechain).toBe(2);
    expect(moved.voiceTrack?.mix?.sidechain).toBe(0);
    expect(moved.master?.sidechain).toBe(1);
    const deleted = apply({ kind: "audio", from: 0, to: null }, "unlink");
    expect(deleted.audioTracks?.[0].mix?.sidechain).toBeUndefined();
    expect(deleted.originals?.[0]).toMatchObject({ lane: 0, id: "right", videoId: "picture" });
    expect(deleted.video).toEqual(script.video);
    expect(deleted.lines[0].binding?.["zh-CN"]).toEqual({ kind: "free", start: 0.2, end: 1.5 });
    expect(deleted.lines[0].binding?.["en-US"]).toEqual(script.lines[0].binding?.["en-US"]);
  });
  it("requires a link choice and keeps the next video in place on synchronized removal", () => {
    const change = { kind: "audio", from: 0, to: null } as const;
    expect(linkedTracks(create(script), change).count).toBe(2);
    expect(() => apply(change)).toThrow();
    const next = apply(change, "remove");
    expect(next.originals).toEqual([]);
    expect(next.video).toEqual([{ ...media, id: "later", gap: 3 }]);
    expect(next.lines[0].binding?.["en-US"]).toEqual({ kind: "free", start: 0, end: 2 });
    const unlinked = apply({ kind: "video", from: 0, to: null }, "unlink");
    expect(unlinked.originals).toHaveLength(2);
    expect(unlinked.originals!.every((a) => !a.videoId)).toBe(true);
    expect(unlinked.lines).toEqual(script.lines);
  });
  it("prevents removing the last media track or renumbering locked tracks", () => {
    const track = create(script);
    const locked = { ...script, trackLocks: { audio: [1] } };
    expect(blockedTrackEdit(locked, track, { kind: "audio", from: 0, to: 2 })).toBe("trackMoveLocked");
    expect(blockedTrackEdit(locked, track, { kind: "audio", from: 0, to: null })).toBe("trackMoveLocked");
    const single = create({ version: 1, project: "demo", lines: [] });
    for (const kind of ["audio", "video"] as const)
      expect(blockedTrackEdit(script, single, { kind, from: 0, to: null })).toMatch(/^last/);
  });
  it("offers unlinking when only the synchronized delete would change locked captions", () => {
    const locked = { ...script, trackLocks: { caption: true } };
    const change = { kind: "video", from: 0, to: null } as const;
    expect(blockedTrackEdit(locked, create(locked), change)).toBeUndefined();
    expect(blockedTrackEdit(locked, create(locked), change, true)).toBe("trackMoveLocked");
  });
  it("keeps empty implicit audio tracks when deleting linked clips with video", () => {
    const draft = { ...structuredClone(script), audioTracks: undefined } as NarrationScript;
    const track = create(draft);
    editMediaTrack(draft, { "zh-CN": track, "en-US": create(draft, "en-US") }, track, [],
      { kind: "video", from: 0, to: null }, "remove");
    expect(draft.originals).toEqual([]);
    expect(create(draft).audioCount).toBe(2);
  });
});
