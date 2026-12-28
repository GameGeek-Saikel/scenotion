import type { TimelineMarker } from "./model";

export const scriptFields = ["outline", "draft", "music"] as const;
export const shotFields = ["scene", "visual", "dialogue", "sound"] as const;
export type ScriptField = typeof scriptFields[number];
export type ShotField = typeof shotFields[number];
export type StoryImage = { file: string; name: string };
export const storyImageId = /^[a-f0-9]{64}\.(png|jpg|webp)$/;
export const maxStoryImages = 64;
export const maxStoryImageBytes = 20 * 1024 * 1024;

export type StoryShot = Partial<Record<ShotField, string>> & {
  id: string;
  duration: number;
  /** Follow the planned start or pin the reference to an output time in seconds. */
  marker?: "auto" | number;
  picture?: string;
  /** The first image is the cover for the shot list and timeline. */
  images?: StoryImage[];
  audio?: string;
};

/** All video languages share the same planning text, including dialogue drafts. */
export type Storyboard = Partial<Record<ScriptField, string>> & {
  markers?: Partial<Record<ScriptField, number>>;
  soundtrack?: string;
  shots: StoryShot[];
};

/** The board has its own clock. Derive all intervals from the current shot order. */
export function storySpans(board?: Storyboard) {
  let time = 0;
  return (board?.shots ?? []).map((shot, index) => {
    const start = time;
    time = Math.round((start + shot.duration) * 1e6) / 1e6;
    return { shot, index, start, end: time };
  });
}

export type StoryMarker = TimelineMarker & { kind: "storyboard" } & (
  { field: ScriptField } | { shot: string }
);

/** Keep reference markers separate so regular marker edits at the same frame are independent. */
export function storyMarkers(board?: Storyboard) {
  const markers: StoryMarker[] = [];
  for (const field of scriptFields) {
    const time = board?.markers?.[field];
    if (time !== undefined) markers.push({ kind: "storyboard", time, field });
  }
  for (const { shot, start } of storySpans(board)) {
    if (shot.marker === undefined) continue;
    markers.push({ kind: "storyboard", time: shot.marker === "auto" ? start : shot.marker, shot: shot.id });
  }
  return markers.sort((a, b) => a.time - b.time);
}
