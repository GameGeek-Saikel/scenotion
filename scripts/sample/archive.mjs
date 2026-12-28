// Render the editable project in independently verifiable sections. The final mux is lossless.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import ffprobe from "@ffprobe-installer/ffprobe";
import { session } from "./session.mjs";

const language = process.argv[2] ?? "zh-CN";
assert.ok(["zh-CN", "en-US"].includes(language));
const check = process.argv.includes("--check");
const uhd = process.argv.includes("--4k");
assert.ok(!(check && uhd), "Use either --4k or --check");
const fps = check ? 24 : uhd ? 60 : 120;
const scale = check ? .25 : uhd ? 1 : 2;
const width = scale * 3840;
const height = scale * 2160;
const code = language === "zh-CN" ? "ZH" : "EN";
const name = "Seed-Geometry-" + code + "-" + (check ? "Proof" : uhd ? "4K60" : "8K120");
const story = JSON.parse(await readFile("content/seed-geometry/story.json")).slice(0, check ? 2 : 24);
const duration = story.length * 9;
process.env.SCENOTION_SOFTWARE_CANVAS ??= "1";
const sha = text => createHash("sha256").update(text).digest("hex");
async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function inputs() {
  const names = ["package-lock.json", "scripts/sample/archive.mjs", "vite.config.ts"];
  for (const base of ["src", "editor", "server", "content"])
    for (const file of await readdir(base, { recursive: true }))
      if (/\.(ts|tsx|css|cliff|json|wav|m4a|mp4|png|svg)$/.test(file)) names.push(path.join(base, file));
  const lines = [];
  for (const file of names.sort()) lines.push(file + "|" + await digest(file));
  return sha(lines.join("\n"));
}

function probe(file) {
  return JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-count_packets", "-show_streams",
    "-show_format", "-show_chapters", "-of", "json", file], { windowsHide: true }));
}

function verifyVideo(info, seconds) {
  const video = info.streams.find(s => s.codec_type === "video");
  assert.equal(video.codec_name, "h264");
  assert.equal(video.pix_fmt, "yuv420p");
  assert.equal(video.width, width);
  assert.equal(video.height, height);
  assert.equal(video.avg_frame_rate, fps + "/1");
  assert.equal(video.color_primaries, "bt709");
  assert.equal(video.color_transfer, "iec61966-2-1");
  assert.equal(+video.nb_read_packets, seconds * fps);
  assert.equal(+video.duration, seconds);
  assert.equal(+video.start_time, 0);
}

function verifySound(info) {
  const audio = info.streams.find(s => s.codec_type === "audio");
  assert.equal(audio.codec_name, "aac");
  assert.equal(+audio.sample_rate, 48000);
  assert.equal(audio.channels, 2);
  assert.ok(Math.abs(+audio.duration - duration) <= 1024 / 48000);
}

