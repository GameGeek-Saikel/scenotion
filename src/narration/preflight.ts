import { ids } from "../plugins/manifest.ts";
import { cutKey } from "./transitions.ts";
import { toFrame } from "./frames.ts";
import { numberMismatches, numberedCaptions } from "./translationChecks.ts";
import { coverFor, followsSource } from "./cover.ts";
import { videoLanguages } from "./model.ts";
import { storySpans } from "./storyboard.ts";
import type { Studio, Timeline } from "./timeline";

type Cue = Timeline["cues"][number];

function positions(items: Cue[]) {
  return {
    count: items.length,
    first: items.slice(0, 8).map(c => ({ id: c.lineId, start: c.start, end: c.end })),
  };
}

const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });

function readingLength(text: string) {
  // Plain Latin, BMP Han and punctuation have one code unit per non-space grapheme here.
  if (/^[\t\r\n\x20-\x7e\u00a0-\u00ff\u2010-\u2026\u3000-\u301f\u3400-\u9fff\uff01-\uff60]*$/u.test(text))
    return text.replace(/\s+/gu, "").length;
  let count = 0;
  for (const { segment } of graphemes.segment(text)) if (/\S/u.test(segment)) count++;
  return count;
}

/** Rank visible subtitle pages within one language without assuming a universal reading speed. */
export function captionPace(cues: readonly Cue[]) {
  const fastest: { id: string; start: number; end: number; characters: number; perSecond: number }[] = [];
  let total = 0;
  let duration = 0;
  for (const cue of cues) {
    const seconds = cue.end - cue.start;
    if (seconds <= 0) continue;
    const characters = readingLength(cue.text);
    if (!characters) continue;
    total += characters;
    duration += seconds;
    const rate = characters / seconds;
    if (fastest.length === 3 && rate <= fastest[2].perSecond) continue;
    fastest.push({ id: cue.lineId, start: cue.start, end: cue.end, characters, perSecond: rate });
    fastest.sort((a, b) => b.perSecond - a.perSecond);
    if (fastest.length > 3) fastest.pop();
  }
  return {
    average: duration > 0 ? +(total / duration).toFixed(1) : null,
    fastest: fastest.map(item => ({ ...item, perSecond: +item.perSecond.toFixed(1) })),
  };
}

/** Find audible picture-first takes extending past their line's allotted time on the resolved clock. */
export function voiceOverruns(track: Timeline, budgets: ReadonlyMap<string, number>, fps: number) {
  const first: { id: string; start: number; limit: number; end: number; extraFrames: number }[] = [];
  let count = 0;
  for (const clip of track.clips) {
    if (clip.workflow !== "picture" || !clip.take || clip.muted || clip.absolute) continue;
    const budget = budgets.get(clip.id);
    if (budget === undefined) continue;
    const limit = clip.anchor + budget;
    const extraFrames = toFrame(clip.end, fps) - toFrame(limit, fps);
    if (extraFrames < 1) continue;
    count++;
    if (first.length < 8) first.push({ id: clip.id, start: clip.start, limit, end: clip.end, extraFrames });
  }
  return { count, first };
}

function captions(track: Timeline) {
  // Splitting a multi-page cue can interleave its pages with a second line.
  const cues = track.captions && track.captionTrackVisible
    ? [...track.cues].sort((a, b) => a.start - b.start)
    : [];
  let end = -Infinity;
  const overlaps: Cue[] = [];
  const short: Cue[] = [];
  for (const cue of cues) {
    if (cue.start + .001 < end) overlaps.push(cue);
    if (cue.end - cue.start < .8 - 1e-6) short.push(cue);
    end = Math.max(end, cue.end);
  }
  return {
    captionCount: cues.length,
    readingPace: captionPace(cues),
    shortCaptions: positions(short),
    overlappingCaptions: positions(overlaps),
  };
}

