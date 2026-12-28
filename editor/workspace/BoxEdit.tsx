/** @jsxImportSource preact */
import { timeSign, timeX, dragTime } from "./timeAxis";
import { clipFrame } from "../../src/narration/frames";
import { signal } from "@preact/signals";
import { Link2, Unlink } from "lucide-preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { useApplication } from "@scenotion/ui";
import { clipItems, clipsLocked, deleteClips, linkedClips, moveClips, shiftedItems } from "../../src/narration/clipSelection";
import { editPreview } from "./EditPreview";
import { insertionBoundary } from "../../src/narration/mediaEdit";
import type { VideoClip } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { action, current, edit, error, seekAfterEdit, state } from "../narration/studio";
import { editScope, temporarySolo } from "../narration/compare";
import { clipSnap, showEdit, showSnap } from "./ClipSnap";
import { laneAt, trackGesture } from "./TrackGesture";
import { pick, selection } from "./Binding";
import { activeAudioLane, activeVideoLane, blade, boxSelection, locked, openPanel, panel, selectedAudio, selectedVideo } from "./shared";

// Carry the explicit single selection into a group, excluding linked highlights.
export function selectedKeys() {
  const keys = new Set(boxSelection.peek());
  if (keys.size) return keys;
  const active = panel.peek();
  const { caption, sound } = selection.peek();
  if ((active === "video" || active === "effects") && selectedVideo.peek())
    keys.add("video:" + selectedVideo.peek());
  else if (active === "original" && selectedAudio.peek()) keys.add("original:" + selectedAudio.peek());
  else if (active === "script" && caption) keys.add("caption:" + caption);
  else if (active === "voice" && sound) keys.add(sound.kind + ":" + sound.id);
  return keys;
}

export function selectClips(keys: Set<string>) {
  selection.value = {};
  openPanel("inspector");
  boxSelection.value = keys;
}

export function commitMarquee(e: PointerEvent, clips: HTMLElement[], dragged: boolean) {
  if (locked()) return;
  const additive = e.ctrlKey || e.metaKey || e.shiftKey;
  if (additive && !clips.length) return;
  if (!dragged) {
    const target = e.target as Element;
    if (target.closest("[data-clip-key], button, input, [role=button]")) return;
    selection.value = {};
    openPanel(target.closest(".track-group.videos") ? "videoTrack"
      : target.closest(".track-group.audios, .lane.narration") ? "mixer" : "inspector");
    return;
  }
  const keys = additive ? selectedKeys() : new Set<string>();
  for (const clip of clips) keys.add(clip.dataset.clipKey!);
  selectClips(keys);
}

