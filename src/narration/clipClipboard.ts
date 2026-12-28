import { captureCaptions, planCaptions, type CaptionCopy } from "./captionClipboard.ts";
import { clipItems, linkedClips, type Item } from "./clipSelection.ts";
import { copyRegion } from "./localizedMedia.ts";
import { placeMedia } from "./mediaEdit.ts";
import type { NarrationScript } from "./model";
import type { Region } from "./projectSettings";
import type { Studio, Timeline } from "./timeline";
import type { Original, VideoClip } from "./video";

export type ClipClipboard = {
  project: string;
  items: Item[];
  captions?: CaptionCopy[];
  pictures: VideoClip[];
  sounds: Original[];
  regions: Record<string, Region>;
  transitions?: NarrationScript["transitions"];
};

/** Capture the base sources and only the selected clips' regional overrides. */
export function copyMedia(
  script: NarrationScript, track: Timeline, video: VideoClip[], picked: ReadonlySet<string>,
  tracks: Studio["tracks"] = { [track.locale]: track }, languages?: string[],
): ClipClipboard | undefined {
  if (!picked.size || [...picked].some(key => !/^(video|original|caption):/.test(key))) return;
  const all = clipItems(track, video);
  const media = all.filter(item => /^(video|original):/.test(item.key));
  const linked = linkedClips(media, picked);
  const items = all.filter(item => linked.has(item.key));
  if (!items.length || items.length !== linked.size) return;
  const pictures = video.filter(clip => linked.has("video:" + clip.id));
  const sounds = (script.originals ?? []).filter(clip => linked.has("original:" + clip.id));
  const captions = captureCaptions(script, tracks, items, languages);
  if (pictures.length + sounds.length + captions.length !== items.length) return;
  const regions: Record<string, Region> = {};
  for (const [locale, source] of Object.entries(script.settings?.regions ?? {})) {
    const region: Region = {};
    for (const { id } of pictures) copyRegion(source, region, id, id, false);
    for (const { id } of sounds) copyRegion(source, region, id, id, true);
    if (Object.keys(region).length) regions[locale] = region;
  }
  const transitions = script.transitions?.filter(t => {
    const prefix = t.kind === "video" ? "video:" : "original:";
    return t.kind !== "voice" && linked.has(prefix + t.left) && linked.has(prefix + t.right);
  });
  return { project: script.project, items, captions, pictures: structuredClone(pictures), sounds: structuredClone(sounds),
    regions, transitions: structuredClone(transitions) };
}

export type PasteOptions = {
  linkVoice?: boolean;
  insert?: boolean;
  videoLane?: number;
  audioLane?: number;
  /** Use the same IDs for an automation preview and its saved edit. */
  nextId?: () => string;
};

export function laneSpan(items: readonly Item[], kind: "video" | "original") {
  const lanes = items.filter(item => item.key.startsWith(kind + ":")).map(item => item.lane);
  if (!lanes.length) return { first: 0, count: 0 };
  const first = Math.min(...lanes);
  return { first, count: Math.max(...lanes) - first + 1 };
}

/** Paste as a single edit so each linked stream is split at most once per edge. */
export function pasteMedia(
  script: NarrationScript, tracks: Studio["tracks"], track: Timeline, video: VideoClip[],
  source: ClipClipboard, time: number, options: PasteOptions = {},
) {
  if (source.project !== script.project || !source.items.length || !Number.isFinite(time) || time < 0)
    return "clipboardEmpty";
  const { pictures, sounds } = structuredClone({ pictures: source.pictures, sounds: source.sounds });
  const offset = time - Math.min(...source.items.map(c => c.start));
  const nextId = options.nextId ?? (() => "clip-" + crypto.randomUUID());
  const ids = new Map(source.items.map(item => [item.key, nextId()]));
  const videoShift = options.videoLane === undefined ? 0 : options.videoLane - laneSpan(source.items, "video").first;
  const audioShift = options.audioLane === undefined ? 0 : options.audioLane - laneSpan(source.items, "original").first;
  const captions = planCaptions(script, tracks, source.captions ?? [], ids, time,
    pictures.length || sounds.length ? offset : undefined, !!options.linkVoice);
  if (typeof captions === "string") return captions;
  const incoming = source.items.filter(item => !item.key.startsWith("caption:")).map(item => ({
    ...item, key: item.key.split(":")[0] + ":" + ids.get(item.key)!,
    lane: item.lane + (item.key.startsWith("video:") ? videoShift : audioShift),
    start: Math.max(0, item.start + offset), end: item.end + offset,
    link: item.link ? "video:" + ids.get(item.link)! : undefined,
  }));
  for (const c of pictures) c.id = ids.get("video:" + c.id)!;
  for (const c of sounds) {
    c.id = ids.get("original:" + c.id)!;
    if (c.videoId) c.videoId = ids.get("video:" + c.videoId);
  }
  const keys = new Set(incoming.map(c => c.key));
  const reason = placeMedia(script, track, video, [...clipItems(track, video), ...incoming],
    keys, { tracks, nextId, insertAt: options.insert ? time : undefined }, [...pictures, ...sounds]);
  if (reason) return reason;
  for (const entry of source.transitions ?? []) {
    const prefix = entry.kind === "video" ? "video:" : "original:";
    const left = ids.get(prefix + entry.left), right = ids.get(prefix + entry.right);
    if (left && right) (script.transitions ??= []).push({ ...structuredClone(entry), left, right });
  }
  for (const [locale, region] of Object.entries(source.regions)) {
    const target = script.settings?.regions?.[locale];
    if (!target) continue;
    for (const { id } of source.pictures) copyRegion(region, target, id, ids.get("video:" + id)!, false);
    for (const { id } of source.sounds) copyRegion(region, target, id, ids.get("original:" + id)!, true);
  }
  captions?.(keys);
  return keys;
}
