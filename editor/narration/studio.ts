import type { TranscriptPreview } from "../../src/narration/transcription";
import { actionFor } from "../workspace/keymap";
import { toFrame } from "../../src/narration/frames";
import { VOICE_LANE } from "../../src/narration/lanes";
import { t, setProjectMessages } from "../i18n/messages";
import { runCommand, setEditorHost } from "../plugins/extensions";
import { signal } from "@preact/signals";
import { ProjectMetadata, Vector2, type Player, type Project } from "@motion-canvas/core";
import { defaultProxySettings, playbackFormat, type ProjectSettings } from "../../src/narration/projectSettings";
import { runtime, availableLanguages } from "../plugins/state";
import { selectSceneLanguage } from "../../src/i18n/catalog";
import { setLocale } from "../../src/i18n/locale";
import {
  isTrackLocked,
  slugify,
  type NarrationLocale,
  type NarrationScript,
  type TrackKind,
  type VoiceTake,
} from "../../src/narration/model";
import { type Studio, outputTime, sourceTime, timeline } from "../../src/narration/timeline";
import type { VideoClip } from "../../src/narration/video";
import { source } from "../../src/scenes/Footage";
import { applyEditorLocale, setVideoLocale } from "../i18n";
import { BASE, footageUrl, readJson, RequestError, uploadTake, updateTake } from "./api";
import { pruneTransitions } from "../../src/narration/transitions";
import { channel } from "../../src/narration/audioModel";
import type { MixerProps } from "../../src/plugins/sdk";
import { engine, mixOf, type Mix } from "./audio";
import { VoiceRecorder } from "./recorder";
import { commitCut, cutFor } from "../../src/narration/languageCuts";
import { linkLineTiming } from "../../src/narration/comparison";
import { editScope } from "./compare";
import { mediaLanguage, owners } from "./mediaLanguages";
import { locale, state } from "./session";

export { locale, state };
export const selected = signal("");
export const phase = signal<"idle" | "starting" | "recording" | "saving">("idle");
export const device = signal(localStorage.getItem("scenotion.mic") ?? "");
export const inputName = signal("");
export const autoSpeech = signal(true);
let loudest = 0;
export async function allowMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) throw Error(t("unavailable"));
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotAllowedError") throw Error(t("permission"));
    throw e;
  }
}
export const error = signal("");
export const progress = signal("");
export const activeAudioLane = signal(0);
export const recorded = signal(0);
export const inputLevel = signal(0);
export const busy = signal(false);
export const pendingMix = signal<Partial<Mix> | null>(null);
export const mixError = signal("");
export const countdown = signal(0);
export const preroll = signal(false);
export const recovery = signal<string[]>([]);

export const current = () => state.value?.tracks[locale.value];
export const target = () => current()?.clips.find((c) => c.id === selected.value);
export const trackLocked = (kind: TrackKind, lane = 0) =>
  isTrackLocked(state.value?.script.trackLocks, kind, lane);
export const query = () =>
  new URLSearchParams({ project: id, locale: locale.value, line: selected.value });
let id: string;
let player: Player;
let recorder: VoiceRecorder | null = null;
export const voiceArmed = signal(false);
export const arming = signal(false);
let standby: VoiceRecorder | null = null;

function micError(e: unknown) {
  return e instanceof DOMException && e.name === "NotAllowedError"
    ? t("permission")
    : e instanceof DOMException && ["NotFoundError", "OverconstrainedError"].includes(e.name)
      ? t("micLost")
      : e instanceof Error
        ? e.message
        : String(e);
}

function disarm() {
  standby?.cancel();
  standby = null;
  voiceArmed.value = false;
  arming.value = false;
  inputName.value = "";
  inputLevel.value = 0;
}

function interrupted(input: VoiceRecorder) {
  if (standby !== input && recorder !== input) return;
  if (standby === input) disarm();
  if (recorder === input && phase.value !== "saving") releaseMic();
  error.value = t("interrupted");
}

function prepare(input: VoiceRecorder) {
  const track = current()!;
  return input.prepare(
    device.value,
    () => interrupted(input),
    (peak) => {
      if (recorder === input) loudest = Math.max(loudest, peak);
      inputLevel.value = Math.sqrt(peak);
    },
    track.settings,
    track.voiceTrack?.mix,
    track.master,
    track.voiceTrack?.channels,
  );
}

