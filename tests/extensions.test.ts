import { outputColor } from "../server/encoderArgs";
import { afterEach, expect, it, vi } from "vitest";
import { activatePlugin } from "../editor/plugins/activate";
import { createHooks, extensions, runCommand, view } from "../editor/plugins/extensions";
import { runtime, renderExtensions } from "../editor/plugins/state";
import { builtins, ids, resolvePlugins, togglePlugins, type Plugin } from "../src/plugins/catalog";
import { manifestSchema } from "../server/pluginPackage";
import { capacity, PreviewCache } from "../plugins/hardware/src/previewCache";
import { shortcutPattern } from "../src/plugins/extensions";
import { bindings, keyLabel } from "../editor/workspace/keymap";

const plugin: Plugin = { id: "test.view", name: "Test", version: "1.0.0", api: "^1.0.0",
  category: "test", group: "Test", entries: { editor: "plugin.js" },
  replaces: ["workspace"], shortcuts: ["Mod+KeyQ"] };

afterEach(() => {
  extensions.length = 0;
  runtime.project = undefined;
  runtime.services.clear();
  runtime.frames.length = 0;
  runtime.commands.length = 0;
});
it("rejects duplicate claims and marks every member of a cycle", () => {
  const b = { ...plugin, id: "test.second" };
  const selected = { [plugin.id]: true, [b.id]: true };
  for (const other of [b, { ...b, shortcuts: undefined }, { ...b, replaces: undefined }]) {
    const plan = resolvePlugins([plugin, other], selected);
    expect(plan.active).toEqual([]);
    expect(plan.errors[b.id]).toContain("冲突");
  }
  const cyclic = resolvePlugins([{ ...plugin, requires: { [b.id]: "*" } },
    { ...b, replaces: [], shortcuts: [], requires: { [plugin.id]: "*" } }], selected);
  expect(Object.values(cyclic.errors).every(e => e.includes("循环"))).toBe(true);
  const theme: Plugin = { ...b, provides: ["appearance"] };
  const pack: Plugin = { ...plugin, resources: { appearance: { accent: "#ffffff" } } };
  expect(togglePlugins([...builtins, theme, pack], {}, [pack.id, theme.id], true)[ids.appearance]).toBeUndefined();
});
it("validates styles and shortcut syntax before loading code", () => {
  expect(manifestSchema.safeParse(plugin).success).toBe(true);
  for (const patch of [{ shortcuts: ["KeyX", "KeyX"] }, { shortcuts: ["Control+b"] }, { replaces: ["unknown"] },
    { resources: { appearance: { colors: { bg: "url(x)" } } } },
    { resources: { appearance: { icons: { play: "<script>" } } } }])
    expect(manifestSchema.safeParse({ ...plugin, ...patch }).success).toBe(false);
});
it("publishes view replacements and shortcuts together after successful activation", async () => {
  runtime.project = "test";
  const component = () => null;
  await expect(activatePlugin(plugin, false, async () => ctx => {
    ctx.view("workspace", component);
  })).rejects.toThrow("Missing shortcut");
  expect(extensions).toHaveLength(0);
  await activatePlugin(plugin, false, async () => ctx => {
    ctx.view("workspace", component);
    ctx.shortcut("Mod+KeyQ", "Test", () => {});
    ctx.intercept((name, next) => { if (name !== "save") next(); });
  });
  expect(view("workspace", "default")).toMatchObject({ props: { fallback: "default", children: { type: component } } });
  const run = vi.fn();
  runCommand("save", run);
  runCommand("play", run);
  expect(run).toHaveBeenCalledOnce();
  const wrapper = createHooks("test.wrap");
  const wrap = () => null;
  wrapper.views.set("workspace", { component: wrap, replace: false });
  extensions.push(wrapper);
  expect(view("workspace", "default")).toMatchObject({
    props: { children: { type: wrap, props: { children: { props: { children: { type: component } } } } } },
  });
});
it("reserves declared keys only while the replacement is healthy", async () => {
  runtime.project = "test";
  const late = vi.fn();
  await activatePlugin({ ...plugin, shortcuts: ["Mod+KeyB"] }, false, async () => ctx => {
    ctx.view("workspace", () => null);
    ctx.shortcut("Mod+KeyB", "Preview", () => {});
    late.mockImplementation(() => ctx.onInput(() => true));
  });
  expect(late).toThrow("Invalid input handler");
  expect(keyLabel("split")).toBe("Ctrl+\\ / Ctrl+K");
  extensions[0].failed = true;
  expect(keyLabel("split")).toBe("Ctrl+B / Ctrl+\\ / Ctrl+K");
  expect(view("workspace", "original")).toBe("original");
});

