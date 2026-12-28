import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import ffprobe from "@ffprobe-installer/ffprobe";
import { session } from "../sample/session.mjs";
import { finish } from "../sample/exercise.mjs";

await session(async call => {
  const project = "seed-geometry";
  const initial = await call("read_project", { project });
  const edits = [
    { op: "marker", time: 0, name: "Start", notes: "Private note" },
    { op: "marker", time: 9, name: "Second", notes: "Internal" },
  ];
  const { revision } = await call("edit_timeline", { project, revision: initial.revision, edits, preview: false });
  const range = { start: 8.5, end: 10 };
  const render = (container, chapters, overrides) => call("render_video", {
    project, revision, language: "zh-CN", draft: false, range, name: "Chapter-" + container,
    encoding: { container, codec: "h264", encoder: "cpu", scale: .25, fps: 24, audioCodec: "aac",
      sidecar: "off", covers: false, burn: false, chapters, ...overrides },
  });
  await assert.rejects(render("gif", "markers"), /Chapters require/);
  await assert.rejects(render("mp4", "markers", { individual: true }), /Chapters require/);
  await assert.rejects(render("mkv", [{ time: 10, title: "Outside" }]), /No named chapter/);
  await assert.rejects(render("mp4", [{ time: 0, title: " " }]), /Invalid export setting/);
  const names = ["One = #1; test", "Two \\ B"];
  const custom = names.map((title, i) => ({ time: i * 9, title }));
  for (const [container, chapters, titles, extra] of [
    ["mp4", "storyboard", initial.script.storyboard.shots.slice(0, 2).map(s => s.scene), { embed: true }],
    ["mov", custom, names, { audio: false }],
    ["mkv", "markers", ["Start", "Second"], { embed: true }],
  ]) {
    const job = await render(container, chapters, extra);
    const files = await finish(call, job.id);
    const file = files.find(f => f.endsWith("." + container));
    assert.ok(file);
    const info = JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-of", "json",
      "-show_chapters", "-show_streams", file], { windowsHide: true }));
    assert.deepEqual(info.chapters.map(c => +c.start_time), [0, .5]);
    assert.deepEqual(info.chapters.map(c => +c.end_time), [.5, 1.5]);
    assert.deepEqual(info.chapters.map(c => c.tags.title), titles);
    assert.doesNotMatch(JSON.stringify(info), /Private note|Internal/);
    const kinds = info.streams.map(s => s.codec_type);
    assert.ok(kinds.includes("video"));
    assert.equal(kinds.includes("audio"), extra.audio !== false);
    assert.equal(kinds.includes("subtitle"), !!extra.embed);
    console.log("Chapters verified", container, titles);
  }
}, "chapter-test-" + Date.now());
