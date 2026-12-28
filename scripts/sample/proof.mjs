import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "ffmpeg-static";
import { session } from "./session.mjs";

await session(async (call, _, root) => {
  const project = "seed-geometry";
  const { revision, data } = await call("project_context", { project });
  console.log("Proof", root, revision);
  async function sheet(locale, times, name) {
    const source = { kind: "timeline", locale, revision, scopes: true };
    const frames = [];
    for (let start = 0; start < times.length; start += 8) {
      let blocks;
      const info = await call("review_media", { project, source, height: 360, output: "frames",
        times: times.slice(start, start + 8) }, content => { blocks = content.slice(1); });
      assert.equal(info.revision, revision);
      assert.equal(info.frames.length, blocks.length);
      for (const [i, block] of blocks.entries()) {
        assert.equal(block.mimeType, "image/png");
        assert.ok(info.frames[i].clips.length);
        await writeFile(join(root, name + "-" + (start + i) + ".png"), Buffer.from(block.data, "base64"));
      }
      frames.push(...info.frames);
    }
    assert.equal(frames.length, times.length);
    await writeFile(join(root, name + ".json"), JSON.stringify(frames, null, 2));
    const columns = 3;
    const rows = Math.ceil(times.length / columns);
    execFileSync(ffmpeg, ["-v", "error", "-threads", "1", "-i", name + "-%d.png",
      "-vf", "scale=480:270,tile=" + columns + "x" + rows + ":padding=2:margin=2", "-frames:v", "1", "-q:v", "2",
      name + ".jpg"], { windowsHide: true, cwd: root });
    console.log(name, frames.length);
  }
  for (const locale of data.languages)
    await sheet(locale, Array.from({ length: 24 }, (_, i) => 9 * i + (locale === "zh-CN" ? 3.5 : 5.25)), locale);
  await sheet("zh-CN", [4,10,13,19,20,21,23].flatMap(i => [9 * i - .3, 9 * i, 9 * i + .3]), "cuts");
  for (const [lane, start] of [30,34,54].entries()) {
    const source = { kind: "mix", locale: "zh-CN", lane };
    const result = await call("review_media", { project, source, output: "analysis", start, duration: 6 });
    console.log("A" + (lane + 1), result.integratedLUFS, result.truePeakDb);
    assert.ok(Number.isFinite(result.truePeakDb) && result.truePeakDb > -70, "Silent lane " + lane);
  }
  for (const locale of data.languages) {
    const source = { kind: "mix", locale };
    const result = await call("review_media", { project, source, output: "analysis", duration: 216 });
    console.log(locale, result.integratedLUFS, result.truePeakDb);
    assert.ok(Math.abs(result.integratedLUFS + 16) <= 1 && result.truePeakDb <= -1);
  }
}, "proof-" + Date.now());
