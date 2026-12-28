import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import ffprobe from "@ffprobe-installer/ffprobe";

// Check the delivered file, including frames after the last edit, without re-encoding it.
const [source, locale, mode] = process.argv.slice(2);
assert.ok(source?.endsWith(".mp4") && ["zh-CN", "en-US"].includes(locale),
  "Usage: node scripts/sample/verify.mjs <video.mp4> <zh-CN|en-US> [--check]");
const video = path.resolve(source);
const root = video.slice(0, -4);
const check = mode === "--check";
const script = JSON.parse(await readFile("content/narration/seed-geometry.json"));
const lines = script.lines.slice(0, check ? 2 : 24);
const duration = lines.length * 9;
const probe = JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-count_packets", "-show_streams",
  "-show_format", "-show_chapters", "-of", "json", video], { windowsHide: true }));
function only(kind) {
  const tracks = probe.streams.filter(s => s.codec_type === kind);
  assert.equal(tracks.length, 1);
  return tracks[0];
}
const picture = only("video");
const sound = only("audio");
const { width, height } = picture;
const fps = check ? 24 : width === 7680 ? 120 : 60;
assert.deepEqual([width, height], check ? [960, 540] : fps === 120 ? [7680, 4320] : [3840, 2160]);
assert.equal(picture.codec_name, "h264");
assert.equal(picture.pix_fmt, "yuv420p");
assert.equal(picture.avg_frame_rate, fps + "/1");
assert.equal(picture.r_frame_rate, picture.avg_frame_rate);
assert.equal(picture.color_range, "tv");
assert.equal(picture.color_space, "bt709");
assert.equal(picture.color_primaries, "bt709");
assert.equal(picture.color_transfer, "iec61966-2-1");
assert.equal(+picture.start_time, 0);
assert.equal(+picture.duration, duration);
assert.equal(+picture.nb_read_packets, fps * duration);
assert.equal(sound.codec_name, "aac");
assert.equal(sound.channels, 2);
assert.equal(+sound.sample_rate, 48000);
assert.equal(+sound.start_time, 0);
assert.ok(Math.abs(+sound.duration - duration) <= 1024 / 48000);
{
  assert.ok(locale === "zh-CN" ? ["chi", "zho"].includes(sound.tags.language) : sound.tags.language === "eng");
  const story = JSON.parse(await readFile("content/seed-geometry/story.json"));
  assert.deepEqual(probe.chapters.map(c => c.tags.title),
    story.slice(0, lines.length).map(row => row[locale === "zh-CN" ? 0 : 1]));
  assert.deepEqual(probe.chapters.map(c => +c.start_time), lines.map((_, i) => i * 9));
  assert.deepEqual(probe.chapters.map(c => +c.end_time), lines.map((_, i) => i * 9 + 9));
}

const size = check ? [1920, 1080] : [width, height];
const cover = root + "-cover-" + size.join("x") + ".png";
const header = await readFile(cover);
assert.equal(header.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
assert.deepEqual([header.readUInt32BE(16), header.readUInt32BE(20)], size);
execFileSync(ffmpeg, ["-v", "error", "-xerror", "-i", cover, "-frames:v", "1", "-f", "null", "-"],
  { windowsHide: true });
const subtitle = root + ".srt";
const cues = (await readFile(subtitle, "utf8")).trim().split(/\r?\n\r?\n/);
const timestamp = stamp => {
  assert.match(stamp, /^\d\d:\d\d:\d\d,\d\d\d$/);
  const [h, m, s, ms] = stamp.split(/[:,]/).map(Number);
  return ((h * 60 + m) * 60 + s) * 1000 + ms;
};
let last = 0;
const text = lines.map(() => "");
for (const [i, cue] of cues.entries()) {
  const [id, times, ...rows] = cue.split(/\r?\n/);
  assert.equal(+id, i + 1);
  const [start, end] = times.split(" --> ").map(timestamp);
  const shot = Math.floor(start / 9000);
  assert.ok(start >= last && end - start >= 800 && end <= Math.min(duration, 9 * (shot + 1)) * 1000, cue);
  assert.equal(start, text[shot] ? last : Math.round(lines[shot].start * 1000));
  assert.ok(rows.length > 0 && rows.length <= script.settings.linesPerCue);
  for (const row of rows) assert.ok(Array.from(row).length <= script.settings.maxChars);
  text[shot] += rows.join("").replace(/\s/g, "");
  last = end;
}
assert.deepEqual(text, lines.map(line => line.text[locale].replace(/\s/g, "")));

const decode = spawn(ffmpeg, ["-nostdin", "-hide_banner", "-xerror", "-nostats", "-stats_period", "30",
  "-progress", "pipe:1", "-threads", "3", "-filter_threads", "3", "-i", video, "-map", "0:v:0",
  "-vf", "scale=320:-2,blackdetect=d=0.25,freezedetect=n=-65dB:d=4",
  "-map", "0:a:0", "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { windowsHide: true });
let log = "";
decode.stderr.on("data", bytes => { log += bytes; });
decode.stdout.on("data", bytes => {
  const frames = /^frame=(\d+)/m.exec(bytes.toString())?.[1];
  if (frames) console.log("Decoded", frames, "/", duration * fps);
});
const status = await new Promise((resolve, reject) => {
  decode.once("error", reject);
  decode.once("close", resolve);
});
assert.equal(status, 0, log.slice(-1200));
const measure = pattern => {
  const value = +pattern.exec(log)?.[1];
  assert.ok(Number.isFinite(value), "Missing measurement " + pattern);
  return value;
};
const frames = measure(/frame=\s*(\d+)/);
assert.equal(frames, fps * duration);
const lufs = measure(/\bI:\s*([-\d.]+) LUFS/);
const peak = measure(/\bPeak:\s*([-\d.]+) dBFS/);
const lra = measure(/\bLRA:\s*([-\d.]+) LU/);
assert.ok(check || Math.abs(lufs + 16) <= 1, "Review loudness " + lufs);
assert.ok(peak <= -1, "Review true peak " + peak);
const blacks = Array.from(log.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g),
  m => ({ start: +m[1], end: +m[2] }));
for (const interval of blacks) {
  assert.ok(!check && interval.start >= duration - 1 && interval.end >= duration - 1 / fps - .001,
    "Unexpected black interval " + JSON.stringify(interval));
}
const stills = Array.from(log.matchAll(/freeze_start:\s*([\d.]+)/g), m => +m[1]);
const hashes = {};
for (const file of [video, subtitle, cover]) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  hashes[path.basename(file)] = hash.digest("hex");
}
const result = { file: path.basename(video), locale, width, height, fps, duration, frames,
  chapters: probe.chapters.length, cues: cues.length, videoCodec: picture.codec_name, profile: picture.profile,
  color: [picture.color_range, picture.color_space, picture.color_primaries, picture.color_transfer],
  audioCodec: sound.codec_name, sampleRate: +sound.sample_rate, channels: sound.channels, bitrate: +sound.bit_rate,
  lufs, peak, lra, blacks, stills, hashes };
const folder = path.resolve(".cache/verified");
await mkdir(folder, { recursive: true });
await writeFile(path.join(folder, path.basename(root) + ".json"), JSON.stringify(result, null, 2) + "\n");
console.log(result);
