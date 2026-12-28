import { computed, signal } from "@preact/signals";
import {
  blankCover, copySize, coverFor, createLayer, editArt, editableArt, ensureCover, followsSource,
  groupOf, isLocked, linkCover, localizedArt, removeLayer, setSplit, sizeKey, sourceLocale, translationKey,
  type Artwork, type Box, type Cover, type Layer, type LayerKind, type Size,
} from "../../../../src/narration/cover";
import { videoLanguages, type NarrationScript } from "../../../../src/narration/model";
import { independent, peer } from "../../../../editor/narration/compare";
import { t } from "../../../../editor/i18n/messages";
import { RequestError } from "../../../../editor/narration/api";
import { edit, error, locale, projectDefaults, queueInspectorEdit, refresh, state } from "../../../../editor/narration/studio";
import { editHistory, saveCurrent } from "../../../../editor/workspace/editCommands";
import { runCommand } from "../../../../editor/plugins/extensions";

const saveKey = Symbol("cover");
type Pending = { value: NarrationScript; base: string; steps: NarrationScript[]; field?: string };
const pending = signal<Pending | undefined>(undefined);
let inFlight: Pending | undefined;
const fallback = blankCover();
export const failed = signal(false);
export const dirty = computed(() => !!pending.value);
export const draft = computed(() => pending.value?.value ?? state.value!.script);
export const language = computed(() => locale.value);
export const source = computed(() => sourceLocale(draft.value));
export const linked = computed(() => followsSource(draft.value, language.value));
export const design = computed(() => coverFor(draft.value, language.value) ?? fallback);
export const chosen = signal("");
export const size = computed(() => {
  const d = design.value;
  return d.split && d.outputs.find(s => sizeKey(s) === chosen.value) || d.outputs[0];
});
export const art = computed(() => localizedArt(draft.value, language.value, size.value));
export const selectedId = signal("");
export const selected = computed(() => art.value.layers.find(l => l.id === selectedId.value));
export const marked = signal<Box | undefined>(undefined);
export const tool = signal<"move" | "brush" | "erase" | "mask" | "reveal" | "select" | "pick" | "pan">("move");
export const ink = signal("#526de5");
export const brushSize = signal(32);
export const aspectGuides = signal(true);
export const guides = signal(false);
export const thirds = signal(false);
export const uid = () => "l" + crypto.randomUUID();

export function select(id: string) {
  if (selectedId.peek() !== id) marked.value = undefined;
  selectedId.value = id;
}

