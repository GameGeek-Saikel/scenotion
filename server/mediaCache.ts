import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { cpuCodecs } from "../src/plugins/media.ts";
import { ids } from "../src/plugins/catalog.ts";
import { playbackFormat, type ProxyFormat } from "../src/narration/projectSettings.ts";
import type { Studio } from "../src/narration/timeline";
import { hardwareInfo, videoPlan } from "./codecs.ts";
import { intermediateArgs, previewSize, vulkanArgs } from "./previewCodec.ts";
import { selectVulkan } from "./vulkanProres.ts";
import type { CodecSettings } from "../src/narration/codecs";
import { encode, encoderBinary, ffmpeg, videoInfo } from "./media.ts";

export const cacheKey = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const jobs = new Map<string, Promise<string>>();

export function pendingMedia(directory: string) {
  return [...jobs].filter(([file]) => file.startsWith(directory + path.sep)).map(([, job]) => job);
}

export async function cached(file: string, build: (temp: string) => Promise<void>, valid?: (mtime: number) => Promise<boolean>) {
  const pending = jobs.get(file);
  if (pending) return pending;
  const job = (async () => {
    const stat = await fs.stat(file).catch(() => null);
    if (stat && (!valid || await valid(stat.mtimeMs))) return file;
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = file + "." + randomUUID() + ".tmp" + path.extname(file);
    try {
      await build(temp);
      await fs.rename(temp, file);
      return file;
    } finally {
      await fs.rm(temp, { force: true });
    }
  })().finally(() => jobs.delete(file));
  jobs.set(file, job);
  return job;
}

export function streamName(source: string, stream: number, stat: { size: number; mtimeMs: number; ctimeMs: number }) {
  return "stream-" + cacheKey([source, stream, stat.size, stat.mtimeMs, stat.ctimeMs]) + ".m4a";
}

/** Cache a seekable preview of one input stream without touching the source. */
export async function sourceAudioFile(source: string, stream: number, directory: string) {
  const file = path.join(directory, streamName(source, stream, await fs.stat(source)));
  return cached(file, temp => encode([
    "-i", source, "-map", "0:a:" + stream, "-vn", "-ac", "2", "-c:a", "aac",
    "-b:a", "192k", "-movflags", "+faststart", temp,
  ]));
}

export function proxySettings(state: Studio) {
  const enabled = state.plugins?.enabled;
  const settings = state.script.settings;
  return {
    height: settings?.proxy ?? 0,
    codecs: enabled?.includes(ids.hardware) ? settings?.codecs : cpuCodecs,
    format: playbackFormat(settings?.proxyFormat, !!enabled?.includes(ids.formats)),
  };
}

function proxyOptions(codecs: CodecSettings | undefined, format: ProxyFormat) {
  const decoder = codecs?.proxyDecoder ?? "cpu";
  const encoder = codecs?.proxyEncoder ?? (format.startsWith("prores") ? "hardware" : "cpu");
  return { decoder, encoder };
}

export function proxyName(base: string, height: number, codecs: CodecSettings | undefined, format: ProxyFormat) {
  const { decoder, encoder } = proxyOptions(codecs, format);
  const suffix = decoder === "cpu" && encoder === "cpu" ? "" : "-" + cacheKey([decoder, encoder, codecs?.gpus]).slice(0, 16);
  return base + "-proxy-" + height + suffix + (format === "h264" ? "" : "-" + format);
}

export async function proxyFile(source: string, height: number, codecs: CodecSettings | undefined, base: string,
                          format: ProxyFormat) {
  const { decoder, encoder } = proxyOptions(codecs, format);
  const file = proxyName(base, height, codecs, format) + ".mp4";
  // A concurrent playback request may be waiting on an in-browser upload.
  // If it fails, let all waiting readers share one native retry.
  const pending = jobs.get(file);
  if (pending && encoder === "hardware" && format === "h264") {
    const result = await pending.catch(() => undefined);
    if (result) return result;
  }
  return cached(file, async (temp) => {
    const { metadata: original, codec } = await videoInfo(source);
    if (!original.width || !original.height) throw Error("Missing proxy source dimensions");
    const size = previewSize(original.width, original.height, height);
    const scale = "scale=" + size.width + ":" + size.height;
    const vulkan = format.startsWith("prores") && encoder !== "cpu"
      ? selectVulkan(await hardwareInfo().then(info => info.devices, () => []), codecs, format) : undefined;
    const build = async (decode: string, encodeWith: string, index?: number) => {
      const planFor = (decoder: string, encoder: string) =>
        videoPlan({ resources: codecs, decoder, encoder, input: source, inputCodec: codec, intermediate: true });
      let plan = await planFor(decode, encodeWith).catch(error => {
        if (index === undefined) throw error;
        return planFor("cpu", "cpu");
      });
      if (index !== undefined && (plan.upload || encoderBinary(plan.encode) !== ffmpeg))
        plan = await planFor(decode, "cpu");
      await encode([
        "-y", ...vulkanArgs(index), ...plan.decode, "-i", source,
        ...intermediateArgs(format, temp + ".mov", size, index),
        "-map", "0:v:0", "-an", "-vf", scale + plan.upload,
        ...plan.encode, "-g", "12", "-movflags", "+faststart", temp,
      ], plan.env);
    };
    try {
      try {
        if (vulkan !== undefined) await build(decoder, encoder, vulkan).catch(() => build(decoder, encoder));
        else await build(decoder, encoder);
      } catch (error) {
        if (decoder === "cpu" && encoder === "cpu") throw error;
        await build("cpu", "cpu");
      }
      if (format !== "h264") await fs.rename(temp + ".mov", file.slice(0, -4) + ".mov");
    } finally {
      if (format !== "h264") await fs.rm(temp + ".mov", { force: true });
    }
  }, async mtime => {
    if (mtime < (await fs.stat(source)).mtimeMs) return false;
    return format === "h264" || !!await fs.stat(file.slice(0,-4) + ".mov").catch(() => null);
  });
}
