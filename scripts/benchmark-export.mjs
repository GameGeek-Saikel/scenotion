import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { startTestServer, testDirectory } from "./testServer.mjs";

// Use --mode legacy on a checkout predating exportMode. All modes use the same 8 Mbps target.
const { values } = parseArgs({
  options: {
    mode: { type: "string", default: "all" },
    only: { type: "string" },
    seconds: { type: "string", default: "4" },
    "4k": { type: "boolean" },
    "default-color": { type: "boolean" },
    "no-warmup": { type: "boolean" },
    "browser-only": { type: "boolean" },
    hybrid: { type: "boolean" },
    animated: { type: "boolean" },
    layers: { type: "boolean" },
    canvas: { type: "boolean" },
    "force-composition": { type: "boolean" },
    "compare-composition": { type: "boolean" },
    runs: { type: "string", default: "1" },
  },
});
const { mode } = values;
const repetitions = Number(values.runs);
assert.ok(repetitions === 1 || (mode === "advanced" && [3, 5].includes(repetitions)),
  "Use --mode advanced with --runs 1, 3 or 5");
assert.ok(["all", "legacy", "simple", "cpu", "nvenc", "advanced"].includes(mode), "Invalid export mode");
if (values["browser-only"]) process.env.SCENOTION_NATIVE_TIMELINE = "0";
if (values["force-composition"] || values.canvas) process.env.SCENOTION_NATIVE_OVERLAY = "0";
if (values.canvas) {
  process.env.SCENOTION_GPU_LAYERS = "0";
  process.env.SCENOTION_GPU_DELTA = "0";
  process.env.SCENOTION_INPUT_DELTA = "0";
}
const browserOnly = process.env.SCENOTION_NATIVE_TIMELINE === "0";
const width = values["4k"] ? 3840 : 1920;
const height = values["4k"] ? 2160 : 1080;
const fps = 30;
const seconds = Number(values.seconds);
assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds <= 60, "Expected 1 to 60 seconds");
// Exercise the compositor for a quarter of the clip, or three quarters with two sources.
const animated = values.animated || values.layers;
const margin = Math.round(seconds * fps * (values.layers ? 1 : 3) / 8);
const inset = values.hybrid || animated ? { start: margin, end: seconds * fps - margin } : undefined;
const compare = values["compare-composition"];
if (compare) assert.ok(mode === "advanced" && inset && !browserOnly && !values["default-color"] &&
  process.env.SCENOTION_NATIVE_OVERLAY !== "0", "Use --compare-composition with an advanced sRGB inset test");
const steps = inset ? Math.floor((inset.end - inset.start - 1) / 2) : 0;
const offsetStep = animated ? 2 * Math.max(1, Math.floor(width * .06 / steps)) : 0;
const offsetAt = n => offsetStep * Math.max(0, Math.min(n - inset.start, inset.end - 1 - n));
const common = { rateControl: "vbr", maxBitrate: 12000, profile: "high", keySeconds: 2, bFrames: 3, aq: true };
const slow = { ...common, speed: "slow", tune: "film", lookahead: 32, aqStrength: 1 };
const codec = values.only === "svt-av1" ? "av1" : "h264";
const advanced = [
  ...(codec === "av1" ? [{ name: "svt-av1", encoder: "svt",
    tuning: { rateControl: "vbr", speed: "8", keySeconds: 2 } }] : []),
  { name: "x264-slow", encoder: "cpu", tuning: slow },
  { name: "nvenc-p6", encoder: "nvenc", tuning: {
    ...common, speed: "p6", tune: "hq", lookahead: 20, aqStrength: 8, temporalAQ: true, multipass: "fullres",
  } },
  { name: "x264-2pass", encoder: "cpu", tuning: { ...slow, multipass: "twopass" } },
].filter(job => !values.only || job.name === values.only);
assert.ok(advanced.length && (!values.only || mode === "advanced"),
  "--only requires --mode advanced and one of x264-slow, nvenc-p6, x264-2pass, svt-av1");
