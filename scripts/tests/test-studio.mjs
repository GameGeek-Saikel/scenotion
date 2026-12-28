import assert from "node:assert/strict";
import { stat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = await testDirectory("studio");
const { server, origin, port } = await startTestServer(root, 5218, { hmr: true });
const client = new Client({ name: "smoke", version: "1" });
const project = "seed-geometry";
async function call(name, args) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content[0].text;
  assert.ok(!result.isError, text.slice(0, 200));
  return JSON.parse(text);
}
let browser;
try {
  // This legacy smoke test performs unattended, complete script replacements.
  const plugins = origin + "/__scenotion/narration/plugins";
  const config = await (await fetch(plugins)).json();
  const configured = await fetch(plugins, {
    method: "POST", headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify({ action: "save", scope: "global", selection: config.global, profiles: config.profiles,
      revision: config.revision, settings: { "scenotion.ai": { mode: "auto" } } }),
  });
  assert.ok(configured.ok, await configured.text());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["scripts/mcp.mjs"],
      env: { SCENOTION_PORT: String(port), SCENOTION_CONTEXT: "full" },
    }),
  );
  const tools = (await client.listTools()).tools;
  console.log(
    "MCP tools",
    tools.map((t) => t.name),
  );
  const initial = await call("read_project", { project });
  assert.ok(initial.motions.includes("CodeWorkflow"));
  assert.ok(initial.motions.includes("Phyllotaxis"));
  assert.equal(initial.script.lines.length, 0);
  const script = {
    ...initial.script,
    markers: [0.25, 0.5],
    voiceTrack: { channels: 1 },
    workflow: "script",
    lines: [
      {
        id: "demo",
        scene: "CodeWorkflow",
        style: { background: "#ff00ff", backgroundOpacity: 100, size: 60 },
        start: 0.1,
        end: 1.1,
        text: { "zh-CN": "算法演示", "en-US": "Algorithm demo" },
      },
    ],
  };
  await call("write_script", { project, revision: initial.revision, script });
  const conflict = await client.callTool({
    name: "write_script",
    arguments: { project, revision: initial.revision, script },
  });
  assert.equal(conflict.isError, true);
  // Load a project written before localized labels became ordinary video clips.
  const previous = await call("read_project", { project });
  const legacy = await fetch(origin + "/__scenotion/narration/studio?project=" + project, {
    method: "PUT", body: JSON.stringify({ revision: previous.revision, script: {
      ...previous.script,
      overlays: { "zh-CN": [{ id: "note", position: "right", start: 0, end: 1, text: "测试标注" }] },
    } }),
  });
  assert.ok(legacy.ok, await legacy.text());
  browser = await chromium.launch({
    channel: "msedge",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
  const page = await browser.newPage({ viewport: { width: 1550, height: 950 } });
  setPageTimeouts(page, 15000);
  page.on("pageerror", (e) => console.error("page", e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  // The first open compiles editor dependencies in an empty Vite cache.
  await page.goto(origin + "/src/projects/seed-geometry?locale=zh-CN", { waitUntil: "commit" });
  await page.locator(".workspace").waitFor({ timeout: 60000 });
  const narration = page.locator(".insert-tools .toggle-narration");
  const arm = page.locator(".insert-tools .toggle-narration + .track-arm");
  await page.getByTitle("添加旁白轴").waitFor();
  assert.ok(await arm.isDisabled());
  assert.equal(await page.locator(".vo-rec").count(), 0);
  await narration.click();
  await page.getByTitle("关闭旁白轴").waitFor();
  await page.locator(".timeline").screenshot({ path: path.join(root, "timeline.png") });
  await page.getByRole("button", { name: "导出", exact: true }).click();
  await page.locator(".delivery .dl-settings").waitFor();
  assert.equal(await page.locator(".dl-titles .dl-audio").count(), 1);
  assert.equal(await page.locator('.delivery [name=language] option[value="*"]').count(), 1);
  await page.keyboard.press("Escape");
  for (const theme of ["light", "dark"]) {
    await page.locator(".app-menu").click();
    await page.locator(".app-menu-list [title=偏好设置]").click();
    await page.locator(".pref-style").click();
    await page.locator(".pref-appearance select").first().selectOption(theme);
    await page.locator(".sn-preferences .primary").click();
    await page.locator(".workspace[data-theme=" + theme + "]").waitFor();
  }
  await page.locator(".choose-tool").click();
  assert.equal(await page.locator('[data-tool="label"]').count(), 0);
  await page.keyboard.press("Escape");
  const title = page.locator('[data-video-lane="1"] [data-clip-key="video:note"]');
  await title.waitFor();
  assert.equal(await page.locator('[data-video-lane="0"] .film').count(), 1);
  await title.click();
  await page.locator('[data-tab="video"][aria-pressed="true"]').waitFor();
  assert.equal(await page.locator('[data-tab="overlay"], .label-form').count(), 0);
  await page.locator(".timeline").screenshot({ path: path.join(root, "text-track.png") });
  const annotated = await call("read_project", { project });
  const art = annotated.script.video.find(c => c.id === "note").graphic;
  assert.deepEqual(art, { text: { "zh-CN": "测试标注" }, position: "right" });
  assert.equal(annotated.script.overlays, undefined);
  const captionEye = page.locator(".lanes .caption .track-eye");
  const videoEye = page.locator(".lanes .video[data-lane='1'] .track-eye");
  await captionEye.click();
  await page.locator('.strip .caption[data-track-hidden="true"] .vo-clip.caption').first().waitFor();
  assert.equal(await videoEye.getAttribute("aria-pressed"), "false");
  await videoEye.click();
  await page.locator(".lanes .video[data-lane='1'] .track-eye[aria-pressed=true]").waitFor();
  assert.equal((await call("read_project", { project })).script.videoTracks[1].disabled, true);
  await captionEye.click();
  await videoEye.click();
  await page.locator(".lanes .video[data-lane='1'] .track-eye[aria-pressed=false]").waitFor();
  await page.locator(".vo-clip.caption").first().click();
  assert.deepEqual(await page.locator(".inspector-tabs button").allTextContents(), ["字幕"]);
  await page.locator(".vo-form").waitFor();
  const field = page.locator("textarea[name=en-US]");
  let resumeAutosave;
  const heldAutosave = new Promise((resolve) => (resumeAutosave = resolve));
  const studioRoute = "**/__scenotion/narration/studio?*";
  await page.route(studioRoute, async (route) => {
    if (route.request().method() === "PUT") await heldAutosave;
    await route.continue();
  });
  const autosaveStarted = page.waitForRequest(
    (request) => request.url().includes("/studio?") && request.method() === "PUT",
  );
  await field.fill("Algorithm ");
  await field.pressSequentially("walkthrough");
  await autosaveStarted;
  const concurrent = await call("read_project", { project });
  concurrent.script.lines[0].text["zh-CN"] = "双语算法演示";
  await call("write_script", {
    project,
    revision: concurrent.revision,
    script: concurrent.script,
  });
  resumeAutosave();
  await page.getByText("脚本已保存").waitFor();
  await page.unroute(studioRoute);
  await page.getByRole("button", { name: "录音设置" }).click();
  await page.getByTitle("授权麦克风并刷新设备").click();
  await page.locator(".vo-input option").nth(1).waitFor({ state: "attached" });
  await page.locator(".vo-input").selectOption({ index: 1 });
  await page.locator(".monitor-switch input").check();
  assert.ok(await page.locator(".monitor-switch input").isChecked());
  await page.evaluate(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.testInputs = [];
    navigator.mediaDevices.getUserMedia = async (options) => {
      const stream = await open(options);
      window.testInputs.push(stream.getAudioTracks()[0]);
      return stream;
    };
    const start = MediaRecorder.prototype.start;
    window.testStarts = 0;
    MediaRecorder.prototype.start = function (...args) {
      window.testStarts++;
      return start.apply(this, args);
    };
  });
  assert.equal(await page.locator(".track-arm").count(), 1);
  assert.equal(await page.locator(".vo-rec").count(), 1);
  assert.equal(await page.locator(".subtitles .narration .vo-rec").count(), 1);
  assert.equal(await page.locator(".narration .track-arm,.vo-rec circle").count(), 0);
  assert.equal(await page.locator(".narration .vo-rec svg").count(), 1);
  await arm.click();
  await page.locator(".track-arm[aria-pressed=true][aria-busy=false]").waitFor();
  const inputStates = () => page.evaluate(() => window.testInputs.map((t) => t.readyState));
  assert.deepEqual(await inputStates(), ["live"]);
  assert.equal(await page.evaluate(() => window.testStarts), 0);
  await page.keyboard.press("r");
  assert.equal(await page.evaluate(() => window.testStarts), 1);
  assert.deepEqual(await inputStates(), ["live"]);
  await page.locator(".vo-rec.live").first().waitFor();
  await page.locator(".recording-status small").waitFor();
  assert.ok((await page.locator(".recording-status small").textContent()).length > 0);
  await page.locator(".monitor-switch input").uncheck();
  await page.waitForTimeout(1600);
  const dir = path.join(root, "voiceover", project, "zh-CN");
  const part = (await readdir(dir)).find((f) => f.endsWith(".part"));
  assert.ok(
    part && (await stat(path.join(dir, part))).size > 0,
    "Expected a saved chunk during recording",
  );
  await page.locator(".vo-rec.live").click();
  await page.locator(".narration-take").first().waitFor();
  assert.deepEqual(await inputStates(), ["live"]);
  await narration.click();
  await page.getByTitle("添加旁白轴").waitFor();
  assert.ok(await arm.isDisabled());
  assert.deepEqual(await inputStates(), ["ended"]);
  await page.keyboard.press("r");
  assert.equal(await page.evaluate(() => window.testStarts), 1);
  const closed = (await call("read_project", { project })).tracks["zh-CN"];
  assert.equal(closed.clips[0].muted, true);
  assert.equal(closed.audioEnd, 0);
  const mixUrl = origin + "/__scenotion/narration/mix?project=" + project + "&locale=zh-CN";
  assert.equal((await fetch(mixUrl)).status, 404);
  await page.locator(".appbar .export").click();
  await page.locator(".dl-titles").waitFor();
  assert.equal(await page.locator(".dl-titles .dl-audio").count(), 0);
  await page.keyboard.press("Escape");
  await narration.click();
  await page.locator(".vo-clip.voice").first().waitFor();
  const subtitles = page.locator(".strip .subtitles");
  const group = await subtitles.boundingBox();
  const voiceClip = page.locator(".vo-clip.voice").first();
  const voiceWidth = (await voiceClip.boundingBox()).width;
  await page.mouse.move(group.x + group.width / 2, group.y + group.height / 2);
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, 340);
  await page.keyboard.up("Alt");
  await page.waitForFunction((width) => document.querySelector(".vo-clip.voice").clientWidth < width * 0.5,
    voiceWidth);
  const voiceBox = await voiceClip.boundingBox();
  await page.mouse.move(group.x + group.width - 30, group.y + 10);
  await page.mouse.down();
  await page.mouse.move(voiceBox.x + voiceBox.width / 2, group.y + group.height + 20, { steps: 6 });
  await page.mouse.up();
  assert.equal(await page.locator(".subtitles .voice[data-box-selected]").count(), 1);
  assert.ok(await page.locator(".subtitles .caption[data-box-selected]").count() > 0);
  assert.equal(await page.locator(".videos [data-box-selected]").count(), 0);
  await page.locator(".timeline").screenshot({ path: path.join(root, "caption-selection.png") });
  await page.keyboard.press("Delete");
  await voiceClip.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+z");
  await voiceClip.waitFor();
  const firstCaption = page.locator(".vo-clip.caption").first();
  await firstCaption.click();
  await voiceClip.click({ modifiers: ["Control"] });
  assert.equal(await page.locator(".subtitles [data-box-selected]").count(), 2);
  await page.locator(".binding-menu").click();
  await page.getByText("绑定到语音起点", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".binding-menu-list").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".subtitles [data-box-selected]").count(), 2);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".subtitles [data-box-selected]").count(), 0);
  await page.locator(".vo-clip.voice").first().click();
  const voiceBar = await page.locator(".vo-clip.voice .clip-name").first().boundingBox();
  const voiceActions = await page.locator(".lanes .narration .track-actions").first().boundingBox();
  assert.ok(Math.abs(voiceBar.y - voiceActions.y) < 1 && Math.abs(voiceBar.height - voiceActions.height) < 1,
    JSON.stringify({ voiceBar, voiceActions }));
  assert.ok(
    (await page.locator(".vo-clip.caption svg").count()) > 0,
    "Expected a caption link icon",
  );
  assert.ok((await page.locator(".vo-clip.voice svg").count()) > 0, "Expected a voice link icon");
  const player = page.locator(".narration-root > audio");
  const waveform = page.locator(".take-monitor .narration-waveform");
  await page.waitForFunction(() => {
    const c = document.querySelector(".take-monitor canvas");
    return c?.width >= c?.clientWidth * devicePixelRatio - 1 &&
      c.height >= c.clientHeight * devicePixelRatio - 1 &&
      c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v);
  });
  await page.locator(".take-monitor").screenshot({path: path.join(root, "take.png")});
  await waveform.click();
  await player.evaluate(a => {
    if (Math.abs(a.currentTime / a.duration - .5) > .08) throw Error("Clicking the waveform did not seek");
    a.currentTime = 0;
  });
  const transport = page.locator(".take-monitor button").first();
  await transport.click();
  await page.waitForFunction(() => {
    const audio = document.querySelector(".narration-root > audio");
    const progress = document.querySelector(".narration-waveform input");
    return !audio.paused && audio.currentTime > .15 && Math.abs(progress.valueAsNumber - audio.currentTime) < .1;
  });
  await transport.click();
  assert.ok(await player.evaluate(audio => audio.paused));
  await page.locator(".take-level input").press("Home");
  assert.equal(await player.evaluate(audio => audio.volume), 0);
  await page.locator(".take-level input").press("End");
  assert.equal(await player.evaluate(audio => audio.volume), 1);
  const zh = await call("read_project", { project });
  const recorded = await readFile(path.join(dir, zh.tracks["zh-CN"].clips[0].take.file));
  assert.ok(
    recorded.subarray(128).some((sample) => sample !== 0),
    "Expected non-silent audio",
  );
  assert.equal(zh.script.lines[0].text["en-US"], "Algorithm walkthrough");
  assert.deepEqual(zh.script.video.find(c => c.id === "note").graphic, art);
  assert.deepEqual(zh.script.voiceTrack, { channels: 1 });
  assert.equal(zh.tracks["zh-CN"].clips[0].take.id, closed.clips[0].take.id);
  assert.deepEqual(zh.tracks["zh-CN"].clips[0].link, closed.clips[0].link);
  assert.equal(zh.tracks["zh-CN"].clips[0].muted, false);
  assert.equal(zh.script.lines[0].text["zh-CN"], "双语算法演示");
  assert.equal(zh.tracks["en-US"].clips[0].take, undefined);
  assert.ok(zh.tracks["zh-CN"].clips[0].take.duration > 1);
  await page.locator(".vo-clip.voice").first().click();
  await page.locator('.subtitles .vo-clip.caption[data-paired="true"]').first().waitFor();
  assert.equal(
    await page.locator(".inspector-tabs [aria-pressed=true]").getAttribute("data-tab"),
    "voice",
  );
  assert.equal(await page.locator("[data-tab=mixer],.mixer").count(), 0);
  await page.locator(".narration-take").first().waitFor();
  // Simulate a misheard number in an existing script. The real offline recognizer is exercised by the MCP audit.
  const previewRoute = "**/__scenotion/narration/recognize?**";
  const original = zh.script.lines[0].text["zh-CN"];
  let requests = 0;
  await page.route(previewRoute, async route => {
    const params = new URL(route.request().url()).searchParams;
    assert.equal(params.get("preview"), "true");
    assert.equal(params.get("revision"), zh.revision);
    requests++;
    await route.fulfill({ json: { project, revision: zh.revision, line: zh.script.lines[0].id,
      locale: "zh-CN", takeId: zh.tracks["zh-CN"].clips[0].take.id, original, candidate: "第 21 圈",
      comparison: { numbersChanged: true, changes: [{ original, candidate: "第 21 圈" }], truncated: false } } });
  });
  const listen = page.getByRole("button", { name: "离线识别", exact: true });
  const review = page.locator(".transcript-review");
  await listen.click();
  await review.locator("textarea").waitFor();
  assert.equal(await review.locator(".transcript-original").textContent(), original);
  assert.equal(await review.locator("textarea").inputValue(), "第 21 圈");
  assert.equal(await review.locator("ins").textContent(), "第 21 圈");
  assert.ok(await review.locator(".vo-warning").isVisible());
  await review.screenshot({ path: path.join(root, "transcript.png") });
  await review.getByText("保留原文", { exact: true }).click();
  assert.equal((await call("read_project", { project })).revision, zh.revision);
  await listen.click();
  await review.locator("textarea").fill("第 13 圈");
  const savedText = () => page.waitForResponse(r => r.request().method() === "PUT" && r.url().includes("/studio?"));
  const accept = savedText();
  await review.getByText("采用校订稿", { exact: true }).click();
  assert.ok((await accept).ok());
  await review.waitFor({ state: "hidden" });
  const changed = await call("read_project", { project });
  assert.equal(changed.script.lines[0].text["zh-CN"], "第 13 圈");
  assert.equal(changed.script.lines[0].text["en-US"], "Algorithm walkthrough");
  assert.deepEqual(changed.tracks["zh-CN"].clips[0].take, zh.tracks["zh-CN"].clips[0].take);
  assert.equal(requests, 2);
  await page.unroute(previewRoute);
  await page.waitForFunction(() => !document.querySelector(".vo-rec").disabled);
  const back = savedText();
  await page.keyboard.press("Control+z");
  assert.ok((await back).ok());
  assert.equal((await call("read_project", { project })).script.lines[0].text["zh-CN"], original);
  await page.waitForFunction(() => !document.querySelector(".vo-rec").disabled);
  await page.locator(".vo-clip.voice").first().click();
  const gainField = page.locator('.narration-editor input[name="gainDb"]');
  await gainField.waitFor();
  const [savedGain] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/take") && response.request().method() === "PATCH"),
    gainField.fill("-3").then(() => gainField.blur()),
  ]);
  assert.ok(savedGain.ok());
  assert.equal((await call("read_project", { project })).tracks["zh-CN"].clips[0].take.gainDb, -3);
  await page.locator(".video-language select").selectOption("en-US");
  await page.waitForURL(/locale=en-US/);
  assert.equal(await page.locator(".segment").count(), 0);
  await page.getByTitle("开启字幕轴").waitFor();
  await page.locator(".video-language select").selectOption("zh-CN");
  await page.waitForURL(/locale=zh-CN/);
  await page.waitForTimeout(500);
  async function drag(selector, pixels) {
    const box = await page.locator(selector).first().boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + pixels, y, { steps: 5 });
    await page.mouse.up();
  }
  const trim = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().endsWith("/take"),
  );
  const voiceClock = page.locator(".zh-CN .vo-clip.voice .clip-duration").first();
  const beforeTrim = await voiceClock.textContent();
  assert.match(beforeTrim, /^\d\d:\d\d:\d\d$/);
  await drag(".zh-CN .vo-clip.voice i.end", -24);
  assert.ok((await trim).ok());
  await page.waitForFunction(() => !document.querySelector(".vo-rec").disabled);
  const trimmed = await call("read_project", { project });
  assert.ok(trimmed.tracks["zh-CN"].cues[0].end < zh.tracks["zh-CN"].cues[0].end);
  const afterTrim = await voiceClock.textContent();
  assert.ok(afterTrim < beforeTrim, JSON.stringify({ beforeTrim, afterTrim }));
  for (const [key, expected] of [
    ["Control+z", zh],
    ["Control+y", trimmed],
  ]) {
    const patch = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().endsWith("/take"),
    );
    await page.keyboard.press(key);
    assert.ok((await patch).ok());
    await page.waitForFunction(() => !document.querySelector(".vo-rec").disabled);
    assert.equal(
      (await call("read_project", { project })).tracks["zh-CN"].clips[0].end,
      expected.tracks["zh-CN"].clips[0].end,
    );
    assert.equal(await voiceClock.textContent(), expected === zh ? beforeTrim : afterTrim);
  }
  const move = page.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url().includes("/studio?"),
  );
  await drag(".zh-CN .vo-clip.caption", 28);
  assert.ok((await move).ok());
  const moved = await call("read_project", { project });
  assert.ok(moved.tracks["zh-CN"].clips[0].start > 0.1);
  assert.equal(moved.tracks["en-US"].clips[0].start, 0.1);
  await page.screenshot({ path: path.join(root, "preview.png") });
  console.log("Preview", root);
  const aligned = await call("align_caption", {
    project,
    revision: moved.revision,
    locale: "zh-CN",
    line: "demo",
    start: 0.2,
    duration: 1.4,
  });
  const before = moved.tracks["zh-CN"].clips[0];
  assert.ok(Math.abs(aligned.tracks["zh-CN"].cues[0].start - 0.2) < 0.001);
  assert.ok(
    Math.abs(aligned.tracks["zh-CN"].cues[0].end - (0.2 + before.end - before.start)) < 0.001,
  );
  assert.equal(aligned.tracks["zh-CN"].clips[0].scale, before.scale);
  assert.deepEqual(aligned.script.video.find(c => c.id === "note").graphic, art);
  assert.deepEqual(aligned.script.lines[0].style, script.lines[0].style);
  assert.deepEqual(aligned.script.markers, script.markers);
  const job = await call("render_bilingual", {
    project,
    revision: aligned.revision,
    draft: true,
  });
  for (let i = 0; i < 90; i++) {
    await page.waitForTimeout(1000);
    const result = await call("render_status", { id: job.id });
    if (result.status === "running") continue;
    console.log(result);
    assert.equal(result.status, "done");
    assert.equal(result.files.length, 3);
    assert.ok((await readFile(result.files[1], "utf8")).includes("算法演示"));
    const band = execFileSync(ffmpeg.path, [
      "-v",
      "error",
      "-ss",
      "0.4",
      "-i",
      result.files[0],
      "-frames:v",
      "1",
      "-vf",
      "crop=iw:ih/5:0:ih*0.8",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    let magenta = 0;
    for (let i = 0; i < band.length; i += 3) {
      if (band[i] > 200 && band[i + 1] < 50 && band[i + 2] > 200) magenta++;
    }
    assert.ok(magenta > 1000, "Expected the caption background in the exported video");
    // Only the Chinese title contains a teal stripe in the upper right.
    function stripe(file) {
      const rgb = execFileSync(ffmpeg.path, [
        "-v", "error", "-threads", "1", "-ss", "0.4", "-i", file, "-frames:v", "1",
        "-vf", "crop=iw/3:ih/5:iw*2/3:0", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
      ]);
      let count = 0;
      for (let i = 0; i < rgb.length; i += 3) {
        const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
        if (r < 160 && g > 184 && b > 154 && g - r > 70) count++;
      }
      return count;
    }
    assert.ok(stripe(result.files[0]) > 50);
    assert.equal(stripe(result.files[2]), 0);
    break;
  }
  assert.equal((await call("render_status", { id: job.id })).status, "done");
  const cut = await call("write_script", {
    project,
    revision: aligned.revision,
    script: {
      ...aligned.script,
      video: [
        { id: "intro", source: "CodeWorkflow", in: 0, out: 0.9, speed: 2 },
        {
          id: "demo",
          source: "Phyllotaxis",
          in: 0,
          out: 0.45,
          speed: 1,
          keys: {
            x: [
              { time: 0, value: 0, ease: "smooth" },
              { time: 0.4, value: 10, ease: "hold" },
            ],
          },
        },
      ],
    },
  });
  const track = cut.tracks["zh-CN"];
  // The two animation cuts stretch by the recorded line's overrun.
  assert.ok(Math.abs(track.pictureEnd - (0.9 + track.audioEnd - 1.1)) < 1e-6);
  assert.equal(cut.tracks["en-US"].pictureEnd, 0.9);
  assert.ok(Math.abs(track.audioEnd - (0.2 + before.end - before.start)) < 0.001);
  assert.deepEqual(track.cues, aligned.tracks["zh-CN"].cues);
  assert.equal(cut.tracks["en-US"].audioEnd, 0);
  await page.reload();
  await page.locator(".tail-warning").waitFor();
  await page.locator(".video-language select").selectOption("en-US");
  await page.locator(".tail-warning").waitFor({ state: "hidden" });
  await page.locator(".video-language select").selectOption("zh-CN");
  await page.locator(".vo-clip.voice").first().click();
  await page.getByLabel("录音后自动识别").uncheck();
  await page.getByLabel("录音前倒数 3 秒").check();
  await page.locator(".lanes .audios .add-track-row").click();
  await page.locator('.track-format-labels-list [data-channels="1"]').click();
  assert.equal(await page.locator(".audios :is(.vo-rec, .track-arm, .vo-clip.voice)").count(), 0);
  await arm.click();
  await page.locator(".track-arm[aria-pressed=true][aria-busy=false]").waitFor();
  await page.locator(".lanes .audios .track-name").last().click();
  assert.equal(await arm.getAttribute("aria-pressed"), "true");
  await page.locator(".timeline").screenshot({ path: path.join(root, "armed.png") });
  await page.locator(".subtitles .vo-rec").click();
  await page.locator(".vo-rec.live").waitFor({ timeout: 2500 });
  await page.waitForTimeout(750);
  await page.keyboard.press("r");
  await page.locator(".subtitles .vo-clip.voice").nth(1).waitFor();
  const after = await call("read_project", { project });
  assert.equal(after.tracks["zh-CN"].clips[0].take.id, track.clips[0].take.id);
  assert.deepEqual(after.tracks["zh-CN"].clips[0].link, track.clips[0].link);
  assert.equal(after.tracks["zh-CN"].clips[1].lane, track.clips[0].lane);
  assert.equal(after.tracks["zh-CN"].audioCount, 2);
  assert.equal(await arm.getAttribute("aria-pressed"), "true");
  await arm.click();
  assert.equal(await arm.getAttribute("aria-pressed"), "false");
  await page.keyboard.press("r");
  await page.locator(".vo-rec.live").first().waitFor();
  await page.waitForTimeout(600);
  await page.keyboard.press("r");
  await page.waitForFunction(() => !document.querySelector(".vo-rec").disabled);
  assert.equal(await page.locator(".track-arm[aria-pressed=true]").count(), 0);
  const lock = page.locator(".narration .track-lock");
  await lock.click();
  await page.locator('.narration .track-lock[aria-pressed="true"]').waitFor();
  assert.ok(await page.locator(".vo-rec").isDisabled());
  assert.ok(await arm.isDisabled());
  await lock.click();
  await page.locator('.narration .track-lock[aria-pressed="false"]').waitFor();
  await page.locator(".appbar .export").click();
  await page.locator(".dl-titles .dl-audio .dl-solo").click();
  await page.locator(".dl-settings [name=filename]").fill("Voice");
  await page.locator(".dl-add").click();
  await page.locator(".dl-job").first().waitFor();
  const queue = origin + "/__scenotion/narration/queue?project=" + project;
  const [jobWithVoice] = await (await fetch(queue)).json();
  assert.equal(jobWithVoice.options.solo, track.clips[0].lane);
  const submit = (request) => fetch(queue, { method: "POST", body: JSON.stringify(request) });
  const added = await submit({
    action: "add",
    revision: jobWithVoice.revision,
    options: {
      ...jobWithVoice.options, name: "Voice stem", video: false, sidecar: "off",
      audioMode: "mixFiles", audioCodec: "flac",
    },
  });
  if (!added.ok) throw Error(await added.text());
  const stemJob = await added.json();
  const run = await submit({ action: "run", id: stemJob.id });
  if (!run.ok) throw Error(await run.text());
  await page.locator(".dl-job:is([data-status=done],[data-status=error])").waitFor({ timeout: 60000 });
  const result = (await (await fetch(queue)).json()).find((job) => job.id === stemJob.id);
  assert.equal(result.status, "done", result.error);
  assert.ok(result.files.some((file) => file.endsWith("-VO.flac")));
  assert.equal(result.files.length, 2);
} finally {
  await browser?.close();
  await client.close();
  await server.close();
}
