import type { Item } from "./clipSelection";
import { inheritRegionCut } from "./localizedMedia.ts";
import { isTrackLocked, type NarrationScript } from "./model.ts";
import { outputTime, sourceTime, type Studio, type Timeline } from "./timeline.ts";
import { clipDuration, minStoredLength, type Original, type VideoClip } from "./video.ts";

type Span = { start: number; end: number };
type Piece = Span & { shift: number };
export type MediaEdit = {
  insert?: boolean;
  /** Insert the entire clipboard span here, independent of the nearest drag seam. */
  insertAt?: number;
  tracks?: Studio["tracks"];
  nextId?: () => string;
};
const epsilon = 1e-6;
const audio = (item: Item) => item.key.startsWith("original:");
const row = (item: Item) => (audio(item) ? "a" : "v") + item.lane;
const overlaps = (a: Span, b: Span) => a.start < b.end - epsilon && b.start < a.end - epsilon;
const uid = () => "clip-" + crypto.randomUUID();

// Keep the source interval separate from the output shift. A split never restarts a speed
// change, a keyframe curve, or a dynamic zoom.
function remaining(item: Item, cuts: Span[]): Piece[] {
  const pieces: Piece[] = [];
  let start = item.start;
  for (const cut of cuts) {
    if (cut.start >= item.end - epsilon) break;
    if (cut.end <= start + epsilon) continue;
    if (cut.start > start + epsilon) pieces.push({ start, end: cut.start, shift: 0 });
    start = Math.max(start, cut.end);
  }
  if (start < item.end - epsilon) pieces.push({ start, end: item.end, shift: 0 });
  return pieces;
}

function repairCaptions(
  script: NarrationScript, track: Timeline, tracks: Studio["tracks"] | undefined,
  replacements: Map<string, Original[]>,
) {
  for (const line of script.lines) {
    for (const [lang, link] of Object.entries(line.binding ?? {})) {
      if (link?.kind !== "original") continue;
      const parts = replacements.get(link.id);
      if (!parts) continue;
      const range = link.range;
      const match = range ? parts.find(c => c.out > range.in + epsilon && c.in < range.out - epsilon) : parts[0];
      if (match) {
        link.id = match.id;
        continue;
      }
      const before = (tracks?.[lang] ?? (track.locale === lang ? track : undefined))
        ?.clips.find(c => c.id === line.id);
      if (before && before.captionEnd - before.captionStart >= 0.01)
        line.binding![lang] = { kind: "free", start: before.captionStart, end: before.captionEnd };
      else delete line.binding![lang];
    }
  }
}

/** Pick the nearer edge on the destination row before applying any preview shifts. */
export function insertionBoundary(
  fixed: Item[], kind: "video" | "audio", lane: number, point: number,
) {
  let edge: number | undefined;
  let distance = Infinity;
  for (const c of fixed) {
    if (c.lane !== lane || /^(voice|caption):/.test(c.key) || audio(c) !== (kind === "audio")) continue;
    const candidate = point < (c.start + c.end) / 2 ? c.start : c.end;
    const d = Math.abs(candidate - point);
    if (d < distance) {
      distance = d;
      edge = candidate;
    }
  }
  return edge;
}

function endAt(track: Timeline, c: Item, start: number) {
  if (c.duration === undefined) return start + (c.end - c.start);
  const clock = track.clocks[c.lane] ?? [];
  return outputTime(clock, sourceTime(clock, start) + c.duration);
}

