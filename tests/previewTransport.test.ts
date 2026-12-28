import { ValueDispatcher, type PlayerState } from "@motion-canvas/core";
import { describe, expect, it, vi } from "vitest";
import { attachPreviewTransport, PreviewFrameRate } from "../editor/workspace/previewTransport";

describe("preview frame rate", () => {
  it("counts presented frames once, even when playback skips or reverses", () => {
    const meter = new PreviewFrameRate(0, 0);
    expect(meter.read(250, 30)).toBeNull();
    for (let i = 1; i <= 10; i++) {
      meter.record(i * 3, i * 50);
      meter.record(i * 3, i * 50);
    }
    expect(meter.read(500, 30)).toBe(20);
    for (let i = 1; i <= 10; i++) meter.record(30 - i * 3, 500 + i * 50);
    expect(meter.read(1000, 30)).toBe(20);
    expect(meter.read(1500, 30)).toBe(10);
    expect(meter.read(2000, 30)).toBe(0);
  });

  it("recovers after a stall and respects fractional timeline rates", () => {
    const meter = new PreviewFrameRate(42, 500);
    expect(meter.read(1500, 29.97)).toBe(0);
    for (let i = 1; i <= 30; i++) meter.record(42 + i, 1500 + i * 1000 / 30);
    expect(meter.read(2500, 29.97)).toBe(29.97);
    expect(meter.read(2500, 30)).toBe(30);
    expect(meter.read(2540, 30)).toBe(29);
  });
});

function setup() {
  const frame = new ValueDispatcher(0);
  const duration = new ValueDispatcher(12);
  const state = new ValueDispatcher<PlayerState>({
    paused: true, loop: true, muted: false, volume: 1, speed: 1,
  });
  const player = {
    clampRange: (value: number) => Math.min(duration.current, Math.max(0, value)),
    onFrameChanged: frame.subscribable,
    onDurationChanged: duration.subscribable,
    onStateChanged: state.subscribable,
    requestSeek: vi.fn(),
    toggleLoop: (loop: boolean) => { state.current = { ...state.current, loop }; },
    togglePlayback: (play: boolean) => { state.current = { ...state.current, paused: !play }; },
  };
  const changeDirection = vi.fn();
  const reverseClockFrame = vi.fn(() => frame.current - 1);
  const transport = attachPreviewTransport(player, () => true, changeDirection, reverseClockFrame);
  async function play() {
    player.togglePlayback(true);
    await Promise.resolve();
  }
  return { frame, state, player, transport, changeDirection, reverseClockFrame, play };
}

describe("preview playback modes", () => {
  it("starts in single-play mode, stops at the last frame, and can replay", async () => {
    const { frame, state, player, transport, play } = setup();
    expect(state.current.loop).toBe(false);
    await play();
    frame.current = 11;
    expect(state.current.paused).toBe(true);
    await play();
    expect(player.requestSeek).toHaveBeenLastCalledWith(0);
    transport.select("loop");
    expect(state.current.loop).toBe(true);
    frame.current = 12;
    expect(state.current.paused).toBe(false);
    transport.dispose();
  });

  it("starts reverse playback from the end when at the beginning and stops at the start", async () => {
    const { frame, state, player, transport, changeDirection, reverseClockFrame, play } = setup();
    transport.select("reverse");
    await play();
    expect(changeDirection).toHaveBeenLastCalledWith(-1, 11);
    expect(player.requestSeek).toHaveBeenLastCalledWith(11);
    reverseClockFrame.mockReturnValue(8);
    frame.current = 11;
    expect(player.requestSeek).toHaveBeenLastCalledWith(8);
    frame.current = 0;
    expect(state.current.paused).toBe(true);
    expect(changeDirection).toHaveBeenLastCalledWith(1, 0);
    transport.dispose();
  });

  it("reverses at both ends in ping-pong mode and resumes its current direction", async () => {
    const { frame, state, player, transport, changeDirection, play } = setup();
    transport.select("pingPong");
    await play();
    frame.current = 11;
    expect(changeDirection).toHaveBeenLastCalledWith(-1, 11);
    expect(player.requestSeek).toHaveBeenLastCalledWith(10);
    frame.current = 7;
    player.togglePlayback(false);
    expect(player.requestSeek).toHaveBeenLastCalledWith(7);
    await play();
    expect(changeDirection).toHaveBeenLastCalledWith(-1, 7);
    expect(player.requestSeek).toHaveBeenLastCalledWith(6);
    frame.current = 0;
    expect(changeDirection).toHaveBeenLastCalledWith(1, 0);
    expect(state.current.paused).toBe(false);
    transport.dispose();
  });
});