export async function armVoice() {
  if (phase.value !== "idle" || busy.value || !current()?.narration || trackLocked("audio", VOICE_LANE)) return;
  const cancel = voiceArmed.value;
  disarm();
  if (cancel) return;
  error.value = "";
  voiceArmed.value = true;
  arming.value = true;
  const input = (standby = new VoiceRecorder());
  try {
    await prepare(input);
    if (standby !== input) return;
    inputName.value = input.inputName;
    arming.value = false;
  } catch (e) {
    if (standby !== input) return;
    disarm();
    error.value = micError(e);
  }
}

export function selectDevice(value: string) {
  device.value = value;
  localStorage.setItem("scenotion.mic", value);
  if (voiceArmed.value) {
    disarm();
    void armVoice();
  }
}
let session = "";
let saved = 0;
let pending = Promise.resolve();
let failed = false;
let muted = true;
let loop = false;
type TakeChange = Parameters<typeof updateTake>[0];
type HistoryItem =
  | { kind: "script"; before: NarrationScript; after: NarrationScript }
  | { kind: "take"; before: TakeChange; after: TakeChange };
const undo: HistoryItem[] = [];
const redo: HistoryItem[] = [];
function remember(change: HistoryItem, previous: string, next: string) {
  if (previous !== undoRevision) undo.length = 0;
  undo.push(change);
  if (undo.length > 50) undo.shift();
  redo.length = 0;
  undoRevision = next;
}
let undoRevision = "";
let seekCancel: (() => void) | undefined;

export async function action(fn: () => Promise<void>) {
  if (busy.value || phase.value !== "idle") return;
  busy.value = true;
  error.value = "";
  progress.value = "";
  try {
    if (pendingMix.peek()) await flushMix();
    await flushInspectorEdits();
    await fn();
  } catch (e) {
    progress.value = "";
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
    if (inspectorEdits.size && !mixError.peek()) scheduleInspectorSave();
    if (pendingMix.peek() && !mixError.peek()) saveMix();
  }
}

export function emptyPicture() {
  const data = state.value;
  const track = current();
  return track?.video
    ? !track.video.length && !track.audioEnd
    : data?.script.project === "footage" && !data.footage && !current()?.audioEnd;
}

function hasAudio(track = current()) {
  return track?.clips.some((c) => c.take && !c.muted) || track?.originals.some((c) => !c.muted);
}

// Older scene projects did not store a V1 sequence. Resolve it in memory once
// the scene durations are known, just as the first video edit would.
let baseScenes: VideoClip[] | undefined;
export function resolveBaseScenes(scenes: VideoClip[]) {
  baseScenes = scenes;
  if (state.value?.script.implicitScenes) apply(state.value);
}

