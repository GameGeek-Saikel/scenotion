import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { inheritRegionCut } from "../../src/narration/localizedMedia";
import core from "../../plugins/cliff/src/shared";
import { readUI, readVideo, uiTemplate, videoTemplate } from "../../src/plugins/localization";
import { defaultTakeManifest, setCaptionText, type NarrationScript } from "../../src/narration/model";
import { timeline, type Studio } from "../../src/narration/timeline";
import { validateScript } from "../../server/scriptFormat";
import { protectContributions } from "../../server/pluginPolicy";
import { builtins, defaultSelection, ids, resolvePlugins } from "../../src/plugins/catalog";

const original = "take-11111111-1111-1111-1111-111111111111.mp4";
const target = "take-22222222-2222-2222-2222-222222222222.mp4";
const script: NarrationScript = {
  version: 1, project: "example", lines: [
    { id: "one", scene: "demo", start: 0, end: 1, text: { "zh-CN": "示例" } },
  ],
  settings: {
    width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
    retime: "sample", background: "#000000", guides: false, grid: false, quality: 1,
    sampleRate: 48000, channels: 2, sourceLanguage: "zh-CN", languages: ["zh-CN", "fr-FR"],
  },
  video: [
    { id: "clip", source: original, in: 0, out: 1, speed: 1 },
    { id: "chapter", source: "local/Chapter", in: 0, out: 1, speed: 1 },
  ],
  originals: [{ id: "sound", source: original, start: 0, in: 0, out: 1, speed: 1 }],
};
const studio = {
  script, videos: [original, target].map(file => ({ file, name: file, duration: 1, audio: true })),
  takes: {}, tracks: {}, revision: "1",
} as Studio;
const catalog = (clan: string, group: string, id: string, source: string, value: string) =>
  ["CLIFF 1.1", "namespace: scenotion", "clan: " + clan, "source-language: " +
    (clan === "editor" ? "en-US" : "zh-CN"), "target-language: fr-FR", "",
    "[" + group + "]", "type: label", "", "<" + id + ">", "source: " + JSON.stringify(source),
    "target: " + JSON.stringify(value), "status: final", ""].join("\n");

describe("CLIFF project resources", () => {
  it("reads the project samples distributed with the tutorial", () => {
    const sample = (name: string) => readFileSync("examples/localization/" + name + ".en-US.cliff", "utf8");
    expect(readUI(core(), sample("editor")).messages.materials).toBe("Media library");
    const pack = readVideo(core(), sample("video"), studio, "zh-CN");
    expect(pack.region.scenes?.["codeWorkflow.title"]).toBe("Code is a timeline.");
  });

  it("inherits regional media and independent motion fields across cuts", () => {
    const copy = structuredClone(script);
    const region = { pictures: { clip: target }, sounds: { sound: target },
      titles: { title: "A" }, variables: { chapter: { chapterText: "B" } } };
    copy.settings!.regions = { "fr-FR": region };
    for (const id of ["clip", "title", "chapter"]) inheritRegionCut(copy, id, id + "2", "video");
    inheritRegionCut(copy, "sound", "sound2", "audio");
    expect(region).toMatchObject({ pictures: { clip2: target }, sounds: { sound2: target },
      titles: { title2: "A" }, variables: { chapter2: { chapterText: "B" } } });
    region.variables.chapter.chapterText = "C";
    expect(region.variables).toMatchObject({ chapter2: { chapterText: "B" } });
  });

  it("exports an untranslated interface template with just the project overrides", () => {
    const cliff = core();
    const catalog = readFileSync("locales/zh-CN/editor.cliff", "utf8");
    const template = uiTemplate(cliff, catalog, "ja-JP", { materials: "Example" });
    expect(cliff.read(template, "editor").header.format).toBe("mf2");
    expect(readUI(cliff, template)).toEqual({ locale: "ja-JP", messages: { materials: "Example" } });
    expect(template).not.toContain("项目素材");
    expect(cliff.read(template, "editor").groups[0].entries.length).toBeGreaterThan(900);
  });

  it("imports UI entries without allowing a replacement of the recovery dictionary", () => {
    const text = catalog("editor", "Workspace", "materials", "Media", "Test");
    expect(readUI(core(), text)).toEqual({ locale: "fr-FR", messages: { materials: "Test" } });
    expect(() => readUI(core(), text.replace("fr-FR", "zh-CN"))).toThrow();
    expect(() => readUI(core(), text.replace("Workspace", "Scenes"))).toThrow();
  });

  it("round-trips a template and resolves the localized timeline without mutating the source", () => {
    const draft = videoTemplate(studio, "zh-CN", "fr-FR");
    expect(core().validate(draft)).toEqual([]);
    const translated = draft.replaceAll("status: initial", 'target: "Test"\nstatus: final')
      .replaceAll('source: "' + original + '"\ntarget: "Test"', 'source: "' + original + '"\ntarget: "' + target + '"');
    const { region, captions } = readVideo(core(), translated, studio, "zh-CN");
    expect(captions.one).toBe("Test");
    expect(region.scenes?.["codeWorkflow.title"]).toBe("Test");
    const next = structuredClone(script);
    next.settings!.regions = { "fr-FR": region };
    next.lines[0].text["fr-FR"] = captions.one;
    const saved = validateScript("example", next);
    const localized = timeline(saved, defaultTakeManifest("example", "fr-FR"));
    expect(localized.video?.[0].clip.source).toBe(target);
    expect(localized.video?.[1].clip.variables?.chapterText).toBe("Test");
    expect(localized.originals[0].source).toBe(target);
    expect(localized.clips[0].text).toBe("Test");
    expect(saved.video?.[0].source).toBe(original);
    const base = timeline(saved, defaultTakeManifest("example", "zh-CN"));
    expect(base.video?.[0].clip.source).toBe(original);
    expect(base.pictureEnd).toBe(localized.pictureEnd);
    const disabled = resolvePlugins(builtins, { ...defaultSelection, [ids.video]: false });
    expect(() => protectContributions(disabled, script, next)).toThrow(ids.video);
  });

  it("rejects stale captions, unknown groups, short media and paths", () => {
    for (const text of [
      catalog("video", "Captions", "one", "stale", "Test"),
      catalog("video", "Other", "one", "source", "Test"),
      catalog("video", "Pictures", "clip", original, "../file.mp4"),
      catalog("video", "Variables", "chapter__seedRadius", "23", "20"),
    ]) expect(() => readVideo(core(), text, studio, "zh-CN")).toThrow();
    const short = structuredClone(studio);
    short.videos[1].duration = 0.5;
    expect(() => readVideo(core(), catalog("video", "Pictures", "clip", original, target), short, "zh-CN")).toThrow();
  });
});