const build = await inputs();
await session(async (call, client, root) => {
  const project = "seed-geometry";
  const { revision, data } = await call("project_context", { project, section: "preflight" });
  assert.equal(data.planned, 216);
  assert.ok(data.cuts.every(c => !c.lineWarnings && !c.overlappingCaptions.count && !c.sourceDeltaFrames &&
    !c.shotOffsets.count && !c.numberMismatches.count));
  assert.deepEqual(data.offline, []);
  assert.deepEqual(data.missing, []);
  // Linked covers render translated text but take their export options from the source design.
  const coverOptionsKey = data.cuts.find(cut => cut.locale === language)?.coverOptionsKey;
  assert.ok(coverOptionsKey, "No cover profile for " + language);
  const folder = path.join(root, "output");
  const key = sha(JSON.stringify({ revision, build, fps, scale, language }));
  const work = path.join(root, "checkpoints", key);
  await mkdir(work, { recursive: true });
  console.log("Archive", work);
  async function checkpoint(id, options) {
    const file = path.join(work, id + ".json");
    const saved = await readFile(file, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (saved) {
      const prior = JSON.parse(saved);
      assert.equal(prior.key, key);
      assert.deepEqual(prior.options, options);
      for (const { basename, hash } of prior.outputs) {
        assert.equal(path.basename(basename), basename);
        assert.equal(await digest(path.join(folder, basename)), hash, "Changed checkpoint " + basename);
      }
      console.log("Verified checkpoint", id);
      return prior;
    }
    const job = await call("render_video", { project, revision, language, name: name + "-" + id, draft: false, ...options });
    let last = 0;
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const preview = Date.now() - last > 30000;
      const state = await call("render_status", { id: job.id, preview });
      if (preview || state.status === "done" || state.status === "error") {
        console.log(new Date().toISOString(), name, id, state.status, state.time,
          "recoveries", state.recoveries, JSON.stringify(state.renderStats));
        last = Date.now();
      }
      if (state.preview)
        await writeFile(path.join(work, "preview.jpg"), Buffer.from(state.preview.split(",").at(-1), "base64"));
      if (state.status === "cancelled") throw Error("Render cancelled");
      if (state.status === "error") throw Error(state.error);
      if (state.status !== "done") continue;
      assert.deepEqual(state.warnings, []);
      const outputs = [];
      for (const [index, entry] of state.files.entries()) {
        assert.equal(path.resolve(path.dirname(entry)), folder);
        outputs.push({ basename: path.basename(entry), hash: await digest(entry) });
        if (entry.endsWith(".m4a")) verifySound(probe(entry));
        if (!entry.endsWith(".mp4")) continue;
        verifyVideo(probe(entry), options.range.end - options.range.start);
        const source = { kind: "render", job: state.id, index };
        let image;
        await call("review_media", { project, source, output: "frames", times: [4], height: 360 },
          content => { image = content[1]; });
        assert.equal(image.mimeType, "image/jpeg");
        await writeFile(path.join(work, id + ".jpg"), Buffer.from(image.data, "base64"));
      }
      const result = { id, key, options, outputs, recoveries: state.recoveries, elapsed: state.elapsed, stats: state.renderStats };
      await writeFile(file + ".tmp", JSON.stringify(result, null, 2));
      await rename(file + ".tmp", file);
      return result;
    }
  }

  const sound = await checkpoint("sound", { range: { start: 0, end: duration }, encoding: {
    video: false, audio: true, audioCodec: "aac", audioRate: 320, channels: 2, sampleRate: 48000,
    sidecar: "srt", burn: false, covers: true, coverOptions: { [coverOptionsKey]: { resolution: check ? "1080p" : uhd ? "4k" : "8k" } },
  } });
  const sourceFile = (part, ext) => path.join(folder, part.outputs.find(o => o.basename.endsWith(ext)).basename);
  const audio = sourceFile(sound, ".m4a");
  verifySound(probe(audio));
  await copyFile(sourceFile(sound, ".srt"), path.join(work, name + ".srt"));
  const cover = sourceFile(sound, ".png");
  const header = await readFile(cover);
  const coverSize = check ? [1920,1080] : [width,height];
  assert.deepEqual([header.readUInt32BE(16), header.readUInt32BE(20)], coverSize);
  await copyFile(cover, path.join(work, name + "-cover-" + coverSize.join("x") + ".png"));
  const chapters = [";FFMETADATA1"];
  const parts = [];
  const concat = ["ffconcat version 1.0"];
  for (const [i, row] of story.entries()) {
    const start = i * 9;
    const end = start + 9;
    const part = await checkpoint(String(i + 1).padStart(2, "0"), { range: { start, end }, encoding: {
      video: true, audio: false, scale, fps, encoder: "cpu", codec: "h264", fastStart: false, sidecar: "off",
      covers: false, burn: true, tuning: { quality: 17, speed: "veryfast", keySeconds: 2 },
    } });
    const clip = sourceFile(part, ".mp4");
    verifyVideo(probe(clip), 9);
    const relative = path.relative(work, clip).replaceAll("\\", "/");
    assert.ok(!/['\r\n]/.test(relative));
    concat.push("file '" + relative + "'", "duration 9");
    const title = row[language === "zh-CN" ? 0 : 1].replace(/([\\;=#\n])/g, "\\$1");
    chapters.push("[CHAPTER]", "TIMEBASE=1/1000", "START=" + start*1000, "END=" + end*1000, "title=" + title);
    parts.push(part);
  }
  assert.equal(await inputs(), build, "Source files changed during the render");
  assert.equal((await call("project_context", { project })).revision, revision);
  await writeFile(path.join(work, "clips.txt"), concat.join("\n") + "\n");
  await writeFile(path.join(work, "chapters.txt"), chapters.join("\n") + "\n");
  const temporary = path.join(work, name + ".tmp.mp4");
  const target = path.join(work, name + ".mp4");
  execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-xerror", "-y", "-f", "concat", "-safe", "0",
    "-i", "clips.txt", "-i", audio, "-f", "ffmetadata", "-i", "chapters.txt", "-map", "0:v:0",
    "-map", "1:a:0", "-map_chapters", "2", "-c", "copy", "-movflags", "+faststart",
    "-metadata:s:a:0", "language=" + (language === "zh-CN" ? "zho" : "eng"),
    "-metadata", "title=" + (language === "zh-CN" ? "一粒种子的几何" : "Seed Geometry"),
    "-metadata", "comment=Scenotion 1.0.0 · CC0 1.0", temporary], { cwd: work, windowsHide: true });
  const info = probe(temporary);
  verifyVideo(info, duration);
  verifySound(info);
  assert.deepEqual(info.chapters.map(c => +c.start_time), story.map((_, i) => i * 9));
  assert.equal(+info.format.duration, duration);
  await rename(temporary, target);
  await writeFile(path.join(work, "archive.json"), JSON.stringify({
    name, revision, language, build, width, height, fps, duration, hash: await digest(target), parts, sound,
  }, null, 2));
  console.log("Verified", target, duration * fps, "frames");
}, "archive-" + name);
