import { audioLanes, VOICE_LANE } from "./lanes.ts";
import type { NarrationLocale } from "./model";
import type { Cue, Timeline, VideoAsset } from "./timeline";
import type { Original } from "./video";
import type { VideoTuning, outputFilters } from "./encoding";
import type { ProjectSettings } from "./projectSettings";

export const allDeliveryLanguages = "*";
// FFmpeg 9.1 defaults to NMR, which can stall on a padded AAC track.
export const defaultAacCoder = "twoloop";
export const containers = ["mp4", "mkv", "mov", "webm", "webp", "gif"] as const;
export const videoCodecs = [
  "h264",
  "hevc",
  "av1",
  "vp9",
  "prores",
  "webp",
  "gif",
  "mpeg2video",
  "mjpeg",
] as const;
const streamCodecs = ["aac", "mp3", "pcm_s16le", "pcm_s24le", "flac", "opus"] as const;
export const audioCodecs = [...streamCodecs, "aac_adts"] as const;
export type Container = (typeof containers)[number];
export type VideoCodec = (typeof videoCodecs)[number];
export type AudioCodec = (typeof audioCodecs)[number];

export const videoChoices: Record<Container, VideoCodec[]> = {
  mp4: ["h264", "hevc", "av1"],
  mkv: ["h264", "hevc", "av1", "vp9", "prores", "mpeg2video", "mjpeg"],
  mov: ["h264", "hevc", "prores", "mjpeg"],
  webm: ["vp9", "av1"],
  webp: ["webp"],
  gif: ["gif"],
};
export const audioChoices: Record<Container, readonly AudioCodec[]> = {
  mp4: ["aac"],
  mkv: streamCodecs,
  mov: ["aac", "pcm_s16le", "pcm_s24le"],
  webm: ["opus"],
  webp: [],
  gif: [],
};
export const audioExt = {
  aac_adts: "aac",
  aac: "m4a",
  mp3: "mp3",
  pcm_s16le: "wav",
  pcm_s24le: "wav",
  flac: "flac",
  opus: "opus",
};
export const audioLabel = {
  aac_adts: "AAC · ADTS",
  aac: "AAC",
  mp3: "MP3",
  pcm_s16le: "PCM 16-bit",
  pcm_s24le: "PCM 24-bit",
  flac: "FLAC",
  opus: "Opus",
};
export const videoLabel = {
  mpeg2video: "MPEG-2",
  mjpeg: "Motion JPEG",
  h264: "H.264",
  hevc: "H.265 (HEVC)",
  av1: "AV1",
  vp9: "VP9",
  prores: "ProRes 422",
  gif: "GIF",
  webp: "WebP",
};

export const outputChannels = [1, 2] as const;
export const audioModes = ["mix", "tracks", "mixTracks", "files", "mixFiles"] as const;
export const subtitleFormats = ["off", "srt", "vtt", "ass"] as const;
export const textEncodings = ["utf8", "utf8bom", "utf16le"] as const;
export const subtitleCodec: Partial<Record<Container, string>> = {
  mp4: "mov_text",
  mov: "mov_text",
  mkv: "srt",
  webm: "webvtt",
};
export type Encoding = {
  managedOutput?: import("./colorSpaces").Profile;
  decoder?: string;
  filter?: ProjectSettings["filter"];
  retime?: ProjectSettings["retime"];
  audioMode?: (typeof audioModes)[number];
  lanes?: number[];
  audioQuality?: number;
  aacCoder?: "twoloop" | "fast";
  opusMode?: "on" | "off" | "constrained";
  opusApplication?: "voip" | "audio" | "lowdelay";
  compression?: number;
  embed?: boolean;
  subtitleOffset?: number;
  textEncoding?: (typeof textEncodings)[number];
  tuning?: VideoTuning;
  outputFilter?: (typeof outputFilters)[number];
  fastStart?: boolean;
  chapters?: import("./chapters").ChapterSource;
  keyInterval?: number;
  normalize?: number;
  video: boolean;
  container: Container;
  codec: VideoCodec;
  encoder: string;
  bitrate: number;
  fps: number;
  scale: number;
  audio: boolean;
  audioCodec: AudioCodec;
  audioRate: number;
  sampleRate: number;
  channels: number;
  burn: boolean;
  sidecar: (typeof subtitleFormats)[number];
};

export function audioOutputs(o: Encoding) {
  const mode = o.audioMode ?? "mix";
  const files = mode === "files" || mode === "mixFiles";
  return {
    files,
    mix: mode !== "files" && mode !== "tracks",
    tracks: mode === "tracks" || mode === "mixTracks",
  };
}

export function selectedLanes(o: Delivery, count: number, narration = true) {
  return audioLanes(count, narration).filter(
    (i) =>
      (!o.lanes || o.lanes.includes(i)) &&
      !o.muted.includes(i) &&
      (o.solo === undefined || o.solo === i),
  );
}

