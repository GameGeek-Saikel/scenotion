/// <reference types="vite/client" />
import { h } from "preact";
import { ValueDispatcher, type FullSceneDescription } from "@motion-canvas/core";
import * as hooks from "preact/hooks";
import { satisfies } from "semver";
import { dependencies, ids, pluginApi, pluginSignature, resolvePlugins, type BrowserEntry, type Catalog, type Plugin } from "../../src/plugins/catalog";
import type { Activate, Context, Contributions, SceneLoader, TransitionRenderer } from "../../src/plugins/sdk";
import { setSceneMessages } from "../../src/i18n/catalog";
import { slots } from "../../src/plugins/extensions";
import { createHooks, editorHost, extensions, installInput } from "./extensions";
import { enabled, runtime } from "./state";

export const endpoint = "/__scenotion/narration/plugins";
const disposers: (() => void)[] = [];
const bundled = import.meta.glob<{ default: Activate }>("../../plugins/*/src/{editor,render,shared}.{ts,tsx}");
const worklets = import.meta.glob<string>("../../plugins/*/src/worklet.ts", {
  query: "?worker&url", import: "default",
});

function validProvider(kind: keyof Contributions, value: Contributions[keyof Contributions]) {
  const methods = {
    audio: ["install", "stripNode", "inspector"],
    appearance: ["setAccent", "setFont", "animate", "toggleTheme"],
    video: ["languages", "register"],
    color: ["apply"],
  };
  if (!value || !methods[kind].every(name => typeof Reflect.get(value, name) === "function")) return false;
  if (kind === "appearance") {
    const { layout, preferences, theme } = value as Contributions["appearance"];
    return layout && [layout.materials, layout.inspector, layout.timeline].every(Number.isFinite)
      && (layout.fxLibrary === undefined || Number.isFinite(layout.fxLibrary))
      && typeof theme === "string" && Array.isArray(preferences)
      && preferences.every(field => typeof field.key === "string" && Array.isArray(field.options));
  }
  return true;
}

function moduleURL(p: Plugin, target: BrowserEntry | "worklet") {
  const params = new URLSearchParams({ target, digest: p.digest! });
  if (runtime.project) params.set("project", runtime.project);
  return endpoint + "/module?" + params;
}

async function load(p: Plugin, target: BrowserEntry): Promise<Activate> {
  const mod = p.digest
    ? await import(/* @vite-ignore */ moduleURL(p, target))
    : await bundled["../../plugins/" + p.id.slice(10) + "/" + p.entries![target]]();
  return mod.default;
}

function dispose(list: (() => void)[]) {
  for (const cleanup of list.splice(0).reverse()) {
    try { cleanup(); } catch (e) { console.warn(e); }
  }
}