// Close the old slots before opening the new one. Work in the lane's source clock
// so crossing a speed change preserves the duration stored on each video clip.
function spliceRows(track: Timeline, placed: Item[], fixed: Item[], changes: Map<Item, Piece[]>) {
  const rows = new Map<string, Item[]>();
  const targets = placed.some(c => c.origin) ? placed.filter(c => c.origin) : placed;
  for (const c of targets) {
    const group = rows.get(row(c)) ?? [];
    group.push(c);
    rows.set(row(c), group);
  }
  const shifts = new Map<string, number>();
  function assign(c: Item, shift: number) {
    const id = c.link || c.key;
    const previous = shifts.get(id);
    if (previous !== undefined && Math.abs(previous - shift) > epsilon) return false;
    shifts.set(id, shift);
    return true;
  }
  for (const [lane, group] of rows) {
    group.sort((a, b) => a.start - b.start);
    const first = group[0];
    const clock = audio(first) ? [] : track.clocks[first.lane] ?? [];
    const at = (time: number) => sourceTime(clock, time);
    const seam = insertionBoundary(fixed, audio(first) ? "audio" : "video", first.lane, first.start);
    if (seam === undefined) continue;
    const removed = group.flatMap(c => c.origin && row(c.origin) === lane ? [c.origin] : []);
    const close = (time: number) => removed.reduce((pos, c) =>
      c.end <= time + epsilon ? pos - (at(c.end) - at(c.start)) : pos, at(time));
    const start = close(seam);
    let cursor = start;
    for (const c of group) {
      const time = outputTime(clock, cursor);
      if (!assign(c, time - c.start)) return "clipCollision";
      cursor = at(endAt(track, c, time));
    }
    for (const c of fixed) {
      if (row(c) !== lane) continue;
      const time = close(c.start) + (c.start >= seam - epsilon ? cursor - start : 0);
      if (!assign(c, outputTime(clock, time) - c.start)) return "clipCollision";
    }
  }

  // Only bound streams follow an edited row. Never displace unrelated material
  // on another row to make room for a linked stream.
  const occupied = new Map<string, Span[]>();
  for (const c of placed) {
    const shift = shifts.get(c.link || c.key) ?? 0;
    const start = c.start + shift;
    if (start < -epsilon) return "clipCollision";
    c.end = endAt(track, c, Math.max(0, start));
    c.start = Math.max(0, start);
    const spans = occupied.get(row(c)) ?? [];
    spans.push(c);
    occupied.set(row(c), spans);
  }
  for (const c of fixed) {
    const shift = shifts.get(c.link || c.key) ?? 0;
    if (Math.abs(shift) <= epsilon) continue;
    if (c.start + shift < -epsilon) return "clipCollision";
    changes.set(c, [{ start: c.start, end: c.end, shift }]);
    if (!occupied.has(row(c))) occupied.set(row(c), []);
  }
  for (const c of fixed) {
    const spans = occupied.get(row(c));
    if (!spans) continue;
    const start = c.start + (changes.get(c)?.[0].shift ?? 0);
    spans.push({ start, end: endAt(track, c, start) });
  }
  for (const spans of occupied.values()) {
    spans.sort((a, b) => a.start - b.start);
    if (spans.some((span, i) => i && overlaps(span, spans[i - 1]))) return "clipCollision";
  }
}

// Split at the playhead, leave the clipboard's internal gaps intact, and shift
// each affected A/V group once, even if several of its streams are targeted.
function insertSpan(track: Timeline, placed: Item[], fixed: Item[], changes: Map<Item, Piece[]>, at: number) {
  const rows = new Set(placed.map(row));
  const groups = new Set(fixed.filter(item => rows.has(row(item))).map(item => item.link || item.key));
  const occupied = new Map<string, Span[]>();
  function occupy(item: Item, span: Span) {
    const key = row(item);
    const spans = occupied.get(key) ?? [];
    spans.push(span);
    occupied.set(key, spans);
  }
  let length = 0;
  for (const item of placed) {
    item.end = endAt(track, item, item.start);
    length = Math.max(length, item.end - at);
    occupy(item, item);
  }
  for (const item of fixed) {
    if (!groups.has(item.link || item.key) || item.end <= at + epsilon) {
      occupy(item, item);
      continue;
    }
    const pieces: Piece[] = [];
    if (item.start < at - epsilon) pieces.push({ start: item.start, end: at, shift: 0 });
    pieces.push({ start: pieces.length ? at : item.start, end: item.end, shift: length });
    const clock = audio(item) ? [] : track.clocks[item.lane] ?? [];
    for (const piece of pieces) {
      const duration = sourceTime(clock, piece.end) - sourceTime(clock, piece.start);
      if (duration < minStoredLength - epsilon) return "insertShortEdge";
      const start = piece.start + piece.shift;
      occupy(item, { start, end: outputTime(clock, sourceTime(clock, start) + duration) });
    }
    changes.set(item, pieces);
  }
  for (const spans of occupied.values()) {
    spans.sort((a, b) => a.start - b.start);
    if (spans.some((span, i) => i && overlaps(span, spans[i - 1]))) return "clipCollision";
  }
}

