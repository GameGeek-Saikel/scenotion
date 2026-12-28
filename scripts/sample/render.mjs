import { session } from "./session.mjs";
import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const [language = "zh-CN", name = "Proof", scale = "1", fps = "60", start, end, encoder = "cpu"] = process.argv.slice(2);
// Bound the surface pool on graphics cards with limited memory.
process.env.SCENOTION_SOFTWARE_CANVAS ??= "1";
process.env.SCENOTION_RENDER_BATCH_FRAMES ??= String((+scale > 1 ? 9 : 18) * +fps);
await session(async (call, client, root) => {
  const project = "seed-geometry";
  const { revision, data } = await call("project_context", { project });
  console.log(data);
  assert.equal(data.tracks.pictureEnd, 216);
  for (const locale of data.languages) {
    const warnings = await call("project_context", { project, locale, section: "warnings" });
    console.log(locale, "warnings", JSON.stringify(warnings.data).slice(0,500));
  }
  const audit = await call("project_context", { project, section: "preflight" });
  console.log("Audit", JSON.stringify(audit.data));
  assert.ok(audit.data.cuts.every(c => !c.lineWarnings && !c.overlappingCaptions.count && !c.sourceDeltaFrames &&
    !c.shotOffsets.count && !c.numberMismatches.count));
  const story = JSON.parse(await readFile("content/seed-geometry/story.json"));
  const chapters = story.map((row, i) => ({ time: i * 9, title: row[language === "zh-CN" ? 0 : 1] }));
  const options = { project, revision, language, draft: false, name,
    ...(end && { range: { start: +start, end: +end } }),
    encoding: { fps: +fps, scale: +scale, encoder, codec: "h264", audioRate: 320, sidecar: "srt",
      ...(end ? {} : { chapters }), covers: true, burn: true, fastStart: true, tuning: { quality: 17, keySeconds: 2, ...(encoder === "cpu" && { speed: "veryfast" }) },
      coverOptions: Object.fromEntries(data.languages.map(l => [l, { resolution: "4k" }])) } };
  const { id } = await call("render_video", options);
  let last = 0;
  while (true) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    const { preview, ...job } = await call("render_status", { id, preview: Date.now() - last > 30000 });
    if (Date.now() - last > 30000 || job.status === "done" || job.status === "error") {
      console.log(new Date().toISOString(), job.status, job.stage, job.locale, job.time, job.progress, "recoveries", job.recoveries, job.error, JSON.stringify(job.renderStats));
      last = Date.now();
    }
    if (preview) await writeFile(root + "/" + name + ".jpg", Buffer.from(preview.split(",").at(-1), "base64"));
    if (job.status === "cancelled") throw Error("Render cancelled");
    if (job.status === "error") throw Error(job.error);
    if (job.status !== "done") continue;
    console.log(job.files, job.warnings);
    const analysis = [];
    const save = () => writeFile(root + "/" + name + ".json", JSON.stringify({ options, audit: audit.data, job, analysis }, null, 2));
    await save();
    for (const [index,file] of job.files.entries()) {
      if (!file.endsWith(".mp4")) continue;
      const source = { kind: "render", job: id, index };
      const length = end ? +end - +start : 216;
      const window = +scale > 1 ? 9 : 36;
      for (let t = 0; t < length; t += window) {
        const result = await call("review_media", { project, source, output: "analysis", start: t, duration: Math.min(length - t, window) });
        const stream = result.streams.find(s => s.codec_type === "video");
        assert.equal(stream.width, 3840 * +scale);
        assert.equal(stream.height, 2160 * +scale);
        assert.ok(Math.abs(+stream.duration - length) <= 1 / +fps + 1e-6);
        if (result.blackStarts.length) {
          // The last shot fades out in the final second.
          assert.equal(result.blackStarts.length, 1);
          assert.ok(result.blackStarts[0] + (+start || 0) >= 215 &&
            result.blackEnds[0] + (+start || 0) >= 216 - 1 / +fps - .001,
            "Unexpected black interval at " + result.blackStarts);
        }
        analysis.push(result);
        await save();
      }
      const frames = await client.callTool({ name: "review_media", arguments: { project, source, output: "frames",
        times: end ? [0] : [2,32,66,94,120,140,176,183,210], height: 360 } });
      assert.ok(!frames.isError && frames.content.some(b => b.type === "image"), "No review frames returned");
      for (const [i,block] of frames.content.entries()) if (block.type === "image")
        await writeFile(root + "/" + name + "-" + index + "-" + i + ".jpg", Buffer.from(block.data, "base64"));
    }
    console.log("Verified", analysis.length, "analysis windows");
    break;
  }
});
