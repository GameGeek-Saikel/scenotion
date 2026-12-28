import type { NarrationScript } from "./model";
import { storySpans } from "./storyboard.ts";

export type Chapter = { time: number; title: string };
export type ChapterSource = "markers" | "storyboard" | Chapter[];

export function chapterContainer(container: string) {
  return container === "mp4" || container === "mov" || container === "mkv";
}

/** Use only public titles. Never export notes, dialogue or internal identifiers. */
export function chapterStarts(script: NarrationScript, source: ChapterSource) {
  const chapters: Chapter[] = [];
  if (source === "storyboard") {
    for (const { shot, start } of storySpans(script.storyboard)) {
      if (shot.scene && shot.marker !== undefined)
        chapters.push({ time: shot.marker === "auto" ? start : shot.marker, title: shot.scene });
    }
  } else if (source === "markers") {
    for (const marker of script.markers ?? []) {
      if (typeof marker === "object" && marker.name) chapters.push({ time: marker.time, title: marker.name });
    }
  } else {
    chapters.push(...source);
  }
  const titles = new Map<number, Set<string>>();
  for (const { time, title } of chapters) {
    const name = title.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
    if (!name) continue;
    const ms = Math.round(time * 1000);
    const names = titles.get(ms) ?? new Set();
    names.add(name);
    titles.set(ms, names);
  }
  return [...titles].sort(([a], [b]) => a - b)
    .map(([ms, names]) => ({ time: ms / 1000, title: [...names].join(" · ") }));
}

/** A range inherits the chapter under its first frame, on a local millisecond clock. */
export function chapterIntervals(starts: Chapter[], start: number, duration: number) {
  const last = Math.round(duration * 1000);
  if (last <= 0) return [];
  const points: { from: number; title: string }[] = [];
  for (const { time, title } of starts) {
    const from = Math.round((time - start) * 1000);
    if (from >= last) break;
    if (from <= 0) points[0] = { from: 0, title };
    else points.push({ from, title });
  }
  // A QuickTime chapter track starts at zero. Keep an untitled lead-in until the first marker.
  if (points[0]?.from > 0) points.unshift({ from: 0, title: "" });
  return points.map(({ from, title }, i) => ({ from, to: points[i + 1]?.from ?? last, title }));
}

export function chapterMetadata(intervals: ReturnType<typeof chapterIntervals>) {
  const text = [";FFMETADATA1"];
  for (const { from, to, title } of intervals) {
    text.push("[CHAPTER]", "TIMEBASE=1/1000", "START=" + from, "END=" + to,
      "title=" + title.replace(/([\\;=#])/g, "\\$1"));
  }
  return text.join("\n") + "\n";
}
