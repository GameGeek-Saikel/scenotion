import type { FrameRequest, FrameTiming } from "../../src/narration/delivery";
import { ordered } from "./frameQueue";

type Settings = NonNullable<FrameRequest["webCodecs"]>;
type Send = (data: Blob, fps: number, frame: number, preview?: string, timing?: FrameTiming) => Promise<void>;
type Config = VideoEncoderConfig & { hevc?: { format: "annexb" } };

// Request 8-bit profiles. AVC levels limit 16x16 blocks, HEVC and AV1 limit luma samples.
function profile({ codec, width, height, bitrate }: Settings, fps: number): Pick<Config, "codec" | "avc" | "hevc"> {
  if (codec === "h264") {
    const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
    const rate = blocks * fps;
    const level = blocks <= 8704 && rate <= 522240 && bitrate <= 50e6 ? "2a" :
      blocks <= 36864 && rate <= 2073600 && bitrate <= 240e6 ? (rate <= 983040 ? "33" : "34") :
      rate <= 8355840 && bitrate <= 480e6 ? "3d" : "3e";
    return { codec: "avc1.6400" + level, avc: { format: "annexb" } };
  }
  const size = width * height;
  const rate = size * fps;
  const [hevcLevel, av1Level, mainMbps]: [number, string, number] =
    size <= 2228224 && rate <= 133693440 && bitrate <= 50e6 ? [123, "09", 20] :
    size <= 8912896 && rate <= 534773760 && bitrate <= 160e6 ? [153, "13", 40] :
    size <= 8912896 && rate <= 1069547520 && bitrate <= 240e6 ? [156, "14", 60] :
    rate <= 2139095040 && bitrate <= 480e6 ? [183, "17", 100] : [186, "18", 160];
  const high = bitrate > mainMbps * 1e6;
  return codec === "hevc"
    ? { codec: "hvc1.1.6." + (high ? "H" : "L") + hevcLevel + ".B0", hevc: { format: "annexb" } }
    : { codec: "av01.0." + av1Level + (high ? "H" : "M") + ".08" };
}

export async function openVideoExport(settings: Settings, fps: number, send: Send) {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined")
    throw Error("WebCodecs video encoding unavailable");
  const { width, height, bitrate, keyInterval } = settings;
  const config: Config = {
    ...profile(settings, fps), width, height, bitrate, framerate: fps,
    hardwareAcceleration: "prefer-hardware", latencyMode: "quality",
  };
  const support = await VideoEncoder.isConfigSupported(config);
  const accepted = support.config as Config | undefined;
  if (!support.supported || (config.avc && accepted?.avc?.format !== "annexb") ||
      (config.hevc && accepted?.hevc?.format !== "annexb"))
    throw Error("Unsupported WebCodecs encoder: " + config.codec);

  const uploads = ordered();
  const pending: { frame: number; timestamp: number; keyFrame: boolean; preview?: string; timing: FrameTiming }[] = [];
  const stamp = (index: number) => Math.round(index * 1e6 / fps);
  // Limit retained surfaces even if the driver accepts frames without producing chunks.
  const limit = Math.max(2, Math.min(8, Math.floor(128 * 1024 ** 2 / (width * height * 4))));
  let submitted = 0;
  let failure: Error | undefined;
  const encoder = new VideoEncoder({
    error(reason) { failure = reason; },
    output(chunk, metadata) {
      if (failure) return;
      const entry = pending[0];
      // The muxer derives timestamps from frame order. Reordered or missing chunks
      // would require separate presentation and decode times, so retry natively.
      if (!entry || entry.timestamp !== chunk.timestamp || (entry.keyFrame && chunk.type !== "key") || !chunk.byteLength) {
        failure = Error("Unexpected WebCodecs frame order or keyframe");
        return;
      }
      pending.shift();
      uploads.add(() => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        if (settings.codec !== "av1" && (metadata?.decoderConfig?.description?.byteLength ||
            bytes[0] !== 0 || bytes[1] !== 0 || !(bytes[2] === 1 || (bytes[2] === 0 && bytes[3] === 1))))
          throw Error("WebCodecs did not return Annex B video");
        return send(new Blob([bytes]), fps, entry.frame, entry.preview, entry.timing);
      });
    },
  });
  function close() {
    if (encoder.state !== "closed") encoder.close();
    // A failed encode can leave earlier uploads in flight. Keep the page session alive
    // until they settle without masking the error that initiated the fallback.
    return uploads.untilBelow(1).catch(() => {});
  }
  try {
    encoder.configure(config);
  } catch (error) {
    await close();
    throw error;
  }
  async function drain() {
    if (failure) throw failure;
    await encoder.flush();
    if (failure) throw failure;
    if (pending.length) throw Error("Incomplete WebCodecs output");
  }
  return {
    async push(canvas: HTMLCanvasElement, frame: number, preview?: string, drawMs?: number, packedAt = performance.now()) {
      if (canvas.width !== width || canvas.height !== height) throw Error("Unexpected WebCodecs canvas dimensions");
      if (pending.length >= limit) await drain();
      await uploads.untilBelow(4);
      if (failure) throw failure;
      const timestamp = stamp(submitted);
      const keyFrame = submitted === 0 || (keyInterval > 0 && submitted % keyInterval === 0);
      const input = new VideoFrame(canvas, { timestamp, duration: stamp(++submitted) - timestamp, alpha: "discard" });
      try {
        pending.push({ frame, timestamp, keyFrame, preview, timing: { drawMs, packMs: performance.now() - packedAt } });
        encoder.encode(input, { keyFrame });
      } finally {
        input.close();
      }
    },
    async finish() {
      await drain();
      await uploads.untilBelow(1);
      if (failure) throw failure;
      if (!submitted) throw Error("Empty WebCodecs output");
    },
    close,
  };
}
