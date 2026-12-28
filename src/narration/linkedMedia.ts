import {
  arrange,
  clipDuration,
  minLength,
  minSpeed,
  maxSpeed,
  placeVideo,
  removeVideo,
  splitVideo,
  type LengthOf,
  type Original,
  type VideoClip,
} from "./video.ts";
import { outputTime, sourceTime, type Warp } from "./timeline.ts";

export type LinkedCut = {
  left: string;
  right: string;
  time: number;
  audio?: { left: string; right: string };
};

export function moveFromSound(
  video: VideoClip[],
  before: Original,
  start: number,
  clocks: Warp[][],
) {
  if (start === before.start) return video;
  const item = arrange(video).find(({ clip }) => clip.id === before.videoId);
  if (!item) return null;
  const lane = item.clip.lane ?? 0;
  const clock = clocks[lane] ?? [];
  const to = sourceTime(clock, outputTime(clock, item.start) + (start - before.start));
  if (to < -1e-6) return null;
  const row = video.filter((c) => (c.lane ?? 0) === lane);
  return [
    ...video.filter((c) => (c.lane ?? 0) !== lane),
    ...placeVideo(row, item.clip.id, to, 0, 0),
  ];
}

/** Move the linked streams by the same amount, preserving each stream's offset. */
export function followVideo(
  before: VideoClip[],
  after: VideoClip[],
  sounds: Original[],
  clocks: Warp[][],
  lengthOf: LengthOf = () => Infinity,
  uid = (): string => "clip-" + crypto.randomUUID(),
  cut?: LinkedCut,
): Original[] | null {
  const index = (clips: VideoClip[]) =>
    new Map(
      arrange(clips).map(
        ({ clip, start }) =>
          [clip.id, { clip, start: outputTime(clocks[clip.lane ?? 0] ?? [], start) }] as const,
      ),
    );
  const prev = index(before),
    next = index(after);
  const result: Original[] = [];
  for (const sound of sounds) {
    const id = sound.videoId;
    const old = id && prev.get(id);
    if (!id || !old) {
      result.push(sound);
      continue;
    }
    const item = next.get(id);
    if (!item) continue;
    if (cut?.left === id) {
      const elapsed = cut.time - sound.start;
      if (elapsed < minLength - 1e-7) result.push({ ...sound, videoId: cut.right });
      else if (clipDuration(sound) - elapsed < minLength - 1e-7) result.push(sound);
      else {
        const point = sound.in + elapsed * sound.speed;
        result.push(
          { ...sound, out: point },
          {
            ...sound,
            videoId: cut.right,
            id: cut.audio?.left === sound.id ? cut.audio.right : uid(),
            in: point,
            start: cut.time,
          },
        );
      }
      continue;
    }
    const a = old.clip,
      b = item.clip;
    if (a.in === b.in && a.out === b.out && a.speed === b.speed && old.start === item.start) {
      result.push(sound);
      continue;
    }
    const speed = (sound.speed * b.speed) / a.speed;
    const start = item.start + ((sound.start - old.start) * a.speed) / b.speed;
    const left = sound.in + ((b.in - a.in) * sound.speed) / a.speed;
    const right = sound.out + ((b.out - a.out) * sound.speed) / a.speed;
    if (
      start < -1e-6 ||
      speed < minSpeed ||
      speed > maxSpeed ||
      left < -1e-6 ||
      (right > sound.out && right > lengthOf(sound.source, true, sound.stream) + 1e-5) ||
      (right - left) / speed < minLength - 1e-6
    )
      return null;
    result.push({ ...sound, start: Math.max(0, start), speed, in: Math.max(0, left), out: right });
  }
  return result;
}

/** Convert an audio-side gesture to the same video edit used by the picture track. */
export function editFromSound(
  video: VideoClip[],
  before: Original,
  after: Original | undefined,
  clocks: Warp[][],
  lengthOf: LengthOf,
  uid: () => string,
  right?: Original,
): { video: VideoClip[]; cut?: LinkedCut } | null {
  const item = arrange(video).find(({ clip }) => clip.id === before.videoId);
  if (!item) return null;
  const { clip, start } = item;
  if (!after) return { video: removeVideo(video, clip.id) };
  const lane = clip.lane ?? 0;
  const clock = clocks[lane] ?? [];
  const row = video.filter((c) => (c.lane ?? 0) === lane);
  const replace = (next: VideoClip[]) => [...video.filter((c) => (c.lane ?? 0) !== lane), ...next];
  if (right) {
    const id = uid();
    const at = sourceTime(clock, right.start);
    const next = splitVideo(row, at, id);
    if (!next || at <= start || at >= item.end) return null;
    return {
      video: replace(next),
      cut: {
        left: clip.id,
        right: id,
        time: right.start,
        audio: { left: before.id, right: right.id },
      },
    };
  }
  const speed = (clip.speed * after.speed) / before.speed;
  const offset = ((outputTime(clock, start) - before.start) * before.speed) / after.speed;
  const to = sourceTime(clock, after.start + offset);
  if (to < -1e-6) return null;
  if (before.in === after.in && before.out === after.out && before.speed === after.speed) {
    const placed = moveFromSound(video, before, after.start, clocks);
    return placed && { video: placed };
  }
  const gap = (clip.gap ?? 0) + to - start;
  const left = clip.in + ((after.in - before.in) * clip.speed) / before.speed;
  const end = clip.out + ((after.out - before.out) * clip.speed) / before.speed;
  if (
    gap < -1e-6 ||
    left < -1e-6 ||
    end > lengthOf(clip.source) + 1e-5 ||
    (end - left) / speed < minLength - 1e-6 ||
    speed < minSpeed ||
    speed > maxSpeed
  )
    return null;
  return {
    video: video.map((c) =>
      c.id === clip.id
        ? { ...c, gap: Math.max(0, gap), in: Math.max(0, left), out: end, speed }
        : c,
    ),
  };
}
