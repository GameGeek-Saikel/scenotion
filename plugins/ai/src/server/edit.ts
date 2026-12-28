import { z } from "zod";
import { captionSource, isSafeId, videoLanguages, defaultTakeManifest, type NarrationLine, type NarrationScript } from "../../../../src/narration/model.ts";
import { sourceTime, timeline, type Studio } from "../../../../src/narration/timeline.ts";
import { followVideo, type LinkedCut } from "../../../../src/narration/linkedMedia.ts";
import { commitCut, cutFor } from "../../../../src/narration/languageCuts.ts";
import { copyMedia, pasteMedia } from "../../../../src/narration/clipClipboard.ts";
import { inheritRegionCut } from "../../../../src/narration/localizedMedia.ts";
import { placeVideo, removeOriginal, removeVideo, splitVideo, transferVideo } from "../../../../src/narration/video.ts";
import { setVideoTransform } from "../../../../src/narration/videoTracks.ts";
import { replaceOriginals } from "../../../../src/narration/trackEdit.ts";
import { HttpError, validateScript } from "../../../../server/storage.ts";
import { transitionSpec, videoTransformSchema } from "../../../../server/scriptFormat.ts";
import { cutKey, pruneTransitions, setTransition, transitionCuts, type TransitionPreset } from "../../../../src/narration/transitions.ts";

export const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/).refine(isSafeId);
export const seconds = z.number().min(0).max(86400);
const fields = z.record(z.string(), z.unknown());
const collection = z.enum(["video", "originals", "lines"]);
export const videoTransformEdit = z.strictObject({
  op: z.literal("videoTransform"),
  target: z.union([z.literal("master"), z.number().int().min(0).max(1999)]),
  value: videoTransformSchema.nullable(),
});
const lane = z.number().int().min(0).max(1999);
const duplicateEdit = z.strictObject({
  op: z.literal("duplicate"), prefix: id.max(80), at: seconds,
  items: z.array(z.strictObject({ kind: z.enum(["caption", "video", "original"]), id })).min(1).max(200),
  mode: z.enum(["insert", "overwrite"]), videoLane: lane.optional(), audioLane: lane.optional(),
  linkVoice: z.boolean().optional(),
});
export const operation = z.discriminatedUnion("op", [
  duplicateEdit,
  z.strictObject({ op: z.literal("motion"), id, action: z.enum(["create", "update", "remove"]), value: fields.optional() }),
  videoTransformEdit,
  z.strictObject({ op: z.literal("transition"), kind: z.enum(["video", "audio", "voice"]),
    left: id, right: id, scope: z.enum(["shared", "locale"]).optional(),
    value: z.union([transitionSpec, z.null(), z.literal("inherit")]) }),
  z.strictObject({ op: z.literal("add"), collection, value: fields, before: id.optional() }),
  z.strictObject({ op: z.literal("update"), collection, id, value: fields }),
  z.strictObject({ op: z.literal("remove"), collection, id, ripple: z.boolean().optional() }),
  z.strictObject({ op: z.literal("move"), id, at: seconds, lane: z.number().int().min(0).max(1999).optional() }),
  z.strictObject({ op: z.literal("split"), id, at: seconds, right: id }),
  z.strictObject({ op: z.literal("configure"), value: fields }),
  z.strictObject({ op: z.literal("marker"), time: seconds, name: z.string().max(120),
    duration: seconds.positive().optional(), notes: z.string().max(4000).optional() }),
]);

function invalid(text: string): never { throw new HttpError(400, text); }

// Arrays are atomic. Null clears an optional field, including a single translation.
function merge(target: object, patch: Record<string, unknown>, depth = 0) {
  if (depth > 16) invalid("Patch nested too deeply");
  for (const [key, value] of Object.entries(patch)) {
    if (key in Object.prototype || key === "prototype") invalid("Invalid field");
    if (value === null) Reflect.deleteProperty(target, key);
    else if (typeof value === "object" && !Array.isArray(value)) {
      const old = Reflect.get(target, key);
      const next = old && typeof old === "object" && !Array.isArray(old) ? old : {};
      merge(next, value as Record<string, unknown>, depth + 1);
      Reflect.set(target, key, next);
    } else Reflect.set(target, key, value);
  }
}

