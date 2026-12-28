/** @jsxImportSource preact */
import { useApplication } from "@scenotion/ui";
import { Ban, GripVertical, Link2, Trash2, Unlink, X } from "lucide-preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { audioCode, VOICE_LANE } from "../../src/narration/lanes";
import {
  blockedTrackEdit, editMediaTrack, linkedTracks, remapLane,
  type MediaKind, type TrackEdit,
} from "../../src/narration/trackEdit";
import { t } from "../i18n/messages";
import { engine } from "../narration/audio";
import { action, current, edit, locale, state, trackLocked } from "../narration/studio";
import { selection } from "./Binding";
import { useSequence } from "./sequence";
import { activeAudioLane, activeVideoLane, locked, inspectorLane, openPanel, panel, selectedTrack } from "./shared";

type Special = "captions" | "narration";
const holdDelayMs = 200;
type Drag = {
  kind: Special | MediaKind;
  name: string;
  pointer?: { x: number; y: number };
  over: boolean;
  blocked?: string;
  line?: number;
};
type Drop = { change: TrackEdit; name: string; revision: string; count: number };

export function toggleSpecialTrack(kind: Special) {
  const track = current();
  if (locked() || !track || (kind === "captions" ? trackLocked("caption") : trackLocked("audio", VOICE_LANE))) return;
  void action(async () => {
    await edit((script) => {
      (script[kind] ??= {})[track.locale] = !track[kind];
    });
    if (!track[kind]) return;
    selection.value = {};
    if (kind === "narration" && (panel.value === "voice" || inspectorLane.value === VOICE_LANE))
      openPanel("inspector");
  });
}

function sortPreview(group: HTMLElement, area: HTMLElement, kind: MediaKind, from: number) {
  // Hit-test the original slots, even while the rows animate or the group scrolls.
  const origin = group.getBoundingClientRect().top - group.scrollTop;
  const lanes = area.querySelectorAll<HTMLElement>(`[data-${kind}-lane]`);
  const rows = Array.from(group.querySelectorAll<HTMLElement>(".track-label"), (label, i) => {
    const box = label.getBoundingClientRect();
    return { label, clips: lanes[i], lane: Number(label.dataset.lane), top: box.top - origin, height: box.height };
  });
  const start = rows.findIndex((row) => row.lane === from);
  let destination: number | null = null;
  function insertion(y: number, groupTop: number) {
    const offset = groupTop - group.scrollTop;
    let slot = rows.findIndex((row, i) => y < offset + row.top + row.height / 2 + (i < start ? 1 : 0));
    if (slot < 0) slot = rows.length;
    const row = rows[slot > start ? slot - 1 : slot];
    return { to: row.lane, line: offset + row.top + (slot > start ? row.height : 0) };
  }
  function move(to: number | null) {
    if (to === destination) return;
    destination = to;
    for (const { label, clips, lane, height } of rows) {
      const next = to === null ? lane : remapLane(lane, { kind, from, to });
      // Video lanes are displayed in descending order.
      const shift = (next - lane) * height * (kind === "video" ? -1 : 1);
      label.style.translate = clips.style.translate = shift ? `0 ${shift}px` : "";
      if (lane === from) clips.toggleAttribute("data-dragging", to !== null);
    }
  }
  return { insertion, move, reset: () => move(null) };
}

