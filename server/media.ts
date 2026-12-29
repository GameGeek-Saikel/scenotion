import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { NarrationLocale, VoiceTake } from "../src/narration/model";
import type { Timeline } from "../src/narration/timeline";
import { clipDuration } from "../src/narration/video.ts";
import { audioFades } from "./transitionAudio.ts";

const requireModule = createRequire(import.meta.url);
const toolRoot = path.resolve(".cache", "ffmpeg-9.1-full_build", "bin");
const localTools = process.platform === "win32" && process.arch === "x64" &&
  ["ffmpeg.exe", "ffprobe.exe"].every(file => existsSync(path.join(toolRoot,file)));
function fallbackFFmpeg(): string {
  try {
    const binary = requireModule("ffmpeg-static");
    if (binary && existsSync(binary)) return binary;
  } catch {
    // The optional installer may be unavailable on offline or unsupported platforms.
  }
  return requireModule("@ffmpeg-installer/ffmpeg").path;
}
export const ffmpeg = process.env.SCENOTION_FFMPEG ||
  (localTools ? path.join(toolRoot, "ffmpeg.exe") : fallbackFFmpeg());
export const ffprobe = process.env.SCENOTION_FFPROBE ||
  (localTools ? path.join(toolRoot,"ffprobe.exe") : requireModule("@ffprobe-installer/ffprobe").path);
// Only allow self-contained media. Never interpret an upload as a playlist or script.
export const videoInputs = "mov,matroska,webm,avi,asf,flv,mpeg,mpegts,mpegvideo,mxf,dv,ogg,ivf,h264,hevc,m4v,gif";
export const audioInputs = videoInputs + ",wav,w64,mp3,flac,aac,aiff,au,caf,amr,ape,ac3,eac3,dts,wv,tta";
const run = promisify(execFile);

// FFmpeg 9 removed -vsync. The offline installer still supplies builds predating -fps_mode.
let frameSync: Promise<string[]> | undefined;
export function frameSyncArgs() {
  return frameSync ??= run(ffmpeg, ["-version"], {windowsHide:true, timeout:10000}).then(({stdout}) => {
    const major = Number(/libavcodec\s+(\d+)/.exec(stdout)?.[1]);
    return major >= 60 ? ["-fps_mode","passthrough"] : ["-vsync","0"];
  });
}

// Older NVIDIA drivers can support Vulkan compute but lack the current NVENC API.
let nvencBinary = ffmpeg;
export async function checkNvencDriver() {
  if (!localTools || process.env.SCENOTION_FFMPEG) return;
  const args = ["-v","error","-f","lavfi","-i","color=size=320x240","-frames:v","1",
    "-c:v","h264_nvenc","-f","null","-"];
  const options = {windowsHide:true,timeout:10000};
  try {
    await run(ffmpeg,args,options);
    nvencBinary = ffmpeg;
  } catch (e) {
    if (!/required nvenc API version/i.test(String(e))) return;
    const compat = fallbackFFmpeg();
    if (await run(compat,args,options).then(() => true, () => false)) nvencBinary = compat;
  }
}

export function encoderBinary(args: string[]) {
  return args.some((arg,i) => args[i-1] === "-c:v" && arg.endsWith("_nvenc")) ? nvencBinary : ffmpeg;
}

export async function encode(args: string[], env?: NodeJS.ProcessEnv, progress?: (seconds: number) => void) {
  const output = progress ? ["-progress", "pipe:1"] : [];
  const task = run(encoderBinary(args), ["-nostdin", "-loglevel", "error", ...output, ...args], {
    windowsHide: true,
    timeout: progress ? 0 : 1800000,
    maxBuffer: 8 * 1024 * 1024,
    env,
  });
  if (!progress) {
    await task;
    return;
  }
  let last = -1;
  let pending = "";
  const timer = setTimeout(() => task.child.kill(), 120000);
  task.child.stdout?.on("data", chunk => {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop()!;
    for (const line of lines) {
      const time = /^out_time=(\d+):(\d+):([\d.]+)/.exec(line);
      if (!time) continue;
      const seconds = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
      if (seconds <= last) continue;
      last = seconds;
      timer.refresh();
      progress(seconds);
    }
  });
  try { await task; }
  finally { clearTimeout(timer); }
}