export function beginClipGesture(
  e: PointerEvent, video: VideoClip[], zoom: number, player: ReturnType<typeof useApplication>["player"],
) {
  if (e.button !== 0 || blade.peek() || locked()) return;
  const target = e.target as Element;
  const clip = target.closest<HTMLElement>("[data-clip-key]");
  if (!clip || clip.matches(":disabled") || clip.closest("[inert]") || target.closest(".edge, .vo-clip i")) return;
  const key = clip.dataset.clipKey!;
  const media = clip.closest<HTMLElement>("[data-video-lane],[data-audio-lane]");
  function addToSelection() {
    const keys = selectedKeys();
    if (!e.shiftKey && keys.has(key)) keys.delete(key);
    else keys.add(key);
    selectClips(keys);
  }
  const scope = editScope();
  const solo = temporarySolo.peek();
  if (!solo && (e.ctrlKey || e.metaKey || (e.shiftKey && !media))) {
    e.preventDefault();
    e.stopPropagation();
    return addToSelection();
  }
  const grouped = !solo && boxSelection.peek().has(key);
  if ((!grouped && !media) || ((!e.shiftKey || solo) && target.closest(".clip-gain"))) return;
  const track = scope.solo ? { ...current()!, clipGroups: undefined } : current()!;
  const data = state.peek()!;
  const picked = grouped ? boxSelection.peek() : new Set([key]);
  const items = clipItems(track, video);
  const keys = linkedClips(items, picked);
  const anchor = items.find(item => item.key === key);
  if (!anchor) return;
  e.preventDefault();
  e.stopPropagation();
  player.togglePlayback(false);
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const strip = e.currentTarget as HTMLElement;
  const group = clip.closest<HTMLElement>(".track-group")!;
  const view = strip.parentElement!;
  const start = dragTime(e.clientX, view);
  const rect = clip.getBoundingClientRect();
  const nodes = [...strip.querySelectorAll<HTMLElement>("[data-clip-key]")]
    .filter(node => keys.has(node.dataset.clipKey!));
  const audio = media?.hasAttribute("data-audio-lane");
  const lane = audio ? "data-audio-lane" : "data-video-lane";
  const moving = [anchor, ...items.filter(item => item !== anchor && keys.has(item.key))];
  const kind = audio ? "audio" : "video";
  const first = moving.filter(c => picked.has(c.key) && c.lane === anchor.lane
    && (audio ? c.key.startsWith("original:") : c.key.startsWith("video:")))
    .sort((a, b) => a.start - b.start)[0] ?? anchor;
  const fps = player.status.fps;
  const fixed = items.filter(item => !keys.has(item.key));
  const snap = clipSnap(fixed, moving, player.status.time, zoom,
    moving.some(item => item.key.startsWith("video:")) ? fps : 0);
  const blocked = clipsLocked(data.script, items, keys);
  let delta = 0;
  let laneDelta = 0;
  let row: HTMLElement | undefined;
  let dragged = false;
  let changed = false;
  let preview: ReturnType<typeof editPreview> | undefined;

  function focus(seek: boolean) {
    if (grouped) return;
    selection.value = {};
    const id = key.slice(key.indexOf(":") + 1);
    if (audio) {
      activeAudioLane.value = anchor!.lane + laneDelta;
      selectedAudio.value = id;
      pick({ kind: "original", id });
      openPanel("original");
      if (seek) seekAfterEdit(anchor!.start);
    } else {
      activeVideoLane.value = anchor!.lane + laneDelta;
      selectedVideo.value = id;
      openPanel("video");
      if (seek) {
        const at = anchor!.start + (timeX(e.clientX, rect)) / zoom;
        seekAfterEdit(clipFrame(anchor!, fps, Math.floor(at * fps)) / fps);
      }
    }
  }

  trackGesture(e, (event) => {
    dragged = true;
    if (blocked) return;
    const dx = dragTime(event.clientX, view) - start;
    const next = media && laneAt(group, event.clientY);
    if (next !== row) {
      row?.removeAttribute("data-target");
      row = next ?? undefined;
      if (row !== media) row?.setAttribute("data-target", "");
    }
    laneDelta = row ? Number(row.getAttribute(lane)) - anchor.lane : 0;
    const dy = row ? row.getBoundingClientRect().top - media!.getBoundingClientRect().top : 0;
    const insert = event.shiftKey && !solo;
    const seam = insert && media ? insertionBoundary(fixed, kind,
      anchor.lane + laneDelta, (timeX(event.clientX, strip.getBoundingClientRect())) / zoom) : undefined;
    const position = seam === undefined ? snap(dx, event.altKey, !!laneDelta)
      : { delta: seam - first.start, guide: seam };
    delta = position.delta;
    const offsets = new Map<string, number>();
    changed = !!(delta || laneDelta);
    if (changed || seam !== undefined) {
      preview ??= editPreview(strip, data.script, track, zoom);
      const shifted = shiftedItems(items, keys, picked, delta, laneDelta, kind);
      const reason = preview.draw(shifted, keys, insert);
      if (insert && !reason) {
        shifted.forEach((c, i) => {
          if (keys.has(c.key)) offsets.set(c.key, c.start - items[i].start);
          if (c.key === first.key && media) position.guide = c.start;
        });
        for (const c of moving) {
          if (c.link && c.key.startsWith("caption:")) offsets.set(c.key, offsets.get(c.link) ?? delta);
        }
        changed = !!laneDelta || [...offsets.values()].some(offset => Math.abs(offset) > 1e-6);
      }
      if (media) showEdit(strip, event, t(reason ?? (insert ? "insertEdit" : "overwriteEdit")));
    } else {
      preview?.clear();
      delete strip.dataset.editMode;
    }
    showSnap(strip, position.guide, zoom);
    for (const node of nodes) {
      const y = picked.has(node.dataset.clipKey!) && node.closest("[" + lane + "]") ? dy : 0;
      node.dataset.groupMoving = "";
      node.style.translate = timeSign() * (offsets.get(node.dataset.clipKey!) ?? delta) * zoom + "px " + y + "px";
    }
  }, () => {
    preview?.clear();
    row?.removeAttribute("data-target");
    showSnap(strip, undefined, zoom);
    delete strip.dataset.editMode;
    for (const node of nodes) {
      delete node.dataset.groupMoving;
      node.style.removeProperty("translate");
    }
  }, (event) => {
    if (!dragged) return e.shiftKey && !solo ? addToSelection() : focus(true);
    if (blocked) {
      error.value = t("trackMoveLocked");
      return;
    }
    if (!changed) return;
    void action(async () => {
      if (data.revision !== state.peek()?.revision) throw Error(t("trackChanged"));
      await edit((script) => {
        const reason = moveClips(script, track, video, picked, delta, laneDelta,
          kind, { insert: event.shiftKey && !solo, tracks: data.tracks });
        if (reason) throw Error(t(reason));
      }, data, [], scope, (script, other) => {
        const candidates = new Set(picked);
        for (const members of script.clipGroups ?? [])
          if (members.some(id => keys.has(id))) members.forEach(id => candidates.add(id));
        const ids = new Set(clipItems(other, script.video ?? []).filter(item =>
          /^(video|original):/.test(item.key) && candidates.has(item.key)).map(item => item.key));
        if (!ids.size || ![...ids].some(id => !items.some(item => item.key === id))) return false;
        const reason = moveClips(script, other, script.video ?? [], ids, delta, laneDelta,
          kind, { insert: event.shiftKey && !solo, tracks: data.tracks });
        if (reason) throw Error(t(reason));
        return true;
      });
      focus(false);
    });
  }, { group });
}

