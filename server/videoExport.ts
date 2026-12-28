import { spawn } from "node:child_process";
import path from "node:path";
import type { Writable } from "node:stream";
import type { Encoding, FrameRequest } from "../src/narration/delivery";
import { encoderBinary } from "./media.ts";
import { hardwareInfo, softwareInfo } from "./codecs.ts";
import { videoArgs, videoFilter } from "./encoderArgs.ts";
import { isSoftware, keyFrames, tuningError } from "../src/narration/encoding.ts";

export function containerArgs({ container, codec, fastStart = true }: Encoding) {
  if (container !== "mp4" && container !== "mov") return [];
  return [
    ...(codec === "hevc" ? ["-tag:v", "hvc1"] : []),
    ...(fastStart ? ["-movflags", "+faststart"] : []),
  ];
}

/** Limit each pending write, including raw 8K frames that exceed 120 MiB on a Windows pipe. */
export async function writeFrameBytes(input: Pick<Writable, "write">, bytes: Buffer) {
  const limit = 1024 * 1024;
  for (let offset = 0; offset < bytes.length; offset += limit) {
    const chunk = bytes.subarray(offset, offset + limit);
    await new Promise<void>((resolve, reject) => {
      input.write(chunk, error => error ? reject(error) : resolve());
    });
  }
}

// Backpressure from the pipe keeps the browser at most one pending frame ahead.
export async function createVideoEncoder(
  file: string,
  options: Encoding,
  pixels: number,
  pass?: 1 | 2,
  nativeGraphics = false,
  rgba?: FrameRequest["rgba"],
) {
  const devices = (await (isSoftware(options.encoder) ? softwareInfo() : hardwareInfo())).outputs;
  const caps = devices.find((d) => d.id === options.encoder)?.codecs[options.codec];
  if (!caps) throw Error("Encoder unavailable: " + options.codec);
  const error = tuningError(options, caps);
  if (error) throw Error("Unsupported encoder setting: " + error);
  const plan = videoArgs(options, caps, pass, pixels);
  function start(fps: number) {
    if (!Number.isFinite(fps) || fps <= 0 || fps > 120) throw Error("Invalid export rate");
    const child = spawn(
      encoderBinary(plan.encode),
      [
        "-v",
        "error",
        "-n",
        // Parallel PNG readers can retain several hundred MiB per thread at 8K.
        "-threads", "1",
        ...(pixels > 7_000_000 ? ["-filter_threads", "4"] : []),
        ...plan.init,
        "-f", rgba ? "rawvideo" : "image2pipe",
        "-framerate", String(fps),
        ...(rgba ? ["-pixel_format", "rgba", "-video_size", rgba.width + "x" + rgba.height] :
          ["-vcodec", options.managedOutput && !nativeGraphics ? "ppm" : "png"]),
        "-i",
        "pipe:0",
        "-an",
        "-vf",
        videoFilter(options) + plan.upload,
        ...plan.encode,
        ...(keyFrames(options, fps) ? ["-g", String(keyFrames(options, fps))] : []),
        ...(pass === 1 ? ["-f", "null", "-"] : [...containerArgs(options), path.resolve(file)]),
      ],
      {
        windowsHide: true,
        cwd: pass ? path.dirname(file) : undefined,
        env: plan.env,
        stdio: ["pipe", "ignore", "pipe"],
      },
    );
    let reason = "";
    child.stderr.on("data", (chunk) => {
      reason = (reason + chunk).slice(-2000);
    });
    child.stdin.on("error", (e) => {
      reason ||= e.message;
    });
    child.on("error", (e) => {
      reason ||= e.message;
    });
    const done = new Promise<string>((resolve) =>
      child.once("close", (code, signal) =>
        resolve(code === 0 ? "" : reason || "Video encoder stopped: " + (signal ?? code)),
      ),
    );
    return { child, done };
  }
  let stream: ReturnType<typeof start> | undefined;
  let closed = false;
  let written = 0;
  async function write(bytes: Buffer, fps: number) {
    if (closed) throw Error("Encoder closed");
    if (rgba && bytes.length !== 4 * rgba.width * rgba.height) throw Error("Incomplete RGBA frame");
    stream ??= start(fps);
    await writeFrameBytes(stream.child.stdin, bytes);
    written++;
  }
  async function finish(success: boolean) {
    closed = true;
    if (!stream) {
      if (success) throw Error("No video frames received");
      return;
    }
    const { child, done } = stream;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 120_000);
    try {
      if (success) child.stdin.end();
      else if (!child.stdin.destroyed) child.kill();
      const failure = await done;
      if (timedOut) throw Error("FFmpeg timed out while closing the video stream.");
      if (failure && (success || !child.killed)) throw Error("FFmpeg stopped after " + written + " frames: " + failure);
    } finally {
      clearTimeout(timer);
    }
  }
  return { write, finish };
}