export async function durationOf(file: string) {
  const { stdout } = await run(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      file,
    ],
    { windowsHide: true, timeout: 30000 },
  );
  const duration = Number(stdout);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Invalid media duration");
  return duration;
}

const waveformCache = new Map<string, Promise<{ step: number; peaks: number[] }>>();

export function mediaWaveform(file: string, stream: number, duration: number) {
  const key = JSON.stringify([file, stream]);
  const cached = waveformCache.get(key);
  if (cached) return cached;
  const rate = 48000;
  const samples = Math.ceil(rate * Math.max(1 / 120, duration / 8192));
  const filter = [
    "aresample=" + rate,
    "asetnsamples=n=" + samples + ":p=0",
    "astats=metadata=1:reset=1",
    "ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=-",
  ].join(",");
  const result = run(
    ffmpeg,
    ["-nostdin", "-v", "error", "-i", file, "-map", "0:a:" + stream, "-af", filter, "-f", "null", "-"],
    { windowsHide: true, timeout: 120000, maxBuffer: 2 * 1024 * 1024 },
  ).then(({ stdout }) => ({
    step: samples / rate,
    peaks: Array.from(stdout.matchAll(/^lavfi\.astats\.Overall\.Peak_level=(.+)$/gm), ([, db]) => {
      const value = Number(db);
      return Number.isFinite(value) ? Math.min(1, 10 ** (value / 20)) : 0;
    }),
  }));
  waveformCache.set(key, result);
  if (waveformCache.size > 128) waveformCache.delete(waveformCache.keys().next().value!);
  void result.catch(() => {
    if (waveformCache.get(key) === result) waveformCache.delete(key);
  });
  return result;
}

export type MediaInfo = {
  streams: {
    codec_type: string; codec_name: string; pix_fmt?: string;
    color_space?: string; color_transfer?: string; color_primaries?: string; color_range?: string;
    profile?: string; level?: number; width?: number; height?: number;
    field_order?: string; sample_aspect_ratio?: string; start_time?: string; avg_frame_rate?: string;
    disposition?: { attached_pic?: number };
    side_data_list?: { side_data_type?: string }[];
  }[];
  format: { format_name: string; tags?: { major_brand?: string } };
};

export function basicInput(info: MediaInfo, name: string, audio: boolean) {
  const sound = info.streams.filter(s => s.codec_type === "audio");
  const video = info.streams.filter(s => s.codec_type === "video" && !s.disposition?.attached_pic);
  const type = info.format.format_name.split(",")[0];
  const mp4 = type === "mov" && !/^(qt|3g|mjp2)/i.test(info.format.tags?.major_brand ?? "");
  if (!audio) return /\.mp4$/i.test(name) && mp4 && video.length > 0 &&
    video.every(s => s.codec_name === "h264") && sound.every(s => s.codec_name === "aac");
  if (!sound.length || video.length) return false;
  return sound.every(s => {
    if (type === "wav") return /\.wav$/i.test(name) && s.codec_name.startsWith("pcm_");
    if (type === "mp3") return /\.mp3$/i.test(name) && s.codec_name === "mp3";
    return s.codec_name === "aac" && ((type === "aac" && /\.aac$/i.test(name)) || (mp4 && /\.m4a$/i.test(name)));
  });
}