function apply(data: Studio, language = locale.value) {
  if (data.script.implicitScenes && baseScenes) {
    const script = { ...data.script, video: [...baseScenes, ...(data.script.video ?? [])] };
    delete script.implicitScenes;
    const tracks = Object.fromEntries(Object.entries(data.takes).map(([locale, lines]) =>
      [locale, timeline(script, { project: script.project, version: 1, locale, lines }, undefined,
        data.videos, [...runtime.transitions.values()])]));
    data = { ...data, script, tracks, resolvedBase: true };
  }
  const supported = availableLanguages(data.script.settings);
  if (!supported.includes(language)) {
    const primary = language.split("-")[0];
    const legacy = primary === "zh" ? "zh-CN" : primary === "en" ? "en-US" : "";
    language = data.script.settings?.sourceLanguage ?? (supported.includes(legacy) ? legacy : supported[0]);
  }
  const old = current();
  const time = player?.status.time ?? 0;
  const before = state.value;
  state.value = data;
  if (JSON.stringify(before?.script.settings) !== JSON.stringify(data.script.settings))
    configure(data.script.settings);
  locale.value = language;
  source.current = data.footage;
  setProjectMessages(data.script.settings?.uiMessages);
  selectSceneLanguage(language, runtime.providers.video ? data.script.settings?.regions?.[language]?.scenes : undefined);
  setLocale(language.split("-")[0] === "zh" ? "zh-CN" : "en-US");
  if (!document.body.dataset.render) {
    try {
      localStorage.setItem("scenotion.narration.locale", language);
    } catch {
      /* Storage may be disabled. */
    }
    const url = new URL(location.href);
    if (url.searchParams.has("locale") && url.searchParams.get("locale") !== language) {
      url.searchParams.set("locale", language);
      history.replaceState(null, "", url);
    }
  }
  applyEditorLocale();
  if (!target()) selected.value = data.script.lines[0]?.id ?? "";
  if (!player) return;
  const next = data.tracks[language];
  if (!next.narration && engine.solo.peek() === VOICE_LANE) engine.toggleSolo(VOICE_LANE);
  if (
    standby &&
    phase.value === "idle" &&
    (!next.narration || trackLocked("audio", VOICE_LANE) ||
      old?.locale !== language ||
      old?.settings?.sampleRate !== next.settings?.sampleRate ||
      old?.settings?.channels !== next.settings?.channels ||
      old?.voiceTrack?.channels !== next.voiceTrack?.channels ||
      old?.settings?.capture !== next.settings?.capture ||
      old?.settings?.bitrate !== next.settings?.bitrate)
  )
    disarm();
  activeAudioLane.value = Math.min(activeAudioLane.value, next.audioCount - 1);
  if (
    old?.locale === language &&
    old.narration === next.narration &&
    old.settings?.sampleRate === next.settings?.sampleRate &&
    old.settings?.channels === next.settings?.channels &&
    old.voiceTrack?.channels === next.voiceTrack?.channels &&
    JSON.stringify(old.audioTracks?.map((row) => row.channels)) ===
      JSON.stringify(next.audioTracks?.map((row) => row.channels)) &&
    JSON.stringify(old.warps) === JSON.stringify(next.warps) &&
    JSON.stringify(old.clips) === JSON.stringify(next.clips) &&
    JSON.stringify(old.originals) === JSON.stringify(next.originals) &&
    JSON.stringify(old.transitions.filter(t => t.audio)) === JSON.stringify(next.transitions.filter(t => t.audio)) &&
    !!old.video === !!next.video &&
    old.pictureEnd === next.pictureEnd &&
    before?.footage?.file === data.footage?.file
  ) {
    // An older save can finish while a fader is still moving.
    if (!pendingMix.peek()) engine.update(next);
    player.requestRender();
    return;
  }
  player.togglePlayback(false);
  player.playback.reload();
  const seek =
    next.video || old?.video
      ? time
      : outputTime(next.warps, sourceTime(old?.warps ?? [], time));
  seekCancel?.();
  seekCancel = player.onRecalculated.subscribe(() => {
    seekCancel?.();
    seekCancel = undefined;
    player.requestSeek(Math.round(seek * player.status.fps));
  });
  if (hasAudio(next) && (!old || !hasAudio(old)) && phase.value === "idle")
    player.toggleAudio(true);
  loadAudio(next);
}
function loadAudio(track: NonNullable<ReturnType<typeof current>>) {
  const fail = (e: unknown) => {
    error.value = String(e);
  };
  void engine.load(track, id, state.value!.revision, fail).catch(fail);
}

const localEdits = new Set<() => boolean>();

/** Include work that hasn't reached the autosave queue, such as an unfinished brush stroke. */
export function deferRefreshWhile(editing: () => boolean) {
  localEdits.add(editing);
  return () => { localEdits.delete(editing); };
}

function canAutoRefresh() {
  return !document.hidden && !busy.peek() && !inspectorEdits.size && !pendingMix.peek() &&
    phase.peek() === "idle" && ![...localEdits].some(editing => editing());
}

export async function refresh(automatic = false) {
  const revision = state.peek()?.revision;
  const data = await readStudio();
  if (revision === data.revision || revision !== state.peek()?.revision || pendingMix.peek()) return;
  // An edit may have started while the project was loading.
  if (!automatic || canAutoRefresh()) apply(data);
}

