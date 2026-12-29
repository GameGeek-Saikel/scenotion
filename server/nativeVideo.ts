import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { Encoding, FrameRequest, RenderJob } from "../src/narration/delivery";
import { isSrgbSdr } from "../src/narration/colorSpaces.ts";
import type { Studio, Timeline } from "../src/narration/timeline";
import { builtins, ids } from "../src/plugins/catalog.ts";
import { videoFilter } from "./encoderArgs.ts";
import { encoderBinary, ffmpeg, ffprobe, frameSyncArgs } from "./media.ts";
import { nativeTimeline } from "./nativeTimeline.ts";
import { overlayFilter, type NativeOverlay } from "./nativeOverlay.ts";
import { checkCancellation } from "./renderQueue.ts";
import { gopArgs, nativePlan, videoDestination } from "./videoExport.ts";
import { av1StreamMatches, svtOptionError } from "./av1.ts";

const execute = promisify(execFile);
type Yuv = "yuv420p" | "yuv420p10le";
type Source = { path: string; matrix: string; count: number; width: number; height: number; yuv?: Yuv };
type Sample = { source: Source; sourceStart: number };
export type NativeSpan = Sample & { start: number; end: number; overlay?: NativeOverlay; foreground?: Sample };
export type Span = NativeSpan | { start: number; end: number; source?: undefined };

// Validate presentation timestamps, including reordered B frames. Nominal frame rates
// alone cannot establish that a trimmed clip uses the same frames as the editor.
async function inspect(file: string, width: number, height: number, fps: number) {
  const { stdout } = await execute(ffprobe, [
    "-v", "error", "-select_streams", "v:0", "-show_entries",
    "stream=width,height,start_time,time_base,pix_fmt,field_order,sample_aspect_ratio,nb_frames,color_transfer,color_primaries,color_space,color_range:stream_side_data=rotation,side_data_type:packet=pts",
    "-of", "json", file,
  ], { windowsHide: true, timeout: 60000, maxBuffer: 32 * 1024 * 1024 });
  const { streams, packets } = JSON.parse(stdout);
  const stream = streams?.[0];
  if (stream?.width !== width || stream.height !== height || Number(stream.start_time) !== 0 ||
      !["progressive", undefined, "unknown"].includes(stream.field_order) ||
      !["1:1", "N/A", undefined].includes(stream.sample_aspect_ratio) ||
      stream.side_data_list?.length || !/^yuvj?4(20|22|44)p(10le|12le)?$/.test(stream.pix_fmt) ||
      ![undefined, "unknown", "bt709", "iec61966-2-1"].includes(stream.color_transfer) ||
      ![undefined, "unknown", "bt709"].includes(stream.color_primaries) ||
      ![undefined, "unknown", "bt709", "bt470bg", "smpte170m"].includes(stream.color_space) ||
      !packets?.length || Number(stream.nb_frames) !== packets.length) return;
  const [num, den] = stream.time_base.split("/").map(Number);
  const ticks = den / (num * fps);
  if (!Number.isFinite(ticks) || ticks < 1) return;
  const seen = new Uint8Array(packets.length);
  for (const { pts } of packets) {
    const index = Math.round(pts / ticks);
    if (!Number.isSafeInteger(pts) || index < 0 || index >= seen.length || seen[index] ||
        Math.abs(index * ticks - pts) > Math.min(0.50001, ticks * .2)) return;
    seen[index] = 1;
  }
  const yuv: Yuv | undefined = stream.color_range === "tv" && stream.color_space === "bt709" &&
    stream.color_primaries === "bt709" && stream.color_transfer === "iec61966-2-1" &&
    ["yuv420p", "yuv420p10le"].includes(stream.pix_fmt) ? stream.pix_fmt : undefined;
  return { count: packets.length as number, yuv };
}

