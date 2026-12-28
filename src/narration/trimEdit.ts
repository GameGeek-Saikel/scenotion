import { clipItems, clipsLocked, type Item } from "./clipSelection";
import { sourceTime, outputTime, type Timeline } from "./timeline";
import type { NarrationScript } from "./model";
import { minStoredLength, type LengthOf, type Original, type VideoClip } from "./video";

export type TrimMode = "roll" | "slip" | "slide";
type Edge = "in" | "out";
type Role = "before" | "after" | "center" | "slip";
type Part = { item: Item; clip: VideoClip | Original; role: Role };
export type TrimPart = Part & { start: number; end: number; input: number; output: number };
export type TrimPreview = { frames: number; limited: boolean; parts: TrimPart[] };
const epsilon = 1e-6;
const audio = (item: Item) => item.key.startsWith("original:");
const movesIn = (role: Role) => role === "after" || role === "slip";
const movesOut = (role: Role) => role === "before" || role === "slip";
const movesStart = (role: Role) => role === "after" || role === "center";

/** Resolve neighbors and shared source limits once at pointer down. All streams
 * use the same frame delta, including streams with a different speed or offset. */
export function prepareTrim(
  script: NarrationScript, track: Timeline, video: VideoClip[], key: string,
  mode: TrimMode, edge: Edge, fps: number, lengthOf: LengthOf,
) {
  const items = clipItems(track, video).filter(item => /^(video|original):/.test(item.key));
  const picked = items.find(item => item.key === key);
  const anchor = picked?.link ? items.find(item => item.key === picked.link) : picked;
  if (!anchor) return "trimNeighbors";
  const row = items.filter(item => item.lane === anchor.lane && audio(item) === audio(anchor))
    .sort((a, b) => a.start - b.start);
  const index = row.indexOf(anchor);
  const roles = new Map<string, Role>();
  if (mode === "slip") roles.set(anchor.key, "slip");
  else {
    const left = mode === "slide" || edge === "in" ? index - 1 : index;
    const right = mode === "slide" || edge === "out" ? index + 1 : index;
    if (!row[left] || !row[right]) return "trimNeighbors";
    for (let i = left; i < right; i++)
      if (Math.abs(row[i].end - row[i + 1].start) > epsilon) return "trimNeighbors";
    roles.set(row[left].key, "before");
    if (mode === "slide") roles.set(anchor.key, "center");
    roles.set(row[right].key, "after");
  }
  // A linked sound is edited via its picture, never through an unrelated audio neighbor.
  if (audio(anchor) && row.some(c => roles.has(c.key) && c.link)) return "trimNeighbors";
  const sources = new Map<string, VideoClip | Original>();
  for (const clip of video) sources.set("video:" + clip.id, clip);
  for (const clip of script.originals ?? []) sources.set("original:" + clip.id, clip);
  const parts: Part[] = [];
  for (const item of items) {
    const role = roles.get(item.link || item.key);
    if (role) parts.push({ item, role, clip: sources.get(item.key)! });
  }
  const keys = new Set(parts.map(p => p.item.key));
  if (clipsLocked(script, items, keys) || (script.trackLocks?.caption && script.lines.some(line =>
      Object.values(line.binding ?? {}).some(link => link?.kind === "original" && keys.has("original:" + link.id)))))
    return "trackMoveLocked";

  const clock = audio(anchor) ? [] : track.clocks[anchor.lane] ?? [];
  const pivot = mode === "roll" && edge === "out" ? anchor.end : anchor.start;
  const base = sourceTime(clock, pivot);
  let low = -Infinity, high = Infinity;
  for (const { clip, role, item } of parts) {
    const min = Math.min((clip.out - clip.in) / clip.speed, Math.max(minStoredLength, 1 / fps));
    if (movesIn(role)) low = Math.max(low, -clip.in / clip.speed);
    if (movesOut(role)) {
      const stream = "start" in clip ? clip.stream : undefined;
      let length = lengthOf(clip.source, audio(item), stream);
      for (const region of Object.values(script.settings?.regions ?? {})) {
        const alternative = (audio(item) ? region.sounds : region.pictures)?.[clip.id];
        if (alternative) length = Math.min(length, lengthOf(alternative, audio(item), stream));
      }
      high = Math.min(high, Math.max(0, length - clip.out) / clip.speed);
    }
    const spare = (clip.out - clip.in) / clip.speed - min;
    if (role === "before") low = Math.max(low, -spare);
    if (role === "after") high = Math.min(high, spare);
    if (movesStart(role)) low = Math.max(low, -item.start);
  }
  // An adjacent unlinked sound must not be displaced to a new lane by the mixer.
  const sounds = items.filter(audio).sort((a, b) => a.lane - b.lane || a.start - b.start);
  for (let i = 1; i < sounds.length; i++) {
    const a = sounds[i - 1], b = sounds[i];
    if (a.lane !== b.lane) continue;
    const left = roles.get(a.link || a.key);
    const right = roles.get(b.link || b.key);
    const endMoves = left === "before" || left === "center";
    const startMoves = right === "after" || right === "center";
    const gap = Math.max(0, b.start - a.end);
    if (endMoves && !startMoves) high = Math.min(high, gap);
    if (!endMoves && startMoves) low = Math.max(low, -gap);
  }

  const frameAt = (seconds: number) => (outputTime(clock, base + seconds) - pivot) * fps;
  const first = Math.ceil(frameAt(low) - epsilon);
  const last = Math.floor(frameAt(high) + epsilon);
  return {
    keys, pivot,
    preview(requested: number): TrimPreview {
      const frames = Math.max(first, Math.min(last, Math.round(requested)));
      const delta = sourceTime(clock, pivot + frames / fps) - base;
      const shifted = (time: number) => outputTime(clock, sourceTime(clock, time) + delta);
      return {
        frames, limited: frames !== Math.round(requested),
        parts: parts.map(part => {
          const { clip, role, item } = part;
          const start = !movesStart(role) ? item.start : audio(item) ? item.start + delta : shifted(item.start);
          const input = movesIn(role) ? Math.max(0, clip.in + delta * clip.speed) : clip.in;
          const output = movesOut(role) ? clip.out + delta * clip.speed : clip.out;
          const end = audio(item) ? start + (output - input) / clip.speed
            : role === "before" || role === "center" ? shifted(item.end) : item.end;
          return { ...part, start, end, input, output };
        }),
      };
    },
  };
}

/** A roll and a slide balance the duration changes on each side. Existing video
 * gaps stay intact. Imported audio has explicit starts, so update those directly. */
export function applyTrim(script: NarrationScript, video: VideoClip[], preview: TrimPreview) {
  if (!preview.frames) return;
  const changes = new Map(preview.parts.map(part => [part.item.key, part]));
  if (preview.parts.some(part => !audio(part.item))) {
    script.video = video.map(clip => {
      const part = changes.get("video:" + clip.id);
      return part ? { ...clip, in: part.input, out: part.output } : clip;
    });
  }
  for (const clip of script.originals ?? []) {
    const part = changes.get("original:" + clip.id);
    if (part) Object.assign(clip, { start: Math.max(0, part.start), in: part.input, out: part.output });
  }
}
