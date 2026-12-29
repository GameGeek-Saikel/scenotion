import { expect, it } from "vitest";
import { deliverySchema } from "../server/delivery";
import { ivfPacket, muxArguments } from "../server/webCodecsMux";
import { PixelUnpacker } from "../server/pixelDelta";
import { PixelPacker } from "../src/narration/pixelDelta";
import type { Delivery, Encoding, FrameRequest } from "../src/narration/delivery";
import { gpuYuvSize } from "../server/renderFrames";
import type { ProjectSettings } from "../src/narration/projectSettings";
import { fastExportPlan } from "../src/narration/fastExport";

const share: Delivery = {
  name: "share", exportMode: "simple", preset: "share", language: "zh-CN", folder: "",
  video: true, container: "mp4", codec: "h264", encoder: "cpu", bitrate: 8000,
  fps: 29.97, scale: 1, audio: true, audioCodec: "aac", audioRate: 192, channels: 2,
  sampleRate: 48000, burn: true, captions: true, sidecar: "off", hidden: [], muted: [],
  individual: false, scenes: [],
};
const settings: ProjectSettings = {
  width: 3840, height: 2160, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
  retime: "sample", background: "#000", guides: false, grid: false, quality: 1, sampleRate: 48000, channels: 2,
};

it("preconverts only matching software AV1 frames without replacing a separate resize or GPU layers", () => {
  const managedOutput = { space: "srgb", range: "sdr" } as const;
  const rgb48 = { width: 3840, height: 2160 };
  const request: FrameRequest = { start: 0, rgb48, srgbComposition: true, managedOutput, gpuDelta: true };
  const options: Encoding = { ...share, exportMode: "advanced", codec: "av1", encoder: "svt",
    managedOutput, retime: "flow", filter: "bilinear", tuning: { bitDepth: 8 } };
  expect(gpuYuvSize(request, options, false)).toEqual(rgb48);
  expect(gpuYuvSize(request, { ...options, retime: "sample" }, false)).toBeUndefined();
  expect(gpuYuvSize(request, { ...options, retime: "sample" }, true)).toEqual(rgb48);
  for (const patch of [
    { encoder: "cpu" }, { codec: "hevc" }, { tuning: { bitDepth: 10 } }, { tuning: { profile: "main10" } },
    { tuning: { rateControl: "lossless" } }, { managedOutput: { space: "srgb", range: "pq" } },
    { managedOutput: { space: "rec709", range: "sdr" } }, { scale: 0.5, outputFilter: "lanczos" },
  ] as const) expect(gpuYuvSize(request, { ...options, ...patch }, true)).toBeUndefined();
  for (const patch of [
    { rgb48: { width: 1918, height: 1080 } }, { rgb48: { width: 1920, height: 1079 } },
    { srgbComposition: false }, { gpuDelta: false }, { managedOutput: undefined },
  ]) expect(gpuYuvSize({ ...request, ...patch }, options, true)).toBeUndefined();
});

it("rebuilds RGB48 deltas across word boundaries and sends a full frame after a seek", () => {
  const width = 66, height = 63;
  const input = new Uint8Array(width * height * 6);
  const packer = new PixelPacker();
  const unpacker = new PixelUnpacker({ width, height }, 6);
  for (const frame of [0, 1, 2, 119, 120]) {
    input.set([255, 0, frame, 254, 128, 255], frame * 6);
    input[input.length - 1] = frame;
    const packet = packer.encode(input.slice().buffer, frame);
    expect(packet.length === input.length).toBe(frame === 0 || frame === 119);
    expect(unpacker.decode(Buffer.from(packet), frame).equals(input)).toBe(true);
  }
});

it("persists user choices and leaves older requests on the native export path", () => {
  expect(deliverySchema.parse({ ...share, manualEncoder: true })).toMatchObject({ exportMode: "simple", manualEncoder: true });
  expect(deliverySchema.safeParse({ ...share, exportMode: "unknown" }).success).toBe(false);
  expect(fastExportPlan({ ...share, exportMode: undefined }, settings, true)).toBeUndefined();
});

it("converts kbps, scaled dimensions and fractional frame rates into a browser plan", () => {
  expect(fastExportPlan({ ...share, scale: .5 }, settings, true)).toEqual({
    codec: "h264", width: 1920, height: 1080, bitrate: 8_000_000, keyInterval: 60,
  });
  for (const codec of ["av1", "hevc"] as const) {
    const plan = fastExportPlan({ ...share, codec, bitrate: 0, keyInterval: 15 }, settings, true);
    expect(plan).toMatchObject({ codec, width: 3840, height: 2160, keyInterval: 15 });
    expect(plan!.bitrate).toBeGreaterThan(0);
  }
  expect(fastExportPlan({ ...share, container: "mkv", codec: "av1" }, settings, true)?.codec).toBe("av1");
});

it("honors native encoder, color, GPU and format constraints independently of preset names", () => {
  for (const patch of [
    { manualEncoder: true }, { exportMode: "advanced" }, { video: false },
    { codec: "av1", encoder: "svt" }, { encoder: "nvenc" }, { encoder: "qsv:1" },
    { codec: "prores", container: "mov" }, { codec: "vp9", container: "webm" },
    { codec: "hevc", tuning: { profile: "main10" } }, { tuning: { multipass: "twopass" } },
    { tuning: { rateControl: "crf" } }, { outputFilter: "lanczos" },
    { managedOutput: { space: "rec2020", range: "pq" } },
  ] satisfies Partial<Delivery>[]) {
    expect(fastExportPlan({ ...share, ...patch }, settings, true)).toBeUndefined();
  }
  expect(fastExportPlan(share, settings, false)).toBeUndefined();
  for (const gpus of [[], ["nvenc:0"]])
    expect(fastExportPlan(share, { ...settings, codecs: { gpus } }, true)).toBeUndefined();
  expect(fastExportPlan(share, { ...settings, outputSpace: "display-p3" }, true)).toBeUndefined();
  expect(fastExportPlan(share, { ...settings, width: 1919 }, true)).toBeUndefined();
});

it("remuxes ordered video samples without encoding again and frames AV1 temporal units", () => {
  for (const codec of ["h264", "hevc", "av1"] as const) {
    const args = muxArguments(codec, 29.97);
    expect(args[args.indexOf("-c:v") + 1]).toBe("copy");
    expect(args[args.indexOf("-f") + 1]).toBe(codec === "av1" ? "ivf" : codec);
    expect(args[args.indexOf("-bsf:v") + 1]).toContain("29.97");
  }
  const plan = fastExportPlan({ ...share, codec: "av1" }, settings, true)!;
  const data = Buffer.from([0x12, 0]);
  const first = ivfPacket(data, 0, plan, 29.97);
  expect(first.toString("ascii", 0, 4)).toBe("DKIF");
  expect(first.toString("ascii", 8, 12)).toBe("AV01");
  expect(first.readUInt16LE(12)).toBe(3840);
  expect(first.readUInt16LE(14)).toBe(2160);
  expect(first.readUInt32LE(16) / first.readUInt32LE(20)).toBe(29.97);
  expect(first.readUInt32LE(32)).toBe(data.length);
  expect(first.subarray(44)).toEqual(data);
  const next = ivfPacket(data, 1, plan, 29.97);
  expect(next.readBigUInt64LE(4)).toBe(1n);
  expect(next.subarray(12)).toEqual(data);
});
