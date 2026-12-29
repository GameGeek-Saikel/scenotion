import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("native-timeline");
const { server, port } = await startTestServer(root, 5936);
try {
  const { ffmpeg, ffprobe, frameSyncArgs } = await server.ssrLoadModule("/server/media.ts");
  const { mediaRoot } = await server.ssrLoadModule("/server/storage.ts");
  const { renderFrames } = await server.ssrLoadModule("/server/renderFrames.ts");
  const { timelineGraph } = await server.ssrLoadModule("/server/nativeVideo.ts");
  const { createVideoEncoder } = await server.ssrLoadModule("/server/videoExport.ts");
  const { defaultTakeManifest } = await server.ssrLoadModule("/src/narration/model.ts");
  const { timeline } = await server.ssrLoadModule("/src/narration/timeline.ts");
  const { ids } = await server.ssrLoadModule("/src/plugins/catalog.ts");
  const project = "footage", locale = "zh-CN";
  const width = 320, height = 180, fps = 30;
  const pixels = width * height;
  const media = mediaRoot(project);
  await mkdir(media, { recursive: true });
  const sync = await frameSyncArgs();
  const exec = (file, args, input) => execFileSync(file, ["-v", "error", ...args], {
    input, windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024,
  });
  const probe = (file, entries) => JSON.parse(exec(ffprobe, [
    "-show_entries", entries, "-select_streams", "v:0", "-of", "json", file,
  ]));
  const mediaName = () => "take-" + randomUUID() + ".mp4";
  // Each frame has its own luma value. An off-by-one trim changes it by six levels.
  function fixture(reverse, variable = false) {
    const file = mediaName();
    const levels = Array.from({ length: fps }, (_, i) => 36 + 6 * (reverse ? fps - 1 - i : i));
    const input = Buffer.concat(levels.map(level => Buffer.alloc(pixels * 1.5, 128).fill(level, 0, pixels)));
    exec(ffmpeg, [
      "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", width + "x" + height, "-framerate", String(fps),
      "-i", "pipe:0", ...(variable ? ["-vf", "setpts='PTS+gte(N,7)'"] : []), ...sync,
      "-c:v", "libx264", "-crf", "12", "-g", "15", "-bf", "3", path.join(media, file),
    ], input);
    return { file, levels };
  }
  const a = fixture(false);
  const b = fixture(true);
  const vfr = fixture(false, true);
  const rotated = { file: mediaName() };
  const modern = sync.includes("-fps_mode");
  exec(ffmpeg, [
    ...(modern ? ["-display_rotation", "90"] : []), "-i", path.join(media, a.file), "-c", "copy",
    ...(!modern ? ["-metadata:s:v:0", "rotate=90"] : []), path.join(media, rotated.file),
  ]);
  const { packets } = probe(path.join(media, vfr.file), "packet=pts");
  const pts = packets.map(p => p.pts).sort((x, y) => x - y);
  assert.ok(pts.some((t, i) => i && t - pts[i - 1] !== pts[1] - pts[0]));
  const rotation = probe(path.join(media, rotated.file), "stream_side_data=rotation");
  assert.equal(Math.abs(rotation.streams[0].side_data_list[0].rotation), 90);

  const settings = {
    width, height, fps, exportFps: fps, quality: 1, background: "#000000",
    grid: false, guides: false, fit: "contain", filter: "bilinear", retime: "sample",
    channels: 2, sampleRate: 48000, management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
  };
  const options = {
    exportMode: "advanced", fps, scale: 1, video: true, codec: "h264", encoder: "cpu", container: "mp4",
    hidden: [], captions: false, burn: false, bitrate: 0, managedOutput: { space: "srgb", range: "sdr" },
    tuning: { profile: "main", speed: "slow", rateControl: "crf", quality: 14, bFrames: 0, keySeconds: 0.2 },
  };
  const clip = ({ file }, first, end) => ({
    id: randomUUID(), source: file, in: first / fps, out: end / fps, speed: 1,
  });
  let browserRequests = 0;
  async function noBrowser() {
    browserRequests++;
    throw Error("Compositor requested");
  }
  async function render(name, video, first, count) {
    const script = { project, version: 1, lines: [], video, settings };
    const track = timeline(script, defaultTakeManifest(project, locale));
    // Use nominal CFR metadata even for the VFR fixture. The actual packets must be checked.
    const videos = video.map(({ source: file }) => ({
      file, name: file, duration: 1, width, height, fps, audio: false,
    }));
    const studio = {
      script, videos, revision: "test", tracks: { [locale]: track }, plugins: { enabled: [ids.color, ids.hardware] },
    };
    const job = { id: randomUUID(), project, locale, warnings: [] };
    const target = path.join(root, name, "picture.mp4");
    await mkdir(path.dirname(target));
    const output = await renderFrames(noBrowser, port, job, studio, options, target, {
      options, start: first / fps, end: (first + count) / fps, managedOutput: options.managedOutput,
    }, false, () => {}, pixels, track);
    assert.equal(job.renderStats.nativeFrames, count);
    if (video.some(item => item.transform?.zoom === 50))
      assert.equal(job.renderStats.nativeOverlayFrames, Math.min(first + count, 20) - Math.max(8, first));
    assert.equal(job.renderStats.browserFrames ?? 0, 0);
    assert.deepEqual(job.warnings, []);
    return output;
  }
  function verify(file, expected) {
    const { streams: [stream], frames } = probe(file,
      "stream=codec_name,profile,has_b_frames,color_space,duration:frame=key_frame");
    assert.equal(stream.codec_name, "h264");
    assert.equal(stream.profile, "Main");
    assert.equal(stream.has_b_frames, 0);
    assert.equal(stream.color_space, "bt709");
    assert.ok(Math.abs(Number(stream.duration) - expected.length / fps) < 0.002);
    assert.equal(frames.length, expected.length);
    const keys = frames.flatMap((f, i) => f.key_frame ? [i] : []);
    assert.equal(keys[0], 0);
    keys.push(expected.length);
    assert.ok(keys.every((key, i) => !i || key - keys[i - 1] <= 6), "Expected a six-frame GOP");
    const y = exec(ffmpeg, ["-xerror", "-i", file, "-vf", "extractplanes=y", ...sync, "-f", "rawvideo", "pipe:1"]);
    assert.equal(y.length, expected.length * pixels);
    for (const [i, value] of expected.entries()) {
      const level = y[i * pixels + pixels / 2 + width / 2];
      assert.ok(Math.abs(level - value) <= 2, "Frame " + i + " expected luma " + value + ", got " + level);
    }
  }

  verify(await render("trim", [clip(a, 3, 27)], 4, 18), a.levels.slice(7, 25));
  verify(await render("cut", [clip(a, 5, 17), clip(b, 4, 19), clip(a, 19, 26)], 3, 28), [
    ...a.levels.slice(8, 17), ...b.levels.slice(4, 19), ...a.levels.slice(19, 23),
  ]);
  const moving = [clip(a, 0, 30), { ...clip(b, 4, 16), lane: 1, gap: 8 / fps,
    transform: { zoom: 50, opacity: 75 }, keys: { x: [
      { time: 4 / fps, value: 0, ease: "linear" }, { time: 16 / fps, value: 15, ease: "linear" },
    ] } }];
  const combined = a.levels.map((level, i) =>
    i >= 8 && i < 20 ? Math.round(level * .25 + b.levels[i - 4] * .75) : level);
  verify(await render("moving", moving, 0, 30), combined);
  verify(await render("partial", moving, 11, 6), combined.slice(11, 17));
  // A second file that fails the packet scan must not be repeated by framesync.
  await assert.rejects(render("invalid-inset", [moving[0], { ...moving[1], source: vfr.file }], 11, 6),
    /Compositor requested/);
  assert.equal(browserRequests, 1);
  browserRequests = 0;
  // Long edits use a bounded decoder pool instead of opening every input at once.
  const cuts = Array.from({ length: 9 }, (_, i) => i % 2 ? b : a);
  verify(await render("many-cuts", cuts.map((source, i) => clip(source, i, i + 2)), 0, 18),
    cuts.flatMap((source, i) => source.levels.slice(i, i + 2)));
  // The pipe contains four disjoint compositor runs. Single-frame cuts between
  // runs must survive concat even though their first and last PTS are equal.
  const source = fixture => ({ path: path.join(media, fixture.file), matrix: "auto", count: fps });
  const splice = timelineGraph([
    { start: 4, end: 6 },
    { start: 6, end: 7, source: source(a), sourceStart: 16 },
    { start: 7, end: 8 },
    { start: 8, end: 13, source: source(b), sourceStart: 22 },
    { start: 13, end: 16 },
    { start: 16, end: 17, source: source(a), sourceStart: 3 },
    { start: 17, end: 18 },
  ], options);
  const hybrid = path.join(root, "hybrid.mp4");
  const encoder = await createVideoEncoder(hybrid, options, pixels, { rgb48: { width, height } }, undefined, splice);
  const grays = [12, 209, 29, 199, 138, 249, 110];
  let success = false;
  try {
    for (const gray of grays) await encoder.write(Buffer.alloc(pixels * 6, gray), fps);
    success = true;
  } finally {
    await encoder.finish(success);
  }
  const levels = grays.map(gray => Math.round(16 + gray * 219 / 255));
  verify(hybrid, [
    levels[0], levels[1], a.levels[16], levels[2], ...b.levels.slice(22, 27),
    levels[3], levels[4], levels[5], a.levels[3], levels[6],
  ]);
  assert.equal(browserRequests, 0);
  for (const [name, source] of [["vfr", vfr], ["rotated", rotated]]) {
    await assert.rejects(render(name, [clip(source, 0, fps)], 0, fps), /Compositor requested/);
  }
  assert.equal(browserRequests, 2);
  console.log("Verified native trims, hybrid single-frame cuts, frame contents, H.264 controls and VFR/rotation fallback.");
} finally {
  await server.close();
}
