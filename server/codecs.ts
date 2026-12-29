import { execFile } from "node:child_process";
import { cpus, totalmem } from "node:os";
import { promisify } from "node:util";
import {
  videoFormats,
  type CodecSettings,
  type HardwareInfo,
  type VideoDevice,
  type VideoFormat,
} from "../src/narration/codecs.ts";
import {
  adapters,
  compiledEncoders,
  deviceArgs,
  probeExportDevices,
  type Adapter,
} from "./exportDevices.ts";
import { isSoftware, projectGpus } from "../src/narration/encoding.ts";
import { checkNvencDriver, encoderBinary, ffmpeg, ffprobe, videoInputs } from "./media.ts";
import { probeVulkanProres } from "./vulkanProres.ts";

const run = promisify(execFile);
export class CodecError extends Error {}

// The NVENC compatibility executable can have different decoders from the main build.
const dav1d = new Map<string, Promise<boolean>>();
function hasDav1d(binary: string) {
  let available = dav1d.get(binary);
  if (!available) {
    available = run(binary, ["-hide_banner", "-decoders"], { windowsHide: true, timeout: 10000 })
      .then(({ stdout }) => /^\s*V\S*\s+libdav1d\s/m.test(stdout), () => false);
    dav1d.set(binary, available);
  }
  return available;
}

function decoderArgs(id: string, codec: string, ordinal: number, probing = false) {
  if (id === "cpu") return ["-hwaccel", "none"];
  if (id.startsWith("GPU-") || id.startsWith("nvenc:"))
    return [
      "-c:v",
      codec + "_cuvid",
      "-gpu",
      id.startsWith("GPU-") ? String(ordinal) : id.split(":")[1],
    ];
  const index = id.split(":")[1];
  const win = process.platform === "win32";
  return [
    "-hwaccel",
    win ? "d3d11va" : "vaapi",
    "-hwaccel_device",
    win ? index : "/dev/dri/renderD" + index,
    ...(probing ? ["-hwaccel_output_format", win ? "d3d11" : "vaapi"] : []),
  ];
}
function encoderArgs(codec: VideoFormat, ordinal: number, intermediate = false, bitrate = 0) {
  const rate = ["-b:v", bitrate + "k"];
  if (ordinal >= 0)
    return [
      "-c:v",
      codec + "_nvenc",
      "-gpu",
      String(ordinal),
      "-preset",
      "p4",
      ...(bitrate ? rate : ["-rc", "vbr", "-cq", "20", "-b:v", "0"]),
    ];
  if (codec === "av1")
    return [
      "-c:v",
      "libaom-av1",
      "-strict",
      "experimental",
      "-cpu-used",
      "8",
      "-threads",
      "4",
      ...(bitrate ? rate : ["-crf", "32", "-b:v", "0"]),
    ];
  return [
    "-c:v",
    codec === "hevc" ? "libx265" : "libx264",
    "-preset",
    intermediate ? "veryfast" : "medium",
    ...(bitrate ? rate : ["-crf", codec === "hevc" ? "24" : "23"]),
  ];
}

// Exercise the codecs with actual frames. Compiled-in support alone says nothing about the driver.
async function probe(cards: Adapter[], compiled: Set<string>) {
  const devices: VideoDevice[] = [{ id: "cpu", name: "CPU", decode: [], encode: [] }];
  for (const { formats, ...d } of cards)
    if (!d.id.startsWith("videotoolbox:")) devices.push({ ...d, encode: [], decode: [] });
  for (const format of videoFormats) {
    const mux = format === "av1" ? "ivf" : format;
    let sample: Buffer | undefined;
    for (const device of devices) {
      const cpu = device.id === "cpu";
      const adapter = deviceArgs(device.id, format);
      const options = {
        windowsHide: true,
        timeout: 10000,
        encoding: "buffer" as const,
        env: adapter.env,
      };
      if (compiled.has(adapter.name)) {
        const data = await run(
          encoderBinary(adapter.encode),
          [
            "-v",
            "error",
            ...adapter.init,
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=640x360:rate=24",
            "-frames:v",
            "4",
            ...(adapter.upload
              ? ["-vf", adapter.upload.slice(1), ...adapter.encode]
              : encoderArgs(
                  format,
                  cpu ? -1 : device.id.startsWith("nvenc:") ? Number(device.id.split(":")[1]) : 0,
                )),
            ...(cpu && format === "hevc"
              ? ["-x265-params", "pools=1:frame-threads=1:log-level=error"]
              : []),
            "-f",
            mux,
            "pipe:1",
          ],
          options,
        ).then(
          (r) => r.stdout,
          () => undefined,
        );
        if (data?.length) {
          device.encode.push(format);
          sample ??= data;
        }
      }
      if (!sample) continue;
      const decoded = run(
        ffmpeg,
        [
          "-v",
          "error",
          "-xerror",
          "-f",
          mux,
          ...decoderArgs(device.id, format, 0, true),
          "-i",
          "pipe:0",
          ...(adapter.upload ? ["-vf", "hwdownload,format=nv12"] : []),
          "-frames:v",
          "1",
          "-pix_fmt",
          "yuv420p",
          "-f",
          "rawvideo",
          "pipe:1",
        ],
        options,
      );
      decoded.child.stdin?.on("error", () => {}).end(sample);
      if (
        await decoded.then(
          (r) => r.stdout.length === (640 * 360 * 3) / 2,
          () => false,
        )
      )
        device.decode.push(format);
    }
  }
  return devices;
}