// Don't publish contributions from a partially initialized plugin.
export async function activatePlugin(p: Plugin, exporting: boolean, loader = load) {
  const cleanup: (() => void)[] = [];
  const pending = createHooks(p.id);
  const commands: typeof runtime.commands = [];
  const frames: typeof runtime.frames = [];
  const providers: Partial<Contributions> = {};
  const motions = new Map<string, SceneLoader>();
  const transitions = new Map<string, TransitionRenderer>();
  const translations = new Map<string, { name: string; messages: Record<string, string> }>();
  const scenes = new Map<string, Record<string, string>>();
  let committed = false;
  let failed = false;
  const has = (id: string) => {
    if (!enabled(id)) return false;
    const range = p.optional?.[id];
    return !range || satisfies(runtime.catalog!.plugins.find(item => item.id === id)!.version, range);
  };
  const language: Context["language"] = (locale, name, messages) => {
    if (locale === "zh-CN") throw Error("Reserved recovery language");
    translations.set(locale, { name, messages });
  };
  const manifest = structuredClone(p);
  let service: unknown;
  try {
    for (const target of ["shared", "render", "editor"] as const) {
      if (!p.entries?.[target] || (target === "editor" && exporting) || (target === "render" && !runtime.project)) continue;
      const ctx: Context = {
        id: p.id, api: pluginApi, project: runtime.project, manifest, target, exporting, h, hooks,
        settings: Object.freeze({ ...p.values }),
        async audioHost() {
          if (!committed || !runtime.project || target !== "editor" || !providers.audio)
            throw Error("Audio host is available to the active mixer in a project");
          return (await import("../../plugins/mixer/src/audioHost")).host;
        },
        workletURL: target !== "editor" || !p.entries.worklet ? undefined :
          p.digest ? moduleURL(p, "worklet") : await worklets["../../plugins/" + p.id.slice(10) + "/" + p.entries.worklet](),
        has, service: <T>(id: string) => has(id) ? runtime.services.get(id) as T : undefined,
        provide(kind, value) {
          if (target !== (kind === "video" || kind === "color" ? "render" : "editor") ||
              !p.provides?.includes(kind) || providers[kind] || runtime.providers[kind])
            throw Error("Unexpected provider · " + kind);
          if (!validProvider(kind, value)) throw Error("Invalid provider · " + kind);
          providers[kind] = value;
        },
        language(locale, name, messages) {
          if (target !== "editor") throw Error("Use the editor entry for languages");
          language(locale, name, messages);
        },
        transition(id, render) {
          if (committed || failed || target !== "render" || typeof render !== "function" ||
              !p.transitions?.some(t => t.id === id && t.kind === "video") ||
              transitions.has(id) || runtime.transitions.has(id)) throw Error("Unexpected transition · " + id);
          transitions.set(id, render);
        },
        motion(name, fn) {
          if (target !== "render" || !p.motions?.includes(name) || motions.has(name) || runtime.motions.has(name))
            throw Error("Unexpected motion · " + name);
          if (typeof fn !== "function") throw Error("Invalid motion loader");
          motions.set(name, async () => {
            const scene = await fn();
            if (!scene?.klass || !scene.meta) throw Error("Invalid scene · " + name);
            // Local modules can return makeScene2D directly, without a Vite ?scene transform.
            const description = scene as FullSceneDescription;
            return { ...description, name, onReplaced: description.onReplaced ?? new ValueDispatcher(description) };
          });
        },
        style(css) {
          if (failed || target !== "editor") throw Error("Use the editor entry for styles");
          const node = document.createElement("style");
          node.dataset.plugin = p.id;
          node.textContent = css;
          document.head.append(node);
          ctx.onDispose(() => node.remove());
        },
        async motionCanvas() {
          const [core, two] = await Promise.all([import("@motion-canvas/core"), import("@motion-canvas/2d")]);
          return { core, two };
        },
        sceneMessages(locale, messages) {
          if (target !== "render") throw Error("Use the render entry for scene messages");
          if (committed) setSceneMessages(locale, messages);
          else scenes.set(locale, { ...scenes.get(locale), ...messages });
        },
        command(title, run) {
          if (target !== "editor") throw Error("Use the editor entry for commands");
          commands.push({ id: p.id, title, run });
        },
        editorPage(id, title, component, icon = "layout", options = {}) {
          const { position = "afterVideo", tools, panels } = typeof options === "string"
            ? { position: options } : options;
          if (committed || failed || target !== "editor" || typeof id !== "string" ||
              !/^[a-zA-Z0-9_-]+$/.test(id) || pending.pages.has(id) ||
              typeof title !== "string" || !title.trim() || !["file", "image", "video", "layout", "palette"].includes(icon) ||
              !["beforeVideo", "afterVideo"].includes(position) || typeof component !== "function" ||
              [tools, panels].some(slot => slot !== undefined && typeof slot !== "function"))
            throw Error("Invalid editor page · " + id);
          pending.pages.set(id, { title: title.trim(), icon, component, position, tools, panels });
        },
        view(slot, component) {
          if (committed || failed || target !== "editor" || !slots.includes(slot) || pending.views.has(slot) || typeof component !== "function")
            throw Error("Invalid view · " + slot);
          pending.views.set(slot, { component, replace: !!p.replaces?.includes(slot) });
        },
        onInput(handler) {
          if (committed || failed || target !== "editor" || typeof handler !== "function") throw Error("Invalid input handler");
          pending.inputs.push(handler);
        },
        intercept(handler) {
          if (committed || failed || target !== "editor" || typeof handler !== "function") throw Error("Invalid command handler");
          pending.commands.push(handler);
        },
        shortcut(key, title, run) {
          if (committed || failed || target !== "editor" || !p.shortcuts?.includes(key) || pending.shortcuts.has(key) || !title || typeof run !== "function")
            throw Error("Unexpected shortcut · " + key);
          pending.shortcuts.set(key, { title, run });
          commands.push({ id: p.id, title, run });
        },
        async editorHost() {
          if (!committed || target !== "editor" || !runtime.project) throw Error("Use a mounted project editor");
          return editorHost();
        },
        onFrame(draw, phase = "afterColor", targetSpace = "overlay") {
          if (target !== "render") throw Error("Use the render entry for frames");
          if (typeof draw !== "function" || !["beforeColor", "afterColor", "afterCaptions"].includes(phase))
            throw Error("Invalid frame handler");
          frames.push({ id: p.id, draw, phase, targetSpace });
        },
        onDispose(fn) {
          if (failed) dispose([fn]);
          else if (committed) disposers.push(fn);
          else cleanup.push(fn);
        },
      };
      const activate = async () => {
        const entry = await loader(p, target);
        if (!failed) return entry(ctx);
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        service = await Promise.race([activate(), new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("Activation timed out")), 10000);
        })]) ?? service;
      } finally {
        clearTimeout(timer);
      }
    }
    for (const kind of p.provides ?? []) {
      if ((kind === "video" || kind === "color" ? !!runtime.project : !exporting) && !providers[kind])
        throw Error("Missing provider · " + kind);
    }
    if (runtime.project) for (const name of p.motions ?? []) {
      if (!motions.has(name)) throw Error("Missing motion · " + name);
    }
    if (runtime.project) for (const preset of p.transitions ?? []) {
      if (preset.kind === "video" && !transitions.has(preset.id)) throw Error("Missing transition · " + preset.id);
    }
    if (!exporting) {
      for (const slot of p.replaces ?? []) {
        if ((runtime.project ? slot !== "home" : slot === "home") && !pending.views.has(slot))
          throw Error("Missing view · " + slot);
      }
      if (runtime.project) for (const key of p.shortcuts ?? []) {
        if (!pending.shortcuts.has(key)) throw Error("Missing shortcut · " + key);
      }
    }
    const { appearance, ui, video } = p.resources ?? {};
    if (!exporting && ui) language(ui.locale, ui.name, ui.messages);
    if (runtime.project && video) runtime.providers.video!.register(video.locale, video.messages);
    if (!exporting && appearance) {
      const api = runtime.providers.appearance!;
      if (api.configure) api.configure(appearance);
      else {
        if (appearance.accent) api.setAccent(appearance.accent);
        if (appearance.font) api.setFont(appearance.font);
        for (const key of ["materials", "fxLibrary", "inspector", "timeline"] as const)
          if (appearance[key] !== undefined) api.layout[key] = appearance[key];
      }
    }
    committed = true;
    for (const [locale, data] of translations) {
      runtime.languages.set(locale, data.name);
      runtime.translations.set(locale, { ...runtime.translations.get(locale), ...data.messages });
    }
    for (const [locale, messages] of scenes) setSceneMessages(locale, messages);
    for (const [name, fn] of motions) runtime.motions.set(name, fn);
    if (runtime.project) for (const preset of p.transitions ?? []) runtime.transitions.set(preset.id, preset);
    for (const [id, render] of transitions) runtime.transitionRenderers.set(id, render);
    Object.assign(runtime.providers, providers);
    if (pending.pages.size || pending.inputs.length || pending.shortcuts.size || pending.views.size || pending.commands.length) {
      extensions.push(pending);
      cleanup.push(() => {
        const index = extensions.indexOf(pending);
        if (index >= 0) extensions.splice(index, 1);
      });
    }
    runtime.commands.push(...commands);
    runtime.frames.push(...frames);
    disposers.push(...cleanup);
    runtime.services.set(p.id, service);
  } catch (e) {
    failed = true;
    dispose(cleanup);
    throw e;
  }
}

