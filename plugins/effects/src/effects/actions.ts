import { computed, signal } from "@preact/signals";
import { cutFor } from "../../../../src/narration/languageCuts";
import { cutKey, mediaKind, setTransition, transitionCuts, transitionFor,
  type TransitionPreset, type TransitionSpec } from "../../../../src/narration/transitions";
import { action, current, edit, locale, state, trackLocked } from "../../../../editor/narration/studio";
import { selection } from "../../../../editor/workspace/Binding";
import { locked, openPanel, panel } from "../../../../editor/workspace/shared";
import { availableLanguages, runtime } from "../../../../editor/plugins/state";

export const localOnly = signal(false);
export const dragging = signal<TransitionPreset | null>(null);
export const selected = signal("");
export function cutsFor(tag: string) {
  const data = state.value, track = data?.tracks[tag];
  if (!track || !data) return [];
  const entries = new Map(cutFor(data.script, tag).transitions?.map(t => [cutKey(t), t]));
  const active = new Map(track.transitions.map(t => [cutKey(t), t]));
  return transitionCuts(track).map(point => {
    const key = cutKey(point);
    const entry = entries.get(key);
    const localized = entry?.locales?.[track.locale] !== undefined;
    return { ...point, key, entry, localized, active: active.get(key),
      spec: entry && transitionFor(entry, track.locale) };
  });
}
export const cuts = computed(() => cutsFor(locale.value));
export type Point = typeof cuts.value[number];
export const focused = computed(() => panel.value === "transition"
  ? cuts.value.find(c => c.key === selected.value) : undefined);

export function select(point: Point) {
  selection.value = {};
  selected.value = point.key;
  openPanel("transition");
}

export const canLocalize = () => !!runtime.providers.video && availableLanguages(current()?.settings).length > 1;
export const blocked = (c: Point) => locked() || trackLocked(mediaKind(c), c.lane) ||
  (c.localized && !runtime.providers.video);

export function change(point: Point, value: TransitionSpec | null | "inherit", local = point.localized) {
  if (blocked(point)) return;
  const tag = local ? locale.value : undefined;
  void action(async () => {
    await edit(script => setTransition(script, point, value, tag));
    const next = cuts.value.find(c => c.key === point.key);
    if (next?.spec || next?.localized) select(next);
    else openPanel("inspector");
  });
}

export function applyPreset(point: Point, preset: TransitionPreset) {
  if (mediaKind(point) !== preset.kind || blocked(point)) return;
  const local = (localOnly.value && canLocalize()) || point.localized;
  change(point, { preset: preset.id, duration: point.spec?.duration ?? preset.duration }, local);
}

export function remove() {
  const point = focused.value;
  if (point?.spec) change(point, null);
}
