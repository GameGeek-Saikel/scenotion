import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { session } from "./session.mjs";
import { exercise, finish } from "./exercise.mjs";

// Use a scratch library for transcription and take edits. Never change the bundled master.
await session(async (call, client, root, origin) => {
  const project = "seed-geometry";
  console.log("Audit", root);
  const initial = await call("read_project", { project });
  await call("list_projects");
  const { tools } = await client.listTools();
  const report = { tools: tools.map(t => t.name), sections: {}, advice: [] };
  for (const { uri } of (await client.listResources()).resources) await client.readResource({ uri });
  for (const { name } of (await client.listPrompts()).prompts) {
    await client.getPrompt({ name, arguments: { brief: "Seed Geometry" } });
    await call("guide", { topic: name });
  }
  const schema = tools.find(t => t.name === "project_context").inputSchema.properties.section;
  for (const section of schema.enum) {
    const args = { project, section, budget: 64000 };
    const first = await call("project_context", args);
    let json = first.fragment ?? JSON.stringify(first.data);
    let page = first;
    while (page.next) {
      page = await call("project_context", { ...args, offset: page.next });
      assert.equal(page.revision, initial.revision);
      json += page.fragment;
    }
    const data = JSON.parse(json);
    report.sections[section] = Array.isArray(data) ? data.length : Object.keys(data);
    if (section === "preflight") {
      assert.ok(data.cuts.every(c => !c.shotOffsets.count && !c.numberMismatches.count));
      report.audit = data;
    }
  }
  const template = await call("video_translation", { project, locale: "en-US" });
  assert.match(template, /^CLIFF 1\.2\n/);
  const preview = await call("video_translation", { project, locale: "en-US", revision: initial.revision, document: template });
  assert.equal(preview.preview, true);
  assert.equal((await call("project_context", { project })).revision, initial.revision);
  const timeline = { kind: "timeline", locale: "zh-CN", revision: initial.revision, scopes: true };
  const frames = { project, source: timeline, output: "frames", height: 360 };
  await assert.rejects(call("review_media", { ...frames, source: { ...timeline, revision: "f".repeat(64) } }), /Stale revision/);
  await assert.rejects(call("review_media", { ...frames, times: [216] }), /timeline interval/);
  const times = [66.3, 1.5, 36, 117.2, 139, 181, 183, 66.3];
  let images = [];
  const monitor = await call("review_media", { ...frames, times }, content => { images = content.slice(1); });
  assert.equal(images.length, times.length);
  assert.equal(monitor.fps, initial.script.settings.exportFps);
  assert.deepEqual(monitor.times, times);
  assert.equal(monitor.frames[2].clips.length, 2);
  assert.deepEqual(images[0], images.at(-1));
  assert.ok(monitor.frames[1].cue?.text);
  for (const [i, image] of images.entries()) {
    assert.equal(image.mimeType, "image/png");
    const scopes = monitor.frames[i].scopes;
    assert.equal(scopes.histogram.reduce((a, b) => a + b), monitor.width * monitor.height);
    assert.ok(scopes.meanLuma > 0 && scopes.meanLuma < 255);
    await writeFile(root + "/timeline-" + i + ".png", Buffer.from(image.data, "base64"));
  }
  const clean = await call("review_media", { ...frames, source: { ...timeline, scopes: false, captions: false },
    start: 1.5 }, content => assert.notDeepEqual(content[1], images[1]));
  assert.equal(clean.frames[0].cue, undefined);
  assert.equal(clean.frames[0].scopes, undefined);
  report.timeline = monitor;
  report.mixes = {};
  for (const language of initial.script.settings.languages) {
    const source = { kind: "mix", locale: language };
    const { integratedLUFS, truePeakDb, duration } = await call("review_media", {
      project, source, output: "analysis", duration: 216,
    });
    assert.equal(duration, 216);
    assert.ok(Number.isFinite(integratedLUFS) && Number.isFinite(truePeakDb));
    assert.ok(truePeakDb <= 0);
    report.mixes[language] = { integratedLUFS, truePeakDb, duration };
  }
  for (const cut of report.audit.cuts) {
    assert.equal(cut.voiceOverruns.count, 0);
    assert.equal(cut.coverOptionsKey, report.audit.source);
    assert.equal(cut.readingPace.fastest.length, 3);
    assert.ok(cut.readingPace.fastest[0].perSecond >= cut.readingPace.average);
  }
  const allMixes = { kind: "mixes", revision: initial.revision };
  report.levels = await call("review_media", { project, source: allMixes, output: "analysis" });
  await assert.rejects(call("review_media", { project, source: allMixes, output: "analysis", duration: 2 }), /whole mixes/);
  const detailed = await call("review_media", { project, source: { ...allMixes, history: true }, output: "analysis" });
  report.history = {};
  for (const mix of report.levels.languages) {
    assert.equal(mix.history, undefined);
    assert.ok(Number.isFinite(mix.peakAt) && mix.peakAt >= 0 && mix.peakAt < 216);
    assert.ok(Number.isFinite(mix.loudestAt) && mix.loudestAt >= 0 && mix.loudestAt <= 215.6);
    const { history, ...compact } = detailed.languages.find(row => row.locale === mix.locale);
    assert.deepEqual(compact, mix);
    assert.ok(history.maxLUFS.length <= 128 && history.step * history.maxLUFS.length >= 216);
    assert.equal(Math.max(...history.maxLUFS.filter(n => n !== null)), mix.momentaryMaxLUFS);
    report.history[mix.locale] = history;
    assert.equal(mix.integratedLUFS, report.mixes[mix.locale].integratedLUFS);
    assert.equal(mix.truePeakDb, report.mixes[mix.locale].truePeakDb);
  }
  assert.ok(report.levels.spreadLU !== null && report.levels.spreadLU < 1);
  console.log("Mixes", report.mixes, "Spread", report.levels.spreadLU);
  const locale = "en-US";
  const line = initial.script.lines[0].id;
  const take = initial.takes[locale][line].takes[0];
  const modified = await call("edit_take", { project, locale, line, revision: initial.revision,
    takeId: take.id, fadeIn: .02, fadeOut: .05, gainDb: -1 });
  await assert.rejects(call("review_media", { project, source: allMixes, output: "analysis" }), /Stale revision/);
  const aligned = await call("align_caption", { project, locale, line, revision: modified.revision, start: .45 });
  assert.ok(Math.abs(aligned.tracks[locale].clips[0].start - .45) < .001);
  try {
    const transcribed = await call("transcribe_take", { project, locale, line, revision: aligned.revision });
    assert.equal(transcribed.original, initial.script.lines[0].text[locale]);
    assert.equal((await call("project_context", { project })).revision, aligned.revision);
    assert.equal(transcribed.preview, true);
    assert.equal(transcribed.revision, aligned.revision);
    assert.equal(transcribed.takeId, take.id);
    assert.ok(Array.isArray(transcribed.comparison.changes));
    assert.equal(typeof transcribed.comparison.numbersChanged, "boolean");
    const preview = async revision => fetch(origin + "/__scenotion/narration/recognize?" +
      new URLSearchParams({ project, locale, line, revision, preview: "true" }), {
      method: "POST", headers: { origin, "sec-fetch-site": "same-origin" },
    });
    assert.equal((await preview(initial.revision)).status, 409);
    const answer = await preview(aligned.revision);
    assert.equal(answer.status, 200);
    const review = await answer.json();
    assert.equal(review.takeId, take.id);
    assert.equal(review.original, transcribed.original);
    assert.equal(review.revision, aligned.revision);
    assert.ok(review.candidate && Array.isArray(review.comparison.changes));
    assert.equal((await call("project_context", { project })).revision, aligned.revision);
    report.comparison = transcribed.comparison;
    report.recognized = transcribed.candidate;
    report.original = transcribed.original;
  } catch (error) {
    if (!process.argv.includes("--allow-missing-speech")) throw error;
    report.advice.push(String(error));
  }
  const source = { kind: "take", locale, line };
  report.take = await call("review_media", { project, source, output: "analysis", duration: 4 });
  // Wait for a real frame so this exercises the transport, encoder cleanup and immediate reuse.
  const run = await call("render_video", {
    project, revision: (await call("project_context", { project })).revision,
    language: "zh-CN", draft: false, name: "Stop",
    range: { start: 0, end: 9 }, encoding: { scale: .25, fps: 60, audio: false, covers: false, sidecar: "off", encoder: "cpu" },
  });
  for (let i = 0; i < 600; i++) {
    const status = await call("render_status", { id: run.id });
    if (status.status === "cancelled") {
      assert.deepEqual(status.files, []);
      assert.equal(status.recoveries, 0);
      assert.equal(status.error, undefined);
      report.cancellation = { frames: status.renderStats.frames, status: status.status, files: status.files };
      break;
    }
    assert.equal(status.status, "running", status.error);
    if (!status.cancelRequested && status.renderStats?.frames > 0)
      await call("cancel_render", { project, id: run.id, attempt: run.attempt });
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(report.cancellation?.frames > 0);
  const shot = await call("create_project", { name: "MCP proof " + Date.now(), sourceLanguage: "zh-CN" });
  const draft = await call("read_project", { project: shot.project });
  const script = { ...draft.script, settings: { ...draft.script.settings, languages: ["zh-CN", "en-US"],
    width: 320, height: 180, fps: 24, exportFps: 24 },
    video: [{ id: "test", source: "Phyllotaxis", in: 0, out: .5, speed: 1 }] };
  await call("write_script", { ...shot, script, preview: true });
  const edit = await call("write_script", { ...shot, script, preview: false });
  const job = await call("render_bilingual", { project: shot.project, revision: edit.revision, draft: true });
  report.exports = await finish(call, job.id);
  assert.equal(report.exports.filter(file => file.endsWith(".mp4")).length, 2);
  report.operations = await exercise(call, tools, shot.project, edit.revision, report.exports.find(file => file.endsWith(".mp4")));
  const log = (await readFile(root + "/mcp.jsonl","utf8")).trim().split("\n").map(row => JSON.parse(row).name);
  report.succeeded = [...new Set(log)];
  report.missing = report.tools.filter(name => !report.succeeded.includes(name));
  if (!report.advice.length) assert.deepEqual(report.missing, []);
  await writeFile(root + "/audit.json", JSON.stringify(report, null, 2));
  console.log(report.recognized, report.advice, report.exports);
}, "audit-" + Date.now());