export async function activatePlugins(project?: string) {
  const params = new URLSearchParams(location.search);
  const exporting = params.has("exportId") || params.has("cover");
  const safe = !exporting && params.get("safe") === "1";
  runtime.project = project;
  const response = await fetch(endpoint + (project ? "?project=" + encodeURIComponent(project) : ""));
  if (!response.ok) throw Error("插件配置加载失败 · " + (await response.text()).slice(0, 160));
  const catalog: Catalog = runtime.catalog = await response.json();
  const plan = resolvePlugins(catalog.plugins, { ...catalog.global, ...catalog.project });
  runtime.signature = pluginSignature(plan);
  runtime.issues.push(...Object.values(plan.errors));
  for (const p of plan.active) {
    try {
      if (!Object.keys(dependencies(p, plan.active)).every(enabled)) throw Error("依赖未启动");
      if (safe && p.digest) throw Error("安全模式，已跳过本地插件");
      await activatePlugin(p, exporting);
    } catch (e) {
      runtime.issues.push(p.name + " · " + String(e));
    }
  }
  // A trusted extension may contribute translations, but the language switch
  // remains owned by the interface language plugin.
  if (!enabled(ids.ui)) {
    runtime.languages = new Map([["zh-CN", "简体中文"]]);
    runtime.translations.clear();
  }
  if (exporting && runtime.issues.length) throw Error(runtime.issues.join("\n"));
  const stopInput = !exporting && installInput();
  if (stopInput) disposers.push(stopInput);
  window.addEventListener("pagehide", e => { if (!e.persisted) dispose(disposers); });
}
