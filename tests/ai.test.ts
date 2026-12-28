import { describe, it, expect } from "vitest";
import { access, authorize, decide, pending } from "../plugins/ai/src/server/access";
import { applyEdits } from "../plugins/ai/src/server/edit";
import { paginate, contract } from "../plugins/ai/src/server/context";
import { capabilities } from "../plugins/ai/src/server/capabilities";
import { motionPresets } from "../plugins/ai/src/server/presets";
import { planning } from "../plugins/ai/src/server/plan";
import { builtins, defaultSelection, ids, pluginSignature, settingsFor, type Catalog } from "../src/plugins/catalog";
import { timeline, type Studio } from "../src/narration/timeline";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";

function fixture(): Studio {
  const script: NarrationScript = {
    version: 1, project: "test", video: [{ id: "v", source: "take-" + "a".repeat(36) + ".mp4", in: 0, out: 4, speed: 1 }],
    originals: [{ id: "sound", videoId: "v", source: "take-" + "a".repeat(36) + ".mp4", in: 0, out: 4, start: 0, speed: 1 }],
    lines: [{ id: "a", scene: "Intro", start: 0, end: 4, text: { "en-US": "Hi", "zh-CN": "你好" },
      binding: { "zh-CN": { kind: "original", id: "sound", range: { in: 3, out: 4 } } } }],
  };
  return { script, videos: [], revision: "r", takes: {}, tracks: { "zh-CN": timeline(script, defaultTakeManifest("test", "zh-CN")) } };
}

