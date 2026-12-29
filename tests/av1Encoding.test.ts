import { describe, expect, it } from "vitest";
import { videoArgs } from "../server/encoderArgs";
import type { Encoding } from "../src/narration/delivery";
import {
  automaticAv1, tuningError, videoControls, type Capabilities, type VideoTuning,
} from "../src/narration/encoding";

const base: Encoding = {
  exportMode: "advanced", video: true, container: "mp4", encoder: "svt", codec: "av1",
  fps: 30, bitrate: 0, scale: 1, audio: false, audioCodec: "aac", audioRate: 192,
  channels: 2, sampleRate: 48000, burn: false, sidecar: "off",
};
const svt: Capabilities = {
  main10: true, svtMaxPreset: 11, svtParallelism: "level", svtTunes: ["vq", "psnr", "ssim"],
};
const args = (tuning: VideoTuning, caps: Capabilities = svt, threads?: number, encoder = "svt") =>
  videoArgs({ ...base, encoder, tuning }, caps, undefined, 1920 * 1080, threads).encode.join(" ");

describe("AV1 encoder options", () => {
  it("only selects an encoder automatically for untuned simple presets", () => {
    const simple = { ...base, exportMode: "simple" as const, encoder: "cpu" };
    expect(automaticAv1(simple)).toBe(true);
    expect(automaticAv1({ ...simple, tuning: { speed: undefined } })).toBe(true);
    for (const patch of [
      { video: false }, { manualEncoder: true }, { exportMode: "advanced" }, { codec: "hevc" },
      { encoder: "svt" }, { encoder: "nvenc" }, { tuning: { bitDepth: 8 } }, { tuning: { quality: 0 } },
      { tuning: { parallelism: 0 } }, { tuning: { speed: "8" } },
    ] as const) expect(automaticAv1({ ...simple, ...patch })).toBe(false);
  });

  it("keeps SVT on preset 8 without overriding the library's automatic parallelism", () => {
    expect(args({})).toBe("-c:v libsvtav1 -preset 8 -crf 32 -pix_fmt yuv420p");
    expect(args({}, {}, 16)).not.toContain("-svtav1-params");
    expect(videoControls(base, svt).speeds.at(-1)).toBe("11");
    expect(videoControls(base, { svtTunes: ["vq", "invalid"] }).tunes).toEqual(["vq"]);
    expect(videoControls(base, {}).tunes).toEqual([]);
  });

  it("passes explicit quality, depth and tuning alongside the selected lp semantics", () => {
    expect(args({ speed: "6", quality: 19, tune: "vq", bitDepth: 10, parallelism: 2 }, svt, 32))
      .toBe("-c:v libsvtav1 -preset 6 -crf 19 -svtav1-params tune=0:lp=2 -pix_fmt yuv420p10le");
    expect(args({ tune: "psnr", parallelism: 0 }, svt, 32)).toContain("tune=1:lp=0");
    expect(args({ rateControl: "cqp", quality: 21, tune: "ssim" }, svt, 16))
      .toContain("-qp 21 -svtav1-params tune=2:lp=4");
    expect(args({}, svt, 1)).toContain("lp=1");
    expect(args({}, svt, 128)).toContain("lp=6");
    const legacy = { svtParallelism: "threads" } as const;
    expect(args({}, legacy, 12)).toContain("lp=12");
    expect(args({ threads: 3 }, legacy, 12)).toContain("lp=3");
  });

  it("encodes quality zero through SVT's dictionary and restricts bitrate caps to CRF", () => {
    expect(args({ rateControl: "cqp", quality: 0 })).toContain("-svtav1-params qp=0:aq-mode=0");
    expect(args({ rateControl: "crf", quality: 0, maxBitrate: 500 }))
      .toContain("-svtav1-params crf=0 -maxrate 500k -bufsize 1000k");
    const vbr = { ...base, bitrate: 5000, tuning: { rateControl: "vbr" as const } };
    expect(videoArgs(vbr, svt).encode.join(" ")).toContain("-preset 8 -b:v 5000k");
    expect(tuningError({ ...vbr, tuning: { ...vbr.tuning, maxBitrate: 6000 } }, svt)).toBe("maxBitrate");
    expect(tuningError({ ...vbr, tuning: { ...vbr.tuning, quality: 23 } }, svt)).toBe("quality");
    expect(() => args({ quality: 0 }, {})).toThrow("quality");
  });

  it("rejects unsupported manual settings instead of silently changing the export", () => {
    for (const [key, tuning] of [
      ["speed", { speed: "12" }], ["tune", { tune: "ssim:lp=5" }], ["lookahead", { lookahead: 3 }],
      ["aq", { aq: true }], ["threads", { threads: 4 }], ["quality", { quality: 64 }],
      ["parallelism", { parallelism: -1 }], ["parallelism", { parallelism: 7 }],
      ["parallelism", { parallelism: 2.5 }], ["profile", { profile: "main10" }],
    ] as const) expect(tuningError({ ...base, tuning }, svt)).toBe(key);
    expect(tuningError({ ...base, tuning: { parallelism: 0, threads: 1 } })).toBe("parallelism");
    expect(tuningError({ ...base, tuning: { parallelism: 3 } }, { svtParallelism: "threads" })).toBe("parallelism");
    expect(tuningError({ ...base, tuning: { tune: "ssim" } }, { svtTunes: ["vq"] })).toBe("tune");
    expect(tuningError({ ...base, tuning: { bitDepth: 10 } })).toBeUndefined();
    expect(() => args({ bitDepth: 10 }, {})).toThrow("bitDepth");
    expect(tuningError({ ...base, tuning: { bitDepth: 8 }, managedOutput: { space: "rec2020", range: "pq" } }, svt))
      .toBe("bitDepth");
  });

  it("honors the libaom thread budget and keeps its tune values distinct from SVT", () => {
    const caps = { main10: true };
    expect(args({}, caps, undefined, "cpu")).not.toContain("-threads");
    expect(args({}, caps, 12, "cpu")).toContain("-threads 12");
    const manual = args({ threads: 7, tune: "ssim", bitDepth: 10 }, caps, 16, "cpu");
    expect(manual).toContain("-threads 7 -tune ssim");
    expect(manual).toContain("-pix_fmt yuv420p10le");
    expect(manual).not.toContain("-svtav1-params");
    for (const threads of [0, -1, 1.1, 65]) expect(() => args({ threads }, caps, 16, "cpu")).toThrow("threads");
    expect(() => args({ tune: "vq" }, caps, 16, "cpu")).toThrow("tune");
  });

  it("uploads 10-bit hardware frames without setting an HEVC profile on AV1", () => {
    const ten = { bitDepth: 10 } as const;
    const nv = args(ten, { main10: true }, 5, "nvenc:0");
    expect(nv).toContain("-pix_fmt p010le");
    expect(nv).not.toMatch(/-profile:v|-threads|lp=/);
    for (const encoder of ["qsv:1", "amf:1", "vaapi:0"]) {
      const plan = videoArgs({ ...base, encoder, tuning: ten }, { main10: true });
      expect(plan.upload).toContain("format=p010le,hwupload");
      expect(plan.encode).not.toContain("-pix_fmt");
      expect(() => args(ten, { main10: false }, undefined, encoder)).toThrow("bitDepth");
    }
  });
});