export function TrackDrag() {
  const { player } = useApplication();
  const { allVideo } = useSequence();
  const layer = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [drag, show] = useState<Drag | null>(null);
  const [pending, ask] = useState<Drop | null>(null);
  const video = useRef(allVideo);
  video.current = allVideo;

  function commit(drop: Drop, linked?: "remove" | "unlink") {
    const { change, revision } = drop;
    return action(async () => {
      const data = state.peek()!;
      const track = current()!;
      if (linked && revision !== data.revision) throw Error(t("trackChanged"));
      const reason = blockedTrackEdit(data.script, track, change, linked === "remove");
      if (reason) throw Error(t(reason));
      const audio = change.kind === "audio";
      const solo = engine.solo.peek();
      player.togglePlayback(false);
      await edit((script) => editMediaTrack(script, data.tracks, track, video.current, change, linked));
      const active = audio ? activeAudioLane : activeVideoLane;
      const count = audio ? current()!.audioCount : current()!.videoCount;
      active.value = change.to ?? Math.min(change.from, count - 1);
      if (audio && solo >= 0) {
        engine.solo.value = remapLane(solo, change);
        engine.update(current()!);
      }
      selection.value = {};
      if (change.to === null) openPanel("inspector");
      else {
        openPanel(audio ? "mixer" : "videoTrack", change.to);
        selectedTrack.value = audio ? audioCode(change.to) : "V" + (change.to + 1);
      }
    });
  }
  useLayoutEffect(() => {
    if (pending) dialog.current?.showModal();
  }, [pending]);

  useLayoutEffect(() => {
    const root = layer.current!.parentElement!;
    const labels = root.querySelector<HTMLElement>(".lanes")!;
    const area = root.querySelector<HTMLElement>(".scroll")!;
    let cancel: (() => void) | undefined;
    let suppress = false;
    function start(e: PointerEvent) {
      if (locked() || e.button !== 0 || !e.isPrimary || cancel) return;
      suppress = false;
      const target = e.target as Element;
      const row = target.closest<HTMLElement>("[data-track-kind]");
      if (!row || row.dataset.trackLocked === "true" || row.querySelector(".track-rename") ||
          target.closest("button:not(.track-name), input, select, [role=menu]")) return;
      const handle = target.closest<HTMLElement>(".track-name") ?? row;
      const group = row.parentElement!;
      const kind = row.dataset.trackKind as Drag["kind"];
      const from = Number(row.dataset.lane);
      const special = kind === "captions" || kind === "narration";
      const name = (row.querySelector("b")?.textContent + " " +
        (row.querySelector(".track-name span")?.textContent ??
          t(kind === "captions" ? "caption" : "narrationTrack"))).trim();
      const data = state.peek()!;
      const track = current()!;
      const blocked = special ? undefined : blockedTrackEdit(data.script, track, { kind, from, to: null });
      let moving = false;
      let preview: ReturnType<typeof sortPreview> | undefined;
      let frame = 0;
      const controller = new AbortController();
      const { signal } = controller;
      const activate = () => {
        row.dataset.dragging = "true";
        root.dataset.draggingTrack = "true";
      };
      const invalid = () => locked() || !row.isConnected || track.locale !== locale.peek();
      const finish = () => {
        window.clearTimeout(hold);
        controller.abort();
        cancelAnimationFrame(frame);
        cancel = undefined;
        if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
        delete row.dataset.dragging;
        delete root.dataset.draggingTrack;
        preview?.reset();
        show(null);
        suppress = moving;
      };
      cancel = finish;
      handle.setPointerCapture(e.pointerId);
      // A quick click selects or renames. A drag skips the hold delay.
      const hold = window.setTimeout(() => {
        if (invalid()) return finish();
        activate();
        show({ kind, name, over: false, blocked });
      }, holdDelayMs);
      const move = (event: PointerEvent, end = false) => {
        if (event.pointerId !== e.pointerId) return;
        const { clientX: x, clientY: y } = event;
        if (invalid()) return finish();
        if (!moving) {
          if (Math.hypot(x - e.clientX, y - e.clientY) < 5) {
            if (end) finish();
            return;
          }
          window.clearTimeout(hold);
          moving = true;
          activate();
        }
        cancelAnimationFrame(frame);
        const bounds = root.getBoundingClientRect();
        const rect = area.getBoundingClientRect();
        const region = group.getBoundingClientRect();
        const over = x >= rect.left && x < rect.left + area.clientWidth &&
          y >= labels.firstElementChild!.getBoundingClientRect().bottom && y < rect.top + area.clientHeight;
        let line: number | undefined;
        let to: number | null = null;
        let reason = blocked;
        if (!special && x >= region.left && x < region.right && y >= region.top && y < region.bottom) {
          preview ??= sortPreview(group, area, kind, from);
          const slot = preview.insertion(y, region.top);
          if (slot.to !== from) {
            to = slot.to;
            reason = blockedTrackEdit(data.script, track, { kind, from, to });
            line = Math.max(region.top, Math.min(region.bottom, slot.line)) - bounds.top;
          }
          const step = y < region.top + 14 ? -5 : y > region.bottom - 14 ? 5 : 0;
          if (step && !end) frame = requestAnimationFrame(() => {
            const before = group.scrollTop;
            group.scrollTop += step;
            if (before !== group.scrollTop) move(event);
          });
        }
        preview?.move(reason ? null : to);
        if (!end) {
          show({ kind, name, over, blocked: reason, line, pointer: { x: x - bounds.left, y: y - bounds.top } });
          return;
        }
        // Keep the preview in place until the saved order replaces it.
        const settle = to !== null && !reason ? preview?.reset : undefined;
        if (settle) preview = undefined;
        finish();
        if (reason || (!over && to === null)) return;
        if (kind === "captions" || kind === "narration") return toggleSpecialTrack(kind);
        const change = { kind, from, to };
        const { count } = linkedTracks(track, change);
        const drop = { name, change, revision: data.revision, count };
        if (count) ask(drop);
        else void commit(drop).finally(settle);
      };
      handle.addEventListener("pointermove", (event) => move(event), { signal });
      handle.addEventListener("pointerup", (event) => move(event, true), { signal });
      handle.addEventListener("pointercancel", finish, { signal });
      handle.addEventListener("lostpointercapture", finish, { signal });
      window.addEventListener("blur", finish, { signal });
      window.addEventListener("keydown", (key) => {
        if (key.key === "Escape") {
          key.preventDefault();
          finish();
          suppress = true;
        }
      }, { signal, capture: true });
    }
    function click(e: MouseEvent) {
      if (suppress && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      }
      suppress = false;
    }
    labels.addEventListener("pointerdown", start);
    labels.addEventListener("click", click, true);
    return () => {
      cancel?.();
      labels.removeEventListener("pointerdown", start);
      labels.removeEventListener("click", click, true);
    };
  }, [player]);

  const closing = drag?.kind === "captions" || drag?.kind === "narration";
  const syncBlocked = pending && blockedTrackEdit(state.value!.script, current()!, pending.change, true);
  const Icon = drag?.blocked ? Ban : closing ? X : Trash2;
  const hint = drag?.blocked ?? (closing
    ? (drag?.over ? "releaseCloseTrack" : "dropCloseTrack")
    : (drag?.over ? "releaseDeleteTrack" : "dropDeleteTrack"));
  return <>
    <div ref={layer} class="track-drag-layer">
      {drag && <>
        <div class="track-drop" role="status" data-held={!drag.pointer} data-over={drag.over}
          data-sorting={!!drag.pointer && !closing && !drag.over} data-blocked={!!drag.blocked}>
          <div><Icon /><strong>{t(hint)}</strong>
            <small>{!closing && !drag.pointer ? t("trackSortHint") : drag.name} · {t("dragCancel")}</small>
          </div>
        </div>
        {drag.line !== undefined && <div class="track-insert" data-blocked={!!drag.blocked} style={{ top: drag.line }} />}
        {drag.pointer && <div class="track-ghost" style={{ left: drag.pointer.x, top: drag.pointer.y }}>
          <GripVertical /><span>{drag.name}</span>
        </div>}
      </>}
    </div>
    {pending && <dialog ref={dialog} class="track-choice" aria-labelledby="track-choice-title"
      onClose={() => ask(null)}>
      <h2 id="track-choice-title">{t("deleteTrack")} · {pending.name}</h2>
      <p>{t("linkedTrackCount").replace("%count%", String(pending.count))}</p>
      <form method="dialog">
        <button value="unlink" onClick={() => commit(pending, "unlink")}>
          <Unlink />{t("unlinkTrack")}
        </button>
        <button value="remove" class="danger" disabled={!!syncBlocked} onClick={() => commit(pending, "remove")}>
          <Link2 />{t("deleteLinkedTrack")}
        </button>
        {syncBlocked && <small>{t(syncBlocked)}</small>}
        <button value="cancel" autofocus>{t("cancel")}</button>
      </form>
    </dialog>}
  </>;
}
