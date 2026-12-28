import type { Player } from "@motion-canvas/core";

export type PreviewMode = "once" | "loop" | "reverse" | "pingPong";

// Count completed frames, not the distance the playhead travelled to catch up with audio.
export class PreviewFrameRate {
  private times: number[] = [];

  constructor(private frame: number, private readonly started: number) {}

  record(frame: number, now: number) {
    if (frame === this.frame) return;
    this.frame = frame;
    this.times.push(now);
  }

  read(now: number, target: number) {
    const elapsed = Math.min(1000, now - this.started);
    if (elapsed < 500) return null;
    while (this.times.length && this.times[0] <= now - 1000) this.times.shift();
    return Math.min(target, Math.round(this.times.length * 1000 / elapsed));
  }
}

type TransportPlayer = Pick<
  Player,
  "clampRange" | "onDurationChanged" | "onFrameChanged" | "onStateChanged" |
    "requestSeek" | "toggleLoop" | "togglePlayback"
>;

export function attachPreviewTransport(
  player: TransportPlayer,
  enabled: () => boolean,
  changeDirection: (direction: 1 | -1, frame: number) => void,
  reverseClockFrame: () => number,
) {
  let mode: PreviewMode = "once";
  let direction: 1 | -1 = 1;
  let reversing = false;
  let paused = player.onStateChanged.current.paused;

  function setDirection(next: 1 | -1, frame: number) {
    if (reversing === (next === -1)) return;
    reversing = next === -1;
    changeDirection(next, frame);
  }

  function advance(frame: number, starting = false) {
    if (paused) return;
    if (!enabled()) {
      setDirection(1, frame);
      return;
    }
    if (mode === "loop") return;

    const duration = player.onDurationChanged.current;
    const first = player.clampRange(0);
    const last = Math.max(first, player.clampRange(duration - 1));
    if (last === first) {
      player.togglePlayback(false);
      return;
    }
    if (mode === "once") {
      if (frame < last) return;
      if (starting) player.requestSeek(first);
      else player.togglePlayback(false);
      return;
    }
    if (mode === "reverse" && frame <= first) {
      if (starting) {
        setDirection(-1, last);
        player.requestSeek(last);
      } else player.togglePlayback(false);
      return;
    }
    if (mode === "pingPong") {
      if (frame >= last) direction = -1;
      else if (frame <= first) direction = 1;
    }

    setDirection(direction, Math.min(frame, last));
    // Motion Canvas replays scene generators when seeking backwards.
    // Seek through the player so project rendering and frame events stay in sync.
    if (reversing)
      player.requestSeek(Math.max(first, Math.min(frame, last, reverseClockFrame())));
  }

  const unsubscribeFrame = player.onFrameChanged.subscribe((frame) => advance(frame), false);
  const unsubscribeState = player.onStateChanged.subscribe((state) => {
    if (paused === state.paused) return;
    paused = state.paused;
    const frame = player.onFrameChanged.current;
    if (paused) {
      if (reversing) player.requestSeek(frame);
      setDirection(1, frame);
    } else {
      // Allow the player's play command to finish its end-of-timeline reset first.
      queueMicrotask(() => {
        if (!disposed) advance(player.onFrameChanged.current, true);
      });
    }
  }, false);
  let disposed = false;
  player.toggleLoop(false);

  return {
    select(next: PreviewMode) {
      if (mode === next) return;
      const frame = player.onFrameChanged.current;
      if (reversing && !paused) player.requestSeek(frame);
      mode = next;
      direction = next === "reverse" ? -1 : 1;
      if (direction === 1) setDirection(1, frame);
      player.toggleLoop(next === "loop");
      advance(frame, true);
    },
    dispose() {
      disposed = true;
      unsubscribeFrame();
      unsubscribeState();
      setDirection(1, player.onFrameChanged.current);
    },
  };
}
