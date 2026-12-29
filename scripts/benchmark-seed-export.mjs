import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startTestServer, testDirectory } from "./testServer.mjs";

// Sample the graded footage, the animated graph, the 3D scene and the diagram.
const startup = process.argv.includes("--startup");
const mixOnly = process.argv.includes("--mix");
if (startup) process.env.SCENOTION_EXPORT_TRACE = "1";
const yuv = process.argv.includes("--verify-yuv");
const verify = yuv || process.argv.includes("--verify");
const reel = process.argv.includes("--reel");
const args = process.argv.slice(2).filter(arg => !["--verify-yuv", "--verify", "--reel", "--startup", "--mix"].includes(arg));
const count = Number(args.shift() ?? (verify ? 2 : 12));
const starts = args.length ? args.map(Number) : reel ? Array.from({ length: 24 }, (_, i) => i * 9 + 3) : [3, 12, 30, 39];
assert.ok(Number.isInteger(count) && count > 0 && starts.every(s => s >= 0 && s + count / 60 <= 216));
const root = await testDirectory("seed-export");
const { server, origin, port } = await startTestServer(root, 5956);
const project = "seed-geometry";
async function api(route, body) {
  const res = await fetch(origin + "/__scenotion/narration/" + route + "?project=" + project,
    body && { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
function probeVideo(ffprobe, file, count, fps) {
  const { streams: [video] } = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,nb_frames,pix_fmt,codec_name,avg_frame_rate,duration,bit_rate,color_range,color_space,color_transfer,color_primaries",
    "-of", "json", file], { encoding: "utf8", windowsHide: true }));
  assert.deepEqual([video.width, video.height, +video.nb_frames, video.codec_name, video.pix_fmt, video.avg_frame_rate],
    [3840, 2160, count, "av1", "yuv420p", "60/1"]);
  assert.deepEqual([video.color_range, video.color_space, video.color_transfer, video.color_primaries],
    ["tv", "bt709", "iec61966-2-1", "bt709"]);
  return video;
}