export function audioArgs(o: Encoding) {
  const codec = o.audioCodec === "aac_adts" ? "aac" : o.audioCodec;
  const quality = (codec === "aac" || codec === "mp3") && o.audioQuality !== undefined;
  return [
    "-c:a",
    codec === "mp3" ? "libmp3lame" : codec === "opus" ? "libopus" : codec,
    "-ar",
    String(o.sampleRate),
    "-ac",
    String(o.channels),
    ...(quality
      ? ["-q:a", String(o.audioQuality)]
      : ["aac", "mp3", "opus"].includes(codec)
        ? ["-b:a", o.audioRate + "k"]
        : []),
    ...(codec === "aac" ? ["-aac_coder", o.aacCoder ?? defaultAacCoder] : []),
    ...(codec === "opus"
      ? ["-vbr", o.opusMode ?? "on", "-application", o.opusApplication ?? "audio"]
      : []),
    ...(codec === "flac" && o.compression !== undefined
      ? ["-compression_level", String(o.compression)]
      : []),
  ];
}

export function segmentCues(cues: Cue[], start: number, end: number) {
  return cues
    .map((cue) => ({
      ...cue,
      start: Math.max(0, cue.start - start),
      end: Math.min(cue.end, end) - start,
    }))
    .filter((cue) => cue.end - cue.start >= 0.001);
}

export function orderedVideo(track: Timeline) {
  return [...(track.video ?? [])].sort(
    (a, b) => a.start - b.start || (a.clip.lane ?? 0) - (b.clip.lane ?? 0),
  );
}

export type TrackSelection = {
  solo?: number;
  hidden: number[];
  muted: number[];
  captions: boolean;
};
export const deliveryPresets = [
  "custom",
  "master",
  "share",
  "hevc",
  "av1",
  "archive",
  "animation",
  "gif",
  "music",
] as const;
export type Delivery = Encoding &
  TrackSelection & {
    preset?: (typeof deliveryPresets)[number];
    range?: { start: number; end: number };
    name: string;
    folder: string;
    language: NarrationLocale;
    individual: boolean;
    covers?: boolean;
    coverOptions?: import("./cover").CoverOptions;
    scenes: { start: number; end: number }[];
  };

export type FrameTiming = { drawMs?: number; packMs: number; readback?: "webgpu" };
export type RenderStats = {
  frames: number;
  totalFrames?: number;
  pass?: 1 | 2;
  fps: number;
  secondsLeft?: number;
  bytesPerFrame: number;
  averageDrawMs?: number;
  averagePackMs?: number;
  averageWriteMs: number;
};

export type RenderJob = {
  renderStats?: RenderStats;
  recoveries?: number;
  elapsed?: number;
  id: string;
  project: string;
  revision: string;
  options?: Delivery;
  attempt?: string;
  draft?: boolean;
  cancelRequested?: boolean;
  status: "queued" | "waiting" | "running" | "done" | "error" | "cancelled";
  stage: "prepare" | "mix" | "frames" | "finish" | "publish";
  progress: number;
  time: number;
  preview?: string;
  clipId?: string;
  locale?: NarrationLocale;
  files: string[];
  warnings: string[];
  error?: string;
};

// Store an exclusive end so a one-frame selection has a nonzero duration.
export function renderParts(
  track: Timeline,
  options?: Pick<Delivery, "range" | "individual" | "hidden" | "scenes">,
) {
  type Part = { start: number; end?: number; sceneId?: string; item?: NonNullable<Timeline["video"]>[number] };
  const duration = track.video && !track.implicitScenes ? Math.max(track.pictureEnd, track.audioEnd) : undefined;
  const { start, end } = options?.range ?? { start: 0, end: duration };
  const limit = Math.min(end ?? Infinity, duration ?? Infinity);
  if (start >= limit) return [];
  if (!options?.individual)
    return [{ start, end: Number.isFinite(limit) ? limit : undefined } as Part];
  const clips: Part[] = track.video
    ? orderedVideo(track)
        .filter((i) => !options.hidden.includes(i.clip.lane ?? 0) &&
          (!i.clip.graphic || i.clip.graphic.text[track.locale]))
        .map((item) => ({ start: item.start, end: item.end, item }))
    : options.hidden.includes(0)
      ? []
      : options.scenes;
  // Only the editor knows the source scene lengths before the first save.
  if (track.implicitScenes && !options.hidden.includes(0)) {
    clips.push(...options.scenes.map((scene, index) => ({ ...scene, sceneId: "scene-" + index })));
    clips.sort((a, b) => a.start - b.start || Number(!!a.item) - Number(!!b.item));
  }
  return clips
    .map((part) => ({
      ...part,
      start: Math.max(start, part.start),
      end: Math.min(limit, part.end!),
    }))
    .filter((part) => part.end > part.start);
}

