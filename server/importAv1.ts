import { rm } from "node:fs/promises";
import type { CodecSettings } from "../src/narration/codecs";
import { videoPlan } from "./codecs.ts";
import { encode, videoInfo, videoInputs, type MediaInfo } from "./media.ts";

/** Match the AV1 Main 8-bit playback capability advertised by the importing browser. */
export function canCopyAv1(input: MediaInfo, codecs?: CodecSettings) {
  const pictures = input.streams.filter(s => s.codec_type === "video");
  const video = pictures[0];
  if (pictures.length !== 1 || video.codec_name !== "av1" || video.disposition?.attached_pic ||
      video.profile !== "Main" || video.pix_fmt !== "yuv420p" || video.level === undefined ||
      video.level < 0 || video.level > 13 || !video.width || !video.height ||
      video.width % 2 || video.height % 2 || Math.max(video.width, video.height) > 4096 ||
      video.width * video.height > 4096 * 2160 || video.side_data_list?.length ||
      (video.sample_aspect_ratio && video.sample_aspect_ratio !== "1:1") ||
      (video.field_order && video.field_order !== "progressive") || Number(video.start_time) !== 0 ||
      ["smpte2084", "arib-std-b67"].includes(video.color_transfer ?? "")) return false;
  // Explicit import choices require the transcode path. A GPU selected for H.264
  // previews or export does not necessarily support reading AV1.
  return !codecs?.importEncoder && !codecs?.importDecoder &&
    [codecs?.proxyDecoder, codecs?.previewDecoder, codecs?.exportDecoder]
      .every(id => !id || id === "cpu" || id === "browser");
}

/** The destination is a new, unregistered take. Publish only a decodable MP4. */
export async function tryAv1Import(source: string, movie: string, input: MediaInfo, codecs?: CodecSettings) {
  if (!canCopyAv1(input, codecs)) return;
  const video = input.streams.find(s => s.codec_type === "video")!;
  try {
    await encode([
      "-protocol_whitelist", "file,pipe", "-format_whitelist", videoInputs, "-i", source,
      "-map", "0:v:0", "-map", "0:a?", "-c:v", "copy", "-c:a", "aac", "-ar", "48000",
      "-movflags", "+faststart", movie,
    ]);
    const { codec, start, range, metadata } = await videoInfo(movie);
    const [frames, seconds] = (video.avg_frame_rate ?? "0/0").split("/").map(Number);
    if (codec !== "av1" || start !== 0 || !metadata.fps ||
        !(frames > 0 && seconds > 0) || Math.abs(metadata.fps - frames / seconds) * metadata.duration > 0.5 ||
        metadata.width !== video.width || metadata.height !== video.height ||
        metadata.streams.length !== input.streams.filter(s => s.codec_type === "audio").length ||
        metadata.primaries !== video.color_primaries || metadata.transfer !== video.color_transfer ||
        metadata.colorMatrix !== video.color_space || range !== video.color_range)
      throw Error("Incompatible AV1 remux");
    // The source monitor and the managed compositor use different decoders.
    const { decode } = await videoPlan({ input: movie, inputCodec: codec });
    await encode(["-xerror", "-abort_on", "empty_output", ...decode, "-i", movie,
      "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"]);
    return metadata;
  } catch (error) {
    await rm(movie, { force: true });
    if (/ENOSPC|EACCES|no space left|disk full/i.test(String(error))) throw error;
    // A failed remux leaves the original input available to the regular transcoder.
  }
}