export async function readStudio() {
  const data = await readJson<Studio>(await fetch(BASE + "/studio?project=" + id));
  if (data.plugins && data.plugins.signature !== runtime.signature) throw Error(t("pluginReload"));
  return data;
}

const inspectorEdits = new Map<symbol, () => Promise<void>>();
const inspectorPending = signal(false);
let inspectorTimer: number | undefined;

export function queueInspectorEdit(key: symbol, write: () => Promise<void>) {
  inspectorEdits.set(key, write);
  inspectorPending.value = true;
  scheduleInspectorSave();
}

function scheduleInspectorSave() {
  window.clearTimeout(inspectorTimer);
  inspectorTimer = window.setTimeout(saveInspectorEdits, 300);
}

function saveInspectorEdits() {
  if (!inspectorEdits.size || busy.peek()) return;
  if (phase.peek() !== "idle") {
    scheduleInspectorSave();
    return;
  }
  void action(async () => {});
}

async function flushInspectorEdits() {
  window.clearTimeout(inspectorTimer);
  for (const [key, write] of inspectorEdits) {
    inspectorEdits.delete(key);
    inspectorPending.value = inspectorEdits.size > 0;
    try {
      await write();
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 409) throw error;
      if (!inspectorEdits.has(key)) await write();
    }
  }
}

let mixTimer: number | undefined;
let mixWrite: Promise<void> | undefined;

export function inspectorProps(index: number): MixerProps {
  const track = current()!;
  const mix = { ...mixOf(track), ...pendingMix.value };
  const lane = index === VOICE_LANE ? (track.narration ? VOICE_LANE : -1) : Math.min(index, mix.tracks.length - 1);
  const row = lane === VOICE_LANE ? mix.voice : mix.tracks[lane];
  return {
    studio: state.value!, lane, locale: locale.value,
    channel: lane < 0 ? mix.master : row?.mix ?? channel(),
    locked: trackLocked("audio", lane),
    change(next) {
      if (trackLocked("audio", lane)) return;
      const latest = { ...mixOf(current()!), ...pendingMix.peek() };
      const patch = lane < 0 ? { master: next } : lane === VOICE_LANE
        ? { voice: { ...latest.voice, mix: next } }
        : { tracks: latest.tracks.map((a, i) => i === lane ? { ...a, mix: next } : a) };
      changeMix(patch);
      engine.configure({ ...latest, ...patch });
    },
  };
}

export function changeMix(change: Partial<Mix>) {
  pendingMix.value = { ...pendingMix.peek(), ...change };
  clearMixError();
  window.clearTimeout(mixTimer);
  mixTimer = window.setTimeout(saveMix, 180);
}

// Keep the latest changes alive across inspector switches. Each write must use
// the revision returned by the previous one, including before undo or export.
async function writeMix() {
  while (pendingMix.peek()) {
    const next = pendingMix.peek()!;
    await edit((script) => {
      if (next.voice) script.voiceTrack = next.voice;
      if (next.tracks) script.audioTracks = next.tracks;
      if (next.master) script.master = next.master;
    });
    if (pendingMix.peek() === next) pendingMix.value = null;
  }
}

function clearMixError() {
  if (mixError.peek() && error.peek() === mixError.peek()) error.value = "";
  mixError.value = "";
}

function flushMix() {
  window.clearTimeout(mixTimer);
  clearMixError();
  return (mixWrite ??= writeMix()
    .catch((e) => {
      mixError.value = e instanceof Error ? e.message : String(e);
      throw e;
    })
    .finally(() => {
      mixWrite = undefined;
    }));
}

export function saveMix() {
  if (!pendingMix.peek() || busy.peek()) return;
  void flushMix().catch(() => {
    error.value = mixError.peek();
  });
}

