import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { activatePlugin } from "../editor/plugins/activate";
import { runtime } from "../editor/plugins/state";
import { transitionLimits } from "../src/narration/preflight";
import { applyEdits } from "../plugins/ai/src/server/edit";
import { contract, describe as context } from "../plugins/ai/src/server/context";
import { mixArgs } from "../server/media";
import { manifestSchema, preparePackage } from "../server/pluginPackage";
import { pluginStatus, protectContributions } from "../server/pluginPolicy";
import { validateScript } from "../server/scriptFormat";
import { copyMedia, pasteMedia } from "../src/narration/clipClipboard";
import { defaultTakeManifest, type NarrationScript, type VoiceTake } from "../src/narration/model";
import { timeline, type Studio } from "../src/narration/timeline";
import { cutKey, pruneTransitions, setTransition, transitionCuts, transitionProgress, type TransitionSpec } from "../src/narration/transitions";
import { builtins, defaultSelection, ids, requiredForExport, resolvePlugins, type Plugin } from "../src/plugins/catalog";

const picture = { kind: "video", left: "a", right: "b" } as const;
const sound = { kind: "audio", left: "ax", right: "bx" } as const;
const dissolve = { preset: "scenotion.effects/dissolve", duration: 1 };
const power = { preset: "scenotion.effects/power", duration: 0.6 };
const source = "take-" + "a".repeat(36) + ".mp4";
const file = { name: "A", file: source, duration: 5, audio: true };
const plan = resolvePlugins(builtins, defaultSelection);
function fixture(): NarrationScript {
  const video = ["a", "b"].map(id => ({ id, in: 1, out: 3, speed: 1, source }));
  return { version: 1, project: "test", lines: [], video,
    originals: video.map((c, i) => ({ ...c, start: i * 2, videoId: c.id, id: c.id + "x" })) };
}
function track(s: NarrationScript, locale = "zh-CN", videos = [file]) {
  return timeline(s, defaultTakeManifest(s.project, locale), undefined, videos);
}
function studio(script: NarrationScript): Studio {
  return { script, revision: "test", videos: [file], takes: {}, tracks: { "zh-CN": track(script) } };
}