/** Shared by the drag preview and the committed edit. All intervals use the output clock. */
export function planMedia(
  script: NarrationScript, track: Timeline, items: Item[], moving: ReadonlySet<string>, inserting: boolean, insertAt?: number,
) {
  const media = items.filter(c => !/^(voice|caption):/.test(c.key));
  const placed = media.filter(c => moving.has(c.key));
  if (!placed.length) return;
  const locked = (c: Item) => isTrackLocked(script.trackLocks, audio(c) ? "audio" : "video", c.lane);
  if (placed.some(c => locked(c) || c.lane < 0 || c.lane >= (audio(c) ? track.audioCount : track.videoCount))) return "trackMoveLocked";
  const fixed = media.filter(c => !moving.has(c.key));
  const changes = new Map<Item, Piece[]>();
  if (insertAt !== undefined) {
    const reason = insertSpan(track, placed, fixed, changes, insertAt);
    if (reason) return reason;
  } else if (inserting) {
    const reason = spliceRows(track, placed, fixed, changes);
    if (reason) return reason;
  } else {
    const targets = new Map<string, Span[]>();
    for (const c of placed) {
      c.end = endAt(track, c, c.start);
      const spans = targets.get(row(c)) ?? [];
      if (spans.some(other => overlaps(c, other))) return "clipCollision";
      spans.push(c);
      targets.set(row(c), spans);
    }
    // A cut on either side of an A/V binding applies once to every stream in that group.
    const cuts = new Map<string, Span[]>();
    for (const c of fixed) {
      const id = c.link || c.key;
      const hits = targets.get(row(c))?.filter(span => overlaps(c, span));
      if (hits?.length) cuts.set(id, [...(cuts.get(id) ?? []), ...hits]);
    }
    for (const spans of cuts.values()) spans.sort((a, b) => a.start - b.start);
    for (const c of fixed) {
      const spans = cuts.get(c.link || c.key);
      if (!spans) continue;
      const clock = track.clocks[c.lane] ?? [];
      const length = (p: Piece) => c.duration === undefined ? p.end - p.start
        : sourceTime(clock, p.end) - sourceTime(clock, p.start);
      changes.set(c, remaining(c, spans).filter(p => length(p) >= minStoredLength - epsilon));
    }
  }
  if (fixed.some(c => changes.has(c) && locked(c))) return "trackMoveLocked";
  if (script.trackLocks?.caption) {
    const changed = new Set(fixed.filter(c => audio(c) && changes.has(c)).map(c => c.key));
    if (script.lines.some(line => Object.values(line.binding ?? {}).some(link =>
      link?.kind === "original" && changed.has("original:" + link.id)))) return "trackMoveLocked";
  }
  return { media, placed, changes, insert: inserting };
}

