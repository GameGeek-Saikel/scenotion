import { signal } from "@preact/signals";
import type { Player } from "@motion-canvas/core";
import type { ProxyFormat } from "../../src/narration/projectSettings";
import { BASE, readJson } from "./api";

export type CacheStatus = {
  keys: (string | null)[];
  step: number;
  format: ProxyFormat;
  encoder: string;
  professionalEncoder?: string;
  speed: number;
  remainingSeconds?: number;
  height: number;
  running: boolean;
  manual: boolean;
  paused: boolean;
  error: string;
};
type Command = "auto" | "start" | "stop" | "status";
const idleDelay = 3000;

export const cacheStatus = signal<CacheStatus | undefined>(undefined);
export const cachedPlayback = signal(false);
export const cacheProblem = signal("");
let command: ((value: Command) => void) | undefined;
export function controlCache(value: Command) {
  command?.(value);
}

type PlayerSlot = { key: string; video: HTMLVideoElement };
let slots: PlayerSlot[] = [];
let active: { revision: string; locale: string; url: string } | undefined;

function release(slot: PlayerSlot) {
  slot.video.pause();
  slot.video.removeAttribute("src");
  slot.video.load();
}

export function stopCachedPlayback() {
  for (const slot of slots) if (!slot.video.paused) slot.video.pause();
  cachedPlayback.value = false;
}

// A cold seek may complete faster than rebuilding a graded frame from the original.
function waitForFrame(video: HTMLVideoElement) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timeout);
      video.removeEventListener("loadeddata", done);
      video.removeEventListener("seeked", done);
      video.removeEventListener("error", done);
      resolve();
    };
    const timeout = window.setTimeout(done, 65);
    video.addEventListener("loadeddata", done);
    video.addEventListener("seeked", done);
    video.addEventListener("error", done);
  });
}

export async function cachedFrame(
  ctx: CanvasRenderingContext2D | null,
  revision: string,
  locale: string,
  time: number,
  fps: number,
  playing: boolean,
) {
  const status = cacheStatus.peek();
  if (!active || active.revision !== revision || active.locale !== locale || !status) return false;
  const frame = Math.round(time * fps);
  const segment = Math.floor(frame / status.step);
  const keys = status.keys.slice(segment, segment + 2);
  for (const slot of slots) if (!keys.includes(slot.key)) release(slot);
  slots = slots.filter((slot) => keys.includes(slot.key));
  for (const key of keys) {
    if (!key || slots.some((slot) => slot.key === key)) continue;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = active.url + "&key=" + key;
    slots.push({ key, video });
  }
  const video = slots.find((slot) => slot.key === keys[0])?.video;
  if (!video || video.error) return false;
  const owner = active;
  if (playing && (video.readyState < 2 || video.seeking)) await waitForFrame(video);
  if (owner !== active || video.readyState < 2 || video.seeking) return false;
  const offset = (frame - segment * status.step) / fps;
  if (!playing) video.pause();
  const drift = Math.abs(video.currentTime - offset);
  if (drift > (playing ? Math.max(2 / fps, 0.075) : 0.5 / fps)) {
    video.currentTime = offset;
    if (!playing) return false;
    if (video.paused) void video.play().catch(() => {});
    await waitForFrame(video);
    if (owner !== active || video.readyState < 2 || video.seeking) return false;
  }
  if (!playing || !ctx) return false;
  if (video.paused) void video.play().catch(() => {});
  ctx.resetTransform();
  ctx.drawImage(video, 0, 0, ctx.canvas.width, ctx.canvas.height);
  cachedPlayback.value = true;
  return true;
}

export function watchCache(project: string, revision: string, locale: string, auto: boolean, player: Player) {
  const url = BASE + "/preview-cache?project=" + encodeURIComponent(project);
  const owner = (active = { revision, locale, url });
  const abort = new AbortController();
  let timer = 0;
  let lastInput = performance.now();
  let busy = false;
  let queued: Command | undefined;
  let stopped = false;
  const input = (event: Event) => {
    // Hovering over the status indicator must not restart the renderer.
    if (event.type === "pointermove" && !(event as PointerEvent).buttons) return;
    const status = cacheStatus.peek();
    const wasIdle = performance.now() - lastInput >= idleDelay;
    lastInput = performance.now();
    if (wasIdle && status?.running && !status.manual && !status.paused) void poll();
  };
  for (const name of ["pointerdown", "pointermove", "wheel", "keydown"])
    window.addEventListener(name, input, { signal: abort.signal, passive: true });
  const poll = async (request: Command = "status") => {
    if (active !== owner) return;
    if (busy) {
      if (!queued || request === "start" || request === "stop") queued = request;
      return;
    }
    busy = true;
    clearTimeout(timer);
    const idle =
      player.onStateChanged.current.paused &&
      performance.now() - lastInput >= idleDelay &&
      !document.querySelector("dialog[open], [data-drag-asset]");
    if (request === "stop") stopped = true;
    if (request === "start") stopped = false;
    if (request === "status" && auto && idle && !stopped) request = "auto";
    try {
      const result = await readJson<CacheStatus>(
        await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: abort.signal,
          body: JSON.stringify({ revision, locale, command: request, idle, frame: player.onFrameChanged.current }),
        }),
      );
      if (active !== owner) return;
      cacheStatus.value = result;
      cacheProblem.value = result.error;
      if (!cachedPlayback.peek() && player.onStateChanged.current.paused && result.keys.length)
        void cachedFrame(null, revision, locale, player.status.time, player.status.fps, false);
    } catch (error) {
      if (active === owner) cacheProblem.value = String(error);
    } finally {
      busy = false;
      if (active === owner) {
        if (queued) {
          const next = queued;
          queued = undefined;
          void poll(next);
        } else {
          const status = cacheStatus.peek();
          if (!status || status.running || (auto && !stopped && !status.error && status.keys.includes(null)))
            timer = window.setTimeout(() => void poll(), 1500);
        }
      }
    }
  };
  const unsubscribe = player.onStateChanged.subscribe(({ paused }) => {
    if (paused) stopCachedPlayback();
    if (cacheStatus.peek()?.running) void poll();
  }, false);
  command = (request) => void poll(request);
  void poll();
  return () => {
    abort.abort();
    clearTimeout(timer);
    unsubscribe();
    if (active !== owner) return;
    stopCachedPlayback();
    slots.forEach(release);
    slots = [];
    active = command = undefined;
    cacheStatus.value = undefined;
    cacheProblem.value = "";
  };
}
