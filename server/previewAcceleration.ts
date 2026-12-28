import { availableParallelism, freemem } from "node:os";
import type { CodecSettings, VideoDevice } from "../src/narration/codecs";
import { projectGpus } from "../src/narration/encoding.ts";
import type { ProxyFormat } from "../src/narration/projectSettings";
import { hardwareInfo, videoPlan } from "./codecs.ts";
import { encoderBinary, ffmpeg } from "./media.ts";
import { vulkanArgs } from "./previewCodec.ts";
import { selectVulkan } from "./vulkanProres.ts";

export type Transport = "avc" | "yuyv422" | "rgba";
export type PreviewBackend = {
  transport: Transport;
  decoder: string;
  encoder: string;
  vulkan?: number;
  split?: boolean;
  webGL?: boolean;
  intra?: "dnxhr-lb" | "prores-proxy";
  native?: Awaited<ReturnType<typeof videoPlan>>;
  workers: number;
};

export function renderWorkers(
  backend: PreviewBackend,
  count: number,
  pixels: number,
  manual: boolean,
  cores = availableParallelism(),
  free = freemem(),
) {
  if (count < 4 || pixels > 1920 * 1080 || cores < 8 || free < 4 * 1024 ** 3) return 1;
  if (backend.workers > 1 && (manual || cores >= 12)) return 2;
  return 1;
}

export function selectDevices(devices: VideoDevice[], settings?: CodecSettings) {
  const allowed = projectGpus(settings);
  const find = (name: string | undefined, kind: "encode" | "decode") =>
    devices.find(
      (d) =>
        d.id !== "cpu" &&
        (!allowed || allowed.includes(d.id)) &&
        d[kind].includes("h264") &&
        (!name || name === "hardware" || name === "browser" || name === d.id),
    );
  return {
    decode: find(settings?.previewDecoder, "decode"),
    encode: find(settings?.proxyEncoder, "encode"),
    automatic: !allowed && (!settings?.proxyEncoder || settings.proxyEncoder === "hardware"),
  };
}

export async function previewBackends(
  enabled: boolean,
  settings: CodecSettings | undefined,
  format: ProxyFormat,
  pixels: number,
  hd = false,
): Promise<PreviewBackend[]> {
  const result: PreviewBackend[] = [];
  if (enabled) {
    const info = await hardwareInfo().catch(() => undefined);
    const { decode, encode, automatic } = selectDevices(info?.devices ?? [], settings);
    const decoder = decode?.id ?? "cpu";
    // The browser chooses the adapter. Respect explicit CPU settings and GPU allowlists.
    if (
      hd &&
      process.env.SCENOTION_INTRA !== "0" &&
      automatic &&
      encode &&
      (format === "dnxhr-lb" || format === "prores-proxy") &&
      (!settings?.previewDecoder || ["hardware", "browser"].includes(settings.previewDecoder))
    )
      result.push({ transport: "avc", decoder: "browser", encoder: "WebCodecs AVC", workers: 1, intra: format });
    // Budget a second independent scene and its surfaces only on larger adapters.
    const workers = (encode?.memoryMB ?? 0) >= 6144 && pixels <= 1920 * 1080 ? 2 : 1;
    if (format === "h264" && encode && automatic)
      result.push({ transport: "avc", decoder, encoder: "WebCodecs AVC", workers: 1 });
    const native =
      encode &&
      (await videoPlan({ resources: settings, encoder: encode.id, intermediate: true }).catch(() => undefined));
    const vulkan = selectVulkan(info?.devices ?? [], settings, format);
    if (vulkan !== undefined) {
      // FFmpeg has one filter device per process. A legacy NVENC binary cannot run Vulkan either.
      const split = !!native && (!!native.upload || encoderBinary(native.encode) !== ffmpeg);
      result.push({
        transport: "yuyv422",
        decoder,
        native,
        workers,
        vulkan,
        split,
        encoder: native ? native.encode[native.encode.indexOf("-c:v") + 1] : "libx264",
      });
      if (split) result.push({ transport: "yuyv422", decoder, workers, vulkan, encoder: "libx264" });
    }
    if (encode || decode)
      result.push({
        transport: "yuyv422",
        decoder,
        native,
        workers,
        encoder: native ? native.encode[native.encode.indexOf("-c:v") + 1] : "libx264",
      });
    if (native) result.push({ transport: "rgba", decoder, encoder: "libx264", workers: 1 });
  }
  result.push({ transport: "rgba", decoder: "cpu", encoder: "libx264", workers: 1 });
  return result;
}

export function cacheArguments(backend: PreviewBackend, width: number, height: number, fps: number, threads = 0) {
  if (backend.transport === "avc")
    return {
      input: ["-f", "h264", "-r", String(fps), "-i", "pipe:0"],
      output: ["-c:v", "copy"],
    };
  const { native, transport } = backend;
  return {
    input: [
      ...vulkanArgs(backend.vulkan),
      "-f",
      "rawvideo",
      "-pix_fmt",
      transport,
      "-s",
      width + "x" + height,
      "-r",
      String(fps),
      ...(native?.decode ?? []),
      "-i",
      "pipe:0",
    ],
    output: [
      ...(native?.upload ? ["-vf", native.upload.replace(/^,/, "")] : []),
      ...(native?.encode ?? [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-threads",
        String(threads),
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "17",
      ]),
      ...(backend.encoder === "h264_nvenc" ? ["-delay", "0"] : []),
      "-g",
      "12",
      "-bf",
      "0",
    ],
  };
}
