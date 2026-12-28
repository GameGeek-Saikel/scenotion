import { Input, MP4, UrlSource, VideoSampleSink, type VideoSample } from "mediabunny";

// Keep presentation order across slow motion and B-frames. Restart from the
// nearest keyframe when the cache scheduler jumps to a different region.
export async function openDecoder(url: string) {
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
