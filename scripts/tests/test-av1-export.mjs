import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import path from "node:path";
import { startTestServer, testDirectory } from "../testServer.mjs";

const bench = process.argv.includes("--benchmark");
const root = await testDirectory("av1-export");
const { server, port } = await startTestServer(root, 5964);
try {
  const load = name => server.ssrLoadModule("/" + name + ".ts");
  const { ffmpeg, ffprobe } = await load("server/media");
  const { softwareInfo, videoPlan } = await load("server/codecs");
  const { mediaRoot } = await load("server/storage");
  const { renderFrames } = await load("server/renderFrames");
  const { nativePlan, gopArgs, videoDestination } = await load("server/videoExport");
  const { av1Candidates, cpuCapacity } = await load("server/av1");
  const { defaultTakeManifest } = await load("src/narration/model");
  const { timeline } = await load("src/narration/timeline");
  const { ids } = await load("src/plugins/catalog");
  const { outputs } = await softwareInfo();
  const svt = outputs.find(d => d.id === "svt")?.codecs.av1;
  const aom = outputs.find(d => d.id === "cpu")?.codecs.av1;
  const exec = (binary, args) => execFileSync(binary, args, {
    windowsHide: true, timeout: 180000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  const project = "footage", locale = "zh-CN";
  const [width, height, frames] = bench ? [1920, 1080, 120] : [640, 360, 18];
  const fps = 30, duration = frames / fps, pixels = width * height;
  const media = mediaRoot(project);
  await mkdir(media, { recursive: true });
  const file = "take-" + randomUUID() + ".mp4";
  const input = path.join(media, file);
  exec(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=" + width + "x" + height + ":rate=30",
    "-frames:v", String(frames), "-vf",
    "format=yuv420p,setparams=range=limited:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-g", "60",
    "-color_range", "tv", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1", "-colorspace", "bt709", input,
  ]);
  const settings = {
    width, height, fps, exportFps: fps, quality: 1, background: "#000000", fit: "contain", filter: "bilinear",
    retime: "sample", channels: 2, sampleRate: 48000, codecs: { gpus: [], exportDecoder: "cpu" },
    management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
  };
  const options = {
    exportMode: "simple", fps, scale: 1, video: true, codec: "av1", encoder: "cpu", container: "mp4",
    hidden: [], captions: false, burn: false, bitrate: 8000, keyInterval: 60,
    managedOutput: { space: "srgb", range: "sdr" },
  };
  const asset = { file, name: file, duration, width, height, fps, audio: false, colorMatrix: "bt709",
    primaries: "bt709", transfer: "iec61966-2-1" };
  const clip = (start, end) => ({ id: randomUUID(), source: file, in: start, out: end, speed: 1 });
  const video = bench ? [clip(0, duration)] : [clip(0, duration / 2), clip(duration / 2, duration)];
  const script = { project, version: 1, lines: [], video, settings };
  const track = timeline(script, defaultTakeManifest(project, locale));
  const studio = { script, videos: [asset], revision: "test", tracks: { [locale]: track },
    plugins: { enabled: [ids.color, ids.hardware, ids.formats] } };
  const results = [];
  let decoding;
  const automatic = av1Candidates(options, outputs, pixels, [])[0];
  const probe = target => JSON.parse(exec(ffprobe, [
    "-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", target,
  ])).streams[0];
  assert.equal(probe(input).color_transfer, "iec61966-2-1");
  async function measure(name, o, reference = false, runs = 1) {
    const times = [];
    let output, encoder, format;
    const plan = await nativePlan(o, pixels);
    for (let i = 0; i < runs; i++) {
      const dir = path.join(root, name + "-" + i);
      await mkdir(dir);
      const target = path.join(dir, "video.mp4");
      const chosen = name === "automatic" ? options : o;
      const job = { id: randomUUID(), project, locale, warnings: [], options: chosen };
      const start = performance.now();
      if (reference) {
        exec(ffmpeg, ["-nostdin", "-v", "error", "-n", ...plan.init, "-i", input, "-an",
          "-frames:v", String(frames), ...plan.encode, ...gopArgs(o, fps), ...videoDestination(target, o)]);
        output = target;
      } else {
        output = await renderFrames(async () => { throw Error("Unexpected compositor"); },
          port, job, studio, chosen, target, { options: chosen, start: 0, end: duration,
            managedOutput: chosen.managedOutput }, false, () => {}, pixels, track);
      }
      times.push((performance.now() - start) / 1000);
      if (!reference) {
        assert.deepEqual(job.warnings, []);
        assert.equal(job.renderStats.nativeFrames, frames);
        assert.equal(job.renderStats.nativePixelFormat, o.tuning?.bitDepth === 10 ? undefined : "yuv420p");
        assert.equal(job.videoEncoder, "FFmpeg · " + plan.encode[1]);
        encoder = job.videoEncoder;
        format = job.renderStats.nativePixelFormat;
      }
    }
    const stream = probe(output);
    assert.equal(stream.codec_name, "av1");
    assert.equal(stream.pix_fmt, o.tuning?.bitDepth === 10 ? "yuv420p10le" : "yuv420p");
    assert.equal(stream.color_transfer, "iec61966-2-1");
    assert.equal(stream.color_space, "bt709");
    assert.equal(stream.color_range, "tv");
    assert.equal(Number(stream.nb_frames), frames);
    const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const seconds = median(times);
    const ssim = exec(ffmpeg, ["-v", "error", "-i", input, "-i", output,
      "-filter_complex", "[0:v][1:v]ssim=stats_file=-", "-f", "null", "-"]);
    const scores = [...ssim.matchAll(/All:([\d.]+)/g)].map(m => Number(m[1]));
    assert.equal(scores.length, frames);
    const mean = scores.reduce((a, b) => a + b, 0) / frames;
    assert.ok(mean > .94, "Unexpected SSIM " + mean);
    results.push({ name, times, seconds, fps: frames / seconds, mbps: Number(stream.bit_rate) / 1e6,
      ssim: mean, encoder, format, args: plan.encode });
    console.log(name, seconds.toFixed(3), "s", (frames / seconds).toFixed(1), "fps",
      stream.bit_rate, "bits/s", mean.toFixed(6), "SSIM");
    if (bench && name === "automatic") {
      const { decode } = await videoPlan({ input: output, inputCodec: "av1" });
      const samples = [];
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        exec(ffmpeg, ["-nostdin", "-v", "error", "-xerror", ...decode, "-i", output, "-an", "-f", "null", "-"]);
        samples.push((performance.now() - start) / 1000);
      }
      decoding = { decode, samples, fps: frames / median(samples) };
      console.log("CPU decoding", decode, decoding.fps.toFixed(1), "fps");
    }
  }
  if (automatic) {
    const runs = bench ? 5 : 1;
    await measure("automatic", automatic, false, runs);
    await measure("ffmpeg", automatic, true, runs);
    if (aom) await measure("aom4", { ...options, exportMode: "advanced", manualEncoder: true,
      tuning: { speed: "8", threads: 4 } });
    if (aom && bench) await measure("aomAdaptive", { ...options, exportMode: "advanced", manualEncoder: true,
      tuning: { speed: "8" } });
    if (svt?.main10 && !bench) await measure("svt10", { ...options, exportMode: "advanced", encoder: "svt",
      tuning: { speed: "8", bitDepth: 10, rateControl: "crf", quality: 25,
        ...(svt.svtParallelism === "level" && { parallelism: 2 }) } });
    if (svt && aom && !bench) {
      // Simulate a changed SVT build between the capabilities scan and the export.
      const maximum = svt.svtMaxPreset;
      const attempt = async (name, o) => {
        const dir = path.join(root, name);
        await mkdir(dir);
        const job = { id: randomUUID(), project, locale, warnings: [], options: o };
        const output = await renderFrames(async () => { throw Error("Unexpected compositor"); }, port, job, studio,
          o, path.join(dir, "output.mp4"), { options: o, start: 0, end: duration, managedOutput: o.managedOutput },
          false, () => {}, pixels, track);
        assert.equal(Number(probe(output).nb_frames), frames);
        return job;
      };
      try {
        svt.svtMaxPreset = 1;
        const fallback = await attempt("fallback", options);
        assert.match(fallback.videoEncoder, /libaom-av1/);
        assert.match(fallback.warnings.join(), /libsvtav1 → libaom-av1/);
        assert.equal(options.encoder, "cpu");
        await assert.rejects(attempt("explicit", { ...automatic, exportMode: "advanced", manualEncoder: true }),
          /Unsupported encoder setting: speed/);
      } finally {
        svt.svtMaxPreset = maximum;
      }
    }
    await writeFile(path.join(root, "results.json"), JSON.stringify({
      cpu: cpus()[0]?.model, capacity: cpuCapacity(), svt, width, height, fps, frames, results, decoding,
    }, null, 2));
  } else console.log("No software AV1 encoder available");
} finally {
  await server.close();
}
