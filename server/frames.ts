import type { CodecSettings } from "../src/narration/codecs";
import { spawn } from "node:child_process";
import type { ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { videoPlan, CodecError } from "./codecs.ts";
import { ffmpeg, frameSyncArgs, streamDurations } from "./media.ts";
import { HttpError } from "./storage.ts";

let active = 0;
export async function serveFrames(
  response: ServerResponse,
  file: string,
  decoder: string | undefined,
  start: number,
  resources?: CodecSettings,
  matrix?: string,
  preview420 = false,
) {
  if (matrix && (!decoder || decoder === "browser")) decoder = "cpu";
  if (!decoder || decoder === "browser") throw new HttpError(409, "Native decoding disabled");
  if (!Number.isFinite(start) || start < 0) throw new HttpError(400, "Invalid frame time");
  const [{ width, height, duration }, plan, sync] = await Promise.all([
    streamDurations(file),
    videoPlan({ decoder, input: file, resources }),
    frameSyncArgs(),
  ]);
  if (!width || !height || width * height > 8192 ** 2 || start >= duration)
    throw new HttpError(400, "Invalid video range");
  if (response.destroyed) return;
  const compact = preview420 && width % 2 === 0 && height % 2 === 0;
  if (active >= 16) throw new HttpError(503, "Too many video streams");
  active++;
  const child = spawn(
    ffmpeg,
    [
      "-nostdin",
      "-v",
      "error",
      "-xerror",
      "-ss",
      String(start),
      ...plan.decode,
      "-i",
      file,
      "-map",
      "0:v:0",
      ...sync,
      ...(matrix && !compact ? ["-vf", "scale=in_color_matrix=" +
        (matrix === "bt2020nc" ? "bt2020" : matrix === "bt709" ? "bt709" : "auto") + ":out_range=full"] : []),
      "-pix_fmt",
      compact ? "yuv420p" : matrix ? "rgba64le" : "rgba",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { env: plan.env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
  );
  child.once("error", () => child.stdout.destroy(new CodecError("Decoder failed")));
  const stop = () => {
    child.kill();
  };
  response.once("close", stop);
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/octet-stream");
  if (compact) response.setHeader("X-Frame-Format", "I420");
  else if (matrix) response.setHeader("X-Frame-Depth", "16");
  response.setHeader("X-Frame-Width", width);
  response.setHeader("X-Frame-Height", height);
  response.setTimeout(20000, () => response.destroy());
  try {
    await pipeline(child.stdout, response);
  } catch (e) {
    if (!response.destroyed) throw e;
  } finally {
    response.off("close", stop);
    stop();
    active--;
  }
}