const root = await testDirectory("export-speed");
const { server, origin } = await startTestServer(root, 5833);
const base = origin + "/__scenotion/narration/";
async function api(route, data, method = "POST") {
  const res = await fetch(base + route + "?project=footage", data && {
    method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(data),
  });
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
try {
  const { ffmpeg, ffprobe, encoderBinary, checkNvencDriver } = await server.ssrLoadModule("/server/media.ts");
  const { encoderBackend, encoderChoices, tuningError, keyFrames } = await server.ssrLoadModule("/src/narration/encoding.ts");
  const { defaultManagement, outputProfile } = await server.ssrLoadModule("/src/narration/colorSpaces.ts");
  const source = path.join(root, "pattern.mp4");
  const size = width + "x" + height;
  execFileSync(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=" + size + ":rate=" + fps,
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", String(seconds),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-c:a", "aac", source,
  ], { windowsHide: true });
  const upload = await fetch(base + "footage?project=footage&name=pattern.mp4", {
    method: "POST", body: await readFile(source),
  });
  if (!upload.ok) throw Error(await upload.text());
  const { file } = await upload.json();
  // Import may transcode the upload. Compare against the same frames the renderer reads.
  const reference = path.join(root, "voiceover", "footage", file);
  let foreground = file;
  if (values.layers) {
    const source = path.join(root, "foreground.mp4");
    execFileSync(ffmpeg, [
      "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=" + size + ":rate=" + fps + ",negate,hflip",
      "-t", String(seconds), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", source,
    ], { windowsHide: true });
    const upload = await fetch(base + "footage?project=footage&name=foreground.mp4", {
      method: "POST", body: await readFile(source),
    });
    if (!upload.ok) throw Error(await upload.text());
    foreground = (await upload.json()).file;
    assert.notEqual(foreground, file);
  }
  const second = path.join(root, "voiceover", "footage", foreground);
  const { script, revision } = await api("studio");
  const clip = { source: file, lane: 0, in: 0, out: seconds, speed: 1 };
  Object.assign(script, {
    settings: {
      width, height, fps, exportFps: fps, quality: 1, languages: ["zh-CN"], background: "#161820",
      grid: false, guides: false, fit: "contain", filter: "bilinear", retime: "sample",
      channels: 2, sampleRate: 48000,
      management: values["default-color"] ? defaultManagement : { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
    },
    video: [{ ...clip, id: "picture", gap: 0 }],
    originals: [{ ...clip, id: "tone", videoId: "picture", start: 0 }],
    lines: [],
  });
  if (inset) {
    script.videoTracks = [{ name: "Base" }, { name: "Inset" }];
    script.video.push({
      ...clip, source: foreground, id: "inset", lane: 1, gap: inset.start / fps, in: inset.start / fps, out: inset.end / fps,
      transform: { zoom: 25, ...(values.layers && { opacity: 75 }) },
      ...(animated && { keys: { x: [...new Set([inset.start, inset.start + steps,
        inset.end - 1 - steps, inset.end - 1])].map(n => ({
          time: n / fps, value: 100 * offsetAt(n) / width, ease: "linear",
        })) } }),
    });
  }
  const saved = await api("studio", { script, revision }, "PUT");
  const { system, outputs } = await api("hardware");
  const devices = outputs.filter((device) => device.codecs[codec]);
  console.log(size, fps, seconds, system, devices.map((d) => d.name));
  console.log("Native timeline:", browserOnly ? "disabled" : "auto", "inset frames:", inset ?? "none");
  const encoders = new Set(devices.map((device) => encoderBackend(device.id)));
  if (mode === "cpu" || mode === "nvenc") assert.ok(encoders.has(mode), mode + " unavailable");
  let rawRequests, movieRequests, started, stages;
  server.httpServer.on("request", (req) => {
    if (!stages) return;
    const elapsed = Math.round(performance.now() - started);
    if (req.url?.startsWith("/__scenotion/narration/frames?")) {
      rawRequests++;
      stages.source ??= elapsed;
    }
    if (req.url === "/__scenotion/narration/frame") {
      stages.firstUpload ??= elapsed;
      stages.lastUpload = elapsed;
    }
    if (req.url?.startsWith("/__scenotion/narration/movie?")) movieRequests++;
  });
  const jobs = [];
  const skipped = [];
  async function render(name, encoder, simple, warmup = false, tuning) {
    rawRequests = movieRequests = 0;
    stages = {};
    started = performance.now();
    const options = {
      name, folder: "", language: "zh-CN", hidden: [], muted: [], captions: false, individual: false,
      scenes: [], covers: false, video: true, container: "mp4", codec, encoder, bitrate: 8000, fps,
      scale: 1, audio: true, audioCodec: "aac", audioRate: 192, sampleRate: 48000, channels: 2,
      burn: true, sidecar: "off", fastStart: true, keyInterval: 0, preset: simple ? "share" : "custom",
      exportMode: mode === "legacy" ? undefined : simple ? "simple" : "advanced",
      tuning,
      range: warmup ? { start: 0, end: 0.4 } : undefined,
    };
    if (tuning) {
      const choice = deviceFor(options);
      const reason = choice ? tuningError({ ...options, encoder: choice.device }, choice.caps) : "encoder unavailable";
      if (reason) {
        console.log("Skipping", name, reason);
        skipped.push({ name, reason });
        return;
      }
    }
    const { id } = await api("queue", { action: "add", options, revision: saved.revision });
    await api("queue", { action: "run", id });
    let lastProgress = Date.now();
    let nextLog = lastProgress + 30000;
    let progress = 0;
    for (;;) {
      await delay(200);
      const job = (await api("queue")).find((j) => j.id === id);
      if (job.status === "done") {
        console.log(name, job.videoEncoder, job.elapsed, "ms", job.renderStats, job.warnings, job.files);
        if (stages.firstUpload) console.log("Request offsets (ms)", stages);
        if (!warmup) jobs.push({ ...job, rawRequests, movieRequests, stages });
        return;
      }
      if (progress !== job.progress) {
        progress = job.progress;
        lastProgress = Date.now();
      }
      if (Date.now() >= nextLog) {
        console.log(name, job.stage, job.renderStats?.frames, "frames");
        nextLog += 30000;
      }
      assert.ok(Date.now() - lastProgress < 180000 && ["waiting", "running"].includes(job.status),
        job.error || job.status);
    }
  }
  if (!values["no-warmup"]) {
    const warmup = mode === "advanced" ? advanced[0] : undefined;
    await render("warmup", warmup?.encoder ?? (mode === "nvenc" ? "nvenc" : "cpu"), mode === "simple", true, warmup?.tuning);
  }
  if (mode === "advanced") {
    for (let rep = 0; rep < repetitions; rep++) {
      for (const { name, encoder, tuning } of advanced) {
        const original = process.env.SCENOTION_NATIVE_OVERLAY;
        try {
          // Alternate run order, sharing the same imported files and warm server.
          for (const native of (compare ? rep % 2 ? [false, true] : [true, false] : [true])) {
            if (compare) process.env.SCENOTION_NATIVE_OVERLAY = native ? "1" : "0";
            await render(name + (native ? "" : "-compositor"), encoder, false, false, tuning);
          }
        } finally {
          if (original === undefined) delete process.env.SCENOTION_NATIVE_OVERLAY;
          else process.env.SCENOTION_NATIVE_OVERLAY = original;
        }
      }
    }
  }
  for (const encoder of encoders)
    if (mode === "all" || mode === "legacy" || mode === encoder) await render(encoder, encoder, false);
  if (mode === "simple" || mode === "all") await render("share", "cpu", true);
  assert.ok(jobs.length, "No supported benchmark configurations");

  function deviceFor(options) {
    return encoderChoices(devices, options.container).find(d => d.encoder === options.encoder && d.codec === options.codec);
  }
  function verify(output) {
    const { streams } = JSON.parse(execFileSync(ffprobe, [
      "-v", "error", "-show_streams", "-of", "json", output,
    ], { windowsHide: true }));
    const [video, audio] = streams;
    assert.equal(video.codec_name, codec);
    assert.equal(video.width, width);
    assert.equal(video.height, height);
    assert.equal(video.avg_frame_rate, fps + "/1");
    assert.equal(Number(video.nb_frames), seconds * fps);
    assert.equal(audio.codec_name, "aac");
    assert.equal(audio.channels, 2);
    assert.equal(Number(audio.sample_rate), 48000);
    if (mode === "advanced") {
      assert.equal(video.profile, codec === "av1" ? "Main" : "High");
      assert.equal(video.color_space, "bt709");
    }
    for (const stream of streams) {
      assert.ok(Math.abs(Number(stream.start_time)) < 0.001);
      assert.ok(Math.abs(Number(stream.duration) - seconds) < 1 / fps);
    }
    execFileSync(ffmpeg, ["-v", "error", "-xerror", "-i", output, "-f", "null", "-"], { windowsHide: true });
    return { bitrate: Number(video.bit_rate), videoDuration: Number(video.duration), audioDuration: Number(audio.duration) };
  }
  function compareRgb(input, output) {
    // Account for differences in the YUV matrices signalled by the input and output streams.
    const comparison = spawnSync(ffmpeg, [
      "-nostdin", "-hide_banner", "-nostats", "-i", input, "-i", output, "-filter_complex",
      "[0:v]format=gbrp[ref];[1:v]format=gbrp[out];[out][ref]ssim=shortest=1", "-an", "-f", "null", "-",
    ], { windowsHide: true, encoding: "utf8" });
    assert.equal(comparison.status, 0, comparison.stderr);
    const ssim = Number(/SSIM .* All:([\d.]+)/.exec(comparison.stderr)?.[1]);
    assert.ok(Number.isFinite(ssim), "Missing SSIM measurement");
    return ssim;
  }
  // A whole-video SSIM can hide a missing inset. Check the center region on each side of both cuts.
  function sampleCuts(file, center) {
    const frames = [inset.start - 1, inset.start, inset.start + steps, inset.end - 1, inset.end];
    const select = frames.map(n => "eq(n," + n + ")").join("+");
    const filter = "select='" + select + "',setpts=N/(" + fps + "*TB)," +
      (center ? "crop=iw/4:ih/4:x='(iw-ow)/2+eq(n,2)*" + offsetAt(inset.start + steps) + "'," : "") +
      "scale=48:28:flags=area";
    const bytes = execFileSync(ffmpeg, [
      "-v", "error", "-i", file, "-an", "-vf", filter, "-frames:v", String(frames.length), "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ], { windowsHide: true });
    const size = 48 * 28 * 3;
    assert.equal(bytes.length, frames.length * size);
    return frames.map((_, i) => bytes.subarray(i * size, (i + 1) * size));
  }
  const baseSamples = inset && sampleCuts(reference, true);
  const insetSamples = inset && sampleCuts(second, false);
  function verifyCuts(output) {
    sampleCuts(output, true).forEach((actual, i) => {
      const distance = expected => actual.reduce((sum, n, j) => sum + Math.abs(n - expected[j]), 0);
      assert.equal(distance(insetSamples[i]) < distance(baseSamples[i]), i > 0 && i < 4,
        "Incorrect inset at cut sample " + i + " in " + output);
    });
  }
  for (const job of jobs) {
    const [output] = job.files;
    assert.equal(job.renderStats.frames, seconds * fps);
    if (compare) {
      const browser = job.options.name.endsWith("-compositor");
      const count = inset.end - inset.start;
      assert.deepEqual(job.warnings, []);
      assert.equal(job.renderStats.browserFrames ?? 0, browser ? count : 0);
      assert.equal(job.renderStats.nativeOverlayFrames ?? 0, browser ? 0 : count);
      if (!browser) {
        assert.equal(job.renderStats.bytesPerFrame, 0);
        assert.equal(job.renderStats.gpuReadbackBytes ?? 0, 0);
        assert.equal(job.rawRequests + job.movieRequests, 0);
        assert.equal(job.stages.firstUpload, undefined);
      }
    }
    if (job.options.exportMode === "advanced") assert.match(job.videoEncoder, /^FFmpeg/);
    const info = verify(output);
    if (inset) verifyCuts(output);
    const ssim = compareRgb(reference, output);
    if (!inset && !values["4k"] && !values["default-color"])
      assert.ok(ssim > 0.90, "Unexpected RGB difference. Check untagged SDR input and output color matrices.");
    job.measurement = { fps: seconds * fps * 1000 / job.elapsed, ...info, ssim };
    console.log("verified", job.options.name, job.measurement);
  }
  if (repetitions > 1) {
    const all = jobs.splice(0);
    for (const name of new Set(all.map(job => job.options.name))) {
      const samples = all.filter(job => job.options.name === name);
      if (!samples.length) continue;
      assert.equal(samples.length, repetitions);
      const median = samples.toSorted((a, b) => a.elapsed - b.elapsed)[Math.floor(repetitions / 2)];
      median.editorRuns = samples.map(({ elapsed, files, measurement, renderStats, warnings, stages }) =>
        ({ elapsed, files, measurement, renderStats, warnings, stages }));
      jobs.push(median);
    }
  }
  if (compare) {
    for (const job of jobs.filter(j => !j.options.name.endsWith("-compositor"))) {
      const control = jobs.find(j => j.options.name === job.options.name + "-compositor");
      const similarity = compareRgb(job.files[0], control.files[0]);
      assert.ok(similarity > .90, "Unexpected compositor difference");
      job.comparison = { control: control.id, editorMs: control.elapsed, rgbSSIM: similarity,
        reduction: 1 - job.elapsed / control.elapsed };
      console.log("Native overlay / browser compositor", job.comparison);
    }
  }
  const result = { mode, repetitions, browserOnly, inset, offsetStep, canvas: !!values.canvas, layers: !!values.layers,
    nativeOverlay: process.env.SCENOTION_NATIVE_OVERLAY !== "0", skipped, system, devices, width, height, fps, seconds, management: script.settings.management,
    reference, warmup: !values["no-warmup"], jobs };
  await writeFile(path.join(root, "timing.json"), JSON.stringify(result, null, 2));
  if (mode === "advanced") {
    // The CLI runs in a different module instance from the queue's hardware scanner.
    if (jobs.some(job => job.options.encoder === "nvenc")) await checkNvencDriver();
    const { videoArgs, videoFilter } = await server.ssrLoadModule("/server/encoderArgs.ts");
    const { av1Threads } = await server.ssrLoadModule("/server/av1.ts");
    const { containerArgs } = await server.ssrLoadModule("/server/videoExport.ts");
    const cwd = path.join(root, "cli");
    await mkdir(cwd);
    for (const job of jobs.filter(j => !j.options.name.endsWith("-compositor"))) {
      const device = deviceFor(job.options);
      const o = { ...job.options, encoder: device.device, managedOutput: outputProfile(script.settings.management) };
      const passes = o.tuning.multipass === "twopass" ? [1, 2] : [undefined];
      // Match the imported source, color matrix and tuning. The CLI bypasses the editor's floating-point compositor.
      const n = "round(t*" + fps + ")";
      const x = offsetStep ? "'(W-w)/2+" + offsetStep + "*max(0,min(" + n + "-" + inset.start +
        "," + (inset.end - 1) + "-" + n + "))'" : "(W-w)/2";
      const inputs = values.layers ? "[1:v]scale=iw/4:ih/4:flags=bilinear,format=yuva444p,colorchannelmixer=aa=0.75[small];[0:v]" :
        "split[base][fg];[fg]scale=iw/4:ih/4:flags=bilinear[small];[base]";
      const overlay = inset ? inputs + "[small]overlay=" + x + ":(H-h)/2:enable='between(" + n + "," +
        inset.start + "," + (inset.end - 1) + ")'," : "";
      const runs = [];
      for (let rep = 0; rep < Math.max(3, repetitions); rep++) {
        const output = path.join(cwd, o.name + "-" + rep + ".mp4");
        const timings = [];
        for (const pass of passes) {
          const plan = videoArgs(o, device.caps, pass, width * height,
            codec === "av1" ? av1Threads(width * height, false) : undefined);
          const binary = encoderBinary(plan.encode);
          const filter = overlay + "format=rgb48be," + videoFilter(o) + plan.upload;
          const args = [
            "-nostdin", "-v", "error", "-n", ...plan.init, "-i", reference,
            ...(values.layers ? ["-i", second, "-filter_complex", filter + "[v]", "-map", "[v]",
              ...(pass === 1 ? [] : ["-map", "0:a:0"])] : ["-vf", filter]),
            ...plan.encode, "-g", String(keyFrames(o, fps)),
            ...(pass === 1 ? ["-an", "-f", "null", "-"] : [
              "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-t", String(seconds), ...containerArgs(o), output,
            ]),
          ];
          const start = performance.now();
          execFileSync(binary, args, { windowsHide: true, env: plan.env, cwd, timeout: 1_800_000 });
          timings.push({ binary, args, ms: Math.round(performance.now() - start) });
        }
        const ms = timings.reduce((sum, t) => sum + t.ms, 0);
        runs.push({ output, ms, passes: timings, ...verify(output) });
        console.log("FFmpeg CLI", o.name, ms, "ms");
      }
      const median = runs.toSorted((a, b) => a.ms - b.ms)[Math.floor(runs.length / 2)];
      if (inset) verifyCuts(median.output);
      const betweenOutputsSSIM = compareRgb(job.files[0], median.output);
      job.cli = { runs, nativeMedianMs: median.ms, ratio: job.elapsed / median.ms, betweenOutputsSSIM };
      console.log("Editor / CLI", o.name, job.elapsed, median.ms, job.cli.ratio, "RGB SSIM", betweenOutputsSSIM);
      await writeFile(path.join(root, "timing.json"), JSON.stringify(result, null, 2));
    }
  }
  console.table(jobs.map(({ options, videoEncoder, elapsed, renderStats, cli }) => ({
    name: options.name, videoEncoder, editorMs: elapsed, nativeFrames: renderStats.nativeFrames ?? 0,
    browserFrames: renderStats.browserFrames, reusedFrames: renderStats.reusedFrames ?? 0,
    gpuLayers: renderStats.gpuCompositeFrames ?? 0, readbackMB: (renderStats.gpuReadbackBytes / 1e6 || 0).toFixed(2),
    nativeOverlays: renderStats.nativeOverlayFrames ?? 0, textureMB: (renderStats.textureUploadBytes / 1e6 || 0).toFixed(2),
    cliMedianMs: cli?.nativeMedianMs, ratio: cli?.ratio.toFixed(2),
  })));
} finally {
  await server.close();
}
