import { VOICE_LANE } from "./lanes";
import { pasteMedia, type ClipClipboard } from "./clipClipboard";
import { isTrackLocked, type NarrationScript } from "./model";
import { type Studio, type Timeline, type VideoAsset } from "./timeline";
import { minStoredLength, type VideoClip } from "./video";

export type SourceRange = { start: number; end: number };
export type SourceTarget = { at: number; videoLane: number; audioLane?: number; stream?: number; insert: boolean };

export function sourceRange(
  script: NarrationScript, tracks: Studio["tracks"], track: Timeline, video: VideoClip[],
  asset: VideoAsset, range: SourceRange, target: SourceTarget,
) {
  const { start, end } = range;
  const duration = end - start;
  const soundOnly = asset.audioOnly || target.stream !== undefined;
  const stream = target.stream ?? 0;
  const streams = asset.streams?.length ? asset.streams : [{ duration: asset.audioDuration ?? asset.duration }];
  if (soundOnly && (!asset.audio || !Number.isInteger(stream) || !streams[stream] || target.audioLane === undefined))
    return "sourceNoAudio";
  const available = soundOnly ? streams[stream].duration : asset.duration;
  if (asset.offline || !Number.isFinite(duration) || start < 0 || end > available + 1e-6 || duration < minStoredLength - 1e-6)
    return "sourceBounds";
  const picture = { source: asset.file, id: "source", in: start, out: end, speed: 1, lane: 0 };
  const source: ClipClipboard = {
    project: script.project, regions: {}, pictures: [picture], sounds: [],
    items: [{ key: "video:source", lane: 0, start: 0, end: duration, duration }],
  };
  if (soundOnly) {
    source.pictures = [];
    source.sounds = [{ ...picture, stream, start: 0 }];
    source.items = [{ key: "original:source", lane: 0, start: 0, end: duration }];
  } else if (target.audioLane !== undefined && asset.audio) {
    for (const [index, stream] of streams.entries()) {
      const out = Math.min(stream.duration, end);
      if (out - start < minStoredLength - 1e-6) continue;
      const id = "stream-" + index;
      const lane = source.sounds.length;
      source.sounds.push({ ...picture, id, videoId: picture.id, start: 0, out, stream: index, lane, muted: lane !== 0 });
      source.items.push({ key: "original:" + id, lane, start: 0, end: out - start, link: "video:source" });
    }
    if (!source.sounds.length) return "sourceNoAudio";
  }
  // Audio lanes beyond the last existing lane are materialized by routeAudio.
  const count = (target.audioLane ?? 0) + source.sounds.length;
  if (count > VOICE_LANE) return "clipCollision";
  const destination = count <= track.audioCount ? track : { ...track, audioCount: count };
  return pasteMedia(script, tracks, destination, video, source, target.at, target);
}

/** Replace only the selected picture. Keep track position, speed and linked
 * recordings intact, and translate source-time automation to the new in point. */
export function replacePicture(
  script: NarrationScript, video: VideoClip[], id: string, asset: VideoAsset, range: SourceRange,
) {
  const clip = video.find(c => c.id === id);
  if (!clip || !clip.source.endsWith(".mp4")) return "sourceSelect";
  if (isTrackLocked(script.trackLocks, "video", clip.lane)) return "trackMoveLocked";
  const out = range.start + (clip.out - clip.in);
  if (asset.offline || asset.audioOnly || range.start < 0 || out > Math.min(asset.duration, range.end) + 1e-6)
    return "sourceTooShort";
  if (Object.values(script.settings?.regions ?? {}).some(r => r.pictures?.[id])) return "sourceRegional";
  const next = structuredClone(clip);
  next.source = asset.file;
  next.in = range.start;
  next.out = out;
  const delta = next.in - clip.in;
  for (const curve of Object.values(next.keys ?? {})) {
    for (const key of curve) {
      key.time += delta;
      if (key.time < 0 || key.time > 86400) return "sourceKeyBounds";
    }
  }
  if (next.dynamicZoom) {
    next.dynamicZoom.start += delta;
    next.dynamicZoom.end += delta;
    if (next.dynamicZoom.start < 0 || next.dynamicZoom.end > 86400) return "sourceKeyBounds";
  }
  script.video = video.map(c => c === clip ? next : c);
}
