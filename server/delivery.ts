import { VOICE_LANE } from "../src/narration/lanes.ts";
import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import {
  audioChoices,
  allDeliveryLanguages,
  audioModes,
  audioOutputs,
  clipAudio,
  deliveryResolution,
  deliveryTrack,
  renderParts,
  selectedLanes,
  outputChannels,
  subtitleCodec,
  subtitleFormats,
  textEncodings,
  audioCodecs,
  containers,
  deliveryPresets,
  videoChoices,
  videoCodecs,
  type Delivery,
} from "../src/narration/delivery.ts";
import { chapterContainer, chapterStarts } from "../src/narration/chapters.ts";
import { videoLanguages } from "../src/narration/model.ts";
import { cutFor } from "../src/narration/languageCuts.ts";
import { clipDuration } from "../src/narration/video.ts";
import { videoLanguageSchema } from "./videoLanguage.ts";
import { coverOptionsSchema } from "./coverSchema.ts";
import { coverOutput, coverPixels, fitsCover } from "../src/narration/cover.ts";
import { ids } from "../src/plugins/manifest.ts";
import { filters, retimes } from "../src/narration/projectSettings.ts";
import { backends, hardwareId, rateModes, passes, outputFilters, tuningError } from "../src/narration/encoding.ts";
import type { Studio } from "../src/narration/timeline";
import { HttpError } from "./files.ts";

