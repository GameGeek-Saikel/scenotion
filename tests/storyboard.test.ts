import { describe, expect, it } from "vitest";
import { markerGroups } from "../plugins/storyboard/src/storyboard/markerGroups";
import { migrateStoryboard, validateScript } from "../server/scriptFormat";
import { protectContributions } from "../server/pluginPolicy";
import { editStoryboard, storyOperation } from "../plugins/ai/src/server/storyboard";
import { contract, describe as describeSection } from "../plugins/ai/src/server/context";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { storyMarkers, storySpans } from "../src/narration/storyboard";
import { timeline, type Studio } from "../src/narration/timeline";
import { builtins, defaultSelection, ids, resolvePlugins } from "../src/plugins/catalog";
import core from "../plugins/cliff/src/core";
import { readVideo, videoTemplate } from "../src/plugins/localization";

function project(): NarrationScript {
  return {
    version: 1, project: "test", video: [], lines: [], markers: [0, { time: 3, name: "Cut" }],
    storyboard: {
      draft: "开场\n\n结尾", markers: { draft: 0 },
      shots: [
        { id: "one", duration: 1.2, marker: "auto", visual: "远景" },
        { id: "two", duration: 2.5, marker: "auto", sound: "风" },
        { id: "three", duration: 0.3, marker: 3 },
      ],
    },
  };
}
function studio(script = project()): Studio {
  return { script, revision: "test", videos: [], takes: {}, tracks: {
    "zh-CN": timeline(script, defaultTakeManifest(script.project, "zh-CN")),
  } };
}
const plan = (disabled?: string) => resolvePlugins(builtins,
  disabled ? { ...defaultSelection, [disabled]: false } : defaultSelection);

