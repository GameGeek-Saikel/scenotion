import { useApplication } from "@scenotion/ui";
import { runtime } from "../plugins/state";
import { clipDuration, minLength, type Original } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { action, current, error, reapply, revert, saveProject } from "../narration/studio";
import { pick, selection } from "./Binding";
import { requestClipDelete } from "./BoxEdit";
import { uid, useSequence } from "./sequence";
import {
  activeAudioLane, activeVideoLane, boxSelection, locked, openPanel, panel,
  selectedAudio, selectedVideo, snapping,
} from "./shared";
import { useClipClipboard } from "./useClipClipboard";

export function toggleSnapping() {
  snapping.value = !snapping.value;
  localStorage.setItem("scenotion.snapping", String(snapping.value));
}

export function splitSound(
  originals: Original[],
  change: (next: Original[], cut: { left: string; right: string }) => void,
  id: string,
  time: number,
) {
  const c = originals.find((c) => c.id === id);
  if (!c || time - c.start < minLength || c.start + clipDuration(c) - time < minLength) {
    error.value = t("splitHint");
    return;
  }
  const cut = c.in + (time - c.start) * c.speed;
  const right = { ...c, id: uid(), start: time, in: cut };
  selectedAudio.value = right.id;
  pick({ kind: "original", id: right.id });
  openPanel("original");
  change(originals.flatMap((a) => (a === c ? [{ ...a, out: cut }, right] : [a])), { left: id, right: right.id });
}

export function editHistory(forward = false) {
  void action(async () => {
    await (forward ? reapply : revert)();
    selection.value = {};
    selectedAudio.value = selectedVideo.value = "";
    activeVideoLane.value = Math.min(activeVideoLane.value, (current()?.videoCount ?? 1) - 1);
    activeAudioLane.value = Math.min(activeAudioLane.value, (current()?.audioCount ?? 1) - 1);
    openPanel("inspector");
  });
}

export function saveCurrent() {
  const focused = document.activeElement as HTMLElement | null;
  const form = focused?.closest("form");
  if (form && !form.hasAttribute("data-autosave")) {
    form.requestSubmit();
    return;
  }
  if (focused?.matches(".inspector input, .frame-params input")) focused.blur();
  if (!locked()) void action(saveProject);
}

export function useEditing() {
  const { player } = useApplication();
  const { split, remove, removeAudio, video, originals, changeAudio, allVideo } = useSequence();
  const audio = panel.value === "original" && originals.some((c) => c.id === selectedAudio.value);
  function cut() {
    player.togglePlayback(false);
    if (audio) splitSound(originals, changeAudio, selectedAudio.value, player.status.time);
    else split();
  }
  function discard(ripple = false) {
    if (panel.value === "transition") {
      player.togglePlayback(false);
      runtime.effects?.remove();
      return;
    }
    if (boxSelection.value.size) {
      player.togglePlayback(false);
      requestClipDelete(ripple);
      return;
    }
    if (audio) {
      removeAudio(selectedAudio.value, ripple);
      selectedAudio.value = "";
      selection.value = {};
      openPanel("inspector");
    } else if (
      (panel.value === "video" || panel.value === "effects") &&
      video.some((c) => c.id === selectedVideo.value)
    )
      remove(selectedVideo.value, ripple);
  }
  const clipboard = useClipClipboard(allVideo);
  return { cut, discard, clipboard };
}
