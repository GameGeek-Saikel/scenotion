import { availableParallelism, freemem, totalmem } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ffprobe } from "./media.ts";
import { managedTags } from "./encoderArgs.ts";
import type { Encoding } from "../src/narration/delivery";
import { isSoftware, type ExportDevice, type Capabilities } from "../src/narration/encoding.ts";

export type CpuCapacity = { threads: number; memoryMB: number };

// Some builds log a rejected SVT parameter but still encode with the default.
export function svtOptionError(log: string) {
  return /(?:error parsing (?:option|parameter)|invalid parameter|unknown option|Svt\[error\])[^\r\n]*/i
    .exec(log)?.[0].trim() ?? "";
}

export function av1StreamMatches(stream: Record<string, string> | undefined, o: Encoding) {
  const ten = o.tuning?.bitDepth === 10;
  if (stream?.codec_name !== "av1" || stream.pix_fmt !== (ten ? "yuv420p10le" : "yuv420p")) return false;
  if (!o.managedOutput || o.managedOutput.range === "sdr") return true;
  const tags = managedTags(o.managedOutput);
  return ten && stream.color_range === tags.range && stream.color_primaries === tags.primaries &&
    stream.color_space === tags.matrix && stream.color_transfer === tags.transfer;
}

export async function verifyAv1Stream(file: string, o: Encoding, frames: number, gpuYuv = false) {
  const indexed = o.container === "mp4" || o.container === "mov";
  const { stdout } = await promisify(execFile)(ffprobe, [
    "-v", "error", "-select_streams", "v:0", ...(indexed ? [] : ["-count_packets"]), "-show_entries",
    "stream=codec_name,pix_fmt,color_transfer,color_primaries,color_space,color_range,nb_frames,nb_read_packets",
    "-of", "json", file,
  ], { windowsHide: true, timeout: 120000 });
  const stream = JSON.parse(stdout).streams?.[0];
  if (gpuYuv && o.managedOutput) {
    const tags = managedTags(o.managedOutput);
    if (stream?.color_primaries !== tags.primaries || stream.color_transfer !== tags.transfer ||
        stream.color_space !== tags.matrix || stream.color_range !== tags.range)
      throw Error("WebGPU YUV420: output color tags did not match the requested profile");
  }
  if (!av1StreamMatches(stream, o) || Number(indexed ? stream.nb_frames : stream.nb_read_packets) !== frames)
    throw Error("AV1 output failed frame count, bit depth or HDR verification");
}

export function cpuCapacity(): CpuCapacity {
  const constrained = process.constrainedMemory?.() || Infinity;
  return {
    threads: availableParallelism(),
    memoryMB: Math.floor(Math.min(totalmem() / 2, freemem(), constrained / 2) / 2 ** 20),
  };
}

// Leave room for the decoder and working surfaces. The memory allowance is
// conservative for concurrent references, especially with 10-bit 4K/8K input.
export function av1Threads(pixels: number, ten: boolean, cpu = cpuCapacity()) {
  const frameMB = pixels * (ten ? 3 : 1.5) / 2 ** 20;
  const byMemory = Math.floor(cpu.memoryMB / Math.max(64, frameMB * 10));
  const bySize = pixels > 4096 * 2160 ? 8 : pixels > 1920 * 1080 ? 24 : 32;
  return Math.max(1, Math.min(cpu.threads, byMemory, bySize));
}

function preset(caps: Capabilities, pixels: number, fps: number, threads: number) {
  // The scan measures a short 360p encode at preset 8. Only spend a substantial
  // throughput surplus on preset 6. Fast automation presets may disable screen tools.
  const sample = caps.svtSample;
  const vector = /avx2|avx512|neon|sve/i.test(sample?.simd ?? "");
  if (vector && threads >= 8 && sample && sample.fps * 640 * 360 >= pixels * fps * 4) return "6";
  return "8";
}

/** Called only for automatic AV1 presets after the WebCodecs opportunity. */
export function av1Candidates(
  options: Encoding, devices: ExportDevice[], pixels: number, allowed?: string[], cpu = cpuCapacity(),
) {
  const ten = options.tuning?.bitDepth === 10;
  const threads = av1Threads(pixels, ten, cpu);
  const plans: Encoding[] = [];
  const add = (device: ExportDevice) => {
    const caps = device.codecs.av1;
    if (!caps || (ten && !caps.main10)) return;
    const tuning = device.id === "svt"
      ? { ...options.tuning, speed: preset(caps, pixels, options.fps, threads) }
      : options.tuning;
    plans.push({ ...options, encoder: device.id, tuning });
  };
  for (const device of devices)
    if (!isSoftware(device.id) && (!allowed || allowed.includes(device.id))) add(device);
  for (const id of ["svt", "cpu"]) {
    const device = devices.find(d => d.id === id);
    if (device) add(device);
  }
  return plans;
}
