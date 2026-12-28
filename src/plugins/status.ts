import { videoLanguages, type NarrationScript } from "../narration/model.ts";
import { motionOwner, provider, ids, type Plan } from "./catalog.ts";
import { mediaKind, transitionFor } from "../narration/transitions.ts";
import { projectMotion, motionRequirements } from "../motion/project.ts";
import { cutFor } from "../narration/languageCuts.ts";

export function mixes(s: NarrationScript) {
  return [s.master, s.voiceTrack?.mix, ...(s.audioTracks ?? []).map(t => t.mix)]
    .map((mix, index) => ({ mix, index })).filter(row => row.mix);
}
export function videoTransforms(s: NarrationScript) {
  return [s.videoMaster, ...(s.videoTracks ?? []).map(t => t.transform)]
    .flatMap((transform, index) => transform ? [{ lane: index - 1, transform }] : []);
}
export function colorGrades(s: NarrationScript) {
  return {
    timeline: s.timelineGrade,
    clips: Object.fromEntries((s.video ?? []).flatMap(c => c.grade ? [[c.id, c.grade]] : [])),
  };
}
export function unavailable(plan: Plan, s: NarrationScript) {
  const active = new Set(plan.active.flatMap(p => p.motions ?? []));
  const needed = new Set<string>();
  const missing = (name: string) => {
    const scene = projectMotion(name, s);
    if (scene) {
      const off = motionRequirements(scene).filter(id => !plan.active.some(p => p.id === id));
      off.forEach(id => needed.add(id));
      return !!off.length;
    }
    const owner = motionOwner(name);
    if (!owner || active.has(name)) return false;
    needed.add(owner);
    return true;
  };

  const clips = s.video?.filter(c => missing(c.source)) ?? [];
  return { clips, needed: [...needed] };
}

export function pluginStatus(plan: Plan, script: NarrationScript) {
  const enabled = plan.active.map(p => p.id);
  const missing = new Set(Object.keys(plan.errors));
  if (!provider(plan, "audio") && mixes(script).length) missing.add(ids.audio);
  if (!enabled.includes(ids.videoTracks) && videoTransforms(script).length) missing.add(ids.videoTracks);
  const views = videoLanguages(script.settings).map(language => ({ language, cut: cutFor(script, language) }));
  const cuts = [...new Set([script, ...views.map(v => v.cut)])];
  if (!enabled.includes(ids.color) && (script.timelineGrade || cuts.some(cut => cut.video?.some(c => c.grade))))
    missing.add(ids.color);
  const motionPlugins = [...new Set(cuts.flatMap(cut => unavailable(plan, cut).needed))];
  for (const owner of motionPlugins) missing.add(owner);
  const transitionPlugins: { id: string; kind: "video" | "audio"; language: string }[] = [];
  const available = new Map(plan.active.flatMap(p => (p.transitions ?? []).map(t => [t.id, t.kind] as const)));
  for (const { cut, language } of views) for (const entry of cut.transitions ?? []) {
    const spec = transitionFor(entry, language);
    if (!spec || available.get(spec.preset) === mediaKind(entry)) continue;
    const id = enabled.includes(ids.effects) ? spec.preset.split("/")[0] : ids.effects;
    const kind = mediaKind(entry);
    if (!transitionPlugins.some(p => p.id === id && p.kind === kind && p.language === language))
      transitionPlugins.push({ id, kind, language });
    missing.add(id);
  }
  if (!provider(plan, "video") && videoLanguages(script.settings).length > 1) missing.add(ids.video);
  return { enabled, motionPlugins, transitionPlugins, missing: [...missing] };
}
