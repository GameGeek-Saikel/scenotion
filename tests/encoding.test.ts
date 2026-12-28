import { describe, expect, it } from "vitest";
import {
  encoderChoices,
  projectGpus,
  withGpus,
  keyFrames,
  tuningError,
  videoControls,
} from "../src/narration/encoding";
import { audioArgs, selectedLanes, outputPicture, type Delivery } from "../src/narration/delivery";
import { defaultTakeManifest } from "../src/narration/model";
import { timeline } from "../src/narration/timeline";
import { videoArgs, videoFilter } from "../server/encoderArgs";
import { subtitleFile } from "../server/subtitleExport";
import { basicInput } from "../server/media";
import { availableDelivery, exportDefaults, missingMediaPlugin } from "../src/plugins/media";
import { ids } from "../src/plugins/catalog";

const data: Delivery = {
  name: "demo",
  folder: "",
  language: "zh-CN",
  individual: false,
  hidden: [],
  muted: [],
  captions: true,
  scenes: [],
  video: true,
  container: "mp4",
  codec: "h264",
  encoder: "cpu",
  fps: 29.97,
  scale: 0.5,
  bitrate: 0,
  audio: true,
  audioCodec: "aac",
  audioRate: 192,
  channels: 2,
  sampleRate: 48000,
  burn: true,
  sidecar: "srt",
};