/** Check the resolved transition after regional media selection and handle allocation. */
export function transitionLimits(track: Timeline, fps: number) {
  const first: { id: string; start: number; kind: string; preset: string; cut: number;
    requestedFrames: number; actualFrames: number; separateFades: boolean }[] = [];
  let count = 0;
  for (const transition of track.transitions) {
    const { kind, spec, cut, start, end, audio } = transition;
    const requestedFrames = toFrame(cut + spec.duration / 2, fps) - toFrame(cut - spec.duration / 2, fps);
    const actualFrames = toFrame(end, fps) - toFrame(start, fps);
    const separateFades = audio?.overlap === false;
    if (actualFrames >= requestedFrames && !separateFades) continue;
    count++;
    if (first.length < 8) first.push({ id: cutKey(transition),
      start, cut, kind, preset: spec.preset, requestedFrames, actualFrames, separateFades });
  }
  return { count, first };
}

/** Compare only shots that explicitly follow the board. Leave pinned reference markers alone. */
function shotOffsets(spans: ReturnType<typeof storySpans>, track: Timeline, fps: number) {
  const first: { id: string; start: number; nearest: number; clip: string; deltaFrames: number }[] = [];
  let count = 0;
  if (!spans.length || !track.video) return { count, first };
  const cuts = track.video
    .filter(c => !c.hidden && !c.clip.graphic && toFrame(c.end, fps) > toFrame(c.start, fps))
    .map(c => ({ start: c.start, clip: c.clip.id, frame: toFrame(c.start, fps) }))
    .sort((a, b) => a.frame - b.frame);
  if (!cuts.length) return { count, first };
  let index = 0;
  for (const { shot, start } of spans) {
    if (shot.marker !== "auto") continue;
    const planned = toFrame(start, fps);
    while (index + 1 < cuts.length &&
      Math.abs(cuts[index + 1].frame - planned) <= Math.abs(cuts[index].frame - planned)) index++;
    const cut = cuts[index];
    const deltaFrames = cut.frame - planned;
    if (!deltaFrames) continue;
    count++;
    if (first.length < 8) first.push({ id: shot.id, start, nearest: cut.start, clip: cut.clip, deltaFrames });
  }
  return { count, first };
}

/** Compare full project cuts on their output clocks. Findings are advisory. */
export function projectPreflight({ script, tracks, videos, plugins }: Studio, outputFps?: number) {
  const settings = script.settings;
  const fps = outputFps ?? settings?.exportFps ?? settings?.fps ?? 30;
  const languages = videoLanguages(settings);
  const source = settings?.sourceLanguage ?? languages[0];
  const enabled = (id: string) => !plugins || plugins.enabled.includes(id);
  const spans = enabled(ids.storyboard) ? storySpans(script.storyboard) : [];
  const planned = spans.at(-1)?.end;
  const numbers = numberedCaptions(languages.length > 1 && enabled(ids.cliff) && enabled(ids.video)
    ? tracks[source] : undefined);
  const offline = videos.filter(asset => asset.offline).map(asset => asset.file);
  const missing = plugins?.missing ?? [];
  const budgets = new Map(script.lines.map(line => [line.id, line.end - line.start]));
  const cuts = languages.map(locale => {
    const track = tracks[locale];
    const seconds = Math.max(track.pictureEnd, track.audioEnd);
    const drift = (expected: number | undefined) => expected === undefined || !track.video ? undefined :
      Math.round((track.pictureEnd - expected) * fps);
    const warnings = track.clips.filter(clip => clip.warnings.length);
    return {
      locale, seconds, pictureEnd: track.pictureEnd, audioEnd: track.audioEnd,
      sourceDeltaFrames: drift(tracks[source]?.pictureEnd), storyboardDeltaFrames: drift(planned),
      audioTailFrames: track.video ? Math.max(0, Math.round((track.audioEnd - track.pictureEnd) * fps)) : undefined,
      ...captions(track),
      voiceOverruns: voiceOverruns(track, budgets, fps),
      shotOffsets: shotOffsets(spans, track, fps),
      transitionLimits: enabled(ids.effects) ? transitionLimits(track, fps) : { count: 0, first: [] },
      numberMismatches: numberMismatches(numbers, locale !== source ? track : undefined),
      lineWarnings: warnings.length,
      firstWarnings: warnings.slice(0, 8).map(c => ({ id: c.id, start: c.start, warnings: c.warnings })),
      coverOptionsKey: enabled(ids.cover) ? followsSource(script, locale) ? source : locale : undefined,
      covers: enabled(ids.cover) ? coverFor(script, locale)?.outputs ?? [] : [],
    };
  });
  return { source, fps, planned, missing, offline, cuts };
}
