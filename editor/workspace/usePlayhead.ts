import { useApplication, useCurrentFrame, usePlayerState, usePreviewSettings } from "@scenotion/ui";
import { useLayoutEffect, useRef } from "preact/hooks";
import { reversePreview } from "../narration/audio";

// Interpolate the indicator between decoded frames. Editing and timecode stay frame-accurate.
export function usePlayhead(draw: (frame: number) => void) {
  const { player } = useApplication();
  const frame = useCurrentFrame();
  const { paused, speed } = usePlayerState();
  const { fps } = usePreviewSettings();
  const reversing = reversePreview.value;
  const paint = useRef(draw);
  paint.current = draw;
  useLayoutEffect(() => {
    if (paused || reversing) paint.current(frame);
  });
  useLayoutEffect(() => {
    if (paused || reversing) return;
    let last = performance.now();
    let position = player.onFrameChanged.current;
    let previous = position;
    let request: number;
    function tick() {
      const now = performance.now();
      const decoded = player.onFrameChanged.current;
      const audio = player.audio;
      const synced = speed === 1 && audio.isReady() && audio.isInRange(decoded / fps);
      const audioFrame = synced ? audio.getTime() * fps : decoded;
      const discontinuity = Math.max(4, fps * 0.15);
      // A buffering audio clock can lag behind a seek. Follow decoded frames
      // until it catches up instead of resetting the cursor on every paint.
      const target = Math.abs(audioFrame - decoded) <= discontinuity ? audioFrame : decoded;
      const delta = Math.max(0, (now - last) / 1000);
      if (decoded < previous || Math.abs(decoded - position) > discontinuity) {
        position = decoded;
      } else {
        const rate = fps * speed;
        const correction = Math.max(-rate * 0.65, Math.min(rate, (target - position) * 9));
        position = Math.min(decoded + Math.max(1, speed), position + delta * (rate + correction));
      }
      paint.current(position);
      previous = decoded;
      last = now;
      request = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(request);
  }, [paused, reversing, speed, fps, player]);
}