export function deliveryTrack(
  track: Timeline,
  options: TrackSelection,
  originals?: { muted?: boolean }[],
): Timeline {
  const muted = (lane = 0) =>
    (lane === VOICE_LANE && !track.narration) ||
    options.muted.includes(lane) || (options.solo !== undefined && options.solo !== lane);
  return {
    ...track,
    video: track.video?.map((item) => ({
      ...item,
      hidden: options.hidden.includes(item.clip.lane ?? 0),
    })),
    captions: options.captions,
    captionTrackVisible: options.captions,
    clips: track.clips.map((c) => ({ ...c, muted: muted(c.lane) })),
    originals: track.originals.map((c, i) => ({
      ...c,
      muted: muted(c.lane) || !!originals?.[i]?.muted,
    })),
    voiceTrack: { ...track.voiceTrack, disabled: muted(VOICE_LANE) },
    audioTracks: Array.from({ length: track.audioCount }, (_, i) => ({
      ...track.audioTracks?.[i],
      disabled: muted(i),
    })),
  };
}

/** Native canvas transfer is safe only for SDR graphics targeting 8-bit sRGB. */
export function nativeGraphics(track: Timeline, encoding: Encoding) {
  const m = track.settings?.management;
  const out = encoding.managedOutput;
  return encoding.codec === "h264" && out?.space === "srgb" && out.range === "sdr" &&
    m?.gamut === "srgb" && !m.hdr && !!track.video?.length &&
    track.video.every(item => !item.clip.source.endsWith(".mp4"));
}

export type FrameRequest = {
  previewCache?: boolean;
  cacheTransport?: "avc" | "yuyv422" | "rgba";
  cacheStep?: number;
  cacheWebGL?: boolean;
  cacheIntra?: "dnxhr-lb" | "prores-proxy";
  review?: { frames: number[]; width: number; height: number };
  useStage?: boolean;
  rgba?: { width: number; height: number };
  nativeGraphics?: boolean;
  managedOutput?: Encoding["managedOutput"];
  start: number;
  end?: number;
  clipId?: string;
  options?: Pick<
    Delivery,
    | "fps"
    | "scale"
    | "hidden"
    | "captions"
    | "burn"
    | "decoder"
    | "filter"
    | "retime"
    | "subtitleOffset"
  >;
};

export function outputPicture(
  track: Timeline,
  options: NonNullable<FrameRequest["options"]>,
  defaults?: ProjectSettings,
) {
  const settings = track.settings ?? (options.filter || options.retime || options.decoder ? defaults : undefined);
  const offset = (options.subtitleOffset ?? 0) / 1000;
  return {
    settings: settings && {
      ...settings,
      filter: options.filter ?? settings.filter,
      retime: options.retime ?? settings.retime,
      codecs: options.decoder && !settings.codecs?.exportDecoder
        ? { ...settings.codecs, exportDecoder: options.decoder }
        : settings.codecs,
    },
    cues: offset
      ? track.cues.map((c) => ({ ...c, start: c.start + offset, end: c.end + offset }))
      : track.cues,
  };
}

export function pictureTrack(
  track: Timeline,
  request: FrameRequest,
  defaults?: ProjectSettings,
): Timeline {
  const { options, clipId } = request;
  if (!options) return track;
  return {
    ...track,
    ...outputPicture(track, options, defaults),
    transitions: clipId ? [] : track.transitions,
    video: track.video?.map((item) => ({
      ...item,
      hidden: clipId ? item.clip.id !== clipId : options.hidden.includes(item.clip.lane ?? 0),
    })),
    captions: options.captions,
    captionTrackVisible: options.captions && options.burn,
  };
}

// A muted link still counts as a link. Falling back in that case would restore muted sound.
export function clipAudio(
  track: Timeline,
  item: NonNullable<Timeline["video"]>[number],
  asset?: VideoAsset,
  range: { start: number; end: number } = item,
): Original[] {
  const { clip } = item;
  const { start, end } = range;
  const linked = track.originals.filter((a) => a.videoId === clip.id);
  // Rebase before mixing so a late cut doesn't generate hours of leading silence.
  if (linked.length)
    return linked
      .map((a) => ({
        ...a,
        start: Math.max(0, a.start - start),
        in: a.in + Math.max(0, start - a.start) * a.speed,
        out: Math.min(a.out, a.in + (end - a.start) * a.speed),
      }))
      .filter((a) => a.out > a.in);
  const duration = asset?.audioDuration ?? asset?.duration ?? 0;
  const trimIn = clip.in + (start - item.start) * clip.speed;
  const trimOut = Math.min(clip.out, duration, clip.in + (end - item.start) * clip.speed);
  if (!asset?.audio || trimOut <= trimIn || track.audioTracks?.[0]?.disabled) return [];
  return [
    {
      id: clip.id,
      source: clip.source,
      start: 0,
      in: trimIn,
      out: trimOut,
      speed: clip.speed,
      lane: 0,
      stream: 0,
    },
  ];
}
