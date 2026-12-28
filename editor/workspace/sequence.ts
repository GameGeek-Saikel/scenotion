import { toFrame } from "../../src/narration/frames";
import { useApplication, useDuration, usePreviewSettings, useScenes } from "@scenotion/ui";
import {
  arrange,
  moveVideo,
  removeOriginal,
  removeVideo,
  splitVideo,
  type Original,
  type VideoClip,
} from "../../src/narration/video";
import type { NarrationScript } from "../../src/narration/model";
import { inheritRegionCut } from "../../src/narration/localizedMedia";
import { cutFor } from "../../src/narration/languageCuts";
import { visibleMedia } from "../narration/mediaLanguages";
import { runtime } from "../plugins/state";
import { projectMotion } from "../../src/motion/project";
import { followVideo, editFromSound, type LinkedCut } from "../../src/narration/linkedMedia";
import { dropMedia } from "../../src/narration/clipSelection";
import { freeLane } from "../../src/narration/lanes";
import { replaceOriginals } from "../../src/narration/trackEdit";
import { clipDuration } from "../../src/narration/video";
import { outputTime, sourceTime } from "../../src/narration/timeline";
import {
  action,
  current,
  edit,
  error,
  locale,
  state,
  seekAfterEdit,
} from "../narration/studio";
import { measure, lengths, motionNames, sceneSource } from "../narration/sources";
import { t } from "../i18n/messages";
import { activeVideoLane, locked, openPanel, panel, selectedVideo } from "./shared";

export const uid = () => "clip-" + crypto.randomUUID();