export async function planNativeVideo(
  studio: Studio, track: Timeline, request: FrameRequest, o: Encoding, job: RenderJob,
): Promise<Span[] | undefined> {
  const settings = track.settings;
  const plugins = studio.plugins?.enabled;
  if (o.exportMode !== "advanced" || request.useStage || !settings || !plugins ||
      process.env.SCENOTION_NATIVE_TIMELINE === "0" || !request.options ||
      plugins.some(id => !builtins.some(plugin => plugin.id === id)) ||
      (plugins.includes(ids.color) && !request.managedOutput) ||
      !["h264", "hevc", "av1", "vp9", "prores"].includes(o.codec)) return;
  const planned = nativeTimeline(track, studio.videos, request, process.env.SCENOTION_NATIVE_OVERLAY !== "0");
  if (!planned) return;
  const { mediaFile } = await import("./storage.ts");
  const sources = new Map<string, Source | undefined>();
  const spans: Span[] = [];
  async function resolveSample({ file, sourceStart }: {file: string; sourceStart: number}, length: number) {
    if (!sources.has(file)) {
      const asset = studio.videos.find(a => a.file === file);
      if (!asset || !/^take-[a-f0-9-]+\.mp4$/.test(file)) return;
      const path = mediaFile(studio.script.project, asset);
      const info = await inspect(path, settings!.width, settings!.height, o.fps).catch(() => undefined);
      checkCancellation(job);
      const matrix = asset.colorMatrix === "bt709" ? "bt709" : "auto";
      sources.set(file, info ? { path, matrix, ...info, width: settings!.width, height: settings!.height } : undefined);
    }
    const source = sources.get(file);
    if (source && sourceStart >= 0 && sourceStart + length <= source.count) return { source, sourceStart };
  }
  for (const span of planned) {
    checkCancellation(job);
    const { start, end } = span;
    if (span.file && span.sourceStart !== undefined) {
      const base = await resolveSample(span, end - start);
      const foreground = span.foreground && await resolveSample(span.foreground, end - start);
      if (base && (!span.foreground || foreground)) {
        spans.push({ start, end, ...base, overlay: span.overlay, foreground });
        continue;
      }
    }
    const last = spans.at(-1);
    if (last && !last.source) last.end = end;
    else spans.push({ start, end });
  }
  return spans.some(span => span.source) ? spans : undefined;
}

function input(span: Sample, fps: number) {
  // Seek just before the requested frame so rounding to microseconds cannot discard it.
  return [...(span.sourceStart ? ["-ss", String((span.sourceStart - .25) / fps)] : []), "-i", span.source.path];
}

// The timeline planner has already excluded transforms, grades and non-sRGB working spaces.
// Keep the original chroma samples only when every cut has the exact destination format.
export function nativeYuvFormat(spans: NativeSpan[], o: Encoding): Yuv | undefined {
  if (!spans.length || !o.managedOutput || !isSrgbSdr(o.managedOutput) || o.scale !== 1 ||
      !["h264", "hevc", "av1", "vp9"].includes(o.codec)) return;
  const ten = o.codec === "av1" ? o.tuning?.bitDepth === 10 : o.tuning?.profile === "main10";
  const format = ten ? "yuv420p10le" : "yuv420p";
  if (spans.every(({ source, overlay }) =>
    !overlay && source.yuv === format && !(source.width % 2 || source.height % 2))) return format;
}

function decode(span: NativeSpan, managed: boolean, prefix = "pip", yuv?: Yuv, fps?: number) {
  // Match the layer decoder's swscale path. Direct YUV -> RGB48 and YUV ->
  // RGBA64 use different chroma reconstruction on some builds. Remove the
  // opaque alpha only after conversion, retaining every RGB sample.
  const format = yuv ? "format=" + yuv : managed
    ? "scale=in_color_matrix=" + span.source.matrix + ":out_range=full,format=rgba64le,format=rgb48be"
    : "format=rgba";
  const clock = fps ? "settb=AVTB,setpts=N/(" + fps + "*TB)" : "setpts=PTS-STARTPTS";
  return "trim=end_frame=" + (span.end - span.start) + "," + clock + ",setsar=1," + format +
    (span.overlay ? "," + overlayFilter(span.overlay, prefix, span.foreground && "[" + prefix + "top]") : "");
}

