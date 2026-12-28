import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  builtins, defaultSelection, ids, pluginApi, pluginSignature, requiredForExport, resolvePlugins, togglePlugins,
  type Catalog, type Plugin,
} from "../src/plugins/catalog";
import { channel } from "../src/narration/mixer";
import type { NarrationScript } from "../src/narration/model";
import { protectContributions, pluginStatus } from "../server/pluginPolicy";
import { preparePackage } from "../server/pluginPackage";

const plugin = (id: string, patch?: Partial<Plugin>): Plugin => ({
  id, name: id, api: "^1", version: "1.0.0", category: "Test", group: "Local", ...patch,
});
describe("plugin planner", () => {
  it("keeps the stable plugin API independent of the application release channel", () => {
    expect(pluginApi).toBe("1.0.0");
    expect(builtins.every(p => p.api === "^" + pluginApi && p.version === pluginApi)).toBe(true);
    const compatible = plugin("test.compatible", { api: "^1.0.0" });
    expect(resolvePlugins([compatible], { [compatible.id]: true }).active).toContain(compatible);
    const newer = plugin("test.newer", { api: "^1.3.0" });
    expect(resolvePlugins([newer], { [newer.id]: true }).errors[newer.id]).toContain(newer.api);
  });

  it("ships sixteen defaults and resolves required providers before their consumers", () => {
    const plan = resolvePlugins([...builtins].reverse(), defaultSelection);
    expect(plan.active).toHaveLength(16);
    const order = plan.active.map(p => p.id);
    expect(order.indexOf(ids.effects)).toBeLessThan(order.indexOf(ids.ai));
    expect(order.indexOf(ids.three)).toBeLessThan(order.indexOf(ids.math));
    expect(order.indexOf(ids.math)).toBeLessThan(order.indexOf(ids.ai));
    expect(order.indexOf(ids.videoTracks)).toBeLessThan(order.indexOf(ids.ai));
    expect(order.indexOf(ids.cover)).toBeLessThan(order.indexOf(ids.ai));
    for (const id of [ids.ui, ids.video]) expect(order.indexOf(id)).toBeGreaterThan(order.indexOf(ids.cliff));
    const disabled = togglePlugins(builtins, defaultSelection, [ids.cliff], false);
    expect(disabled).toMatchObject({ [ids.cliff]: false, [ids.ui]: false, [ids.video]: false });
    expect(togglePlugins(builtins, disabled, [ids.ui], true))
      .toMatchObject({ [ids.ui]: true, [ids.cliff]: true, [ids.video]: false });
  });
  it("reports unavailable optional dependencies without enabling them", () => {
    const a = plugin("test.a", { optional: { "test.b": "^2" } });
    const plan = resolvePlugins([a], { [a.id]: true });
    expect(plan.active).toEqual([a]);
    expect(plan.warnings[a.id]).toContain("test.b");
  });
  it("activates compatible optional services first unless a mandatory edge takes priority", () => {
    const a = plugin("test.a", { optional: { "test.b": "^1" } });
    const b = plugin("test.b");
    const selected = { [a.id]: true, [b.id]: true };
    expect(resolvePlugins([a, b], selected).active).toEqual([b, a]);
    b.requires = { [a.id]: "^1" };
    const plan = resolvePlugins([a, b], selected);
    expect(plan.active).toEqual([a, b]);
    expect(plan.warnings[a.id]).toContain("test.b");
  });
  it("only requires plugins that affect the requested outputs", () => {
    const missing = [ids.video, ids.audio, ids.code];
    const options = { audio: false, video: true, language: "zh-CN" };
    expect(requiredForExport(missing, "zh-CN", options)).toEqual([ids.code]);
    expect(requiredForExport(missing, "zh-CN", { ...options, video: false })).toEqual([]);
    expect(requiredForExport(missing, "zh-CN", { ...options, video: false, audio: true, language: "*" }))
      .toEqual([ids.video, ids.audio]);
  });
  it("blocks incompatible hosts, version mismatches, conflicts, cycles and their dependents", () => {
    const plugins = [
      plugin("test.a", { requires: { "test.b": "*" } }),
      plugin("test.b", { requires: { "test.a": "^1" } }),
      plugin("test.c", { requires: { "test.d": "~2" } }),
      plugin("test.d"), plugin("test.e", { conflicts: ["test.f"] }), plugin("test.f"),
      plugin("test.g", { api: "^2" }), plugin("test.h", { requires: { "test.g": "*" } }),
    ];
    const plan = resolvePlugins(plugins, Object.fromEntries(plugins.map(p => [p.id, true])));
    expect(plan.active.map(p => p.id)).toEqual(["test.d"]);
    expect(plan.errors["test.a"]).toContain("循环");
    expect(plan.errors["test.c"]).toContain("~2");
    expect(plan.errors["test.f"]).toContain("test.e");
    expect(plan.errors["test.g"]).toContain("API");
  });
  it("binds resource packages to the selected provider and checks code clips", () => {
    const theme = plugin("test.theme", { provides: ["appearance"] });
    const accent = plugin("test.accent", { resources: { appearance: { accent: "#0099ff" } } });
    const plugins = [accent, ...builtins, theme];
    const selection = togglePlugins(plugins, { [theme.id]: true }, [accent.id], true);
    const plan = resolvePlugins(plugins, selection);
    expect(plan.active.map(p => p.id)).toEqual([theme.id, accent.id]);
    expect(togglePlugins(plugins, selection, [theme.id], false)[accent.id]).toBe(false);
    expect(pluginStatus(plan, {
      project: "test", version: 1, lines: [],
      video: [{ id: "intro", source: "CodeWorkflow", in: 0, out: 1, speed: 1 }],
    }).missing).toContain(ids.code);
  });
  it("checks capability conflicts and accepts replacements, including custom motion ownership", () => {
    const extra = plugin("test.extra", { provides: ["audio", "video"], motions: ["test.extra/Demo", "CodeWorkflow"] });
    const plugins = [...builtins, extra];
    const conflict = resolvePlugins(plugins, { ...defaultSelection, [extra.id]: true });
    for (const id of [ids.audio, ids.video, ids.code, extra.id]) expect(conflict.errors[id]).toContain("冲突");
    const plan = resolvePlugins(plugins, { [extra.id]: true });
    const script: NarrationScript = {
      project: "test", version: 1, lines: [], master: channel(),
      video: [{ id: "first", source: "test.extra/Demo", in: 0, out: 1, speed: 1 }],
    };
    expect(pluginStatus(plan, script).missing).toEqual([]);
    const without = resolvePlugins(builtins, defaultSelection);
    const status = pluginStatus(without, script);
    expect(status.missing).toEqual([extra.id]);
    expect(requiredForExport(status.missing, "zh-CN", {
      language: "zh-CN", audio: true, video: false,
    }, status.motionPlugins)).toEqual([]);
    expect(() => protectContributions(without, script, { ...script, video: [] })).toThrow(extra.id);
    expect(() => protectContributions(plan, script, { ...script, video: [] })).not.toThrow();
  });
  it("keeps basic timeline edits while protecting disabled plugin data", () => {
    const before: NarrationScript = {
      version: 1, project: "test", lines: [{ id: "one", scene: "x", start: 0, end: 1, text: { "en-US": "Title" } }],
      video: [{ id: "intro", source: "CodeWorkflow", in: 0, out: 1, speed: 1 }], master: channel(),
    };
    const status = pluginStatus(resolvePlugins(builtins, {}), before);
    expect(status.missing.sort()).toEqual([ids.audio, ids.code, ids.video].sort());
    expect(() => protectContributions(resolvePlugins(builtins, {}), before, { ...before, markers: [0.2] })).not.toThrow();
    for (const patch of [{ lines: [] }, { video: [] }, { master: undefined }])
      expect(() => protectContributions(resolvePlugins(builtins, {}), before, { ...before, ...patch })).toThrow(/scenotion/);
  });
});

