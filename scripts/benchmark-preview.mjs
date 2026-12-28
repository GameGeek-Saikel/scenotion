import { testDirectory, startTestServer } from "./testServer.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

// Work on a private copy. Pre-seed the lookup for unrelated keys so the real queue renders only the measured ranges.
assert.ok(process.argv[2], "Usage: node scripts/benchmark-preview.mjs <project> [format mode] [--full]");
const source = path.resolve(process.argv[2]);
const full = process.argv.includes("--full");
const [format, mode] = process.argv.slice(3).filter((arg) => arg !== "--full");
if (format) {
  const modes = {
    "dnxhr-lb": ["cpu", "webgpu"],
    "prores-proxy": ["cpu", "vulkan", "webgpu"],
    "prores-lt": ["cpu", "vulkan"],
  };
  assert.ok(Object.hasOwn(modes, format) && modes[format].includes(mode), "Unsupported format and encoder combination");
}
const root = await testDirectory("seed-speed");
const folder = path.join(root, "seed");
const cache = path.join(folder, "Cache", "Timeline");
await fs.mkdir(cache, { recursive: true });
await fs.mkdir(path.join(root, ".scenotion"));
for (const part of ["project.scenotion", "Media", "Assets"])
  await fs.cp(path.join(source, part), path.join(folder, part), { recursive: true });
const doc = JSON.parse(await fs.readFile(path.join(folder, "project.scenotion"), "utf8"));
const id = doc.id;
assert.ok(id);
if (mode === "vulkan") process.env.SCENOTION_INTRA = "0";
const proxyEncoder = mode === "cpu" ? "cpu" : "hardware";
if (format) {
  doc.script.settings.proxyFormat = format;
  doc.script.settings.codecs = { ...doc.script.settings.codecs, proxyEncoder };
  await fs.writeFile(path.join(folder, "project.scenotion"), JSON.stringify(doc));
}
await fs.writeFile(
  path.join(root, ".scenotion/library.json"),
  JSON.stringify({
    items: [{ id, folder, name: "Seed Geometry", kind: "project" }],
    grants: {},
    preferences: {
      root,
      autoMinutes: 5,
      keep: 20,
      cacheMB: 256,
      codecs: { proxyEncoder, importEncoder: "hardware", exportEncoder: "cpu", format: "av1" },
    },
  }),
);
const { server, origin } = await startTestServer(root, 5832);
const base = origin + "/__scenotion/narration/";
async function api(route, body) {
  const r = await fetch(
    base + route + "?project=" + id,
    body
      ? {
          method: "POST",
          headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
try {
  const state = await api("studio");
  const { ffprobe } = await server.ssrLoadModule("/server/media.ts");
  const { previewPlan } = await server.ssrLoadModule("/server/previewPlan.ts");
  const versions = {};
  for (const a of state.videos.filter((a) => !a.audioOnly && !a.offline)) {
    const s = await fs.stat(path.join(folder, "Media", a.file));
    versions[a.file] = s.size + "/" + s.mtimeMs;
  }
  const locale = "zh-CN";
  const plan = previewPlan(state, locale, versions);
  const starts = [0, 10, 28, 38];
  const measured = full ? plan.segments : plan.segments.filter((s) => starts.includes(s.first / plan.fps));
  assert.equal(measured.length, full ? 108 : 4);
  for (const s of plan.segments)
    if (!measured.includes(s))
      for (const ext of [".mp4", ".mov"]) await fs.writeFile(path.join(cache, s.key + ext), "");
  await fs.writeFile(path.join(root, "measured.json"), JSON.stringify(measured));
  const post = (command) => api("preview-cache", { command, locale, revision: state.revision, frame: 0, idle: true });
  const status = await post("status");
  assert.equal(status.keys.filter((k) => !k).length, measured.length);
  const hw = await api("hardware");
  console.log(
    plan.format,
    plan.width,
    plan.height,
    plan.fps,
    hw.devices.map((device) => device.name),
  );
  if (format) assert.equal(plan.format, format);
  let rawRequests = 0;
  const movieRequests = {};
  server.httpServer.on("request", (req) => {
    if (req.url?.startsWith("/__scenotion/narration/frames?")) rawRequests++;
    if (req.url?.startsWith("/__scenotion/narration/movie?")) {
      const key = req.headers["sec-fetch-dest"] || "unknown";
      movieRequests[key] = (movieRequests[key] || 0) + 1;
    }
  });
  const start = Date.now();
  let nextLog = Date.now() + 30000;
  let result = await post("start");
  while (result.running) {
    if (Date.now() - start > (full ? 1800000 : 300000)) throw Error("Timed out");
    await new Promise((r) => setTimeout(r, 800));
    result = await post("status");
    if (Date.now() > nextLog) {
      console.log(
        result.professionalEncoder,
        result.encoder,
        result.keys.filter(Boolean).length,
        "ready",
        Math.round((Date.now() - start) / 1000),
        "s",
      );
      nextLog = Date.now() + 30000;
    }
  }
  if (result.error) throw Error(result.error);
  assert.ok(result.keys.every(Boolean));
  const wallMs = Date.now() - start;
  console.log("status", result.professionalEncoder, result.encoder, result.speed, "wall", wallMs, result.metrics, {
    rawRequests,
    movieRequests,
  });
  await fs.writeFile(
    path.join(root, "timing.json"),
    JSON.stringify({ wallMs, rawRequests, movieRequests, ...result }, null, 2),
  );
  if (mode === "webgpu") {
    assert.equal(result.professionalEncoder, "WebGPU " + format);
    assert.equal(result.metrics.rawBytes, 0);
    assert.equal(rawRequests, 0);
    assert.equal(
      result.metrics.intraFrames,
      measured.reduce((n, s) => n + s.last - s.first, 0),
    );
  }
  for (const s of measured) {
    const times = [];
    for (const ext of plan.format === "h264" ? [".mp4"] : [".mp4", ".mov"]) {
      const file = path.join(cache, s.key + ext);
      const stat = await fs.stat(file);
      times.push(Math.round(stat.mtimeMs - start));
      const stream = JSON.parse(
        execFileSync(ffprobe, ["-v", "error", "-show_streams", "-of", "json", file], { windowsHide: true }),
      ).streams[0];
      assert.equal(+stream.nb_frames, s.last - s.first);
      assert.ok(Math.abs(Number(stream.start_time)) < 0.001, "nonzero start " + stream.start_time);
      assert.ok(
        Math.abs(Number(stream.duration) - (s.last - s.first) / plan.fps) < 0.005,
        "segment duration " + stream.duration,
      );
      assert.equal(stream.width, plan.width);
      assert.equal(stream.height, plan.height);
      if (ext === ".mov" && plan.format === "dnxhr-lb") assert.equal(stream.profile, "DNXHR LB");
      if (ext === ".mp4") assert.equal(stream.codec_name, "h264");
      if (ext === ".mov" && format?.startsWith("prores")) {
        assert.equal(stream.profile, format === "prores-proxy" ? "Proxy" : "LT");
        if (mode !== "webgpu")
          assert.equal(stream.tags.encoder.split(" ").at(-1), mode === "cpu" ? "prores_ks" : "prores_ks_vulkan");
      }
    }
    if (!full || s.first === 0 || s === measured.at(-1))
      console.log("segment", s.first / plan.fps, "mp4/mov ms", times);
  }
  console.log(
    "verified",
    measured.length,
    "segments",
    measured.reduce((n, s) => n + s.last - s.first, 0),
    "frames",
  );
} finally {
  await server.close();
}
