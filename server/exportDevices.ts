import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { videoCodecs, type VideoCodec } from "../src/narration/delivery.ts";
import { encoderName, type ExportDevice, type Capabilities } from "../src/narration/encoding.ts";
import { encoderBinary, ffmpeg, ffprobe } from "./media.ts";

const run = promisify(execFile);
const opts = { windowsHide: true, timeout: 10000 };
const sample = ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24", "-frames:v", "4"];
const sink = ["-f", "null", "-"];
const intelFormats: VideoCodec[] = ["h264", "hevc", "av1", "vp9", "mpeg2video", "mjpeg"];
const common: VideoCodec[] = ["h264", "hevc", "av1"];

export function deviceArgs(id: string, codec: VideoCodec, ten = false) {
  const [kind, index] = id.startsWith("GPU-") ? ["nvenc", "0"] : id.split(":");
  const name = encoderName(id, codec);
  const init: string[] = [];
  const encode = ["-c:v", name];
  let upload = "";
  if (kind === "nvenc") encode.push("-gpu", index);
  if (kind === "qsv" || kind === "amf" || kind === "vaapi") {
    const base =
      process.platform === "win32"
        ? "d3d11va=adapter:" + index
        : "vaapi=adapter:/dev/dri/renderD" + index;
    init.push("-init_hw_device", base);
    if (kind === "qsv") init.push("-init_hw_device", "qsv=qs@adapter");
    init.push("-filter_hw_device", kind === "qsv" ? "qs" : "adapter");
    upload = ",format=" + (ten ? "p010le" : "nv12") + ",hwupload=extra_hw_frames=64";
  }
  return {
    name,
    init,
    encode,
    upload,
    env: id.startsWith("GPU-") ? { ...process.env, CUDA_VISIBLE_DEVICES: id } : undefined,
  };
}

async function nvidiaDevices() {
  const devices: Omit<ExportDevice, "codecs">[] = [];
  const rows = await run(
    "nvidia-smi",
    ["--query-gpu=index,name,uuid,memory.total,display_active", "--format=csv,noheader,nounits"],
    {
      windowsHide: true,
      timeout: 5000,
    },
  ).then(
    (r) => r.stdout,
    () => "",
  );
  for (const line of rows.split(/\r?\n/)) {
    const [index, name, id, memory, active] = line.split(",").map((s) => s.trim());
    if (/^GPU-[a-f0-9-]{36}$/i.test(id) && name)
      devices.push({
        id,
        name: "GPU " + index + " · " + name,
        memoryMB: Number(memory) || undefined,
        displayActive: active === "Enabled",
      });
  }
  return devices;
}

export type Adapter = Omit<ExportDevice, "codecs"> & { formats: readonly VideoCodec[] };

export async function adapters() {
  const result: Adapter[] = [];
  const devices = await nvidiaDevices();
  for (const d of devices) result.push({ ...d, formats: common });
  if (process.platform === "win32") {
    let ordinal = 0;
    // D3D11 adapter indices, unlike WMI display order, also address FFmpeg's upload device.
    for (let i = 0; i < 32; i++) {
      const row = await run(
        ffmpeg,
        ["-hide_banner", "-v", "verbose", "-init_hw_device", "d3d11va=dx:" + i, ...sample, ...sink],
        opts,
      ).catch((e) => (/Using device /i.test(e.stderr) ? { stderr: e.stderr as string } : null));
      if (!row) break;
      const info = /Using device ([\da-f]+):[\da-f]+ \((.+)\)/i.exec(row.stderr);
      if (!info) break;
      const name = "GPU " + i + " · " + info[2];
      const vendor = info[1].toLowerCase();
      if (vendor === "8086") result.push({ id: "qsv:" + i, name, formats: intelFormats });
      if (vendor === "1002") result.push({ id: "amf:" + i, name, formats: common });
      if (vendor === "10de" && devices.length === 0)
        result.push({ id: "nvenc:" + ordinal++, name, formats: common });
    }
  } else if (process.platform === "linux") {
    for (const node of await readdir("/dev/dri").catch(() => [])) {
      if (!/^renderD\d+$/.test(node)) continue;
      const vendor = (
        await readFile("/sys/class/drm/" + node + "/device/vendor", "utf8").catch(() => "")
      ).trim();
      const index = node.slice(7);
      const name =
        (vendor === "0x8086" ? "Intel" : vendor === "0x1002" ? "AMD" : vendor) + " · " + node;
      if (vendor === "0x8086") result.push({ id: "qsv:" + index, name, formats: intelFormats });
      result.push({ id: "vaapi:" + index, name, formats: intelFormats });
    }
  } else if (process.platform === "darwin") {
    result.push({
      id: "videotoolbox:0",
      name: "Apple VideoToolbox",
      formats: ["h264", "hevc", "prores"],
    });
  }
  return result;
}

