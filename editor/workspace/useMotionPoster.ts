import { useApplication } from "@scenotion/ui";
import { useEffect, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { VideoClip } from "../../src/narration/video";
import { motionStill } from "../narration/sources";
import { state } from "../narration/studio";

type Listener = (url: string) => void;
type Request = { draw: () => Promise<HTMLCanvasElement>; listeners: Set<Listener> };
const queue = new Map<string, Request>();
const cache = new Map<string, string>();
let running = false;

// Keep one low-resolution scene in flight. The strip and the timeline share matching requests.
function schedule() {
  if (running || !queue.size) return;
  running = true;
  const next = async () => {
    const entry = queue.entries().next().value;
    if (entry) {
      const [key, request] = entry;
      try {
        const canvas = await request.draw();
        if (queue.get(key) === request) {
          const url = canvas.toDataURL("image/jpeg", .87);
          if (cache.size >= 96) cache.delete(cache.keys().next().value!);
          cache.set(key, url);
          for (const listener of request.listeners) listener(url);
        }
      } catch {
        // Missing motions retain the same fallback as the source monitor.
      } finally {
        if (queue.get(key) === request) queue.delete(key);
      }
    }
    running = false;
    schedule();
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(next, { timeout: 350 });
  else setTimeout(next, 32);
}

function subscribe(key: string, draw: Request["draw"], listener: Listener) {
  const saved = cache.get(key);
  if (saved) {
    cache.delete(key);
    cache.set(key, saved);
    listener(saved);
    return () => {};
  }
  const request = queue.get(key) ?? { draw, listeners: new Set<Listener>() };
  queue.set(key, request);
  request.listeners.add(listener);
  schedule();
  return () => {
    request.listeners.delete(listener);
    if (!request.listeners.size && queue.get(key) === request) queue.delete(key);
  };
}

export function useMotionPoster(element: RefObject<HTMLDivElement | null>, clip: VideoClip, language: string) {
  const { player } = useApplication();
  const motion = !clip.graphic && !clip.source.endsWith(".mp4");
  const revision = motion ? state.value?.revision : undefined;
  const at = clip.in + (clip.out - clip.in) * .5;
  const key = revision && JSON.stringify([revision, language, clip.source, at, clip.variables]);
  const [poster, setPoster] = useState<{ key: string; url: string }>();
  useEffect(() => {
    if (!key || !element.current || document.body.dataset.render) return;
    let unsubscribe: (() => void) | undefined;
    let cancel: (() => void) | undefined;
    let ready = false;
    const update = () => {
      if (ready) return;
      if (!player.onStateChanged.current.paused) {
        cancel?.();
        cancel = undefined;
      } else if (!cancel) {
        cancel = subscribe(key, () => motionStill(clip.source, language, at, clip.variables,
          { width: 256, height: 256, contain: true, thumbnail: true }), url => {
          ready = true;
          setPoster({ key, url });
        });
      }
    };
    function suspend() {
      unsubscribe?.();
      unsubscribe = undefined;
      cancel?.();
      cancel = undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        unsubscribe ??= player.onStateChanged.subscribe(update);
        update();
      } else {
        suspend();
        if (ready) {
          // Let the shared LRU own offscreen images. A long timeline can have thousands of cuts.
          ready = false;
          setPoster(undefined);
        }
      }
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
      suspend();
    };
  }, [key, element, player]);
  return key && poster?.key === key ? poster.url : undefined;
}
