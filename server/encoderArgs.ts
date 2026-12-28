import type { Encoding } from "../src/narration/delivery";
import { videoControls, type Capabilities } from "../src/narration/encoding.ts";
import { deviceArgs } from "./exportDevices.ts";

export function videoArgs(o: Encoding, caps: Capabilities, pass?: 1 | 2, pixels = 0) {
  const { codec, encoder, bitrate, tuning: t = {} } = o;
  const { nv, cpu, x, amf, qsv, speed, quality } = videoControls(o, caps);
  const plan = deviceArgs(encoder, codec, t.profile === "main10");
  const args = plan.encode;
  const mode = t.rateControl ?? "auto";
  const lossless = mode === "lossless";
  const q = String(t.quality ?? quality);
  const preset = t.speed ?? speed;
  const base = bitrate + "k";
  const limit = mode === "cbr" ? bitrate : t.maxBitrate;
  const target = mode === "cbr" || mode === "vbr" || (mode === "auto" && bitrate > 0);
  const avc = codec === "h264";
  const params: string[] = [];
  if (pass) {
    if (codec === "hevc") params.push("pass=" + pass, "stats=analysis.log");
    else args.push("-pass", String(pass), "-passlogfile", "analysis");
  }
  if (t.profile)
    args.push("-profile:v", amf && t.profile === "baseline" ? "constrained_baseline" : t.profile);
  if (t.bFrames !== undefined) args.push("-bf", String(t.bFrames));
  if (codec === "prores" && cpu) {
    if (!t.profile) args.push("-profile:v", "standard");
  } else if (codec === "webp") args.push("-quality", q, "-loop", "0");
  else if (codec === "gif") args.push("-loop", "0");
  else if (codec === "mjpeg" || codec === "mpeg2video") {
    if (cpu) args.push("-q:v", String(t.quality ?? 3));
  } else if (nv) {
    args.push("-preset", lossless && !caps.modern ? "lossless" : preset);
    if (caps.modern) args.push("-tune", lossless ? "lossless" : (t.tune ?? "hq"));
    if (mode === "cqp" || lossless) args.push("-rc", "constqp", "-qp", lossless ? "0" : q);
    else {
      args.push("-rc", mode === "cbr" ? "cbr" : "vbr");
      if (!target) args.push("-cq", q, "-b:v", "0");
    }
    if (t.multipass) {
      if (caps.modern) args.push("-multipass", t.multipass);
      else args.push("-2pass", t.multipass === "legacy" ? "1" : "0");
    }
    const sep = codec === "hevc" ? "_" : "-";
    if (t.aq) args.push("-spatial" + sep + "aq", "1", "-aq-strength", String(t.aqStrength ?? 8));
    if (t.temporalAQ) args.push("-temporal" + sep + "aq", "1");
    if (t.lookahead !== undefined) args.push("-rc-lookahead", String(t.lookahead));
  } else if (amf) {
    args.push("-quality", preset);
    if (!target) {
      args.push("-rc", "cqp", "-qp_i", q, "-qp_p", q);
      if (avc) args.push("-qp_b", q);
    } else args.push("-rc", mode === "cbr" ? "cbr" : "vbr_peak");
    if (t.aq) args.push("-vbaq", "1");
    if (t.lookahead)
      args.push("-preanalysis", "1", "-pa_lookahead_buffer_depth", String(t.lookahead));
  } else if (qsv) {
    args.push("-preset", preset);
    if (!target) args.push("-global_quality", q, "-flags:v", "+qscale");
    if (t.aq) args.push("-mbbrc", "1");
    if (t.lookahead)
      args.push(avc ? "-look_ahead" : "-extbrc", "1", "-look_ahead_depth", String(t.lookahead));
  } else if (encoder === "svt") {
    args.push("-preset", preset);
    if (!target) args.push(mode === "cqp" ? "-qp" : "-crf", q);
  } else if (cpu && x) {
    args.push("-preset", preset);
    if (t.tune) args.push("-tune", t.tune);
    if (mode === "cqp" || lossless) {
      if (avc) args.push("-qp", lossless ? "0" : q);
      else params.push(lossless ? "lossless=1" : "qp=" + q);
    } else if (!target) args.push("-crf", q);
    // x264 defaults to 1.5× CPU count frame threads. Each thread can hold a full
    // reference pyramid, which can exhaust memory before the first 8K packet.
    if (avc && pixels >= 7_000_000) args.push("-threads", pixels >= 16_000_000 ? "2" : "6");
    const lookahead = t.lookahead ?? (avc && pixels >= 16_000_000 ? 4 : undefined);
    if (lookahead !== undefined) params.push("rc-lookahead=" + lookahead);
    if (t.aq !== undefined) params.push("aq-mode=" + (t.aq ? "1" : "0"));
    if (t.aq) params.push("aq-strength=" + (t.aqStrength ?? 1));
    if (mode === "cbr") params.push(avc ? "nal-hrd=cbr" : "strict-cbr=1");
    if (params.length) args.push(avc ? "-x264-params" : "-x265-params", params.join(":"));
  } else if (cpu) {
    if (codec === "av1") args.push("-strict", "experimental", "-threads", "4");
    args.push("-cpu-used", preset);
    if (!target) args.push("-crf", q, "-b:v", "0");
    if (t.lookahead !== undefined) args.push("-lag-in-frames", String(t.lookahead));
    if (t.aq !== undefined) args.push("-aq-mode", t.aq ? "1" : "0");
  }
  if (target) args.push("-b:v", base);
  if (mode === "cbr") args.push("-minrate", base);
  if (limit && ["cbr", "vbr", "cqvbr"].includes(mode))
    args.push("-maxrate", limit + "k", "-bufsize", limit * 2 + "k");
  const pixel =
    codec === "prores"
      ? "yuv422p10le"
      : codec === "gif"
        ? "rgb8"
        : codec === "mjpeg"
          ? "yuvj420p"
          : t.profile === "main10"
            ? nv
              ? "p010le"
              : "yuv420p10le"
            : "yuv420p";
  if (!plan.upload) args.push("-pix_fmt", pixel);
  args.push(...outputColor(o).args);
  return plan;
}

