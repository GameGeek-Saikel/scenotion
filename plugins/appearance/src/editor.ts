import { options } from "preact";
import type { StyleProfile } from "../../../src/plugins/manifest";
import type { Context, Contributions } from "../../../src/plugins/sdk";
import css from "./appearance.css?inline";

import { fontKey, fontOptions, motionKey } from "./appearanceSettings";
import { AppearanceSample } from "./AppearanceSample";

export default function activate(ctx: Context) {
  ctx.style(css);
  const root = document.documentElement;
  const profile: StyleProfile = {};
  const vars = new Set<string>();
  function variable(name: string, value: string) {
    const key = "--plugin-" + name;
    vars.add(key);
    root.style.setProperty(key, value);
  }
  // Replace only Lucide path data. A style pack cannot inject SVG markup.
  const previous = options.vnode;
  const icons: typeof options.vnode = vnode => {
    previous?.(vnode);
    if (!profile.icons || typeof vnode.type !== "function") return;
    const props = vnode.props as { icon?: { name: string; node: unknown[] } };
    const icon = props?.icon;
    if (icon && Array.isArray(icon.node) && Object.hasOwn(profile.icons, icon.name))
      props.icon = { ...icon, node: [["path", { d: profile.icons[icon.name] }]] };
  };
  options.vnode = icons;
  const fields = ["density", "cards", "controls", "inspectorSide"] as const;
  ctx.onDispose(() => {
    if (options.vnode === icons) options.vnode = previous;
    for (const field of fields) delete root.dataset[field];
    for (const key of vars) root.style.removeProperty(key);
    delete root.dataset.appearance;
  });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const syncMotion = () => {
    root.dataset.appearance = localStorage.getItem(motionKey) === "off" || reduced.matches ? "static" : "motion";
  };
  syncMotion();
  reduced.addEventListener("change", syncMotion);
  ctx.onDispose(() => reduced.removeEventListener("change", syncMotion));
  const themeKey = "scenotion.theme";
  const api: Contributions["appearance"] = {
    sample: AppearanceSample,
    layout: { materials: 23, inspector: 25, timeline: 42 },
    profile,
    configure(style) {
      const icons = { ...profile.icons, ...style.icons };
      const colors = { ...profile.colors, ...style.colors };
      Object.assign(profile, style, { icons, colors });
      for (const field of fields) if (style[field]) root.dataset[field] = style[field];
      for (const key of ["materials", "fxLibrary", "inspector", "timeline"] as const)
        if (style[key] !== undefined) api.layout[key] = style[key];
      for (const [key, value] of Object.entries(style.colors ?? {})) variable(key, value);
      for (const key of ["radius", "controlRadius", "fontSize", "iconSize"] as const)
        if (style[key] !== undefined) variable(key, style[key] + "px");
      if (style.font) api.setFont(style.font);
      if (style.accent) api.setAccent(style.accent);
    },
    preferences: [
      { key: themeKey, label: "lib_appearance", initial: "dark", options: [
        { value: "dark", label: "lib_dark" }, { value: "light", label: "lib_light" },
      ] },
      { key: fontKey, label: "pluginFont", initial: "", options: fontOptions.map(value => ({
        value, label: value || "pluginDefault",
      })) },
      ...([
        ["density", "compact", "comfortable"],
        ["cards", "raised", "flat"],
        ["inspectorSide", "right", "left"],
        ["controls", "start", "end"],
        ["keys", "resolve", "classic"],
        ["maximize", "doubleClick", "disabled"],
      ] as const).map(([name, initial, second]) => ({
        key: "scenotion.style." + name, label: "style_" + name, initial,
        options: [initial, second].map(value => ({ value, label: "style_" + value })),
      })),
      { key: motionKey, label: "pluginMotion", initial: "on", options: [] },
    ],
    theme: localStorage.getItem(themeKey) === "light" ? "light" : "dark",
    toggleTheme() {
      api.theme = api.theme === "light" ? "dark" : "light";
      localStorage.setItem(themeKey, api.theme);
      return api.theme;
    },
    setAccent(color) { variable("accent", color); },
    setFont(family) { variable("font", family); },
    animate(element, frames, duration = 150) {
      if (root.dataset.appearance === "motion") return element.animate(frames, { duration, easing: "cubic-bezier(.2,.8,.2,1)" });
    },
  };
  for (const field of api.preferences) {
    if (!field.key.startsWith("scenotion.style.")) continue;
    const value = localStorage.getItem(field.key);
    api.configure!({ [field.key.slice("scenotion.style.".length)]:
      field.options.some(o => o.value === value) ? value : field.initial });
  }
  const font = localStorage.getItem(fontKey);
  if (font && fontOptions.includes(font)) api.setFont(font);
  ctx.provide("appearance", api);
  return api;
}
