import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { session } from "../sample/session.mjs";
import { setPageTimeouts } from "../testServer.mjs";

const fps = 24;
const frameCount = 60;
const samples = [6, 24, 54]; // Before the edit, mid-transition, then the newly focused lines.
const width = 440;
const frameSize = width * 200;

// Isolate the source text from the title, line numbers and static background.
function textFrames(file, input) {
  const format = input ? ["-f", "image2pipe", "-vcodec", "png"] : [];
  const pixels = execFileSync(ffmpeg.path, ["-v", "error", ...format, "-i", file, "-vf", "crop=440:200:176:180",
    "-pix_fmt", "gray", "-f", "rawvideo", "-"], { input, windowsHide: true, maxBuffer: frameSize * (frameCount + 1) });
  assert.equal(pixels.length, frameSize * frameCount);
  return Array.from({ length: frameCount }, (_, i) => pixels.subarray(i * frameSize, (i + 1) * frameSize));
}

function checkFocus(pixels, frame, label) {
  assert.equal(pixels.length, frameSize);
  const count = (start, end, level) => pixels.subarray(start * width, end * width).filter(v => v > level).length;
  // The default Code renderer would light up all four old lines during the edit.
  assert.ok(count(0, 100, 30) > 1200, label + " lost the dimmed text");
  assert.ok(count(0, 76, 140) < 80, label + " lit the inactive lines");
  const old = count(77, 100, 140);
  const added = count(102, 149, 140);
  assert.ok(frame === 6 ? old > 250 : old < 80, label + " line 4: " + old);
  assert.ok(frame === 54 ? added > 500 : added < 80, label + " lines 5–6: " + added);
}

function compare(a, b, label, tolerance) {
  const errors = a.map((pixels, frame) =>
    pixels.reduce((sum, value, i) => sum + Math.abs(value - b[frame][i]), 0) / frameSize);
  const max = Math.max(...errors);
  console.log(label, "worst frame", errors.indexOf(max), "mean luma error", max.toFixed(3));
  assert.ok(max <= tolerance, label + " changed the code region");
}

async function preview(browser, origin, root, entry, project) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  setPageTimeouts(page, 30000);
  const problems = [];
  page.on("pageerror", e => problems.push(e.message));
  page.on("console", message => {
    if (/experimental draw hooks/i.test(message.text())) problems.push(message.text());
  });
  await page.goto(origin + "/src/projects/" + entry + "?library=" + project + "&locale=zh-CN&ui=zh-CN");
  const screen = page.locator(".preview .screen canvas").first();
  await screen.waitFor();
  assert.deepEqual(await screen.evaluate(canvas => [canvas.width, canvas.height]), [960, 540]);
  async function seek(frame) {
    await page.locator(".preview-seek:enabled").evaluate((bar, at) => {
      bar.value = String(at);
      bar.dispatchEvent(new Event("input", { bubbles: true }));
    }, frame);
    await page.waitForFunction(at => document.querySelector(".clock b")?.textContent === at,
      "00:00:" + String(Math.floor(frame / fps)).padStart(2, "0") + ":" + String(frame % fps).padStart(2, "0"));
  }
  // Leave the initial playhead so seeking to frame zero waits for an actual redraw.
  await seek(samples[0]);
  const frames = [];
  for (let frame = 0; frame < frameCount; frame++) {
    await seek(frame);
    const data = await screen.evaluate(async canvas => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return canvas.toDataURL().split(",")[1];
    });
    const png = Buffer.from(data, "base64");
    if (samples.includes(frame)) await writeFile(path.join(root, entry + "-preview-" + frame + ".png"), png);
    frames.push(png);
  }
  assert.deepEqual(problems, []);
  await page.close();
  return textFrames("pipe:0", Buffer.concat(frames));
}

await session(async (call, _client, root, origin) => {
  console.log(root);
  const { project: blank } = await call("create_project", { name: "Focus", sourceLanguage: "zh-CN" });
  const answer = await fetch(origin + "/__scenotion/narration/library", {
    method: "POST",
    headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify({ action: "tutorial" }),
  });
  if (!answer.ok) throw Error(await answer.text());
  const { id: tutorial } = await answer.json();
  const browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  try {
    let baseline;
    for (const [entry, project] of [["footage", blank], ["seed-geometry", tutorial]]) {
      const state = await call("read_project", { project });
      assert.equal(state.library.entry, entry);
      const defaults = state.script.settings;
      assert.equal(defaults.proxy, 720);
      assert.equal(defaults.proxyFormat, "dnxhr-lb");
      assert.equal(defaults.cacheMode, "auto");
      const script = {
        version: 1, project, lines: [],
        video: [{ id: "sample", source: "CodeSeedAlgorithm", in: 3, out: 5.5, speed: 1 }],
        settings: { ...defaults, width: 960, height: 540, quality: 1, fps, exportFps: fps },
      };
      const { revision } = await call("write_script", { project, script, revision: state.revision, preview: false });
      const frames = await preview(browser, origin, root, entry, project);
      for (const frame of samples) checkFocus(frames[frame], frame, entry + " preview " + frame);
      if (baseline) compare(frames, baseline, "across editors", 0.25);
      let job = await call("render_video", {
        project, revision, language: "zh-CN", draft: false, name: "CodeFocus",
        encoding: { encoder: "cpu", audio: false, covers: false },
      });
      for (let i = 0; i < 240 && job.status === "running"; i++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        job = await call("render_status", { id: job.id });
      }
      assert.equal(job.status, "done", job.error);
      const file = job.files.find(f => f.endsWith(".mp4"));
      console.log(file);
      const movie = textFrames(file);
      for (const frame of samples) checkFocus(movie[frame], frame, entry + " export " + frame);
      compare(frames, movie, entry + " preview vs MP4", 2);
      baseline = frames;
    }
  } finally {
    await browser.close();
  }
}, "code-focus-" + Date.now());
