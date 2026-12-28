import { z } from "zod";
import path from "node:path";
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { localeFolder } from "../../../../src/narration/model.ts";
import { trackChannels } from "../../../../src/narration/audioModel.ts";
import { audioTrackAt, VOICE_LANE } from "../../../../src/narration/lanes.ts";
import type { Studio } from "../../../../src/narration/timeline";
import { ids } from "../../../../src/plugins/catalog.ts";
import { audioInputs, encode, ffmpeg, ffprobe } from "../../../../server/media.ts";
import { mediaRoot, mix, resolveMedia, HttpError } from "../../../../server/storage.ts";
import { stem } from "../../../../server/mixdown.ts";
import { renderJob } from "../../../../server/render.ts";
import { timelineReview } from "./timelineReview.ts";
import { measureMixes, readLevels } from "../../../../server/mixLevels.ts";
import { videoLanguageSchema as locale } from "../../../../server/videoLanguage.ts";
import { id, seconds } from "./edit.ts";
import { storyImageId } from "../../../../src/narration/storyboard.ts";
import { imageFile, storyThumbnail } from "../../../../server/storyImages.ts";
import { coverFiles } from "../../../../src/narration/cover.ts";

const run = promisify(execFile);
const source = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("mixes"), revision: z.string().regex(/^[a-f0-9]{64}$/),
    locales: z.array(locale).min(1).max(32).optional(), history: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("timeline"), locale, revision: z.string().regex(/^[a-f0-9]{64}$/),
    captions: z.boolean().optional(), scopes: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("cover"), file: z.string().regex(storyImageId) }),
  z.strictObject({ kind: z.literal("storyboard"), file: z.string().regex(storyImageId) }),
  z.strictObject({ kind: z.literal("asset"), file: z.string().regex(/^take-[a-f0-9-]+\.(mp4|m4a)$/) }),
  z.strictObject({ kind: z.literal("render"), job: z.string().uuid(), index: z.number().int().nonnegative() }),
  z.strictObject({ kind: z.literal("take"), locale, line: id, takeId: id.optional() }),
  z.strictObject({ kind: z.literal("mix"), locale, lane: z.number().int().min(0).max(VOICE_LANE).optional() }),
]);
export const review = {
  source, output: z.enum(["reference", "proxy", "frames", "audio", "analysis"]),
  start: seconds.default(0), duration: seconds.positive().optional(), stream: z.number().int().min(0).max(255).default(0),
  times: z.array(seconds).min(1).max(12).optional(), height: z.number().int().min(96).max(1080).optional(),
};
const schema = z.object(review);
const inputs = ["-protocol_whitelist", "file,pipe", "-format_whitelist", audioInputs];
const opts = { windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 };
async function resolve(state: Studio, s: Exclude<z.infer<typeof source>, { kind: "storyboard" | "cover" | "timeline" | "mixes" }>) {
  const project = state.script.project;
  if (s.kind === "asset") return resolveMedia(state)(s.file);
  if (s.kind === "render") {
    const job = renderJob(s.job);
    const file = job.files[s.index];
    if (job.project !== project || !["done", "cancelled"].includes(job.status) || !file || /\.(srt|vtt|ass)$/i.test(file))
      throw new HttpError(404, "Select a finished media output for this project");
    return path.resolve(file);
  }
  const track = state.tracks[s.locale];
  if (!track) throw new HttpError(404, "Unknown locale");
  const dir = path.join(mediaRoot(project), localeFolder(s.locale));
  if (s.kind === "take") {
    const take = state.takes[s.locale]?.[s.line]?.takes.find(t => s.takeId ? t.id === s.takeId : t.active);
    if (!take || !/^take-[a-z0-9-]+\.(webm|wav|m4a|ogg)$/.test(take.file)) throw new HttpError(404, "Missing take");
    return path.join(dir, take.file);
  }
  if (state.plugins?.missing.includes(ids.audio)) throw new HttpError(409, "Restore the mixer first");
  if (state.plugins?.transitionPlugins?.some(t => t.kind === "audio" && t.language === s.locale))
    throw new HttpError(409, "Restore missing audio transition plugins first");
  if (s.lane === undefined) {
    const file = await mix(state, s.locale);
    if (!file) throw new HttpError(404, "Empty mix");
    return file;
  }
  const raw = await stem(dir, track, s.lane, resolveMedia(state));
  if (!raw) throw new HttpError(404, "Empty lane");
  const channels = trackChannels(audioTrackAt(track, s.lane), track.settings?.channels);
  const result = raw + ".wav";
  if (!(await fs.stat(result).catch(() => null)))
    await encode(["-f", "f32le", "-ar", String(track.settings?.sampleRate ?? 48000), "-ac", String(channels), "-i", raw, result]);
  return result;
}

