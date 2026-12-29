import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FrameRequest } from "../src/narration/delivery";
import { ffprobe } from "./media.ts";

type Plan = NonNullable<FrameRequest["webCodecs"]>;

/** The browser checks presentation order. Set both timestamps and the last packet's duration
 * from the timeline clock, even when the bitstream advertises a rounded frame rate.
 */
export function muxArguments(codec: Plan["codec"], fps: number) {
  return [
    "-xerror", "-f", codec === "av1" ? "ivf" : codec, "-r", String(fps), "-i", "pipe:0",
    "-an", "-c:v", "copy", "-bsf:v", `setts=ts=N/(${fps}*TB_OUT):duration=1/(${fps}*TB_OUT)`,
  ];
}

/** IVF preserves the boundary of each AV1 temporal unit without inspecting its OBUs. */
export function ivfPacket(data: Buffer, number: number, plan: Plan, fps: number) {
  const offset = number === 0 ? 32 : 0;
  const header = Buffer.alloc(offset + 12);
  if (offset) {
    header.write("DKIF");
    header.writeUInt16LE(32, 6);
    header.write("AV01", 8);
    header.writeUInt16LE(plan.width, 12);
    header.writeUInt16LE(plan.height, 14);
    header.writeUInt32LE(Math.round(fps * 1_000_000), 16);
    header.writeUInt32LE(1_000_000, 20);
  }
  header.writeUInt32LE(data.length, offset);
  header.writeBigUInt64LE(BigInt(number), offset + 4);
  return Buffer.concat([header, data]);
}

/** Check the container before passing it on to audio, chapter and subtitle muxing. */
export async function verifyVideo(file: string, plan: Plan, frames: number, fps: number) {
  const { stdout } = await promisify(execFile)(ffprobe, [
    "-v", "error", "-select_streams", "v:0", ...(file.endsWith(".mkv") ? ["-count_packets"] : []),
    "-show_entries", "stream=codec_name,width,height,nb_frames,nb_read_packets,start_time:format=duration",
    "-of", "json", file,
  ], { windowsHide: true, timeout: 120_000 });
  const { streams, format } = JSON.parse(stdout);
  const stream = streams?.[0];
  if (stream?.codec_name !== plan.codec || stream.width !== plan.width || stream.height !== plan.height ||
      Number(stream.nb_frames ?? stream.nb_read_packets) !== frames ||
      !(Math.abs(Number(stream.start_time)) < 0.002) ||
      !(Math.abs(Number(format?.duration) - frames / fps) < 0.002))
    throw Error("WebCodecs video failed format, frame count or timestamp verification");
}