export function sourceName(input: string | Pick<VideoClip, "source" | "graphic">, language = locale.value) {
  if (typeof input !== "string" && input.graphic) return input.graphic.text[language] || t("motion");
  const source = typeof input === "string" ? input : input.source;
  const asset = state.value?.videos.find((v) => v.file === source);
  return asset ? asset.name || t("sourceVideo") :
    projectMotion(source, state.value?.script)?.name ?? source.replace(/^local\//, "");
}

// Reserve existing media, including old projects with implicit lanes.
export function audioPlacement(originals = current()?.originals ?? []) {
  const rows: { start: number; end: number }[][] = [];
  for (const c of originals)
    (rows[c.lane ?? 0] ??= []).push({ start: c.start, end: c.start + clipDuration(c) });
  for (const lane of state.peek()?.script.trackLocks?.audio ?? [])
    (rows[lane] ??= []).push({ start: 0, end: Infinity });
  return (start: number, duration: number, preferred = 0) =>
    freeLane(rows, { start, end: start + duration }, preferred);
}

export function useSequence(requestedLane?: number, tag = locale.value) {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const scenes = useScenes();
  useDuration();
  const data = state.value;
  const script = data && cutFor(data.script, tag);
  const original: VideoClip[] = data?.footage
    ? [{ id: "legacy", source: data.footage.file, in: 0, out: data.footage.duration, speed: 1 }]
    : script?.project === "footage"
      ? []
      : scenes
          .map((s, i) => ({
            id: "scene-" + i,
            source: sceneSource(s.name),
            in: 0,
            out: s.onCacheChanged.current.duration / fps,
            speed: 1,
          }))
          .filter((c) => c.out > 0);
  const track = data?.tracks[tag];
  const lane = requestedLane ?? Math.min(activeVideoLane.value, (track?.videoCount ?? 1) - 1);
  const allVideo = script?.video ?? original;
  const video = allVideo.filter((c) => (c.lane ?? 0) === lane);
  const items = track?.video?.filter((i) => (i.clip.lane ?? 0) === lane) ?? arrange(video);
  const clock = track?.video ? (track.clocks[lane] ?? []) : [];
  const sourceClock = (at: number) => sourceTime(clock, at);
  const outputClock = (at: number) => outputTime(clock, at);
  const originals = (script?.originals ?? []).map((c, i) => ({
    ...c,
    lane: track?.originals[i]?.lane ?? c.lane,
  }));
  const replaceLane = (clips: VideoClip[]) => [
    ...allVideo.filter((c) => (c.lane ?? 0) !== lane),
    ...clips,
  ];
  const end = items.at(-1)?.end ?? 0;
  const lengthOf = (source: string, audio = false, stream = 0) => {
    const asset = data?.videos.find((v) => v.file === source);
    return (
      (audio ? (asset?.streams?.[stream]?.duration ?? asset?.audioDuration) : undefined) ??
      asset?.duration ??
      projectMotion(source, script)?.duration ??
      lengths.value[source] ??
      Math.max(0, ...allVideo.filter((c) => c.source === source).map((c) => c.out))
    );
  };

  function replaceSounds(s: NarrationScript, next: Original[]) {
    replaceOriginals(s, originals, next, data?.tracks);
  }

  function setPicture(
    s: NarrationScript,
    next: VideoClip[],
    cut?: LinkedCut,
    laneChange?: Original,
  ) {
    if (originals.some((a) => a.videoId)) {
      const synced = followVideo(
        allVideo,
        next,
        originals,
        track?.clocks ?? [],
        lengthOf,
        uid,
        cut,
      );
      if (!synced) throw Error(t("linkBounds"));
      if (laneChange) {
        const moved = synced.find((c) => c.id === laneChange.id);
        if (moved) moved.lane = laneChange.lane;
      }
      if (cut && (s.transitions?.length || (runtime.providers.video && s.settings?.regions))) {
        // followVideo emits the two halves consecutively for each linked stream.
        for (let i = 1; i < synced.length; i++) {
          const left = synced[i - 1], right = synced[i];
          if (left.videoId === cut.left && right.videoId === cut.right &&
              !originals.some(old => old.id === right.id))
            inheritRegionCut(s, left.id, right.id, "audio", !!runtime.providers.video);
        }
      }
      replaceSounds(s, synced);
    }
    if (cut) inheritRegionCut(s, cut.left, cut.right, "video", !!runtime.providers.video);
    s.video = next;
  }
  function save(next: VideoClip[]) {
    saveAll(replaceLane(next));
  }
  function saveAll(next: VideoClip[], cut?: LinkedCut) {
    if (locked()) return;
    player.togglePlayback(false);
    void action(() => edit((s) => setPicture(s, next, cut), data ?? undefined));
  }

  function changeAudio(next: Original[], cut?: LinkedCut["audio"]) {
    if (locked()) return;
    const changes = new Map(next.map((c) => [c.id, c]));
    const parent = originals.find((a) => {
      const b = changes.get(a.id);
      return (
        a.videoId &&
        (!b || a.start !== b.start || a.in !== b.in || a.out !== b.out || a.speed !== b.speed)
      );
    });
    void action(() =>
      edit((s) => {
        if (!parent) {
          if (cut) inheritRegionCut(s, cut.left, cut.right, "audio", !!runtime.providers.video);
          return replaceSounds(s, next);
        }
        const changed = changes.get(parent.id);
        const right = next.find(
          (a) => a.videoId === parent.videoId && !originals.some((old) => old.id === a.id),
        );
        const result = editFromSound(
          allVideo,
          parent,
          changed,
          track?.clocks ?? [],
          lengthOf,
          uid,
          right,
        );
        if (!result) throw Error(t("linkBounds"));
        setPicture(s, result.video, result.cut, changed);
      }, data ?? undefined),
    );
  }

  function add(source: string, drop?: { start: number; lane: number; insert: boolean }) {
    if (locked()) return;
    const asset = data?.videos.find((v) => v.file === source);
    if (!visibleMedia(source, tag) || asset?.audioOnly || (!asset && !motionNames().includes(source))) return;
    player.togglePlayback(false);
    void action(async () => {
      const duration = asset?.duration ?? (await measure(source, locale.value));
      const clip = { id: uid(), source, in: 0, out: duration, speed: 1 };
      const start = drop?.start ?? end;
      const target = drop?.lane ?? lane;
      await edit((s) => {
        if (drop && track && data) {
          const reason = dropMedia(s, track, allVideo, { ...clip, lane: target }, start,
            { insert: drop.insert, tracks: data.tracks });
          if (reason) throw Error(t(reason));
        } else {
          setPicture(s, replaceLane([...video, { ...clip, lane, gap: 0 }]));
        }
        if (asset?.audio) {
          const place = audioPlacement(s.originals?.map((c, i) => ({
            ...c, lane: c.lane ?? track?.originals[i]?.lane ?? 0,
          })));
          s.originals ??= [];
          const streams = asset.streams ?? [{ duration: asset.audioDuration ?? duration }];
          for (const [stream, info] of streams.entries()) {
            s.originals.push({
              ...clip,
              id: uid(),
              videoId: clip.id,
              start,
              out: info.duration,
              lane: place(start, info.duration),
              stream,
              muted: stream !== 0,
            });
          }
        }
      }, data ?? undefined);
      selectedVideo.value = clip.id;
      activeVideoLane.value = target;
      if (drop === undefined) seekAfterEdit(start);
      openPanel("video");
    });
  }

  function select(id: string, seek = true) {
    if (locked()) return;
    const item = items.find((i) => i.clip.id === id);
    if (!item) return;
    player.togglePlayback(false);
    activeVideoLane.value = lane;
    if (seek && (player.status.time < item.start || player.status.time >= item.end))
      player.requestSeek(toFrame(item.start, fps));
    selectedVideo.value = id;
    openPanel("video");
  }

  function move(id: string, slot: number) {
    const from = video.findIndex((c) => c.id === id);
    if (from < 0 || slot === from || slot === from + 1 || locked()) return;
    const next = moveVideo(video, from, slot);
    selectedVideo.value = id;
    save(next);
  }

  function split(at = player.status.time) {
    const id = uid();
    const next = splitVideo(video, sourceClock(at), id);
    if (!next) {
      error.value = t("splitHint");
      return;
    }
    activeVideoLane.value = lane;
    selectedVideo.value = id;
    const left = next[next.findIndex((c) => c.id === id) - 1];
    saveAll(replaceLane(next), { left: left.id, right: id, time: at });
    openPanel("video");
  }
  function update(clip: VideoClip) {
    // The inspector displays a resolved clip. Keep regional sources and text out of the shared edit.
    save(video.map(c => {
      if (c.id !== clip.id) return c;
      const fields = script?.settings?.regions?.[tag]?.variables?.[c.id];
      const next = { ...clip, source: c.source, graphic: c.graphic };
      if (fields && next.variables) {
        next.variables = { ...next.variables };
        for (const key of Object.keys(fields)) {
          if (c.variables?.[key] === undefined) delete next.variables[key];
          else next.variables[key] = c.variables[key];
        }
      }
      return next;
    }));
  }
  function remove(id: string, ripple = false) {
    saveAll(removeVideo(allVideo, id, ripple));
    selectedVideo.value = "";
    if (panel.value === "video" || panel.value === "effects") openPanel("inspector");
  }
  function removeAudio(id: string, ripple = false) {
    const parent = originals.find((clip) => clip.id === id)?.videoId;
    if (parent) saveAll(removeVideo(allVideo, parent, ripple));
    else changeAudio(removeOriginal(originals, id, ripple));
  }
  return {
    lane,
    allVideo,
    saveAll,
    save,
    sourceClock,
    outputClock,
    items,
    video,
    end,
    originals,
    add,
    move,
    select,
    update,
    split,
    remove,
    removeAudio,
    changeAudio,
    lengthOf,
  };
}
