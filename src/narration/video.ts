export type LengthOf = (source: string, audio?: boolean, stream?: number) => number;

export const titleSource = "LocalizedTitle";
export type TitleGraphic = { text: Record<string, string>; position: "left" | "center" | "right" };

/** Source times are in seconds. Each occurrence owns its own trim and speed. */
export interface VideoClip {
  lane?: number;
  id: string;
  source: string;
  /** Read-only motion artwork imported from an older project. */
  graphic?: TitleGraphic;
  in: number;
  out: number;
  speed: number;
  /** Empty time before the clip on the output clock. */
  gap?: number;
  dynamicZoom?: { from: number; to: number; start: number; end: number };
  variables?: Record<string, string | number>;
  transform?: Partial<Transform>;
  grade?: import("./grading").ColorNode[];
  keys?: Partial<Record<Parameter, Keyframe[]>>;
}

export type Original = Pick<VideoClip, "id" | "source" | "in" | "out" | "speed" | "lane"> & {
  videoId?: string;
  start: number;
  stream?: number;
  role?: "music" | "sfx" | "original";
  muted?: boolean;
  gainDb?: number;
};

export const defaults = {
  x: 0,
  y: 0,
  zoom: 100,
  width: 100,
  height: 100,
  rotate: 0,
  skewX: 0,
  skewY: 0,
  opacity: 100,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  hue: 0,
  blur: 0,
  grayscale: 0,
  sepia: 0,
  invert: 0,
  cropLeft: 0,
  cropTop: 0,
  cropRight: 0,
  cropBottom: 0,
  tlX: 0,
  tlY: 0,
  trX: 0,
  trY: 0,
  blX: 0,
  blY: 0,
  brX: 0,
  brY: 0,
};
export type Transform = typeof defaults;
export type Parameter = keyof Transform;
export const parameters = Object.keys(defaults) as Parameter[];
export type Keyframe = { time: number; value: number; ease: "linear" | "smooth" | "hold" };

export function limits(key: Parameter): [number, number] {
  if (key.startsWith("crop")) return [0, 99];
  if (["opacity", "grayscale", "sepia", "invert"].includes(key)) return [0, 100];
  if (["brightness", "contrast", "saturation"].includes(key)) return [0, 300];
  if (key === "hue") return [-360, 360];
  if (key === "blur") return [0, 60];
  if (key === "zoom" || key === "width" || key === "height") return [1, 1000];
  if (key === "rotate") return [-3600, 3600];
  if (key.startsWith("skew")) return [-85, 85];
  return [-500, 500];
}

// Keyframes live on the source clock. Splitting and retiming preserve the sampled curve.
export function sample(keys: Keyframe[], time: number) {
  const i = keys.findIndex((k) => k.time > time);
  if (i < 0) return keys[keys.length - 1].value;
  if (i === 0) return keys[0].value;
  const a = keys[i - 1],
    b = keys[i];
  const u = (time - a.time) / (b.time - a.time);
  const k = a.ease === "hold" ? 0 : a.ease === "smooth" ? u * u * (3 - 2 * u) : u;
  return a.value + (b.value - a.value) * k;
}

export function transformAt(clip: VideoClip, time: number): Transform {
  const result = { ...defaults, ...clip.transform };
  for (const key of parameters) {
    const keys = clip.keys?.[key];
    if (keys?.length) result[key] = sample(keys, time);
  }
  return result;
}

/** Use the source clock so a cut doesn't restart the zoom. */
export function zoomFactor(clip: VideoClip, seconds: number) {
  const zoom = clip.dynamicZoom;
  if (!zoom) return 1;
  const t = Math.max(0, Math.min(1, (seconds - zoom.start) / (zoom.end - zoom.start)));
  return (zoom.from + (zoom.to - zoom.from) * t * t * (3 - 2 * t)) / 100;
}

export const minSpeed = 0.25;
export const maxSpeed = 4;
export const minLength = 0.04;
// Overwrites can leave a single frame at the highest supported project rate.
export const minStoredLength = 1 / 120;
export const clipDuration = (clip: VideoClip) => (clip.out - clip.in) / clip.speed;

/** Resolve trimmed audio bounds on the output clock, including retimed subranges. */
export function originalCaptionSpan(original: Original, range?: { in: number; out: number }) {
  const end = original.start + clipDuration(original);
  if (!range) return { start: original.start, end };
  const start = Math.min(end, original.start + Math.max(0, range.in - original.in) / original.speed);
  return { start, end: Math.max(start, Math.min(end, original.start + (range.out - original.in) / original.speed)) };
}

export function arrange(clips: VideoClip[]) {
  const ends = new Map<number, number>();
  return clips.map((clip) => {
    const lane = clip.lane ?? 0;
    const start = (ends.get(lane) ?? 0) + (clip.gap ?? 0);
    const end = start + clipDuration(clip);
    ends.set(lane, end);
    return { clip, start, end };
  });
}

export function videoAtCut(clips: VideoClip[], time: number) {
  const items = arrange(clips);
  const index = items.findIndex(
    (item) => time - item.start >= minLength && item.end - time >= minLength,
  );
  if (index >= 0) return { ...items[index], index };
}

