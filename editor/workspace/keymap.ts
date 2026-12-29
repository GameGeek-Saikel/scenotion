import { timeSign } from "./timeAxis";
import { signal } from "@preact/signals";
import { chord, shortcutPattern } from "../../src/plugins/extensions";
import { extensions } from "../plugins/extensions";
import { runtime } from "../plugins/state";

export function bindings(classic: boolean) {
  const previous = timeSign() < 0 ? "ArrowRight" : "ArrowLeft";
  const next = timeSign() < 0 ? "ArrowLeft" : "ArrowRight";
  return {
    blade: classic ? ["KeyB", "Mod+KeyB"] : ["KeyB"],
    split: classic ? ["Mod+KeyK"] : ["Mod+KeyB", "Mod+Backslash", "Mod+KeyK"],
    curves: ["Shift+KeyK"], trim: ["KeyT"], select: ["KeyA", "Escape"], snap: ["KeyN"],
    remove: classic ? ["Delete"] : ["Delete", "Backspace"],
    ripple: classic ? ["Backspace", "Shift+Delete"] : ["Shift+Backspace", "Shift+Delete"],
    copyClips: ["Mod+KeyC"], cutClips: ["Mod+KeyX"], pasteClips: ["Mod+KeyV"],
    insertClips: ["Mod+Shift+KeyV"], pasteAttributes: ["Alt+KeyV"], pasteTo: [],
    selectAll: ["Mod+KeyA"], deselect: ["Mod+Shift+KeyA"],
    undo: ["Mod+KeyZ"], redo: ["Mod+Shift+KeyZ", "Mod+KeyY"], save: ["Mod+KeyS"],
    marker: [classic ? "Shift+KeyM" : "KeyM"],
    mute: [classic ? "KeyM" : "Mod+Shift+KeyM"],
    editMarker: classic ? [] : ["Shift+KeyM"], addEditMarker: ["Mod+KeyM"], removeMarker: ["Alt+KeyM"],
    previousMarker: ["Shift+ArrowUp"], nextMarker: ["Shift+ArrowDown"],
    loop: classic ? ["KeyL"] : ["Mod+Slash", "Shift+KeyL"],
    reverse: ["KeyJ"], forward: [classic ? "Shift+KeyL" : "KeyL"], stop: ["KeyK"],
    record: ["KeyR"], play: ["Space"], first: ["Home", "Shift+" + previous], last: ["End", "Shift+" + next],
    previous: [previous], next: [next], previousEdit: ["ArrowUp"], nextEdit: ["ArrowDown"],
    markIn: ["KeyI"], markOut: ["KeyO"], markClip: ["KeyX"], markSelection: ["Shift+KeyA"],
    clearIn: ["Alt+KeyI"], clearOut: ["Alt+KeyO"], clearRange: ["Alt+KeyX"],
    gotoIn: ["Shift+KeyI"], gotoOut: ["Shift+KeyO"], gotoTimecode: ["Equal"],
    fitView: ["KeyZ"], actualViewSize: ["Alt+Shift+KeyZ"],
    fitTimeline: ["Shift+KeyZ"], zoomIn: ["Mod+Equal"], zoomOut: ["Mod+Minus"],
  };
}
export const coverKeys = {
  cvTool_move: ["KeyV"], cvTool_pan: ["KeyH"], cvTool_select: ["KeyM"], cvTool_brush: ["KeyB"],
  cvTool_erase: ["KeyE"], cvTool_pick: ["KeyI"], cvTool_mask: [], cvTool_reveal: [],
  cvText: ["KeyT"], cvDuplicate: ["Mod+KeyD"], cvDelete: ["Delete", "Backspace"],
};
export const gradeKeys = {
  cgBypass: ["Shift+KeyD"], cgRename: ["F2"], cgDisable: ["Mod+KeyD"], cgSerial: ["Alt+KeyS"],
  cgBeforeNode: ["Shift+KeyS"], cgRemoveNode: ["Shift+Backspace"],
};
export function defaultBindings(classic: boolean) {
  return { ...bindings(classic), ...coverKeys, ...gradeKeys };
}
export type Action = keyof ReturnType<typeof defaultBindings>;
export type Bindings = Record<Action, string[]>;
export const actionNames = Object.keys(defaultBindings(false)) as Action[];
export const isClassic = () => runtime.providers.appearance?.profile?.keys === "classic";
const storageKey = (classic: boolean) => "scenotion.keys." + (classic ? "classic" : "resolve");