export async function inspectInput(file: string, audio: boolean) {
  const { stdout } = await run(ffprobe, ["-v", "error", "-protocol_whitelist", "file,pipe",
    "-format_whitelist", audio ? audioInputs : videoInputs, "-show_entries",
    "stream=codec_type,codec_name,pix_fmt,color_primaries,color_transfer,color_space," +
      "profile,level,width,height,field_order,sample_aspect_ratio,start_time,avg_frame_rate,color_range:" +
      "stream_side_data=side_data_type:stream_disposition=attached_pic:format=format_name:format_tags=major_brand",
    "-of", "json", file], { windowsHide: true, timeout: 30000 });
  return JSON.parse(stdout) as MediaInfo;
}

export function canReference({ streams }: MediaInfo, file: string, audio: boolean) {
  return audio ? !streams.some(s => s.codec_type === "video") :
    /\.mp4$/i.test(file) && streams.find(s => s.codec_type === "video")?.codec_name === "h264";
}

export async function streamDurations(file: string) {
  return (await videoInfo(file)).metadata;
}

/** Share a single probe for frame sizing and decoder selection without changing saved assets. */
export async function videoInfo(file: string) {
  const { stdout } = await run(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name,start_time,duration,width,height,avg_frame_rate," +
        "color_primaries,color_transfer,color_space,color_range:stream_tags=title,language:format=duration",
      "-of",
      "json",
      file,
    ],
    { windowsHide: true, timeout: 30000 },
  );
  const data = JSON.parse(stdout) as {
    streams: {
      codec_type: string;
      codec_name: string;
      start_time?: string;
      avg_frame_rate?: string;
      color_primaries?: string;
      color_transfer?: string;
      color_space?: string;
      color_range?: string;
      duration?: string;
      width?: number;
      height?: number;
      tags?: { title?: string; language?: string };
    }[];
    format: { duration: string };
  };
  const length = (type: string) => {
    const stream = data.streams.find((s) => s.codec_type === type);
    return stream ? Number(stream.duration) || Number(data.format.duration) : 0;
  };
  const video = data.streams.find((s) => s.codec_type === "video");
  const [frames, seconds] = (video?.avg_frame_rate ?? "0/1").split("/").map(Number);
  const streams = data.streams
    .filter((s) => s.codec_type === "audio")
    .map((s) => ({
      duration: Number(s.duration) || Number(data.format.duration),
      title: s.tags?.title,
      language: s.tags?.language,
    }));
  const audioDuration = length("audio");
  const duration = video ? length("video") : audioDuration;
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    streams.some((s) => !Number.isFinite(s.duration) || s.duration <= 0)
  )
    throw Error("Invalid media duration");
  const metadata = {
    duration,
    audio: audioDuration > 0,
    audioDuration,
    streams,
    audioOnly: !video,
    primaries: video?.color_primaries,
    transfer: video?.color_transfer,
    colorMatrix: video?.color_space,
    width: video?.width,
    fps: frames > 0 && seconds > 0 ? frames / seconds : undefined,
    height: video?.height,
  };
  return { codec: video?.codec_name, start: Number(video?.start_time), range: video?.color_range, metadata };
}

export async function recognize(file: string, locale: NarrationLocale, stream = 0) {
  const wave = path.join(tmpdir(), randomUUID() + ".wav");
  try {
    await encode([
      "-i",
      file,
      "-map",
      "0:a:" + stream,
      "-vn",
      "-ar",
      "16000",
      "-ac",
      "1",
      wave,
    ]);
    const { stdout } = await run(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.resolve("scripts/speech.ps1"),
        locale,
        wave,
      ],
      { windowsHide: true, timeout: 900000, maxBuffer: 8 * 1024 * 1024 },
    );
    const result: NonNullable<VoiceTake["transcript"]> = JSON.parse(stdout);
    if (!result.length) throw new Error("No speech detected");
    return result;
  } finally {
    await fs.rm(wave, { force: true });
  }
}

