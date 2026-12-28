import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";

export async function finish(call, id) {
  const started = Date.now();
  while (Date.now() - started < 300000) {
    const job = await call("render_status", { id });
    if (job.status === "cancelled") throw Error("Render cancelled");
    if (job.status === "error") throw Error(job.error);
    if (job.status === "done") return job.files;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Error("Acceptance render timed out");
}

// Apply each operation to a disposable copy and verify the saved result through MCP.
export async function exercise(call, tools, project, revision, movie) {
  const locale = "en-US";
  const inbox = process.env.SCENOTION_AI_INBOX;
  await mkdir(inbox, { recursive: true });
  const proof = path.join(inbox, "proof.mp4");
  await copyFile(movie, proof);
  execFileSync(ffmpeg.path, ["-v", "error", "-y", "-i", proof, "-frames:v", "1", path.join(inbox, "proof.png")],
    { windowsHide: true });
  await copyFile("content/seed-geometry/en-US/take-seed-0.wav", path.join(inbox, "voice.wav"));
  const covered = {};
  const inputs = name => tools.find(t => t.name === name).inputSchema.properties;
  const visit = (name, value) => {
    const list = covered[name] ??= [];
    if (!list.includes(value)) list.push(value);
  };
  const write = async (name, value) => {
    const result = await call(name, { project, revision, ...value });
    assert.ok(result.revision, name);
    revision = result.revision;
    return result;
  };
  const apply = async (name, edits, lang) => {
    const args = { edits, ...(lang && { locale: lang }) };
    const preview = await call(name, { project, revision, ...args });
    assert.equal(preview.preview, true);
    assert.equal(preview.revision, revision);
    await write(name, { ...args, preview: false });
    const check = await call("project_context", { project });
    assert.equal(check.revision, revision);
    for (const edit of edits) {
      visit(name, edit.op);
      if (edit.op === "motion") visit("motion", edit.action);
    }
  };
  for (const section of inputs("describe_schema").section.enum) {
    let offset = 0, text = "";
    do {
      const page = await call("describe_schema", { section, budget: 64000, offset });
      text += page.fragment ?? JSON.stringify(page.data);
      offset = page.next;
    } while (offset);
    assert.equal(typeof JSON.parse(text), "object");
    visit("describe_schema", section);
  }
  console.log("Contracts", covered.describe_schema.length);
  await apply("edit_timeline", [
    { op: "configure", value: { captions: { "zh-CN": true, "en-US": true }, narration: { "en-US": true },
      videoTracks: [{ name: "A" }, { name: "B" }] } },
    { op: "marker", time: .125, name: "Proof", duration: .1, notes: "Check foreground" },
    { op: "add", collection: "lines", value: { id: "voice", scene: "Phyllotaxis", start: 0, end: 5,
      workflow: "picture", text: { "zh-CN": "观察花盘。" } } },
  ]);
  const template = await call("video_translation", { project, locale });
  assert.match(template, /^CLIFF 1\.2\n/);
  const document = template.replace('source: "观察花盘。"\nstatus: initial',
    'format:: mf2\nsource: "观察花盘。"\ntarget: "Look into the heart of a {$plant}. Which curve does your eye follow first?"\nstatus: reviewed');
  assert.notEqual(template, document);
  const values = { plant: "sunflower" };
  await assert.rejects(call("video_translation", { project, revision, locale, document }), /Captions.*voice/);
  assert.equal((await call("video_translation", { project, revision, locale, document, values })).preview, true);
  await write("video_translation", { locale, document, values, preview: false });
  const reviewed = await call("video_translation", { project, locale });
  assert.match(reviewed, /heart of a sunflower.*\nstatus: reviewed/);
  for (const feature of ["1.2", "mf2", "missing-argument", "reviewed"]) visit("CLIFF", feature);
  for (const kind of inputs("generation_brief").kind.enum) {
    const brief = await call("generation_brief", { project, locale, kind, ...(kind === "speech" && { line: "voice" }) });
    assert.equal(brief.import.revision, revision);
    visit("generation_brief", kind);
  }
  const media = {};
  for (const [kind, filename, extra] of [
    ["video", "proof.mp4"], ["image", "proof.png", { duration: .5 }], ["cover", "proof.png"],
    ["storyboard", "proof.png"], ["audio", "voice.wav"], ["speech", "voice.wav", { line: "voice", locale }],
  ]) {
    media[kind] = await write("import_media", { kind, filename, ...extra });
    visit("import_media", kind);
  }
  await write("import_recording", { filename: "voice.wav", line: "voice", locale });
  const saved = await call("read_project", { project });
  assert.equal(saved.takes[locale].voice.takes.length, 2);
  assert.match(saved.script.lines[0].text[locale], /Which curve/);
  for (const format of inputs("export_captions").format.enum) {
    const subtitle = await call("export_captions", { project, locale, format });
    assert.match(subtitle, /sunflower/);
    if (format === "vtt") assert.match(subtitle, /WEBVTT/);
    visit("export_captions", format);
  }
  console.log("Imported", Object.keys(media));
  await apply("edit_storyboard", [
    { op: "write", field: "outline", text: "Inspect a cut", marker: 0 },
    { op: "soundtrack", file: media.audio.file },
    { op: "add", id: "a", duration: .5, visual: "A" }, { op: "add", id: "b", duration: 1, visual: "B" },
    { op: "update", id: "b", picture: media.video.file, marker: "auto", audio: media.audio.file,
      images: [{ file: media.storyboard.file, name: "proof.png" }] },
    { op: "move", id: "b", before: "a" },
  ]);
  assert.equal((await call("project_context", { project, section: "storyboard" })).data.shots[0].id, "b");
  await apply("edit_storyboard", [{ op: "remove", id: "a" }]);
  await apply("edit_cover", [
    { op: "configure", outputs: [{ w: 320, h: 180 }], format: "png" },
    { op: "background", color: "#091d1c" },
    { op: "add", value: { kind: "text", id: "label", text: "Proof" } },
    { op: "add", value: { kind: "image", id: "art", file: media.cover.file } },
    { op: "move", id: "art", before: "label" },
    { op: "update", id: "label", value: { text: "Sample" } },
  ]);
  await apply("edit_cover", [{ op: "link", follow: false }, { op: "remove", id: "label" }], locale);
  assert.equal((await call("project_context", { project, locale, section: "cover" })).data.linked, false);
  await apply("edit_cover", [{ op: "link", follow: true }], locale);
  const motion = { name: "Inspection", duration: 1, objects: { disk: { kind: "circle", radius: 100 } } };
  await apply("edit_timeline", [
    { op: "motion", id: "illustration", action: "create", value: motion },
    { op: "videoTransform", target: "master", value: { zoom: 95 } },
    { op: "videoTransform", target: 1, value: { opacity: 80 } },
    { op: "add", collection: "video", value: { id: "inset", lane: 1, source: media.image.file, in: 0, out: .4, speed: 1 } },
    { op: "update", collection: "video", id: "inset", value: {
      transform: { zoom: 45 }, grade: [{ name: "Warm", temperature: 2 }] } },
    { op: "move", id: "inset", at: .05 },
    { op: "split", id: "test", at: .25, right: "end" },
    { op: "transition", kind: "video", left: "test", right: "end",
      value: { preset: "scenotion.effects/dissolve", duration: .1 } },
  ]);
  await apply("edit_timeline", [{ op: "motion", action: "update", id: "illustration",
    value: { ...motion, duration: 2 } }]);
  const edited = await call("read_project", { project });
  assert.equal(edited.script.motionScenes.illustration.duration, 2);
  assert.equal(edited.script.videoMaster.zoom, 95);
  assert.equal(edited.script.videoTracks[1].transform.opacity, 80);
  assert.ok(edited.script.transitions.length);
  const copies = [{ op: "duplicate", at: 6, mode: "insert", prefix: "again", items: [
    { kind: "video", id: "test" }, { kind: "video", id: "end" }, { kind: "caption", id: "voice" },
  ] }];
  const check = await call("edit_timeline", { project, revision, locale, edits: copies });
  assert.deepEqual(check.changes.find(c => c.collection === "video").added.ids, ["again-1", "again-2"]);
  await apply("edit_timeline", copies, locale);
  const copied = await call("read_project", { project });
  assert.ok(copied.script.transitions.some(t => t.left === "again-1" && t.right === "again-2"));
  assert.equal(copied.script.lines.find(s => s.id === "again-3").translationStatus[locale], "reviewed");
  await assert.rejects(call("edit_timeline", { project, revision, locale, edits: copies }), /already exists/);
  await apply("edit_timeline", [{ op: "motion", action: "remove", id: "illustration" },
    { op: "remove", collection: "video", id: "inset", ripple: true }]);
  const job = await call("render_video", { project, revision, language: locale, draft: false, name: "Proof",
    range: { start: 0, end: .5 }, encoding: { encoder: "cpu", fps: 24, burn: true, sidecar: "srt", covers: true } });
  const files = await finish(call, job.id);
  const index = files.findIndex(file => file.endsWith(".mp4"));
  assert.ok(index >= 0 && files.some(file => file.endsWith(".png")) && files.some(file => file.endsWith(".srt")));
  const review = async (source, output, options = {}, type) => {
    const result = await call("review_media", { project, source, output, ...options }, blocks => {
      if (type) assert.equal(blocks[1]?.type, type);
    });
    visit("sources", source.kind);
    visit("review_media", output);
    return result;
  };
  const source = { kind: "render", job: job.id, index };
  assert.equal((await review(source, "reference")).streams.length, 2);
  assert.ok((await stat((await review(source, "proxy", { duration: .4 })).file)).size > 0);
  for (const kind of ["storyboard", "cover"])
    await review({ kind, file: media[kind].file }, "frames", {}, "image");
  await review({ kind: "asset", file: media.video.file }, "frames", { times: [0] }, "image");
  await review({ kind: "take", line: "voice", locale }, "audio", { duration: 1 }, "audio");
  const mix = await review({ kind: "mix", locale }, "analysis", { duration: 4 });
  assert.ok(mix.integratedLUFS < 0 && mix.integratedLUFS !== null);
  return covered;
}
