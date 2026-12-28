import { timeX } from "./timeAxis";
import { useApplication } from "@scenotion/ui";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { clipItems } from "../../src/narration/clipSelection";
import { insertionBoundary } from "../../src/narration/mediaEdit";
import { t } from "../i18n/messages";
import { action, state } from "../narration/studio";
import { measure } from "../narration/sources";
import { visibleMedia } from "../narration/mediaLanguages";
import { comparison } from "../narration/compare";
import { editPreview } from "./EditPreview";
import { addSound } from "./Audio";
import { clipSnap, showEdit, showSnap } from "./ClipSnap";
import { useSequence } from "./sequence";
import { locked } from "./shared";
import { edgeScroll, laneAt } from "./TrackGesture";
import { focusLanguage } from "./Comparison";

// Pointer capture avoids the platform drag image and its throttled dragover events.
export function useAssetDrop(zoom: number, tracks: RefObject<HTMLElement | null>, tag: string) {
  const { player } = useApplication();
  const sequence = useSequence(undefined, tag);
  const latest = useRef({ sequence, zoom });
  latest.current = { sequence, zoom };
  useLayoutEffect(() => {
    const root = tracks.current!;
    let cancel: (() => void) | undefined;
    function start(origin: PointerEvent) {
      if (origin.button !== 0 || !origin.isPrimary || locked()) return;
      const target = (origin.target as Element).closest<HTMLElement>('.asset[data-source][draggable="true"]');
      if (!target?.dataset.source || !visibleMedia(target.dataset.source, tag)) return;
      const asset = target;
      const source = asset.dataset.source!;
      const audio = asset.dataset.stream !== undefined;
      const index = Number(asset.dataset.stream ?? 0);
      const group = root.querySelector<HTMLElement>(".strip .track-group." + (audio ? "audios" : "videos"))!;
      const { sequence: { allVideo, lengthOf, add }, zoom } = latest.current;
      let duration = lengthOf(source, audio, index);
      let dragged = false;
      let latestEvent = origin;
      const controller = new AbortController();
      const options = { signal: controller.signal };
      function placement() {
        const strip = group.parentElement!;
        const line = document.createElement("i");
        line.className = "insert-line";
        const track = state.peek()!.tracks[tag];
        const fixed = clipItems(track, allVideo);
        const preview = editPreview(strip, state.peek()!.script, track, zoom);
        const key = audio ? "original:#incoming" : "video:#incoming";
        const moving = new Set([key]);
        let span = -1;
        let snap: ReturnType<typeof clipSnap>;
        let row: HTMLElement | undefined;
        function clear() {
          preview.clear();
          row?.removeAttribute("data-target");
          line.remove();
          showSnap(strip, undefined, zoom);
          delete strip.dataset.editMode;
        }
        function draw(e: PointerEvent) {
          // Read geometry before moving the overlay to avoid synchronous layout on each move.
          const bounds = strip.getBoundingClientRect();
          const next = laneAt(group, e.clientY);
          if (next !== row) {
            clear();
            row = next;
            row?.setAttribute("data-target", "");
          }
          if (!row || row.inert) return;
          if (!line.isConnected) row.appendChild(line);
          if (span !== duration) {
            span = duration;
            snap = clipSnap(fixed, [{ start: 0, end: span }], player.status.time, zoom,
              audio ? 0 : player.status.fps);
          }
          const dx = timeX(e.clientX, bounds);
          const lane = Number(audio ? row.dataset.audioLane : row.dataset.videoLane);
          const insert = e.shiftKey && !(comparison.peek() && (e.ctrlKey || e.metaKey));
          const seam = insert
            ? insertionBoundary(fixed, audio ? "audio" : "video", lane, dx / zoom) : undefined;
          const { delta, guide } = seam === undefined ? snap(fixed.length ? dx : 0, e.altKey, true)
            : { delta: seam, guide: seam };
          line.style.insetInlineStart = "clamp(0px," + delta * zoom + "px,100% - 3px)";
          showSnap(strip, guide, zoom);
          const item = { key, lane, start: delta, end: delta + span, duration: audio ? undefined : span };
          const reason = span > 0 ? preview.draw([...fixed, item], moving, insert, true) : undefined;
          showEdit(strip, e, t(reason ?? (insert ? "insertEdit" : "overwriteEdit")), bounds);
          return { lane, start: delta, insert };
        }
        return { draw, clear, scroll: edgeScroll(strip.parentElement!, draw, group) };
      }
      let active: ReturnType<typeof placement> | undefined;
      function reset() {
        active?.scroll.stop();
        active?.clear();
        active = undefined;
      }
      function update(e: PointerEvent) {
        const rect = group.getBoundingClientRect();
        const view = group.closest(".scroll")!.getBoundingClientRect();
        if (e.clientX < view.left || e.clientX >= view.right || e.clientY < rect.top || e.clientY >= rect.bottom) {
          reset();
          return;
        }
        active ??= placement();
        active.scroll.update(e);
        return active.draw(e);
      }
      function move(e: PointerEvent) {
        if (e.pointerId !== origin.pointerId) return;
        const first = !dragged;
        if (first) {
          if (Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) < 4) return;
          dragged = true;
          asset.setPointerCapture(e.pointerId);
          if (!duration && !audio) void measure(source, tag).then(value => {
            duration = value;
            if (!controller.signal.aborted) move(latestEvent);
          }).catch(() => {});
        }
        latestEvent = e;
        update(e);
        if (first) {
          asset.dataset.dragging = "";
          root.dataset.dragAsset = "";
        }
      }
      function end() {
        controller.abort();
        reset();
        delete root.dataset.dragAsset;
        delete asset.dataset.dragging;
        if (asset.hasPointerCapture(origin.pointerId)) asset.releasePointerCapture(origin.pointerId);
        if (dragged) {
          // Escape may precede pointerup by many frames. Discard only this gesture's click.
          const guard = new AbortController();
          const once = { capture: true, once: true, signal: guard.signal };
          window.addEventListener("pointerdown", () => guard.abort(), once);
          asset.addEventListener("click", e => {
            guard.abort();
            if (!e.detail) return;
            e.preventDefault();
            e.stopImmediatePropagation();
          }, once);
        }
        cancel = undefined;
      }
      function finish(e: PointerEvent) {
        if (origin.pointerId !== e.pointerId) return;
        const drop = dragged && !locked() && update(e);
        end();
        if (!drop || !focusLanguage(tag) || !visibleMedia(source, tag)) return;
        if (!audio) return add(source, drop);
        const media = state.peek()?.videos.find(v => v.file === source && v.audio);
        if (!media || (index !== 0 && !media.streams?.[index])) return;
        player.togglePlayback(false);
        void action(() => addSound(media, drop.start, index, drop.lane, { video: allVideo, insert: drop.insert }));
      }
      cancel?.();
      cancel = end;
      window.addEventListener("pointermove", move, options);
      window.addEventListener("pointerup", finish, options);
      window.addEventListener("pointercancel", end, options);
      window.addEventListener("blur", end, options);
      window.addEventListener("keydown", e => {
        if (e.key !== "Escape" || !dragged) return;
        e.preventDefault();
        end();
      }, { ...options, capture: true });
    }
    window.addEventListener("pointerdown", start, true);
    return () => { cancel?.(); window.removeEventListener("pointerdown", start, true); };
  }, [tag, player]);
}
