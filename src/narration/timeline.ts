import { localizedMedia } from "./localizedMedia.ts";
import { resolveTransitions, type TransitionPreset } from "./transitions.ts";
import { builtInTransitions } from "../plugins/effects.ts";
import type { CaptionLink, NarrationLocale, NarrationScript, TakeManifest } from "./model.ts";
import { wrapCue } from "./captions.ts";
import { routeAudio } from "./lanes.ts";
import { arrange, clipDuration, originalCaptionSpan } from "./video.ts";

export { videoLocales as languages } from "./model.ts";
export type Cue = { start: number; end: number; text: string; lineId: string };
type Span = { start: number; end: number };
export type Warp = { from: number; to: number; start: number; end: number };

export function timeline(
  script: NarrationScript, manifest: TakeManifest, desiredStarts?: ReadonlyMap<string, number>,
  assets: VideoAsset[] = [], presets: readonly TransitionPreset[] = builtInTransitions,
) {
  const { locale, lines } = manifest;
  script = localizedMedia(script, locale);
  const defaultWorkflow = script.settings?.workflows?.[locale] ?? script.workflow ?? "script";
  const captions = script.captions?.[locale] ?? locale === "zh-CN";
  const cues: Cue[] = [];
  const mediaCount = Math.max(
    1,
    script.videoTracks?.length ?? 0,
    ...(script.video ?? []).map((c) => (c.lane ?? 0) + 1),
  );
  const clocks: Warp[][] = Array.from({ length: mediaCount }, () => []);
  const warps = clocks[0];
  let shift = 0;
  let previousEnd = 0;
  const sources = script.originals ?? [];
  const sequence = script.video && arrange(script.video);
  const motionLanes = clocks.map(() => [] as Span[]);
  for (const item of sequence ?? [])
    if (!item.clip.graphic && !item.clip.source.endsWith(".mp4")) motionLanes[item.clip.lane ?? 0].push(item);
  const rawTakes = new Map(
    script.lines.map((line) => [
      line.id, lines[line.id]?.takes.find((t) => t.active && t.id !== line.removedTake?.[locale]),
    ]),
  );
  const originalById = new Map(sources.map((a) => [a.id, a]));
  const borrowed = new Set(
    script.lines.flatMap((line) => {
      const link = line.binding?.[locale];
      return link?.kind === "voice" && link.id !== line.id ? [link.id] : [];
    }),
  );
  const voices = script.lines.map((line) => {
    const take = rawTakes.get(line.id);
    const text = line.text[locale]?.trim() ?? "";
    const workflow = line.workflow ?? defaultWorkflow;
    const binding = line.binding?.[locale];
    const mode = "speech";
    const timing = line.timing?.[locale];
    const scale = timing?.scale ?? 1;
    const budget = line.end - line.start;
    const duration = take
      ? (take.trimEnd - take.trimStart) * scale
      : (line.timing?.[locale]?.duration ?? budget * scale);
    const anchor = line.start + shift;
    // Existing recordings in voice-first mode stay on the output clock.
    const absolute = !!take && (workflow === "voice" || borrowed.has(line.id));
    const base = (absolute ? line.start : anchor) + (take ? take.offset + take.trimStart : 0);
    // A group drag specifies output times. Earlier lines can already have shifted this anchor.
    const desired = desiredStarts?.get(line.id);
    const offset = desired === undefined ? timing?.offset ?? 0 : desired - base;
    const start = base + offset;
    const end = start + duration;
    const warnings: string[] = [];
    if (!text) warnings.push("missing-text");
    if (!take) warnings.push("missing-voice");
    if (take?.scriptText !== undefined && take.scriptText !== text)
      warnings.push("stale-voice");
    if (start < -0.0001 || start < previousEnd - 0.0001) warnings.push("overlap");
    // Picture-first takes follow the cut without stretching motion in any lane.
    if (workflow !== "picture" && !(borrowed.has(line.id) && !text)) {
      const original = binding?.kind === "original" ? originalById.get(binding.id) : undefined;
      const linkedTake = binding?.kind === "voice" ? rawTakes.get(binding.id) : undefined;
      let goal = workflow === "voice" && !take ? anchor + budget : end;
      if (original && binding?.kind === "original") {
        const left = Math.max(original.in, binding.range?.in ?? original.in);
        const right = Math.min(original.out, binding.range?.out ?? original.out);
        goal =
          (workflow === "voice"
            ? original.start + (left - original.in) / original.speed
            : anchor) +
          Math.max(0, right - left) / original.speed;
      } else if (linkedTake && binding?.kind === "voice" && binding.id !== line.id) {
        const voice = script.lines.find((l) => l.id === binding.id)!;
        const timing = voice.timing?.[locale];
        goal =
          (workflow === "voice"
            ? voice.start + (timing?.offset ?? 0) + linkedTake.offset + linkedTake.trimStart
            : anchor) +
          (linkedTake.trimEnd - linkedTake.trimStart) * (timing?.scale ?? 1);
      } else if (binding?.kind === "free") {
        goal = anchor + binding.end - binding.start;
      }
      // Only animation time may absorb a timing change. Gaps and camera footage run 1:1.
      for (let lane = 0; lane < mediaCount; lane++) {
        const clock = clocks[lane];
        const last = clock.at(-1);
        let delta = last ? last.end - last.to : 0;
        const intervals = sequence
          ? motionLanes[lane]
              .filter((i) => i.start < line.end && i.end > line.start)
              .map((i) => ({
                from: Math.max(line.start, i.start),
                to: Math.min(line.end, i.end),
              }))
          : [{ from: line.start, to: line.end }];
        const available = intervals.reduce((sum, i) => sum + i.to - i.from, 0);
        const change = Math.max(Math.min(available, 0.04) - available, goal - anchor - budget);
        for (const { from, to } of intervals) {
          const start = from + delta;
          delta += (change * (to - from)) / available;
          clock.push({ from, to, start, end: to + delta });
        }
        if (lane === 0) shift = delta;
      }
    }
    previousEnd = Math.max(previousEnd, end);
    return {
      id: line.id,
      mode,
      workflow,
      anchor,
      absolute,
      start,
      end,
      scale,
      offset,
      take,
      text,
      warnings,
    };
  });
  // Resolve links after computing every voice so a caption can target a later line.
  const voiceById = new Map(voices.map((v) => [v.id, v]));
  const captionsAndTakes = voices.map((clip, index) => {
    const captionRemoved = !!script.lines[index].removedCaption?.[locale] && !clip.text;
    const link: CaptionLink | undefined = captionRemoved
      ? undefined
      : script.lines[index].binding?.[locale] ?? (clip.take ? { kind: "voice", id: clip.id } : undefined);
    const voice = link?.kind === "voice" ? voiceById.get(link.id) : undefined;
    const original = link?.kind === "original" ? originalById.get(link.id) : undefined;
    const take = voice?.take;
    const { text } = clip;
    const scale = voice?.scale ?? 1;
    let { start, end } = clip;
    if (link?.kind === "free") ({ start, end } = link);
    if (voice && take) ({ start, end } = voice);
    if (original && link?.kind === "original") ({ start, end } = originalCaptionSpan(original, link.range));
    const linked = !!(take || original);
    const add = (left: number, right: number, value: string) => {
      left = Math.max(0, left);
      if (right - left >= 0.001 && value)
        cues.push({ lineId: clip.id, start: left, end: right, text: value });
    };
    const phrases = text.split(/\r?\n/);
    if (
      voice === clip &&
      !script.lines[index].binding?.[locale] &&
      take?.transcript?.length === phrases.length
    ) {
      for (const [i, part] of take.transcript.entries()) {
        add(
          Math.max(start, start + (part.start - take.trimStart) * scale),
          Math.min(end, start + (part.end - take.trimStart) * scale),
          phrases[i].trim(),
        );
      }
    } else {
      add(start, end, text);
    }
    return {
      ...clip,
      captionRemoved,
      captionStart: start,
      captionEnd: end,
      link: linked ? link : undefined,
      warnings: linked ? clip.warnings.filter((w) => w !== "missing-voice") : clip.warnings,
    };
  });
  const { clips, originals, audioCount } = routeAudio(script, captionsAndTakes);
  // Preserve existing takes and their caption timing when the narration track is closed.
  const narration = script.narration?.[locale] ?? clips.some((clip) => clip.take);
  if (!narration) for (const clip of clips) clip.muted = true;
  cues.sort((a, b) => a.start - b.start);
  const video = sequence?.map((item) => ({
    ...item,
    hidden: !!script.videoTracks?.[item.clip.lane ?? 0]?.disabled,
    start: outputTime(clocks[item.clip.lane ?? 0], item.start),
    end: outputTime(clocks[item.clip.lane ?? 0], item.end),
  }));
  const pictureEnd = Math.max(0, ...(video ?? []).map((i) => i.end));
  const audioEnd = Math.max(
    0,
    ...clips.map((c) => (c.take && !c.muted ? c.end : 0)),
    ...originals.map((c) => (c.muted ? 0 : c.start + clipDuration(c))),
  );
  // Studio already carries these dictionaries once, independent of track count.
  const settings = script.settings && { ...script.settings };
  if (settings) {
    delete settings.uiMessages;
    delete settings.regions;
  }
  return {
    locale,
    clipGroups: script.clipGroups,
    settings,
    master: script.master,
    videoMaster: script.videoMaster,
    timelineGrade: script.timelineGrade,
    videoTracks: script.videoTracks,
    audioTracks: script.audioTracks,
    voiceTrack: script.voiceTrack,
    narration,
    captions,
    captionTrackVisible: script.captionTrackVisible?.[locale] ?? true,
    clips,
    videoCount: mediaCount,
    implicitScenes: script.implicitScenes,
    audioCount,
    clocks,
    warps,
    cues: cues.flatMap((c) => wrapCue(c, script.settings)),
    video,
    originals,
    transitions: resolveTransitions(script.transitions, locale, { video, originals, clips }, assets, presets),
    pictureEnd,
    audioEnd,
  };
}

