import type { Studio } from "../../../../src/narration/timeline";
import { toFrame } from "../../../../src/narration/frames.ts";
import { layersAt } from "../../../../src/narration/layers.ts";
import { HttpError } from "../../../../server/files.ts";
import { sampleFrames } from "../../../../server/render.ts";

const limit = 6 * 1024 * 1024;

/** Statistics describe the 8-bit display image, including any visible overlays. */
export async function screenScopes(bytes: Buffer) {
  const { decode } = await import("fast-png");
  const { width, height, data, channels, depth } = decode(bytes);
  if (depth !== 8 || (channels !== 4 && channels !== 3)) throw Error("Expected an RGB monitor frame");
  const histogram = Array<number>(16).fill(0);
  const totals = [0, 0, 0];
  let sum = 0;
  let shadows = 0;
  let highlights = 0;
  const pixels = width * height;
  const mean = (n: number) => Number((n / pixels).toFixed(2));
  for (let i = 0; i < data.length; i += channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    totals[0] += r;
    totals[1] += g;
    totals[2] += b;
    const y = (54 * r + 183 * g + 19 * b + 128) >> 8;
    sum += y;
    histogram[y >> 4]++;
    if (y <= 4) shadows++;
    if (y >= 251) highlights++;
  }
  return { meanRGB: totals.map(mean), meanLuma: mean(sum), histogram,
    shadowsPercent: mean(100 * shadows), highlightsPercent: mean(100 * highlights) };
}

export function reviewFrames(times: number[], end: number, fps: number) {
  if (!times.length || times.length > 12 || !(end > 0) ||
      times.some(t => !Number.isFinite(t) || t < 0 || t >= end))
    throw new HttpError(400, "Supply 1–12 times in the timeline interval [0, " + end + ")");
  // Select the frame containing the time. Render each image once in source order.
  const last = Math.max(0, toFrame(end, fps) - 1);
  const order = times.map(t => Math.min(last, Math.floor(t * fps + 1e-6)));
  return { order, frames: [...new Set(order)].sort((a, b) => a - b) };
}

export async function timelineReview(
  state: Studio, port: number, source: { locale: string; captions?: boolean; scopes?: boolean },
  times: number[], maxHeight: number,
) {
  const track = state.tracks[source.locale];
  if (!track?.video?.length) throw new HttpError(400, "Choose a language with a saved video timeline");
  const end = Math.max(track.pictureEnd, track.audioEnd);
  const fps = track.settings?.exportFps ?? track.settings?.fps ?? 30;
  const { order, frames } = reviewFrames(times, end, fps);
  const w = track.settings?.width ?? 1920;
  const h = track.settings?.height ?? 1080;
  const scale = Math.min(1, maxHeight / h, 1920 / w);
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  const hidden = track.videoTracks?.flatMap((lane, i) => lane.disabled ? [i] : []) ?? [];
  const captions = !!(track.captions && track.captionTrackVisible && source.captions !== false);
  const images = new Map<number, { data: string; scopes?: Awaited<ReturnType<typeof screenScopes>> }>();
  let size = 0;
  await sampleFrames(state, port, source.locale, {
    review: { frames, width, height }, start: 0, end,
    options: { fps, scale, hidden, captions, burn: captions },
  }, async (bytes, rate, index) => {
    if (rate !== fps || index !== frames[images.size] || bytes.length < 33 ||
        bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height)
      throw Error("Unexpected timeline frame");
    size += order.filter(f => f === index).length * bytes.length;
    if (size > limit) throw new HttpError(400, "Response too large. Request fewer or smaller frames.");
    images.set(index, { data: bytes.toString("base64"), scopes: source.scopes ? await screenScopes(bytes) : undefined });
  });
  if (images.size !== frames.length) throw Error("Incomplete timeline review");
  return {
    revision: state.revision, fps, width, height, times: order.map(frame => frame / fps),
    frames: order.map(frame => {
      const time = frame / fps;
      const clips = layersAt(track, time, fps, () => true).map(item => item.clip.id);
      const cue = captions ? track.cues.find(c => time >= c.start && time < c.end) : undefined;
      return { frame, time, clips, cue: cue && { line: cue.lineId, text: cue.text }, scopes: images.get(frame)!.scopes };
    }),
    blocks: order.map(frame => ({ type: "image", mimeType: "image/png", data: images.get(frame)!.data })),
  };
}