async function compare(snapshot, base) {
  const { fps, language, scale, hidden, filter, retime, captions, burn } = base;
  const { openRenderBrowser } = await server.ssrLoadModule("/server/render.ts");
  const { renderPage, renderUrl } = await server.ssrLoadModule("/server/renderFrames.ts");
  const { PixelUnpacker } = await server.ssrLoadModule("/server/pixelDelta.ts");
  const { toFrame } = await server.ssrLoadModule("/src/narration/frames.ts");
  const { receiveFrame } = await server.ssrLoadModule("/server/frameTransport.ts");
  const { videoFilter } = await server.ssrLoadModule("/server/encoderArgs.ts");
  const { ffmpeg, ffprobe } = await server.ssrLoadModule("/server/media.ts");
  const managedOutput = { space: "srgb", range: "sdr" };
  // Vite's middleware uses a separate registry from the SSR renderer.
  server.middlewares.stack.unshift({
    route: "/__scenotion/narration/frame",
    handle(req, res) {
      receiveFrame(req).then(() => res.end(), error => res.writeHead(409).end(error.message));
    },
  });
  const rgb48 = { width: 3840, height: 2160 };
  const browser = await openRenderBrowser();
  const results = [];
  try {
    if (reel) {
      const { createVideoEncoder } = await server.ssrLoadModule("/server/videoExport.ts");
      const { createPassCache } = await server.ssrLoadModule("/server/passCache.ts");
      const frames = starts.flatMap(start => Array.from({ length: count }, (_, i) => toFrame(start, fps) + i));
      assert.ok(frames.every((f, i) => !i || f > frames[i - 1]));
      const request = {
        start: frames[0] / fps, end: (frames.at(-1) + 1) / fps,
        options: { fps, scale, hidden, filter, retime, captions, burn },
        compositeSequence: true, yuv420: rgb48, managedOutput, srgbComposition: true,
        gpuLayers: process.env.SCENOTION_GPU_LAYERS !== "0",
        review: { ...rgb48, frames },
      };
      const area = rgb48.width * rgb48.height;
      const cache = await createPassCache(path.join(root, "reel.mp4"), frames.length, area * 1.5, 512);
      try {
        for (const mode of ["compose", "replay"]) {
          const file = path.join(root, mode + ".mp4");
          const encoder = await createVideoEncoder(file, { ...base, managedOutput }, area, request);
          const unpacker = new PixelUnpacker(rgb48, 1.5);
          const shots = [];
          let seen = 0, bytes = 0, success = false, first, last, cacheMs = 0;
          const started = performance.now();
          let gpuCompositeFrames = 0, gpuPackedFrames = 0;
          const feed = async (packet, rate, frame, _preview, timing) => {
            if (timing?.gpuLayers) gpuCompositeFrames++;
            if (timing?.readback === "webgpu") gpuPackedFrames++;
            assert.equal(rate, fps);
            assert.equal(frame, frames[seen]);
            bytes += packet.length;
            if (mode === "compose") {
              const before = performance.now();
              await cache.add(packet, rate, frame);
              cacheMs += performance.now() - before;
            }
            await encoder.write(unpacker.decode(packet, frame), rate);
            last = performance.now();
            if (seen % count === 0) first = last;
            if (++seen % count === 0) {
              const shot = { start: starts[seen / count - 1], fps: count > 1 ? (count - 1) * 1000 / (last - first) : null };
              shots.push(shot);
              if (mode === "compose") console.log("Shot", shot);
            }
          };
          try {
            if (mode === "compose") {
              await renderPage(browser, renderUrl(port, snapshot, language, randomUUID(), false), request, feed, snapshot);
            } else await cache.replay(feed);
            assert.equal(seen, frames.length);
            success = true;
          } finally {
            await encoder.finish(success);
          }
          const ms = performance.now() - started;
          if (mode === "compose") {
            assert.equal(gpuPackedFrames, frames.length);
            if (request.gpuLayers && starts.includes(39)) assert.ok(gpuCompositeFrames >= count, "Graphics path did not run");
            console.log("WebGPU composition", gpuCompositeFrames, "of", frames.length, "frames");
          }
          probeVideo(ffprobe, file, seen, fps);
          const row = { mode, file, frames: seen, bytes, ms, fps: seen * 1000 / ms, cacheMs, gpuCompositeFrames, gpuPackedFrames, shots };
          console.log(mode, seen, "frames", ms, "ms", row.fps, "fps", cacheMs, "ms caching");
          results.push(row);
          await writeFile(path.join(root, "reel.json"), JSON.stringify(results, null, 2));
          if (mode === "compose") assert.ok(await cache.finish(), "Unable to replay all frames");
          execFileSync(ffmpeg, ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"], { windowsHide: true });
        }
      } finally {
        await cache.close();
      }
      return;
    }
    for (const start of starts) {
      // Each reference takes 47.5 MiB. Limit its lifetime to one short batch.
      for (let offset = 0; offset < count; offset += 4) {
        const first = toFrame(start, fps) + offset, length = Math.min(count - offset, 4);
        const reference = [];
        for (const srgbComposition of [false, true]) {
          const planar = yuv && srgbComposition;
          const unpacker = new PixelUnpacker(rgb48, planar ? 1.5 : 6);
          let seen = 0;
          await renderPage(browser, renderUrl(port, snapshot, language, randomUUID(), false), {
            start: first / fps, end: (first + length) / fps,
            options: { fps, scale, hidden, filter, retime, captions, burn },
            compositeSequence: true, managedOutput, ...(planar ? { yuv420: rgb48 } : { rgb48 }),
            srgbComposition: yuv || srgbComposition, gpuLayers: planar, gpuDelta: true,
          }, async (packet, rate, frame) => {
            assert.equal(rate, fps);
            assert.equal(frame, first + seen++);
            const pixels = unpacker.decode(packet, frame);
            assert.equal(pixels.length, rgb48.width * rgb48.height * (planar ? 1.5 : 6));
            // Delta decoding mutates the preceding frame.
            if (!srgbComposition) {
              reference.push(yuv ? execFileSync(ffmpeg, ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb48be",
                "-s", "3840x2160", "-i", "pipe:0", "-vf", videoFilter({ codec: "av1", scale: 1, managedOutput }),
                "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"], {
                input: pixels, maxBuffer: pixels.length, windowsHide: true,
              }) : Buffer.from(pixels));
              return;
            }
            const original = reference[frame - first];
            assert.equal(original.length, pixels.length);
            let peak = 0, absolute = 0, square = 0;
            for (let i = 0; i < pixels.length; i += yuv ? 1 : 2) {
              const error = Math.abs(yuv ? pixels[i] - original[i] : pixels.readUInt16BE(i) - original.readUInt16BE(i));
              absolute += error;
              square += error * error;
              peak = Math.max(peak, error);
            }
            const samples = pixels.length / (yuv ? 1 : 2), rms = Math.sqrt(square / samples);
            const row = { frame, peak, mae: absolute / samples, rms, psnrDb: rms ? 20 * Math.log10((yuv ? 255 : 65535) / rms) : "lossless" };
            console.log(yuv ? "YUV420P" : "RGB48", row);
            results.push(row);
          }, snapshot);
          assert.equal(seen, length);
        }
      }
    }
  } finally {
    await browser.close();
  }
  await writeFile(path.join(root, "verification.json"), JSON.stringify(results, null, 2));
  // Match the managed compositor's mean and RMS tolerances in test-gpu-layers.
  for (const row of results) assert.ok(yuv ? row.rms <= 0.6 && row.mae <= 0.3 :
    row.mae <= 16 && row.rms <= 32, JSON.stringify(row));
}

