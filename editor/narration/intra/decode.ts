import { Input, MP4, UrlSource, VideoSampleSink, type VideoSample } from "mediabunny";

// Keep presentation order across slow motion and B-frames. Restart from the
// nearest keyframe when the cache scheduler jumps to a different region.
export async function openDecoder(url: string, matrix?: string) {
  const input = new Input({
    source: new UrlSource(new URL(url, location.href), {
      maxCacheSize: 8 * 1024 * 1024,
      getRetryDelay: () => null,
    }),
    formats: [MP4],
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (
      !track ||
      (await track.getRotation()) ||
      (await track.getFlip()) ||
      Math.abs(await track.getFirstTimestamp()) > 0.00001
    )
      throw Error("Unsupported video layout");
    // Mediabunny caches the MP4 decoder configuration per input. Set the same
    // fallback matrix as FFmpeg before the sink fills missing fields with BT.709.
    const config = await track.getDecoderConfig();
    if (!config) throw Error("Missing video decoder configuration");
    const fallback = config.colorSpace?.matrix ? undefined : matrix === "bt709" ? "bt709" : "smpte170m";
    if (fallback) {
      config.colorSpace = {
        matrix: fallback,
        primaries: config.colorSpace?.primaries ?? "bt709",
        transfer: config.colorSpace?.transfer ?? "iec61966-2-1",
        fullRange: config.colorSpace?.fullRange ?? false,
      };
    }
    const sink = new VideoSampleSink(track, { hardwareAcceleration: "prefer-hardware" });
    let samples: ReturnType<typeof sink.samples> | undefined;
    let current: VideoFrame | undefined;
    let next: VideoSample | undefined;
    let last = -Infinity;
    function release() {
      current?.close();
      current = undefined;
      next?.close();
      next = undefined;
      const pending = samples?.return();
      samples = undefined;
      return pending;
    }
    return {
      async frame(seconds: number) {
        if (!samples || seconds < last || seconds - last > 0.5) {
          await release();
          samples = sink.samples(seconds);
          next = (await samples.next()).value || undefined;
        }
        last = seconds;
        while (next && next.timestamp <= seconds + 1e-6) {
          current?.close();
          current = next.toVideoFrame();
          if (fallback && current.colorSpace.matrix !== fallback &&
              !(fallback === "smpte170m" && current.colorSpace.matrix === "bt470bg"))
            throw Error("Video decoder ignored the fallback color matrix");
          next.close();
          next = (await samples.next()).value || undefined;
        }
        if (!current) throw Error("Missing video sample");
        return current;
      },
      close() {
        void release()?.catch(() => {});
        input.dispose();
      },
    };
  } catch (err) {
    input.dispose();
    throw err;
  }
}
