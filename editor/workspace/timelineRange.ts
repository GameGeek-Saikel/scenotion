import { toFrame } from "../../src/narration/frames";
import { markerTime, type TimelineMarker } from "../../src/narration/model";

export type Range = { start: number; end: number };
export type Marks = Partial<Range>;
export type MarkCommand = "markIn" | "markOut" | "clearIn" | "clearOut" | "clearRange";

// Keep seconds across frame-rate changes. The out point includes the visible frame,
// while the renderer expects an exclusive end time.
export function changeMarks(marks: Marks, command: MarkCommand, frame: number, fps: number, duration: number): Marks {
  const here = Math.min(Math.max(0, toFrame(duration, fps) - 1), Math.max(0, frame));
  const start = here / fps;
  const end = Math.min(duration, (here + 1) / fps);
  switch (command) {
    case "clearIn": return { end: marks.end };
    case "clearOut": return { start: marks.start };
    case "clearRange": return {};
    case "markIn": return { start, end: marks.end !== undefined && marks.end > start ? marks.end : undefined };
    case "markOut": return { end, start: marks.start !== undefined && marks.start < end ? marks.start : undefined };
  }
}

// Dragging a handle keeps the opposite edge fixed, even when the pointer crosses it.
export function moveEdge(marks: Marks, edge: "start" | "end", frame: number, fps: number, duration: number): Marks {
  if (edge === "start") {
    const last = toFrame(Math.min(marks.end ?? duration, duration), fps) - 1;
    return changeMarks(marks, "markIn", Math.min(frame, last), fps, duration);
  }
  const first = toFrame(marks.start ?? 0, fps);
  return changeMarks(marks, "markOut", Math.max(frame, first), fps, duration);
}

export function effectiveRange(marks: Marks, duration: number): Range | undefined {
  if (marks.start === undefined && marks.end === undefined) return;
  const start = Math.max(0, marks.start ?? 0);
  const end = Math.min(duration, marks.end ?? duration);
  if (end > start) return { start, end };
}

export function markerDestination(markers: readonly (TimelineMarker | number)[], frame: number,
                                  fps: number, last: number, forward: boolean) {
  let next: number | undefined;
  for (const marker of markers) {
    const at = Math.round(markerTime(marker) * fps);
    if (at < 0 || at > last || (forward ? at <= frame : at >= frame)) continue;
    if (next === undefined || (forward ? at < next : at > next)) next = at;
  }
  return next;
}

export type TimedClip = Range & { clip: { lane?: number }; hidden?: boolean };

export function clipAt(clips: readonly TimedClip[], frame: number, fps: number) {
  let active: typeof clips[number] | undefined;
  for (const clip of clips) {
    if (clip.hidden || frame < toFrame(clip.start, fps) || frame >= toFrame(clip.end, fps)) continue;
    if (!active || (clip.clip.lane ?? 0) > (active.clip.lane ?? 0)) active = clip;
  }
  return active && { start: active.start, end: active.end };
}
