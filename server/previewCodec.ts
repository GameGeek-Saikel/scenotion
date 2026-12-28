import type { ProxyFormat } from "../src/narration/projectSettings";
import { availableParallelism } from "node:os";

// FFmpeg uses 0 for automatic threading. Share the idle budget across concurrent segments and outputs.
export function previewThreads(
  manual: boolean,
  workers: number,
  softwareOutputs: number,
  cores = availableParallelism(),
) {
  if (manual) return 0;
  const budget = Math.max(1, cores - Math.ceil(cores / 4));
  return Math.max(1, Math.floor(budget / (workers * Math.max(1, softwareOutputs))));
}

/** FFmpeg writes a browser copy next to the edit codec. Both outputs are silent. */
export function intermediateArgs(
  format: ProxyFormat,
  path: string,
  size: { width: number; height: number },
  vulkan?: number,
  threads = 0,
) {
  if (format === "h264") return [];
  const prores = format.startsWith("prores");
  // DNxHR requires at least 256 × 120. Keep the browser copy at the requested size.
  const scale = prores ? 1 : Math.max(1, 256 / size.width, 120 / size.height);
  const even = (n: number) => Math.round((n * scale) / 2) * 2;
  const gpu = prores && vulkan !== undefined;
  return [
    "-map",
    "0:v:0",
    "-an",
    "-vf",
    "scale=" + even(size.width) + ":" + even(size.height) + (gpu ? ",format=yuv422p10le,hwupload" : ""),
    "-c:v",
    ...(gpu ? ["prores_ks_vulkan"] : [prores ? "prores_ks" : "dnxhd", "-threads", String(threads)]),
    "-profile:v",
    prores ? (format === "prores-proxy" ? "0" : "1") : format === "dnxhr-lb" ? "dnxhr_lb" : "dnxhr_sq",
    "-pix_fmt",
    gpu ? "vulkan" : prores ? "yuv422p10le" : "yuv422p",
    path,
  ];
}

export function vulkanArgs(index?: number) {
  return index === undefined ? [] : ["-init_hw_device", "vulkan=proxy:" + index, "-filter_hw_device", "proxy"];
}

export function previewSize(width: number, height: number, limit: number) {
  const scale = Math.min(1, limit / Math.min(width, height), 3840 / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}