export function compute(script: NarrationScript, state: Studio, locale: string, presets?: TransitionPreset[]) {
  return timeline(script, { ...defaultTakeManifest(script.project, locale), lines: state.takes[locale] ?? {} },
    undefined, state.videos, presets);
}

function duplicate(
  state: Studio, base: NarrationScript, script: NarrationScript, locale: string, edit: z.infer<typeof duplicateEdit>,
) {
  const languages = videoLanguages(base.settings);
  const tracks = Object.fromEntries(languages.map(lang => [lang, compute(base, state, lang)]));
  const track = tracks[locale];
  const video = script.video ?? [];
  const picked = new Set(edit.items.map(item => item.kind + ":" + item.id));
  const clipboard = track && copyMedia(script, track, video, picked, tracks, languages);
  if (!clipboard || picked.size !== edit.items.length) invalid("Choose distinct existing video, original or caption IDs");
  const used = new Set(base.lines.map(line => line.id));
  for (const cut of [base, ...Object.values(base.languageCuts ?? {})]) {
    for (const row of [...(cut.video ?? []), ...(cut.originals ?? [])]) used.add(row.id);
  }
  for (const group of Object.values(state.takes)) for (const key of Object.keys(group)) used.add(key);
  let counter = 0;
  const result = pasteMedia(script, tracks, track, video, clipboard, edit.at, {
    insert: edit.mode === "insert", videoLane: edit.videoLane, audioLane: edit.audioLane,
    linkVoice: edit.linkVoice, nextId() {
      const name = edit.prefix + "-" + (++counter);
      if (used.has(name)) invalid("Choose another duplicate prefix. ID already exists: " + name);
      return name;
    },
  });
  if (typeof result === "string") invalid("Cannot duplicate selection: " + result);
}