describe("transition timing and editing", () => {
  it("uses adjacent clips on the same lane and leaves the timeline intact", () => {
    const script = fixture();
    script.video!.splice(1, 0, { ...script.video![0], id: "top", lane: 2 });
    setTransition(script, picture, dissolve);
    setTransition(script, sound, power);
    const view = track(validateScript("test", script));
    expect(transitionCuts(view).map(cutKey)).toEqual([cutKey(picture), cutKey(sound)]);
    expect(view.transitions[0]).toMatchObject({ start: 1.5, end: 2.5, cut: 2, lane: 0 });
    expect(view.transitions[1]).toMatchObject({ start: 1.7, end: 2.3, audio: { overlap: true } });
    expect([view.pictureEnd, view.audioEnd]).toEqual([4, 4]);
    script.video!.at(-1)!.gap = 0.04;
    expect(() => validateScript("test", script)).toThrow(/adjacent/);
    pruneTransitions(script);
    expect(script.transitions?.map(cutKey)).toEqual([cutKey(sound)]);
  });

  it("keeps adjacent transitions centered without stacking on short clips", () => {
    const script = fixture();
    script.video![1].out = 1.25;
    script.video!.push({ ...script.video![0], id: "c" });
    setTransition(script, picture, dissolve);
    setTransition(script, { kind: "video", left: "b", right: "c" }, dissolve);
    const cut = track(script);
    const [a, b] = cut.transitions;
    const limits = transitionLimits(cut, 24);
    expect(limits.count).toBe(2);
    expect(limits.first[0]).toMatchObject({ id: "video:a:b", requestedFrames: 24,
      actualFrames: 6, separateFades: false, start: a.start, cut: a.cut });
    expect(a.end).toBe(b.start);
    expect(a.start + a.end).toBe(2 * a.cut);
    expect(b.start + b.end).toBe(2 * b.cut);
    expect(transitionProgress(0.25, "smooth")).toBeCloseTo(0.15625);
  });

  it("inherits a shared transition and restores it after a local override or hard cut", () => {
    const script = fixture();
    setTransition(script, picture, dissolve);
    setTransition(script, picture, { ...dissolve, preset: "scenotion.effects/black" }, "en-US");
    expect(track(script).transitions[0].spec).toEqual(dissolve);
    expect(track(script, "en-US").transitions[0].localized).toBe(true);
    setTransition(script, picture, null, "en-US");
    expect(track(script, "en-US").transitions).toHaveLength(0);
    setTransition(script, picture, "inherit", "en-US");
    expect(track(script, "en-US").transitions[0].spec).toEqual(dissolve);
    setTransition(script, picture, null);
    expect(script.transitions).toBeUndefined();
  });

  it("follows the outgoing half after a linked split and copies both sides together", () => {
    const script = fixture();
    setTransition(script, picture, dissolve);
    setTransition(script, sound, power);
    const next = applyEdits(studio(script), "zh-CN", [{ op: "split", id: "a", right: "middle", at: 1 }]);
    expect(next.transitions?.map(c => c.left)).toEqual(["middle", next.originals![1].id]);
    const view = track(script);
    const copied = copyMedia(script, view, script.video!, new Set(["video:a", "video:b"]))!;
    expect(pasteMedia(script, {}, view, script.video!, copied, 4)).toBeInstanceOf(Set);
    expect(track(validateScript("test", script)).transitions.map(c => c.cut)).toEqual([2, 6, 2, 6]);
  });

  it("accounts for speed and per-language stream lengths before extending the source", () => {
    const script = fixture();
    const second = "take-" + "b".repeat(36) + ".mp4";
    script.settings = {
      width: 1280, height: 720, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
      retime: "sample", background: "#000000", guides: false, grid: false, quality: 1,
      sampleRate: 48000, channels: 2, sourceLanguage: "zh-CN", regions: { "en-US": { sounds: { ax: second } } },
    };
    script.originals![0].speed = 2;
    script.originals![1].start = 1;
    setTransition(script, sound, power);
    const base = track(script);
    expect(base.transitions[0].audio?.overlap).toBe(true);
    expect(mixArgs("test", base, "mix")!.join(" ")).toMatch(/atrim=start=1:end=3.6.*curve=qsin.*atrim=start=0.7/);
    const local = track(script, "en-US", [file, { ...file, file: second, duration: 3.1 }]);
    expect(local.transitions[0].audio?.overlap).toBe(false);
    expect(transitionLimits(base, 60).count).toBe(0);
    expect(transitionLimits(local, 60).first).toMatchObject([
      { kind: "audio", actualFrames: 36, requestedFrames: 36, separateFades: true },
    ]);
    expect(mixArgs("test", local, "mix")!.join(" ")).toMatch(/atrim=start=1:end=3,.*afade=t=out:ss=33600:ns=14400/);
  });

  it("crossfades adjacent active voice takes without shifting captions", () => {
    const script = fixture();
    script.lines = ["one", "two"].map((id, i) => ({ id, scene: id, start: i, end: i + 1, text: { "zh-CN": id } }));
    const takes = defaultTakeManifest(script.project, "zh-CN");
    for (const { id } of script.lines) {
      const take: VoiceTake = { id, lineId: id, locale: "zh-CN", file: "take-" + id + ".wav", mimeType: "audio/wav",
        duration: 2, trimStart: 0.5, trimEnd: 1.5, gainDb: 0, fadeIn: 0, fadeOut: 0, size: 1, createdAt: "", offset: -0.5, active: true };
      takes.lines[id] = { takes: [take] };
    }
    const previous = timeline(script, takes);
    setTransition(script, { kind: "voice", left: "one", right: "two" }, power);
    const next = timeline(script, takes);
    expect(next.cues).toEqual(previous.cues);
    expect(next.transitions[0].audio?.overlap).toBe(true);
    expect(mixArgs("test", next, "mix")!.join(" ")).toContain("afade=t=in:ss=0:ns=28800");
  });
});