export type Timeline = ReturnType<typeof timeline>;
export type VideoAsset = {
  locale?: string;
  colorTags?: string;
  primaries?: string;
  transfer?: string;
  colorMatrix?: string;
  direct?: boolean;
  originalPath?: string;
  collected?: string;
  offline?: boolean;
  fps?: number;
  file: string;
  name: string;
  duration: number;
  audio: boolean;
  audioDuration?: number;
  audioOnly?: boolean;
  width?: number;
  height?: number;
  streams?: { duration: number; title?: string; language?: string }[];
};
export type Studio = {
  plugins?: { enabled: string[]; motionPlugins?: string[]; missing: string[]; signature: string;
    transitionPlugins?: { id: string; kind: "audio" | "video"; language: string }[] };
  /** Editor-only flag until the first save materializes the base scene clips. */
  resolvedBase?: boolean;
  library?: {
    name: string;
    entry: import("./sample").ProjectEntry;
    folder: string;
    exportFolder: string;
  };
  delivery?: import("./delivery").Delivery;
  script: NarrationScript;
  revision: string;
  tracks: Record<NarrationLocale, Timeline>;
  takes: Record<NarrationLocale, TakeManifest["lines"]>;
  footage?: { file: string; duration: number };
  videos: VideoAsset[];
};

