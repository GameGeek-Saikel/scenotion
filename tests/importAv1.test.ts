import { describe, expect, it } from "vitest";
import { canCopyAv1 } from "../server/importAv1";
import type { MediaInfo } from "../server/media";

const picture = {
  codec_type: "video", codec_name: "av1", pix_fmt: "yuv420p", profile: "Main", level: 13,
  width: 1920, height: 1080, field_order: "progressive", sample_aspect_ratio: "1:1", start_time: "0",
};
const input: MediaInfo = {
  format: { format_name: "matroska,webm" },
  streams: [picture, { codec_type: "audio", codec_name: "opus" }],
};

describe("AV1 import", () => {
  it("keeps compatible video independently of the audio codec and delivery encoder", () => {
    expect(canCopyAv1(input)).toBe(true);
    expect(canCopyAv1(input, { exportEncoder: "nvenc", previewDecoder: "cpu" })).toBe(true);
  });
  it("preserves explicit import options and hardware decoder requirements", () => {
    for (const settings of [
      { importEncoder: "cpu" }, { importDecoder: "hardware" }, { previewDecoder: "hardware" },
      { proxyDecoder: "nvenc:0" }, { exportDecoder: "qsv:1" },
    ]) expect(canCopyAv1(input, settings)).toBe(false);
  });
  it("rejects unsupported profiles, HDR, ambiguous streams and layout changes", () => {
    for (const change of [
      { codec_name: "hevc" }, { pix_fmt: "yuv420p10le" }, { profile: "High" }, { level: 14 },
      { field_order: "tt" }, { sample_aspect_ratio: "4:3" }, { start_time: "0.030" },
      { width: 1279 }, { color_transfer: "smpte2084" }, { color_transfer: "arib-std-b67" },
      { disposition: { attached_pic: 1 } }, { side_data_list: [{ side_data_type: "Display Matrix" }] },
    ]) expect(canCopyAv1({ ...input, streams: [{ ...picture, ...change }] })).toBe(false);
    expect(canCopyAv1({ ...input, streams: [picture, picture] })).toBe(false);
    expect(canCopyAv1({ ...input, streams: [] })).toBe(false);
  });
});