// Managed frames already contain target RGB. Only apply the RGB to YUV matrix.
function managedColor({space, range}: NonNullable<Encoding["managedOutput"]>) {
  const wide = space === "rec2020";
  const primaries = wide ? "bt2020" : space === "display-p3" ? "smpte432" :
    space === "dci-p3" ? "smpte431" : space === "adobe-rgb" ? "unknown" : "bt709";
  const transfer = range === "pq" ? "smpte2084" : range === "hlg" ? "arib-std-b67" :
    wide ? "bt2020-10" : space === "dci-p3" ? "smpte428" : space === "adobe-rgb" ? "unknown" :
    space === "rec709" ? "bt709" : "iec61966-2-1";
  return {
    // FFmpeg can take the tags from the filtered frames even with explicit output options.
    filter: ",scale=out_color_matrix=" + (wide ? "bt2020" : "bt709") + ":out_range=tv,format=yuv444p16le" +
      ",setparams=color_primaries=" + primaries + ":color_trc=" + transfer,
    args: ["-color_primaries", primaries, "-color_trc", transfer, "-colorspace", wide ? "bt2020nc" : "bt709", "-color_range", "tv"],
  };
}

export function outputColor({ codec, managedOutput }: Pick<Encoding, "codec" | "managedOutput">) {
  if (!managedOutput || ["gif", "webp", "mjpeg"].includes(codec))
    return { filter: "", args: [] as string[] };
  return managedColor(managedOutput);
}

export function videoFilter(o: Encoding) {
  const scale =
    o.outputFilter && o.outputFilter !== "native" && o.scale !== 1
      ? "scale=trunc(iw*" +
        o.scale +
        "):trunc(ih*" +
        o.scale +
        "):flags=" +
        o.outputFilter +
        ",setsar=1,"
      : "";
  return scale + "pad=ceil(iw/2)*2:ceil(ih/2)*2" + outputColor(o).filter;
}
