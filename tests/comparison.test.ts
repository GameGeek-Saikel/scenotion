import { describe, expect, it } from "vitest";
import { validateScript } from "../server/scriptFormat";
import { clipItems, groupClips, linkedClips, moveClips } from "../src/narration/clipSelection";
import { alignTimelines, linkLineTiming } from "../src/narration/comparison";
import { commitCut, cutFor } from "../src/narration/languageCuts";
import { moveVoice, setCaption } from "../src/narration/links";
import { mediaOwners, localizedMedia } from "../src/narration/localizedMedia";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";

const movie = "take-00000000-0000-0000-0000-000000000001.mp4";
const other = "take-00000000-0000-0000-0000-000000000002.mp4";
const shot = { id: "one", in: 0, out: 2, speed: 1, source: movie };
function project(): NarrationScript {
  return {
    version: 1, project: "demo", video: [shot, { ...shot, id: "two" }],
    originals: [{ ...shot, id: "audio", start: 0 }],
    settings: { languages: ["ja-JP", "fr-FR"], sourceLanguage: "ja-JP",
      width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear", retime: "sample",
      background: "#000000", grid: false, guides: false, quality: 1, sampleRate: 48000, channels: 2,
      regions: { "fr-FR": { pictures: { one: other } } } },
    lines: [{ id: "intro", scene: "Intro", start: 0, end: 1,
      text: { "ja-JP": "こんにちは", "fr-FR": "Bonjour" },
      binding: { "fr-FR": { kind: "free", start: 0, end: 0.5 } } }],
  };
}
const track = (script: NarrationScript, locale: string) => timeline(script, defaultTakeManifest("demo", locale));