export function mixArgs(
  directory: string,
  track: Timeline,
  out: string,
  channels = track.settings?.channels,
  resolve?: (file: string) => string,
) {
  const rate = track.settings?.sampleRate ?? 48000;
  const mono = channels === 1;
  const fades = audioFades(track.transitions, rate);
  const delayFor = (ms: number) => "adelay=" + (mono ? String(ms) : ms + "|" + ms);
  const args: string[] = [];
  const filters: string[] = [];
  const labels: string[] = [];
  for (const clip of track.clips) {
    const { take, scale, start, end } = clip;
    if (!track.narration || clip.muted || !take || end <= Math.max(0, start)) continue;
    if (!/^take-[a-z0-9-]+\.(webm|wav|m4a|ogg)$/.test(take.file))
      throw new Error("Invalid take");
    const i = labels.length;
    args.push("-i", path.join(directory, take.file));
    const { head, tail, duration, filters: envelope } = fades("voice", clip.id, end - start);
    const delay = Math.max(0, Math.round((start - head) * 1000));
    const effects = [
      "atrim=start=" + Math.max(0, take.trimStart - head / scale) + ":end=" + (take.trimEnd + tail / scale),
      "asetpts=PTS-STARTPTS",
      "aresample=" + rate,
      "aformat=channel_layouts=" + (mono ? "mono" : "stereo"),
      "volume=" + take.gainDb + "dB",
    ];
    let speed = 1 / scale;
    while (speed < 0.5) {
      effects.push("atempo=0.5");
      speed *= 2;
    }
    while (speed > 2) {
      effects.push("atempo=2");
      speed /= 2;
    }
    if (speed !== 1) effects.push("atempo=" + speed);
    if (take.fadeIn) effects.push("afade=t=in:d=" + (take.fadeIn * scale + head));
    if (take.fadeOut)
      effects.push(
        "afade=t=out:st=" +
          Math.max(0, end - start + head - take.fadeOut * scale) +
          ":d=" +
          (take.fadeOut * scale + tail),
      );
    effects.push(
      ...envelope,
      "atrim=start=" + Math.max(0, head - start) + ":end=" + duration,
      "asetpts=PTS-STARTPTS",
      delayFor(delay),
    );
    filters.push("[" + i + ":a]" + effects.join(",") + "[a" + i + "]");
    labels.push("[a" + i + "]");
  }
  for (const audio of track.originals) {
    if (audio.muted) continue;
    if (!/^take-[a-f0-9-]{36}\.(mp4|m4a)$/.test(audio.source))
      throw new Error("Invalid video audio");
    const i = labels.length;
    args.push("-i", resolve?.(audio.source) ?? path.join(directory, "..", audio.source));
    const { head, tail, duration, filters: envelope } = fades("audio", audio.id, clipDuration(audio));
    const effects = [
      "atrim=start=" + Math.max(0, audio.in - head * audio.speed) + ":end=" + (audio.out + tail * audio.speed),
      "asetpts=PTS-STARTPTS",
      "aresample=" + rate,
      "aformat=channel_layouts=" + (mono ? "mono" : "stereo"),
      "volume=" + (audio.gainDb ?? 0) + "dB",
    ];
    if (audio.speed !== 1) {
      const rate = Math.sqrt(audio.speed);
      effects.push("atempo=" + rate, "atempo=" + rate);
    }
    effects.push(
      ...envelope,
      "atrim=duration=" + duration,
      delayFor(Math.max(0, Math.round((audio.start - head) * 1000))),
    );
    filters.push(
      "[" + i + ":a:" + (audio.stream ?? 0) + "]" + effects.join(",") + "[a" + i + "]",
    );
    labels.push("[a" + i + "]");
  }
  if (!labels.length) return null;
  // amix in the pinned FFmpeg normalizes inputs. Compensate before clipping.
  filters.push(
    labels.join("") +
      "amix=inputs=" +
      labels.length +
      ":duration=longest:dropout_transition=100000,volume=" +
      labels.length +
      "[voice]",
  );
  return [...args, "-filter_complex", filters.join(";"), "-map", "[voice]", out];
}
