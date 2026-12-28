import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import ffprobe from "@ffprobe-installer/ffprobe";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";

const root = await testDirectory("workspace");
const input = path.join(root, "dual.mp4");
const music = path.join(root, "sound.wav");
const ff = (args) => execFileSync(ffmpeg.path, ["-v", "error", ...args]);
ff([
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=480x270:rate=24:duration=4",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=330:duration=4",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=880:duration=4",
  "-map",
  "0:v",
  "-map",
  "1:a",
  "-map",
  "2:a",
  "-c:v",
  "libx264",
  "-c:a",
  "aac",
  input,
]);
ff([
  "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5",
  "-af", "volume=0:enable='lt(t,0.5)'", music,
]);
const { server, origin } = await startTestServer(root, 5239, {
  define: {
    __SCENOTION_PROJECTS__: JSON.stringify(
      // Exercise the expanded switcher even when the project library is empty.
      ["footage", "seed-geometry", "sample-1", "sample-2", "sample-3", "sample-4"]
        .map(name=>({name,url:"src/projects/"+name}))),
  },
});
const base = origin + "/__scenotion/narration/";
const state = async () => await (await fetch(base + "studio?project=footage")).json();
const script = async () => (await state()).script;
let browser, page;
try {
  browser = await chromium.launch({ channel: "msedge" });
  page = await browser.newPage({ viewport: { width: 1540, height: 940 } });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  setPageTimeouts(page, 10000);
  const loc = (s) => page.locator(s);
  const tool = async (id) => {
    await loc(".choose-tool").click();
    await loc('[data-tool="' + id + '"]').click();
  };
  // Use the name bar to move clips without grabbing the waveform's gain handle.
  const audioBody = { position: { x: 18, y: 32 } };
  // The playhead can be over the center of the image. Select the name bar below it.
  const clickFilmName = async () => {
    const film = loc(".film");
    const { width, height } = await film.boundingBox();
    await film.click({ position: { x: width / 2, y: height - 8 } });
  };
  const drag = async (s, dx, dy = 0) => {
    const target = loc(s);
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + (s.endsWith(".segment") || s === ".film" ? box.height - 10 : box.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 7 });
    await page.mouse.up();
  };
  const save = async (fn) => {
    const response = page.waitForResponse(
      (r) => r.url().includes("/studio?") && r.request().method() === "PUT",
    );
    await fn();
    const result = await response;
    assert.ok(result.ok(), (await result.text()).slice(0, 120));
    await page.waitForTimeout(220);
  };
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await loc(".app-menu").click();
  await loc(".switch-project").click();
  await loc('.app-menu-list a[href*="seed-geometry"]').waitFor();
  assert.ok((await loc(".app-menu-list a").count()) > 5);
  await page.screenshot({ path: path.join(root, "switcher.png") });
  await page.mouse.click(700, 300);
  await loc(".app-menu-list").waitFor({ state: "hidden" });
  await loc(".help-menu").click();
  await loc(".help-menu-list button").filter({hasText:"快捷键"}).click();
  await loc(".hotkeys[open]").waitFor();
  await loc(".hotkeys").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  assert.ok(await loc(".hotkeys").evaluate(el => el.scrollWidth === el.clientWidth && el.scrollHeight <= el.clientHeight + 1));
  await page.screenshot({ path: path.join(root, "shortcuts.png") });
  await page.mouse.click(18, 30);
  await loc(".hotkeys").waitFor({ state: "hidden" });
  await loc(".library input[type=file]").setInputFiles(input);
  await loc(".asset.source:enabled").waitFor();
  await save(() => loc(".asset.source").click());
  assert.equal((await script()).originals.length, 2);
  assert.ok((await script()).originals[1].muted);
  await page.waitForFunction(() => {
    const canvases = [...document.querySelectorAll(".originals .segment .vo-wave canvas")];
    return canvases.length === 2 && canvases.every((canvas) =>
      canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
        .some((value, index) => index % 4 === 3 && value > 0));
  });
  assert.match(await loc(".originals .audio-clip-label").nth(1).innerText(), /dual\.mp4 · A2/);
  const checkFit = async () => {
    const area = loc(".scroll");
    const strip = await loc(".strip").boundingBox();
    const longest = await loc(".originals .segment").first().boundingBox();
    assert.ok(Math.abs(longest.x + longest.width - strip.x - strip.width) < 1);
    assert.ok(await area.evaluate((el) => el.scrollWidth === el.clientWidth));
  };
  await checkFit();
  const keyboard = key => page.keyboard.press(key);
  assert.equal(await loc(".pane-switches").count(), 0);
  await loc(".view-menu").click();
  await loc(".view-menu-list [data-pane=materials]").click();
  await loc(".library").waitFor({state:"hidden"});
  await loc(".view-menu-list [data-pane=materials]").click();
  await page.keyboard.press("Escape");
  await loc(".library").waitFor();
  // Escape returns focus to the menu trigger, which consumes menu keystrokes.
  await loc(".view-menu-list").waitFor({ state: "hidden" });
  await loc(".view-menu").blur();
  const previewMute = loc(".transport .preview-playback-mode + button");
  const initialMute = await previewMute.getAttribute("title");
  await keyboard("Control+Shift+m");
  await page.waitForFunction(before => document.querySelector(".transport .preview-playback-mode + button").title !== before, initialMute);
  await keyboard("Control+Shift+m");
  await page.waitForFunction(before => document.querySelector(".transport .preview-playback-mode + button").title === before, initialMute);
  await keyboard("Control+/");
  await loc(".transport .playback-mode-active").waitFor();
  await keyboard("Control+/");
  await loc(".transport .playback-mode-active").waitFor({state:"hidden"});
  await keyboard("Control+a");
  assert.equal(await loc(".strip [data-box-selected]").count(), 3);
  await keyboard("Shift+a");
  await loc(".edit-range").waitFor();
  await keyboard("Control+Shift+a");
  assert.equal(await loc(".strip [data-box-selected]").count(), 0);
  await keyboard("Alt+x");
  await loc(".edit-range").waitFor({state:"hidden"});
  await keyboard("x");
  await loc('.edit-range[data-in="0"][data-out="119"]').waitFor();
  await keyboard("Alt+x");
  const timeInput = loc(".ruler-timecode");
  async function seekFrame(clock) {
    await keyboard("=");
    assert.ok(await timeInput.evaluate(el => el === document.activeElement));
    await timeInput.fill(clock);
    await timeInput.press("Enter");
    await page.waitForFunction(clock => document.querySelector(".clock b").textContent === clock, clock);
  }
  await seekFrame("00:00:01:00");
  const beforeSource = await script();
  await loc(".open-source").click();
  await loc(".source-monitor[open]").waitFor();
  await page.waitForFunction(() => document.querySelector(".source-monitor video").readyState >= 2);
  const scrub = loc(".source-scrub input");
  const sourceRate = (Number(await scrub.getAttribute("max")) + 1) / 4;
  await scrub.fill(String(sourceRate));
  await keyboard("i");
  await scrub.fill(String(2 * sourceRate - 1));
  await keyboard("o");
  await page.waitForFunction(() => !document.querySelector(".source-monitor video").seeking);
  assert.equal(await loc(".source-controls span b").textContent(), "00:00:01:00");
  await page.screenshot({path:path.join(root, "source.png")});
  await save(() => loc(".source-monitor .primary").click());
  await loc(".source-monitor").waitFor({state:"detached"});
  const assembled = await script();
  assert.equal(assembled.video.length, 3);
  assert.equal(assembled.originals.length, 6);
  assert.deepEqual([assembled.video[1].in, assembled.video[1].out], [1, 2]);
  await save(() => keyboard("Control+z"));
  assert.deepEqual((await script()).video, beforeSource.video);
  await clickFilmName();
  await loc(".open-source").click();
  await loc(".source-monitor .replace-picture:enabled").waitFor();
  await keyboard("Escape");
  await loc(".source-monitor").waitFor({state:"detached"});
  const audioOnlyMonitor = loc('.monitor-sound[data-stream="1"]');
  await audioOnlyMonitor.click();
  await loc(".source-monitor[open] .source-wave canvas").waitFor();
  await page.waitForFunction(() => document.querySelector(".source-monitor audio").readyState >= 2);
  const chooseStream = loc('.source-monitor [name="stream"]');
  assert.equal(await chooseStream.inputValue(), "1");
  await chooseStream.selectOption({ value: "0" });
  await page.waitForFunction(() => {
    const player = document.querySelector(".source-monitor audio");
    return /stream=0/.test(player.currentSrc) && player.readyState >= 2;
  });
  await chooseStream.selectOption({ value: "1" });
  await page.waitForFunction(() => {
    const player = document.querySelector(".source-monitor audio");
    return /stream=1/.test(player.currentSrc) && player.readyState >= 2;
  });
  await loc('.source-monitor [name="audio"]').selectOption("2");
  await scrub.focus();
  await scrub.fill("15");
  await keyboard("i");
  await scrub.fill("44");
  await keyboard("o");
  await page.waitForFunction(() => !document.querySelector(".source-monitor audio").seeking);
  assert.equal(await loc(".source-controls span b").textContent(), "00:00:01:00");
  await loc(".source-monitor").screenshot({ path: path.join(root, "source-audio.png") });
  await save(() => loc(".source-monitor .primary").click());
  await loc(".source-monitor").waitFor({ state: "detached" });
  const audioInsert = await script();
  assert.deepEqual(audioInsert.video, beforeSource.video);
  const inserted = audioInsert.originals.find(c => c.lane === 2);
  assert.equal(inserted.stream, 1);
  assert.equal(inserted.in, .5);
  assert.equal(inserted.out, 1.5);
  assert.ok(!inserted.videoId);
  await save(() => keyboard("Control+z"));
  assert.deepEqual((await script()).originals, beforeSource.originals);
  console.log("Source monitor range, multi-stream insert, audio-only selection and cancel passed");
  await seekFrame("00:00:00:10");
  await keyboard("i");
  await keyboard("o");
  await loc('.edit-range[data-in="10"][data-out="10"]').waitFor();
  await seekFrame("00:00:01:29");
  await keyboard("o");
  await loc('.edit-range[data-in="10"][data-out="59"]').waitFor();
  const edge = loc(".edit-range .in-point");
  const handle = await edge.boundingBox();
  const pixels = (await loc(".strip").boundingBox()).width / 120;
  await page.mouse.move(handle.x + 3, handle.y + 4);
  await page.mouse.down();
  await page.mouse.move(handle.x + 3 + pixels * 8, handle.y + 4);
  await loc('.edit-range[data-in="18"][data-out="59"]').waitFor();
  await keyboard("Escape");
  await page.mouse.up();
  await loc('.edit-range[data-in="10"][data-out="59"]').waitFor();
  await edge.focus();
  await keyboard("ArrowRight");
  await loc('.edit-range[data-in="11"]').waitFor();
  await keyboard("ArrowLeft");
  await loc('.edit-range[data-in="10"]').waitFor();
  await keyboard("Shift+i");
  await page.waitForFunction(() => document.querySelector(".clock b").textContent === "00:00:00:10");
  await keyboard("Shift+o");
  await page.waitForFunction(() => document.querySelector(".clock b").textContent === "00:00:01:29");
  await keyboard("Control+=");
  await page.waitForFunction(() => document.querySelector(".scroll").scrollWidth > document.querySelector(".scroll").clientWidth * 1.8);
  await keyboard("Shift+z");
  await page.waitForFunction(() => document.querySelector(".scroll").scrollWidth === document.querySelector(".scroll").clientWidth);
  await keyboard("Shift+z");
  await page.waitForFunction(() => document.querySelector(".scroll").scrollWidth > document.querySelector(".scroll").clientWidth * 1.8);
  await keyboard("Control+-");
  await page.waitForFunction(() => document.querySelector(".scroll").scrollWidth === document.querySelector(".scroll").clientWidth);
  await loc(".range-menu").click();
  await loc(".range-menu-list:popover-open").waitFor();
  assert.ok((await loc(".range-summary").innerText()).includes("00:00:01:20"));
  await page.screenshot({ path: path.join(root, "range.png") });
  await loc(".range-deliver").click();
  await loc(".delivery .dl-range select").waitFor();
  assert.equal(await loc(".dl-range select").inputValue(), "range");
  assert.deepEqual(await loc(".dl-monitor .dl-time b").allTextContents(), ["00:00:00:10", "00:00:01:29", "00:00:01:20"]);
  await keyboard("Shift+i");
  await loc(".dl-monitor .clock").filter({ hasText: "00:00:00:10" }).waitFor();
  await keyboard("Shift+o");
  await loc(".dl-monitor .clock").filter({ hasText: "00:00:01:29" }).waitFor();
  await keyboard("Alt+x");
  await page.waitForFunction(() => document.querySelector(".dl-range select").value === "whole");
  await loc(".dl-back").click();
  await loc('.edit-range[data-in="10"][data-out="59"]').waitFor();
  const languageMenu = loc(".video-language select");
  await languageMenu.selectOption("en-US");
  await loc(".edit-range").waitFor({state:"hidden"});
  await languageMenu.blur();
  await keyboard("x");
  await loc('.edit-range[data-in="0"][data-out="119"]').waitFor();
  await languageMenu.selectOption("zh-CN");
  await loc('.edit-range[data-in="10"][data-out="59"]').waitFor();
  await languageMenu.blur();
  await keyboard("Alt+x");
  await keyboard("Home");
  await page.waitForFunction(() => document.querySelector(".clock b").textContent === "00:00:00:00");
  await clickFilmName();
  await keyboard("Control+c");
  await loc(".notice").filter({hasText:"已复制 3 个片段"}).waitFor();
  await keyboard("End");
  await page.waitForFunction(() => Number(document.querySelector(".preview-seek").value) >= 120);
  await save(() => keyboard("Control+v"));
  const pasted = await script();
  assert.equal(pasted.video.length, 2);
  assert.equal(pasted.originals.length, 4);
  assert.equal(pasted.originals.filter(a => a.videoId === pasted.video[1].id).length, 2);
  assert.equal(await loc(".strip [data-box-selected]").count(), 3);
  await save(() => keyboard("Control+x"));
  assert.equal((await script()).video.length, 1);
  await save(() => keyboard("Control+z"));
  assert.equal((await script()).video.length, 2);
  await save(() => keyboard("Control+z"));
  assert.equal((await script()).originals.length, 2);
  await keyboard("Home");
  await page.waitForFunction(() => document.querySelector(".clock b").textContent === "00:00:00:00");
  await clickFilmName();
  await seekFrame("00:00:01:00");
  await save(() => keyboard("Control+Shift+v"));
  const insertedMedia = await script();
  assert.equal(insertedMedia.video.length, 3);
  assert.equal(insertedMedia.originals.length, 6);
  assert.equal(insertedMedia.video[0].out, 1);
  assert.equal(insertedMedia.video[2].in, 1);
  assert.equal(insertedMedia.originals.filter(a => a.videoId === insertedMedia.video[2].id).length, 2);
  await save(() => keyboard("Control+z"));
  await clickFilmName();
  await keyboard("Alt+v");
  await loc(".paste-options[open] input[name=transform]").waitFor();
  await loc(".paste-options input[name=crop]").check();
  await page.screenshot({path:path.join(root, "attributes.png")});
  await keyboard("Escape");
  await loc(".paste-options").waitFor({state:"detached"});
  await loc(".clip-menu").click();
  await loc(".clip-menu-list [data-command=pasteTo]").click();
  await loc(".paste-options[open] select[name=video]").waitFor();
  assert.equal(await loc(".paste-options select[name=audio]").inputValue(), "0");
  await save(() => loc(".paste-options button[type=submit]").click());
  assert.equal((await script()).video.length, 3);
  await save(() => keyboard("Control+z"));
  await keyboard("Home");
  await page.waitForFunction(() => document.querySelector(".clock b").textContent === "00:00:00:00");
  await clickFilmName();
  console.log("Pane switches, selection, zoom, range delivery and linked media clipboard passed");
  await seekFrame("00:00:01:00");
  await save(() => keyboard("Control+b"));
  await seekFrame("00:00:03:00");
  await save(() => keyboard("Control+b"));
  await loc(".film").nth(2).waitFor();
  const splitBeforeReplace = await script();
  await loc(".film").nth(1).click();
  await loc(".open-source").click();
  await save(() => loc(".source-monitor .replace-picture:enabled").click());
  await loc(".source-monitor").waitFor({state:"detached"});
  const replaced = await script();
  assert.deepEqual(replaced.video[1], { ...splitBeforeReplace.video[1], in: 0, out: 2 });
  assert.deepEqual(replaced.originals, splitBeforeReplace.originals);
  await save(() => keyboard("Control+z"));
  assert.deepEqual((await script()).video, splitBeforeReplace.video);
  await keyboard("t");
  await loc('.timeline[data-tool=trim]').waitFor();
  async function trimGesture(mode, cancel = false) {
    const middle = loc(".film").nth(1);
    const box = await (mode === "roll" ? middle.locator(".edge.in") : middle).boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (mode === "slide") await page.keyboard.down("Shift");
    await page.mouse.move(x, y);
    await page.mouse.down();
    const originalDistance = (await middle.boundingBox()).width / 10;
    await page.mouse.move(x + originalDistance, y, {steps:4});
    await loc('.trim-monitor[data-mode="' + mode + '"][data-frames="6"]').waitFor();
    const ready = () => page.waitForFunction(() => {
      const frames = [...document.querySelectorAll(".trim-monitor canvas")];
      for (const c of frames) if (c.dataset.ready === "error") throw Error(c.title);
      return frames.length === 2 && frames.every(c => c.dataset.ready === "true" && c.dataset.at === c.dataset.requested);
    });
    const start = Date.now();
    await ready();
    const firstPaint = Date.now() - start;
    const capture = () => loc(".trim-monitor canvas").evaluateAll(items => items.map(c => c.toDataURL()));
    if (cancel) {
      const expected = await capture();
      const distance = originalDistance;
      await page.mouse.move(x - distance / 2, y);
      await page.mouse.move(x + distance / 3, y);
      await loc('.trim-monitor[data-frames="2"]').waitFor();
      await ready();
      assert.notDeepEqual(await capture(), expected);
      const cached = Date.now();
      await page.mouse.move(x + distance, y);
      await loc('.trim-monitor[data-frames="6"]').waitFor();
      await ready();
      console.log("Trim preview ms", { firstPaint, replay: Date.now() - cached });
      assert.deepEqual(await capture(), expected);
    }
    await page.screenshot({path:path.join(root, "trim-" + mode + ".png")});
    if (cancel) {
      await keyboard("Escape");
      await page.mouse.up();
      await loc(".trim-monitor").waitFor({state:"hidden"});
    } else await save(() => page.mouse.up());
    if (mode === "slide") await page.keyboard.up("Shift");
  }
  await trimGesture("roll", true);
  assert.equal((await script()).video[0].out, 1);
  for (const mode of ["roll", "slip", "slide"]) {
    await trimGesture(mode);
    const edited = await script();
    const mid = edited.video[1];
    assert.ok(Math.abs(mid.in - (mode === "slide" ? 1 : 1.2)) < 0.0001);
    assert.ok(Math.abs(mid.out - (mode === "slip" ? 3.2 : 3)) < 0.0001);
    for (const sound of edited.originals.filter(c => c.videoId === mid.id)) {
      assert.ok(Math.abs(sound.start - (mode === "slip" ? 1 : 1.2)) < 0.0001);
      assert.ok(Math.abs(sound.in - mid.in) < 0.0001);
    }
    await save(() => keyboard("Control+z"));
  }
  await keyboard("a");
  await save(() => keyboard("Control+z"));
  await save(() => keyboard("Control+z"));
  assert.equal((await script()).video.length, 1);
  await keyboard("Home");
  await page.waitForFunction(() => document.querySelector(".clock b").textContent === "00:00:00:00");
  await clickFilmName();
  console.log("Roll, slip, slide, cancel and linked audio passed");
  const beforeView = await script();
  await loc(".track-display").click();
  assert.ok(await loc(".track-display-list").evaluate(el => el.scrollWidth <= el.clientWidth));
  await loc(".track-display-list input[name=wave]").fill("250");
  assert.equal(await loc(".track-display-list output").innerText(), "250%");
  await loc(".track-display-list input[name=filmstrip]").uncheck();
  await loc(".filmstrip").waitFor({state:"detached"});
  await loc(".track-display-list input[name=filmstrip]").check();
  await loc(".track-display-list button").click();
  await keyboard("Escape");
  await loc(".track-display-list:popover-open").waitFor({state:"hidden"});
  assert.deepEqual(await script(), beforeView);
  await clickFilmName();
  await keyboard("Shift+k");
  const curve = loc(".curve-field");
  await curve.waitFor();
  const curveRect = await curve.boundingBox();
  const curveY = curveRect.y + curveRect.height / 2;
  await save(() => page.mouse.dblclick(curveRect.x + curveRect.width / 4, curveY));
  await save(() => page.mouse.dblclick(curveRect.x + curveRect.width / 2, curveY - 16));
  assert.equal((await script()).video[0].keys.zoom.length, 2);
  const firstPoint = loc(".curve-point").first();
  await save(() => drag(".curve-point:first-of-type", curveRect.width / 12, -8));
  const moved = (await script()).video[0].keys.zoom[0];
  assert.ok(Math.abs(moved.time - 40 / 30) < 0.001 && moved.value > 100);
  await page.screenshot({path:path.join(root, "curve.png")});
  const beforeGroup = (await script()).video[0].keys.zoom;
  await page.mouse.move(curveRect.x + curveRect.width * .15, curveRect.y + 1);
  await page.mouse.down();
  await page.mouse.move(curveRect.x + curveRect.width * .7, curveRect.y + curveRect.height - 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll(".curve-point[aria-pressed=true]").length === 2);
  const firstHandle = await firstPoint.boundingBox();
  await page.mouse.move(firstHandle.x + 7, firstHandle.y + 7);
  await page.mouse.down();
  await page.mouse.move(firstHandle.x + curveRect.width / 10, firstHandle.y, { steps: 4 });
  await keyboard("Escape");
  await page.mouse.up();
  assert.deepEqual((await script()).video[0].keys.zoom, beforeGroup);
  await save(() => drag(".curve-point:first-of-type", curveRect.width / 8, 12));
  const shifted = (await script()).video[0].keys.zoom;
  for (const [i, key] of beforeGroup.entries()) {
    assert.ok(Math.abs(shifted[i].time - key.time - .5) < .001);
    assert.equal(shifted[i].value, key.value);
    assert.equal(shifted[i].ease, key.ease);
  }
  await save(() => keyboard("Control+z"));
  assert.deepEqual((await script()).video[0].keys.zoom, beforeGroup);
  await clickFilmName();
  await curve.click({ position: { x: curveRect.width * .1, y: 3 } });
  await firstPoint.focus();
  await save(() => keyboard("ArrowRight"));
  const copiedKeys = (await script()).video[0].keys.zoom;
  assert.ok(Math.abs(copiedKeys[0].time - 41 / 30) < 0.001);
  await keyboard("Control+c");
  await firstPoint.focus();
  await save(() => keyboard("Delete"));
  assert.equal((await script()).video[0].keys.zoom.length, 1);
  assert.equal((await script()).video.length, 1);
  await keyboard("Shift+k");
  await curve.waitFor({state:"hidden"});
  for (let i = 0; i < 5; i++) await save(() => keyboard("Control+z"));
  assert.deepEqual((await script()).video, beforeView.video);
  await clickFilmName();
  await keyboard("Alt+v");
  await save(() => loc(".paste-options button[type=submit]").click());
  const withKeys = await script();
  assert.deepEqual(withKeys.video[0].keys.zoom, copiedKeys);
  assert.deepEqual(withKeys.originals, beforeView.originals);
  await save(() => keyboard("Control+z"));
  assert.deepEqual((await script()).video, beforeView.video);
  await clickFilmName();
  console.log("Picture replacement, display settings, keyframe editing, attribute paste and undo passed");
  assert.equal(await loc(".track-label .add-track").count(), 0);
  assert.equal(await loc(".lanes .videos .add-track-row").count(), 1);
  assert.equal(await loc(".strip .audios .add-track-row").count(), 1);
  assert.equal(await loc(".track-splitter").count(), 2);
  const videoAdd = await loc(".lanes .videos .add-track-row").boundingBox();
  const audioAdd = await loc(".lanes .audios .add-track-row").boundingBox();
  assert.ok(videoAdd.y < (await loc(".lanes .videos .track-label").last().boundingBox()).y);
  assert.ok(
    audioAdd.y > (await loc(".lanes .audios .track-label").first().boundingBox()).y,
  );
  // Start measuring interpolation only once the decoder has advanced past the seek.
  const playbackStart = await loc(".clock b").textContent();
  await page.keyboard.press("l");
  await page.waitForFunction(clock => document.querySelector(".clock b").textContent !== clock, playbackStart);
  const motion = await page.evaluate(async () => {
    const samples = [];
    for (let i = 0; i < 30; i++) {
      await new Promise(requestAnimationFrame);
      samples.push([
        document.querySelector(".playhead").getBoundingClientRect().x,
        document.querySelector(".clock b").textContent,
      ]);
    }
    return [new Set(samples.map((s) => s[0])).size, new Set(samples.map((s) => s[1])).size];
  });
  console.log("Playhead positions / video frames", motion);
  assert.ok(motion[0] > motion[1] && motion[1] > 1);
  await page.keyboard.press("k");
  await page.waitForTimeout(180);
  const pausedX = (await loc(".playhead").boundingBox()).x;
  await page.waitForTimeout(120);
  assert.equal((await loc(".playhead").boundingBox()).x, pausedX);
  // The preview audio must stay seekable so playback can resume from the middle.
  const midpoint = await loc(".preview-seek").evaluate((el) => {
    const value = Math.round(Number(el.max) / 2);
    el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return value;
  });
  await page.waitForTimeout(350);
  const beforeResume = await loc(".clock b").textContent();
  assert.notEqual(beforeResume, "00:00:00:00");
  await loc(".transport .play").click();
  await page.waitForFunction(
    (clock) => document.querySelector(".clock b").textContent !== clock,
    beforeResume,
  );
  await loc(".transport .play").click();
  await page.waitForTimeout(150);
  await page.keyboard.press("Shift+ArrowLeft");
  const widths = await loc(".asset-tabs button").evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().width),
  );
  assert.equal(widths.length, 6);
  assert.ok(Math.max(...widths) - Math.min(...widths) < 1);
  const tabSpace = await loc(".asset-tabs").evaluate(el => {
    const style = getComputedStyle(el);
    return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      - parseFloat(style.columnGap) * (el.children.length - 1);
  });
  assert.ok(Math.abs(widths.reduce((a, b) => a + b) - tabSpace) < 1);
  const initial = await loc(".library").boundingBox();
  await drag(".split-materials", 48);
  assert.ok((await loc(".library").boundingBox()).width > initial.width + 40);
  assert.equal(await loc(".workspace .fold").count(), 0);
  for (const [key, selector] of [
    ["materials", ".library"],
    ["preview", ".preview"],
    ["inspector", ".properties"],
    ["timeline", ".timeline"],
  ]) {
    await loc(".view-menu").click();
    const button = loc(".view-menu-list button[data-pane=" + key + "]");
    await button.click();
    assert.equal(await loc(selector).isVisible(),false);
    await button.click();
    await page.keyboard.press("Escape");
    await loc(selector + " .pane-title > h2").dblclick();
    assert.ok((await loc(selector).boundingBox()).width > 1500);
    await loc(selector + " .pane-title > h2").dblclick();
  }
  await loc(".view-menu").click();
  await loc("button[data-pane=materials]").click();
  await loc("button[data-pane=inspector]").click();
  await page.keyboard.press("Escape");
  await page.screenshot({ path: path.join(root, "folded.png") });
  await loc(".view-menu").click();
  await loc("button[data-pane=materials]").click();
  await page.keyboard.press("Escape");
  await clickFilmName();
  await loc(".properties .inspector").waitFor();
  const tabs = () => loc(".inspector-tabs button").allTextContents();
  assert.deepEqual(await tabs(), ["视频", "音频", "特效"]);
  await loc('[data-tab="original"]').click();
  assert.equal(await loc(".linked-streams option").count(), 2);
  await loc('[data-tab="video"]').click();
  const title = await loc(".viewer-title").boundingBox();
  const preview = await loc(".preview").boundingBox();
  const menu = await loc(".frame-tools").boundingBox();
  const transport = await loc(".transport").boundingBox();
  assert.ok(Math.abs(title.x + title.width / 2 - preview.x - preview.width / 2) < 2);
  assert.equal(await loc(".viewer-title").textContent(), "预览 · dual.mp4");
  assert.ok(menu.x - preview.x < 12 && menu.y >= transport.y);
  const viewZoom = loc(".view-zoom");
  const zoomOptions = loc(".view-zoom-list [role=menuitemradio]");
  const inset = await loc(".preview .pane-title").evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  assert.ok(Math.abs((await viewZoom.boundingBox()).x - preview.x - inset) <= 1);
  assert.match(await viewZoom.innerText(), /^\d+%$/);
  const fitCanvas = () => page.waitForFunction(() => {
    const stage = document.querySelector(".preview .stage").getBoundingClientRect();
    const canvas = document.querySelector(".preview .screen canvas").getBoundingClientRect();
    return canvas.width <= stage.width + 0.1 && canvas.height <= stage.height + 0.1 &&
      Math.min(Math.abs(canvas.width - stage.width), Math.abs(canvas.height - stage.height)) < 0.1;
  });
  const canvasAt = (scale, width = 1920, height = 1080) => page.waitForFunction((expected) => {
    const canvas = document.querySelector(".preview .screen canvas");
    const rect = canvas.getBoundingClientRect();
    return canvas.width > 0 && canvas.height > 0 &&
      Math.abs(rect.width * devicePixelRatio - expected.width) < 0.1 &&
      Math.abs(rect.height * devicePixelRatio - expected.height) < 0.1;
  }, { width: width * scale, height: height * scale });
  await fitCanvas();
  await viewZoom.click();
  assert.deepEqual(await zoomOptions.evaluateAll((options) => options.map((element) => element.dataset.scale)),
    ["fit", "0.0625", "0.125", "0.25", "0.5", "0.75", "1", "2", "3"]);
  assert.equal(await zoomOptions.first().getAttribute("aria-checked"), "true");
  await loc('.view-zoom-list [data-scale="2"]').click();
  await canvasAt(2);
  await page.keyboard.press("Alt+Shift+z");
  await canvasAt(1);
  const device = await page.context().newCDPSession(page);
  await device.send("Emulation.setDeviceMetricsOverride", {
    width: 1500, height: 940, deviceScaleFactor: 2, mobile: false,
  });
  await page.waitForFunction(() => devicePixelRatio === 2);
  await canvasAt(1);
  await page.keyboard.press("z");
  await fitCanvas();
  await device.send("Emulation.setDeviceMetricsOverride", {
    width: 1540, height: 940, deviceScaleFactor: 1, mobile: false,
  });
  await device.detach();
  await page.waitForFunction(() => devicePixelRatio === 1);
  const toggleTool = loc(".frame-tools > .icon");
  assert.equal(await toggleTool.getAttribute("aria-pressed"), "false");
  await toggleTool.click();
  await loc(".frame-box").waitFor();
  await loc(".choose-tool").click();
  await page.screenshot({ path: path.join(root, "viewer-tools.png") });
  await page.keyboard.press("Escape");
  await toggleTool.click();
  await loc(".frame-box").waitFor({ state: "hidden" });
  await toggleTool.click();
  await loc(".frame-box:not(.crop)").waitFor();
  await tool("zoom");
  await save(() => loc(".apply-zoom").click());
  assert.equal((await script()).video[0].dynamicZoom.to, 125);
  await save(() => loc('.zoom-params [title="反转缩放方向"]').click());
  assert.equal((await script()).video[0].dynamicZoom.from, 125);
  await save(() => loc('.zoom-params [title="移除动态缩放"]').click());
  await tool("effects");
  await save(async () => {
    const input = loc(".frame-params input[name=brightness]");
    await input.fill("80");
    await input.press("Enter");
  });
  assert.equal((await script()).video[0].transform.brightness, 80);
  await save(() => loc(".frame-params button").click());
  await loc(".choose-tool").click();
  assert.equal(await loc('[data-tool="label"]').count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await loc('[data-tab="overlay"]').count(), 0);
  await clickFilmName();
  await tool("move");
  const videoRow = await loc(".video-track").boundingBox();
  const audioRow = await loc(".originals").first().boundingBox();
  assert.ok(videoRow.height <= 64 && audioRow.height <= 48);
  assert.ok(audioRow.y - videoRow.y - videoRow.height < 8);
  assert.ok(videoRow.y - (await loc(".strip .videos").boundingBox()).y > 20);
  assert.equal(await loc(".ruler-space button").count(), 0);
  await save(async () => {
    const zoom = loc('.frame-params input[name="zoom"]');
    await zoom.fill("95");
    await zoom.press("Enter");
  });
  assert.equal((await script()).video[0].transform.zoom, 95);
  await save(() => loc(".frame-params button").click());
  assert.equal((await script()).video[0].transform.zoom, 100);
  const box = await loc(".frame-box").boundingBox();
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 4, cy + 4);
  await loc(".snap-x").waitFor();
  await loc(".snap-y").waitFor();
  assert.ok(Math.abs((await loc(".snap-x").boundingBox()).x - cx) < 1);
  assert.ok(Math.abs((await loc(".snap-y").boundingBox()).y - cy) < 1);
  await page.screenshot({ path: path.join(root, "snapping.png") });
  await page.keyboard.down("Alt");
  await loc(".snap-x").waitFor({ state: "hidden" });
  await save(() => page.mouse.up());
  await page.keyboard.up("Alt");
  assert.ok((await script()).video[0].transform.x > 0);
  await save(() => loc(".frame-params button").click());
  await save(() => drag(".frame-box", 24, 8));
  assert.ok((await script()).video[0].transform.x > 0);
  await save(() => drag(".frame-box [data-edge=tl]", 38, 32));
  assert.ok((await script()).video[0].transform.zoom < 100);
  await tool("crop");
  await toggleTool.click();
  await loc(".frame-box").waitFor({ state: "hidden" });
  await toggleTool.click();
  await loc(".frame-box.crop").waitFor();
  await save(() => drag(".frame-box [data-edge=l]", 36));
  assert.ok((await script()).video[0].transform.cropLeft > 0);
  const beforeClock = await loc(".clock b").textContent();
  await checkFit();
  // Use a fixed scale for the pixel-based drag and snap checks below.
  const fitWidth = (await loc(".film").boundingBox()).width;
  await save(() => drag(".film", 32));
  assert.ok(Math.abs((await loc(".film").boundingBox()).width - fitWidth) < 1);
  assert.equal(await page.evaluate(() => getSelection().toString()), "");
  await save(() => page.keyboard.press("Control+z"));
  await loc(".zoom-tools input").fill("6.6");
  const originalState = await script();
  assert.ok(originalState.originals.every((a) => a.videoId === originalState.video[0].id));
  await save(() => drag(".film", 70));
  const synced = await script();
  assert.ok(
    synced.originals.every((a) => Math.abs(a.start - synced.video[0].gap) < 1e-6 && a.start > 0),
  );
  await save(() => page.keyboard.press("Control+z"));
  await save(() => drag(".film .out", -30));
  const trimmed = await script();
  assert.ok(
    trimmed.originals.every(
      (a, i) =>
        Math.abs(originalState.originals[i].out - a.out - (4 - trimmed.video[0].out)) < 1e-6,
    ),
  );
  await save(() => page.keyboard.press("Control+z"));
  await clickFilmName();
  await save(() => page.keyboard.press("Control+b"));
  const halves = await script();
  assert.equal(halves.originals.length, 4);
  for (const v of halves.video)
    assert.equal(halves.originals.filter((a) => a.videoId === v.id).length, 2);
  await save(() => page.keyboard.press("Control+z"));
  await save(() => drag('[data-audio-lane="0"] .segment', 40));
  const audioMoved = await script();
  assert.ok(audioMoved.video[0].gap > 0);
  assert.ok(audioMoved.originals.every((a) => a.start === audioMoved.video[0].gap));
  await save(() => page.keyboard.press("Delete"));
  assert.equal((await script()).video.length, 0);
  assert.equal((await script()).originals.length, 0);
  await save(() => page.keyboard.press("Control+z"));
  await save(() => page.keyboard.press("Control+z"));
  await clickFilmName();
  await save(() => loc(".link-av").click());
  assert.deepEqual(await tabs(), ["视频", "特效"]);
  await save(() => drag('[data-audio-lane="0"] .segment', 32));
  const offset = (await script()).originals[0].start;
  assert.ok(offset > 0);
  // The track header opens the mixer. The clip inspector only shows audio.
  assert.deepEqual(await tabs(), ["音频"]);
  await loc(".film").click({ modifiers: ["Control"] });
  await save(() => loc(".link-av").click());
  assert.equal((await script()).originals.filter((a) => a.videoId).length, 1);
  await save(() => drag(".film", 45));
  const rejoined = await script();
  assert.ok(Math.abs(rejoined.originals[0].start - rejoined.video[0].gap - offset) < 1e-6);
  assert.equal(rejoined.originals[1].start, 0);
  for (let i = 0; i < 3; i++) await save(() => page.keyboard.press("Control+z"));
  await clickFilmName();
  await loc(".originals .segment")
    .first()
    .click({ ...audioBody, modifiers: ["Control"] });
  await loc(".originals .segment")
    .nth(1)
    .click({ ...audioBody, modifiers: ["Control"] });
  await save(() => loc(".link-av").click());
  assert.equal((await script()).originals.filter((a) => a.videoId).length, 2);
  await save(() => loc(".link-av").click());
  await clickFilmName();
  await page.waitForTimeout(250);
  const filmWidth = (await loc(".film").boundingBox()).width;
  await save(() => drag(".film", 940));
  const beyond = (await state()).tracks["zh-CN"];
  assert.equal(await loc(".viewer-title").textContent(), "预览 · Footage");
  assert.ok(beyond.video[0].start > 9);
  assert.equal(beyond.pictureEnd, beyond.video[0].start + 4);
  assert.equal(await loc(".clock b").textContent(), beforeClock);
  assert.ok(Math.abs((await loc(".film").boundingBox()).width - filmWidth) < 1);
  assert.equal(await loc(".scroll").evaluate((el) => el.scrollLeft), 0);
  await save(() => page.keyboard.press("Control+z"));
  await save(() => drag(".film", 70));
  assert.equal(await loc(".clock b").textContent(), beforeClock);
  assert.ok(Math.abs((await loc(".film").boundingBox()).width - filmWidth) < 1);
  await save(() => page.keyboard.press("Control+z"));
  assert.equal((await script()).video[0].gap, 0);
  await save(() => page.keyboard.press("Control+Shift+z"));
  await save(() => page.keyboard.press("Control+s"));
  assert.ok((await script()).video[0].gap > 0);
  await loc(".notice .icon").click();
  await page.screenshot({ path: path.join(root, "transform.png") });
  await page.keyboard.press("b");
  await loc('.timeline[data-blade="true"] .blade-guide').waitFor({ state: "attached" });
  assert.equal(await loc(".film").count(), 1);
  const head = await loc(".playhead").boundingBox();
  const cutY = videoRow.y + videoRow.height / 2;
  const cutX = head.x + 6;
  await page.mouse.move(cutX, cutY);
  await loc('.blade-guide[data-snapped="true"]').waitFor();
  assert.equal(await loc(".blade-guide").textContent(), beforeClock);
  await page.keyboard.down("Alt");
  await loc('.blade-guide[data-snapped="false"]').waitFor();
  await page.keyboard.up("Alt");
  await loc('.blade-guide[data-snapped="true"]').waitFor();
  await page.screenshot({ path: path.join(root, "blade.png") });
  await save(() => page.mouse.click(cutX, cutY));
  assert.equal(await loc(".film").count(), 2);
  const snappedCut = (await state()).tracks["zh-CN"].video[1].start;
  assert.ok(Math.abs(snappedCut - Number(await loc(".preview-seek").inputValue()) / 30) < 0.001);
  await page.keyboard.press("Escape");
  await loc('.transport [title^="上一个剪辑点"]').click();
  await page.waitForFunction(() => +document.querySelector(".preview-seek").value < 30);
  const firstEdit = await loc(".clock b").textContent();
  await loc('.transport [title^="下一个剪辑点"]').click();
  await page.waitForFunction(
    (clock) => document.querySelector(".clock b").textContent === clock,
    beforeClock,
  );
  await loc(".preview-seek").click({ position: { x: 10, y: 5 } });
  // The native range changes before the player finishes seeking.
  await page.waitForFunction(() => document.querySelector(".clock b").textContent < "00:00:00:10");
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(
    (clock) => document.querySelector(".clock b").textContent === clock,
    firstEdit,
  );
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(
    (clock) => document.querySelector(".clock b").textContent === clock,
    beforeClock,
  );
  await save(() => page.keyboard.press("Control+z"));
  await save(() => page.keyboard.press("Control+y"));
  await save(() => page.keyboard.press("Control+z"));
  await page.getByRole("button", { name: "吸附", exact: true }).click();
  await page.keyboard.press("b");
  await loc(".blade-guide").waitFor({ state: "attached" });
  await page.mouse.move(cutX, cutY);
  await loc('.blade-guide[data-snapped="false"]').waitFor();
  await save(() => page.mouse.click(cutX, cutY));
  assert.equal(await loc(".film").count(), 2);
  assert.ok((await state()).tracks["zh-CN"].video[1].start > snappedCut);
  await page.keyboard.press("n");
  await page.keyboard.press("a");
  await save(() => page.keyboard.press("Control+z"));
  await page.getByRole("button", { name: "剪刀工具" }).click();
  const audioY = audioRow.y + audioRow.height / 2;
  await page.mouse.move(cutX, audioY);
  await loc('.blade-guide[data-snapped="true"]').waitFor();
  await save(() => page.mouse.click(cutX, audioY));
  const audioCuts = (await script()).originals;
  assert.equal(audioCuts.length, 3);
  assert.ok(Math.abs(audioCuts[1].start - snappedCut) < 1e-8);
  await page.keyboard.press("Escape");
  await save(() => page.keyboard.press("Control+z"));
  await save(() => loc('.videos [title="添加视频轨"]').first().click());
  const v1 = await loc("[data-video-lane='0']").boundingBox(),
    v2 = await loc("[data-video-lane='1']").boundingBox();
  await save(() => drag(".film", 0, v2.y - v1.y));
  assert.equal((await script()).video[0].lane, 1);
  await save(() => loc('.lanes .videos [title="隐藏轨道"]').first().click());
  assert.ok((await state()).tracks["zh-CN"].video[0].hidden);
  await save(() => page.keyboard.press("Control+z"));
  await save(() => page.keyboard.press("Control+z"));
  await save(() => page.keyboard.press("Control+z"));
  await loc(".originals .segment").first().click(audioBody);
  const mute = () => loc(".properties .inspector > .row button").first().click();
  await save(mute);
  await loc(".originals .segment").nth(1).click(audioBody);
  await save(mute);
  const mix = await fetch(base + "mix?project=footage&locale=zh-CN");
  assert.ok(mix.ok);
  const pcm = Buffer.from(await mix.arrayBuffer());
  assert.equal(mix.headers.get("accept-ranges"), "bytes");
  assert.equal(mix.headers.get("content-length"), String(pcm.length));
  const slice = await fetch(base + "mix?project=footage&locale=zh-CN", {
    headers: { Range: "bytes=100-199" },
  });
  assert.equal(slice.status, 206);
  assert.equal(slice.headers.get("content-range"), "bytes 100-199/" + pcm.length);
  assert.deepEqual(Buffer.from(await slice.arrayBuffer()), pcm.subarray(100, 200));
  let crossings = 0;
  for (let i = 5000; i < 197000; i += 4)
    if (pcm.readInt16LE(i) < 0 && pcm.readInt16LE(i + 4) >= 0) crossings++;
  assert.ok(Math.abs(crossings - 880) < 5, "Expected stream 2: " + crossings);
  await save(async () => {
    await loc('.asset-tabs button[title="字幕"]').click();
    await loc(".library .pane-title").getByRole("button", { name: "添加字幕" }).click();
  });
  await save(() => loc("textarea[name=zh-CN]").fill("手打字幕测试"));
  const caption = loc(".vo-clip.caption");
  await save(() => loc(".caption-style select").selectOption("SimSun"));
  await save(async () => {
    const input = loc('.caption-style input[name="outline"]');
    await input.fill("3");
    await input.press("Enter");
  });
  await save(() => loc('.caption-style input[name="color"]').fill("#ffc120"));
  assert.deepEqual((await script()).lines[0].style, {
    font: "SimSun",
    outline: 3,
    color: "#ffc120",
  });
  await page.screenshot({ path: path.join(root, "caption.png") });
  await caption.click();
  await keyboard("Control+c");
  await seekFrame("00:00:01:00");
  await save(() => keyboard("Control+v"));
  const copied = (await script()).lines;
  assert.equal(copied.length, 2);
  assert.notEqual(copied[1].id, copied[0].id);
  assert.deepEqual(copied[1].text, copied[0].text);
  assert.deepEqual(copied[1].style, copied[0].style);
  assert.equal(copied[1].binding["zh-CN"].start, 1);
  await save(() => keyboard("Control+z"));
  assert.equal((await script()).lines.length, 1);
  await save(() => keyboard("Control+y"));
  assert.deepEqual((await script()).lines, copied);
  await save(() => keyboard("Control+z"));
  await seekFrame("00:00:00:00");
  console.log("Independent caption copy, undo and redo passed");
  const original = loc(".originals .segment").nth(1);
  await caption.click();
  await original.click({ ...audioBody, modifiers: ["Control"] });
  await loc(".binding-menu").click();
  await save(() => page.getByText("绑定到语音起点", { exact: true }).click());
  let track = (await state()).tracks["zh-CN"];
  assert.equal(track.cues[0].text, "手打字幕测试");
  assert.ok(Math.abs(track.cues[0].end - 4) < 0.06);
  assert.equal(track.clips[0].link.id, track.originals[1].id);
  await save(() => drag(".vo-clip.caption", 30));
  track = (await state()).tracks["zh-CN"];
  assert.ok(track.originals[1].start > 0);
  assert.equal(track.originals[1].start, track.cues[0].start);
  await caption.click();
  await loc(".binding-menu").click();
  await save(() => page.getByText("解除绑定", { exact: true }).click());
  assert.equal((await script()).lines[0].binding["zh-CN"].kind, "free");
  const addAudio = async () => {
    await loc(".lanes .audios .add-track-row").click();
    await save(() => loc('.track-format-labels-list [data-channels="2"]').click());
  };
  await loc('.asset-tabs button[title="音频"]').click();
  await addAudio();
  await save(() => loc(".library .sound-add input").setInputFiles(music));
  const musicClip = loc(".originals .audio-clip-label").filter({ hasText: "sound.wav" }).first();
  await musicClip.waitFor();
  const beforeAudioPreview = await script();
  await loc('.monitor-sound[aria-label*="sound.wav"]').first().click();
  await page.waitForFunction(() => document.querySelector(".source-monitor audio")?.readyState >= 2);
  assert.equal(await loc(".source-monitor video").count(), 0);
  await keyboard("Escape");
  await loc(".source-monitor").waitFor({ state: "detached" });
  assert.deepEqual(await script(), beforeAudioPreview);
  const waveAudio = (await script()).originals.at(-1);
  const waveform = await fetch(base + "waveform?" + new URLSearchParams({
    project: "footage", file: waveAudio.source, stream: String(waveAudio.stream),
  }));
  assert.ok(waveform.ok);
  const { step, peaks } = await waveform.json();
  assert.ok(peaks.slice(0, Math.floor(0.4 / step)).every((peak) => peak < 0.001));
  assert.ok(peaks.slice(Math.ceil(0.65 / step)).some((peak) => peak > 0.1));
  await page.waitForFunction(() => {
    const label = [...document.querySelectorAll(".audio-clip-label")]
      .find((element) => element.textContent.includes("sound.wav"));
    const canvas = label?.parentElement?.querySelector("canvas");
    if (!canvas) return false;
    const ctx = canvas.getContext("2d");
    const hasInk = (x, width) => ctx.getImageData(x, canvas.height / 2 - 4, width, 1).data
      .some((value, index) => index % 4 === 3 && value > 0);
    const quarter = Math.floor(canvas.width / 4);
    return quarter > 0 && !hasInk(0, quarter) && hasInk(2 * quarter, quarter);
  });
  const gainHandle = musicClip.locator("..").locator(".clip-gain");
  const gainBox = await gainHandle.boundingBox();
  const gainX = gainBox.x + gainBox.width / 2;
  const gainY = gainBox.y + gainBox.height / 2;
  await save(async () => {
    await page.mouse.move(gainX, gainY);
    await page.mouse.down();
    await page.mouse.move(gainX, gainY - 20, { steps: 4 });
    assert.match(await gainHandle.locator("output").innerText(), /\+7\.0 dB/);
    await page.mouse.up();
  });
  const changedSound = (await script()).originals.find((clip) => clip.id === waveAudio.id);
  assert.deepEqual(changedSound, { ...waveAudio, gainDb: 7 });
  await save(() => page.keyboard.press("Control+z"));
  await addAudio();
  await save(() => loc(".library .sound-add input").setInputFiles(music));
  assert.deepEqual(
    (await script()).originals.slice(-2).map((c) => c.lane),
    [2, 3],
  );
  await save(() =>
    loc(".library .asset[draggable=true]")
      .last()
      .dragTo(loc('[data-audio-lane="3"]'), { targetPosition: { x: 325, y: 8 } }),
  );
  const dropped = (await script()).originals.at(-1);
  assert.equal(dropped.lane, 3);
  assert.ok(dropped.start > 0);
  assert.equal(await loc(".timeline .workflow").count(), 0);
  await loc(".project-name").click();
  await loc(".project-name-list .project-settings").click();
  await loc(".project-dialog").getByRole("tab", { name: "视频本地化" }).click();
  await loc('[name="workflow-zh-CN"]').selectOption("voice");
  await save(() => loc(".project-dialog button[type=submit]").click());
  await loc(".project-dialog").waitFor({ state: "hidden" });
  await caption.click();
  await save(() => loc('select[name="workflow"]').selectOption("script"));
  assert.equal((await state()).tracks["zh-CN"].picturePlan[0].workflow, "script");
  assert.equal((await script()).settings.workflows["zh-CN"], "voice");
  await page.reload();
  await loc(".originals .segment").nth(4).waitFor();
  await loc(".frame-tools > .icon").click();
  assert.ok((await loc(".library").boundingBox()).width > initial.width + 40);
  await page.screenshot({ path: path.join(root, "workspace.png") });
  const width = await loc(".film").evaluate((el) => el.clientWidth);
  await loc(".scroll").hover();
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, -150);
  await page.keyboard.up("Alt");
  await page.waitForFunction((w) => document.querySelector(".film").clientWidth > w, width);
  for (let i = 0; i < 6; i++) await addAudio();
  assert.equal(await loc(".audios .track-label").count(), 10);
  const audioGroup = loc(".strip .audios");
  const top = await audioGroup.evaluate((el) => el.scrollTop);
  assert.ok(top > 0);
  await audioGroup.hover();
  await page.mouse.wheel(0, -140);
  await page.waitForFunction((y) => document.querySelector(".lanes .audios").scrollTop < y, top);
  assert.equal(await loc(".strip .videos").evaluate((el) => el.scrollTop), 0);
  await save(() => loc('.lanes .audios [title="轨道静音"]').nth(1).click());
  assert.equal((await state()).tracks["zh-CN"].originals[1].muted, true);
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.waitForTimeout(200);
  for (const selector of [".preview .transport", ".frame-bar", ".timeline .pane-title"]) {
    assert.ok(await loc(selector).evaluate((el) => el.scrollWidth <= el.clientWidth), selector);
  }
  await page.screenshot({ path: path.join(root, "compact.png") });
  await loc(".zoom-tools button").first().click();
  await clickFilmName();
  await page.waitForFunction(() => Number(document.querySelector(".preview-seek").value) > 60);
  const clock = await loc(".clock b").textContent();
  await save(() => page.keyboard.press("m"));
  assert.equal(await loc(".clock b").textContent(), clock);
  assert.ok((await loc(".ruler-marker").getAttribute("title")).endsWith(clock));
  await keyboard("Shift+m");
  await loc(".marker-editor:popover-open").waitFor();
  await keyboard("Escape");
  await loc(".marker-editor:popover-open").waitFor({ state: "hidden" });
  assert.ok(await loc(".ruler-marker").evaluate(el => document.activeElement === el));
  await keyboard("Home");
  await page.waitForFunction(() => document.querySelector(".clock b").textContent === "00:00:00:00");
  await keyboard("Shift+ArrowDown");
  await page.waitForFunction(clock => document.querySelector(".clock b").textContent === clock, clock);
  await page.keyboard.press("Shift+ArrowLeft");
  async function returnToMarker() {
    await loc('.marker-tools [title="添加标记"]').waitFor();
    await loc(".ruler-marker").click();
    await loc(".marker-editor:popover-open").waitFor();
    await page.keyboard.press("Escape");
  }
  await returnToMarker();
  await page.waitForFunction(
    (clock) => document.querySelector(".clock b").textContent === clock,
    clock,
  );
  await page.keyboard.press("Shift+ArrowRight");
  await returnToMarker();
  await page.waitForFunction(
    (clock) => document.querySelector(".clock b").textContent === clock,
    clock,
  );
  await save(() => loc('.marker-tools [title="移除标记"]').click());
  assert.equal(await loc(".ruler-marker").count(), 0);
  await save(() => keyboard("Control+m"));
  await loc(".marker-editor:popover-open").waitFor();
  await keyboard("Escape");
  await loc(".marker-editor:popover-open").waitFor({ state: "hidden" });
  await keyboard("End");
  await loc('.marker-tools [title="添加标记"]').waitFor();
  await keyboard("Shift+ArrowUp");
  await page.waitForFunction(clock => document.querySelector(".clock b").textContent === clock, clock);
  await save(() => keyboard("Alt+m"));
  assert.equal(await loc(".ruler-marker").count(), 0);
  await loc('.zoom-tools [title="缩放到选中片段"]').click();
  await page.waitForFunction(
    () =>
      Math.abs(
        document.querySelector(".film").offsetWidth /
          document.querySelector(".scroll").clientWidth -
          0.82,
      ) < 0.01,
  );
  await loc(".monitor .dim + .mx-loudness-icon").waitFor();
  await loc(".monitor input").fill("50");
  const volume = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem("Footage/player")).volume);
  assert.equal(await volume(), 0.5);
  await loc(".monitor .dim").click();
  assert.equal(await volume(), 0.05);
  assert.equal(await loc(".monitor input").inputValue(), "50");
  assert.equal(await loc(".monitor .dim").getAttribute("aria-pressed"), "true");
  await loc(".monitor .dim").click();
  assert.equal(await volume(), 0.5);
  await loc(".zoom-tools button").first().click();
  await page.waitForFunction(() => {
    const el = document.querySelector(".scroll");
    return el.scrollWidth === el.clientWidth && el.scrollLeft === 0;
  });
  await loc(".project-name").click();
  await loc(".project-settings").click();
  const field = (name) => loc(".project-dialog [name=" + name + "]");
  await field("preset").selectOption({ label: "自定义" });
  await field("width").fill("640");
  await field("height").fill("360");
  const tab = (i) => loc(".project-dialog [role=tab]").nth(i).click();
  await field("fps").selectOption("25");
  await field("exportFps").selectOption("30");
  await tab(3);
  await field("cacheMB").selectOption("64");
  await tab(4);
  await field("fit").selectOption("cover");
  await field("filter").selectOption("bicubic");
  await field("retime").selectOption("flow");
  await tab(7);
  await field("channels").selectOption("1");
  await field("sampleRate").selectOption("44100");
  await tab(1);
  await field("quality").selectOption("0.5");
  await field("grid").check();
  await field("guides").check();
  await page.screenshot({ path: path.join(root, "settings.png") });
  await save(() => loc(".project-dialog button.primary").click());
  await loc('.view-guides[data-grid="true"][data-safe="true"]').waitFor();
  await loc('.screen canvas[width="320"][height="180"]').waitFor();
  await seekFrame("00:00:00:00");
  const prepare = loc(".preview-cache");
  await prepare.click();
  await loc('.preview-cache[aria-pressed=true]').waitFor();
  await prepare.click();
  await loc('.preview-cache[aria-pressed=false]').waitFor();
  await page.keyboard.press("Alt+Shift+z");
  await canvasAt(1, 640, 360);
  await page.keyboard.press("z");
  await fitCanvas();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(root, "guides.png") });
  await loc(".appbar .export").click();
  assert.equal(await loc(".dl-settings [name=preset]").inputValue(), "master");
  assert.match(await loc(".dl-settings footer").textContent(), /640 × 360 · 30 fps/);
  await page.keyboard.press("Escape");
  const snapshot = await state();
  assert.equal(snapshot.script.settings.retime, "flow");
  assert.equal(snapshot.videos[0].fps, 24);
  const audio = snapshot.script.originals.at(-1);
  const simultaneous = Array.from({ length: 20 }, (_, lane) => ({
    ...audio,
    id: "bed-" + lane,
    lane,
    start: 0,
    gainDb: -30,
  }));
  const layered = await fetch(base + "studio?project=footage", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: snapshot.revision,
      script: { ...snapshot.script, audioTracks: [], originals: simultaneous },
    }),
  });
  assert.equal((await layered.json()).tracks["zh-CN"].audioCount, 20);
  const mixed = await fetch(base + "mix?project=footage&locale=zh-CN");
  assert.ok(mixed.ok);
  assert.ok(
    Buffer.from(await mixed.arrayBuffer())
      .subarray(512)
      .some((v) => v !== 0),
  );
  const saved = await state();
  const source = saved.script.video[0].source;
  const short = await fetch(base + "studio?project=footage", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: saved.revision,
      script: {
        version: 1,
        project: "footage",
        settings: saved.script.settings,
        lines: [],
        video: [{ id: "demo", source, in: 0, out: 0.5, speed: 1 }],
        originals: [{ id: "sound", source, in: 0, out: 0.5, start: 0, speed: 1 }],
      },
    }),
  });
  assert.ok(short.ok, (await short.text()).slice(0, 120));
  const job = await (
    await fetch(base + "render?project=footage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"draft":false}',
    })
  ).json();
  for (let i = 0; i < 90 && job.status === "running"; i++) {
    await page.waitForTimeout(1000);
    Object.assign(job, await (await fetch(base + "job?id=" + job.id)).json());
  }
  assert.equal(job.status, "done", JSON.stringify(job));
  assert.equal(job.files.length, 2);
  for (const file of job.files) {
    const { streams } = JSON.parse(
      execFileSync(ffprobe.path, ["-v", "error", "-show_streams", "-of", "json", file]),
    );
    const video = streams.find((s) => s.codec_type === "video"),
      sound = streams.find((s) => s.codec_type === "audio");
    assert.deepEqual([video.width, video.height, video.avg_frame_rate], [640, 360, "30/1"]);
    assert.deepEqual([sound.channels, sound.sample_rate], [1, "44100"]);
    const frame = ff([
      "-ss",
      "0.11",
      "-i",
      file,
      "-frames:v",
      "1",
      "-vf",
      "scale=16:9",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    assert.ok(frame.some((c) => c > 180));
  }
  assert.deepEqual(errors, []);
  await loc(".app-menu").click();
  await loc(".switch-project").click();
  await loc('.app-menu-list a[href*="seed-geometry"]').click();
  await page.waitForURL("**/src/projects/seed-geometry?**");
  await loc(".film").first().waitFor();
  console.log("Editing, multistream mix, binding, workflows and layout passed");
} catch (e) {
  await page?.screenshot({ path: path.join(root, "fail.png") });
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