// Some drivers accept an encoder name but return no packets or downconvert to 8 bits.
async function av1Depth(id: string, software: string[], ten: boolean) {
  const plan = deviceArgs(id, "av1", ten);
  const format = !ten ? "yuv420p" : id === "cpu" || id === "svt" ? "yuv420p10le" : "p010le";
  try {
    const { stdout } = await run(encoderBinary(plan.encode), [
      "-nostdin", "-v", "error", ...plan.init, "-f", "lavfi", "-i",
      "testsrc2=size=640x360:rate=24,format=" + format, "-frames:v", "2",
      ...(plan.upload ? ["-vf", plan.upload.slice(1)] : []), ...plan.encode, ...software, "-f", "ivf", "pipe:1",
    ], { ...opts, env: plan.env, encoding: "buffer" });
    if (stdout.length <= 44 || stdout.toString("ascii", 8, 12) !== "AV01") return false;
    const probe = run(ffprobe, [
      "-v", "error", "-f", "ivf", "-select_streams", "v:0", "-count_packets",
      "-show_entries", "stream=pix_fmt,nb_read_packets", "-of", "json", "pipe:0",
    ], opts);
    probe.child.stdin?.on("error", () => {}).end(stdout);
    const stream = JSON.parse((await probe).stdout).streams?.[0];
    return stream?.pix_fmt === (ten ? "yuv420p10le" : "yuv420p") && Number(stream.nb_read_packets) === 2;
  } catch {
    return false;
  }
}

// Time the library selected by the installed FFmpeg build. Keep the sample in
// the hardware scan cache so an export never needs to recalibrate per clip.
async function svtCapabilities(): Promise<Capabilities> {
  const caps: Capabilities = { lookahead: false, aq: false };
  const check = async (params?: string, preset = "8") => {
    const result = await run(ffmpeg, [
      "-hide_banner", "-nostats", "-benchmark", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30",
      "-frames:v", params ? "2" : "24", "-c:v", "libsvtav1", "-preset", preset, "-crf", "32",
      ...(params ? ["-svtav1-params", params] : []), ...sink,
    ], opts).catch(() => undefined);
    const log = result?.stderr;
    if (!log || /error parsing|invalid parameter|unknown option|Svt\[error\]/i.test(log)) return;
    return log;
  };
  const sample = await check();
  const seconds = Number(/rtime=([\d.]+)s/.exec(sample ?? "")?.[1]);
  if (seconds > 0) caps.svtSample = {
    fps: Math.round(24 / seconds),
    simd: /asm level selected\s*:\s*(?:up to )?([\w.-]+)/i.exec(sample!)?.[1].toLowerCase(),
  };
  const lp = await check("lp=2");
  if (lp && /Level of Parallelism:\s*2\b/i.test(lp)) caps.svtParallelism = "level";
  else if (lp && /Number of logical cores available\s*:?\s*2\b/i.test(lp)) caps.svtParallelism = "threads";
  caps.svtTunes = [];
  for (const [index, tune] of ["vq", "psnr", "ssim"].entries()) {
    const log = await check("tune=" + index);
    if (log && new RegExp("/\\s*" + tune + "\\s*/", "i").test(log)) caps.svtTunes.push(tune);
  }
  const high = await check("lp=2", "12");
  const maximum = Number(/preset \/ tune \/ pred struct\s*:\s*(\d+)/i.exec(high ?? "")?.[1]);
  if (maximum >= 8 && maximum <= 12) caps.svtMaxPreset = maximum;
  return caps;
}

