import { picturePlan } from "../plugins/ai/src/server/plan";
import { VOICE_LANE, narrationRows } from "../src/narration/lanes";
import { clipItems, linkedClips, moveClips, deleteClips } from "../src/narration/clipSelection";
import { describe, expect, it } from "vitest";
import {
  defaultTakeManifest,
  type NarrationScript,
  type VoiceTake,
} from "../src/narration/model";
import { outputTime, sourceTime, subtitles, timeline } from "../src/narration/timeline";
import { validateScript } from "../server/storage";
import { bindCaption, setCaption } from "../src/narration/links";
import { mixArgs } from "../server/media";
import { deliveryTrack } from "../src/narration/delivery";

const script: NarrationScript = {
  version: 1,
  project: "test",
  scenes: { intro: "speech", live: "fixed" },
  lines: [
    {
      id: "one",
      scene: "intro",
      start: 1,
      end: 3,
      text: { "zh-CN": "算法", "en-US": "Algorithm" },
    },
    { id: "two", scene: "live", start: 4, end: 5, text: { "zh-CN": "示例", "en-US": "Example" } },
  ],
};

function fixture(patch: Partial<VoiceTake> = {}) {
  const recording = defaultTakeManifest("test", "zh-CN");
  const take: VoiceTake = {
    id: "take-1",
    lineId: "one",
    locale: "zh-CN",
    file: "take-1.wav",
    mimeType: "audio/wav",
    duration: 4,
    size: 300,
    createdAt: "",
    offset: 0,
    trimStart: 0,
    trimEnd: 4,
    gainDb: 0,
    fadeIn: 0,
    fadeOut: 0,
    active: true,
    ...patch,
  };
  recording.lines.one = { takes: [take] };
  return recording;
}

