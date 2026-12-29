import { describe, expect, it } from "vitest";
import { av1Candidates, av1StreamMatches, av1Threads, svtOptionError } from "../server/av1";
import { nativeYuvFormat, timelineGraph, type NativeSpan } from "../server/nativeVideo";
import type { Encoding } from "../src/narration/delivery";
import { selectedEncoder, tuningError, type ExportDevice } from "../src/narration/encoding";

const cpu = { threads: 12, memoryMB: 16384 };
const pixels = 1920 * 1080;
const options: Encoding = {
  exportMode: "simple", video: true, container: "mp4", encoder: "cpu", codec: "av1",
  fps: 30, bitrate: 8000, keyInterval: 60, scale: 1, audio: false, audioCodec: "aac", audioRate: 192,
  channels: 2, sampleRate: 48000, burn: false, sidecar: "off", managedOutput: { space: "srgb", range: "sdr" },
};
const devices: ExportDevice[] = [
  { id: "cpu", name: "AOM", codecs: { av1: { main10: true } } },
  { id: "svt", name: "SVT", codecs: { av1: { main10: true, svtSample: { fps: 200, simd: "avx2" } } } },
  { id: "nvenc:0", name: "A", codecs: { h264: {} } },
  { id: "qsv:1", name: "B", codecs: { av1: {} } },
  { id: "amf:2", name: "C", codecs: { av1: { main10: true } } },
];

describe("automatic AV1 export", () => {
  it("honors allowed devices, codec support and bit depth", () => {
    const list = (allowed?: string[], o = options) =>
      av1Candidates(o, devices, pixels, allowed, cpu).map(p => p.encoder);
    expect(list()).toEqual(["qsv:1", "amf:2", "svt", "cpu"]);
    expect(list([])).toEqual(["svt", "cpu"]);
    expect(list(["nvenc:0", "amf:2"])).toEqual(["amf:2", "svt", "cpu"]);
    expect(list(undefined, { ...options, tuning: { bitDepth: 10 } })).toEqual(["amf:2", "svt", "cpu"]);
    expect(av1Candidates(options, [], pixels)).toEqual([]);
  });
  it("only spends measured throughput headroom on a slower preset", () => {
    const svt = (size: number, capacity = cpu) => av1Candidates(options, devices, size, [], capacity)[0];
    expect(svt(pixels)).toMatchObject({ encoder: "svt", tuning: { speed: "8" }, bitrate: 8000, keyInterval: 60 });
    expect(svt(640 * 360).tuning?.speed).toBe("6");
    expect(svt(640 * 360, { ...cpu, threads: 4 }).tuning?.speed).toBe("8");
    expect(options.tuning).toBeUndefined();
  });
  it("selects a capable adapter within a backend without replacing an explicit device", () => {
    const cards = [...devices, { ...devices[4], id: "qsv:2" }];
    const fixed = { ...options, encoder: "qsv:1" };
    expect(selectedEncoder(cards, { ...options, encoder: "qsv" })?.device).toBe("qsv:2");
    expect(selectedEncoder(cards, fixed)?.device).toBe("qsv:1");
    expect(selectedEncoder(cards, fixed, ["qsv:2"])).toBeUndefined();
  });
  it("rejects AOM parameters that would otherwise be dropped", () => {
    expect(tuningError({ ...options, tuning: { rateControl: "vbr", quality: 19 } })).toBe("quality");
    expect(tuningError({ ...options, tuning: { rateControl: "crf", maxBitrate: 5000 } })).toBe("maxBitrate");
    expect(tuningError({ ...options, tuning: { aq: true, aqStrength: 2 } })).toBe("aqStrength");
  });
  it("accounts for CPU, frame size, bit depth and available RAM", () => {
    expect(av1Threads(pixels, false, cpu)).toBe(12);
    expect(av1Threads(pixels, false, { ...cpu, memoryMB: 0 })).toBe(1);
    const small = { ...cpu, memoryMB: 1000 };
    expect(av1Threads(pixels * 4, true, small)).toBeLessThan(av1Threads(pixels * 4, false, small));
    expect(av1Threads(pixels * 16, true, cpu)).toBeLessThan(12);
  });
  it("detects silently ignored SVT settings and invalid HDR output", () => {
    expect(svtOptionError("[libsvtav1] Error parsing option lp: 9.")).toContain("lp");
    expect(svtOptionError("Svt[info]: SVT-AV1 Encoder")).toBe("");
    const hdr: Encoding = { ...options, tuning: { bitDepth: 10 }, managedOutput: { space: "rec2020", range: "pq" } };
    const stream = { codec_name: "av1", pix_fmt: "yuv420p10le", color_transfer: "smpte2084",
      color_space: "bt2020nc", color_primaries: "bt2020", color_range: "tv" };
    expect(av1StreamMatches(stream, hdr)).toBe(true);
    expect(av1StreamMatches({ ...stream, pix_fmt: "yuv420p" }, hdr)).toBe(false);
    expect(av1StreamMatches({ ...stream, color_transfer: "arib-std-b67" }, hdr)).toBe(false);
  });
});

describe("native YUV cuts", () => {
  const source: NativeSpan["source"] = {
    path: "source.mp4", width: 1920, height: 1080, count: 60, matrix: "bt709", yuv: "yuv420p",
  };
  const cut: NativeSpan = { start: 0, end: 30, sourceStart: 0, source };
  const next = { ...cut, start: 30, end: 60 };
  it("avoids RGB conversion on matching cuts, including 10-bit", () => {
    const yuv = nativeYuvFormat([cut, next], options);
    expect(yuv).toBe("yuv420p");
    expect(timelineGraph([cut, next], options, yuv).filter).not.toContain("rgb");
    expect(nativeYuvFormat([{ ...cut, source: { ...source, yuv: "yuv420p10le" } }],
      { ...options, tuning: { bitDepth: 10 } })).toBe("yuv420p10le");
  });
  it("retains the managed path for uncertain tags, overlays, resizing and conversion", () => {
    expect(nativeYuvFormat([cut, { ...next, source: { ...source, yuv: undefined } }], options)).toBeUndefined();
    expect(nativeYuvFormat([{ ...cut, overlay: {} as NativeSpan["overlay"] }], options)).toBeUndefined();
    expect(nativeYuvFormat([cut], { ...options, scale: .5 })).toBeUndefined();
    expect(nativeYuvFormat([cut], { ...options, tuning: { bitDepth: 10 } })).toBeUndefined();
    expect(nativeYuvFormat([cut], { ...options, codec: "prores" })).toBeUndefined();
    expect(nativeYuvFormat([cut], { ...options, managedOutput: { space: "rec709", range: "sdr" } })).toBeUndefined();
  });
});