export async function edit(change: (script: NarrationScript) => void, snapshot = state.value!,
                           steps: NarrationScript[] = [], { tag, other, solo } = editScope(),
                           moveOther?: (script: NarrationScript, track: Studio["tracks"][string]) => boolean) {
  const base = snapshot.script;
  const original = cutFor(base, tag);
  const draft = structuredClone(original);
  change(draft);
  pruneTransitions(draft);
  const addedLocal = (["video", "originals"] as const).some(key => {
    const existing = new Map(original[key]?.map(clip => [clip.id, clip.source]));
    return draft[key]?.some(clip => existing.get(clip.id) !== clip.source && owners.peek().get(clip.source) === tag);
  });
  if (other && !solo && snapshot.tracks[other])
    linkLineTiming(original, draft, snapshot.tracks[tag], snapshot.tracks[other]);
  let paired: NarrationScript | undefined;
  if (moveOther && other && !solo && (base.languageCuts?.[tag] || base.languageCuts?.[other])) {
    const target = structuredClone(cutFor(base, other));
    if (moveOther(target, snapshot.tracks[other])) {
      pruneTransitions(target);
      paired = target;
    }
  }
  const script = commitCut(base, draft, tag, solo || addedLocal, other, paired);
  const data = await writeScript(script, snapshot.revision);
  if (data.revision === snapshot.revision) return;
  // A single autosave can include several independent undo steps.
  let before = snapshot.script, revision = snapshot.revision;
  for (const after of [...steps, data.script]) {
    remember({ kind: "script", before, after }, revision, data.revision);
    before = after;
    revision = data.revision;
  }
  apply(data);
}

export async function changeTrackLock(kind: TrackKind, lane: number, locked: boolean) {
  await flushInspectorEdits();
  if (pendingMix.peek()) await flushMix();
  const snapshot = state.value!;
  const data = await readJson<Studio>(await fetch(BASE + "/track-lock?" + query(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: snapshot.revision, kind, lane, locked }),
  }));
  if (locked && kind === "audio" && lane === VOICE_LANE) disarm();
  if (undoRevision === snapshot.revision) undoRevision = data.revision;
  apply(data);
}

async function writeScript(script: NarrationScript, revision: string) {
  return readJson<Studio>(
    await fetch(BASE + "/studio?project=" + id, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script, revision }),
    }),
  );
}

async function writeTake(change: TakeChange, revision: string) {
  await updateTake({ ...change, revision });
  return readJson<Studio>(await fetch(BASE + "/studio?project=" + id));
}

export async function editTake(change: TakeChange, snapshot = state.value!) {
  const takes = snapshot.takes[change.locale][change.lineId].takes;
  const previous = takes.find((t) => (change.patch.active ? t.active : t.id === change.takeId));
  const data = await writeTake(change, snapshot.revision);
  if (snapshot.revision === data.revision) return;
  if (previous) {
    const { offset, trimStart, trimEnd, gainDb, fadeIn, fadeOut, active } = previous;
    const before = {
      ...change,
      takeId: previous.id,
      patch: { offset, trimStart, trimEnd, gainDb, fadeIn, fadeOut, active },
    };
    remember({ kind: "take", before, after: change }, snapshot.revision, data.revision);
  }
  apply(data);
}

export function historyAvailable(forward: boolean) {
  const revision = state.value?.revision;
  return (!forward && (inspectorPending.value || !!pendingMix.value)) ||
    (revision === undoRevision && (forward ? redo : undo).length > 0);
}

async function historyStep(forward: boolean) {
  const stack = forward ? redo : undo;
  const item = stack.at(-1);
  if (!item || state.value?.revision !== undoRevision)
    throw new Error(t(forward ? "nothingToRedo" : "nothingToUndo"));
  player.togglePlayback(false);
  const key = forward ? "after" : "before";
  const data =
    item.kind === "script"
      ? await writeScript({ ...item[key], trackLocks: state.value.script.trackLocks }, undoRevision)
      : await writeTake(item[key], undoRevision);
  stack.pop();
  (forward ? undo : redo).push(item);
  undoRevision = data.revision;
  apply(data);
}

export const revert = () => historyStep(false);
export const reapply = () => historyStep(true);

export async function saveProject() {
  const snapshot = state.value!;
  const data = await writeScript(snapshot.script, snapshot.revision);
  if (data.revision !== snapshot.revision) apply(data);
  progress.value = t("projectSaved");
}

export function seekAfterEdit(seconds: number) {
  const seek = () =>
    player.requestSeek(Math.max(0, toFrame(seconds, player.status.fps)));
  if (!seekCancel) return seek();
  seekCancel();
  seekCancel = player.onRecalculated.subscribe(() => {
    seekCancel?.();
    seekCancel = undefined;
    seek();
  });
}