describe("local plugins", () => {
  let root: string;
  let host: typeof import("../server/plugins");
  const manifest = plugin("local.review", { entries: { editor: "main.ts", server: "check.js" } });
  const files = [
    { name: "plugin.json", text: JSON.stringify(manifest) },
    { name: "main.ts", text: "import { label } from './label'; export default (c: any) => c.command(label, () => {});" },
    { name: "label.ts", text: "export const label: string = 'Review';" },
    { name: "check.js", text: "export default job => { if (job.project !== 'test') throw Error('Wrong project'); }" },
  ];
  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "scenotion-plugin-"));
    vi.stubEnv("SCENOTION_DATA_DIR", root);
    host = await import("../server/plugins");
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });
  it("rejects traversal, duplicate paths, builtin IDs and undeclared imports", async () => {
    for (const file of [
      { name: "../test", text: "" }, { name: "MAIN.ts", text: "" },
      { name: "c:\\test", text: "" },
    ]) await expect(preparePackage({ files: [...files, file] })).rejects.toThrow();
    for (const patch of [{ id: ids.audio }, { api: "invalid!" }, { entries: { render: "missing.ts" } }])
      await expect(preparePackage({ files: [{ ...files[0], text: JSON.stringify({ ...manifest, ...patch }) },
        ...files.slice(1)] })).rejects.toThrow();
    await expect(preparePackage({ files: [files[0], { ...files[1], text: "import 'node:fs'" }, ...files.slice(2)] }))
      .rejects.toThrow();
    await expect(preparePackage({ zip: "not-a-zip" })).rejects.toThrow();
  });
  it("rejects incomplete providers and unowned motion names", async () => {
    for (const patch of [
      { provides: ["audio"] }, { provides: ["video"] }, { entries: { worklet: "main.ts" } },
      { entries: { render: "main.ts" }, motions: ["Footage"] },
      { entries: { render: "main.ts" }, motions: ["other.package/Demo"] },
    ]) {
      await expect(preparePackage({ files: [{ ...files[0], text: JSON.stringify({ ...manifest, ...patch }) },
        ...files.slice(1)] })).rejects.toThrow();
    }
  });
  it("validates settings, package image paths and preview protocols", async () => {
    const pack = (patch: object) => preparePackage({ files: [
      { name: "plugin.json", text: JSON.stringify({ ...manifest, ...patch }) }, ...files.slice(1),
    ] });
    for (const previews of [["nonexistent.png"], ["../image.jpg"], ["http://example.org/image.png"], ["javascript:alert(1)"]])
      await expect(pack({ previews })).rejects.toThrow();
    for (const icon of ["missing.png", "../logo.webp", "https://example.org/logo.png", "plugin.json"])
      await expect(pack({ icon })).rejects.toThrow();
    for (const option of [
      { type: "select", default: "missing", options: ["one"] },
      { type: "number", default: 15, max: 10 },
      { type: "boolean", default: 1 },
    ]) await expect(pack({ settings: { option: { label: "Option", ...option } } })).rejects.toThrow();
    const previews = ["https://example.org/image.webp"];
    expect((await pack({ previews })).manifest.previews).toEqual(previews);
    const appearance = { fxLibrary: 57, timeline: 36 };
    expect((await pack({ resources: { appearance } })).manifest.resources?.appearance).toEqual(appearance);
    await expect(pack({ resources: { appearance: { fxLibrary: 75 } } })).rejects.toThrow();
  });
  it("applies overrides per field, validates writes and shares settings with export checks", async () => {
    const { changePlugins, pluginCatalog, planFor, runServerPlugins } = host;
    const id = "example.configurable";
    const settings = {
      amount: { label: "Amount", type: "number", default: 1, min: 0, max: 5 },
      mode: { label: "Mode", type: "select", default: "a", options: ["a", "b"] },
      visible: { label: "Visible", type: "boolean", default: true },
      note: { label: "Note", type: "string", default: "" },
    };
    const upload = { files: [
      { name: "plugin.json", text: JSON.stringify({ ...manifest, id, settings, entries: { server: "check.js" } }) },
      { name: "check.js", text: `export default ({settings}) => {
        if (settings.amount !== 0 || settings.visible || settings.mode !== "b") throw Error("Wrong settings");
      }` },
    ] };
    const { digest } = await changePlugins({ action: "inspect", upload }) as { digest: string };
    await changePlugins({ action: "install", digest, upload, trust: true, revision: (await pluginCatalog()).revision });
    const save = async (values: object, project?: string) => changePlugins({
      action: "save", scope: project ? "project" : "global", profiles: [], selection: project ? {} : { [id]: true },
      revision: (await pluginCatalog(project)).revision, settings: { [id]: values },
    }, project) as Promise<Catalog>;
    const global = await save({ amount: 4, mode: "b" });
    const local = await save({ amount: 0, visible: false }, "settings-test");
    expect(pluginSignature(planFor(global))).not.toBe(pluginSignature(planFor(local)));
    await runServerPlugins(planFor(local).active, "settings-test", "revision", ["zh-CN"]);
    for (const invalid of [{ amount: 6 }, { visible: "true" }, { mode: "c" }, { unknown: true }])
      await expect(save(invalid, "settings-test")).rejects.toThrow(/Invalid setting/);
    expect(pluginSignature(planFor(await save({}, "settings-test")))).toBe(pluginSignature(planFor(global)));
    await changePlugins({ action: "uninstall", id, revision: (await pluginCatalog()).revision });
  });
  it("uses a trusted local mix factory in an isolated worker with per-channel state", async () => {
    const { changePlugins, pluginCatalog, clientModule } = host;
    const { openMixer } = await import("../server/mixProvider");
    const local = plugin("local.effects", { provides: ["audio"],
      entries: { editor: "main.ts", mix: "mix.ts", worklet: "processor.ts" } });
    const upload = { files: [
      { name: "plugin.json", text: JSON.stringify(local) },
      { name: "main.ts", text: "export default () => {}" },
      { name: "processor.ts", text: "registerProcessor('test', class extends AudioWorkletProcessor {});" },
      { name: "mix.ts", text: `export default (rate, channel, target) => {
        let calls = 0;
        return { process(left, right, frames) {
          calls++;
          for (let i = 0; i < frames; i++) left[i] *= calls;
          if (right) right[0] = target;
        }};
      };` },
    ] };
    const { digest } = await changePlugins({ action: "inspect", upload }) as { digest: string };
    await changePlugins({ action: "install", upload, digest, trust: true, revision: (await pluginCatalog()).revision });
    await expect(clientModule(undefined, digest, "worklet")).rejects.toThrow("inactive");
    const project = "audio";
    const catalog = await changePlugins({ action: "save", scope: "project",
      selection: { [ids.audio]: false, [local.id]: true }, profiles: [],
      revision: (await pluginCatalog(project)).revision }, project) as Catalog;
    expect(await clientModule(project, digest, "worklet")).toContain("registerProcessor");
    await expect(clientModule(project, digest, "mix")).rejects.toThrow();
    const mixer = await openMixer(catalog.plugins.find(p => p.id === local.id)!);
    try {
      const a = mixer.create(48000, channel(), -14);
      const b = mixer.create(48000, channel(), -16);
      const left = Float32Array.of(1, 5), right = Float32Array.of(2, 7);
      await a.process(left, right, 1);
      await a.process(left, right, 1);
      expect([...left, ...right]).toEqual([2, 5, -14, 7]);
      await b.process(left, right, 1);
      expect([...left, ...right]).toEqual([2, 5, -16, 7]);
    } finally {
      await mixer.close();
    }
  });
  it("ties authorization to compiled contents, isolates scopes and rejects stale revisions", async () => {
    const { changePlugins, pluginCatalog, clientModule, planFor, runServerPlugins } = host;
    const global = await pluginCatalog();
    const { digest } = await changePlugins({ action: "inspect", upload: { files } }) as { digest: string };
    const install = { action: "install", upload: { files }, digest, trust: true, revision: global.revision };
    await expect(changePlugins({ ...install, trust: false })).rejects.toThrow(/authorize/);
    await expect(changePlugins({ ...install, upload: { files: [...files.slice(0,3),
      { ...files[3], text: "export default () => 1;" }] } })).rejects.toThrow(/authorize/);
    await changePlugins(install);
    await expect(changePlugins(install)).rejects.toThrow(/已更改/);
    await expect(clientModule(undefined, digest, "editor")).rejects.toThrow(/inactive/);
    vi.resetModules();
    const fresh = await import("../server/plugins");
    const reads = vi.spyOn(fs, "readFile");
    try {
      expect((await fresh.pluginCatalog()).plugins.some(p => p.id === manifest.id)).toBe(true);
      await expect(fresh.clientModule(undefined, digest, "editor")).rejects.toThrow(/inactive/);
      expect(reads.mock.calls.some(([file]) => String(file).endsWith(digest + ".json"))).toBe(false);
    } finally {
      reads.mockRestore();
    }
    const previous = await pluginCatalog("test");
    const active = await changePlugins({ action: "save", scope: "project", selection: { [manifest.id]: true },
      profiles: [], revision: previous.revision }, "test") as Catalog;
    expect(await clientModule("test", digest, "editor")).toContain("Review");
    await expect(clientModule("test", digest, "server")).rejects.toThrow();
    expect((await pluginCatalog()).global[manifest.id]).toBe(false);
    const plan = planFor(active);
    await runServerPlugins(plan.active, "test", "revision", ["en-US"]);
    await expect(runServerPlugins(plan.active, "wrong", "revision", [])).rejects.toThrow("Wrong project");
    await changePlugins({ action: "uninstall", id: manifest.id, revision: (await pluginCatalog()).revision });
    expect(planFor(await pluginCatalog("test")).errors[manifest.id]).toBeDefined();
  });
});
