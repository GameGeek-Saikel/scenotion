import type { NarrationScript } from "../../../../src/narration/model";
import type { Studio, Timeline } from "../../../../src/narration/timeline";
import { ids } from "../../../../src/plugins/manifest.ts";
import { scriptFields, type Storyboard } from "../../../../src/narration/storyboard.ts";

export function planning(board?: Storyboard) {
  const shots = board?.shots ?? [];
  if (!shots.length) return {
    status: scriptFields.some(key => board?.[key]?.trim()) ? "script-only" : "empty",
    next: "For video creation, read guide(plan) and use edit_storyboard to add timed shots with visual action, framing, sound and marker:auto before cutting. Skip for text-only or focused edits.",
  };
  const incomplete = shots.filter(s => !s.visual?.trim() && !s.picture && !s.images?.length);
  if (incomplete.length) return { status: "missing-visuals", count: incomplete.length,
    ids: incomplete.slice(0, 20).map(s => s.id),
    next: "For video creation use edit_storyboard op update to describe framing and action for these shots." };
  return { status: "planned", next: "Compare storyboard start/end against timeline. Use generation_brief with shot for assets and edit_timeline for clips." };
}

/** Bind the script clock to actual picture and audio times for a single locale. */
export function picturePlan(script: NarrationScript, track: Timeline) {
  const originalById = new Map(track.originals.map(a => [a.id, a]));
  return track.clips.map((clip, i) => {
    const line = script.lines[i];
    const waiting = clip.workflow === "voice" && !clip.link;
    const audio = clip.link?.kind === "original" ? originalById.get(clip.link.id) : undefined;
    return {
      lineId: line.id,
      scene: line.scene,
      text: clip.text,
      workflow: clip.workflow,
      basis: waiting ? "awaiting-voice" : clip.link ? "audio" : "caption",
      start: clip.captionStart,
      end: clip.captionEnd,
      sourceStart: line.start,
      sourceEnd: line.end,
      audio: clip.link,
      stream: audio?.stream,
      muted: audio?.muted,
    };
  });
}

export function withPicturePlans(state: Studio) {
  return { ...state, ...(state.plugins?.enabled.includes(ids.storyboard) && { planning: planning(state.script.storyboard) }),
    tracks: Object.fromEntries(Object.entries(state.tracks)
    .map(([locale, track]) => [locale, { ...track, picturePlan: picturePlan(state.script, track) }])) };
}