function nativeFilter(span: NativeSpan, index: number, prefix: string, managed: boolean, fps: number, yuv?: Yuv) {
  const inputs = input(span, fps);
  const top = span.foreground;
  let filter = "";
  if (top) {
    // Rebuild both clocks from the validated presentation order. Different
    // MP4 timescales must not make a framesync filter repeat a nearby sample.
    inputs.push("-threads", "2", ...input(top, fps));
    filter = "[" + (index + 1) + ":v:0]" + decode({ ...top, start: span.start, end: span.end },
      true, prefix, undefined, fps) + "[" + prefix + "top];";
  }
  filter += "[" + index + ":v:0]" + decode(span, managed, prefix, yuv, top && fps);
  return { inputs, filter };
}

/** Only composited frames enter pipe:0. Route the pipe by frame number so later
 * ranges don't retain copies of earlier frames while concat reads its inputs.
 */
export function timelineGraph(spans: Span[], o: Encoding, yuv?: Yuv) {
  const runs = spans.filter(span => !span.source);
  const inputs: string[] = [];
  const filters: string[] = [];
  let inputIndex = runs.length ? 1 : 0;
  let run = 0;
  if (runs.length > 1) {
    let cut = 0;
    const route = runs.slice(0, -1).map(span => {
      cut += span.end - span.start;
      return "+gte(n," + cut + ")";
    }).join("");
    filters.push("[0:v]select=n=" + runs.length + ":e='1" + route + "'" +
      runs.map((_, i) => "[b" + i + "]").join(""));
  }
  for (const [i, span] of spans.entries()) {
    if (span.source) {
      const part = nativeFilter(span, inputIndex, "pip" + i, !!o.managedOutput, o.fps, yuv);
      inputs.push("-threads", "2", ...part.inputs);
      filters.push(part.filter + "[v" + i + "]");
      inputIndex += span.foreground ? 2 : 1;
    } else {
      const label = runs.length === 1 ? "[0:v]" : "[b" + run++ + "]";
      filters.push(label + "setpts=PTS-STARTPTS,setsar=1[v" + i + "]");
    }
  }
  // A one-frame input has no PTS interval from which concat can infer its length.
  // Rebuild the clock after concatenation to preserve those cuts too.
  const chain = spans.map((_, i) => "[v" + i + "]").join("") + "concat=n=" + spans.length +
    ":v=1:a=0,setpts=N/(" + o.fps + "*TB),";
  return { inputs, filter: filters.join(";") + ";" + chain, frames: spans.at(-1)!.end - spans[0].start };
}

function monitor(child: ReturnType<typeof spawn>, job: RenderJob, svt = false) {
  let reason = "";
  let invalid = "";
  let active = Date.now();
  child.on("error", error => { reason = error.message; });
  child.stderr!.on("data", chunk => {
    if (svt) invalid ||= svtOptionError(reason + chunk);
    reason = (reason + chunk).slice(-1800);
  });
  child.stdout!.on("data", () => { active = Date.now(); });
  const timer = setInterval(() => {
    if (job.cancelRequested || Date.now() - active > 120000) {
      reason ||= "Native video process timed out";
      child.kill();
    }
  }, 250);
  return new Promise<string>(resolve => child.once("close", code => {
    clearInterval(timer);
    resolve(invalid || (code === 0 ? "" : reason || "Native video process failed"));
  }));
}

/** Read and encode straight cuts in one filter graph. Keep all output parameters
 * and the two-pass log in the same native plan as the browser frame pipe.
 */