describe("CLIFF 1.2", () => {
  const modern = (target: string, format = "plain") =>
    catalog("video", "Captions", "one", "示例", target)
      .replace("CLIFF 1.1", "CLIFF 1.2").replace("target-language: fr-FR", "target-language: fr-FR\nformat: " + format);
  const read = (text: string, params = {}) => readVideo(core(), text, studio, "zh-CN", params);

  it("exports 1.2 by default and preserves plain code, empty target and review state", () => {
    const draft = structuredClone(studio);
    const line = draft.script.lines[0];
    setCaptionText(line, "zh-CN", 'function point() {', "zh-CN");
    setCaptionText(line, "fr-FR", "", "zh-CN", "reviewed");
    const source = videoTemplate(draft, "zh-CN", "fr-FR");
    expect(source).toMatch(/^CLIFF 1\.2\n/);
    expect(source).toContain('source: "function point() {"\ntarget: ""\nstatus: reviewed');
    const pack = readVideo(core(), source, draft, "zh-CN");
    expect(pack.captions.one).toBe("");
    expect(pack.statuses.one).toBe("reviewed");
    expect(read(modern("const coords = {")).captions.one).toBe("const coords = {");
    const ui = catalog("editor", "Workspace", "materials", "Test", "").replace("CLIFF 1.1","CLIFF 1.2");
    expect(readUI(core(), ui).messages.materials).toBe("");
    expect(() => read(modern("text").replace('target: "text"\nstatus: final', 'status: initial'))).toThrow("CLIFF · 0");
    setCaptionText(line, "fr-FR", "nouveau", "zh-CN");
    expect(line.translationStatus?.["fr-FR"]).toBeUndefined();
    setCaptionText(line, "fr-FR", "nouveau", "zh-CN", "final");
    setCaptionText(line, "zh-CN", "重写", "zh-CN");
    expect(line.translationStatus).toBeUndefined();
  });

  it("applies explicit MF1, MF2, group replacements and entry clears without guessing", () => {
    expect(read(modern("{n, plural, one {un} other {plusieurs}}","mf1"), { n: 2 }).captions.one).toBe("plusieurs");
    const mf2 = modern("Bonjour {$name}", "mf1").replace("type: label", "type: label\nformat:: mf2");
    expect(read(mf2, { name: "Sol" }).captions.one).toBe("Bonjour Sol");
    expect(() => read(mf2)).toThrow(/Captions · one/);
    expect(read(mf2.replace("<one>", "<one>\nformat::")).captions.one).toBe("Bonjour {$name}");
    expect(() => read(modern("bad {", "mf1"))).toThrow();
    expect(() => read(modern("text"), { item: [] })).toThrow(/arguments/);
    const sample = modern("Bonjour");
    expect(() => read(sample + "\n" + sample.slice(sample.indexOf("<one>")))).toThrow();
    expect(() => read(sample.replace("CLIFF 1.2", "CLIFF 1.2.0"))).toThrow();
  });

  it("exposes recursive CLIFF context and retains declarations across serialization", () => {
    const api = core();
    const text = modern("{n}", "mf1").replace("[Captions]", '[Parent]\ncontext: "outside"\ntype: label\n\n[Parent.Child]')
      .replace("type: label\n\n<one>", 'context:: "inside"\n\n<one>');
    const doc = api.read(text, "video");
    const next = api.read(api.serialize(doc), "video");
    const group = next.groups[1];
    expect(api.resolveEntry(next, group, group.entries[0])).toMatchObject({ context: "inside", format: "mf1", type: "label" });
  });
});