describe("encoder options", () => {
  it("bounds 4K and 8K x264 queues, preserving explicit lookahead and device choices", () => {
    const encode = (pixels: number, options: Delivery = data) => videoArgs(options, {}, undefined, pixels).encode.join(" ");
    expect(encode(1920 * 1080)).not.toContain("-threads");
    expect(encode(3840 * 2160)).toContain("-threads 6");
    expect(encode(7680 * 4320)).toContain("-threads 2");
    expect(encode(7680 * 4320)).toContain("rc-lookahead=4");
    expect(encode(7680 * 4320, { ...data, tuning: { lookahead: 9 } })).toContain("rc-lookahead=9");
    expect(encode(7680 * 4320, { ...data, encoder: "nvenc" })).not.toContain("-threads");
  });
  it("allows hardware and extended formats independently and adapts saved options without changing them", () => {
    const gpu = { ...data, encoder: "nvenc" };
    const archive: Delivery = { ...data, container: "mov", codec: "prores", preset: "archive", audioCodec: "pcm_s24le" };
    expect(missingMediaPlugin(gpu, true, false)).toBeUndefined();
    expect(missingMediaPlugin(gpu, false, true)).toBe(ids.hardware);
    expect(missingMediaPlugin(archive, false, true)).toBeUndefined();
    expect(missingMediaPlugin(archive, true, false)).toBe(ids.formats);
    expect(availableDelivery(archive, false, false)).toMatchObject({
      preset: "custom", container: "mp4", codec: "h264", audioCodec: "aac", encoder: "cpu",
    });
    expect(archive.codec).toBe("prores");
    expect(availableDelivery(gpu, false, true).encoder).toBe("cpu");
    const codecs = { format: "hevc" as const, exportEncoder: "nvenc" };
    expect(exportDefaults(codecs, true, false)).toEqual({ codec: "h264", encoder: "nvenc" });
    expect(exportDefaults(codecs, false, true)).toEqual({ codec: "hevc", encoder: "cpu" });
    expect(audioArgs({ ...data, audioCodec: "aac_adts" })).toEqual(audioArgs(data));
  });

  it("checks both file types and stream codecs before basic media import", () => {
    const check = (name: string, format_name: string, audio: string, video?: string, major_brand = "") =>
      basicInput({
        format: { format_name, tags: { major_brand } },
        streams: [{ codec_type: "audio", codec_name: audio },
          ...(video ? [{ codec_type: "video", codec_name: video }] : [])],
      }, name, !video);
    expect(check("a.mp4", "mov,mp4", "aac", "h264", "isom")).toBe(true);
    expect(check("a.mp4", "mov,mp4", "aac", "h264", "qt  ")).toBe(false);
    expect(check("a.mp4", "mov,mp4", "aac", "hevc")).toBe(false);
    expect(check("a.mp4", "mov,mp4", "ac3", "h264")).toBe(false);
    expect(check("a.mkv", "mov,mp4", "aac", "h264")).toBe(false);
    expect(check("a.WAV", "wav", "pcm_s24le")).toBe(true);
    expect(check("a.wav", "wav", "adpcm_ms")).toBe(false);
    expect(check("a.mp3", "mp3", "mp3")).toBe(true);
    expect(check("a.mp3", "flac", "flac")).toBe(false);
    expect(check("a.m4a", "mov,mp4", "alac")).toBe(false);
    expect(check("a.m4a", "mov,mp4", "aac")).toBe(true);
    expect(check("a.aac", "aac", "aac")).toBe(true);
  });
  it("treats an empty selection as CPU only, independently of automatic selection", () => {
    const saved = withGpus(
      {
        exportEncoder: "nvenc",
        importEncoder: "hardware",
        proxyEncoder: "hardware",
        exportDecoder: "hardware",
      },
      [],
    );
    expect(projectGpus(saved)).toEqual([]);
    expect(saved).toMatchObject({
      importDecoder: "cpu",
      previewDecoder: "cpu",
      proxyDecoder: "cpu",
      exportDecoder: "cpu",
      importEncoder: "cpu",
      proxyEncoder: "cpu",
      exportEncoder: "cpu",
    });
    expect(
      encoderChoices(
        [{ id: "qsv:0", name: "Intel", codecs: { h264: {} } }],
        "mp4",
        projectGpus(saved),
      ),
    ).toEqual([]);
    expect(withGpus({ exportEncoder: "svt" }, []).exportEncoder).toBe("svt");
    expect(projectGpus(withGpus(saved))).toBeUndefined();
  });
  it("lists each tested encoder once and resolves only allowed adapters", () => {
    const devices = [
      { id: "cpu", name: "CPU", codecs: { av1: {}, h264: {} } },
      { id: "svt", name: "SVT", codecs: { av1: {} } },
      { id: "nvenc:0", name: "A", codecs: { h264: {} } },
      { id: "nvenc:1", name: "B", codecs: { h264: {}, hevc: { main10: true } } },
      { id: "qsv:2", name: "C", codecs: { av1: {}, vp9: {} } },
      { id: "amf:3", name: "D", codecs: { hevc: {} } },
    ];
    const list = (gpus?: string[]) => encoderChoices(devices, "mp4", gpus);
    expect(list().map((c) => c.name)).toEqual([
      "libx264",
      "libaom-av1",
      "libsvtav1",
      "h264_nvenc",
      "hevc_nvenc",
      "av1_qsv",
      "hevc_amf",
    ]);
    expect(list().find((c) => c.name === "hevc_nvenc")?.device).toBe("nvenc:1");
    expect(list(["nvenc:1", "qsv:2"]).find((c) => c.name === "h264_nvenc")?.device).toBe("nvenc:1");
    expect(list(["nvenc:0"]).some((c) => c.codec === "hevc")).toBe(false);
    expect(list(["nvenc:9"]).map((c) => c.name)).toEqual(["libx264", "libaom-av1", "libsvtav1"]);
    expect(projectGpus({ exportEncoder: "nvenc:1" })).toEqual(["nvenc:1"]);
    expect(projectGpus({ exportEncoder: "nvenc" })).toBeUndefined();
    expect(encoderChoices(devices.slice(0, 1), "mp4").some((c) => c.encoder === "svt")).toBe(false);
  });

  it("keeps SVT separate from AOM and rejects incompatible formats", () => {
    const svt = { ...data, codec: "av1", encoder: "svt" } as const;
    expect(videoArgs(svt, {}).encode.join(" ")).toContain("-c:v libsvtav1 -preset 8 -crf 32");
    expect(videoArgs({ ...svt, tuning: { rateControl: "cqp", quality: 21 } }, {}).encode).toContain(
      "-qp",
    );
    expect(videoArgs({ ...svt, bitrate: 2000 }, {}).encode).not.toContain("-crf");
    expect(tuningError({ ...data, encoder: "svt" })).toBe("encoder");
  });
  it("keeps old frame counts and rounds seconds at the final frame rate", () => {
    expect(keyFrames({ ...data, keyInterval: 48 }, 24)).toBe(48);
    expect(keyFrames({ ...data, tuning: { keySeconds: 2 } }, 29.97)).toBe(60);
    expect(keyFrames({ ...data, tuning: { keySeconds: 0 } }, 60)).toBe(0);
  });

  it("selects the tested GPU with 10-bit NVENC, look-ahead, AQ and full-resolution passes", () => {
    const plan = videoArgs(
      {
        ...data,
        codec: "hevc",
        encoder: "GPU-test",
        tuning: {
          profile: "main10",
          speed: "p5",
          rateControl: "cqp",
          quality: 15,
          multipass: "fullres",
          lookahead: 16,
          aq: true,
          aqStrength: 7,
        },
      },
      { modern: true },
    );
    expect(plan.env?.CUDA_VISIBLE_DEVICES).toBe("GPU-test");
    expect(plan.encode.join(" ")).toContain("-rc constqp -qp 15 -multipass fullres");
    expect(plan.encode.join(" ")).toContain("-spatial_aq 1 -aq-strength 7 -rc-lookahead 16");
    expect(plan.encode).toContain("p010le");
    expect(plan.encode).not.toContain("-b:v");
  });

  it("distinguishes older NVENC builds and disallows unsupported combinations", () => {
    const nv = { ...data, encoder: "GPU-test" };
    expect(videoControls(nv, { modern: false }).speeds).not.toContain("p5");
    expect(tuningError({ ...nv, tuning: { speed: "hq" } })).toBeUndefined();
    expect(tuningError({ ...nv, tuning: { multipass: "qres" } }, { modern: false })).toBe(
      "multipass",
    );
    expect(tuningError({ ...nv, tuning: { rateControl: "lossless", temporalAQ: true } })).toBe(
      "aq",
    );
    expect(tuningError({ ...data, tuning: { profile: "baseline", bFrames: 2 } })).toBe("bFrames");
    expect(tuningError({ ...data, tuning: { rateControl: "cbr" } })).toBe("bitrate");
    expect(tuningError({ ...data, tuning: { speed: "-map" } })).toBe("speed");
  });

  it("binds QSV and AMF to the selected adapter and sets their own rate controls", () => {
    const intel = videoArgs(
      { ...data, encoder: "qsv:2", tuning: { rateControl: "cqp", quality: 18 } },
      {},
    );
    expect(intel.init.join(" ")).toContain("2");
    expect(intel.encode).toContain("h264_qsv");
    expect(intel.encode.join(" ")).toContain("-global_quality 18");
    const amd = videoArgs(
      { ...data, encoder: "amf:1", bitrate: 3500, tuning: { rateControl: "cbr" } },
      {},
    );
    expect(amd.encode.join(" ")).toContain("-rc cbr -b:v 3500k -minrate 3500k -maxrate 3500k");
    expect(amd.upload).toContain("hwupload");
  });

  it("uses software-specific options for fixed QP and two-pass VBR", () => {
    const hevc = { ...data, codec: "hevc" as const };
    expect(
      videoArgs({ ...hevc, tuning: { rateControl: "cqp", quality: 17 } }, {}).encode,
    ).toContain("qp=17");
    const target = {
      ...hevc,
      bitrate: 1500,
      tuning: { rateControl: "vbr" as const, multipass: "twopass" as const },
    };
    expect(videoArgs(target, {}, 1).encode.join(" ")).toContain("pass=1:stats=analysis.log");
    expect(videoArgs({ ...target, codec: "h264" }, {}, 2).encode.join(" ")).toContain("-pass 2");
    expect(videoFilter(data)).not.toContain("scale=");
    expect(videoFilter({ ...data, outputFilter: "lanczos" })).toContain("flags=lanczos");
  });

  it("honors mute and solo, and switches audio codec parameters independently", () => {
    expect(selectedLanes({ ...data, lanes: [0, 1, 3], muted: [1], solo: 3 }, 4)).toEqual([3]);
    expect(audioArgs({ ...data, audioCodec: "mp3", audioQuality: 0 })).not.toContain("-b:a");
    expect(audioArgs({ ...data, audioCodec: "opus", opusMode: "constrained" })).toContain(
      "constrained",
    );
    expect(audioArgs({ ...data, audioCodec: "flac", compression: 9 })).toContain(
      "-compression_level",
    );
  });

  it("shifts burn-in without mutating the timeline and writes the selected BOM", () => {
    const track = timeline(
      { version: 1, project: "demo", lines: [] },
      defaultTakeManifest("demo", "zh-CN"),
    );
    track.cues = [{ start: 0, end: 1, lineId: "a", text: "中文" }];
    const frame = outputPicture(track, { ...data, subtitleOffset: 150 });
    expect(frame.cues[0].start).toBe(0.15);
    expect(track.cues[0].start).toBe(0);
    const file = subtitleFile(frame.cues, "srt", "utf16le");
    expect(file.subarray(0, 2).toString("hex")).toBe("fffe");
    expect(file.toString("utf16le")).toContain("00:00:00,150");
  });
});