export async function directVideo(
  file: string, spans: NativeSpan[], o: Encoding, pixels: number, job: RenderJob,
  progress: (frames: number, yuv?: Yuv) => void, pass?: 1 | 2,
) {
  const plan = await nativePlan(o, pixels, pass);
  const count = spans.at(-1)!.end - spans[0].start;
  const yuv = nativeYuvFormat(spans, o);
  const output = (yuv
    ? "setparams=range=limited:colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1"
    : videoFilter(o)) + plan.upload;
  const multi = (spans.length > 1 || spans[0].foreground) && timelineGraph(spans, o, yuv);
  const graph = multi
    ? ["-filter_complex", multi.filter + output + "[out]", "-map", "[out]"]
    : ["-map", "0:v:0", "-vf", decode(spans[0], !!o.managedOutput, "pip", yuv) + "," + output];
  checkCancellation(job);
  const child = spawn(encoderBinary(plan.encode), [
    "-nostdin", "-v", o.encoder === "svt" ? "warning" : "error", "-n", "-xerror", "-progress", "pipe:1", ...plan.init,
    ...(pixels > 7_000_000 ? ["-filter_threads", "4", "-filter_complex_threads", "4"] : []),
    ...(multi ? multi.inputs : input(spans[0], o.fps)),
    "-an", "-map_metadata", "-1", "-map_chapters", "-1", ...graph, "-r", String(o.fps),
    "-frames:v", String(count), ...plan.encode, ...gopArgs(o, o.fps), ...videoDestination(file, o, pass),
  ], { windowsHide: true, cwd: path.dirname(file), env: plan.env, stdio: ["ignore", "pipe", "pipe"] });
  const done = monitor(child, job, o.encoder === "svt");
  child.stdout.on("data", data => {
    const frame = /(?:^|\n)frame=(\d+)/.exec(data.toString());
    if (frame) progress(Math.min(count, Number(frame[1])), yuv);
  });
  const error = await done;
  checkCancellation(job);
  if (error) throw Error(error);
  if (pass !== 1) await verifyNativeVideo(file, o, count, spans[0].source);
  progress(count, yuv);
}

export async function verifyNativeVideo(
  file: string, o: Encoding, count: number, size: { width: number; height: number },
) {
  const indexed = o.container === "mp4" || o.container === "mov";
  const { stdout } = await execute(ffprobe, [
    "-v", "error", "-select_streams", "v:0", ...(indexed ? [] : ["-count_packets"]), "-show_entries",
    "stream=codec_name,width,height,nb_frames,nb_read_packets,start_time,pix_fmt,color_transfer,color_primaries,color_space,color_range:format=duration", "-of", "json", file,
  ], { windowsHide: true, timeout: 120000 });
  const { streams, format } = JSON.parse(stdout);
  const v = streams?.[0];
  const aligned = (value: number) => 2 * Math.ceil(Math.floor(value * o.scale) / 2);
  if (o.codec === "av1" && !av1StreamMatches(v, o))
    throw Error("AV1 output failed codec, bit depth or HDR verification");
  if (v?.codec_name !== o.codec || v.width !== aligned(size.width) || v.height !== aligned(size.height) ||
      Number(indexed ? v.nb_frames : v.nb_read_packets) !== count ||
      !(Math.abs(Number(v.start_time)) < .002) ||
      !(Math.abs(Number(format.duration) - count / o.fps) < .002))
    throw Error("Native video failed stream verification");
}

/** Supply full frames for a transparent run between composited ranges. */
export async function decodeNativeSpan(
  span: NativeSpan, fps: number, size: {width: number; height: number}, managed: boolean, job: RenderJob,
  receive: (pixels: Buffer, frame: number) => Promise<void>,
) {
  checkCancellation(job);
  const graph = span.foreground && nativeFilter(span, 0, "pip", managed, fps);
  const child = spawn(ffmpeg, [
    "-nostdin", "-v", "error", "-xerror",
    ...(graph ? [...graph.inputs, "-filter_complex", graph.filter + "[out]", "-map", "[out]"] :
      [...input(span, fps), "-map", "0:v:0", "-vf", decode(span, managed)]),
    "-an", ...await frameSyncArgs(), "-frames:v", String(span.end - span.start),
    "-f", "rawvideo", "pipe:1",
  ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const done = monitor(child, job);
  const pixels = Buffer.allocUnsafe(size.width * size.height * (managed ? 6 : 4));
  let frame = span.start;
  let offset = 0;
  try {
    for await (const data of child.stdout) {
      for (let i = 0; i < data.length;) {
        const n = data.copy(pixels, offset, i);
        i += n;
        offset += n;
        if (offset === pixels.length) {
          if (frame >= span.end) throw Error("Excess native frames");
          await receive(pixels, frame++);
          offset = 0;
        }
      }
    }
    const error = await done;
    checkCancellation(job);
    if (error || frame !== span.end || offset) throw Error(error || "Incomplete native frames");
  } finally {
    if (child.exitCode === null) child.kill();
    await done;
  }
}