export function applyEdits(state: Studio, locale: string, edits: z.infer<typeof operation>[]) {
  let script = structuredClone(state.script);
  for (const edit of edits) {
    const base = script;
    const sequence = !!base.languageCuts && (edit.op === "duplicate" || edit.op === "move" ||
      edit.op === "split" || edit.op === "transition" || ("collection" in edit && edit.collection !== "lines"));
    if (sequence) script = structuredClone(cutFor(base, locale));
    if (edit.op === "duplicate") {
      duplicate(state, base, script, locale, edit);
    } else if (edit.op === "motion") {
      const scenes = script.motionScenes ??= {};
      const current = scenes[edit.id];
      if (edit.action === "create" ? !!current : !current) invalid("Check project motion ID: " + edit.id);
      if (edit.action === "remove") {
        if (edit.value) invalid("Remove does not take a value");
        delete scenes[edit.id];
      } else {
        if (!edit.value) invalid("Supply a motion definition or patch");
        const next = current ?? {};
        merge(next, edit.value);
        Reflect.set(scenes, edit.id, next);
      }
    } else if (edit.op === "videoTransform") {
      if (edit.target !== "master" && edit.target >= compute(script, state, locale).videoCount)
        invalid("Unknown video track. Read project_context section videoTracks");
      setVideoTransform(script, edit.target, edit.value);
    } else if (edit.op === "transition") {
      if (edit.value === "inherit" && edit.scope !== "locale") invalid("Use scope locale to restore a shared transition");
      if (!transitionCuts(compute(script, state, locale)).some(c => cutKey(c) === cutKey(edit)))
        invalid("Select adjacent clips on one track from project_context section transitions");
      setTransition(script, edit, edit.value, edit.scope === "locale" ? locale : undefined);
    } else if (edit.op === "configure") {
      for (const key of Object.keys(edit.value)) {
        if (!["settings", "audioTracks", "videoTracks", "videoMaster", "voiceTrack", "master", "markers", "workflow",
          "captions", "narration", "captionTrackVisible", "scenes"].includes(key)) invalid("Unsupported configuration: " + key);
      }
      merge(script, edit.value);
    } else if (edit.op === "marker") {
      const { op, ...marker } = edit;
      (script.markers ??= []).push(marker);
    } else {
      const kind = "collection" in edit ? edit.collection : "video";
      const before = script.video ?? [];
      const row = [...(script[kind] ?? [])];
      const track = compute(script, state, locale);
      const clocks = track.clocks;
      const priorTracks = edit.op === "remove" && kind !== "lines"
        ? Object.fromEntries(videoLanguages(script.settings).map(lang =>
          [lang, lang === locale ? track : compute(base, state, lang)]))
        : undefined;
      let cut: LinkedCut | undefined;
      if (edit.op === "add") {
        const index = edit.before ? row.findIndex(c => c.id === edit.before) : row.length;
        if (index < 0) invalid("Unknown insertion point");
        Reflect.set(script, kind, [...row.slice(0, index), edit.value, ...row.slice(index)]);
      } else {
        const index = row.findIndex(c => c.id === edit.id);
        if (index < 0) invalid("Unknown " + kind + " ID: " + edit.id);
        if (edit.op === "update") {
          if ("id" in edit.value) invalid("IDs are immutable");
          const clone = structuredClone(row[index]);
          merge(clone, edit.value);
          if (kind === "lines" && "text" in edit.value && !("translationStatus" in edit.value)) {
            const line = clone as NarrationLine;
            const original = script.lines[index];
            for (const tag of Object.keys(original.text)) {
              if (!line.translationStatus || original.text[tag] === line.text?.[tag]) continue;
              if (tag === captionSource(script)) delete line.translationStatus;
              else delete line.translationStatus[tag];
            }
          }
          row[index] = clone;
          Reflect.set(script, kind, row);
        } else if (edit.op === "remove") {
          if (kind === "video") script.video = removeVideo(before, edit.id, edit.ripple);
          else if (kind === "originals") {
            const sounds = script.originals!;
            replaceOriginals(script, sounds, removeOriginal(sounds, edit.id, edit.ripple), priorTracks);
          } else Reflect.set(script, kind, row.filter(c => c.id !== edit.id));
        } else {
          const lane = before[index].lane ?? 0;
          const same = before.filter(c => (c.lane ?? 0) === lane);
          const others = before.filter(c => (c.lane ?? 0) !== lane);
          const at = sourceTime(clocks[edit.op === "move" ? edit.lane ?? lane : lane] ?? [], edit.at);
          if (edit.op === "move") {
            script.video = edit.lane !== undefined && edit.lane !== lane
              ? transferVideo(before, edit.id, edit.lane, at)
              : [...others, ...placeVideo(same, edit.id, at, 0, 0)];
          } else {
            const split = splitVideo(same, at, edit.right);
            if (!split || split[split.findIndex(c => c.id === edit.right) - 1]?.id !== edit.id)
              invalid("Split inside the named clip, at least 40 ms from either edge");
            script.video = [...others, ...split];
            cut = { left: edit.id, right: edit.right, time: edit.at };
            inheritRegionCut(script, edit.id, edit.right, "video");
          }
        }
      }
      if (kind === "video" && script.originals?.some(sound => sound.videoId)) {
        const sounds = script.originals;
        let stream = 0;
        const linked = followVideo(before, script.video!, sounds, clocks, undefined,
          () => "sound-" + (++stream) + "-" + cut!.right.slice(0, 80), cut);
        if (!linked) invalid("Linked audio would exceed the source or timeline");
        if (cut) for (const [i, a] of linked.entries()) {
          if (a.videoId === cut.right && !sounds.some(old => old.id === a.id))
            inheritRegionCut(script, linked[i - 1].id, a.id, "audio");
        }
        replaceOriginals(script, sounds, linked, priorTracks);
      }
    }
    if (edit.op !== "transition") pruneTransitions(script);
    if (sequence) script = commitCut(base, script, locale, !!base.languageCuts?.[locale]);
    script = validateScript(script.project, script);
  }
  return script;
}
