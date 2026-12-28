import { afterEach, describe, expect, it, vi } from "vitest";
import { activatePlugin } from "../editor/plugins/activate";
import { runtime } from "../editor/plugins/state";
import { builtins, ids, type Plugin } from "../src/plugins/catalog";

const sample: Plugin = {
  id: "test.sample", version: "1.0.0", api: "^1", name: "Sample", group: "test", category: "test",
  entries: { shared: "shared.js", render: "render.js", editor: "editor.js" },
};

afterEach(() => {
  runtime.project = undefined;
  runtime.services.clear();
  runtime.providers = {};
  runtime.motions.clear();
  runtime.frames.length = 0;
  runtime.commands.length = 0;
});

describe("plugin activation", () => {
  it("skips project entries on the home page and editor-only entries in exports", async () => {
    const loaded: string[] = [];
    const load = async (p: Plugin, target: string) => {
      loaded.push(p.id + "/" + target);
      return () => p.id;
    };
    await activatePlugin(sample, false, load);
    expect(loaded).toEqual(["test.sample/shared", "test.sample/editor"]);
    runtime.project = "test";
    loaded.length = 0;
    await activatePlugin(sample, true, load);
    for (const id of [ids.appearance, ids.audio, ids.ui])
      await activatePlugin(builtins.find(p => p.id === id)!, true, load);
    expect(loaded).toEqual(["test.sample/shared", "test.sample/render"]);
  });
  it("publishes nothing from a failed multi-entry plugin and disposes it in reverse order", async () => {
    runtime.project = "test";
    const disposed: string[] = [];
    const name = "test.sample/Sample";
    const load = vi.fn();
    await expect(activatePlugin({ ...sample, motions: [name], provides: ["video"] }, false, async () => ctx => {
      ctx.onDispose(() => disposed.push(ctx.target));
      if (ctx.target === "render") {
        ctx.motion(name, load);
        ctx.onFrame(() => {});
        ctx.provide("video", { languages: () => ["zh-CN"], register() {} });
      }
      if (ctx.target === "editor") {
        ctx.language("fr", "French", {});
        ctx.command("Test", () => {});
        throw Error("Initialization failed");
      }
    })).rejects.toThrow("Initialization failed");
    expect(disposed).toEqual(["editor", "render", "shared"]);
    expect(runtime.providers).toEqual({});
    expect(runtime.services.has(sample.id)).toBe(false);
    expect(runtime.languages.has("fr")).toBe(false);
    expect(runtime.commands).toEqual([]);
    expect(runtime.frames).toEqual([]);
    expect(runtime.motions.size).toBe(0);
    expect(load).not.toHaveBeenCalled();
  });
  it("validates claims from local and bundled entries using the same checks", async () => {
    runtime.project = "test";
    for (const digest of [undefined, "example"]) {
      await expect(activatePlugin({ ...sample, digest }, false, async () => ctx => {
        if (ctx.target === "render") ctx.motion("CodeWorkflow", vi.fn());
      })).rejects.toThrow("Unexpected motion");
      await expect(activatePlugin({ ...sample, digest, provides: ["audio"] }, false, async () => () => {}))
        .rejects.toThrow("Missing provider");
    }
  });
});
