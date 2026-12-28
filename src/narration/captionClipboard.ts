import { isTrackLocked, videoLanguages, type CaptionLink, type NarrationLine, type NarrationScript } from "./model.ts";
import type { Studio, Timeline } from "./timeline";
import type { Item } from "./clipSelection";
import { VOICE_LANE } from "./lanes.ts";
import { moveVoice } from "./links.ts";

type Timing = {
  start: number;
  end: number;
  sound?: Extract<CaptionLink, { kind: "original" }>;
  voice?: { id: string; take: string };
};
export type CaptionCopy = {
  line: Pick<NarrationLine, "scene" | "text" | "translationStatus" | "removedCaption" | "style" | "styles">;
  key: string;
  timing: Record<string, Timing>;
};

export function captureCaptions(
  script: NarrationScript, tracks: Studio["tracks"], items: Item[], languages = videoLanguages(script.settings),
): CaptionCopy[] {
  const picked = new Map(items.filter(item => item.key.startsWith("caption:")).map(item => [item.key.slice(8), item]));
  if (!picked.size) return [];
  const rows = script.lines.filter(c => picked.has(c.id));
  const clips = new Map(languages.map(locale => [locale,
    new Map(tracks[locale]?.clips.map(clip => [clip.id, clip]))]));
  const select = <T,>(values?: Partial<Record<string, T>>) => values &&
    Object.fromEntries(Object.entries(values).filter(([locale]) => clips.has(locale)));
  return rows.map(row => {
    const item = picked.get(row.id)!;
    const timing: CaptionCopy["timing"] = {};
    for (const locale of languages) {
      const entries = clips.get(locale)!;
      const clip = entries.get(row.id);
      const link = clip?.link ?? row.binding?.[locale];
      const owner = link?.kind === "voice" ? entries.get(link.id) : clip;
      const fallback = link?.kind === "free" ? link : item;
      timing[locale] = {
        start: clip?.captionStart ?? fallback.start, end: clip?.captionEnd ?? fallback.end,
        sound: link?.kind === "original" ? link : undefined,
        voice: owner?.take ? { id: owner.id, take: owner.take.id } : undefined,
      };
    }
    return structuredClone({
      key: item.key, timing, line: {
        scene: row.scene, text: select(row.text)!, style: row.style, styles: select(row.styles),
        translationStatus: select(row.translationStatus), removedCaption: select(row.removedCaption),
      },
    });
  });
}

/** Validate all locales before the media edit. A rejected paste never moves a recording. */
export function planCaptions(
  script: NarrationScript, tracks: Studio["tracks"], copies: CaptionCopy[], ids: Map<string, string>,
  time: number, mediaOffset: number | undefined, linkVoice: boolean,
) {
  if (!copies.length) return;
  if (script.trackLocks?.caption) return "trackMoveLocked";
  if (script.lines.length + copies.length > 2000) return "pasteCaptionLimit";
  const origins = new Map<string, number>();
  for (const { timing } of copies) for (const [locale, { start }] of Object.entries(timing))
    origins.set(locale, Math.min(origins.get(locale) ?? Infinity, start));
  const active = new Map([...origins.keys()].map(locale => [locale,
    new Map(tracks[locale]?.clips.map(c => [c.id, c]))]));
  const voices = new Map<string, { locale: string; clip: Timeline["clips"][number] }>();
  let cursor = script.lines.at(-1)?.end ?? 0;
  const lines: NarrationLine[] = [];
  for (const copy of copies) {
    const binding: NonNullable<NarrationLine["binding"]> = {};
    let duration = .05;
    for (const [locale, span] of Object.entries(copy.timing)) {
      const start = Math.max(0, span.start + (mediaOffset ?? time - origins.get(locale)!));
      const seconds = Math.max(.01, span.end - span.start);
      duration = Math.max(duration, seconds);
      const original = span.sound && ids.get("original:" + span.sound.id);
      if (original && span.sound) {
        binding[locale] = { ...structuredClone(span.sound), id: original };
      } else if (linkVoice && span.voice) {
        const clip = active.get(locale)?.get(span.voice.id);
        if (!clip?.take || clip.take.id !== span.voice.take) return "pasteStale";
        if (isTrackLocked(script.trackLocks, "audio", clip.lane ?? VOICE_LANE)) return "trackMoveLocked";
        voices.set(locale + "/" + clip.id, { locale, clip });
        binding[locale] = { kind: "voice", id: clip.id };
      } else {
        if (start + seconds > 86400) return "pasteCaptionLimit";
        binding[locale] = { kind: "free", start, end: start + seconds };
      }
    }
    // Keep the canonical script ordered. Output times live in each language's binding.
    const start = Math.max(cursor, time);
    cursor = start + duration;
    if (cursor > 86400) return "pasteCaptionLimit";
    lines.push({ ...structuredClone(copy.line), id: ids.get(copy.key)!, workflow: "picture", start, end: cursor, binding });
  }
  return (keys: Set<string>) => {
    for (const { locale, clip } of voices.values()) {
      const owner = script.lines.find(l => l.id === clip.id)!;
      if (!clip.absolute && clip.anchor !== owner.start) moveVoice(script, locale, clip, clip.anchor - owner.start);
    }
    script.lines.push(...lines);
    for (const line of lines) keys.add("caption:" + line.id);
  };
}