// The animation clock advances at the original rate between spoken intervals.
export function sourceTime(warps: Warp[], time: number): number {
  let shift = 0;
  for (const w of warps) {
    if (time < w.start) break;
    if (time < w.end) return w.from + ((time - w.start) * (w.to - w.from)) / (w.end - w.start);
    shift = w.end - w.to;
  }
  return time - shift;
}

export function outputTime(warps: Warp[], time: number): number {
  return sourceTime(
    warps.map((w) => ({ from: w.start, to: w.end, start: w.from, end: w.to })),
    time,
  );
}

export function subtitles(cues: Cue[], format: "srt" | "vtt") {
  const pad = (v: number, n = 2) => String(v).padStart(n, "0");
  const timestamp = (value: number) => {
    const ms = Math.round(value * 1000);
    return (
      [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
        .map((v) => pad(v))
        .join(":") +
      (format === "srt" ? "," : ".") +
      pad(ms % 1000, 3)
    );
  };
  return (
    (format === "vtt" ? "WEBVTT\n\n" : "") +
    cues
      .map(
        (cue, i) =>
          [
            String(i + 1),
            timestamp(cue.start) + " --> " + timestamp(cue.end),
            cue.text.trim().replace(/\r?\n\s*\n/g, "\n"),
          ].join("\n") + "\n",
      )
      .join("\n")
  );
}
