import type { Slot } from "./extensions";
import type { TransitionPreset } from "../narration/transitions";
import { ids, builtins } from "./builtins.generated.ts";
export { ids, builtins };
export const pluginApi = "1.0.0";

export type Setting = { label: string; description?: string; globalOnly?: boolean } & (
  | { type: "boolean"; default: boolean }
  | { type: "number"; default: number; min?: number; max?: number }
  | { type: "string"; default: string }
  | { type: "select"; default: string; options: string[] }
);
export type Settings = Record<string, string | number | boolean>;
export type PluginSettings = Record<string, Settings>;

export function accepts(field: Setting, value: unknown) {
  switch (field.type) {
    case "boolean": return typeof value === "boolean";
    case "string": return typeof value === "string" && value.length <= 1024;
    case "select": return typeof value === "string" && field.options.includes(value);
    case "number": return typeof value === "number" && Number.isFinite(value)
      && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity);
  }
}

// Ignore stale keys and values from older versions without losing stored preferences.
export function settingsFor(plugin: Manifest, global?: PluginSettings, project?: PluginSettings): Settings {
  return Object.fromEntries(Object.entries(plugin.settings ?? {}).map(([key, field]) => {
    let value = field.default;
    for (const layer of field.globalOnly ? [global] : [global, project]) {
      const next = layer?.[plugin.id]?.[key];
      if (next !== undefined && accepts(field, next)) value = next;
    }
    return [key, value];
  }));
}

export type Selection = Record<string, boolean>;
export type Profile = { name: string; plugins: Selection };
export type BrowserEntry = "shared" | "editor" | "render";
export type Entry = BrowserEntry | "server" | "mix" | "worklet";
export type Capability = "appearance" | "audio" | "video" | "color";
export const paletteKeys = ["bg", "panel", "surface", "line", "outline", "hover", "text", "muted", "accent", "primary", "lane", "red", "blue", "green", "gold", "violet"] as const;
export type StyleProfile = {
  accent?: string;
  font?: string;
  materials?: number;
  fxLibrary?: number;
  inspector?: number;
  timeline?: number;
  colors?: Partial<Record<typeof paletteKeys[number], string>>;
  icons?: Record<string, string>;
  radius?: number;
  controlRadius?: number;
  fontSize?: number;
  iconSize?: number;
  density?: "compact" | "comfortable";
  cards?: "flat" | "raised";
  inspectorSide?: "left" | "right";
  controls?: "start" | "end";
  maximize?: "doubleClick" | "disabled";
  keys?: "resolve" | "classic";
};
export type Resources = {
  appearance?: StyleProfile;
  ui?: { locale: string; name: string; messages: Record<string, string> };
  video?: { locale: string; messages: Record<string, string> };
};
export type Manifest = {
  id: string;
  name: string;
  author?: string;
  icon?: string;
  iconLight?: string;
  version: string;
  api: string;
  category: string;
  group: string;
  description?: string;
  details?: string;
  previews?: string[];
  settings?: Record<string, Setting>;
  requires?: Record<string, string>;
  optional?: Record<string, string>;
  conflicts?: string[];
  entries?: Partial<Record<Entry, string>>;
  provides?: Capability[];
  replaces?: Slot[];
  shortcuts?: string[];
  motions?: string[];
  transitions?: TransitionPreset[];
  resources?: Resources;
};
export type Plugin = Manifest & { digest?: string; problem?: string; values?: Settings };
export type Catalog = {
  plugins: Plugin[];
  global: Selection;
  project?: Selection;
  globalSettings?: PluginSettings;
  projectSettings?: PluginSettings;
  profiles: Profile[];
  revision: string;
};

export const codeMotions = builtins.find(p => p.id === ids.code)!.motions!;
export const defaultSelection: Selection = Object.fromEntries(builtins.map(p => [p.id, true]));
const owners = new Map(builtins.flatMap(p => (p.motions ?? []).map(name => [name, p.id] as const)));
export const bundledMotions = [...owners.keys()];
// Local motion names include the package ID, so missing owners survive an uninstall.
export function motionOwner(name: string) {
  return owners.get(name) ?? /^([a-z][a-z0-9.-]*\.[a-z][a-z0-9-]*)\//.exec(name)?.[1];
}
export function provider(plan: { active: readonly Plugin[] }, kind: Capability) {
  return plan.active.find(p => p.provides?.includes(kind));
}

export function dependencies(p: Manifest, selected: Plugin[] = []) {
  const owner = (kind: Capability, fallback: string) => selected.find(item => item.provides?.includes(kind))?.id ?? fallback;
  return {
    ...p.transitions?.length && p.id !== ids.effects && { [ids.effects]: "^1.0.0" },
    ...p.resources?.appearance && { [owner("appearance", ids.appearance)]: "*" },
    ...p.resources?.ui && { [ids.ui]: "^1" },
    ...p.resources?.video && { [owner("video", ids.video)]: "*" },
    ...p.requires,
  };
}

/** Allow exports that use only available tracks and the project's original language. */
export function requiredForExport(missing: string[], source: string, output?: {
  video: boolean; audio: boolean; language: string; individual?: boolean;
}, motionPlugins: string[] = [],
  transitionPlugins: { id: string; kind: "audio" | "video"; language: string }[] = []) {
  if (!output) return missing;
  return missing.filter(id => {
    const effects = transitionPlugins.filter(p => p.id === id);
    if (effects.length) return (motionPlugins.includes(id) && output.video) ||
      (!output.individual && effects.some(p =>
        output[p.kind] && (output.language === "*" || output.language === p.language)));
    if (id === ids.color || id === ids.videoTracks || id === ids.code || motionPlugins.includes(id)) return output.video;
    if (id === ids.audio) return output.audio;
    if (id === ids.video) return output.language !== source;
    return true;
  });
}
