import { codecTables, dnxBytes, packet } from "../editor/narration/intra/packets";
import { intraMov, unpackIntra } from "../server/intraMov";
import { expect, it } from "vitest";
import type { VideoDevice } from "../src/narration/codecs";
import { selectVulkan, matchVulkan } from "../server/vulkanProres";
import { intermediateArgs, previewThreads, vulkanArgs } from "../server/previewCodec";
import { cacheArguments } from "../server/previewAcceleration";

const card: VideoDevice = {
  id: "nvenc:1",
  name: "GPU 1 · Example Device",
  decode: [],
  encode: [],
  vulkanProres: { index: 0, profiles: ["prores-proxy"] },
};

it("allows automatic threading on demand and shares spare cores among idle jobs", () => {
  expect(previewThreads(true, 1, 2, 12)).toBe(0);
  expect(previewThreads(false, 1, 1, 12)).toBe(9);
  expect(previewThreads(false, 1, 2, 12)).toBe(4);
  expect(previewThreads(false, 2, 2, 12)).toBe(2);
  expect(previewThreads(false, 2, 2, 1)).toBe(1);
  const args = intermediateArgs("prores-lt", "test.mov", { width: 1920, height: 1080 });
  expect(args[args.indexOf("-threads") + 1]).toBe("0");
});

it("matches the Vulkan device by name, not the CUDA ordinal, and rejects ambiguous and software adapters", () => {
  const row = "[Vulkan @ 0000]     0: Example Device (discrete) (0x1c02)";
  expect(matchVulkan([card], row).get(card)).toBe(0);
  expect(matchVulkan([card], row.replace("discrete", "integrated")).get(card)).toBe(0);
  expect(matchVulkan([card], row.replace("discrete", "cpu")).size).toBe(0);
  expect(matchVulkan([card], row + "\n" + row.replace("0:", "1:")).size).toBe(0);
  expect(matchVulkan([card, { ...card, id: "nvenc:2" }], row).size).toBe(0);
});

it("uses tested ProRes profiles independently of H.264 and honors CPU and project GPU settings", () => {
  expect(selectVulkan([card], undefined, "prores-proxy")).toBe(0);
  expect(selectVulkan([card], { proxyEncoder: card.id, gpus: [card.id] }, "prores-proxy")).toBe(0);
  for (const settings of [{ proxyEncoder: "cpu" }, { proxyEncoder: "nvenc:0" }, { gpus: [] }, { gpus: ["nvenc:2"] }])
    expect(selectVulkan([card], settings, "prores-proxy")).toBeUndefined();
  for (const format of ["h264", "dnxhr-lb", "dnxhr-sq", "prores-lt"] as const)
    expect(selectVulkan([card], { proxyEncoder: "hardware" }, format)).toBeUndefined();
  expect(selectVulkan([{ ...card, vulkanProres: undefined }], undefined, "prores-proxy")).toBeUndefined();
});

it("initializes Vulkan before input and keeps CPU fallback and DNxHR free of GPU filters", () => {
  const args = cacheArguments(
    { transport: "yuyv422", decoder: "cpu", encoder: "libx264", workers: 1, vulkan: 0 },
    1920,
    1080,
    30,
  );
  expect(args.input.slice(0, 4)).toEqual(vulkanArgs(0));
  expect(vulkanArgs()).toEqual([]);
  const size = { width: 1920, height: 1080 };
  for (const format of ["prores-proxy", "prores-lt"] as const) {
    const gpu = intermediateArgs(format, "test.mov", size, 0);
    expect(gpu).toContain("scale=1920:1080,format=yuv422p10le,hwupload");
    expect(gpu).toContain("prores_ks_vulkan");
    expect(gpu[gpu.indexOf("-profile:v") + 1]).toBe(format === "prores-proxy" ? "0" : "1");
    const cpu = intermediateArgs(format, "test.mov", size);
    expect(cpu).toContain("prores_ks");
    expect(cpu.join(" ")).not.toMatch(/vulkan|hwupload/);
  }
  expect(intermediateArgs("dnxhr-lb", "test.mov", size, 0)).toEqual(intermediateArgs("dnxhr-lb", "test.mov", size));
  expect(intermediateArgs("h264", "test.mov", size, 0)).toEqual([]);
});

it("maps every 4:2:2 coefficient and VLC level and rejects incomplete coded frames", () => {
  for (const format of ["dnxhr-lb", "prores-proxy"] as const) {
    const table = codecTables(format);
    expect(new Set(table.slice(64, 128)).size).toEqual(64);
    expect(table.slice(128, 256).every(Boolean)).toBe(true);
    expect(() => packet(new ArrayBuffer(dnxBytes), format)).toThrow();
    expect(() => unpackIntra(Buffer.alloc(4), format)).toThrow();
  }
});

it("keeps AVC and intra packets distinct and sets an exact fractional-rate sample duration", () => {
  const stream = new ArrayBuffer(dnxBytes);
  new DataView(stream).setUint32(dnxBytes - 4, 0x600dc0de);
  const dnx = Buffer.from(packet(stream, "dnxhr-lb"));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(dnxBytes);
  const avc = Buffer.from([0, 0, 0, 1, 103]);
  const pair = Buffer.concat([length, dnx, avc]);
  const decoded = unpackIntra(pair, "dnxhr-lb");
  expect(decoded.coded.equals(dnx)).toBe(true);
  expect(decoded.avc.equals(avc)).toBe(true);
  const file = intraMov("dnxhr-lb", 29.97, [decoded.coded, decoded.coded]);
  expect(file.readUInt32BE(file.indexOf("mdhd") + 16)).toBe(29970);
  expect(file.readUInt32BE(file.indexOf("mdhd") + 20)).toBe(2000);
  expect(file.readUInt32BE(file.indexOf("stco") + 12)).toBe(file.indexOf("mdat") + 4);
  expect(file.toString("ascii", 4, 8)).toBe("ftyp");
  expect(() => unpackIntra(pair, "prores-proxy")).toThrow();
  expect(() => unpackIntra(pair.subarray(0, -1), "dnxhr-lb")).toThrow();
});
