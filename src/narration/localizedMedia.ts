import type { Region } from "./projectSettings";
import type { NarrationScript } from "./model";
import type { VideoAsset } from "./timeline";
import type { Original, VideoClip } from "./video";
import { cutFor } from "./languageCuts.ts";

/** An explicit classification wins. Older projects only marked regional replacements. */
export function mediaOwners(script: NarrationScript, assets: VideoAsset[]) {
  const owners = new Map<string, string>();
  for (const [tag, region] of Object.entries(script.settings?.regions ?? {})) {
    for (const file of [...Object.values(region.pictures ?? {}), ...Object.values(region.sounds ?? {})]) {
      const previous = owners.get(file);
      owners.set(file, previous && previous !== tag ? "*" : tag);
    }
  }
  for (const clip of [...script.video ?? [], ...script.originals ?? []]) owners.delete(clip.source);
  for (const asset of assets) if (asset.locale) owners.set(asset.file, asset.locale);
  for (const [file, tag] of Object.entries(script.mediaLocales ?? {})) owners.set(file, tag);
  return owners;
}

export function fitsClip(clip: VideoClip | Original, asset: VideoAsset | undefined) {
  if (!asset) return false;
  const index = "start" in clip ? clip.stream ?? 0 : 0;
  const duration = "start" in clip
    ? asset.audio && (asset.streams?.[index]?.duration ?? (index === 0 && (asset.audioDuration ?? asset.duration)))
    : !asset.audioOnly && asset.duration;
  return !!duration && clip.out <= duration + 0.001;
}

/** Keep source IDs and edit timing intact when switching the playback language. */
export function localizedMedia(script: NarrationScript, locale: string): NarrationScript {
  script = cutFor(script, locale);
  const region = script.settings?.regions?.[locale];
  if (!region || locale === script.settings?.sourceLanguage) return script;
  return {
    ...script,
    video: script.video?.map(c => {
      const title = region.titles?.[c.id];
      const variables = region.variables?.[c.id];
      return {
        ...c,
        source: region.pictures?.[c.id] ?? c.source,
        ...(title !== undefined && c.graphic && { graphic: { ...c.graphic, text: { ...c.graphic.text, [locale]: title } } }),
        ...(variables && { variables: { ...c.variables, ...variables } }),
      };
    }),
    originals: script.originals?.map(c => ({ ...c, source: region.sounds?.[c.id] ?? c.source })),
  };
}

/** Iterate only live references. Undo can bring a removed clip and its translations back. */
export function* regionMedia(script: NarrationScript) {
  const regions = script.settings?.regions;
  if (!regions) return;
  for (const [tag, region] of Object.entries(regions)) {
    const cut = cutFor(script, tag);
    const pictures = new Map(cut.video?.map(c => [c.id, c]));
    const sounds = new Map(cut.originals?.map(c => [c.id, c]));
    for (const [bindings, clips] of [[region.pictures, pictures], [region.sounds, sounds]] as const) {
      if (!bindings) continue;
      for (const [id, file] of Object.entries(bindings)) {
        const clip = clips.get(id);
        if (clip) yield { bindings, clip, file };
      }
    }
  }
}

/** Copy per-clip overrides without sharing a mutable dictionary across clips. */
export function copyRegion(from: Region, to: Region, id: string, next: string, audio: boolean) {
  if (audio) {
    const sound = from.sounds?.[id];
    if (sound !== undefined) (to.sounds ??= {})[next] = sound;
    return;
  }
  for (const key of ["pictures", "titles"] as const) {
    const value = from[key]?.[id];
    if (value !== undefined) (to[key] ??= {})[next] = value;
  }
  const variables = from.variables?.[id];
  if (variables) (to.variables ??= {})[next] = { ...variables };
}

/** On a split, the new right half retains the original clip's outgoing junction. */
export function inheritRegionCut(script: NarrationScript, left: string, right: string,
                                 kind: "video" | "audio", copyRegions = true) {
  for (const t of script.transitions ?? []) if (t.kind === kind && t.left === left) t.left = right;
  if (!copyRegions) return;
  for (const region of Object.values(script.settings?.regions ?? {}))
    copyRegion(region, region, left, right, kind === "audio");
}
