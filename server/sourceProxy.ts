import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { browserProxyAllowed, type SourceProxyPlan } from "../src/narration/sourceProxy.ts";
import type { Studio } from "../src/narration/timeline";
import { HttpError } from "./files.ts";
import { ffprobe } from "./media.ts";
import { cached, proxyName, proxySettings } from "./mediaCache.ts";
import { previewSize } from "./previewCodec.ts";
import { mediaFile, studio } from "./storage.ts";
import { proxyRoot } from "./timelineCache.ts";
import { createVideoEncoder } from "./videoExport.ts";

type Upload = {
  project: string;
  write(data: Buffer, offset: number, finish: boolean): Promise<void>;
  cancel(): Promise<void>;
};
const uploads = new Map<string, Upload>();
const run = promisify(execFile);

// Check the actual file, including referenced MP4s. The decoder checks every PTS before publication.
async function inspect(source: string, limit: number): Promise<SourceProxyPlan | undefined> {
  const { stdout } = await run(ffprobe, [
    "-v", "error", "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov", "-select_streams", "v",
    "-show_entries", "stream=codec_name,width,height,pix_fmt,start_time,duration,nb_frames,avg_frame_rate," +
      "r_frame_rate,field_order,sample_aspect_ratio,color_transfer,color_space,color_primaries,color_range:" +
      "stream_side_data=side_data_type", "-of", "json", source,
  ], { windowsHide: true, timeout: 15000 });
  const { streams } = JSON.parse(stdout);
  const v = streams?.[0];
  if (streams?.length !== 1 || !["h264", "hevc", "av1"].includes(v.codec_name) || v.pix_fmt !== "yuv420p" ||
      Number(v.start_time) !== 0 || v.side_data_list?.length || v.color_range === "pc" ||
      ![undefined, "unknown", "progressive"].includes(v.field_order) ||
      ![undefined, "N/A", "1:1"].includes(v.sample_aspect_ratio) ||
      ![undefined, "unknown", "bt709", "iec61966-2-1"].includes(v.color_transfer) ||
      ![undefined, "unknown", "bt709"].includes(v.color_primaries) ||
      ![undefined, "unknown", "bt709", "bt470bg", "smpte170m"].includes(v.color_space) ||
      !v.width || !v.height || v.width % 2 || v.height % 2 || v.width * v.height > 4096 * 2160 ||
      !v.avg_frame_rate || v.avg_frame_rate !== v.r_frame_rate) return;
  const [n, d] = v.avg_frame_rate.split("/").map(Number);
  const fps = n / d;
  const frames = Number(v.nb_frames);
  if (!(fps >= 1 && fps <= 120 && Number.isSafeInteger(frames) && frames > 0 &&
      Math.abs(Number(v.duration) * fps - frames) < 0.01)) return;
  const size = previewSize(v.width, v.height, limit);
  const bitrate = Math.min(60000000, Math.max(2500000, Math.round(size.width * size.height * fps * 0.28)));
  return { ...size, frames, fps, bitrate, matrix: v.color_space, token: randomUUID() };
}

