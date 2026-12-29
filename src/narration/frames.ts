/** Return the first frame at or after a time in seconds.
 * The tolerance absorbs floating-point error at fractional frame rates.
 */
export function toFrame(seconds: number, fps: number) {
  return Math.ceil(seconds * fps - 1e-6);
}

/** Export [first, limit). Even a selection shorter than one frame produces a still. */
export function frameRange(start: number, end: number | undefined, fps: number) {
  const first = Math.max(0, toFrame(start, fps));
  const limit = end === undefined ? Infinity : Math.max(first + 1, toFrame(end, fps));
  return { first, limit, count: limit - first };
}

/** Clamp a seek to the visible frames of a half-open clip interval. */
export function clipFrame(clip: { start: number; end: number }, fps: number, frame: number) {
  const first = toFrame(clip.start, fps);
  const last = toFrame(clip.end, fps) - 1;
  return Math.max(first, Math.min(last, frame));
}
