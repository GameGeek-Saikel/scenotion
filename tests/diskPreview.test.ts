import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cacheStatus, cachedFrame, cachedPlayback, stopCachedPlayback, watchCache, type CacheStatus,
} from "../editor/narration/diskPreview";

vi.mock("../editor/narration/api", () => ({ BASE: "/cache", readJson: async () => undefined }));

class Clip extends EventTarget {
  src = "";
  paused = true;
  currentTime = 0;
  readyState = 0;
  seeking = false;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  removeAttribute() { this.src = ""; }
  load() { this.dispatchEvent(new Event("emptied")); }
  ready() {
    this.readyState = 2;
    this.seeking = false;
    this.dispatchEvent(new Event("loadeddata"));
  }
}

let clips: Clip[];
let cleanup: () => void;
const draw = vi.fn();
const context = { canvas: { width: 320, height: 180 }, drawImage: draw, resetTransform() {} } as unknown as CanvasRenderingContext2D;
const render = (time: number, playing = true) => cachedFrame(context, "v1", "en", time, 30, playing);

beforeEach(() => {
  clips = [];
  draw.mockClear();
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout }));
  vi.stubGlobal("document", { createElement() { const clip = new Clip(); clips.push(clip); return clip; } });
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const player = {
    onStateChanged: { current: { paused: false }, subscribe: () => () => {} },
    onFrameChanged: { current: 0 },
  } as unknown as Parameters<typeof watchCache>[4];
  cleanup = watchCache("test", "v1", "en", false, player);
  cacheStatus.value = { keys: ["a", "b", "c"], step: 60 } as CacheStatus;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("warms two segments once and starts a mid-segment seek before media loads", async () => {
  const frame = render(1.5);
  expect(clips).toHaveLength(2);
  expect(clips[0].currentTime).toBe(1.5);
  expect(clips[1].currentTime).toBe(0);
  clips.forEach(video => video.ready());
  expect(await frame).toBe(true);
  expect(await render(1.5)).toBe(true);
  expect(clips).toHaveLength(2);
  expect(await render(2)).toBe(true);
  expect(clips[0].src).toBe("");
  expect(clips[1].paused).toBe(false);
  expect(clips).toHaveLength(3);
  expect(await render(2.5, false)).toBe(false);
  expect(clips[1].paused).toBe(true);
  expect(clips[1].currentTime).toBe(.5);
  expect(draw).toHaveBeenCalledTimes(3);
});

it("falls back after one frame and preserves the warmed video for the next draw", async () => {
  const pending = render(0);
  await vi.advanceTimersByTimeAsync(34);
  expect(await pending).toBe(false);
  clips[0].ready();
  expect(await render(1 / 30)).toBe(true);
  expect(clips).toHaveLength(2);
  expect(draw).toHaveBeenCalledOnce();
});

it("ignores late media events after pausing, replacing a key or changing the segment", async () => {
  const paused = render(0);
  stopCachedPlayback();
  clips[0].ready();
  expect(await paused).toBe(false);
  expect(cachedPlayback.peek()).toBe(false);
  const replaced = render(2);
  cacheStatus.value = { ...cacheStatus.peek()!, keys: ["a", "new", "c"] };
  clips[1].ready();
  expect(await replaced).toBe(false);
  const obsolete = render(2);
  const current = render(4);
  clips[2].ready();
  expect(await obsolete).toBe(false);
  expect(await current).toBe(true);
  expect(draw).toHaveBeenCalledOnce();
});