export async function beginSourceProxy(state: Studio, file: string, height: number) {
  if (!browserProxyAllowed(state, file, height) || uploads.size >= 4) return {};
  const { project } = state.script;
  const original = state.videos.find(v => v.file === file)!;
  const source = mediaFile(project, original);
  const base = path.join(proxyRoot(project), file.slice(0, -4));
  const { codecs } = proxySettings(state);
  const output = proxyName(base, height, codecs, "h264") + ".mp4";
  const stat = await fs.stat(source);
  let offer!: (result: { plan?: SourceProxyPlan; cached?: boolean }) => void;
  const offered = new Promise<Parameters<typeof offer>[0]>(resolve => { offer = resolve; });
  // Share the same lock and atomic publication as native proxy generation.
  const job = cached(output, async temp => {
    const plan = await inspect(source, height);
    if (!plan || uploads.size >= 4) throw Error("Unsupported browser proxy source");
    // A working copy can lose the matrix tag retained by the project on import.
    const matrix = original.colorMatrix;
    if (matrix && ["bt709", "bt470bg", "smpte170m"].includes(matrix)) {
      if (plan.matrix && plan.matrix !== "unknown" && (plan.matrix === "bt709") !== (matrix === "bt709"))
        throw Error("Conflicting source color matrices");
      plan.matrix = matrix;
    }
    const { fps, frames, token } = plan;
    const encoder = await createVideoEncoder(temp, {
      video: true, codec: "h264", container: "mp4", encoder: "cpu", fps, scale: 1, bitrate: 0,
      audio: false, audioCodec: "aac", audioRate: 192, sampleRate: 48000, channels: 2, burn: false, sidecar: "off",
    }, plan.width * plan.height, { start: 0, webCodecs: { ...plan, codec: "h264", keyInterval: 12 } });
    const maximum = Math.ceil(plan.bitrate * frames / fps / 4) + 4 * 1024 * 1024;
    let size = 0;
    let submitted = 0;
    let writing = false;
    let cancelled = false;
    let complete!: () => void;
    const received = new Promise<void>(resolve => { complete = resolve; });
    function cancel() {
      cancelled = true;
      complete();
    }
    const timer = setTimeout(cancel, 30000);
    timer.unref();
    uploads.set(token, {
      project,
      async cancel() {
        cancel();
        await job.catch(() => {});
      },
      async write(data, offset, finish) {
        if (writing || cancelled || offset !== size || size + data.length > maximum || (!finish && !data.length))
          throw new HttpError(409, "Unexpected proxy upload");
        writing = true;
        timer.refresh();
        try {
          // Each batch contains length-prefixed Annex B access units. Share the render
          // muxer's backpressure, timeout and output validation without writing a second file.
          for (let i = 0; i < data.length;) {
            if (i + 4 > data.length || submitted >= frames) throw new HttpError(400, "Excess proxy frames");
            const length = data.readUInt32BE(i);
            i += 4;
            if (length < 4 || i + length > data.length || data[i] || data[i + 1] ||
                !(data[i + 2] === 1 || (!data[i + 2] && data[i + 3] === 1)))
              throw new HttpError(400, "Invalid AVC proxy packet");
            await encoder.write(data.subarray(i, i + length), fps);
            submitted++;
            i += length;
          }
          size += data.length;
        } catch (error) {
          cancelled = true;
          throw error;
        } finally {
          writing = false;
          if (finish || cancelled) {
            uploads.delete(token);
            complete();
          }
        }
        if (finish) await job;
      },
    });
    offer({ plan });
    try {
      await received;
      clearTimeout(timer);
      uploads.delete(token);
      const success = !cancelled && submitted === frames;
      await encoder.finish(success);
      if (!success) throw Error("Proxy upload aborted");
      const current = await studio(project);
      const asset = current.videos.find(v => v.file === file);
      const latest = await fs.stat(source);
      if (!asset || mediaFile(project, asset) !== source || latest.mtimeMs !== stat.mtimeMs ||
          latest.size !== stat.size || latest.ctimeMs !== stat.ctimeMs || !browserProxyAllowed(current, file, height) ||
          proxyName(base, height, proxySettings(current).codecs, "h264") + ".mp4" !== output)
        throw new HttpError(409, "Proxy source or settings changed");
    } finally {
      clearTimeout(timer);
      uploads.delete(token);
    }
  }, async mtime => mtime >= stat.mtimeMs);
  void job.then(() => offer({ cached: true }), () => offer({}));
  return offered;
}

export async function uploadSourceProxy(project: string, token: string, query: URLSearchParams, data: Buffer) {
  const session = uploads.get(token);
  if (!session || session.project !== project) throw new HttpError(409, "Inactive proxy upload");
  if (query.has("cancel")) return session.cancel();
  return session.write(data, Number(query.get("offset")), query.has("finish"));
}