function guard(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
export function discard() {
  pending.value = undefined;
  failed.value = false;
  window.removeEventListener("beforeunload", guard);
}

function fingerprint(script: NarrationScript) {
  return JSON.stringify([script.covers, script.settings?.regions, sourceLocale(script)]);
}

async function save() {
  const writing = pending.peek();
  if (!writing) return;
  try {
    inFlight = writing;
    const snapshot = state.peek()!;
    const settings = (item: NarrationScript) => snapshot.script.settings
      ? { ...snapshot.script.settings, regions: item.settings?.regions } : item.settings;
    const steps = writing.steps.map(item => ({ ...snapshot.script, covers: item.covers, settings: settings(item) }));
    await edit(script => {
      if (fingerprint(script) !== writing.base) throw Error(t("cvConflict"));
      script.covers = writing.value.covers;
      script.settings = settings(writing.value);
    }, snapshot, steps);
    if (pending.peek() === writing) discard();
    else if (pending.peek()) pending.peek()!.base = fingerprint(state.peek()!.script);
  } catch (reason) {
    failed.value = true;
    if (reason instanceof RequestError && reason.status === 409) await refresh();
    throw reason;
  } finally { inFlight = undefined; }
}
export function command(cmd: "save" | "undo" | "redo") {
  if (failed.peek()) queueInspectorEdit(saveKey, save);
  runCommand(cmd, cmd === "save" ? saveCurrent : () => editHistory(cmd === "redo"));
}

function change(update: (next: NarrationScript) => void, field?: string) {
  const current = draft.peek();
  const next = { ...current, covers: structuredClone(current.covers),
    settings: current.settings && { ...current.settings, regions: structuredClone(current.settings.regions) } };
  try {
    update(next);
    const previous = pending.peek();
    const fingerprintBefore = fingerprint(current);
    if (fingerprintBefore === fingerprint(next)) return;
    const steps = !previous || previous === inFlight ? [] :
      field && field === previous.field ? previous.steps : [...previous.steps.slice(-48), current];
    pending.value = { value: next, base: previous?.base ?? fingerprintBefore, steps, field };
    window.addEventListener("beforeunload", guard);
    queueInspectorEdit(saveKey, save);
  } catch (reason) { error.value = reason instanceof Error ? reason.message : String(reason); }
}

export function modify(update: (art: Artwork, cover: Cover, script: NarrationScript) => void,
                       field?: string, localized = false) {
  const active = size.peek();
  change(script => {
    if (!localized && independent.peek()) {
      // Freeze the current translations before editing the shared source layout.
      const tag = language.peek();
      const detach = tag === source.peek() ? videoLanguages(script.settings) : [tag];
      for (const code of detach) if (followsSource(script, code)) linkCover(script, code, false);
    }
    const cover = ensureCover(script, language.peek());
    editArt(cover, active, art => update(art, cover, script));
  }, field);
}

export function toggleLink() {
  change(script => linkCover(script, language.peek(), !linked.peek()));
  select("");
  chosen.value = "";
}

export function resetCover() {
  change(script => {
    if (script.covers) delete script.covers[language.peek()];
    if (!Object.keys(script.covers ?? {}).length) delete script.covers;
  });
  select("");
}

export function setSize(s: Size, primary = false) {
  const key = sizeKey(s);
  const first = !coverFor(draft.peek(), language.peek());
  modify((_, c) => {
    // The initial square is only a default until the user starts a design.
    const other = first ? [] : c.outputs.filter(o => sizeKey(o) !== key);
    const add = c.outputs.length === other.length;
    if (add && c.outputs.length >= 16) throw Error(t("cvLimit"));
    if (!c.split || primary) c.outputs = [copySize(s), ...other];
    else if (add) c.outputs.push(copySize(s));
    if (c.split) editableArt(c, s);
    else if (!c.art.layers.length) Object.assign(c.art, copySize(s));
  });
  chosen.value = key;
  marked.value = undefined;
}
export function split(value: boolean) {
  modify((_, c) => setSplit(c, value));
  chosen.value = "";
  select("");
}

export function patchLayer(id: string, values: Partial<Layer>) {
  const keys = Object.keys(values);
  const field = keys.length === 1 && typeof Object.values(values)[0] !== "boolean" && !("strokes" in values)
    ? [language.peek(), sizeKey(size.peek()), id, keys[0]].join(":") : undefined;
  modify((a, cover, script) => {
    const l = a.layers.find(item => item.id === id);
    if (!l || groupOf(a, l)?.locked || (l.locked && !("locked" in values))) return;
    const changes = { ...values };
    if (followsSource(script, language.peek()) && ("text" in changes || "file" in changes)) {
      script.settings ??= { ...projectDefaults };
      const region = (script.settings.regions ??= {})[language.peek()] ??= {};
      const key = translationKey(l.id, cover.split ? sizeKey(a) : undefined);
      for (const field of ["text", "file"] as const) {
        if (!(field in changes)) continue;
        const dict = region[field === "text" ? "coverTexts" : "coverImages"] ??= {};
        if (changes[field] !== undefined) dict[key] = changes[field]!;
        else {
          delete dict[key];
          if (cover.split && dict[l.id] !== undefined && l[field] !== undefined) dict[key] = l[field]!;
        }
        delete changes[field];
      }
    }
    Object.assign(l, changes);
    const tag = peer.peek();
    const other = tag && coverFor(script, tag);
    if (!other || independent.peek() || other === cover) return;
    const { text, file, code, css, variables, name, ...layout } = changes;
    if (!Object.keys(layout).length) return;
    const target = other.split && other.outputs.find(s => sizeKey(s) === sizeKey(a)) || other.outputs[0];
    editArt(other, target, art => {
      const match = art.layers.find(item => item.id === id && item.kind === l.kind);
      if (!match || isLocked(art, match)) return;
      for (const key of ["x", "w", "y", "h"] as const) {
        if (layout[key] !== undefined)
          layout[key] *= key === "x" || key === "w" ? art.w / a.w : art.h / a.h;
      }
      Object.assign(match, layout);
    });
  }, field, keys.every(key => key === "text" || key === "file" || key === "name"));
}

export function add(kind: LayerKind, name: string, extra: Partial<Layer> = {}) {
  const id = uid();
  modify(a => {
    if (a.layers.length >= 256) throw Error(t("cvLimit"));
    a.layers.push({ ...createLayer(kind, a, name, id), ...extra });
  });
  select(id);
  tool.value = "move";
  return id;
}

export function layerAction(action: "duplicate" | "delete" | "up" | "down" | "group" | "ungroup", id = selectedId.peek()) {
  modify(a => {
    const l = a.layers.find(item => item.id === id);
    if (!l || isLocked(a, l)) return;
    const members = a.layers.filter(item => item.parent === id);
    if (action === "delete") {
      if (members.some(item => item.locked)) return;
      removeLayer(a, id);
      select("");
    } else if (action === "duplicate") {
      if (a.layers.length + 1 + members.length > 256) throw Error(t("cvLimit"));
      const copy = { ...structuredClone(l), id: uid(), name: (l.name + " 2").slice(0, 255), x: l.x + 12, y: l.y + 12 };
      a.layers.splice(a.layers.indexOf(l) + 1, 0, copy,
        ...members.map(m => ({ ...structuredClone(m), id: uid(), parent: copy.id })));
      select(copy.id);
    } else if (action === "group") {
      if (l.parent || l.kind === "group") return;
      const group = createLayer("group", a, t("cvGroup"), uid());
      a.layers.splice(a.layers.indexOf(l) + 1, 0, group);
      l.parent = group.id;
      select(group.id);
    } else if (action === "ungroup") {
      const group = groupOf(a, l) ?? l;
      if (group.kind !== "group") return;
      const children = a.layers.filter(m => m.parent === group.id);
      if (children.some(item => item.locked)) return;
      const rad = (group.angle ?? 0) * Math.PI / 180;
      const sx = group.w / a.w, sy = group.h / a.h;
      for (const child of children) {
        const x = (child.x - a.w / 2) * sx * (group.flipX ? -1 : 1);
        const y = (child.y - a.h / 2) * sy * (group.flipY ? -1 : 1);
        child.x = group.x + x * Math.cos(rad) - y * Math.sin(rad);
        child.y = group.y + x * Math.sin(rad) + y * Math.cos(rad);
        child.w *= sx;
        child.h *= sy;
        if (child.fontSize) child.fontSize *= Math.min(sx, sy);
        child.angle = ((child.angle ?? 0) + (group.angle ?? 0)) % 360;
        child.flipX = !!child.flipX !== !!group.flipX;
        child.flipY = !!child.flipY !== !!group.flipY;
        delete child.parent;
      }
      a.layers = a.layers.flatMap(item => item.id === group.id ? children : children.includes(item) ? [] : [item]);
      select(children.at(-1)?.id ?? "");
    } else {
      const siblings = a.layers.filter(m => m.parent === l.parent);
      const other = siblings[siblings.indexOf(l) + (action === "up" ? 1 : -1)];
      if (!other) return;
      const i = a.layers.indexOf(l), j = a.layers.indexOf(other);
      [a.layers[i], a.layers[j]] = [other, l];
    }
  });
}

export function moveTo(id: string, target: string) {
  modify(a => {
    const l = a.layers.find(item => item.id === id);
    const other = a.layers.find(item => item.id === target);
    if (!l || !other || l === other || isLocked(a, l) || isLocked(a, other)) return;
    if (l.kind === "group" && other.parent) return;
    l.parent = other.kind === "group" && l.kind !== "group" ? other.id : other.parent;
    const from = a.layers.indexOf(l), to = a.layers.indexOf(other);
    a.layers.splice(from, 1);
    a.layers.splice(to, 0, l);
  });
}