describe("language comparison", () => {
  it("aligns unequal cues inside matched shots and seeks in both directions", () => {
    const script = project();
    script.languageCuts = { "fr-FR": { video: [{ ...shot, out: 3 }, { ...shot, id: "two" }] } };
    const map = alignTimelines(track(script, "ja-JP"), track(script, "fr-FR"));
    expect(map("ja-JP", 0.8)).toBeCloseTo(0.4);
    expect(map("ja-JP", 2)).toBe(3);
    expect(map("fr-FR", 4)).toBe(3);
    for (const time of [0, 0.7, 1.5, 2, 3, 4])
      expect(map("fr-FR", map("ja-JP", time))).toBeCloseTo(time);
    expect(map("ja-JP", 7)).toBe(5);
  });

  it("transfers subtitle deltas while keeping local lengths and translations", () => {
    const script = project(), draft = structuredClone(script);
    const source = track(script, "fr-FR"), target = track(script, "ja-JP");
    setCaption(draft, source, source.clips[0], 0.25, 0.75);
    linkLineTiming(script, draft, source, target);
    expect(track(draft, "ja-JP").clips[0]).toMatchObject({ captionStart: 0.25, captionEnd: 1.5, text: "こんにちは" });
    expect(track(draft, "fr-FR").clips[0]).toMatchObject({ captionStart: 0.25, captionEnd: 1, text: "Bonjour" });
  });

  it("maps unequal recordings by line and preserves both takes when moving their start", () => {
    const script = project();
    delete script.lines[0].binding;
    function voice(locale: string, duration: number) {
      const manifest = defaultTakeManifest("demo", locale);
      manifest.lines.intro = { takes: [{
        id: locale, lineId: "intro", locale, file: locale + ".wav", mimeType: "audio/wav",
        duration, size: 64, createdAt: "", offset: 0, trimStart: 0, trimEnd: duration,
        gainDb: 0, fadeIn: 0, fadeOut: 0, active: true,
      }] };
      return manifest;
    }
    const jp = voice("ja-JP", 0.8), fr = voice("fr-FR", 1.6);
    const left = timeline(script, jp), right = timeline(script, fr);
    expect(alignTimelines(left, right)("ja-JP", 0.4)).toBeCloseTo(0.8);
    const moved = structuredClone(script);
    moveVoice(moved, "fr-FR", right.clips[0], 0.2);
    linkLineTiming(script, moved, right, left);
    expect(timeline(moved, jp).clips[0]).toMatchObject({ start: 0.2, take: { id: "ja-JP", duration: 0.8 } });
    expect(timeline(moved, fr).clips[0]).toMatchObject({ start: 0.2, take: { id: "fr-FR", duration: 1.6 } });
  });

  it("aligns manually related shots when the two versions have distinct clip IDs", () => {
    const script = project();
    script.lines = [];
    script.languageCuts = { "fr-FR": { video: [
      { ...shot, id: "insert", out: 1 }, { ...shot, id: "end", out: 3 },
    ] } };
    groupClips(script, new Set(["video:one", "video:insert"]), false);
    const map = alignTimelines(track(script, "ja-JP"), track(script, "fr-FR"));
    expect(map("ja-JP", 2)).toBeCloseTo(1);
    expect(map("fr-FR", 0.5)).toBeCloseTo(1);
  });

  it("stores an independent cut, then only reapplies the changed fields of a linked edit", () => {
    const script = project(), solo = structuredClone(script);
    solo.video![0].transform = { zoom: 130, x: 15 };
    solo.video!.push({ ...shot, id: "local" });
    const step = commitCut(script, solo, "fr-FR", true, "ja-JP");
    expect(step.video).toEqual(script.video);
    const linked = structuredClone(step);
    linked.video![0].transform = { zoom: 110 };
    const result = validateScript("demo", commitCut(step, linked, "ja-JP", false, "fr-FR"));
    expect(result.video).toHaveLength(2);
    const version = localizedMedia(result, "fr-FR");
    expect(version.video).toHaveLength(3);
    expect(version.video![0]).toMatchObject({ source: other, transform: { zoom: 110, x: 15 } });
    expect(version.video![1].transform).toBeUndefined();
    expect(cutFor(result, "fr-FR").video![0].source).toBe(movie);
    expect(result.video![0].transform).toEqual({ zoom: 110 });
  });

  it("links and unlinks individual occurrences across picture and sound tracks", () => {
    const script = project();
    groupClips(script, new Set(["video:one", "original:audio"]), false);
    groupClips(script, new Set(["video:two", "original:audio"]), false);
    const source = track(script, "ja-JP"), picked = new Set(["video:two"]);
    expect(linkedClips(clipItems(source, script.video!), picked)).toEqual(
      new Set(["video:one", "video:two", "original:audio"]));
    const moved = structuredClone(script);
    expect(moveClips(moved, source, moved.video!, picked, 1)).toBeUndefined();
    expect(moved.originals![0].start).toBe(1);
    expect(moved.video![0].gap).toBe(1);
    groupClips(moved, picked, true);
    expect(moved.clipGroups).toBeUndefined();
  });

  it("links controls on distinct local clips without replacing their files", () => {
    const script = project();
    script.languageCuts = { "fr-FR": { video: [{ ...shot, source: other, id: "local" }] } };
    groupClips(script, new Set(["video:one", "video:local"]), false);
    const draft = structuredClone(script);
    draft.video![0].transform = { rotate: 20 };
    const saved = commitCut(script, draft, "ja-JP", false, "fr-FR");
    expect(cutFor(saved, "fr-FR").video![0]).toMatchObject({ source: other, transform: { rotate: 20 } });
    expect(saved.video![1].transform).toBeUndefined();
    const solo = commitCut(script, draft, "ja-JP", true, "fr-FR");
    expect(cutFor(solo, "fr-FR").video![0].transform).toBeUndefined();
  });

  it("infers regional ownership and lets explicit assignments override defaults", () => {
    const script = project();
    const owners = mediaOwners(script, []);
    expect(owners.get(movie)).toBeUndefined();
    expect(owners.get(other)).toBe("fr-FR");
    script.mediaLocales = { [other]: "*", [movie]: "ja-JP" };
    const next = mediaOwners(script, [{ file: other, name: "movie", audio: true, duration: 4, locale: "fr-FR" }]);
    expect(next.get(other)).toBe("*");
    expect(next.get(movie)).toBe("ja-JP");
  });

  it("validates independent sequences and rejects ambiguous membership", () => {
    const script = project();
    script.languageCuts = { "fr-FR": { video: [shot, shot] } };
    expect(() => validateScript("demo", script)).toThrow(/Invalid video clip/);
    delete script.languageCuts;
    script.clipGroups = [["video:one", "video:two"], ["video:one", "original:audio"]];
    expect(() => validateScript("demo", script)).toThrow(/clipGroups/);
  });

  it("retains the other language's caption binding after an independent audio deletion", () => {
    const script = project();
    script.lines[0].binding = {
      "ja-JP": { kind: "original", id: "audio" }, "fr-FR": { kind: "original", id: "audio" },
    };
    const draft = structuredClone(script);
    draft.originals = [];
    draft.lines[0].binding = {
      "ja-JP": { kind: "free", start: 0, end: 2 }, "fr-FR": { kind: "free", start: 0, end: 2 },
    };
    const result = commitCut(script, draft, "ja-JP", true, "fr-FR");
    expect(track(result, "ja-JP").clips[0].link).toBeUndefined();
    expect(track(result, "fr-FR").clips[0].link).toEqual({ kind: "original", id: "audio" });
  });
});