describe("storyboard", () => {
  it("shares ruler positions without rounding away the selected frame or clipping the end icons", () => {
    const mark = { frame: 40, name: "Cut" };
    const shot = { frame: 40, name: "Close-up" };
    const next = { frame: 41, name: "Dialogue" };
    const entries = [mark, { frame: 0 }, next, shot, { frame: 100 }];
    const small = markerGroups(entries, 200, 10, 10);
    expect(small.map(group => group.x)).toEqual([9, 80, 191]);
    expect(small[1].items).toEqual([mark, shot, next]);
    expect(small[1].items[2].frame).toBe(41);
    const zoom = markerGroups(entries, 2000, 10, 10);
    expect(zoom.map(group => group.items.length)).toEqual([1, 2, 1, 1]);
    expect(zoom[1].items).toEqual([mark, shot]);
    expect(zoom[2].items).toEqual([next]);
  });

  it("keeps production timing separate and resolves both fixed and moving references", () => {
    const script = project();
    const { storyboard, ...without } = script;
    expect(studio(script).tracks).toEqual(studio(without).tracks);
    expect(storySpans(storyboard).map(s => [s.start, s.end])).toEqual([[0, 1.2], [1.2, 3.7], [3.7, 4]]);
    expect(storyMarkers(storyboard).map(m => m.time)).toEqual([0, 0, 1.2, 3]);
    const next = editStoryboard(script, [
      { op: "move", id: "two", before: "one" }, { op: "update", id: "two", duration: 2.8 },
    ]);
    expect(storyMarkers(next.storyboard).map(m => m.time)).toEqual([0, 0, 2.8, 3]);
    expect(next.markers).toEqual(script.markers);
    expect(storyboard!.shots[0].id).toBe("one");
  });

  it("edits the shared draft and safely removes references and shots by ID", () => {
    const script = project();
    const next = editStoryboard(script, [
      { op: "write", field: "draft", text: "Open", marker: null },
      { op: "add", id: "new", before: "two", dialogue: "Intro" },
      { op: "update", id: "one", visual: "Sky", marker: null }, { op: "remove", id: "three" },
    ]);
    const saved = validateScript("test", next);
    expect(saved.storyboard?.shots.map(s => s.id)).toEqual(["one", "new", "two"]);
    expect(saved.storyboard?.shots[0].visual).toBe("Sky");
    expect(saved.storyboard?.shots[1].dialogue).toBe("Intro");
    expect(saved.storyboard?.draft).toBe("Open");
    expect(storyMarkers(saved.storyboard)).toEqual([{ kind: "storyboard", time: 4.2, shot: "two" }]);
    expect(() => editStoryboard(script, [
      { op: "remove", id: "one" }, { op: "update", id: "one", duration: 3 },
    ])).toThrow(/Unknown/);
    expect(script.storyboard?.shots).toHaveLength(3);
  });

  it("shares ordered images across locales and keeps the video reference when changing the cover", () => {
    const picture = "take-" + "a".repeat(36) + ".mp4";
    const sketch = { file: "a".repeat(64) + ".png", name: "草图.png" };
    const still = { file: "b".repeat(64) + ".jpg", name: "still.jpg" };
    const update = { op: "update" as const, id: "one" };
    const base = editStoryboard(project(), [{ ...update, picture, images: [sketch, still] }]);
    const next = validateScript("test", editStoryboard(base, [{ ...update, images: [still, sketch] }]));
    expect(next.storyboard!.shots[0]).toMatchObject({
      picture, images: [still, sketch], visual: "远景",
    });
    expect(base.storyboard!.shots[0].images).toEqual([sketch, still]);
    expect(storyMarkers(next.storyboard)).toEqual(storyMarkers(base.storyboard));
    expect(() => protectContributions(plan(ids.storyboard), base, next)).toThrow(ids.storyboard);
    expect(editStoryboard(next, [{ ...update, images: [] }]).storyboard!.shots[0])
      .toMatchObject({ picture, images: [] });
    for (const images of [[sketch, sketch], [{ ...still, file: "../" + still.file }], [{ ...sketch, name: "" }]]) {
      expect(storyOperation.safeParse({ ...update, images }).success).toBe(false);
      expect(() => validateScript("test", editStoryboard(next, [{ ...update, images }]))).toThrow();
    }
  });

  it("rejects unsafe references, duplicate IDs and invalid timing, and leaves old projects untouched", () => {
    const legacy = { project: "test", version: 1, lines: [] };
    expect(validateScript("test", legacy)).toEqual(legacy);
    const shot = { id: "a", duration: 1 };
    for (const shots of [[shot, shot], [{ ...shot, duration: 0 }], [{ ...shot, marker: -2 }],
      [{ ...shot, picture: "../asset.mp4" }], [{ ...shot, audio: "https://example.org/audio.m4a" }],
      [shot, { id: "b", duration: 86400 }]]) {
      expect(() => validateScript("test", { ...legacy, storyboard: { shots } })).toThrow(/storyboard/);
    }
    expect(storyOperation.safeParse({ op: "update", id: "a", project: "other" }).success).toBe(false);
    expect(contract("storyboard")).toHaveProperty("properties.shots");
  });

  it("reads old language maps without changing the original or accepting maps on new writes", () => {
    const legacy = {
      ...project(),
      storyboard: {
        outline: { "en-US": "Outline", "zh-CN": "大纲" }, draft: { "en-US": "Draft", "zh-CN": "  " },
        music: { "fr-FR": "Piano" }, markers: { draft: 0 },
        shots: [{ id: "a", duration: 2, marker: "auto", scene: "Street",
          visual: { "zh-CN": "远景" }, dialogue: { "zh-CN": "早", "en-US": "Morning" }, sound: {} }],
      },
    };
    expect(() => validateScript("test", legacy)).toThrow(/storyboard/);
    const current = validateScript("test", migrateStoryboard(legacy));
    expect(current.storyboard).toEqual({
      outline: "大纲", draft: "Draft", music: "Piano", markers: { draft: 0 },
      shots: [{ id: "a", duration: 2, marker: "auto", scene: "Street",
        visual: "远景", dialogue: "早", sound: "" }],
    });
    expect(legacy.storyboard.shots[0].dialogue).toEqual({ "zh-CN": "早", "en-US": "Morning" });
    expect(migrateStoryboard(current)).toBe(current);
    expect(contract("storyboard")).toHaveProperty("properties.draft.type", "string");
  });

  it.each(["1.1", "1.2"])("keeps drafts out of video templates and skips the old group in CLIFF %s", version => {
    const data = studio();
    const template = videoTemplate(data, "zh-CN", "en-US");
    expect(core().validate(template)).toEqual([]);
    expect(template).not.toMatch(/\[Storyboard\]|开场|远景/);
    const header = "CLIFF " + version + "\nnamespace: scenotion\nclan: video\nsource-language: zh-CN\ntarget-language: en-US\n";
    const old = '\n[Storyboard]\ntype: label\n\n<visual__one>\nsource: "近景"\ntarget: "Close-up"\nstatus: final\n';
    const scene = '\n[Scenes]\ntype: label\n\n<intro>\nsource: "早晨"\ntarget: "Morning"\nstatus: final\n';
    expect(readVideo(core(), header + old + scene, data, "zh-CN")).toEqual({
      locale: "en-US", region: { scenes: { intro: "Morning" } }, captions: {}, statuses: {},
    });
    expect(() => readVideo(core(), header + old, data, "zh-CN")).toThrow(/CLIFF · 0/);
    expect(data.script.storyboard).toEqual(project().storyboard);
  });

  it("protects a disabled board independently of video localization", () => {
    const script = project();
    const off = plan(ids.storyboard);
    expect(() => protectContributions(off, script, { ...script, markers: [] })).not.toThrow();
    expect(() => protectContributions(off, script, { ...script, storyboard: undefined })).toThrow(ids.storyboard);
    const local = plan(ids.video);
    const next = editStoryboard(script, [{ op: "update", id: "one", visual: "New" }, { op: "remove", id: "two" }]);
    expect(() => protectContributions(local, script, next)).not.toThrow();
  });

  it("filters planned shots separately from timeline markers and gates the MCP section", async () => {
    const data = studio();
    const query = { section: "storyboard" as const, start: 1.2, end: 3.7, offset: 0 };
    const page = await describeSection(data, query, plan(), "standard");
    expect(page.value).toMatchObject({ duration: 4, shots: [{ id: "two", start: 1.2, end: 3.7 }] });
    await expect(describeSection(data, query, plan(ids.storyboard), "standard")).rejects.toThrow(ids.storyboard);
    const result = await describeSection(data, { ...query, section: "markers" }, plan(), "standard");
    expect(result.value).toHaveLength(3);
  });
});
