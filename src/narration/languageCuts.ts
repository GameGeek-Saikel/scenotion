import type { LanguageCut, NarrationScript } from "./model";
import { originalCaptionSpan, type Original, type VideoClip } from "./video.ts";
import { cutKey, pruneTransitions } from "./transitions.ts";

/** Keep language-specific cuts separate from translated filenames and motion text. */
export function cutFor(script: NarrationScript, language: string): NarrationScript {
  const cut = script.languageCuts?.[language];
  return cut ? { ...script, ...sequence(cut), languageCuts: undefined } : script;
}

function sequence({ video, originals, transitions }: LanguageCut): LanguageCut {
  return { video, originals, transitions };
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Reapply only changed fields. A later zoom edit must not reset an independent crop.
function changes<T extends object>(before: T, after: T, target: T): T {
  const next = { ...target };
  for (const key of Object.keys({ ...before, ...after }) as (keyof T)[]) {
    if (equal(before[key], after[key])) continue;
    if (after[key] === undefined) delete next[key];
    else if (["transform", "keys", "variables"].includes(String(key)) && after[key] && target[key])
      next[key] = changes(before[key] ?? {}, after[key], target[key]) as T[keyof T];
    else next[key] = after[key];
  }
  return next;
}

/** Preview a drag on a translated picture without borrowing the active file or motion text. */
export function linkedPreview(before: VideoClip, draft: VideoClip, other: VideoClip) {
  return changes(before, { ...before, transform: draft.transform, keys: draft.keys, dynamicZoom: draft.dynamicZoom }, other);
}

/** Keep unmatched clips on their own side, even after a linked reorder or cut. */
function mergeRows<T extends object>(before: T[] = [], after: T[] = [], other: T[] = [], id: (item: T) => string) {
  const old = new Map(before.map(item => [id(item), item]));
  const existing = new Map(other.map(item => [id(item), item]));
  const result: T[] = [];
  for (const item of after) {
    const prior = old.get(id(item)), target = existing.get(id(item));
    if (!prior) result.push(item);
    else if (target) result.push(changes(prior, item, target));
  }
  const common = before.filter(c => existing.has(id(c))).map(id);
  if (common.length === result.length && result.every((item, i) => id(item) === common[i])) {
    const updated = new Map(result.map(item => [id(item), item]));
    return other.map(item => updated.get(id(item)) ?? item);
  }
  // Anchor unmatched items after their preceding common clip.
  const present = new Set(result.map(id));
  const extra = new Map<string, T[]>();
  let anchor = "";
  for (const item of other) {
    if (present.has(id(item))) anchor = id(item);
    else if (!old.has(id(item))) {
      if (!extra.has(anchor)) extra.set(anchor, []);
      extra.get(anchor)!.push(item);
    }
  }
  return [...extra.get("") ?? [], ...result.flatMap(item => [item, ...extra.get(id(item)) ?? []])];
}

function mergeCut(before: LanguageCut, after: LanguageCut, other: LanguageCut, script: NarrationScript) {
  const result = sequence(other);
  if (!equal(before.video, after.video))
    result.video = mergeRows(before.video, after.video, other.video, clip => clip.id);
  if (!equal(before.originals, after.originals))
    result.originals = mergeRows(before.originals, after.originals, other.originals, clip => clip.id);
  if (!equal(before.transitions, after.transitions))
    result.transitions = mergeRows(before.transitions, after.transitions, other.transitions, cutKey);
  const view = { ...script, ...result };
  pruneTransitions(view);
  return sequence(view);
}

// Groups share compatible controls, never file references, transcripts, track numbers or IDs.
function applyGroups<T extends VideoClip | Original>(groups: string[][], kind: string,
  before: T[], after: T[], destination: T[], fields: (keyof T)[]) {
  const index = (rows: T[]) => new Map(rows.map(c => [kind + ":" + c.id, c]));
  const old = index(before), changed = index(after), target = index(destination);
  for (const group of groups) {
    for (const key of group) {
      const a = old.get(key), b = changed.get(key);
      if (!a || !b) continue;
      const keys = fields.filter(field => !equal(a[field], b[field]));
      if (!keys.length) continue;
      const patch = { ...a };
      for (const field of keys) {
        if (b[field] === undefined) delete patch[field];
        else patch[field] = b[field];
      }
      for (const id of group) {
        const clip = target.get(id);
        if (!clip || key === id) continue;
        target.set(id, changes(a, patch, clip));
      }
      break;
    }
  }
  return [...target.values()];
}

function linkedControls(groups: string[][] | undefined, before: LanguageCut, after: LanguageCut, target: LanguageCut) {
  if (!groups?.length) return target;
  const next = sequence(target);
  if (next.video && before.video && after.video)
    next.video = applyGroups(groups, "video", before.video, after.video, next.video,
      ["transform", "keys", "dynamicZoom", "grade", "speed"]);
  if (next.originals && before.originals && after.originals)
    next.originals = applyGroups(groups, "original", before.originals, after.originals, next.originals,
      ["muted", "gainDb", "speed"]);
  return next;
}

function finishCut(base: NarrationScript, script: NarrationScript, tag: string) {
  // The existing trim and delete tools repair caption links for every language.
  // Keep bindings on timelines whose original audio did not change.
  if (script.languageCuts) {
    const lines = new Map(script.lines.map(line => [line.id, line]));
    // New subtitles are shared. A sound pasted into a solo cut only exists in that cut.
    const existing = new Set(base.lines.map(line => line.id));
    const pasted = new Map((script.languageCuts[tag] ?? script).originals?.map(c => [c.id, c]));
    for (const row of script.lines) {
      if (existing.has(row.id) || !row.binding) continue;
      for (const [code, link] of Object.entries(row.binding)) {
        if (link?.kind !== "original" || code === tag) continue;
        const sound = pasted.get(link.id);
        if (!sound || (script.languageCuts[code] ?? script).originals?.some(c => c.id === link.id)) continue;
        const { start, end } = originalCaptionSpan(sound, link.range);
        row.binding[code] = { kind: "free", start, end: Math.max(start + .01, end) };
      }
    }
    for (const line of base.lines) {
      const row = lines.get(line.id);
      if (!row || !line.binding) continue;
      for (const [code, link] of Object.entries(line.binding)) {
        if (link?.kind !== "original" || tag === code || equal(link, row.binding?.[code])) continue;
        const old = base.languageCuts?.[code] ?? base, next = script.languageCuts[code] ?? script;
        if (old.originals === next.originals) row.binding = { ...row.binding, [code]: link };
      }
    }
  }
  if (script.clipGroups) {
    const live = new Set<string>();
    for (const cut of [script, ...Object.values(script.languageCuts ?? {})]) {
      for (const clip of cut.video ?? []) live.add("video:" + clip.id);
      for (const clip of cut.originals ?? []) live.add("original:" + clip.id);
    }
    script.clipGroups = script.clipGroups.map(row => row.filter(key => live.has(key))).filter(row => row.length > 1);
    if (!script.clipGroups.length) delete script.clipGroups;
  }
  return script;
}

/** Store the first independent edit lazily. Shared projects keep their existing representation. */
export function commitCut(base: NarrationScript, edited: NarrationScript, tag: string,
                          independent: boolean, peer?: string, peerEdit?: LanguageCut): NarrationScript {
  const before = cutFor(base, tag);
  const local = base.languageCuts?.[tag];
  const next = { ...edited, ...sequence(base), languageCuts: base.languageCuts };
  if (equal(sequence(before), sequence(edited))) return next;
  const grouped = (cut: LanguageCut) => linkedControls(edited.clipGroups, before, edited, cut);
  if (independent || local && !peer) {
    next.languageCuts = { ...base.languageCuts, [tag]: independent ? sequence(edited) : grouped(sequence(edited)) };
    return finishCut(base, next, tag);
  }
  const partner = (cut: LanguageCut) => grouped(peerEdit ?? mergeCut(before, edited, cut, base));
  const linked = peer && base.languageCuts?.[peer];
  if (local || linked) {
    next.languageCuts = { ...base.languageCuts };
    if (local) next.languageCuts[tag] = grouped(sequence(edited));
    if (linked) next.languageCuts[peer!] = partner(linked);
  }
  if (!local) Object.assign(next, grouped(sequence(edited)));
  else if (!linked) Object.assign(next, partner(base));
  return finishCut(base, next, tag);
}
