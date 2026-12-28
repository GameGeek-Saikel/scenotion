import { VOICE_LANE } from "./lanes.ts";
import { followVideo } from "./linkedMedia.ts";
import { moveVoice, setCaption } from "./links.ts";
import { captionSource, defaultTakeManifest, isTrackLocked, setCaptionText, type NarrationScript } from "./model.ts";
import { placeMedia, type MediaEdit } from "./mediaEdit.ts";
import { timeline, type Studio, type Timeline } from "./timeline.ts";
import { detachCaptions } from "./trackEdit.ts";
import { arrange, clipDuration, removeOriginal, removeVideo, type Original, type VideoClip } from "./video.ts";

export type Item = {
  key: string;
  start: number;
  end: number;
  lane: number;
  link?: string;
  group?: string;
  /** Video duration before the destination lane's time mapping. */
  duration?: number;
  /** Original position of a clip being reordered on a target track. */
  origin?: Item;
};

export function clipItems(track: Timeline, video: VideoClip[]): Item[] {
  const items: Item[] = [];
  for (const { clip, start, end } of track.video ?? arrange(video))
    items.push({ key: "video:" + clip.id, start, end, lane: clip.lane ?? 0, duration: clipDuration(clip) });
  for (const c of track.originals)
    items.push({
      key: "original:" + c.id, start: c.start, end: c.start + clipDuration(c),
      lane: c.lane ?? 0, link: c.videoId && "video:" + c.videoId,
    });
  for (const c of track.clips) {
    if (c.take) items.push({ key: "voice:" + c.id, start: c.start, end: c.end, lane: VOICE_LANE });
    if (!c.captionRemoved)
      items.push({
        key: "caption:" + c.id, start: c.captionStart, end: c.captionEnd, lane: 0,
        link: c.link && c.link.kind !== "free" ? c.link.kind + ":" + c.link.id : undefined,
      });
  }
  if (track.clipGroups?.length) {
    const groups = new Map<string, string>();
    for (const group of track.clipGroups)
      for (const key of group) groups.set(key, group[0]);
    for (const item of items) item.group = groups.get(item.key);
  }
  return items;
}

/** Merge overlapping selections, or dissolve only the selected groups. */
export function groupClips(script: NarrationScript, selection: ReadonlySet<string>, remove: boolean) {
  const keys = new Set([...selection].filter(key => /^(video|original):/.test(key)));
  const keep: string[][] = [];
  for (const group of script.clipGroups ?? []) {
    if (group.some(key => keys.has(key))) group.forEach(key => keys.add(key));
    else keep.push(group);
  }
  if (!remove && keys.size > 1) keep.push([...keys]);
  if (keep.length) script.clipGroups = keep;
  else delete script.clipGroups;
}

/** Walk both directions so a multi-stream recording and its captions move just once. */
export function linkedClips(items: Item[], picked: ReadonlySet<string>) {
  const keys = new Set(picked);
  const links = new Map<string, string[]>();
  const first = new Map<string, string>();
  for (const { key, link, group } of items) {
    if (group && !first.has(group)) first.set(group, key);
    for (const other of [link, group && first.get(group)]) {
      if (!other || other === key) continue;
      if (!links.has(key)) links.set(key, []);
      if (!links.has(other)) links.set(other, []);
      links.get(key)!.push(other);
      links.get(other)!.push(key);
    }
  }
  for (const key of keys) for (const other of links.get(key) ?? []) keys.add(other);
  return keys;
}

export function clipsLocked(script: NarrationScript, items: Item[], keys: ReadonlySet<string>) {
  const locks = script.trackLocks;
  return items.some(({ key, lane }) => {
    if (!keys.has(key)) return false;
    if (key.startsWith("caption:")) return locks?.caption;
    if (key.startsWith("original:") || key.startsWith("voice:")) return isTrackLocked(locks, "audio", lane);
    return isTrackLocked(locks, "video", lane);
  });
}

export function dropMedia(
  script: NarrationScript, track: Timeline, video: VideoClip[], clip: Original | VideoClip,
  start: number, options: MediaEdit,
) {
  const key = ("start" in clip ? "original:" : "video:") + clip.id;
  const items = clipItems(track, video);
  items.push({ key, start, end: start + clipDuration(clip), lane: clip.lane ?? 0,
    duration: "start" in clip ? undefined : clipDuration(clip) });
  return placeMedia(script, track, video, items, new Set([key]), options, [clip]);
}