describe("bilingual timeline", () => {
  it("keeps cuts fixed when a picture-first take is longer than its slot", () => {
    const track = timeline({ ...script, workflow: "picture",
      video: [{ id: "scene", source: "Phyllotaxis", in: 0, out: 9, speed: 1 }] }, fixture());
    expect(track.pictureEnd).toBe(9);
    expect(track.clips[0].end).toBe(5);
    expect(track.clips[1].start).toBe(4);
    expect(track.clips[1].warnings).toContain("overlap");
  });
  it("keeps spacing when moving two voices that retime animation", () => {
    const manifest = fixture({ duration: 2, trimEnd: 2 });
    manifest.lines.two = { takes: [
      { ...manifest.lines.one.takes[0], id: "take-2", lineId: "two", duration: 1, trimEnd: 1 },
    ] };
    const draft = structuredClone(script);
    const original = timeline(draft, manifest);
    const group = new Set(["voice:one", "voice:two"]);
    expect(moveClips(draft, original, [], group, 0.5)).toBeUndefined();
    expect(timeline(draft, manifest).clips.map((c) => c.start)).toEqual([1.5, 4.5]);
  });
  it("moves linked captions and takes once and removes only the selected language", () => {
    const draft = structuredClone(script);
    draft.video = [];
    const manifest = fixture({ duration: 2, trimEnd: 2 });
    const track = timeline(draft, manifest);
    const both = new Set(["caption:one", "voice:one"]);
    expect(linkedClips(clipItems(track, []), new Set(["caption:one"]))).toEqual(both);
    expect(moveClips(draft, track, [], both, 0.25)).toBeUndefined();
    const shifted = timeline(draft, manifest);
    expect(shifted.clips[0].start).toBe(1.25);
    expect(shifted.clips[0].captionStart).toBe(1.25);
    const tracks = { "zh-CN": shifted };
    const unlinked = structuredClone(draft);
    deleteClips(unlinked, tracks, shifted, [], new Set(["voice:one"]), false);
    const kept = timeline(validateScript("test", unlinked), manifest);
    expect(kept.clips[0].take).toBeUndefined();
    expect(kept.clips[0].link).toBeUndefined();
    expect(kept.cues).toEqual(shifted.cues);
    expect(kept.narration).toBe(true);
    const voiceOnly = structuredClone(draft);
    deleteClips(voiceOnly, tracks, shifted, [], new Set(["caption:one"]), false);
    const voice = timeline(validateScript("test", voiceOnly), manifest);
    expect(voice.clips[0].take?.id).toBe("take-1");
    expect(voice.clips[0].link).toBeUndefined();
    expect(voice.clips[0].captionRemoved).toBe(true);
    deleteClips(draft, tracks, shifted, [], both, false);
    const deleted = timeline(validateScript("test", draft), manifest);
    expect(deleted.cues.some((c) => c.lineId === "one")).toBe(false);
    expect(deleted.clips[0].take).toBeUndefined();
    expect(draft.lines[0].text["en-US"]).toEqual("Algorithm");
    expect(manifest.lines.one.takes[0].active).toBe(true);
    expect(timeline(draft, fixture({ id: "new" })).clips[0].take?.id).toBe("new");
  });
  it("closes narration per language without changing caption timing, takes or mix", () => {
    const manifest = fixture();
    const original = timeline(script, manifest);
    expect(original.narration).toBe(true);
    expect(timeline(script, defaultTakeManifest("test", "zh-CN")).narration).toBe(false);
    const draft = validateScript("test", {
      ...script,
      voiceTrack: { channels: 1 },
      narration: { "zh-CN": false, "en-US": true },
    });
    const closed = timeline(draft, manifest);
    expect(closed.narration).toBe(false);
    expect(closed.audioEnd).toBe(0);
    expect(closed.cues).toEqual(original.cues);
    expect(closed.clips[0].link).toEqual(original.clips[0].link);
    expect(timeline(draft, defaultTakeManifest("test", "en-US")).narration).toBe(true);
    const preview = deliveryTrack(closed, {
      hidden: [], muted: [], solo: VOICE_LANE, captions: true,
    });
    expect(preview.clips[0].muted).toBe(true);
    expect(mixArgs("audio", preview, "mix.wav")).toBeNull();
    const restored = timeline({ ...draft, narration: { "zh-CN": true } }, manifest);
    expect(restored.voiceTrack).toEqual({ channels: 1 });
    expect(restored.clips).toEqual(original.clips);
  });
  it("routes all languages to narration without rewriting legacy lane metadata or caption links", () => {
    const draft = structuredClone(script);
    draft.lines[0].timing = { "zh-CN": { offset: 0, scale: 1, audioLane: 1 } };
    const checked = validateScript("test", draft);
    const zh = timeline(checked, fixture());
    const en = timeline(checked, { ...fixture({ locale: "en-US" }), locale: "en-US" });
    expect(zh.clips[0].lane).toBe(VOICE_LANE);
    expect(checked.lines[0].timing?.["zh-CN"]?.audioLane).toBe(1);
    expect(en.clips[0].lane).toBe(VOICE_LANE);
    expect(zh.clips[0].link).toEqual({ kind: "voice", id: "one" });
    expect(zh.clips[1].link).toBeUndefined();
    expect(zh.clips[1].lane).toBe(VOICE_LANE);
  });
  it("stacks simultaneous narration waveforms without using media tracks", () => {
    const clips = [
      { id: "a", start: 0, end: 2, take: {} },
      { id: "b", start: 1, end: 3, take: {} },
      { id: "c", start: 2, end: 3, take: {} },
      { id: "empty", start: 0, end: 4 },
    ];
    expect(narrationRows(clips)).toEqual([["a", "c"], ["b"]]);
    expect(narrationRows([])).toEqual([[]]);
  });
  it("keeps timed labels separate from subtitles and other languages", () => {
    const label = { id: "note", start: 1, end: 2, text: "重点", position: "left" };
    const value = validateScript("test", {
      ...script,
      captions: { "zh-CN": false },
      overlays: { "zh-CN": [label] },
    });
    const zh = timeline(value, fixture());
    expect(value).not.toHaveProperty("overlays");
    expect(zh.video?.[0]).toMatchObject({ start: 1, end: 2, clip: {
      lane: 1, id: "note", graphic: { text: { "zh-CN": "重点" }, position: "left" },
    } });
    expect(zh.videoCount).toBe(2);
    expect(subtitles(zh.cues, "srt")).not.toContain(label.text);
    const en = timeline(value, defaultTakeManifest("test", "en-US"));
    expect(en.video?.[0].clip.graphic?.text["en-US"]).toBeUndefined();
    for (const patch of [
      { start: 1 },
      { end: 2 },
      { id: "note" },
      { text: " " },
      { position: "bad" },
    ]) {
      const next = { ...label, id: "next", start: 2, end: 3, ...patch };
      expect(() =>
        validateScript("test", {
          ...script,
          overlays: { "zh-CN": [label, next] },
        }),
      ).toThrow();
    }
  });

  it("retimes speech independently and leaves fixed footage at normal speed", () => {
    const zh = timeline(script, fixture());
    const en = timeline(script, defaultTakeManifest("test", "en-US"));
    expect(zh.captions).toBe(true);
    expect(en.captions).toBe(false);
    expect(zh.clips[0].workflow).toBe("script");
    expect(zh.cues[0]).toMatchObject({ start: 1, end: 5, text: "算法" });
    expect(zh.clips[1].start).toBe(6);
    expect(en.clips[1].start).toBe(4);
    expect(sourceTime(zh.warps, 3)).toBe(2);
    expect(sourceTime(zh.warps, 7)).toBe(5);
    for (const time of [0, 1, 2, 3, 4, 5, 9]) {
      expect(outputTime(zh.warps, sourceTime(zh.warps, time))).toBeCloseTo(time);
    }
  });

  it("follows offsets, trim, activation and reports script changes", () => {
    const zh = timeline(
      script,
      fixture({ offset: 0.25, trimStart: 0.5, trimEnd: 2, scriptText: "旧稿" }),
    );
    expect(zh.cues[0]).toMatchObject({ start: 1.75, end: 3.25 });
    expect(zh.clips[0].warnings).toContain("stale-voice");
    expect(timeline(script, fixture({ active: false })).clips[0].take).toBeUndefined();
  });

  it("applies the caption edit to both the mix and clock", () => {
    const draft = structuredClone(script);
    draft.lines[0].timing = { "zh-CN": { offset: 0.2, scale: 0.5 } };
    const track = timeline(draft, fixture({ gainDb: -3, fadeIn: 0.2 }));
    expect(track.cues[0]).toMatchObject({ start: 1.2, end: 3.2 });
    const command = mixArgs("test", track, "out.wav")!.join(" ");
    expect(command).toContain("atempo=2");
    expect(command).toContain("adelay=1200");
    expect(command).toContain("volume=-3dB");
  });

  it("retimes script-first scenes when a take overruns", () => {
    const track = timeline({ ...script, scenes: {} }, fixture());
    expect(track.warps).toHaveLength(2);
    expect(track.clips[0].warnings).not.toContain("overrun");
    expect(track.clips[0].end).toBe(5);
    expect(track.clips[1].start).toBe(6);
    expect(track.clips[1].warnings).toContain("missing-voice");
    expect(track.clips[1].warnings).not.toContain("overlap");
  });

  it("clips recognition segments at trim boundaries", () => {
    const corrected = structuredClone(script);
    corrected.lines[0].text["zh-CN"] = "算法\n第二句";
    const track = timeline(
      corrected,
      fixture({
        trimStart: 0.5,
        trimEnd: 1.5,
        scriptText: "错字\n第二句",
        transcript: [
          { start: 0, end: 2, text: "错字" },
          { start: 3, end: 4, text: "第二句" },
        ],
      }),
    );
    expect(track.cues[0]).toEqual({ start: 1.5, end: 2.5, lineId: "one", text: "算法" });
    expect(track.cues).toHaveLength(2);
  });

  it("migrates each legacy ID once with Chinese timing and ordinary video locks", () => {
    const label = { id: "title", text: "Hello", start: 2, end: 4, position: "left" };
    const result = validateScript("test", {
      ...script, trackLocks: { overlay: true }, overlaysVisible: { "zh-CN": false },
      video: [{ id: "title", source: "Movie", in: 0, out: 6, speed: 1 }],
      overlays: {
        "en-US": [label, { ...label, id: "more", start: 4, end: 6 }],
        "zh-CN": [{ ...label, text: "你好", start: 1, end: 3 }],
      },
    });
    expect(result.video).toHaveLength(3);
    const [, title, more] = result.video!;
    expect(title.id).not.toBe("title");
    expect(title).toMatchObject({ lane: 1, gap: 1, out: 2, graphic: { text: { "en-US": "Hello", "zh-CN": "你好" } } });
    expect(more.graphic?.text).toEqual({ "en-US": "Hello" });
    expect(result.trackLocks).toEqual({ video: [1, 2] });
    expect(timeline(result, fixture()).video?.[1].hidden).toBe(true);
    expect(validateScript("test", result)).toEqual(result);
  });

  it("rounds subtitles at minute boundaries for SRT and WebVTT", () => {
    const cues = [{ lineId: "one", start: 59.9999, end: 3600.125, text: "你好" }];
    expect(subtitles(cues, "srt")).toContain("00:01:00,000 --> 01:00:00,125");
    expect(subtitles(cues, "vtt")).toContain("WEBVTT\n\n1\n00:01:00.000 --> 01:00:00.125");
  });

  it("rejects invalid, duplicate or ambiguous script lines", () => {
    expect(validateScript("test", script)).toEqual(script);
    expect(() => validateScript("other", script)).toThrow();
    for (const patch of [
      { id: "one" },
      { id: "constructor" },
      { id: "../x" },
      { start: 2 },
      { end: 4 },
      { text: { "de_DE": "x" } },
      { timing: { "zh-CN": { scale: 0, offset: 0 } } },
    ]) {
      expect(() =>
        validateScript("test", {
          ...script,
          lines: [script.lines[0], { ...script.lines[1], ...patch }],
        }),
      ).toThrow();
    }
  });
});

