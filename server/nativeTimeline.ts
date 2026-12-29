import { defaultManagement, isSrgbSdr, sourceProfile, workingProfile } from "../src/narration/colorSpaces.ts";
import { pictureTrack, type FrameRequest } from "../src/narration/delivery.ts";
import { toFrame } from "../src/narration/frames.ts";
import { sourceTime, type Timeline, type VideoAsset } from "../src/narration/timeline.ts";
import { defaults, parameters, type VideoClip } from "../src/narration/video.ts";
import { nativeInset, type NativeOverlay } from "./nativeOverlay.ts";

/** Output frames are absolute and end is exclusive. A span without a file needs the compositor. */
type Sample = { file: string; sourceStart: number };
export type TimelineSpan = { start: number; end: number } & (
  | (Sample & { overlay?: NativeOverlay; foreground?: Sample })
  | { file?: undefined; sourceStart?: undefined; overlay?: undefined }
);

function unmodified(clip: VideoClip, inset: boolean) {
  return clip.speed === 1 && !clip.graphic && !clip.dynamicZoom &&
    !clip.grade?.some(node => !node.disabled && node.mix !== 0) &&
    parameters.every(key => (inset && (key === "x" || key === "y")) ||
      (!clip.keys?.[key]?.length && ((inset && (key === "opacity" || key === "zoom")) ||
      (clip.transform?.[key] ?? defaults[key]) === defaults[key])));
}

type Layer = TimelineSpan & {
  lane?: number;
  inset?: (start: number, end: number) => NativeOverlay | undefined;
};

function visible(active: Set<Layer>, start: number, end: number) {
  if (active.size !== 1 && active.size !== 2) return;
  const [a, b] = active;
  const [base, top] = a.inset ? [b, a] : [a, b];
  if (!base?.file || base.inset) return;
  const sample = { file: base.file, sourceStart: base.sourceStart + (start - base.start) };
  if (!top) return sample;
  if (!top.file || !top.inset || (base.lane ?? 0) >= (top.lane ?? 0)) return;
  const overlay = top.inset(start, end);
  if (!overlay) return;
  const sourceStart = top.sourceStart + (start - top.start);
  // Share the decoder only for the very same sample. A trimmed second clip
  // gets its own seek and timestamp validation even when the file matches.
  return { ...sample, overlay, ...(top.file === sample.file && sourceStart === sample.sourceStart
    ? {} : { foreground: { file: top.file, sourceStart } }) };
}

/** Split on edit boundaries rather than scanning every layer of every frame.
 * The caller validates the file's stream layout and constant frame rate before decoding.
 */
