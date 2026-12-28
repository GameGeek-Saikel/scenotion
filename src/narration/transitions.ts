import { narrationRows, routeAudio, VOICE_LANE } from "./lanes.ts";
import type { NarrationScript, VoiceTake } from "./model";
import type { VideoAsset } from "./timeline";
import { arrange, clipDuration, type Original, type VideoClip } from "./video.ts";

export type TransitionField = {
  label: string; initial: number; min: number; max: number; step: number; options?: string[];
};
export type AudioCurve = "linear" | "equalPower" | { incoming: number[]; outgoing: number[] };
type Preset = { id: string; title: string; duration: number };
export type TransitionPreset = Preset & (
  | { kind: "video"; fields?: Record<string, TransitionField> }
  | { kind: "audio"; curve: AudioCurve }
);
export type TransitionSpec = {
  preset: string; duration: number;
  ease?: "linear" | "smooth" | "in" | "out";
  params?: Record<string, number>;
};
export type Junction = { kind: "video" | "audio" | "voice"; left: string; right: string };
export type Transition = Junction & {
  shared?: TransitionSpec;
  /** A null override is a hard cut in that language. */
  locales?: Record<string, TransitionSpec | null>;
};
export type Cut = Junction & { lane: number; cut: number; before: number; after: number };
export type TimedTransition = Cut & {
  start: number; end: number; spec: TransitionSpec; localized: boolean;
  audio?: { curve: AudioCurve; overlap: boolean };
};
type Voice = { id: string; start: number; end: number; scale: number; take?: VoiceTake };
type Sequence = {
  video?: { clip: VideoClip; start: number; end: number }[];
  originals: Original[]; clips: Voice[];
};

export const cutKey = (c: Junction) => [c.kind, c.left, c.right].join(":");
export const mediaKind = (c: Junction) => c.kind === "video" ? "video" : "audio";
export function transitionFor(entry: Transition, locale: string) {
  const override = entry.locales?.[locale];
  return override === undefined ? entry.shared : override;
}

export function setTransition(script: NarrationScript, point: Junction, value: TransitionSpec | null | "inherit",
                              locale?: string) {
  const { kind, left, right } = point;
  if (value === "inherit" && !locale) throw Error("Select a locale to restore the shared transition");
  const entries = script.transitions ??= [];
  const current = entries.find(e => cutKey(e) === cutKey(point));
  const entry: Transition = current ?? { kind, left, right };
  if (!current) entries.push(entry);
  if (locale) {
    if (value === "inherit" || (!value && !entry.shared)) {
      if (entry.locales) delete entry.locales[locale];
    } else (entry.locales ??= {})[locale] = value;
  } else if (value && value !== "inherit") entry.shared = value;
  else delete entry.shared;
  if (!entry.shared && entry.locales)
    for (const [tag, spec] of Object.entries(entry.locales)) if (!spec) delete entry.locales[tag];
  if (!Object.keys(entry.locales ?? {}).length) delete entry.locales;
  if (!entry.shared && !entry.locales) entries.splice(entries.indexOf(entry), 1);
  if (!entries.length) delete script.transitions;
}

export function transitionCuts(track: Sequence): Cut[] {
  const cuts: Cut[] = [];
  type Item = { id: string; lane: number; start: number; end: number };
  function scan(kind: Junction["kind"], items: Item[]) {
    const last = new Map<number, Item>();
    for (const item of items.sort((a, b) => a.start - b.start)) {
      const prior = last.get(item.lane);
      if (prior && Math.abs(prior.end - item.start) <= 1e-6)
        cuts.push({ kind, lane: item.lane, left: prior.id, right: item.id, cut: item.start,
          before: prior.end - prior.start, after: item.end - item.start });
      last.set(item.lane, item);
    }
  }
  scan("video", (track.video ?? []).map(({ clip, start, end }) =>
    ({ id: clip.id, lane: clip.lane ?? 0, start, end })));
  scan("audio", track.originals.map(c =>
    ({ id: c.id, lane: c.lane ?? 0, start: c.start, end: c.start + clipDuration(c) })));
  const voices = new Map(track.clips.map(c => [c.id, c]));
  for (const row of narrationRows(track.clips))
    scan("voice", row.map(id => ({ ...voices.get(id)!, lane: VOICE_LANE })));
  return cuts;
}