const pending = signal<{ ripple: boolean; revision: string } | null>(null);

export function requestClipDelete(ripple: boolean) {
  pending.value = { ripple, revision: state.peek()!.revision };
}

export function ClipDelete({ video }: { video: VideoClip[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = pending.value;
  const picked = boxSelection.value;
  const track = current();
  const data = state.value;
  const items = request && track ? clipItems(track, video) : [];
  const linked = request ? linkedClips(items, picked) : picked;
  const count = linked.size - picked.size;
  const blocked = data && clipsLocked(data.script, items, linked);
  function commit(keys: ReadonlySet<string>) {
    pending.value = null;
    if (!request || !track || !data || !keys.size) return;
    void action(async () => {
      if (request.revision !== state.peek()?.revision) throw Error(t("trackChanged"));
      if (clipsLocked(data.script, items, keys)) throw Error(t("trackMoveLocked"));
      await edit((script) => {
        const reason = deleteClips(script, data.tracks, track, video, keys, request.ripple);
        if (reason) throw Error(t(reason));
      }, data);
      openPanel("inspector");
    });
  }
  useLayoutEffect(() => {
    if (!request) return;
    if (count) dialog.current?.showModal();
    else commit(picked);
  }, [request]);
  if (!request || !count) return null;
  return (
    <dialog ref={dialog} class="track-choice clip-choice" aria-labelledby="clip-choice-title"
      onClose={() => (pending.value = null)}>
      <h2 id="clip-choice-title">{t("deleteClips").replace("%count%", String(picked.size))}</h2>
      <p>{t("clipLinks").replace("%count%", String(count))}</p>
      <form method="dialog">
        <button value="unlink" onClick={() => commit(picked)}><Unlink />{t("unlinkTrack")}</button>
        <button value="remove" class="danger" disabled={!!blocked} onClick={() => commit(linked)}>
          <Link2 />{t("deleteLinkedTrack")}
        </button>
        {blocked && <small>{t("trackMoveLocked")}</small>}
        <button value="cancel" autofocus>{t("cancel")}</button>
      </form>
    </dialog>
  );
}