let latestSoftware: HardwareInfo | undefined;
async function scanHardware(gpu = true): Promise<HardwareInfo> {
  const compiled = await compiledEncoders();
  const cards = gpu ? await adapters() : [];
  if (cards.some(d => /^(GPU-|nvenc:)/.test(d.id)) && compiled.has("h264_nvenc"))
    await checkNvencDriver();
  const [devices, outputs] = await Promise.all([
    gpu ? probe(cards, compiled) : [],
    probeExportDevices(cards, compiled),
  ]);
  if (gpu && compiled.has("prores_ks_vulkan")) await probeVulkanProres(devices);
  const system = {
    memoryMB: Math.floor(totalmem() / 1024 ** 2),
    processor: cpus()[0]?.model.trim() ?? "CPU",
  };
  latestSoftware = { system, devices: [], outputs: outputs.filter(device => isSoftware(device.id)) };
  return { system, devices, outputs };
}

// Keep the last successful scan available to renders during a manual rescan.
export function createHardwareCache(scan: () => Promise<HardwareInfo>) {
  let snapshot: HardwareInfo | undefined;
  let scanning: Promise<HardwareInfo> | undefined;
  return (refresh = false) => {
    if (snapshot && !refresh) return Promise.resolve(snapshot);
    scanning ??= scan()
      .then((result) => {
        snapshot = result;
        return result;
      })
      .finally(() => {
        scanning = undefined;
      });
    return scanning;
  };
}

export const hardwareInfo = createHardwareCache(scanHardware);
const scanSoftware = createHardwareCache(() => scanHardware(false));
export const softwareInfo = (refresh = false) =>
  !refresh && latestSoftware ? Promise.resolve(latestSoftware) : scanSoftware(refresh);

export async function videoPlan({
  resources,
  decoder = "cpu",
  encoder = "cpu",
  input,
  inputCodec,
  format = "h264",
  intermediate = false,
  bitrate = 0,
}: {
  resources?: CodecSettings;
  decoder?: string;
  encoder?: string;
  input?: string;
  inputCodec?: string;
  format?: VideoFormat;
  intermediate?: boolean;
  bitrate?: number;
}) {
  let source = inputCodec ?? "h264";
  if (decoder !== "cpu" || encoder !== "cpu") {
    const allowed = projectGpus(resources);
    const devices = (await hardwareInfo()).devices.filter(
      (d) => d.id !== "cpu" && (!allowed || allowed.includes(d.id)),
    );
    if (input && decoder !== "cpu") {
      const type = inputCodec ?? await run(
        ffprobe,
        [
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          "-format_whitelist",
          videoInputs,
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=codec_name",
          "-of",
          "csv=p=0",
          input,
        ],
        { windowsHide: true, timeout: 30000 },
      ).then(
        (r) => r.stdout.trim().split(/[,\r\n]/)[0],
        () => "",
      );
      if (
        ![
          "h264",
          "hevc",
          "av1",
          "vp8",
          "vp9",
          "mpeg1video",
          "mpeg2video",
          "mpeg4",
          "mjpeg",
          "vc1",
        ].includes(type)
      )
        throw new CodecError("Unsupported GPU input: " + type);
      source = type;
    }
    const tested = videoFormats.find((f) => f === source);
    if (decoder === "hardware")
      decoder =
        devices.find((d) => (tested ? d.decode.includes(tested) : d.decode.length))?.id ?? decoder;
    if (encoder === "hardware")
      encoder = devices.find((d) => d.encode.includes(format))?.id ?? encoder;
    const device = devices.find((d) => d.id === decoder);
    if (decoder !== "cpu" && (!device || (tested && !device.decode.includes(tested))))
      throw new CodecError("Decoder unavailable");
    if (encoder !== "cpu" && !devices.find((d) => d.id === encoder)?.encode.includes(format))
      throw new CodecError("Encoder unavailable");
  }
  const ids = [...new Set([decoder, encoder].filter((id) => id.startsWith("GPU-")))];
  const adapter = deviceArgs(encoder, format);
  const decode = decoderArgs(decoder, source, ids.indexOf(decoder));
  const ordinal = encoder.startsWith("nvenc:")
    ? Number(encoder.split(":")[1])
    : ids.indexOf(encoder);
  const encode = adapter.upload
    ? adapter.encode
    : [...encoderArgs(format, ordinal, intermediate, bitrate), "-pix_fmt", "yuv420p"];
  if (decoder === "cpu" && source === "av1" && await hasDav1d(encoderBinary(encode)))
    decode.push("-c:v", "libdav1d");
  // CUDA ordinals are local to this child, even if the system changes its GPU order.
  return {
    env: ids.length ? { ...process.env, CUDA_VISIBLE_DEVICES: ids.join(",") } : undefined,
    decode: [...adapter.init, ...decode],
    upload: adapter.upload,
    encode,
  };
}
