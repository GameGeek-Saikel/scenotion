import type { NarrationScript } from "./model";
import { defaults, type Parameter, type Transform } from "./video.ts";

export const trackParameters = [
  "x", "y", "zoom", "width", "height", "rotate", "opacity",
] as const satisfies readonly Parameter[];
export type TrackParameter = (typeof trackParameters)[number];
export type VideoTransform = Partial<Pick<Transform, TrackParameter>>;
export type VideoTarget = number | "master";

export function videoTransform(
  script: Pick<NarrationScript, "videoMaster" | "videoTracks">, target: VideoTarget,
) {
  return target === "master" ? script.videoMaster : script.videoTracks?.[target]?.transform;
}

/** Apply a sparse edit without copying settings to clips or replacing other tracks. */
export function setVideoTransform(script: NarrationScript, target: VideoTarget, patch: VideoTransform | null) {
  const next = patch && { ...videoTransform(script, target), ...patch };
  if (next) for (const key of trackParameters) if (next[key] === defaults[key]) delete next[key];
  const transform = next && Object.keys(next).length ? next : undefined;
  if (target === "master") {
    if (transform) script.videoMaster = transform;
    else delete script.videoMaster;
  } else if (transform) {
    const rows = script.videoTracks ??= [];
    while (rows.length <= target) rows.push({});
    rows[target].transform = transform;
  } else if (script.videoTracks?.[target]) {
    delete script.videoTracks[target].transform;
  }
}