export function selectLine(line: string, language = locale.value, voice = false) {
  if (busy.value || phase.value !== "idle") return;
  if (language !== locale.value) setVideoLocale(language);
  selected.value = line;
  const clip = target();
  if (clip) seekAfterEdit(voice ? clip.start : clip.captionStart);
}

export async function previewTranscript() {
  const q = query();
  q.set("revision", state.value!.revision);
  q.set("preview", "true");
  progress.value = t("recognizing");
  try {
    const result = await readJson<TranscriptPreview>(await fetch(BASE + "/recognize?" + q, { method: "POST" }));
    if (!matchesTranscript(result)) throw Error(t("conflict"));
    return result;
  } finally {
    progress.value = "";
  }
}

export function matchesTranscript(review: TranscriptPreview) {
  const data = state.value;
  return data?.script.project === review.project && data.revision === review.revision &&
    locale.value === review.locale && selected.value === review.line && target()?.take?.id === review.takeId;
}

export async function transcribe(line = selected.value) {
  const q = query();
  q.set("line", line);
  q.set("revision", state.value!.revision);
  progress.value = t("recognizing");
  try {
    apply(await readJson<Studio>(await fetch(BASE + "/recognize?" + q, { method: "POST" })));
  } finally {
    progress.value = "";
  }
}

export async function transcribeOriginal(original: string) {
  const snapshot = state.value!;
  const lang = locale.value;
  const q = query();
  q.set("original", original);
  q.set("revision", snapshot.revision);
  progress.value = t("recognizing");
  try {
    const cues = await readJson<{ start: number; end: number; text: string }[]>(
      await fetch(BASE + "/recognize?" + q, { method: "POST" }),
    );
    const audio = snapshot.tracks[lang].originals.find((a) => a.id === original)!;
    const sourceAt = (s: number) => audio.in + Math.max(0, s - audio.start) * audio.speed;
    await edit((script) => {
      (script.captions ??= {})[lang] = true;
      for (const { start, end, text } of cues) {
        if (script.lines.some((line) => line.start < end && line.end > start))
          throw Error(t("captionConflict"));
        script.lines.push({
          id: "line-" + crypto.randomUUID(),
          scene: "Original",
          workflow: "voice",
          binding: {
            [lang]: {
              kind: "original",
              id: original,
              range: { in: sourceAt(start), out: sourceAt(end) },
            },
          },
          start,
          end,
          text: { [lang]: text },
        });
      }
      script.lines.sort((a, b) => a.start - b.start);
    }, snapshot);
  } finally {
    progress.value = "";
  }
}

export async function importVideos(files: File[]) {
  const failures: string[] = [];
  for (const [i, file] of files.entries()) {
    progress.value = t("importing") + " " + (i + 1) + "/" + files.length + " · " + file.name;
    const q = query();
    q.set("name", file.name);
    if (mediaLanguage.peek()) q.set("mediaLocale", mediaLanguage.peek()!);
    try {
      await readJson(await fetch(BASE + footageUrl(q), { method: "POST", body: file }));
    } catch (e) {
      failures.push(file.name + " · " + (e instanceof Error ? e.message : String(e)));
    }
  }
  await refresh();
  progress.value = "";
  if (failures.length) throw Error(failures.join(" / "));
}

export async function importMedia(file: File) {
  if (trackLocked("audio", VOICE_LANE)) return;
  progress.value = t("importing");
  const q = query();
  q.set("name", file.name);
  await readJson(await fetch(BASE + "/take?" + q, { method: "POST", body: file }));
  await refresh();
  progress.value = "";
  if (!target()?.text) await transcribe();
}

function releaseMic() {
  player.togglePlayback(false);
  player.toggleAudio(!muted);
  player.toggleLoop(loop);
  if (recorder !== standby) recorder?.cancel();
  recorder = null;
  phase.value = "idle";
}

