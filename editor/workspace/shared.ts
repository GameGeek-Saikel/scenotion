import { computed, signal } from "@preact/signals";
import {
  activeAudioLane,
  phase,
  busy,
  state,
  current,
} from "../narration/studio";

export const panel = signal<
  "inspector" | "script" | "voice" | "video" | "effects" | "original" | "mixer" | "videoTrack" | "transition"
>("inspector");
export const showInspector = signal(localStorage.getItem("scenotion.inspector") !== "false");
export const activeVideoLane = signal(0);
export const selectedTrack = signal("");
export const mixerMute = signal<{ muted: (lane: number) => boolean; toggle: (lane: number) => void } | null>(
  null,
);
export const inspectorLane = signal(-1);
export { activeAudioLane };
export const editTool = signal<"select" | "blade" | "trim">("select");
export const blade = computed(() => editTool.value === "blade");
export const snapping = signal(localStorage.getItem("scenotion.snapping") !== "false");
export const selectedVideo = signal("");
export const selectedAudio = signal("");
export const boxSelection = signal<ReadonlySet<string>>(new Set());
export function pictureSelection() {
  if (panel.value === "video" || panel.value === "effects") return selectedVideo.value;
  if (panel.value === "original")
    return current()?.originals.find((c) => c.id === selectedAudio.value)?.videoId;
}
export const poster = signal("");
export const locked = () => busy.value || phase.value !== "idle" || !state.value;
export { emptyPicture as needsVideo } from "../narration/studio";

export function openPanel(next: typeof panel.value, lane = -1) {
  if (phase.value === "idle") {
    selectedTrack.value = "";
    if (boxSelection.peek().size) boxSelection.value = new Set();
    if (next !== "original") selectedAudio.value = "";
    if (next !== "video" && next !== "effects") selectedVideo.value = "";
    inspectorLane.value = lane;
    panel.value = next;
    showInspector.value = true;
  }
}

export function timecode(frame: number, fps: number) {
  const rate = Math.max(1, Math.round(fps));
  const seconds = Math.floor(frame / rate);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60, frame % rate]
    .map((unit) => String(unit).padStart(2, "0"))
    .join(":");
}

export function parseTimecode(value: string, fps: number): number | undefined {
  const match = /^(\d{1,6}):(\d{1,2}):(\d{1,2}):(\d{1,3})$/.exec(value.trim());
  if (!match) return;
  const [hours, minutes, seconds, offset] = match.slice(1).map(Number);
  const rate = Math.max(1, Math.round(fps));
  if (minutes < 60 && seconds < 60 && offset < rate)
    return ((hours * 60 + minutes) * 60 + seconds) * rate + offset;
}

export function time(seconds: number, precision = 0) {
  const scale = 10 ** precision;
  const units = Math.round(Math.max(0, seconds) * scale);
  const whole = Math.floor(units / scale);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(whole / 3600);
  return (
    (hours ? pad(hours) + ":" : "") +
    pad(Math.floor(whole / 60) % 60) +
    ":" +
    pad(whole % 60) +
    (precision ? "." + String(units % scale).padStart(precision, "0") : "")
  );
}