export function nativeTimeline(
  track: Timeline, videos: VideoAsset[], request: FrameRequest, allowOverlay = true,
): TimelineSpan[] | undefined {
  const { options, end, managedOutput } = request;
  if (!options || end === undefined || options.scale !== 1 || request.useStage ||
      request.webCodecs || request.review || request.previewCache || request.nativeGraphics ||
      track.implicitScenes || !track.video?.length || track.videoMaster ||
      track.timelineGrade?.some(node => !node.disabled && node.mix !== 0)) return;
  const picture = pictureTrack(track, request);
  const { settings } = picture;
  if (!settings || settings.retime !== "sample" || (settings.zoom ?? 100) !== 100 ||
      (settings.lut && settings.lut !== "none" && settings.lutMix !== 0)) return;
  const decoder = settings.codecs?.exportDecoder;
  // Unmanaged browser decoding can assign a different matrix to untagged HD video.
  if (!managedOutput && decoder !== "cpu") return;
  if (decoder && decoder !== "cpu" && !(managedOutput && decoder === "browser")) return;
  // An SDR destination alone does not exclude tone mapping in a wide working space.
  if (managedOutput && (!isSrgbSdr(managedOutput) ||
      !isSrgbSdr(workingProfile(settings.management ?? defaultManagement)))) return;

  const { fps } = options;
  const first = Math.max(0, toFrame(request.start, fps));
  const limit = Math.max(first + 1, toFrame(end, fps));
  const pictureEnd = Math.min(limit, toFrame(picture.pictureEnd, fps));
  if (first >= pictureEnd) return;
  const assets = new Map(videos.map(asset => [asset.file, asset]));
  type Event = { frame: number; add: boolean; span: Layer };
  const events: Event[] = [];
  // layersAt compares the output clock with a small tolerance. Captions use the exact clock.
  function boundary(seconds: number, tolerance = 1e-8) {
    const frame = Math.floor(seconds * fps);
    return frame / fps + tolerance < seconds ? frame + 1 : frame;
  }
  function add(span: Layer) {
    if (span.start >= span.end) return;
    events.push({ frame: span.start, add: true, span }, { frame: span.end, add: false, span });
  }
  for (const item of picture.video ?? []) {
    const { clip } = item;
    if (item.hidden || (clip.graphic && !clip.graphic.text[picture.locale])) continue;
    const start = Math.max(first, boundary(item.start));
    const stop = Math.min(pictureEnd, boundary(item.end));
    if (start >= stop) continue;
    const lane = clip.lane ?? 0;
    const asset = assets.get(clip.source);
    const inset = allowOverlay && managedOutput && (clip.transform?.zoom ?? 100) < 100
      ? (start: number, end: number) => nativeInset(clip, settings, { start, end, seconds: frame => {
        const clock = frame / fps;
        const warps = picture.clocks[lane];
        return Math.max(0, clip.in + (clock < item.start ? clock - item.start :
          sourceTime(warps, clock) - sourceTime(warps, item.start)));
      } }) : undefined;
    // Match LayerDecoder's frame index for cuts that fall between output frames.
    const sourceStart = Math.floor((clip.in + (start / fps - item.start)) * fps + 1e-6);
    if (asset && !asset.audioOnly && !asset.offline && asset.file.endsWith(".mp4") &&
        asset.fps === fps && asset.width === settings.width && asset.height === settings.height &&
        sourceStart >= 0 && sourceStart + stop - start <= toFrame(asset.duration, fps) &&
        !settings.management?.overrides?.[asset.file] && isSrgbSdr(sourceProfile(settings, asset)) &&
        !picture.videoTracks?.[lane]?.transform && unmodified(clip, !!inset) &&
        !picture.clocks[lane]?.some(warp => warp.start < item.end && warp.end > item.start)) {
      add({ start, end: stop, file: asset.file, sourceStart, lane, inset });
    } else add({ start, end: stop });
  }
  for (const t of picture.transitions) if (t.kind === "video")
    add({ start: Math.max(first, boundary(t.start)), end: Math.min(pictureEnd, boundary(t.end)) });
  if (picture.captions && picture.captionTrackVisible) for (const cue of picture.cues)
    add({ start: Math.max(first, boundary(cue.start, 0)), end: Math.min(pictureEnd, boundary(cue.end, 0)) });

  const result: TimelineSpan[] = [];
  const active = new Set<Layer>();
  let cursor = first;
  function append(stop: number) {
    if (stop <= cursor) return;
    const layer: (Sample & { overlay?: NativeOverlay; foreground?: Sample }) | undefined = visible(active, cursor, stop);
    const previous = result.at(-1);
    if (layer?.file !== undefined) {
      if (previous?.file === layer.file && !previous.overlay && !layer.overlay &&
          previous.sourceStart + (cursor - previous.start) === layer.sourceStart)
        previous.end = stop;
      else result.push({ start: cursor, end: stop, ...layer });
    } else if (previous && !previous.file) previous.end = stop;
    else result.push({ start: cursor, end: stop });
    cursor = stop;
  }
  for (const event of events.sort((a, b) => a.frame - b.frame)) {
    append(event.frame);
    if (event.add) active.add(event.span);
    else active.delete(event.span);
  }
  // An audio tail holds the last picture. Let the renderer apply that hold and any overlays.
  append(limit);
  return result.some(span => span.file) ? result : undefined;
}