export async function toggleRecord() {
  if (arming.value || busy.value || !player || !["idle", "recording"].includes(phase.value))
    return;
  if (phase.value === "idle" && (!current()?.narration || trackLocked("audio", VOICE_LANE))) return;
  error.value = "";
  progress.value = "";
  try {
    if (phase.value === "idle") {
      muted = player.onStateChanged.current.muted;
      loop = player.onStateChanged.current.loop;
      phase.value = "starting";
      if (pendingMix.peek()) await flushMix();
      await flushInspectorEdits();
      const armed = voiceArmed.value;
      const clip = target();
      const at = player.status.time;
      const fresh = !clip || (armed && (!!clip.take || !!clip.link));
      const lineId = fresh ? "line-" + Date.now().toString(36) : selected.value;
      const input = (recorder = standby ?? new VoiceRecorder());
      const captureId = (session = crypto.randomUUID());
      recorded.value = saved = 0;
      loudest = inputLevel.value = 0;
      pending = Promise.resolve();
      failed = false;
      const q = query();
      q.set("line", lineId);
      q.set("session", captureId);
      let started = performance.now();
      const upload = (blob: Blob) => {
        recorded.value = (performance.now() - started) / 1000;
        pending = pending
          .then(async () => {
            if (failed || session !== captureId) return;
            q.set("offset", String(saved));
            const result = await readJson<{ size: number }>(
              await fetch(BASE + "/chunk?" + q, { method: "POST", body: blob }),
            );
            saved = result.size;
          })
          .catch(() => {
            failed = true;
            error.value = t("retryChunk");
          });
      };
      const buffered: Blob[] = [];
      let routed = false;
      const begin = () => {
        started = performance.now();
        input.start(
          (blob) => {
            if (routed) upload(blob);
            else buffered.push(blob);
          },
          () => interrupted(input),
        );
      };
      // Start the warm recorder before waiting for script edits. Only upload once the line exists.
      if (standby) begin();
      player.togglePlayback(false);
      player.toggleAudio(false);
      player.toggleLoop(false);
      if (fresh) {
        const start = Math.max(at, state.value!.script.lines.at(-1)?.end ?? 0);
        await edit((script) => {
          if (id === "footage" && !state.value?.footage) script.video ??= [];
          script.lines.push({
            id: lineId,
            scene: player.playback.currentScene.name,
            start,
            end: start + 3,
            text: {},
            ...(armed
              ? {
                  workflow: "voice" as const,
                  timing: { [locale.value]: { offset: at - start, scale: 1 } },
                }
              : {}),
          });
        });
        selected.value = lineId;
      }
      if (recorder !== input) return;
      routed = true;
      buffered.forEach(upload);
      const position = fresh && armed ? at : target()!.start;
      player.requestSeek(Math.round(Math.max(0, position) * player.status.fps));
      if (!standby) {
        if (preroll.value) {
          for (countdown.value = 3; countdown.value > 0; countdown.value--)
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        await prepare(input);
        if (recorder !== input) return;
        begin();
      }
      inputName.value = input.inputName;
      phase.value = "recording";
      player.togglePlayback(true);
      return;
    }
    phase.value = "saving";
    player.togglePlayback(false);
    const result = await recorder!.stop(recorder === standby);
    await pending;
    const q = query();
    q.set("session", session);
    if (failed || saved !== result.blob.size) {
      await uploadTake({
        ...result,
        lineId: selected.value,
        locale: locale.value,
        project: id,
      });
    } else {
      await readJson<{ take: VoiceTake }>(await fetch(BASE + "/take?" + q, { method: "POST" }));
    }
    await refresh();
    releaseMic();
    seekAfterEdit((standby ? target()?.end : target()?.start) ?? 0);
    player.toggleAudio(true);
    if (loudest < 0.0005 && result.duration > 0.35) {
      error.value = t("silent");
      return;
    }
    progress.value = t("savedTake");
    if (autoSpeech.value && !target()?.text) await action(() => transcribe());
  } catch (e) {
    if (recorder === standby) disarm();
    if (phase.value !== "idle") releaseMic();
    error.value = micError(e);
  }
}

let configure: (settings?: ProjectSettings) => void;
export let projectDefaults: ProjectSettings;

export async function initialize(project: Project) {
  const original = project.meta;
  const preview = original.getFullPreviewSettings();
  const output = original.getFullRenderingSettings();
  projectDefaults = {
    ...defaultProxySettings,
    proxyFormat: playbackFormat(undefined, !!runtime.formats),
    width: preview.size.width,
    height: preview.size.height,
    fps: preview.fps,
    exportFps: output.fps,
    fit: "contain",
    filter: "bilinear",
    retime: "sample",
    background: "#000000",
    grid: false,
    guides: false,
    quality: preview.resolutionScale,
    sampleRate: 48000,
    channels: 2,
  };
  // Keep the editor's per-project overrides separate from the source .meta file.
  const meta = new ProjectMetadata(project);
  meta.set(original.serialize());
  project.meta = meta;
  configure = (settings) => {
    if (!settings) {
      meta.set(original.serialize());
      return;
    }
    const { width, height, fps, exportFps, quality, background } = settings;
    meta.shared.size.set(new Vector2(width, height));
    meta.shared.background.set(background);
    meta.preview.fps.set(fps);
    meta.preview.resolutionScale.set(quality);
    meta.rendering.fps.set(exportFps);
    meta.rendering.resolutionScale.set(1);
  };
  const library = new URLSearchParams(location.search).get("library");
  if (library && !/^p-[a-f0-9-]{36}$/.test(library)) throw Error("Invalid project ID");
  id = library || slugify(project.name);
  await refresh();
  if (new URLSearchParams(location.search).get("cover") === "1" && state.peek()?.script.covers) {
    const data = state.peek()!;
    apply(data, data.script.settings?.sourceLanguage ?? data.script.settings?.languages?.[0] ?? "zh-CN");
  }
  if (library && !state.value?.library) throw Error("Missing project");
  if (!document.body.dataset.render) await checkRecovery();
}

export async function checkRecovery() {
  recovery.value = await readJson<string[]>(await fetch(BASE + "/pending?project=" + id));
}

export async function recover(part: string) {
  const [language, line, sessionId] = part.split(".");
  const q = new URLSearchParams({ project: id, locale: language, line, session: sessionId });
  await readJson(await fetch(BASE + "/take?" + q, { method: "POST" }));
  await refresh();
  await checkRecovery();
}

export function attachPlayer(value: Player, components: Pick<import("../../src/plugins/extensions").EditorHost, "PreviewStage" | "PluginButton">) {
  player = value;
  setEditorHost({
    ...components, player, current: () => state.peek(), language: setVideoLocale,
    edit: change => action(() => edit(change)),
    undo: () => action(revert), redo: () => action(reapply), save: () => action(saveProject),
  });
  engine.attach(player);
  if (current()) loadAudio(current()!);
  window.addEventListener("scenotion:before-locale", (e) => {
    if (phase.value !== "idle" || busy.value) e.preventDefault();
  });
  window.addEventListener("scenotion:locale", (event) => {
    const next = (event as CustomEvent<NarrationLocale>).detail;
    if (next !== locale.value && state.value) apply(state.value, next);
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        document.querySelector("dialog[open], .dropdown:popover-open") ||
        document.querySelector(".delivery, .plugin-page") ||
        event.defaultPrevented || actionFor(event) !== "record" ||
        event.repeat ||
        event.isComposing ||
        (event.target as HTMLElement).closest?.(
          "input:not([type=checkbox]),textarea,select,dialog,[contenteditable]",
        )
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      runCommand("record", () => { void toggleRecord(); });
    },
    true,
  );
  window.addEventListener("pagehide", disarm);
  let checking = false;
  async function checkForChanges() {
    if (checking || !canAutoRefresh()) return;
    checking = true;
    try {
      await refresh(true);
    } catch (e) {
      if (canAutoRefresh()) error.value = String(e);
    } finally {
      checking = false;
    }
  }
  window.addEventListener("focus", checkForChanges);
  window.setInterval(checkForChanges, 1800);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      saveMix();
      saveInspectorEdits();
    } else void checkForChanges();
  });
  window.addEventListener("beforeunload", (e) => {
    if (phase.value !== "idle" || busy.peek() || inspectorEdits.size || pendingMix.peek()) {
      saveMix();
      saveInspectorEdits();
      e.preventDefault();
      e.returnValue = true;
    }
  });
}
