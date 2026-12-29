import { spawn } from "node:child_process";
import path from "node:path";
import type { Writable } from "node:stream";
import type { Encoding, FrameRequest } from "../src/narration/delivery";
import { encoderBinary } from "./media.ts";
import { av1Threads, svtOptionError, verifyAv1Stream } from "./av1.ts";
import { hardwareInfo, softwareInfo } from "./codecs.ts";
import { managedFrameTags, videoArgs, videoFilter } from "./encoderArgs.ts";
import { ivfPacket, muxArguments, verifyVideo } from "./webCodecsMux.ts";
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

export async function nativePlan(options: Encoding, pixels: number, pass?: 1 | 2) {
  const devices = (await (isSoftware(options.encoder) ? softwareInfo() : hardwareInfo())).outputs;
  const caps = devices.find((d) => d.id === options.encoder)?.codecs[options.codec];
  if (!caps) throw Error("Encoder unavailable: " + options.codec);
  const error = tuningError(options, caps);
  if (error) throw Error("Unsupported encoder setting: " + error);
  const threads = options.codec === "av1" && isSoftware(options.encoder)
    ? av1Threads(pixels, options.tuning?.bitDepth === 10) : undefined;
  return videoArgs(options, caps, pass, pixels, threads);
}

export function gopArgs(options: Encoding, fps: number) {
  const gop = keyFrames(options, fps);
  return gop ? ["-g", String(gop)] : [];
}

export function videoDestination(file: string, o: Encoding, pass?: 1 | 2) {
  return pass === 1 ? ["-f", "null", "-"] : [...containerArgs(o), path.resolve(file)];
}

// Both transports use the same backpressured FFmpeg pipe and shutdown deadline.
export async function createVideoEncoder(
  file: string, options: Encoding, pixels: number, request: FrameRequest, pass?: 1 | 2,
  splice?: { inputs: string[]; filter: string; frames: number; cancelled?: () => boolean },
) {
  const { webCodecs, rgb48, rgba, nativeGraphics, yuv420 } = request;
  const raw = yuv420 ?? rgb48 ?? rgba;
  const plan = webCodecs ? undefined : await nativePlan(options, pixels, pass);
  function start(fps: number) {
    if (!Number.isFinite(fps) || fps <= 0 || fps > 120) throw Error("Invalid export rate");
    const video = plan ? [
      // Parallel PNG readers can retain several hundred MiB per thread at 8K.
      "-threads", "1",
      ...(pixels > 7_000_000 ? ["-filter_threads", "4"] : []),
      ...plan.init,
      "-f", raw ? "rawvideo" : "image2pipe",
      "-framerate", String(fps),
      ...(raw ? ["-pixel_format", yuv420 ? "yuv420p" : rgb48 ? "rgb48be" : "rgba", "-video_size", raw.width + "x" + raw.height] :
        ["-vcodec", options.managedOutput && !nativeGraphics ? "ppm" : "png"]),
      "-i", "pipe:0",
      ...(splice ? [
        ...splice.inputs, "-an", "-map_metadata", "-1", "-map_chapters", "-1",
        "-filter_complex", splice.filter + videoFilter(options) + plan.upload + "[out]",
        "-map", "[out]", "-r", String(fps), "-frames:v", String(splice.frames),
      ] : ["-an", "-vf", yuv420 ? managedFrameTags(options.managedOutput!) : videoFilter(options) + plan.upload]),
      ...plan.encode, ...gopArgs(options, fps),
    ] : muxArguments(webCodecs!.codec, fps);
    const child = spawn(
      encoderBinary(plan?.encode ?? []),
      [
        "-v",
        options.encoder === "svt" ? "warning" : "error",
        "-n",
        ...(splice ? ["-xerror", "-progress", "pipe:1", "-filter_complex_threads", "4"] : []),
        ...video,
        ...videoDestination(file, options, pass),
      ],
      {
        windowsHide: true,
        cwd: pass ? path.dirname(file) : undefined,
        env: plan?.env,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let reason = "";
    let invalid = "";
    child.stderr.on("data", (chunk) => {
      if (options.encoder === "svt") invalid ||= svtOptionError(reason + chunk);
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
        resolve(invalid || (code === 0 ? "" : reason || "Video encoder stopped: " + (signal ?? code))),
      ),
    );
    if (splice?.cancelled) {
      const timer = setInterval(() => {
        if (splice.cancelled?.()) child.kill();
      }, 250);
      void done.then(() => clearInterval(timer));
    }
    child.stdout.resume();
    return { child, done };
  }
  let stream: ReturnType<typeof start> | undefined;
  let closed = false;
  let written = 0;
  async function write(bytes: Buffer, fps: number) {
    if (closed) throw Error("Encoder closed");
    if (raw && bytes.length !== (yuv420 ? 1.5 : rgb48 ? 6 : 4) * raw.width * raw.height) throw Error("Incomplete raw video frame");
    stream ??= start(fps);
    const packet = webCodecs?.codec === "av1" ? ivfPacket(bytes, written, webCodecs, fps) : bytes;
    await writeFrameBytes(stream.child.stdin, packet);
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
    // A final native section can continue encoding long after the last browser frame.
    if (splice) child.stdout.on("data", () => timer.refresh());
    try {
      if (success) child.stdin.end();
      else child.kill();
      const failure = await done;
      if (timedOut) throw Error("FFmpeg timed out while closing the video stream.");
      if (failure && (success || !child.killed)) throw Error("FFmpeg stopped after " + written + " frames: " + failure);
      if (success && webCodecs) await verifyVideo(file, webCodecs, written, options.fps);
      if (success && !webCodecs && !splice && pass !== 1 && options.codec === "av1")
        await verifyAv1Stream(file, options, written, !!yuv420);
    } finally {
      clearTimeout(timer);
    }
  }
  return { write, finish };
}
