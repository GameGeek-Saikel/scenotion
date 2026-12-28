import { clipFrame, toFrame } from "../../src/narration/frames";
import { limits, type Parameter, type Keyframe, type VideoClip } from "../../src/narration/video";

export type Clock = { fps: number; start: number; end: number; toOutput(time: number): number; toSource(time: number): number };

type TimeMap = (seconds: number) => number;

/** Map an individual clip's source keys to the same output clock in the
 * inspector, curve editor and timeline markers.
 */
export function clipClock(
  clip: VideoClip, start: number, end: number, fps: number,
  sourceClock: TimeMap, outputClock: TimeMap,
): Clock {
  const offset = sourceClock(start);
  return {
    fps, start, end,
    toSource: time => clip.in + (sourceClock(time) - offset) * clip.speed,
    toOutput: time => outputClock(offset + (time - clip.in) / clip.speed),
  };
}

export function keyFrame(clock: Clock, source: number) {
  const frame = Math.round(clock.toOutput(source) * clock.fps);
  return clipFrame(clock, clock.fps, frame);
}

/** Snap on the output timeline, then write a source-time key for the inspector. */
export function curvePoint(clock: Clock, parameter: Parameter, keys: Keyframe[], index: number, time: number, value: number) {
  const { fps, start, end, toOutput, toSource } = clock;
  const first = toFrame(start, fps);
  const last = toFrame(end, fps) - 1;
  const existing = keys[index];
  let frame = clipFrame(clock, fps, Math.round(time * fps));
  if (existing) {
    const before = keys[index - 1], after = keys[index + 1];
    const low = before ? Math.max(first, Math.floor(toOutput(before.time) * fps + 1e-6) + 1) : first;
    const high = after ? Math.min(last, toFrame(toOutput(after.time), fps) - 1) : last;
    if (low > high) return existing;
    frame = Math.max(low, Math.min(high, frame));
  }
  const [min, max] = limits(parameter);
  const source = Math.max(toSource(start), Math.min(toSource(end), Number(toSource(frame / fps).toFixed(6))));
  if (existing && (keys[index - 1]?.time >= source || keys[index + 1]?.time <= source)) return existing;
  return {
    time: source,
    value: Math.min(max, Math.max(min, Number(value.toFixed(2)))),
    ease: existing?.ease ?? "linear" as const,
  };
}

/** Snap one anchor and translate the selected source keys by a common offset. */
export function moveCurveKeys(
  clock: Clock, keys: Keyframe[], selected: ReadonlySet<number>, anchor: number, target: number,
): Keyframe[] {
  const { fps, toOutput, toSource } = clock;
  if (!selected.has(anchor) || !keys[anchor] || !Number.isFinite(target)) return keys;
  const first = toFrame(clock.start, fps);
  const last = toFrame(clock.end, fps) - 1;
  if (last < first) return keys;
  let low = -Infinity, high = Infinity;
  for (const index of selected) {
    const key = keys[index];
    if (!key) return keys;
    const before = keys[index - 1], after = keys[index + 1];
    const left = before && !selected.has(index - 1)
      ? Math.max(first, Math.floor(toOutput(before.time) * fps + 1e-6) + 1) : first;
    const right = after && !selected.has(index + 1)
      ? Math.min(last, toFrame(toOutput(after.time), fps) - 1) : last;
    low = Math.max(low, toSource(left / fps) - key.time);
    high = Math.min(high, toSource(right / fps) - key.time);
  }
  const frame = clipFrame(clock, fps, Math.round(target * fps));
  const requested = toSource(frame / fps) - keys[anchor].time;
  // A clip can have sub-frame keys. Keep the old position legal in either direction.
  const delta = Math.max(Math.min(low, 0), Math.min(Math.max(high, 0), requested));
  if (Math.abs(delta) < 1e-6) return keys;
  const next = keys.map((k, i) => selected.has(i)
    ? { ...k, time: Number((k.time + delta).toFixed(6)) } : k);
  return next.some((key, i) => i > 0 && key.time <= next[i - 1].time) ? keys : next;
}

export function replaceCurve(clip: VideoClip, parameter: Parameter, curve: Keyframe[], fallback: number): VideoClip {
  const keys = { ...clip.keys };
  if (curve.length) {
    keys[parameter] = curve;
    return { ...clip, keys };
  }
  delete keys[parameter];
  return { ...clip, keys, transform: { ...clip.transform, [parameter]: fallback } };
}
