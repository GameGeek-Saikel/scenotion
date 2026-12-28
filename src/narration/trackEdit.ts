import { audioTrackAt, VOICE_LANE } from "./lanes.ts";
import type { NarrationScript } from "./model";
import type { Studio, Timeline } from "./timeline";
import { removeVideo, type Original, type VideoClip } from "./video.ts";

export type MediaKind = "video" | "audio";
export type TrackEdit = { kind: MediaKind; from: number; to: number | null };

// Destination is the final lane number. Null removes the lane and closes the gap.
export function remapLane(lane: number, { from, to }: TrackEdit) {
  if (lane === VOICE_LANE || lane < 0) return lane;
  if (lane === from) return to ?? -1;
  if (lane > from && (to === null || lane <= to)) return lane - 1;
  if (to !== null && lane < from && lane >= to) return lane + 1;
  return lane;
}

export function linkedTracks(track: Timeline, { kind, from, to }: TrackEdit) {
  const pictures = new Set<string>();
  const sounds = new Set<string>();
  if (to === null) {
    const removed = new Set(track.video?.filter(({ clip }) => (clip.lane ?? 0) === from)
      .map(({ clip }) => clip.id));
    for (const sound of track.originals) {
      if (sound.videoId && (kind === "video" ? removed.has(sound.videoId) : sound.lane === from))
        pictures.add(sound.videoId);
    }
    for (const sound of track.originals) {
      if (sound.videoId && pictures.has(sound.videoId) && (kind === "video" || sound.lane !== from))
        sounds.add(sound.id);
    }
  }
  return { pictures, sounds, count: sounds.size + (kind === "audio" ? pictures.size : 0) };
}

export function blockedTrackEdit(
  script: NarrationScript, track: Timeline, change: TrackEdit, sync = false,
) {
  const { kind, from, to } = change;
  const count = kind === "video" ? track.videoCount : track.audioCount;
  if (to === null && count <= 1) return kind === "video" ? "lastVideoTrack" : "lastAudioTrack";
  if (from < 0 || from >= count || (to !== null && (to < 0 || to >= count))) return "trackChanged";
  const moves = (lane: number) => remapLane(lane, change) !== lane;
  const locks = script.trackLocks;
  if (locks?.[kind]?.some(moves)) return "trackMoveLocked";
  if (kind === "audio" && locks?.audio?.some((lane) => {
    const input = audioTrackAt(script, lane)?.mix?.sidechain;
    return input !== undefined && moves(input);
  })) return "trackMoveLocked";
  if (to !== null || !locks) return;
  const { pictures, sounds } = linkedTracks(track, change);
  if (kind === "audio" && track.video?.some(({ clip }) =>
    pictures.has(clip.id) && locks.video?.includes(clip.lane ?? 0))) return "trackMoveLocked";
  if ((kind === "video" || sync) && track.originals.some((c) =>
    sounds.has(c.id) && locks.audio?.includes(c.lane ?? 0))) return "trackMoveLocked";
  if (locks.caption) {
    const ids = sync ? sounds : new Set<string>();
    if (kind === "audio") for (const c of track.originals) if (c.lane === from) ids.add(c.id);
    if (script.lines.some((line) => Object.values(line.binding ?? {})
      .some((link) => link?.kind === "original" && ids.has(link.id))))
      return "trackMoveLocked";
  }
}

function moveRow<T extends object>(rows: T[], count: number, { from, to }: TrackEdit): T[] {
  const next = Array.from({ length: count }, (_, i) => rows[i] ?? {} as T);
  const [item] = next.splice(from, 1);
  if (to !== null) next.splice(to, 0, item);
  return next;
}

export function detachCaptions(script: NarrationScript, tracks: Studio["tracks"], removed: Set<string>) {
  if (!removed.size) return;
  for (const line of script.lines) {
    for (const [lang, link] of Object.entries(line.binding ?? {})) {
      if (link?.kind !== "original" || !removed.has(link.id)) continue;
      const clip = tracks[lang]?.clips.find((item) => item.id === line.id);
      if (clip && clip.captionEnd - clip.captionStart >= 0.01)
        line.binding![lang] = { kind: "free", start: clip.captionStart, end: clip.captionEnd };
      else delete line.binding![lang];
    }
  }
}

export function editMediaTrack(
  script: NarrationScript,
  tracks: Studio["tracks"],
  track: Timeline,
  implicitVideo: VideoClip[],
  change: TrackEdit,
  linked?: "unlink" | "remove",
) {
  const reason = blockedTrackEdit(script, track, change, linked === "remove");
  if (reason) throw Error(reason);
  const map = (lane: number) => remapLane(lane, change);
  const { pictures, sounds, count: linkedCount } = linkedTracks(track, change);
  if (linkedCount && !linked) throw Error("Missing linked track choice");
  const removed = linked === "remove" ? sounds : new Set<string>();
  if (change.kind === "audio" && change.to === null) {
    for (const c of track.originals) if (c.lane === change.from) removed.add(c.id);
    if (linked === "remove") {
      for (const id of pictures) script.video = removeVideo(script.video ?? implicitVideo, id);
    }
  }
  detachCaptions(script, tracks, removed);
  // Removing linked audio from a video lane must not collapse implicit audio tracks.
  if (change.kind === "video" && removed.size) {
    const rows = script.audioTracks ??= [];
    while (rows.length < track.audioCount) rows.push({});
  }
  if (script.originals) {
    script.originals = script.originals.flatMap((sound, i) => {
      if (removed.has(sound.id)) return [];
      if (change.kind === "video") {
        if (sounds.has(sound.id)) delete sound.videoId;
        if (removed.size) sound.lane = track.originals[i].lane;
        return sound;
      }
      return { ...sound, lane: map(track.originals[i].lane ?? 0) };
    });
  }
  if (change.kind === "video") {
    const count = Math.max(...Object.values(tracks).map((item) => item.videoCount));
    script.videoTracks = moveRow(script.videoTracks ?? [], count, change);
    if (script.video || map(0) !== 0) {
      script.video = (script.video ?? implicitVideo).flatMap((clip) => {
        const lane = map(clip.lane ?? 0);
        if (lane < 0) return [];
        return lane === (clip.lane ?? 0) ? clip : { ...clip, lane };
      });
    }
    return;
  }

  const rows = moveRow(script.audioTracks ?? [], track.audioCount, change);
  script.audioTracks = rows;
  for (const mix of [script.master, script.voiceTrack?.mix, ...rows.map((row) => row.mix)]) {
    if (mix?.sidechain === undefined) continue;
    const lane = map(mix.sidechain);
    if (lane < 0) delete mix.sidechain;
    else mix.sidechain = lane;
  }
}

export function replaceOriginals(s: NarrationScript, originals: Original[], next: Original[], tracks?: Studio["tracks"]) {
  const retained = new Set(next.map((a) => a.id));
  s.originals = next;
  const removed = new Set(originals.filter((c) => !retained.has(c.id)).map((c) => c.id));
  if (tracks) detachCaptions(s, tracks, removed);
  for (const line of s.lines) {
    for (const link of Object.values(line.binding ?? {})) {
      if (link?.kind !== "original") continue;
      if (retained.has(link.id)) {
        // A split keeps recognized phrases on the matching half of their source.
        const left = next.find((a) => a.id === link.id)!;
        if (link.range && link.range.in >= left.out) {
          const right = next.find(
            (a) =>
              !originals.some((old) => old.id === a.id) &&
              a.source === left.source &&
              a.stream === left.stream &&
              a.in === left.out,
          );
          if (right) link.id = right.id;
        }
      }
    }
  }
}