export function shiftedItems(
  items: Item[], keys: ReadonlySet<string>, picked: ReadonlySet<string>,
  delta: number, laneDelta: number, laneKind?: "video" | "audio",
) {
  return items.map(item => {
    if (!keys.has(item.key)) return item;
    const kind = item.key.startsWith("original:") ? "audio" : "video";
    const changeLane = picked.has(item.key) && !/^(voice|caption):/.test(item.key)
      && (!laneKind || laneKind === kind);
    return { ...item, origin: changeLane ? item : undefined, start: item.start + delta, end: item.end + delta,
      lane: item.lane + (changeLane ? laneDelta : 0) };
  });
}

// Recompute gaps only after placing the whole selection. Moving clips one at a time
// would collide with clips that are about to vacate their original positions.
export function moveClips(
  script: NarrationScript, track: Timeline, video: VideoClip[], picked: ReadonlySet<string>,
  delta: number, laneDelta = 0, laneKind?: "video" | "audio", options: MediaEdit = {},
) {
  const before = clipItems(track, video);
  const keys = linkedClips(before, picked);
  const { locale } = track;
  if (clipsLocked(script, before, keys)) return "trackMoveLocked";
  const items = shiftedItems(before, keys, picked, delta, laneDelta, laneKind);
  if (items.some(item => keys.has(item.key) && item.start < -1e-6)) return "clipCollision";
  for (const item of items) if (keys.has(item.key)) item.start = Math.max(0, item.start);
  const reason = placeMedia(script, track, video, items, keys, options);
  if (reason) return reason;
  const desired = new Map<string, number>();
  for (const c of track.clips) {
    if (keys.has("voice:" + c.id)) {
      moveVoice(script, locale, c, delta);
      desired.set(c.id, c.start + delta);
    }
    if (!c.link && keys.has("caption:" + c.id))
      setCaption(script, track, c, c.captionStart + delta, c.captionEnd - c.captionStart);
  }
  if (track.warps.length && [...keys].some((key) => /^(voice|caption):/.test(key))) {
    const manifest = defaultTakeManifest(script.project, locale);
    for (const [index, c] of track.clips.entries()) {
      if (c.take) manifest.lines[c.id] = { takes: [c.take] };
      else if (keys.has("caption:" + c.id) && !script.lines[index].binding?.[locale])
        desired.set(c.id, c.start + delta);
    }
    if (desired.size > 1) {
      const plan = timeline(script, manifest, desired);
      for (const [index, c] of plan.clips.entries()) {
        if (desired.has(c.id)) script.lines[index].timing![locale]!.offset = c.offset;
      }
    }
  }
}

export function deleteClips(
  script: NarrationScript, tracks: Studio["tracks"], track: Timeline, video: VideoClip[],
  keys: ReadonlySet<string>, ripple: boolean,
) {
  const { locale } = track;
  let next = video;
  for (const c of video) if (keys.has("video:" + c.id)) next = removeVideo(next, c.id, ripple);
  let sounds = script.originals ?? [];
  const removed = new Set<string>();
  for (const c of sounds) {
    if (keys.has("original:" + c.id)) removed.add(c.id);
    else if (c.videoId && keys.has("video:" + c.videoId)) delete c.videoId;
  }
  for (const id of removed) sounds = removeOriginal(sounds, id, ripple);
  if (next !== video) {
    script.video = next;
    if (ripple) {
      const synced = followVideo(video, next, sounds, track.clocks);
      if (!synced) return "linkBounds";
      sounds = synced;
    }
  }
  if (script.originals) script.originals = sounds;
  detachCaptions(script, tracks, removed);
  for (const [index, c] of track.clips.entries()) {
    const line = script.lines[index];
    if (keys.has("caption:" + c.id)) {
      setCaptionText(line, locale, "", captionSource(script));
      (line.removedCaption ??= {})[locale] = true;
      if (line.binding) delete line.binding[locale];
    } else if (c.link?.kind === "voice" && keys.has("voice:" + c.link.id)) {
      (line.binding ??= {})[locale] = { kind: "free", start: c.captionStart, end: c.captionEnd };
    }
    // Keep the take on disk and in the recording list. Script undo restores the placement.
    if (c.take && keys.has("voice:" + c.id)) {
      (line.removedTake ??= {})[locale] = c.take.id;
      (script.narration ??= {})[locale] = track.narration;
    }
  }
}