// An edit can change the cut time. Retain the link only while both clips still meet.
export function liveJunctions(script: NarrationScript) {
  const audio = routeAudio(script, []);
  const keys = new Set(transitionCuts({ ...audio, video: arrange(script.video ?? []) }).map(cutKey));
  const lines = new Set(script.lines.map(c => c.id));
  return (c: Junction) => c.kind === "voice"
    ? c.left !== c.right && lines.has(c.left) && lines.has(c.right) : keys.has(cutKey(c));
}
export function pruneTransitions(script: NarrationScript) {
  if (!script.transitions) return;
  script.transitions = script.transitions.filter(liveJunctions(script));
  if (!script.transitions.length) delete script.transitions;
}

export function transitionParams(preset: TransitionPreset, spec: TransitionSpec) {
  const values: Record<string, number> = {};
  const fields = preset.kind === "video" ? preset.fields : undefined;
  if (Object.keys(spec.params ?? {}).some(key => !fields || !Object.prototype.hasOwnProperty.call(fields, key)))
    throw Error("Unknown transition parameter");
  for (const [key, field] of Object.entries(fields ?? {})) {
    const value = spec.params?.[key] ?? field.initial;
    if (!Number.isFinite(value) || value < field.min || value > field.max ||
        (field.options && !Number.isInteger(value))) throw Error("Invalid transition parameter · " + key);
    values[key] = value;
  }
  return values;
}

export function transitionProgress(t: number, ease?: TransitionSpec["ease"]) {
  const x = Math.max(0, Math.min(1, t));
  return ease === "smooth" ? x * x * (3 - 2 * x) : ease === "in" ? x * x : ease === "out" ? x * (2 - x) : x;
}

/** Resolve on the output clock after regional media, narration timing and lane placement. */
export function resolveTransitions(entries: Transition[] | undefined, locale: string, track: Sequence,
                                   assets: VideoAsset[], presets: readonly TransitionPreset[]) {
  if (!entries?.length) return [];
  const byCut = new Map(entries.map(e => [cutKey(e), e]));
  const catalog = new Map(presets.map(p => [p.id, p]));
  const active: TimedTransition[] = [];
  const demand = new Map<string, number>();
  for (const point of transitionCuts(track)) {
    const entry = byCut.get(cutKey(point));
    const spec = entry && transitionFor(entry, locale);
    if (!spec || catalog.get(spec.preset)?.kind !== mediaKind(point)) continue;
    const half = Math.min(spec.duration / 2, point.before, point.after);
    for (const id of [point.left, point.right]) {
      const key = point.kind + ":" + id;
      demand.set(key, (demand.get(key) ?? 0) + half);
    }
    active.push({ ...point, spec, localized: entry?.locales?.[locale] !== undefined,
      start: point.cut - half, end: point.cut + half });
  }
  const sounds = new Map(track.originals.map(c => [c.id, c]));
  const voices = new Map(track.clips.map(c => [c.id, c]));
  const files = new Map(assets.map(a => [a.file, a]));
  for (const t of active) {
    // Share short clips proportionally between their two adjacent transitions.
    const half = (t.cut - t.start) * Math.min(1,
      t.before / demand.get(t.kind + ":" + t.left)!, t.after / demand.get(t.kind + ":" + t.right)!);
    t.start = t.cut - half;
    t.end = t.cut + half;
    const preset = catalog.get(t.spec.preset)!;
    if (preset.kind !== "audio") continue;
    let available: number;
    if (t.kind === "voice") {
      const a = voices.get(t.left)!, b = voices.get(t.right)!;
      available = Math.min((a.take!.duration - a.take!.trimEnd) * a.scale, b.take!.trimStart * b.scale);
    } else {
      const a = sounds.get(t.left)!, b = sounds.get(t.right)!;
      const file = files.get(a.source);
      const length = file?.streams?.[a.stream ?? 0]?.duration ?? file?.audioDuration ?? file?.duration ?? a.out;
      available = Math.min((length - a.out) / a.speed, b.in / b.speed);
    }
    t.audio = { curve: preset.curve, overlap: available + 1e-6 >= half };
  }
  return active;
}