// A tool binding may be reused on another page. Project commands apply on every page.
const project = new Set<Action>(["save", "undo", "redo"]);
const playback = new Set<Action>(["play", "stop", "loop", "reverse", "forward", "mute", "first", "last",
  "next", "previous", "previousEdit", "nextEdit", "fitView", "actualViewSize"]);
type Scope = "video" | "grading" | "cover";
function scopes(id: Action): Scope[] {
  if (project.has(id)) return ["video", "grading", "cover"];
  if (playback.has(id)) return ["video", "grading"];
  if (Object.hasOwn(coverKeys, id)) return ["cover"];
  if (Object.hasOwn(gradeKeys, id)) return ["grading"];
  return ["video"];
}
export function conflictFor(draft: Bindings, action: Action, keys: string[]) {
  const pages = scopes(action);
  return actionNames.find(id => id !== action && draft[id].some(key => keys.includes(key)) &&
    scopes(id).some(page => pages.includes(page)));
}

export function readBindings(classic: boolean, raw: string | null): Bindings {
  const defaults: Bindings = defaultBindings(classic);
  if (!raw) return defaults;
  try {
    const data = JSON.parse(raw);
    const result: Bindings = { ...defaults };

    for (const action of actionNames) {
      const keys = Object.hasOwn(data, action) ? data[action] : defaults[action];
      if (!Array.isArray(keys)) return defaults;
      if (keys.some(key => typeof key !== "string" || !shortcutPattern.test(key)) || new Set(keys).size !== keys.length)
        return defaults;
      result[action] = keys;
    }
    return actionNames.some(id => conflictFor(result, id, result[id])) ? defaults : result;
  } catch {
    return defaults;
  }
}

function index(actions: Bindings) {
  const shortcuts = { video: new Map<string, Action>(), grading: new Map<string, Action>(), cover: new Map<string, Action>() };
  for (const action of actionNames)
    for (const scope of scopes(action))
      for (const key of actions[action]) shortcuts[scope].set(key, action);
  return { actions, shortcuts };
}
function preset(classic: boolean) {
  const saved = typeof window === "undefined" ? null : window.localStorage?.getItem(storageKey(classic));
  return signal(index(readBindings(classic, saved ?? null)));
}
let classic: ReturnType<typeof preset>, resolve: ReturnType<typeof preset>;
// The document direction is set after the editor modules load.
const current = () => isClassic() ? (classic ??= preset(true)) : (resolve ??= preset(false));
export const currentBindings = () => current().value.actions;
export function saveBindings(actions: Bindings) {
  const defaults = defaultBindings(isClassic());
  const changed = actionNames.filter(id => actions[id].join() !== defaults[id].join());
  const key = storageKey(isClassic());
  if (changed.length) localStorage.setItem(key, JSON.stringify(Object.fromEntries(changed.map(id => [id, actions[id]]))));
  else localStorage.removeItem(key);
  current().value = index(actions);
}
export function actionFor(event: KeyboardEvent, scope: Scope = "video") {
  const key = chord(event);
  const result = current().peek().shortcuts[scope].get(key);
  // Never turn a printable key into a command while editing text.
  if (result === "save" && !event.ctrlKey && !event.metaKey &&
    (event.target as Element | null)?.closest?.("input,textarea,select,[contenteditable]")) return;
  return result;
}
export function pluginBinding(key: string) {
  return extensions.find(h => !h.failed && h.shortcuts.has(key))?.shortcuts.get(key);
}
function keysFor(actions: Action[]) {
  return actions.flatMap(action => currentBindings()[action]).filter(key => !pluginBinding(key));
}
export function ariaKeys(action: Action) {
  return keysFor([action]).map(key => key.replace("Mod+", "Control+")
    .replace(/Key([A-Z])$/, (_, ch) => ch.toLowerCase()).replace("Digit", "")
    .replace("Equal", "=").replace("Minus", "-").replace("Backslash", "\\").replace("Slash", "/")
    .replace("BracketLeft", "[").replace("BracketRight", "]")).join(" ") || undefined;
}
export function shortcutTitle(label: string, action: Action) {
  const keys = keyLabel(action);
  return keys ? label + " (" + keys + ")" : label;
}
export function shortcutText(key: string) {
  return key.replace("Mod+", "Ctrl+").replace("Equal", "=").replace("Minus", "−").replace("Backslash", "\\").replace("Slash", "/").replace(/Key(?=[A-Z])|Digit/g, "")
    .replace("ArrowLeft", "←").replace("ArrowRight", "→").replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace("Escape", "Esc");
}
export function keyLabel(...actions: Action[]) {
  return keysFor(actions).map(shortcutText).join(" / ");
}
