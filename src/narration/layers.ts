import { toFrame } from "./frames.ts";
import { sourceTime, type Timeline } from "./timeline.ts";
import type { TimedTransition } from "./transitions";
import { transformAt, zoomFactor, type VideoClip } from "./video.ts";

/** Match the monitor's layer order, transition handles and held last frame. */
export function layersAt(
  track: Timeline, time: number, fps: number,
  mix?: (preset: string) => boolean,
  duration?: (source: string) => number | undefined,
  preview?: (clip: VideoClip) => VideoClip,
) {
  const clock = Math.min(time, Math.max(0, toFrame(track.pictureEnd, fps) - 1) / fps);
  const active = new Map<string, TimedTransition>();
  if (mix) for (const t of track.transitions) {
    if (t.kind === "video" && clock + 1e-8 >= t.start && clock + 1e-8 < t.end && mix(t.spec.preset)) {
      active.set(t.left, t);
      active.set(t.right, t);
    }
  }
  return (track.video ?? [])
    .filter((i) => !i.hidden && (active.has(i.clip.id) ||
      ((!i.clip.graphic || i.clip.graphic.text[track.locale]) && i.start <= clock + 1e-8 && i.end > clock + 1e-8)))
    .map((item) => {
      const clip = preview?.(item.clip) ?? item.clip;
      const lane = clip.lane ?? 0;
      const warps = track.clocks[lane];
      const transition = active.get(clip.id);
      // Outside a clip, use its own speed. A neighbouring animation's speech warp belongs to that clip.
      const source = clock >= item.end ? clip.out + (clock - item.end) * clip.speed
        : clock < item.start ? clip.in + (clock - item.start) * clip.speed
        : clip.in + (sourceTime(warps, clock) - sourceTime(warps, item.start)) * clip.speed;
      const length = transition && duration?.(clip.source);
      const seconds = Math.max(0, length ? Math.min(source, length - 0.001) : source);
      const transform = transformAt(clip, seconds);
      transform.zoom *= zoomFactor(clip, seconds);
      return { lane, clip, seconds, transform, transition, held: seconds !== source };
    })
    .filter(
      ({ transform: t, transition }) => transition ||
        (t.opacity > 0 && t.cropLeft + t.cropRight < 100 && t.cropTop + t.cropBottom < 100),
    )
    .sort((a, b) => a.lane - b.lane || Number(a.transition?.right === a.clip.id) - Number(b.transition?.right === b.clip.id));
}