// Run in a fresh data directory so the complete mix cannot mask the first request.
async function compareMix(snapshot) {
  const { mix } = await server.ssrLoadModule("/server/storage.ts");
  const { ffmpeg } = await server.ssrLoadModule("/server/media.ts");
  const end = starts[0] + count / 60;
  const prefix = { end, directory: path.join(root, "partial") };
  async function timed(limit) {
    const start = performance.now();
    const file = await mix(snapshot, "zh-CN", false, limit);
    return { file, ms: Math.round(performance.now() - start) };
  }
  const partial = await timed(prefix);
  const full = await timed();
  const cached = await timed(prefix);
  assert.equal(cached.file, full.file);
  assert.equal(path.dirname(partial.file), prefix.directory, "Choose an out point before the last quarter");
  const pcm = file => execFileSync(ffmpeg, ["-v", "error", "-i", file, "-t", String(end),
    "-f", "s16le", "pipe:1"], { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const samples = pcm(partial.file);
  assert.equal(samples.length, Math.round(end * 48000) * 4);
  assert.ok(samples.equals(pcm(full.file)), "Mix differs before the selected out point");
  const result = { end, pcmBytes: samples.length, partial, full, cached };
  console.log(result);
  await writeFile(path.join(root, "mix.json"), JSON.stringify(result, null, 2));
}

async function benchmark(snapshot) {
  const { script, revision } = snapshot;
  assert.equal(script.video.length, 33);
  const results = [];
  const fps = 60;
  const base = {
    exportMode: "advanced", manualEncoder: true, name: "Seed", language: "zh-CN", folder: "", individual: false,
    video: true, container: "mp4", codec: "av1", encoder: "svt", scale: 1, fps, bitrate: 60000,
    tuning: { rateControl: "vbr", bitDepth: 8, speed: "8", tune: "vq" },
    filter: "bicubic", retime: "flow", fastStart: true, hidden: [], muted: [], captions: true, burn: true,
    scenes: [], sidecar: "off", audio: true, audioCodec: "aac", audioRate: 320, sampleRate: 48000, channels: 2,
  };
  if (mixOnly) return compareMix(snapshot);
  if (verify || reel) return compare(snapshot, base);
  const { ffmpeg, ffprobe } = await server.ssrLoadModule("/server/media.ts");
  const probeStart = performance.now();
  await api("hardware");
  const hardwareMs = Math.round(performance.now() - probeStart);
  if (startup) console.log("Hardware outside queue (ms)", hardwareMs);
  const cases = starts.map(start => ({ start, count }));
  if (process.env.SCENOTION_SEED_LONG === "1") cases.push({ start: 3, count: 60 });
  for (const { start, count } of cases) {
    const options = { ...base, name: "Seed-" + start + "-" + count, range: { start, end: start + count / fps } };
    const { id } = await api("queue", { action: "add", revision, options });
    console.log("Start", start, "s", count, "frames");
    const clicked = performance.now();
    await api("queue", { action: "run", id });
    const runRequestMs = Math.round(performance.now() - clicked);
    let seen = 0;
    const ticks = [];
    const started = performance.now();
    for (;;) {
      await delay(200);
      const job = (await api("queue")).find(j => j.id === id);
      const stats = job.renderStats;
      if (stats && stats.frames > seen) {
        seen = stats.frames;
        ticks.push({ ms: Math.round(performance.now() - started), ...stats });
        if (seen === 1 || seen === count || seen % 10 === 0) console.log("frame", seen, ticks.at(-1).ms, stats);
      }
      if (job.status !== "done") {
        assert.ok(["waiting", "running"].includes(job.status), job.error ?? job.status);
        assert.ok(performance.now() - started < 600000, "Render stalled");
        continue;
      }
      const file = job.files[0];
      assert.equal(stats.frames, count);
      if (process.env.SCENOTION_GPU_YUV === "1") assert.equal(stats.gpuYuvFrames, count, JSON.stringify(job.warnings));
      assert.match(job.videoEncoder, /libsvtav1/);
      const video = probeVideo(ffprobe, file, count, fps);
      execFileSync(ffmpeg, ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"], { windowsHide: true });
      const timings = job.timings;
      if (startup) console.log("Queue timings (ms)", { runRequestMs, timings });
      const row = { start, count, elapsed: job.elapsed, stats, video, file, warnings: job.warnings,
        recoveries: job.recoveries, ...(startup && { hardwareMs, runRequestMs, timings }), ticks };
      results.push(row);
      await writeFile(path.join(root, "results.json"), JSON.stringify({ options: base, results }, null, 2));
      console.log("Done", start, "s", job.elapsed, "ms", job.warnings);
      break;
    }
  }
}

try {
  await benchmark(await api("studio"));
} finally {
  await server.close();
}