async function probeCodec(id: string, codec: VideoCodec): Promise<Capabilities | undefined> {
  const { name, init, encode, upload, env } = deviceArgs(id, codec);
  const nv = name.endsWith("_nvenc");
  const amf = name.endsWith("_amf");
  const cpu = id === "cpu";
  const software = cpu ? ["-threads", "4"] : [];
  if (id === "svt") software.push("-preset", "8", "-crf", "32");
  if (cpu && codec === "av1") software.push("-strict", "experimental", "-cpu-used", "8");
  if (cpu && codec === "hevc") software.push("-x265-params", "pools=1:frame-threads=1");
  const test = async (extra: string[] = [], ten = false) => {
    const pixel = ten
      ? cpu
        ? "yuv420p10le"
        : "p010le"
      : codec === "prores"
        ? "yuv422p10le"
        : codec === "mjpeg"
          ? "yuvj420p"
          : "yuv420p";
    const filter = ten ? deviceArgs(id, codec, true).upload : upload;
    return run(
      encoderBinary(encode),
      [
        "-v",
        "error",
        ...init,
        ...sample,
        "-vf",
        filter.slice(1) || "format=" + pixel,
        ...encode,
        ...software,
        ...extra,
        ...sink,
      ],
      { ...opts, env },
    ).then(
      () => true,
      () => false,
    );
  };
  if (!(codec === "av1" ? await av1Depth(id, software, false) : await test())) return;
  const caps: Capabilities = id === "svt" ? await svtCapabilities() : {};
  if (codec === "av1") caps.main10 = await av1Depth(id, software, true);
  if (id === "svt") return caps;
  if (!common.includes(codec) && codec !== "vp9") return caps;
  const avc = codec === "h264";
  const x = avc || codec === "hevc";
  if (codec === "hevc") caps.main10 = await test(["-profile:v", "main10"], true);
  caps.bFrames = x && (cpu || (await test(["-bf", "2"])));
  if (nv) {
    const sep = codec === "hevc" ? "_" : "-";
    const preset = ["-preset", "p5", "-multipass", "qres"];
    const lookahead = ["-rc-lookahead", "16"];
    const spatial = ["-spatial" + sep + "aq", "1"];
    // Probe common settings together. Isolate individual failures on older cards and builds.
    const combined = await test([...preset, ...lookahead, ...spatial]);
    caps.modern = combined || (await test(preset));
    caps.lookahead = combined || (await test(lookahead));
    caps.aq = combined || (await test(spatial));
    caps.temporalAQ = await test(["-temporal" + sep + "aq", "1"]);
    caps.lossless = await test(caps.modern ? ["-tune", "lossless"] : ["-preset", "lossless"]);
  } else if (amf) {
    caps.aq = await test([codec === "av1" ? "-aq_mode" : "-vbaq", "1"]);
    caps.lookahead = await test(["-preanalysis", "1", "-pa_lookahead_buffer_depth", "16"]);
  } else if (name.endsWith("_qsv") && x) {
    caps.aq = await test(["-mbbrc", "1", "-b:v", "2000k"]);
    caps.lookahead = await test([
      avc ? "-look_ahead" : "-extbrc",
      "1",
      "-look_ahead_depth",
      "16",
      "-b:v",
      "2000k",
    ]);
  } else if (cpu) {
    caps.lookahead = true;
    caps.aq = x || codec === "vp9" || (await test(["-aq-mode", "1"]));
  }
  return caps;
}

async function detect(candidates: Adapter[], compiled: Set<string>) {
  const result: ExportDevice[] = [];
  // Avoid exhausting the driver's concurrent session limit while probing a single card.
  for (const { id, name, formats, ...info } of candidates) {
    const codecs: ExportDevice["codecs"] = {};
    for (const codec of formats) {
      if (!compiled.has(deviceArgs(id, codec).name)) continue;
      const caps = await probeCodec(id, codec);
      if (caps) codecs[codec] = caps;
    }
    if (Object.keys(codecs).length) result.push({ id, name, codecs, ...info });
  }
  return result;
}

// Give the first FFmpeg process its own startup budget before timing individual codecs.
export async function compiledEncoders() {
  const { stdout } = await run(ffmpeg, ["-hide_banner", "-encoders"], { ...opts, timeout: 60_000 });
  return new Set(Array.from(stdout.matchAll(/^\s*V\S+\s+([\w-]+)/gm), (m) => m[1]));
}

export async function probeExportDevices(cards: Adapter[], compiled: Set<string>) {
  const software: Adapter[] = [
    { id: "cpu", name: "CPU", formats: videoCodecs },
    { id: "svt", name: "SVT-AV1", formats: ["av1"] },
  ];
  const results = await Promise.all([detect(software, compiled), detect(cards, compiled)]);
  return results.flat();
}