async function probe(file: string) {
  const { stdout } = await run(ffprobe, ["-v", "error", ...inputs, "-show_entries",
    "format=duration,size,format_name:stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,time_base,duration,start_time,pix_fmt,color_space,color_transfer,color_primaries,sample_rate,channels,channel_layout,bit_rate:stream_tags=language,title",
    "-of", "json", file], opts);
  return JSON.parse(stdout) as { format: { duration: string }; streams: { codec_type: string }[] };
}

export async function inspect(state: Studio, args: z.infer<typeof schema>, maxHeight: number, port: number) {
  const { output, source, start, duration, stream } = args;
  if (source.kind === "mixes") {
    if (output !== "analysis" || start || duration !== undefined || stream || args.times)
      throw new HttpError(400, "Use analysis with whole mixes. For a time range or lane use kind mix.");
    return measureMixes(state, source.locales, source.history === true);
  }
  if (source.kind === "timeline") {
    if (output !== "frames") throw new HttpError(400, "Use frames for a timeline or render a draft for analysis");
    return timelineReview(state, port, source, args.times ?? [start], Math.min(args.height ?? maxHeight, maxHeight));
  }
  if (source.kind === "storyboard" || source.kind === "cover") {
    const cover = source.kind === "cover";
    if (cover ? !coverFiles(state.script).has(source.file)
      : !state.script.storyboard?.shots.some(shot => shot.images?.some(i => i.file === source.file)))
      throw new HttpError(404, "Choose an image attached to this project");
    const image = await imageFile(mediaRoot(state.script.project), source.file, cover ? "Covers" : "Storyboard");
    if (output === "reference") return { file: image.source, uri: pathToFileURL(image.source).href,
      mimeType: image.mime, revision: state.revision };
    if (output !== "frames") throw new HttpError(400, "Use reference or frames for a still image");
    const frame = await storyThumbnail(await fs.readFile(image.source), Math.min(args.height ?? maxHeight, maxHeight));
    return { revision: state.revision, blocks: [{ type: "image", mimeType: "image/png", data: frame.toString("base64") }] };
  }
  const file = path.resolve(await resolve(state, source));
  const info = await probe(file);
  const revision = source.kind === "render" ? renderJob(source.job).revision : state.revision;
  const reference = (file: string) => ({ file, uri: pathToFileURL(file).href });
  if (output === "reference") return { ...reference(file), ...info, revision };
  const video = info.streams.some(s => s.codec_type === "video");
  const audio = info.streams.filter(s => s.codec_type === "audio").length;
  if ((output === "audio" || audio) && stream >= audio) throw new HttpError(400, "Unknown audio stream");
  if (!video && (output === "frames" || output === "proxy")) throw new HttpError(400, "Select a video");
  const length = Number(info.format.duration);
  if (start >= length) throw new HttpError(400, "Start outside media");
  const height = Math.floor(Math.min(args.height ?? maxHeight, maxHeight) / 2) * 2;
  const scale = "scale=-2:'min(trunc(ih/2)*2," + height + ")'";
  const seek = (time: number) => [...inputs, "-ss", String(time), "-i", file];
  const slice = [...seek(start), ...(duration ? ["-t", String(duration)] : [])];
  const map = ["-map", "0:a:" + stream];
  const data = { revision, start, duration: Math.min(duration ?? length, length - start), stream };
  if (output === "frames" || output === "audio") {
    const times = output === "frames" ? args.times ?? [start] : [start];
    if (times.some(t => t >= length) || (output === "audio" && (!duration || duration > 60)))
      throw new HttpError(400, "Check frame times or supply 0 < audio duration <= 60 seconds");
    const blocks = [];
    let bytes = 0;
    for (const time of times) {
      const sound = output === "audio";
      const { stdout } = await run(ffmpeg, ["-nostdin", "-v", "error", ...seek(time),
        ...sound ? [...map, "-t", String(duration), "-ar", "16000", "-ac", "1", "-f", "wav"]
          : ["-map", "0:v:0", "-frames:v", "1", "-vf", scale, "-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe"],
        "pipe:1"], { ...opts, encoding: "buffer" });
      bytes += stdout.length;
      if (stdout.length <= 80 || bytes > 6 * 1024 * 1024) throw new HttpError(400, "No sample or response too large. Request fewer frames.");
      blocks.push({ type: sound ? "audio" : "image", mimeType: sound ? "audio/wav" : "image/jpeg", data: stdout.toString("base64") });
    }
    return { ...data, times, blocks };
  }
  if (output === "analysis") {
    const span = Math.min(duration ?? 60, length - start);
    if (span > 300) throw new HttpError(400, "Analyze up to 300 seconds per request");
    const { stderr } = await run(ffmpeg, ["-nostdin", "-hide_banner", "-nostats", ...inputs,
      "-ss", String(start), "-t", String(span), "-i", file,
      ...video ? ["-map", "0:v:0", "-vf", "scale=320:-2,blackdetect=d=0.25,select='gt(scene,0.32)',showinfo"] : [],
      ...audio ? [...map, "-af", "silencedetect=n=-40dB:d=0.3,volumedetect,ebur128=peak=true:framelog=verbose"] : [],
      "-f", "null", "-"], opts);
    const stamps = (pattern: RegExp) => Array.from(stderr.matchAll(pattern), m => +(+m[1] + start).toFixed(5));
    const level = (pattern: RegExp) => {
      const n = Number(pattern.exec(stderr)?.[1]);
      return Number.isFinite(n) ? n : null;
    };
    return { ...data, duration: span, sceneCuts: stamps(/pts_time:\s*([\d.e+-]+)/g),
      blackStarts: stamps(/black_start:([\d.e+-]+)/g), blackEnds: stamps(/black_end:([\d.e+-]+)/g),
      silenceStarts: stamps(/silence_start: ([\d.e+-]+)/g), silenceEnds: stamps(/silence_end: ([\d.e+-]+)/g),
      ...readLevels(stderr),
      meanDb: level(/mean_volume: (-?[\d.]+) dB/), ...info };
  }
  const dir = path.join(mediaRoot(state.script.project), ".ai-review");
  await fs.mkdir(dir, { recursive: true });
  const key = createHash("sha256").update(JSON.stringify([file, (await fs.stat(file)).mtimeMs, data, height])).digest("hex");
  const target = path.join(dir, key + ".mp4");
  if (!(await fs.stat(target).catch(() => null))) {
    const temp = path.join(dir, randomUUID() + ".mp4");
    try {
      await encode([...slice, "-map", "0:v:0", ...audio ? [...map, "-c:a", "aac"] : [],
        "-vf", scale, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-movflags", "+faststart", temp]);
      await fs.rename(temp, target);
    } finally { await fs.rm(temp, { force: true }); }
  }
  return { ...data, ...reference(target), ...(await probe(target)) };
}
