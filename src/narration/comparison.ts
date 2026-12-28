import type { Timeline } from "./timeline";
import type { NarrationScript } from "./model";
import { moveVoice, setCaption } from "./links";

/** Transfer the edit distance, preserving each translation's original duration and offset. */
export function linkLineTiming(before: NarrationScript, edited: NarrationScript, source: Timeline, target: Timeline) {
  const from = source.locale, to = target.locale;
  const rows = new Map(edited.lines.map(row => [row.id, row]));
  const others = new Map(target.clips.map(clip => [clip.id, clip]));
  for (const [index, line] of before.lines.entries()) {
    const row = rows.get(line.id);
    const clip = source.clips[index], other = others.get(line.id);
    if (!row || !clip || !other || clip.captionRemoved || other.captionRemoved) continue;
    const timing = row.timing?.[from], old = line.timing?.[from];
    const binding = row.binding?.[from], prior = line.binding?.[from];
    const duration = clip.captionEnd - clip.captionStart;
    let delta = 0, resize = 0;
    if (binding?.kind === "free" && prior?.kind === "free") {
      delta = binding.start - prior.start;
      resize = binding.end - binding.start - duration;
    }
    if (timing && (timing.offset !== old?.offset || timing.duration !== old?.duration)) {
      const move = timing.offset - clip.offset;
      if (clip.take) {
        if (other.take && move) moveVoice(edited, to, other, Math.max(-other.start, move));
        if (binding || other.take) continue;
      }
      delta = move;
      resize = (timing.duration ?? duration) - duration;
    }
    if (Math.abs(delta) + Math.abs(resize) < 1e-6 || other.link?.kind === "original") continue;
    setCaption(edited, target, other, Math.max(0, other.captionStart + delta),
      Math.max(0.01, other.captionEnd - other.captionStart + resize));
  }
}

type Point = { left: number; right: number };
type Span = { start: number; end: number };

/** Share the same anchors in both directions so changing the audible side preserves the shot. */
export function alignTimelines(left: Timeline, right: Timeline) {
  const cuts: Point[] = [], cues: Point[] = [];
  function pair(list: Point[], a: Span, b: Span) {
    list.push({ left: a.start, right: b.start }, { left: a.end, right: b.end });
  }
  const pictures = new Map(right.video?.map(item => [item.clip.id, item]));
  const manual = new Map<string, string>();
  const common = new Set(left.video?.map(item => item.clip.id));
  for (const group of left.clipGroups ?? []) {
    const ids = group.filter(k => k.startsWith("video:")).map(k => k.slice(6));
    const uniqueLeft = ids.filter(id => common.has(id) && !pictures.has(id));
    const uniqueRight = ids.filter(id => pictures.has(id) && !common.has(id));
    uniqueLeft.forEach((id, i) => { if (uniqueRight[i]) manual.set(id, uniqueRight[i]); });
  }
  for (const item of left.video ?? []) {
    const other = pictures.get(manual.get(item.clip.id) ?? item.clip.id);
    if (other && !item.clip.lane && !other.clip.lane) pair(cuts, item, other);
  }
  const lines = new Map(right.clips.map(line => [line.id, line]));
  for (const line of left.clips) {
    const other = lines.get(line.id);
    if (!other) continue;
    if (line.take && other.take && left.narration && right.narration) pair(cues, line, other);
    else if (!line.captionRemoved && !other.captionRemoved) {
      pair(cues, { start: line.captionStart, end: line.captionEnd },
        { start: other.captionStart, end: other.captionEnd });
    }
  }
  const end = (track: Timeline) => Math.max(track.pictureEnd, track.audioEnd);
  const bounds = { left: end(left), right: end(right) };
  const points: Point[] = [{ left: 0, right: 0 }];
  const order = (a: Point, b: Point) => a.left - b.left || a.right - b.right;
  const follows = (a: Point, b: Point) => b.left > a.left && b.right > a.right;
  // Keep cuts fixed. Ignore overlapping or reordered cues that would reverse playback.
  const ordered = cues.sort(order);
  let i = 0;
  for (const cut of [...cuts.sort(order), bounds]) {
    if (!follows(points.at(-1)!, cut)) continue;
    while (i < ordered.length && ordered[i].left <= cut.left) {
      const cue = ordered[i++];
      if (follows(points.at(-1)!, cue) && follows(cue, cut)) points.push(cue);
    }
    points.push(cut);
  }
  for (; i < ordered.length; i++) {
    if (!bounds.left && !bounds.right && follows(points.at(-1)!, ordered[i])) points.push(ordered[i]);
  }

  return (from: string, time: number) => {
    const a = from === left.locale ? "left" : "right";
    const b = a === "left" ? "right" : "left";
    let low = 0, high = points.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (points[mid][a] <= time) low = mid;
      else high = mid;
    }
    const start = points[low], stop = points[high];
    const rate = stop ? (stop[b] - start[b]) / (stop[a] - start[a]) : 1;
    const mapped = start[b] + (time - start[a]) * rate;
    return Math.max(0, Math.min(bounds[b] || Infinity, mapped));
  };
}
