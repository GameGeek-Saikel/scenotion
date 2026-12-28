import { isDeepStrictEqual as equal } from "node:util";
import { videoLanguages, type NarrationScript } from "../src/narration/model.ts";
import { provider, ids, type Plan } from "../src/plugins/catalog.ts";
import { colorGrades, mixes, unavailable, videoTransforms } from "../src/plugins/status.ts";
import { HttpError } from "./files.ts";
import { extendedImage } from "../src/plugins/media.ts";
import { coverFor } from "../src/narration/cover.ts";
import { motionRequirements } from "../src/motion/project.ts";
import { mediaKind, transitionParams } from "../src/narration/transitions.ts";
import { cutFor } from "../src/narration/languageCuts.ts";
export { pluginStatus } from "../src/plugins/status.ts";

export function requirePlugins(missing: string[], status = 409) {
  if (missing.length) throw new HttpError(status, "请在插件管理中恢复 · " + missing.join(", "));
}

function translated(s: NarrationScript) {
  const locales = videoLanguages(s.settings);
  const source = s.settings?.sourceLanguage ?? locales[0];
  const secondary = (map?: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(map ?? {}).filter(([tag]) => tag !== source));
  return {
    transitions: s.transitions?.filter(t => t.locales).map(({ kind, left, right, locales }) =>
      ({ kind, left, right, locales })) ?? [],
    covers: secondary(s.covers),
    locales, source, regions: s.settings?.regions, workflows: secondary(s.settings?.workflows),
    cuts: secondary(s.languageCuts), mediaLocales: s.mediaLocales,
    narration: secondary(s.narration), captions: secondary(s.captions), visible: secondary(s.captionTrackVisible),
    lines: s.lines.flatMap(line => {
      const parts = [...[line.text, line.translationStatus, line.timing, line.binding, line.removedCaption, line.removedTake].map(secondary), line.styles ?? {}];
      return parts.some(p => Object.keys(p).length) ? [{ id: line.id, parts }] : [];
    }).sort((a,b) => a.id.localeCompare(b.id)),
  };
}

export function protectContributions(plan: Plan, before: NarrationScript, after: NarrationScript) {
  const off = (id: string) => !plan.active.some(p => p.id === id);
  for (const id of Object.keys({ ...before.motionScenes, ...after.motionScenes })) {
    const old = before.motionScenes?.[id], next = after.motionScenes?.[id];
    if (!equal(old, next)) requirePlugins([...new Set([old, next].flatMap(scene =>
      scene ? motionRequirements(scene).filter(off) : []))], 423);
  }
  if (!plan.active.some(p => p.id === ids.videoTracks) && !equal(videoTransforms(before), videoTransforms(after)))
    requirePlugins([ids.videoTracks], 423);
  protectSequence(plan, before, after);
  for (const tag of Object.keys({ ...before.languageCuts, ...after.languageCuts }))
    protectSequence(plan, cutFor(before, tag), cutFor(after, tag));
  protectProject(plan, before, after);
}

function protectSequence(plan: Plan, before: NarrationScript, after: NarrationScript) {
  if (!plan.active.some(p => p.id === ids.color) && (!equal(colorGrades(before), colorGrades(after)) ||
      !equal(before.gradeStills, after.gradeStills) || !equal(before.recentLuts, after.recentLuts)))
    requirePlugins([ids.color], 423);
  if (!equal(before.transitions, after.transitions)) {
    if (!plan.active.some(p => p.id === ids.effects)) requirePlugins([ids.effects], 423);
    const presets = new Map(plan.active.flatMap(p => (p.transitions ?? []).map(t => [t.id, t] as const)));
    const unavailableEffects = (s: NarrationScript) => (s.transitions ?? []).filter(t =>
      [t.shared, ...Object.values(t.locales ?? {})].some(spec => spec && !presets.has(spec.preset)));
    const unavailable = unavailableEffects(before);
    if (!equal(unavailable, unavailableEffects(after))) {
      const missing = [...unavailable, ...unavailableEffects(after)].flatMap(t =>
        [t.shared, ...Object.values(t.locales ?? {})].flatMap(spec =>
          spec && !presets.has(spec.preset) ? [spec.preset.split("/")[0]] : []));
      requirePlugins([...new Set(missing)], 423);
    }
    for (const t of after.transitions ?? []) for (const spec of [t.shared, ...Object.values(t.locales ?? {})]) {
      if (!spec) continue;
      const preset = presets.get(spec.preset);
      if (!preset) continue;
      if (preset.kind !== mediaKind(t) || (preset.kind === "audio" && spec.ease))
        throw new HttpError(400, "Invalid transition type · " + spec.preset);
      try { transitionParams(preset, spec); }
      catch (e) { throw new HttpError(400, String(e)); }
    }
  }
  const a = unavailable(plan, before);
  const b = unavailable(plan, after);
  if (!equal(a, b)) requirePlugins([...new Set([...a.needed, ...b.needed])], 423);
}

function protectProject(plan: Plan, before: NarrationScript, after: NarrationScript) {
  const coverData = (s: NarrationScript) => [s.covers, Object.entries(s.settings?.regions ?? {})
    .filter(([, r]) => r.coverImages || r.coverTexts)
    .map(([tag, r]) => [tag, r.coverTexts, r.coverImages])];
  if (!plan.active.some(p => p.id === ids.cover) && !equal(coverData(before), coverData(after)))
    requirePlugins([ids.cover], 423);
  if (!plan.active.some(p => p.id === ids.formats)) {
    const format = after.settings?.proxyFormat;
    if (format && format !== "h264" && format !== before.settings?.proxyFormat)
      requirePlugins([ids.formats], 423);
    for (const [tag, cover] of Object.entries(after.covers ?? {}))
      if (cover.format && extendedImage(cover.format) && before.covers?.[tag]?.format !== cover.format &&
          coverFor(before, tag)?.format !== cover.format)
        requirePlugins([ids.formats], 423);
  }
  if (!plan.active.some(p => p.id === ids.storyboard) && !equal(before.storyboard, after.storyboard))
    requirePlugins([ids.storyboard], 423);
  if (!plan.active.some(p => p.id === ids.ui) && !equal(before.settings?.uiMessages, after.settings?.uiMessages))
    requirePlugins([ids.ui], 423);
  if (!provider(plan, "color") && (["management", "space", "outputSpace", "lut", "lutMix", "cube", "cubeName"] as const)
    .some(key => !equal(before.settings?.[key], after.settings?.[key]))) requirePlugins([ids.color], 423);
  if (!provider(plan, "audio") && (!equal(mixes(before), mixes(after)) ||
      before.settings?.standard !== after.settings?.standard || before.settings?.target !== after.settings?.target))
    requirePlugins([ids.audio], 423);
  if (!provider(plan, "video") && !equal(translated(before), translated(after))) requirePlugins([ids.video], 423);
}
