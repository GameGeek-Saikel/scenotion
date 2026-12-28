import type { NarrationScript } from "./model";
import { clipDuration, type Original } from "./video.ts";

// Keep the narration channel stable when ordinary audio tracks are added or removed.
// Project media lanes use indices 0 through 1999.
export const VOICE_LANE = 2000;
export const audioCode = (lane: number) => lane === VOICE_LANE ? "VO" : "A" + (lane + 1);
export function audioTrackAt(track: Pick<NarrationScript, "voiceTrack" | "audioTracks">, lane: number) {
  return lane === VOICE_LANE ? track.voiceTrack : track.audioTracks?.[lane];
}
export function audioLanes(count: number, narration = true) {
  const lanes = Array.from({ length: count }, (_, i) => i);
  if (narration) lanes.push(VOICE_LANE);
  return lanes;
}

type Span = { start: number; end: number };
export function freeLane(rows: Span[][], span: Span, preferred = 0, limit = Infinity): number {
  let lane = preferred;
  while (rows[lane]?.some((item) => item.start < span.end - 1e-6 && item.end > span.start + 1e-6))
    if (++lane >= limit) {
      // A project has at most as many media clips as available media lanes.
      return freeLane(rows, span);
    }
  (rows[lane] ??= []).push(span);
  return lane;
}

// Overlapping takes need separate waveforms, even when they share a mixer channel.
export function narrationRows(clips: (Span & { id: string; take?: unknown })[]) {
  const occupied: Span[][] = [];
  const rows: string[][] = [[]];
  for (const clip of clips.filter((c) => c.take).sort((a, b) => a.start - b.start)) {
    const lane = freeLane(occupied, clip);
    (rows[lane] ??= []).push(clip.id);
  }
  return rows;
}

export function routeAudio<T extends Span & { id: string; take?: unknown }>(
  script: NarrationScript,
  voices: T[],
) {
  const rows: Span[][] = [];
  const originals = (script.originals ?? []).map((c) => ({ ...c }));
  const clips = voices.map((c) => ({
    ...c,
    lane: VOICE_LANE,
    muted: !!script.voiceTrack?.disabled,
  }));
  function place(c: Original) {
    c.lane = freeLane(rows, { start: c.start, end: c.start + clipDuration(c) }, c.lane, VOICE_LANE);
    if (script.audioTracks?.[c.lane]?.disabled) c.muted = true;
  }
  // Explicit rows take precedence over automatic placement of legacy media.
  originals.filter((c) => c.lane !== undefined).forEach(place);
  originals.filter((c) => c.lane === undefined).forEach(place);
  return {
    clips,
    originals,
    audioCount: Math.max(1, rows.length, script.audioTracks?.length ?? 0),
  };
}