describe("AI production", () => {
  it("advertises core TSX and independent extensions without disclosing private settings", async () => {
    const local = { id: "example.scenes", name: "Local", group: "Local", category: "Test", version: "1.0.0",
      api: "^1", motions: ["example.scenes/intro"], values: { secret: "private-value" } };
    const { plugins, plan } = access({ plugins: [...builtins, local], profiles: [], revision: "ai-directory",
      global: { ...defaultSelection, [local.id]: true }, project: { [ids.code]: false } });
    const { core, plugins: items } = capabilities(plugins, plan);
    expect(core.native_motion).toMatchObject({ format: "tsx", requires: [] });
    expect(items.find(p => p.id === ids.code)).toMatchObject({ enabled: false, tools: ["edit_timeline"] });
    for (const id of [ids.three, ids.math]) {
      expect(items.find(p => p.id === id)).toMatchObject({ nativeRequires: [id], tools: ["native_motion", "edit_timeline"] });
    }
    expect(items.find(p => p.id === ids.ui)?.editorOnly).toBe(true);
    expect(capabilities(plugins, plan, local.id).plugins).toMatchObject([
      { enabled: true, motions: local.motions, sections: ["motions"], tools: ["edit_timeline"] },
    ]);
    expect(JSON.stringify(capabilities(plugins, plan, local.id))).not.toContain("private-value");
    await expect(motionPresets(plan)).resolves.toMatchObject({ presets: [{ id: "three-orbit", requires: [ids.three] }] });
    await expect(motionPresets(plan, "three-orbit")).resolves.toMatchObject({ scene: { requires: [ids.three] } });
    await expect(motionPresets(plan, "CodeWorkflow")).rejects.toThrow(ids.code);
    expect(() => capabilities(plugins, plan, "unknown")).toThrow("Unknown plugin");
  });
  it("keeps the code demonstration presets independent from ThreeStage", async () => {
    const { plan } = access({ plugins: builtins, profiles: [], revision: "presets",
      global: defaultSelection, project: { [ids.three]: false } });
    await expect(motionPresets(plan, "three-orbit")).rejects.toThrow(ids.three);
    await expect(motionPresets(plan, "CodeWorkflow")).resolves.toMatchObject({ requires: [ids.code], kind: "builtin" });
    const empty = access({ plugins: builtins, profiles: [], revision: "none",
      global: defaultSelection, project: { [ids.three]: false, [ids.code]: false } });
    await expect(motionPresets(empty.plan)).resolves.toMatchObject({ presets: [] });
  });
  it("flags prose and missing visuals, preserving shots with picture references", () => {
    expect(planning({ draft: "Script", shots: [] })).toMatchObject({ status: "script-only" });
    expect(planning({ shots: [{ id: "a", duration: 1, dialogue: "Voice" },
      { id: "b", duration: 2, picture: "clip" }, { id: "c", duration: 1, visual: "Wide shot" }] }))
      .toMatchObject({ status: "missing-visuals", count: 1, ids: ["a"] });
  });
  it("keeps MCP registration global and independent of edit revisions", () => {
    const plugin = builtins.find(p => p.id === ids.ai)!;
    const flash = { [ids.ai]: { tier: "flash" } };
    const pro = { [ids.ai]: { tier: "pro" } };
    expect(settingsFor(plugin, undefined, flash).tier).toBe("pro");
    expect(settingsFor(plugin, flash, pro).tier).toBe("flash");
    const signature = (values: Record<string, string>) => pluginSignature({
      active: [{ ...plugin, values: settingsFor(plugin, { [ids.ai]: values }) }], errors: {}, warnings: {},
    });
    expect(signature({ tier: "flash" })).toBe(signature({}));
    expect(signature({ mode: "step" })).not.toBe(signature({}));
  });
  it("binds one decision to a connection, action parameters and revision", () => {
    const edit = (session: string, revision: string) =>
      authorize("step", "edit", session, "test", "edit_timeline", { revision });
    expect(() => edit("one", "r")).toThrow(/Approval required/);
    const request = pending()[0];
    decide(request.id, true);
    expect(() => edit("two", "r")).toThrow(/Approval required/);
    expect(() => edit("one", "changed")).toThrow(/Approval required/);
    expect(() => edit("one", "r")).not.toThrow();
    expect(() => edit("one", "r")).toThrow(/Approval required/);
    for (const r of pending()) decide(r.id, false);
    expect(() => edit("one", "r")).toThrow(/declined/);
  });
  it("keeps global permission limits and works without optional providers", () => {
    const catalog: Catalog = { plugins: builtins, global: { [ids.ai]: true }, revision: "test", profiles: [],
      projectSettings: { [ids.ai]: { mode: "auto" } } };
    expect(access(catalog).mode).toBe("standard");
    expect(access(catalog).plan.active.map(p => p.id)).toEqual([ids.ai]);
    expect(() => access({ ...catalog, revision: "off", global: defaultSelection, project: { [ids.ai]: false } })).toThrow(/Enable/);
  });
  it("previews a linked cut deterministically and follows the matching half of a phrase", () => {
    const state = fixture();
    const cut = () => applyEdits(state, "zh-CN", [{ op: "split", id: "v", right: "b", at: 2 }]);
    const next = cut();
    expect(cut()).toEqual(next);
    expect(next.lines[0].binding?.["zh-CN"]).toMatchObject({ id: next.originals![1].id });
    expect(state.script.video).toHaveLength(1);
    expect(state.script.originals).toHaveLength(1);
  });
  it("replays a multi-language duplication with stable IDs and localized caption bindings", () => {
    const state = fixture();
    const copy = () => applyEdits(state, "zh-CN", [{ op: "duplicate", at: 6, mode: "insert", prefix: "repeat",
      items: [{ kind: "video", id: "v" }, { kind: "caption", id: "a" }] }]);
    const result = copy();
    expect(copy()).toEqual(result);
    expect(result.video!.map(c => c.id)).toEqual(["v", "repeat-1"]);
    expect(result.originals![1]).toMatchObject({ id: "repeat-2", videoId: "repeat-1", start: 6 });
    expect(result.lines[1].binding?.["zh-CN"]).toMatchObject({ kind: "original", id: "repeat-2" });
    expect(result.lines[1].binding?.["en-US"]).toMatchObject({ kind: "free", start: 6 });
    expect(result.lines[1].text).toEqual(state.script.lines[0].text);
    expect(state.script.lines).toHaveLength(1);
  });
  it("keeps independent cut edits on the requested language and rejects ID collisions", () => {
    const state = fixture();
    const local = { ...state.script.video![0], id: "local" };
    state.script.languageCuts = { "en-US": { video: [local] } };
    const next = applyEdits(state, "en-US", [
      { op: "split", id: "local", at: 2, right: "other" },
      { op: "duplicate", at: 5, mode: "insert", prefix: "again", items: [{ kind: "video", id: "other" }] },
    ]);
    expect(next.video).toEqual(state.script.video);
    expect(next.languageCuts?.["en-US"].video?.map(c => c.id)).toEqual(["local", "other", "again-1"]);
    expect(state.script.languageCuts["en-US"].video).toHaveLength(1);
    expect(() => applyEdits({ ...state, script: next }, "en-US", [
      { op: "duplicate", at: 9, mode: "overwrite", prefix: "again", items: [{ kind: "video", id: "other" }] },
    ])).toThrow(/already exists/);
  });
  it("merges translations without disturbing other fields, rejects unsafe patches and leaves failed batches untouched", () => {
    const state = fixture();
    const update = { op: "update", collection: "lines", id: "a", value: { text: { "zh-CN": "您好" } } } as const;
    const result = applyEdits(state, "zh-CN", [update]);
    expect(result.lines[0].text).toEqual({ "zh-CN": "您好", "en-US": "Hi" });
    expect(() => applyEdits(state, "zh-CN", [update, { op: "configure", value: { trackLocks: {} } }])).toThrow();
    expect(() => applyEdits(state, "zh-CN", [{ ...update, value: { constructor: {} } }])).toThrow();
    expect(state.script.lines[0].text["zh-CN"]).toBe("你好");
  });
  it("round-trips paged text and describes the actual script schema", () => {
    const value = ["🌕".repeat(501), "line two"];
    let text = "";
    let offset: number | null = 0;
    while (offset !== null) {
      const page = paginate(value, offset, 513);
      text += page.fragment;
      offset = page.next ?? null;
    }
    expect(JSON.parse(text)).toEqual(value);
    expect(JSON.stringify(contract("lines"))).toContain("removedCaption");
    expect(JSON.stringify(contract("mix"))).toContain("sidechain");
  });
});
