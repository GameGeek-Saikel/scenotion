import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { loadPreviewTools } from "./testServer.mjs";

// Use the four measured MOVs from benchmark-preview.mjs. Decode once, outside the timer.
const source = path.resolve(process.argv[2], "seed", "Cache", "Timeline");
const index = Number(process.argv[3] ?? 0);
assert.ok(Number.isInteger(index) && index >= 0);
const threads = Number(process.argv[4] ?? 0);
assert.ok(Number.isInteger(threads) && threads >= 0);
const { ffmpeg, ffprobe, intermediateArgs, vulkanArgs } = await loadPreviewTools();
const opts = { windowsHide: true, timeout: 120000 };
const run = (args) => execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-xerror", "-y", ...args], opts);
const probe = (file) =>
  JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_streams", "-of", "json", file], opts)).streams[0];
const clips = [];
for (const name of await fs.readdir(source)) {
  if (!/^[a-f0-9]+\.mov$/i.test(name)) continue;
  const file = path.join(source, name);
  const stat = await fs.stat(file);
  if (stat.size) clips.push({ file, time: stat.mtimeMs });
}
clips.sort((a, b) => a.time - b.time);
assert.equal(clips.length, 4);
const size = { width: 1920, height: 1080 };
const frames = 240;
console.log(execFileSync(ffmpeg, ["-version"], opts).toString().split("\n")[0]);
const root = await fs.mkdtemp(path.resolve(".cache", "prores-bench-"));
try {
  const raw = path.join(root, "seed.yuyv");
  const out = path.join(root, "test.mov");
  const handle = await fs.open(raw, "w");
  try {
    for (const { file } of clips) {
      const stream = probe(file);
      assert.deepEqual(
        [stream.width, stream.height, Number(stream.nb_frames), stream.r_frame_rate],
        [1920, 1080, 60, "30/1"],
      );
      execFileSync(
        ffmpeg,
        ["-v", "error", "-xerror", "-i", file, "-an", "-pix_fmt", "yuyv422", "-f", "rawvideo", "pipe:1"],
        { ...opts, stdio: ["ignore", handle.fd, "pipe"] },
      );
    }
  } finally {
    await handle.close();
  }
  assert.equal((await fs.stat(raw)).size, frames * 1920 * 1080 * 2);
  const input = ["-f", "rawvideo", "-pix_fmt", "yuyv422", "-s", "1920x1080", "-r", "30", "-i", raw];
  for (const format of ["prores-proxy", "prores-lt"]) {
    const totals = { cpu: 0, vulkan: 0 };
    for (const mode of ["cpu", "vulkan", "vulkan", "cpu"]) {
      const adapter = mode === "vulkan" ? index : undefined;
      const args = [...vulkanArgs(adapter), ...input, ...intermediateArgs(format, out, size, adapter, threads)];
      const start = performance.now();
      run(args);
      const seconds = (performance.now() - start) / 1000;
      const stream = probe(out);
      const encoder = stream.tags.encoder.split(" ").at(-1);
      assert.equal(encoder, mode === "cpu" ? "prores_ks" : "prores_ks_vulkan");
      assert.equal(stream.codec_name, "prores");
      assert.equal(stream.codec_tag_string, format === "prores-proxy" ? "apco" : "apcs");
      assert.equal(stream.pix_fmt, "yuv422p10le");
      assert.deepEqual([stream.width, stream.height, Number(stream.nb_frames)], [1920, 1080, frames]);
      run(["-i", out, "-f", "null", "-"]);
      totals[mode] += seconds;
      console.log(format, encoder, seconds.toFixed(3), "s", (frames / seconds).toFixed(1), "fps");
    }
    console.log(format, "mean s", totals.cpu / 2, totals.vulkan / 2, "GPU/CPU throughput", totals.cpu / totals.vulkan);
  }
} finally {
  await fs.rm(root, { force: true, recursive: true });
}
