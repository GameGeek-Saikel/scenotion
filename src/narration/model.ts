import { parse, stringify } from "bcp-47";
import type { Original, VideoClip } from "./video";
import type { VideoTransform } from "./videoTracks";

export const videoLocales = [
  "zh-CN",
  "en-US",
  "ru-RU",
  "fr-FR",
  "de-DE",
  "es-ES",
  "ja-JP",
  "ko-KR",
  "ar-SA",
  "pt-BR",
  "it-IT",
] as const;
export type NarrationLocale = string;
const languageNames: Partial<Record<NarrationLocale, string>> = {
  "zh-CN": "中文",
  "en-US": "English",
  "ru-RU": "Русский",
  "fr-FR": "Français",
  "de-DE": "Deutsch",
  "es-ES": "Español",
  "ja-JP": "日本語",
  "ko-KR": "한국어",
  "ar-SA": "العربية",
  "pt-BR": "Português",
  "it-IT": "Italiano",
};
export function languageName(tag: NarrationLocale) {
  if (Object.prototype.hasOwnProperty.call(languageNames, tag)) return languageNames[tag]!;
  try {
    return new Intl.DisplayNames([tag], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export function normalizeLanguageTag(value: unknown): NarrationLocale | undefined {
  if (typeof value !== "string") return;
  const tag = value.trim();
  if (tag.length > 255 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(tag)) return;
  let invalid = false;
  const parsed = parse(tag, { normalize: false, onmessage: () => { invalid = true; } });
  if (parsed && !invalid) return stringify(parsed);
}

export function localeFolder(tag: NarrationLocale) {
  return /^(con|prn|aux|nul)$/i.test(tag) ? "locale-" + tag : tag;
}
export const videoLanguages = (settings?: {
  languages?: NarrationLocale[];
}): NarrationLocale[] => settings?.languages ?? ["zh-CN", "en-US"];
export type Workflow = "script" | "voice" | "picture";
export type SceneTiming = "fixed" | "speech";
export type Localized<T> = Partial<Record<NarrationLocale, T>>;

export const captionFonts = [
  "Microsoft YaHei",
  "SimHei",
  "SimSun",
  "KaiTi",
  "Noto Sans CJK SC",
  "Segoe UI",
  "Arial",
  "Georgia",
  "Consolas",
] as const;
export type CaptionStyle = {
  font: (typeof captionFonts)[number];
  size: number;
  color: string;
  outline: number;
  outlineColor: string;
  background: string;
  backgroundOpacity: number;
  bottom: number;
};
export const defaultCaptionStyle: CaptionStyle = {
  font: "Microsoft YaHei",
  size: 47,
  color: "#ffffff",
  outline: 0,
  outlineColor: "#000000",
  background: "#080a0e",
  backgroundOpacity: 82,
  bottom: 7,
};

export type CaptionLink =
  | { kind: "free"; start: number; end: number }
  | { kind: "voice"; id: string }
  | { kind: "original"; id: string; range?: { in: number; out: number } };

export const translationStates = ["initial", "translated", "reviewed", "final"] as const;
export type TranslationState = (typeof translationStates)[number];

export type NarrationLine = {
  translationStatus?: Localized<TranslationState>;
  style?: Partial<CaptionStyle>;
  styles?: Localized<Partial<CaptionStyle>>;
  audioLane?: number;
  workflow?: Workflow;
  binding?: Localized<CaptionLink>;
  id: string;
  scene: string;
  start: number;
  end: number;
  text: Localized<string>;
  removedCaption?: Localized<boolean>;
  removedTake?: Localized<string>;
  timing?: Localized<{ offset: number; scale: number; duration?: number; audioLane?: number }>;
};

/** A text edit invalidates approval of that translation. A source edit affects every translation. */
export function setCaptionText(
  line: NarrationLine, locale: string, value: string, source: string, status?: TranslationState,
) {
  if (line.text[locale] !== value) {
    if (locale === source) delete line.translationStatus;
    else if (line.translationStatus) delete line.translationStatus[locale];
  }
  line.text[locale] = value;
  if (value && line.removedCaption) delete line.removedCaption[locale];
  if (status && locale !== source) (line.translationStatus ??= {})[locale] = status;
}

export function captionSource(script: Pick<NarrationScript, "settings">) {
  return script.settings?.sourceLanguage ?? videoLanguages(script.settings)[0];
}

export type TrackSettings = { name?: string; disabled?: boolean; transform?: VideoTransform };
export type TrackKind = "video" | "audio" | "caption";
export type TrackLocks = {
  video?: number[];
  audio?: number[];
  caption?: boolean;
};

export function isTrackLocked(locks: TrackLocks | undefined, kind: TrackKind, lane = 0) {
  return kind === "video" || kind === "audio" ? !!locks?.[kind]?.includes(lane) : !!locks?.[kind];
}
export type TimelineMarker = {
  time: number;
  duration?: number;
  name?: string;
  notes?: string;
  keywords?: string[];
  color?: string;
};

export function markerTime(marker: number | TimelineMarker): number {
  return typeof marker === "number" ? marker : marker.time;
}

export type LanguageCut = {
  video?: VideoClip[];
  originals?: Original[];
  transitions?: import("./transitions").Transition[];
};

export type NarrationScript = {
  mediaLocales?: Record<string, string>;
  languageCuts?: Record<string, LanguageCut>;
  clipGroups?: string[][];
  motionScenes?: Record<string, import("../motion/schema").ProjectMotion>;
  transitions?: import("./transitions").Transition[];
  storyboard?: import("./storyboard").Storyboard;
  covers?: import("./cover").Covers;
  trackLocks?: TrackLocks;
  settings?: import("./projectSettings").ProjectSettings;
  markers?: (number | TimelineMarker)[];
  voiceTrack?: import("./audioModel").AudioTrack;
  audioTracks?: import("./audioModel").AudioTrack[];
  master?: import("./audioModel").Channel;
  videoMaster?: VideoTransform;
  timelineGrade?: import("./grading").ColorNode[];
  gradeStills?: import("./grading").GradeStill[];
  recentLuts?: import("./grading").CustomLook[];
  videoTracks?: TrackSettings[];
  version: number;
  project: string;
  workflow?: Workflow;
  lines: NarrationLine[];
  scenes?: Record<string, SceneTiming>;
  captions?: Localized<boolean>;
  narration?: Localized<boolean>;
  captionTrackVisible?: Localized<boolean>;
  /** The source project supplies the base scenes until their durations are measured. */
  implicitScenes?: boolean;
  video?: VideoClip[];
  originals?: Original[];
};

export type VoiceTake = {
  id: string;
  lineId: string;
  locale: NarrationLocale;
  file: string;
  mimeType: string;
  duration: number;
  size: number;
  createdAt: string;
  offset: number;
  trimStart: number;
  trimEnd: number;
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
  active: boolean;
  scriptText?: string;
  transcript?: { start: number; end: number; text: string }[];
};

export type VoiceTakePatch = Partial<
  Pick<
    VoiceTake,
    "offset" | "trimStart" | "trimEnd" | "gainDb" | "fadeIn" | "fadeOut" | "active"
  >
>;

export type TakeLineState = {
  takes: VoiceTake[];
};

export type TakeManifest = {
  version: number;
  project: string;
  locale: NarrationLocale;
  lines: Record<string, TakeLineState>;
};

export function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "project";
}

export function isSafeId(value: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,95}$/.test(value) && !(value in Object.prototype);
}

export function isNarrationLocale(value: unknown): value is NarrationLocale {
  return typeof value === "string" && normalizeLanguageTag(value) === value;
}

export function clampNumber(
  value: number,
  min: number,
  max: number,
  fallback: number = min,
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function normalizeTakePatch(take: VoiceTake, patch: VoiceTakePatch): VoiceTake {
  const duration = Math.max(0, take.duration);
  const trimStart = clampNumber(patch.trimStart ?? take.trimStart, 0, duration, 0);
  const trimEnd = clampNumber(patch.trimEnd ?? take.trimEnd, trimStart, duration, duration);
  return {
    ...take,
    offset: clampNumber(patch.offset ?? take.offset, -60, 60, 0),
    trimStart,
    trimEnd,
    gainDb: clampNumber(patch.gainDb ?? take.gainDb, -60, 24, 0),
    fadeIn: clampNumber(patch.fadeIn ?? take.fadeIn, 0, Math.max(0, trimEnd - trimStart), 0),
    fadeOut: clampNumber(patch.fadeOut ?? take.fadeOut, 0, Math.max(0, trimEnd - trimStart), 0),
    active: patch.active ?? take.active,
  };
}

export function defaultTakeManifest(project: string, locale: NarrationLocale): TakeManifest {
  return { version: 1, project, locale, lines: {} };
}