it("isolates canvas state and orders render hooks", () => {
  const order: string[] = [];
  const ctx = { save: vi.fn(), resetTransform: vi.fn(), restore: vi.fn() } as unknown as CanvasRenderingContext2D;
  for (const phase of ["afterCaptions", "beforeColor", "afterColor"] as const)
    runtime.frames.push({ id: "test", phase, draw: () => { order.push(phase); } });
  renderExtensions(ctx, 1, "en", "beforeColor");
  renderExtensions(ctx, 1, "en");
  renderExtensions(ctx, 1, "en", "afterCaptions");
  expect(order).toEqual(["beforeColor", "afterColor", "afterCaptions"]);
  expect(ctx.restore).toHaveBeenCalledTimes(3);
});
it("keeps the two shortcut maps unambiguous", () => {
  for (const classic of [true, false]) {
    const keys = Object.values(bindings(classic)).flat();
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter(key => !shortcutPattern.test(key))).toEqual([]);
  }
  expect(bindings(false).split).toContain("Mod+KeyB");
  expect(bindings(false).split).toContain("Mod+Backslash");
  expect(bindings(false).remove).toContain("Backspace");
  expect(bindings(false).ripple).toContain("Shift+Backspace");
  expect(bindings(true).ripple).toContain("Backspace");
  expect(bindings(false).loop).toContain("Mod+Slash");
  expect(bindings(true).blade).toContain("Mod+KeyB");
});
it("bounds pre-rendering and cancels the pending frame on a foreground seek", async () => {
  expect(capacity(64, 1920, 1080)).toBe(8);
  expect(capacity(0, 640, 360)).toBe(0);
  const cache = new PreviewCache();
  expect(cache.available.value).toBe(false);
  const steps: number[] = [];
  cache.offer(async (valid, report) => {
    for (let i = 1; i <= 4 && valid(); i++) {
      steps.push(i);
      report(i / 4);
      await Promise.resolve();
    }
  });
  expect(cache.available.value).toBe(true);
  const task = cache.start();
  expect(cache.available.value).toBe(false);
  expect(cache.progress.value).toBe(25);
  await cache.cancel();
  await task;
  expect(steps).toEqual([1]);
  expect(cache.progress.value).toBeNull();
  expect(cache.available.value).toBe(true);
  cache.offer(undefined);
  expect(cache.available.value).toBe(false);
});

it("skips managed conversion for animated images and disabled color management", () => {
  for (const codec of ["gif", "webp", "mjpeg"] as const)
    expect(outputColor({ codec, managedOutput: { space: "rec2020", range: "sdr" } })).toEqual({ args: [], filter: "" });
  expect(outputColor({ codec: "h264" })).toEqual({ args: [], filter: "" });
});

it.each([
  ["srgb", "bt709", "iec61966-2-1"],
  ["rec709", "bt709", "bt709"],
  ["display-p3", "smpte432", "iec61966-2-1"],
  ["dci-p3", "smpte431", "smpte428"],
  ["adobe-rgb", "unknown", "unknown"],
  ["rec2020", "bt2020", "bt2020-10"],
] as const)("tags managed %s output without converting primaries twice", (space, primaries, curve) => {
  const { args, filter } = outputColor({ codec: "h264", managedOutput: { space, range: "sdr" } });
  expect(args.slice(0, 4)).toEqual(["-color_primaries", primaries, "-color_trc", curve]);
  expect(filter).toContain("out_color_matrix=" + (space === "rec2020" ? "bt2020" : "bt709"));
  expect(filter).toContain("setparams=color_primaries=" + primaries + ":color_trc=" + curve);
  expect(filter).not.toContain("colorspace=");
});