const audioLanes = z.array(z.number().int().min(0).max(VOICE_LANE)).max(VOICE_LANE + 1);
const lanes = z.array(z.number().int().min(0).max(1999)).max(2000);
const seconds = z.number().min(0).max(86400);
export const fileName = z.string().trim().min(1).max(120)
  .regex(/^[^<>:"/\\|?*\x00-\x1f]+$/)
  .regex(/[^. ]$/)
  .refine((v) => !/^(con|aux|prn|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(v));
export const deliverySchema = z.strictObject({
  exportMode: z.enum(["simple", "advanced"]).optional(),
  manualEncoder: z.boolean().optional(),
  tuning: z.strictObject({
    bitDepth: z.union([z.literal(8), z.literal(10)]).optional(),
    threads: z.number().int().min(1).max(64).optional(),
    parallelism: z.number().int().min(0).max(6).optional(),
    rateControl: z.enum(rateModes).optional(),
    quality: z.number().int().min(0).max(100).optional(),
    maxBitrate: z.number().int().min(0).max(1000000).optional(),
    keySeconds: z.number().min(0).max(600).optional(),
    speed: z.string().min(1).max(30).optional(),
    tune: z.string().min(1).max(30).optional(),
    profile: z.string().min(1).max(30).optional(),
    multipass: z.enum(passes).optional(),
    lookahead: z.number().int().min(0).max(60).optional(),
    aq: z.boolean().optional(),
    aqStrength: z.number().min(0.1).max(15).optional(),
    temporalAQ: z.boolean().optional(),
    bFrames: z.number().int().min(0).max(4).optional(),
  }).optional(),
  filter: z.enum(filters).optional(),
  retime: z.enum(retimes).optional(),
  outputFilter: z.enum(outputFilters).optional(),
  decoder: z.string().regex(/^(cpu|browser|hardware|GPU-[a-f0-9-]{36})$/i).optional(),
  audioMode: z.enum(audioModes).optional(),
  lanes: audioLanes.optional(),
  audioQuality: z.number().min(0).max(9).optional(),
  aacCoder: z.enum(["twoloop", "fast"]).optional(),
  opusMode: z.enum(["on", "off", "constrained"]).optional(),
  opusApplication: z.enum(["voip", "audio", "lowdelay"]).optional(),
  compression: z.number().int().min(0).max(12).optional(),
  embed: z.boolean().optional(),
  subtitleOffset: z.number().int().min(-3600000).max(3600000).optional(),
  textEncoding: z.enum(textEncodings).optional(),
  preset: z.enum(deliveryPresets).optional(),
  range: z.strictObject({ start: seconds, end: seconds }).refine((r) => r.end > r.start).optional(),
  fastStart: z.boolean().optional(),
  chapters: z.union([
    z.enum(["markers", "storyboard"]),
    z.array(z.strictObject({ time: seconds, title: z.string().trim().min(1).max(512) })).min(1).max(2000),
  ]).optional(),
  keyInterval: z.number().int().min(0).max(10000).optional(),
  normalize: z.number().min(-40).max(-5).optional(),
  solo: z.number().int().min(0).max(VOICE_LANE).optional(),
  name: fileName,
  folder: z.string().max(4096),
  language: z.union([videoLanguageSchema, z.literal(allDeliveryLanguages)]),
  individual: z.boolean(),
  covers: z.boolean().optional(),
  coverOptions: coverOptionsSchema.optional(),
  scenes: z
    .array(z.strictObject({ start: seconds, end: seconds }).refine((s) => s.end > s.start))
    .max(500),
  hidden: lanes,
  muted: audioLanes,
  captions: z.boolean(),
  overlays: z.boolean().optional(), // Older saved delivery presets.
  video: z.boolean(),
  container: z.enum(containers),
  codec: z.enum(videoCodecs),
  encoder: z.union([z.enum(backends), z.string().regex(hardwareId)]),
  bitrate: z.number().int().min(0).max(1000000),
  fps: z.number().min(1).max(120),
  scale: z.number().min(0.01).max(4),
  fixedShortEdge: z.number().int().min(2).max(8192).optional(),
  audio: z.boolean(),
  audioCodec: z.enum(audioCodecs),
  audioRate: z.number().int().min(32).max(320),
  sampleRate: z.union([z.literal(44100), z.literal(48000), z.literal(96000)]),
  channels: z.literal(outputChannels),
  burn: z.boolean(),
  sidecar: z.enum(subtitleFormats),
});

// Only a path returned by the local chooser can grant access outside the output root.
const folders = new Set<string>();
export function outputFolder(folder = "", remembered?: string) {
  if (!folder) return process.env.SCENOTION_OUTPUT_DIR || "output";
  if (remembered !== folder && !folders.has(folder)) throw new HttpError(400, "Choose the output folder again.");
  return folder;
}

const run = promisify(execFile);
let pickerOpen = false;
export function chosenFolder(folder: string) {
  if (!folders.has(folder)) throw new HttpError(403, "Choose a folder in Scenotion first.");
  return folder;
}

export function pickerStart(folder: unknown, fallback = outputFolder(), remembered?: string) {
  return path.resolve(
    typeof folder === "string" && folder && (folders.has(folder) || folder === remembered)
      ? folder
      : fallback,
  );
}

export async function chooseFolder(
  input: Record<string, unknown>,
  signal: AbortSignal,
  media?: "video" | "audio",
  initial = pickerStart(input.folder),
) {
  if (pickerOpen) throw new HttpError(409, "The folder picker is already open.");
  pickerOpen = true;
  const windows = process.platform === "win32";
  let helperDirectory: string | undefined;
  try {
    const uiLocale = input.uiLocale === "en-US" ? "en-US" : "zh-CN";
    const title = media ? (uiLocale === "zh-CN" ? "选择素材" : "Choose media")
      : (uiLocale === "zh-CN" ? "选择文件夹" : "Choose folder");
    let command: string;
    let args: string[];
    if (windows) {
      helperDirectory = await mkdtemp(path.join(tmpdir(), "scenotion-picker-"));
      command = path.join(helperDirectory, "ScenotionFolderPicker.exe");
      await run("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-Command",
        "$ErrorActionPreference = 'Stop'; Add-Type -Path $env:SCENOTION_PICKER_SOURCE " +
          "-OutputAssembly $env:SCENOTION_PICKER_EXE -OutputType ConsoleApplication",
      ], {
        env: {
          ...process.env,
          SCENOTION_PICKER_SOURCE: fileURLToPath(new URL("../scripts/choose-folder.cs", import.meta.url)),
          SCENOTION_PICKER_EXE: command,
        },
        signal,
        timeout: 15000,
        windowsHide: true,
      });
      args = [];
    } else if (process.platform === "darwin") {
      command = "osascript";
      const start = (await stat(initial).catch(() => null))?.isDirectory()
        ? " default location (POSIX file (item 2 of argv))"
        : "";
      args = ["-e", "on run argv", "-e",
        `return POSIX path of (choose ${media ? "file" : "folder"} with prompt (item 1 of argv)${start})`, "-e", "end run", title, initial];
    } else {
      command = "zenity";
      args = ["--file-selection", ...(media ? [] : ["--directory"]), "--title", title, "--filename", initial + path.sep];
    }
    const { stdout } = await run(command, args, {
      env: { ...process.env, SCENOTION_PICKER_MEDIA: media || "", SCENOTION_PICKER_TITLE: title, SCENOTION_PICKER_START: initial },
      signal,
      timeout: 120000,
      windowsHide: true,
    });
    const folder = windows ? stdout : stdout.replace(/\r?\n$/, "");
    if (!folder || !path.isAbsolute(folder)) return "";
    if (media) return (await stat(folder)).isFile() ? folder : "";
    if (!(await stat(folder)).isDirectory()) return "";
    folders.add(folder);
    return folder;
  } catch (error) {
    if (signal.aborted) return "";
    if (!windows && (error as { code?: number }).code === 1) return "";
    throw new HttpError(500, "Cannot open the system folder picker.");
  } finally {
    try {
      if (helperDirectory) await rm(helperDirectory, { recursive: true, force: true });
    } finally {
      pickerOpen = false;
    }
  }
}

// Capture the queued revision once. Later timeline edits must not change completed cards.
export function deliveryMedia(state: Studio, o: Delivery) {
  const settings = state.script.settings;
  const resolution = o.video && settings ? deliveryResolution(settings, o.scale).label : undefined;
  const languages = o.language === allDeliveryLanguages ? videoLanguages(settings) : [o.language];
  const captions = o.captions && (o.sidecar !== "off" || (o.video && (o.burn || (o.embed && subtitleCodec[o.container]))));
  const offset = (o.subtitleOffset ?? 0) / 1000;
  let audio = false, subtitles = false;
  for (const lang of languages) {
    const source = state.tracks[lang];
    if (!source) continue;
    const track = deliveryTrack(source, o, cutFor(state.script, lang).originals);
    const lanes = audioOutputs(o).mix ? undefined : selectedLanes(o, track.audioCount, track.narration);
    const audible = (c: { muted?: boolean; lane?: number }) => !c.muted && (!lanes || lanes.includes(c.lane ?? 0));
    for (const part of renderParts(track, o)) {
      const { start, end = Infinity, item } = part;
      if (captions && !subtitles) subtitles = track.cues.some(c =>
        Math.min(c.end, end - offset) - Math.max(c.start, start - offset) >= 0.001);
      if (o.audio && !audio) {
        audio = o.individual
          ? !!item && clipAudio(track, item, state.videos.find(a => a.file === item.clip.source), { start, end }).some(audible)
          : track.clips.some(c => c.take && audible(c) && c.start < end && c.end > start) ||
            track.originals.some(c => audible(c) && c.start < end && c.start + clipDuration(c) > start);
      }
      if ((!captions || subtitles) && (!o.audio || audio)) break;
    }
    if ((!captions || subtitles) && (!o.audio || audio)) break;
  }
  return { resolution, audio, subtitles };
}

export function validateDelivery(input: unknown, state: Studio, remembered?: string): Delivery {
  const parsed = deliverySchema.safeParse(input);
  if (!parsed.success)
    throw new HttpError(400, "Invalid export setting: " + parsed.error.issues[0].path.join("."));
  const o = parsed.data;
  outputFolder(o.folder, remembered);
  const languages = videoLanguages(state.script.settings);
  if (o.language === "all" && !languages.includes("all")) o.language = allDeliveryLanguages;
  if (o.language !== allDeliveryLanguages && !languages.includes(o.language))
    throw new HttpError(400, "Video language unavailable");
  const targets = o.language === allDeliveryLanguages ? languages : [o.language];
  if (o.chapters) {
    if (!o.video || o.individual || !chapterContainer(o.container))
      throw new HttpError(400, "Chapters require a single MP4, MOV or MKV timeline.");
    if (o.chapters === "storyboard" && state.plugins && !state.plugins.enabled.includes(ids.storyboard))
      throw new HttpError(409, "Enable " + ids.storyboard);
    const starts = chapterStarts(state.script, o.chapters);
    if (!starts.length || (o.range && starts[0].time >= o.range.end))
      throw new HttpError(400, "No named chapter starts before the end of this range.");
  }
  const coverEnabled = !state.plugins || state.plugins.enabled.includes(ids.cover);
  if (o.covers && !coverEnabled) throw new HttpError(409, "Enable " + ids.cover);
  let covers = false;
  if (coverEnabled && (o.covers ?? o.video)) for (const tag of targets) {
    const output = coverOutput(state.script, tag, o.coverOptions);
    if (!output) continue;
    if (output.outputs.some(layout => !fitsCover(coverPixels(layout, output.resolution))))
      throw new HttpError(400, "Cover resolution exceeds the maximum pixel dimensions for " + tag);
    covers = true;
  }
  if (!o.video && !o.audio && !covers && (o.sidecar === "off" || !o.captions))
    throw new HttpError(400, "Select at least one output.");
  const size = state.script.settings ?? { width: 1920, height: 1080 };
  if (o.video && Math.max(size.width, size.height) * o.scale > 8192)
    throw new HttpError(400, "Maximum output dimension is 8192.");
  if (
    o.video &&
    (!videoChoices[o.container].includes(o.codec) ||
      (o.audio && o.audioMode !== "files" && !audioChoices[o.container].includes(o.audioCodec)))
  )
    throw new HttpError(400, "Incompatible container and codec.");
  if (
    o.audio &&
    ((o.audioCodec === "opus" && o.sampleRate !== 48000) ||
      (o.audioCodec === "mp3" && o.sampleRate > 48000))
  )
    throw new HttpError(400, "Unsupported audio sample rate.");
  const error = o.video && tuningError(o);
  if (error) throw new HttpError(400, "Invalid encoder setting: " + error);
  if (o.embed && (!o.video || !subtitleCodec[o.container]))
    throw new HttpError(400, "Unsupported subtitle container.");
  if (o.sidecar === "vtt" && o.textEncoding === "utf16le")
    throw new HttpError(400, "WebVTT requires UTF-8.");
  if (o.audio && audioOutputs(o).tracks && (!o.video || !audioChoices[o.container].length))
    throw new HttpError(400, "Separate audio streams require a video container.");
  if (o.audio && o.audioQuality !== undefined &&
    (o.audioCodec === "aac" || o.audioCodec === "aac_adts" ? o.audioQuality < 0.1 || o.audioQuality > 5 :
      o.audioCodec !== "mp3" || !Number.isInteger(o.audioQuality)))
    throw new HttpError(400, "Invalid audio quality.");
  return o;
}