describe("effects and host contracts", () => {
  afterEach(() => {
    runtime.project = undefined;
    runtime.services.clear();
    runtime.transitions.clear();
    runtime.transitionRenderers.clear();
  });
  it("rejects duplicate cuts, wrong preset types, unknown parameters and invalid values", () => {
    const script = fixture();
    const invalid: TransitionSpec[] = [power, { ...dissolve, params: { foo: 0 } },
      { ...dissolve, preset: "scenotion.effects/wipe", params: { direction: 4 } }];
    for (const spec of invalid) {
      const next = structuredClone(script);
      setTransition(next, picture, spec);
      expect(() => protectContributions(plan, script, next)).toThrow();
    }
    const entry = { ...picture, shared: dissolve };
    for (const transitions of [[entry, entry], [{ ...picture, shared: { ...dissolve, duration: 0 } }]])
      expect(() => validateScript("test", { ...script, transitions })).toThrow();
  });
  it("protects disabled data and requires recovery only for affected exports", () => {
    const script = fixture();
    setTransition(script, picture, dissolve, "en-US");
    const disabled = resolvePlugins(builtins, { ...defaultSelection, [ids.effects]: false });
    const { missing, transitionPlugins } = pluginStatus(disabled, script);
    const required = (language: string, video: boolean) =>
      requiredForExport(missing, "zh-CN", { language, video, audio: true }, [], transitionPlugins);
    expect(required("en-US", true)).toContain(ids.effects);
    expect(required("en-US", false)).toEqual([]);
    expect(required("zh-CN", true)).toEqual([]);
    expect(requiredForExport(missing, "zh-CN", { language: "*", video: true, audio: true, individual: true },
      [], transitionPlugins)).toEqual([]);
    expect(requiredForExport(["example.pack"], "zh-CN", { language: "*", video: false, audio: true },
      ["example.pack"], [{ id: "example.pack", kind: "audio", language: "en-US" }])).toEqual(["example.pack"]);
    expect(() => protectContributions(disabled, script, fixture())).toThrow(ids.effects);
    expect(() => protectContributions(disabled, script, { ...script, markers: [1] })).not.toThrow();
    const localOff = resolvePlugins(builtins, { ...defaultSelection, [ids.video]: false });
    expect(() => protectContributions(localOff, script, fixture())).toThrow(ids.video);
  });
  it("validates ownership and only publishes a complete SDK pack", async () => {
    const upload = { files: ["plugin.json", "render.ts"].map(name =>
      ({ name, text: readFileSync("examples/plugins/iris/" + name, "utf8") })) };
    const { manifest } = await preparePackage(upload);
    const plugin: Plugin = manifest;
    const spec = plugin.transitions![0];
    expect(manifestSchema.safeParse({ ...plugin, transitions: [{ ...spec, id: dissolve.preset }] }).success).toBe(false);
    expect(manifestSchema.safeParse({ ...plugin, entries: {} }).success).toBe(false);
    runtime.project = "test";
    await expect(activatePlugin(plugin, true, async () => () => {})).rejects.toThrow("Missing transition");
    expect(runtime.transitions.size).toEqual(0);
    await activatePlugin(plugin, true, async () => ctx => ctx.transition(spec.id, () => {}));
    expect(runtime.transitionRenderers.has(spec.id)).toBe(true);
    expect(runtime.transitions.size).toBe(2);
  });
  it("lets MCP discover, preview, override, remove and restore transitions", async () => {
    const script = fixture();
    const edit = { op: "transition", ...picture, value: dissolve } as const;
    const next = applyEdits(studio(script), "zh-CN", [edit]);
    expect(script.transitions).toBeUndefined();
    const info = await context(studio(next), { section: "transitions", offset: 0, start: 0 }, plan, "auto");
    expect(info.value).toMatchObject({ transitions: [{ spec: dissolve }] });
    expect(JSON.stringify(contract("transitions"))).toContain("locales");
    const local = { ...edit, scope: "locale", value: null } as const;
    const override = applyEdits(studio(next), "zh-CN", [local]);
    expect(track(override).transitions).toHaveLength(0);
    expect(track(applyEdits(studio(override), "zh-CN", [{ ...local, value: "inherit" }])).transitions).toHaveLength(1);
    expect(() => applyEdits(studio(script), "zh-CN", [{ ...edit, right: "a" }])).toThrow(/adjacent/);
  });
});