export function splitVideo(clips: VideoClip[], time: number, id: string) {
  const point = videoAtCut(clips, time);
  if (!point) return null;
  const { clip, start, index } = point;
  const cut = clip.in + (time - start) * clip.speed;
  return [
    ...clips.slice(0, index),
    { ...clip, out: cut },
    { ...clip, id, in: cut, gap: 0 },
    ...clips.slice(index + 1),
  ];
}

export function moveVideo(clips: VideoClip[], from: number, slot: number) {
  const result = clips.slice();
  const [clip] = result.splice(from, 1);
  result.splice(slot > from ? slot - 1 : slot, 0, clip);
  return result;
}

export function removeVideo(clips: VideoClip[], id: string, ripple = false) {
  const index = clips.findIndex((clip) => clip.id === id);
  if (index < 0) return clips;
  const removed = clips[index];
  const lane = removed.lane ?? 0;
  const successor = clips.findIndex((clip, i) => i > index && (clip.lane ?? 0) === lane);
  const gap = (removed.gap ?? 0) + (ripple ? 0 : clipDuration(removed));
  return clips.flatMap((clip, i) => {
    if (i === index) return [];
    return [i === successor && gap > 0 ? { ...clip, gap: (clip.gap ?? 0) + gap } : clip];
  });
}

export function removeOriginal(clips: Original[], id: string, ripple = false) {
  const removed = clips.find((clip) => clip.id === id);
  if (!removed) return clips;
  const remaining = clips.filter((clip) => clip !== removed);
  if (!ripple) return remaining;
  const duration = clipDuration(removed);
  const end = removed.start + duration;
  const lane = removed.lane ?? 0;
  const after = (clip: Original) => (clip.lane ?? 0) === lane && clip.start >= end - 1e-6;
  // A linked picture on another track anchors the remaining audio on this track.
  const anchor = Math.min(
    Infinity,
    ...remaining.filter((clip) => clip.videoId && after(clip)).map((clip) => clip.start),
  );
  return remaining.map((clip) =>
    !clip.videoId && after(clip) && clip.start < anchor
      ? { ...clip, start: Math.max(removed.start, clip.start - duration) }
      : clip,
  );
}

export function resizeVideo(
  clip: VideoClip,
  edge: "in" | "out" | "stretch",
  delta: number,
  length: number,
) {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  if (edge === "stretch") {
    const duration = Math.max(minLength, clipDuration(clip) + delta);
    return { ...clip, speed: clamp((clip.out - clip.in) / duration, minSpeed, maxSpeed) };
  }
  const gap = minLength * clip.speed;
  const offset = delta * clip.speed;
  return edge === "in"
    ? { ...clip, in: clamp(clip.in + offset, 0, clip.out - gap) }
    : { ...clip, out: clamp(clip.out + offset, clip.in + gap, length) };
}

/** Move without rippling other clips. A collision inserts at the target boundary. */
export function placeVideo(
  clips: VideoClip[],
  id: string,
  at: number,
  snap: number,
  cursor: number,
) {
  const items = arrange(clips);
  const moving = items.find((item) => item.clip.id === id)!;
  const rest = items.filter((item) => item !== moving);
  const length = clipDuration(moving.clip);
  const edges = [0, cursor, ...rest.flatMap((item) => [item.start, item.end])];
  const targets = edges.flatMap((edge) => [edge, edge - length]).filter((n) => n >= 0);
  const closest = targets.reduce((a, b) => (Math.abs(a - at) <= Math.abs(b - at) ? a : b));
  const start = Math.max(0, Math.abs(closest - at) <= snap ? closest : at);
  const hit = rest.find((c) => start < c.end - 1e-7 && start + length > c.start + 1e-7);
  if (hit) {
    const slot = items.indexOf(hit) + Number(start > (hit.start + hit.end) / 2);
    return moveVideo(clips, items.indexOf(moving), slot);
  }
  rest.push({ ...moving, start, end: start + length });
  let previous = 0;
  return rest
    .sort((a, b) => a.start - b.start)
    .map((item) => {
      const gap = Math.max(0, item.start - previous);
      previous = item.end;
      return { ...item.clip, gap };
    });
}

export function insertVideo(clips: VideoClip[], clip: VideoClip, at: number) {
  const items = arrange(clips);
  const i = items.findIndex((item) => at < (item.start + item.end) / 2);
  const index = i < 0 ? clips.length : i;
  const prev = items[index - 1]?.end ?? 0;
  const gap = Math.max(0, at - prev);
  const rest = clips.slice(index);
  if (rest[0]?.gap)
    rest[0] = { ...rest[0], gap: Math.max(0, rest[0].gap - gap - clipDuration(clip)) };
  return [...clips.slice(0, index), { ...clip, gap }, ...rest];
}

export function transferVideo(clips: VideoClip[], id: string, lane: number, at: number) {
  const moving = clips.find((c) => c.id === id)!;
  const source = moving.lane ?? 0;
  const remaining = clips.filter((c) => (c.lane ?? 0) === source);
  const index = remaining.indexOf(moving);
  remaining.splice(index, 1);
  if (remaining[index])
    remaining[index] = {
      ...remaining[index],
      gap: (remaining[index].gap ?? 0) + (moving.gap ?? 0) + clipDuration(moving),
    };
  const target = clips.filter((c) => (c.lane ?? 0) === lane);
  return [
    ...clips.filter((c) => (c.lane ?? 0) !== source && (c.lane ?? 0) !== lane),
    ...remaining,
    ...insertVideo(target, { ...moving, lane }, at),
  ];
}