export function placeMedia(
  script: NarrationScript, track: Timeline, video: VideoClip[], items: Item[],
  moving: ReadonlySet<string>, options: MediaEdit, incoming: (Original | VideoClip)[] = [],
) {
  const plan = planMedia(script, track, items, moving, !!options.insert, options.insertAt);
  if (!plan || typeof plan === "string") return plan;
  const { media, changes } = plan;
  const createId = options.nextId ?? uid;
  const pictures = new Map(video.map(c => ["video:" + c.id, c]));
  const sounds = new Map(script.originals?.map(c => ["original:" + c.id, c]));
  for (const clip of incoming) {
    if ("start" in clip) sounds.set("original:" + clip.id, clip);
    else pictures.set("video:" + clip.id, clip);
  }
  const nextVideo: { clip: VideoClip; start: number; lane: number }[] = [];
  const nextAudio: Original[] = [];
  const replacements = new Map<string, Original[]>();
  const halves = new Map<string, (Span & { id: string })[]>();
  let videoChanged = false;
  let audioChanged = false;
  // clipItems lists pictures before sounds, so a right-hand sound can use its new picture ID.
  for (const c of media) {
    const movingHere = moving.has(c.key);
    const changed = changes.has(c);
    const split = changed && !plan.insert;
    const pieces = changes.get(c) ?? [{ start: c.start, end: c.end, shift: 0 }];
    const picture = pictures.get(c.key);
    const sound = sounds.get(c.key);
    const lane = c.lane;
    if (picture) {
      videoChanged ||= changed || movingHere;
      const clock = track.clocks[lane] ?? [];
      const parts: (Span & { id: string })[] = [];
      for (const p of pieces) {
        const offset = (s: number) => (sourceTime(clock, s) - sourceTime(clock, c.start)) * picture.speed;
        const clip = split ? {
          ...picture, id: parts.length ? createId() : picture.id,
          in: p.start === c.start ? picture.in : picture.in + offset(p.start),
          out: p.end === c.end ? picture.out : picture.in + offset(p.end),
        } : picture;
        parts.push({ ...p, id: clip.id });
        nextVideo.push({ clip, lane, start: sourceTime(clock, p.start + p.shift) });
      }
      if (split) halves.set(c.key, parts);
    } else if (sound) {
      audioChanged ||= changed || movingHere;
      const parts: Original[] = [];
      for (const p of pieces) {
        const clip = {
          ...sound, id: parts.length ? createId() : sound.id, start: p.start + p.shift, lane,
          in: p.start === c.start ? sound.in : sound.in + (p.start - c.start) * sound.speed,
          out: p.end === c.end ? sound.out : sound.in + (p.end - c.start) * sound.speed,
        };
        const parents = c.link && halves.get(c.link);
        if (parents) {
          const match = parents.find(v => overlaps(v, p));
          if (match) clip.videoId = match.id;
          else delete clip.videoId;
        }
        parts.push(clip);
      }
      if (split) replacements.set(sound.id, parts);
      nextAudio.push(...parts);
    }
  }
  if (videoChanged) {
    nextVideo.sort((a, b) => a.lane - b.lane || a.start - b.start);
    const cursor = new Map<number, number>();
    const clips: VideoClip[] = [];
    for (const { clip, lane, start } of nextVideo) {
      const gap = start - (cursor.get(lane) ?? 0);
      if (gap < -epsilon) return "clipCollision";
      cursor.set(lane, start + clipDuration(clip));
      clips.push(lane === (clip.lane ?? 0) && Math.abs(gap - (clip.gap ?? 0)) < 1e-9
        ? clip : { ...clip, lane, gap: Math.max(0, gap) });
    }
    script.video = clips;
  }
  // Overwriting the middle of an existing clip creates a right half with a fresh ID.
  if (script.settings?.regions || script.transitions?.length) {
    for (const [key, parts] of halves) for (const part of parts.slice(1))
      inheritRegionCut(script, key.slice("video:".length), part.id, "video");
    for (const [id, parts] of replacements) for (const part of parts.slice(1))
      inheritRegionCut(script, id, part.id, "audio");
  }
  if (audioChanged) {
    script.originals = nextAudio;
    repairCaptions(script, track, options.tracks, replacements);
  }
}
