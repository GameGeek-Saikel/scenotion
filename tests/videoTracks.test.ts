import { describe, expect, it } from "vitest";
import { contract, describe as describeProject } from "../plugins/ai/src/server/context";
import { applyEdits, operation } from "../plugins/ai/src/server/edit";
import { pluginStatus, protectContributions } from "../server/pluginPolicy";
import { validateScript } from "../server/scriptFormat";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { timeline, type Studio } from "../src/narration/timeline";
import { editMediaTrack } from "../src/narration/trackEdit";
import { setVideoTransform } from "../src/narration/videoTracks";
import { builtins, defaultSelection, ids, requiredForExport, resolvePlugins } from "../src/plugins/catalog";

function fixture(): Studio {
  const script: NarrationScript = {
    project: "test", version: 1, lines: [],
    videoTracks: [{ name: "Base" }, { name: "Detail" }],
    video: [{ id: "demo", source: "Example", in: 0, out: 2, speed: 1, transform: { x: 15 },
      keys: { zoom: [{ time: 0, value: 130, ease: "linear" }] } }],
  };
  const tracks = Object.fromEntries(["en-US", "zh-CN"].map(lang =>
    [lang, timeline(script, defaultTakeManifest(script.project, lang))]));
  return { script, tracks, revision: "test", takes: {}, videos: [] };
}

describe("video tracks and bus", () => {
  it("keeps transforms with their rows and shares them across locales without editing clips", () => {
    const { script, tracks } = fixture();
    const clips = structuredClone(script.video);
    setVideoTransform(script, 0, { x: 12, width: 120 });
    setVideoTransform(script, 0, { x: 0, rotate: -45 });
    setVideoTransform(script, "master", { opacity: 40 });
    expect(script.video).toEqual(clips);
    expect(script.videoTracks?.[1]).toEqual({ name: "Detail" });
    editMediaTrack(script, tracks, tracks["en-US"], [], { kind: "video", from: 0, to: 1 });
    for (const lang of Object.keys(tracks)) {
      const track = timeline(validateScript("test", script), defaultTakeManifest("test", lang));
      expect(track.videoTracks?.[1]).toEqual({ name: "Base", transform: { width: 120, rotate: -45 } });
      expect(track.videoMaster).toEqual({ opacity: 40 });
      expect(track.video?.[0].clip).toEqual({ ...clips![0], lane: 1 });
    }
    setVideoTransform(script, 1, null);
    setVideoTransform(script, "master", { opacity: 100 });
    expect(script.videoTracks?.[1]).toEqual({ name: "Base" });
    expect(script).not.toHaveProperty("videoMaster");
  });

  it("accepts only bounded video transform fields on the video bus and rows", () => {
    const { script } = fixture();
    for (const transform of [{ brightness: 80 }, { blur: 1 }, { opacity: 101 }, { rotate: NaN },
      { x: -501 }, { height: 0 }, { zoom: 1001 }, { width: "100" }]) {
      expect(() => validateScript("test", { ...script, videoMaster: transform })).toThrow();
      expect(() => validateScript("test", { ...script, videoTracks: [{ transform }] })).toThrow();
      expect(operation.safeParse({ op: "videoTransform", target: 0, value: transform }).success).toBe(false);
    }
    expect(() => validateScript("test", { ...script, audioTracks: [{ transform: { x: 1 } }] })).toThrow();
  });

  it("protects saved transforms while disabled and leaves audio-only delivery available", () => {
    const plan = resolvePlugins(builtins, { ...defaultSelection, [ids.videoTracks]: false });
    const { script } = fixture();
    expect(pluginStatus(plan, script).missing).toEqual([]);
    for (const target of [0, "master"] as const) {
      const next = structuredClone(script);
      setVideoTransform(next, target, { zoom: 70 });
      const { missing } = pluginStatus(plan, next);
      expect(missing).toEqual([ids.videoTracks]);
      expect(requiredForExport(missing, "zh-CN", { video: false, audio: true, language: "zh-CN" })).toEqual([]);
      expect(requiredForExport(missing, "zh-CN", { video: true, audio: false, language: "zh-CN" })).toEqual(missing);
      expect(() => protectContributions(plan, script, next)).toThrow(ids.videoTracks);
      expect(() => protectContributions(plan, next, script)).toThrow(ids.videoTracks);
      const basic = structuredClone(next);
      basic.videoTracks![0].disabled = true;
      basic.videoTracks![1].name = "New name";
      expect(() => protectContributions(plan, next, basic)).not.toThrow();
    }
  });

  it("exposes empty tracks and supports partial MCP edits and resets", async () => {
    const state = fixture();
    const plan = resolvePlugins(builtins, defaultSelection);
    const args = { section: "videoTracks", start: 0, offset: 0 } as const;
    const info = await describeProject(state, args, plan, "standard");
    expect(info.value).toMatchObject({ tracks: [{ lane: 0 }, { lane: 1 }], master: {}, shared: true });
    expect(JSON.stringify(contract("videoTracks"))).toContain("videoTransform");
    const change = { op: "videoTransform", target: 1, value: { x: 10 } } as const;
    const next = applyEdits(state, "en-US", [change, { ...change, value: { zoom: 85 } },
      { ...change, target: "master" }, { ...change, target: "master", value: null }]);
    expect(next.videoTracks?.[1]).toEqual({ name: "Detail", transform: { x: 10, zoom: 85 } });
    expect(next.videoMaster).toBeUndefined();
    expect(state.script.videoTracks?.[1]).toEqual({ name: "Detail" });
    expect(() => applyEdits(state, "zh-CN", [{ ...change, target: 2 }])).toThrow(/Unknown video track/);
    await expect(describeProject(state, args, resolvePlugins(builtins, {}), "standard")).rejects.toThrow(ids.videoTracks);
  });
});
