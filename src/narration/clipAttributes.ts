import { clipItems, clipsLocked } from "./clipSelection";
import type { ClipClipboard } from "./clipClipboard";
import type { NarrationScript } from "./model";
import type { Timeline } from "./timeline";
import { parameters, sample, zoomFactor, type Keyframe, type Parameter, type VideoClip } from "./video";

export const videoAttributes = ["transform", "crop", "effects", "dynamicZoom"] as const;
export const audioAttributes = ["gain", "audioOff"] as const;
export type Attribute = typeof videoAttributes[number] | typeof audioAttributes[number] | "attributeKeys";

function group(key: Parameter) {
  if (key.startsWith("crop")) return "crop";
  return ["brightness", "contrast", "saturation", "hue", "blur", "grayscale", "sepia", "invert"].includes(key)
    ? "effects" : "transform";
}

function fitTime(time: number, from: VideoClip, to: VideoClip) {
  if (time <= from.in) return to.in;
  if (time >= from.out) return to.out;
  return to.in + (time - from.in) / (from.out - from.in) * (to.out - to.in);
}

// Clip keys use source time. Sample the cut boundaries so the pasted curve
// starts and ends at the same values even when the source was already trimmed.
function fitKeys(keys: Keyframe[], from: VideoClip, to: VideoClip) {
  const mapped = keys.filter(k => k.time >= from.in && k.time <= from.out).map(k => ({
    ...k, time: fitTime(k.time, from, to),
  }));
  const before = keys.filter(k => k.time < from.in).at(-1);
  if (before && mapped[0]?.time !== to.in)
    mapped.unshift({ time: to.in, value: sample(keys, from.in), ease: before.ease });
  if (keys.at(-1)!.time > from.out && mapped.at(-1)?.time !== to.out)
    mapped.push({ time: to.out, value: sample(keys, from.out), ease: "linear" });
  return mapped;
}

function pictureAttributes(from: VideoClip, to: VideoClip, fields: ReadonlySet<Attribute>) {
  const next = structuredClone(to);
  for (const key of parameters) {
    if (!fields.has(group(key))) continue;
    const value = from.transform?.[key];
    if (value === undefined) delete next.transform?.[key];
    else (next.transform ??= {})[key] = value;
    if (!fields.has("attributeKeys")) continue;
    const keys = from.keys?.[key];
    if (keys?.length) (next.keys ??= {})[key] = fitKeys(keys, from, to);
    else delete next.keys?.[key];
  }
  if (fields.has("dynamicZoom")) {
    const zoom = from.dynamicZoom;
    if (!zoom) delete next.dynamicZoom;
    else {
      const start = fitTime(zoom.start, from, to);
      const end = fitTime(zoom.end, from, to);
      // A trimmed clip can lie wholly before or after the zoom.
      next.dynamicZoom = {
        start: start < end ? start : to.in, end: start < end ? end : to.out,
        from: zoomFactor(from, from.in) * 100, to: zoomFactor(from, from.out) * 100,
      };
    }
  }
  return next;
}

export function pasteAttributes(
  script: NarrationScript, track: Timeline, video: VideoClip[], source: ClipClipboard,
  picked: ReadonlySet<string>, fields: ReadonlySet<Attribute>, soundIndex = 0,
) {
  if (script.project !== source.project) return "clipboardEmpty";
  const pictures = videoAttributes.some(key => fields.has(key));
  const sounds = audioAttributes.some(key => fields.has(key));
  const targets = new Set([...picked].filter(key =>
    (pictures && key.startsWith("video:")) || (sounds && key.startsWith("original:"))));
  const items = clipItems(track, video).filter(item => targets.has(item.key));
  if (!targets.size || targets.size !== items.length || (pictures && source.pictures.length !== 1) ||
      (sounds && !source.sounds[soundIndex])) return "attributeSelection";
  if (clipsLocked(script, items, targets)) return "trackMoveLocked";
  if (pictures) script.video = video.map(clip => targets.has("video:" + clip.id)
    ? pictureAttributes(source.pictures[0], clip, fields) : clip);
  if (sounds) {
    const from = source.sounds[soundIndex];
    for (const clip of script.originals ?? []) {
      if (!targets.has("original:" + clip.id)) continue;
      if (fields.has("gain")) clip.gainDb = from.gainDb ?? 0;
      if (fields.has("audioOff")) clip.muted = !!from.muted;
    }
  }
}