describe("picture timing and caption links", () => {
  const source = "take-40880a2c-b24e-4c16-817d-4ce3414d289a.mp4";
  const audio = { id: "a2", source, start: 0.5, in: 0, out: 3, speed: 1, stream: 1 };
  const project = (): NarrationScript => ({
    ...structuredClone(script),
    workflow: "script",
    originals: [{ ...audio }],
    video: [
      { id: "motion", source: "Intro", in: 0, out: 3, speed: 1 },
      { id: "camera", source, in: 0, out: 4, speed: 1 },
    ],
  });
  it("retimes layered animation independently of unscaled footage and respects voice track mute", () => {
    const draft = project();
    draft.video!.push(
      { ...draft.video![1], id: "live", lane: 1 },
      { ...draft.video![0], id: "text", lane: 2 },
    );
    draft.audioTracks = [{}, {}, { disabled: true }];
    draft.lines[0].audioLane = 2;
    const live = timeline(draft, fixture());
    expect(live.clips[0].muted).toBe(false);
    expect(live.originals[0].lane).toBe(0);
    draft.voiceTrack = { disabled: true };
    const track = timeline(validateScript("test", draft), fixture());
    expect(track.video?.map((i) => [i.start, i.end])).toEqual([
      [0, 5],
      [5, 9],
      [0, 4],
      [0, 5],
    ]);
    expect(track.clips[0]).toMatchObject({ lane: VOICE_LANE, muted: true });
    expect(track.pictureEnd).toBe(9);
    expect(mixArgs("test/zh-CN", track, "out.wav")?.join(" ")).not.toContain("take-1.wav");
    expect(track.cues[0].end).toBe(5);
  });
  it("plans motion from typed captions, then retimes only animation when a recording arrives", () => {
    const draft = project();
    const empty = defaultTakeManifest("test", "zh-CN");
    const before = timeline(draft, empty);
    setCaption(draft, before, before.clips[0], 1, 3);
    const planned = timeline(validateScript("test", draft), empty);
    expect(picturePlan(draft, planned)[0]).toMatchObject({ basis: "caption", start: 1, end: 4 });
    expect(planned.video![1].start).toBe(4);
    const voiced = timeline(draft, fixture());
    expect(picturePlan(draft, voiced)[0]).toMatchObject({ basis: "audio", start: 1, end: 5 });
    expect(voiced.video![1]).toMatchObject({ start: 5, end: 9 });
    expect(voiced.clips[1].start).toBe(6);
    expect(sourceTime(voiced.warps, 3)).toBe(2);
    expect(sourceTime(voiced.warps, 6)).toBe(4);
    expect(voiced.clips[0].scale).toBe(1);
  });
  it("uses the project default and lets voice-first lines wait for a recording", () => {
    const draft = project();
    draft.lines[1].workflow = "voice";
    const track = timeline(draft, fixture());
    expect(picturePlan(draft, track)[1]).toMatchObject({ workflow: "voice", basis: "awaiting-voice" });
    const takes = fixture();
    takes.lines.two = { takes: [{ ...takes.lines.one.takes[0], lineId: "two", trimEnd: 1 }] };
    const voiced = timeline(draft, takes);
    expect(voiced.clips[1].start).toBe(4);
    expect(picturePlan(draft, voiced)[1].basis).toBe("audio");
    expect(voiced.video![1]).toMatchObject({ start: 5, end: 9 });
  });
  it.each([true, false])(
    "links an embedded stream without changing its speed, caption start = %s",
    (atCaption) => {
      const draft = project();
      const manifest = defaultTakeManifest("test", "zh-CN");
      const before = timeline(draft, manifest);
      bindCaption(draft, before, before.clips[0], { kind: "original", id: "a2" }, atCaption);
      const track = timeline(validateScript("test", draft), manifest);
      const start = atCaption ? 1 : 0.5;
      expect(track.cues[0]).toMatchObject({ start, end: start + 3 });
      expect(track.originals[0].speed).toBe(1);
      expect(picturePlan(draft, track)[0].stream).toBe(1);
      expect(mixArgs("test/zh-CN", track, "out.wav")!.join(" ")).toContain("[0:a:1]");
      setCaption(draft, track, track.clips[0], 2, 8);
      expect(draft.originals![0].start).toBe(2);
      const moved = timeline(draft, manifest);
      expect(moved.cues[0]).toMatchObject({ start: 2, end: 5 });
      bindCaption(draft, moved, moved.clips[0]);
      draft.originals![0].start = 9;
      expect(timeline(draft, manifest).cues[0]).toMatchObject({ start: 2, end: 5 });
    },
  );
  it("pins a take from another line while the earlier animation changes length", () => {
    const draft = project();
    const takes = fixture();
    takes.lines.two = { takes: [{ ...takes.lines.one.takes[0], lineId: "two", trimEnd: 1 }] };
    delete takes.lines.one;
    const before = timeline(draft, takes);
    bindCaption(draft, before, before.clips[0], { kind: "voice", id: "two" }, true);
    const track = timeline(draft, takes);
    expect(track.clips[1]).toMatchObject({ start: 1, end: 2, scale: 1 });
    expect(track.cues[0]).toMatchObject({ start: 1, end: 2 });
  });
  it("keeps recognized phrases on the selected source clock after trimming", () => {
    const draft = project();
    draft.lines[0].binding = {
      "zh-CN": { kind: "original", id: "a2", range: { in: 0.4, out: 2 } },
    };
    draft.originals![0] = { ...audio, in: 0.8, start: 1.2 };
    expect(timeline(draft, fixture()).cues[0]).toMatchObject({ start: 1.2, end: 2.4 });
  });
});
