import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import ffprobe from "@ffprobe-installer/ffprobe";

const root = await testDirectory("delivery");
const { server, origin } = await startTestServer(root, 5297, { hmr: true });
async function request(route, options) {
  const res = await fetch(origin + "/__scenotion/narration/" + route + "?project=footage", options);
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
const send = (data) => request("queue", { method: "POST", body: JSON.stringify(data) });
const ff = (...args) => execFileSync(ffmpeg.path, ["-v", "error", ...args]);
const streams = (file) =>
  JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-show_streams", "-of", "json", file]))
    .streams;
const browser = await chromium.launch({ channel: "msedge" });
try {
  const videos = [];
  for (const [name, source, tone] of [
    ["Sky.avi", "testsrc2", 440],
    ["Rose.ts", "color=red", 880],
  ]) {
    const file = path.join(root, name);
    ff(
      "-f",
      "lavfi",
      "-i",
      source + (source === "testsrc2" ? "=" : ":") + "size=640x360:rate=24:duration=1",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=" + tone + ":duration=1",
      "-c:v",
      name.endsWith("ts") ? "mpeg2video" : "mpeg4",
      "-c:a",
      "mp2",
      file,
    );
    const res = await fetch(
      origin + "/__scenotion/narration/footage?project=footage&name=" + name,
      {
        method: "POST",
        body: await readFile(file),
      },
    );
    if (!res.ok) throw Error(await res.text());
    videos.push((await res.json()).file);
  }
  const sound = path.join(root, "sound.aiff");
  ff("-f", "lavfi", "-i", "sine=frequency=220:duration=1", sound);
  const audio = await fetch(
    origin + "/__scenotion/narration/footage?project=footage&audio=1&name=sound.aiff",
    { method: "POST", body: await readFile(sound) },
  );
  assert.ok(audio.ok, await audio.text());
  const { script, revision } = await request("studio");
  const video = videos.map((source, lane) => ({
    id: "clip-" + lane,
    source,
    lane,
    in: 0,
    out: lane ? 0.5 : 1,
    speed: 1,
    gap: lane ? 0.25 : 0,
  }));
  Object.assign(script, {
    settings: {
      width: 640,
      height: 360,
      fps: 24,
      exportFps: 24,
      // The per-clip color check below compares the original SDR test pattern.
      management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
      quality: 1,
      languages: ["zh-CN", "en-US"],
      background: "#161820",
      grid: false,
      guides: false,
      fit: "contain",
      filter: "bilinear",
      retime: "sample",
      channels: 2,
      sampleRate: 48000,
    },
    video,
    markers: [{ time: 0.5, name: "Scene two", notes: "Edit note" }],
    originals: video.map(({ id, gap, ...clip }) => ({
      ...clip,
      videoId: id,
      start: gap,
      id: "sound-" + id,
    })),
    lines: [{ id: "intro", scene: "Footage", start: 0, end: 1, text: { "zh-CN": "交付测试" } }],
  });
  const saved = await request("studio", {
    method: "PUT",
    body: JSON.stringify({ script, revision }),
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const hardwareRequests = [];
  page.on("request", (r) => {
    const route = new URL(r.url()).pathname.split("/").at(-1);
    if (["hardware", "resources", "codecs", "export-devices"].includes(route))
      hardwareRequests.push(route);
  });
  setPageTimeouts(page, 18000);
  const errors = [];
  page.on("pageerror", (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  const loc = (selector) => page.locator(selector);
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await loc(".preview canvas").waitFor();
  assert.deepEqual(hardwareRequests, ["hardware"]);
  await page.keyboard.press("Alt+Shift+z");
  await loc('.preview .stage[data-view-scale="1"]').waitFor();
  const actual = await loc(".preview .screen").boundingBox();
  const markerGeometry = () =>
    loc(".ruler-marker svg").evaluate((icon) => {
      const bounds = icon.getBoundingClientRect();
      const ruler = icon.closest(".ruler").getBoundingClientRect();
      return [bounds.width, bounds.height, ruler.height, ruler.bottom - bounds.bottom];
    });
  async function dragHandle(handle, dx, dy, offsetX = 0) {
    const { x, y, width, height } = await handle.boundingBox();
    const startX = x + width / 2 + offsetX;
    const startY = y + height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + dx, startY + dy, { steps: 5 });
    await page.mouse.up();
  }
  async function checkTrackLabels(selector) {
    const handle = loc(".track-label-splitter");
    const labels = loc(selector);
    const initial = await labels.boundingBox();
    assert.equal((await handle.boundingBox()).width, 12);
    await dragHandle(handle, 42, 0, -5);
    assert.ok(Math.abs((await labels.boundingBox()).width - initial.width - 42) < 1);
    assert.equal(await handle.evaluate((el) => getComputedStyle(el, "::after").width), "4px");
    await handle.dblclick();
    assert.equal((await labels.boundingBox()).width, initial.width);
  }
  await checkTrackLabels(".tracks .lanes");
  const editHeight = (await loc(".lanes .videos .track-label").first().boundingBox()).height;
  const editorMarker = await markerGeometry();
  const projectName = await loc(".appbar .project-name").innerText();
  const projectLinks = async () => {
    await loc(".app-menu").click();
    await loc(".switch-project").click();
    await loc(".app-menu-list .hub-item").first().waitFor();
    const links = await loc(".app-menu-list a").evaluateAll((links) => links.map((link) => link.href));
    await page.keyboard.press("Escape");
    return links;
  };
  const toolbar = () =>
    loc(".appbar > button:not(.project-name)").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return [x, y, width, height];
      }),
    );
  const editorToolbar = await toolbar();
  const editorLinks = await projectLinks();
  await loc(".appbar .export").click();
  await loc(".dl-monitor canvas").waitFor();
  assert.equal(await loc(".dl-titles .dl-audio").count(), 0);
  const soundHead = loc(".dl-sounds .dl-head").first();
  assert.equal(await soundHead.locator(".dl-channels").innerText(), "2.0");
  const trackCode = await soundHead.locator(".track-actions b").boundingBox();
  const channels = await soundHead.locator(".dl-channels").boundingBox();
  const channelGap = channels.x - trackCode.x - trackCode.width;
  assert.ok(channelGap >= 0 && channelGap <= 8);
  assert.ok(channels.x + channels.width < (await soundHead.locator(".dl-solo").boundingBox()).x);
  assert.equal(await loc(".dl-picture .clip-duration").first().innerText(), "00:00:12");
  assert.equal(await loc(".dl-sounds .clip-duration").first().innerText(), "00:01:00");
  const checkLabels = async () => {
    for (const group of [".dl-sounds", ".dl-picture"]) {
      const actions = await loc(group + " .track-actions").first().boundingBox();
      const label = await loc(group + " .clip-name").first().boundingBox();
      assert.ok(Math.abs(actions.height - label.height) < 1 && Math.abs(actions.y - label.y) < 1,
        JSON.stringify({ actions, label }));
    }
  };
  await checkLabels();
  assert.equal(await soundHead.locator(".track-count").innerText(), "1 个片段");
  await soundHead.locator("b").click();
  assert.equal(await soundHead.getAttribute("data-active"), "true");
  await loc(".dl-tracks").screenshot({ path: path.join(root, "track-layout.png") });
  assert.deepEqual(await toolbar(), editorToolbar);
  await loc(".project-name").click();
  await loc(".project-settings").click();
  await loc(".project-dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  await loc(".project-dialog").waitFor({ state: "hidden" });
  assert.equal(await loc(".appbar .project-name").innerText(), projectName);
  assert.deepEqual(await projectLinks(), editorLinks);
  await loc(".dl-monitor canvas").waitFor();
  assert.equal(await loc(".frame-editor,.timeline,.properties").count(), 0);
  assert.equal(await loc(".dl-film button").count(), 2);
  assert.deepEqual(await markerGeometry(), editorMarker);
  assert.equal(await loc(".appbar [aria-pressed],.dl-title,.dl-settings header small").count(), 0);
  assert.equal(await loc(".dl-grid .fold").count(), 0);
  const checks = loc(".dl-checks");
  await checks.locator(":scope > summary").click();
  assert.match(await checks.innerText(), /项目预检/);
  const sourceCheck = checks.locator('[data-check-language="zh-CN"]');
  await sourceCheck.locator(":scope > .dl-check-link:enabled").first().waitFor();
  const pace = sourceCheck.locator(".dl-pace");
  await pace.locator("summary").click();
  assert.match(await pace.innerText(), /字\/秒/);
  await pace.locator("button").first().click();
  await pace.locator("summary").click();
  assert.equal(await checks.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await checks.locator(".dl-measure button").click();
  await checks.locator('[data-mix-level="zh-CN"]').waitFor();
  assert.match(await checks.innerText(), /LUFS/);
  assert.equal(await checks.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  const curve = sourceCheck.locator('.dl-mix-graph input[type="range"]');
  await curve.waitFor({ state: "attached" });
  assert.equal(await curve.isEnabled(), true);
  assert.equal(await checks.locator('[data-check-language="en-US"] .dl-mix-graph input').isDisabled(), true);
  await curve.focus();
  await curve.press("ArrowRight");
  assert.equal(await curve.inputValue(), "0.1");
  await loc(".dl-monitor .clock").filter({ hasText: "00:00:00:03" }).waitFor();
  await sourceCheck.locator('[data-point="checkMixPeak"]').click();
  const peakAt = Number(await curve.inputValue());
  await sourceCheck.locator('[data-point="checkMixLoudest"]').click();
  const loudestAt = Number(await curve.inputValue());
  await curve.press("Home");
  await loc(".dl-monitor .clock").filter({ hasText: "00:00:00:00" }).waitFor();
  await checks.screenshot({ path: path.join(root, "project-checks.png") });
  // Keep test reports out of the system clipboard.
  await page.evaluate(() => {
    let report = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text) { report = text; }, async readText() { return report; },
    } });
  });
  await checks.locator(":scope > button").click();
  await checks.getByText("已复制报告。").waitFor();
  const report = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.equal(report.project, "footage");
  assert.equal(report.levels.revision, report.revision);
  assert.equal(report.levels.languages.length, report.cuts.length);
  const measured = report.levels.languages.find(l => l.locale === "zh-CN");
  assert.equal(measured.history, undefined);
  assert.equal(measured.peakAt, peakAt);
  assert.equal(measured.loudestAt, loudestAt);
  assert.equal(report.cuts[0].firstWarnings[0].id, "intro");
  await page.evaluate(() => { delete navigator.clipboard; });
  await checks.locator(":scope > summary").click();
  for (const [headerSelector, statusSelector] of [
    [".dl-monitor > header", "span"],
    [".dl-queue > header", "small"],
  ]) {
    const header = loc(headerSelector);
    const box = await header.boundingBox();
    const status = await header.locator(`:scope > ${statusSelector}`).boundingBox();
    assert.ok(Math.abs(box.x + box.width - status.x - status.width - 10) < 1);
    assert.ok(Math.abs(box.y + box.height / 2 - status.y - status.height / 2) < 2);
  }
  const stripHeader = loc(".dl-strip > header");
  const stripTitle = stripHeader.locator("h2");
  const firstThumbnail = await loc(".dl-film button").first().boundingBox();
  assert.equal(await stripTitle.evaluate((node) => getComputedStyle(node).writingMode), "horizontal-tb");
  assert.ok(Math.abs((await stripTitle.boundingBox()).x - firstThumbnail.x) < 1);
  const stripHeaderBox = await stripHeader.boundingBox();
  assert.ok(stripHeaderBox.y + stripHeaderBox.height <= firstThumbnail.y);
  await loc(".view-menu").click();
  const panes = [
    ["settings", ".dl-settings"],
    ["preview", ".dl-monitor"],
    ["queue", ".dl-queue"],
    ["strip", ".dl-strip"],
    ["timeline", ".dl-tracks"],
  ];
  const paneToggle = (id) => loc(`.view-menu-list [data-pane="${id}"]`);
  for (const [id, selector] of panes) {
    const button = paneToggle(id);
    assert.equal(await button.getAttribute("aria-checked"), "true");
    await button.click();
    assert.equal(await button.getAttribute("aria-checked"), "false");
    await loc(selector).waitFor({ state: "hidden" });
    await button.click();
    await loc(selector).waitFor({ state: "visible" });
  }
  for (const [id] of panes.slice(1)) await paneToggle(id).click();
  assert.equal(await paneToggle("settings").isDisabled(), true);
  assert.equal((await loc(".dl-settings").boundingBox()).width, (await loc(".dl-grid").boundingBox()).width);
  for (const [id] of panes.slice(1)) await paneToggle(id).click();
  await loc(".view-menu").click();
  await loc(".dl-settings .pane-title").dblclick();
  await loc(".dl-monitor").waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await loc(".dl-monitor").waitFor({ state: "visible" });
  await checkTrackLabels(".dl-scale > b");
  for (const [side, card, dx, dy] of [
    ["settings", ".dl-settings", 48, 0],
    ["queue", ".dl-queue", -48, 0],
    ["strip", ".dl-strip", 0, -40],
    ["timeline", ".dl-tracks", 0, -48],
  ]) {
    const handle = loc(".dl-split-" + side);
    const dimension = dx ? "width" : "height";
    const initial = (await loc(card).boundingBox())[dimension];
    await dragHandle(handle, dx, dy);
    const resized = (await loc(card).boundingBox())[dimension];
    assert.ok(
      Math.abs(resized - initial - Math.abs(dx || dy)) < 1,
      side + " drag: " + [initial, resized],
    );
    await handle.dblclick();
    assert.ok(Math.abs((await loc(card).boundingBox())[dimension] - initial) < 1, side + " reset");
  }
  const stage = loc(".dl-monitor .stage");
  assert.equal(await stage.getAttribute("data-view-scale"), "fit");
  await page.keyboard.press("Alt+Shift+z");
  await loc('.dl-monitor .stage[data-view-scale="1"]').waitFor();
  assert.equal((await loc(".dl-monitor .screen").boundingBox()).width, actual.width);
  await page.keyboard.press("z");
  await loc('.dl-monitor .stage[data-view-scale="fit"]').waitFor();
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ArrowDown");
  await loc(".dl-monitor .clock").filter({ hasText: "00:00:00:06" }).waitFor();
  await page.keyboard.press("ArrowUp");
  await loc(".dl-monitor .clock").filter({ hasText: "00:00:00:00" }).waitFor();

  const groups = loc(".dl-group");
  const handles = loc(".dl-rows .track-splitter");
  assert.equal(await groups.count(), 3);
  assert.equal(await handles.count(), 2);
  async function checkBoundaries() {
    for (const i of [0, 1]) {
      const above = await groups.nth(i).boundingBox();
      const below = await groups.nth(i + 1).boundingBox();
      const handle = await handles.nth(i).boundingBox();
      assert.equal(above.y + above.height, below.y);
      assert.equal(handle.y + handle.height / 2, below.y);
    }
  }
  await checkBoundaries();
  const originalHeight = (await groups.nth(1).boundingBox()).height;
  const handle = await handles.last().boundingBox();
  await page.mouse.move(handle.x + 50, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 50, handle.y - 50, { steps: 5 });
  await page.mouse.up();
  assert.ok((await groups.nth(1).boundingBox()).height < originalHeight);
  await checkBoundaries();
  await groups.nth(1).hover();
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => document.querySelector(".dl-picture").scrollTop > 0);
  assert.equal(await groups.last().evaluate((el) => el.scrollTop), 0);
  await handles.last().dblclick();
  await handles.first().press("ArrowDown");
  assert.ok((await groups.nth(1).boundingBox()).height < originalHeight);
  await handles.first().dblclick();

  const pictureHeights = () => loc(".dl-picture .dl-lane").evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().height));
  const pictures = await pictureHeights();
  const soundHeight = (await loc(".dl-sounds .dl-lane").first().boundingBox()).height;
  const groupHeight = (await groups.nth(1).boundingBox()).height;
  await groups.nth(1).hover();
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -100);
  await page.waitForFunction((h) => document.querySelector(".dl-picture .dl-lane").getBoundingClientRect().height > h, pictures[0]);
  assert.deepEqual(await pictureHeights(), pictures.map((h) => h + 8));
  await checkLabels();
  assert.equal((await loc(".dl-sounds .dl-lane").first().boundingBox()).height, soundHeight);
  assert.equal((await groups.nth(1).boundingBox()).height, groupHeight);
  await checkBoundaries();
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Shift");
  await page.waitForFunction((h) => document.querySelector(".dl-picture .dl-lane").getBoundingClientRect().height === h, pictures[0]);

  await loc(".dl-scale .dl-bed").hover();
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, -180);
  await page.keyboard.up("Alt");
  await page.waitForFunction(() => document.querySelector(".dl-pan").scrollLeft > 0);
  const offset = await loc(".dl-pan").evaluate((el) => el.scrollLeft);
  const zoomedWidth = await loc(".dl-pan").evaluate((el) => el.scrollWidth);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await page.waitForFunction((old) => document.querySelector(".dl-pan").scrollLeft < old, offset);
  assert.equal(await loc(".dl-pan").evaluate((el) => el.scrollWidth), zoomedWidth);
  assert.deepEqual(await pictureHeights(), pictures);
  const ruler = await loc(".dl-scale .dl-bed").boundingBox();
  const cursor = await loc(".dl-cursor i").boundingBox();
  const audioGroup = await groups.last().boundingBox();
  assert.ok(Math.abs(cursor.x - ruler.x) < 1);
  assert.equal(cursor.y, ruler.y);
  assert.equal(cursor.y + cursor.height, audioGroup.y + audioGroup.height);
  assert.deepEqual(await markerGeometry(), editorMarker);
  const marker = await loc(".ruler-marker svg").boundingBox();
  assert.ok(Math.abs(marker.x + marker.width / 2 - (ruler.x + ruler.width / 2)) < 1);
  await loc(".ruler-marker").click();
  await loc(".dl-monitor .clock").filter({ hasText: "00:00:00:12" }).waitFor();
  assert.equal(await loc(".marker-editor").count(), 0);
  await loc(".dl-range input").fill("1");
  await loc(".dl-film button").last().click();
  await loc(".dl-film button[aria-current=true]").filter({ hasText: "Rose.ts" }).waitFor();
  await loc(".dl-in").click();
  assert.equal(await loc("[name=range]").inputValue(), "range");
  await loc("[name=range]").selectOption("whole");
  await loc(".dl-audio .dl-solo").last().click();
  assert.equal(await loc(".dl-audio").first().getAttribute("data-off"), "true");
  await loc(".dl-audio .dl-solo").last().click();
  const chapterMenu = loc('[name="chapters"]');
  assert.equal(await chapterMenu.inputValue(), "off");
  await chapterMenu.selectOption("markers");
  await loc(".dl-chapters summary").click();
  assert.match(await loc(".dl-chapters").innerText(), /Scene two/);
  assert.doesNotMatch(await loc(".dl-chapters").innerText(), /Edit note/);
  await chapterMenu.selectOption("off");
  const modes = loc(".dl-switch button");
  const encoder = loc(".dl-settings [name=encoder]");
  const preset = loc(".dl-settings [name=preset]");
  const resolution = loc(".dl-settings [name=scale]");
  assert.equal(await resolution.inputValue(), "timeline");
  const dimensions = await resolution.locator("option").evaluateAll(options =>
    options.map(option => [...option.children].map(span => span.textContent)));
  assert.deepEqual(dimensions[0], ["时间轴分辨率", "360p"]);
  assert.deepEqual(dimensions.find(([name]) => name === "640 × 360"), ["640 × 360", "360p"]);
  const areas = dimensions.slice(1).map(([name]) => name.split(" × ").reduce((n, side) => n * Number(side), 1));
  assert.deepEqual(areas, [...new Set(areas)].sort((a, b) => a - b));
  await resolution.selectOption("1");
  assert.equal(await resolution.inputValue(), "1");
  await resolution.selectOption("timeline");
  assert.equal(await resolution.inputValue(), "timeline");
  assert.equal(await modes.first().getAttribute("aria-pressed"), "true");
  assert.equal(await encoder.locator("option:checked").innerText(), "H.264");
  for (const id of ["share", "hevc", "av1", "master"]) {
    await preset.selectOption(id);
    assert.equal(await encoder.inputValue(), "auto");
    assert.equal(await encoder.locator("option:checked").innerText(),
      id === "hevc" ? "HEVC" : id === "av1" ? "AV1" : "H.264");
    assert.doesNotMatch(await encoder.getAttribute("data-tip") ?? "", /WebCodecs|FFmpeg/);
  }
  await modes.last().click();
  assert.equal(await encoder.locator("option[value=auto]").count(), 0);
  assert.equal(await encoder.inputValue(), "libx264");
  await modes.first().click();
  assert.equal(await encoder.inputValue(), "auto");
  await loc(".dl-settings [name=filename]").fill("交付演示");
  await loc(".dl-audio button").last().click();
  await loc(".dl-video .track-actions button").first().click();
  await loc(".dl-add").click();
  await loc(".dl-job").waitFor();
  const [first] = await request("queue");
  assert.equal(first.options.exportMode, "simple");
  assert.equal(first.options.manualEncoder, false);
  assert.deepEqual(first.options.hidden, [1]);
  assert.deepEqual(first.options.muted, [1]);
  assert.equal(first.options.range, undefined);
  assert.deepEqual(first.media, { resolution: "640 × 360", audio: true, subtitles: true });
  assert.match(await loc(".dl-job .dl-format").textContent(), /640 × 360/);
  assert.match(await loc(".dl-job .dl-outputs").textContent(), /AAC.*SRT/);
  const subtitle = index => loc(".dl-job").nth(index).locator(".dl-outputs [data-tip]");
  assert.equal(await subtitle(0).innerText(), "SRT");
  assert.match(await subtitle(0).getAttribute("data-tip"), /独立字幕文件 · SRT\n烧录字幕/);
  await loc(".dl-edit").click();
  await loc("[name=filename]").fill("临时修改");
  if (await encoder.locator("option[value=h264_nvenc]").count()) {
    await encoder.selectOption("h264_nvenc");
    assert.equal(await encoder.inputValue(), "h264_nvenc");
    assert.equal(await encoder.locator("option[value=auto]").count(), 1);
    await encoder.selectOption("auto");
    assert.equal(await encoder.inputValue(), "auto");
  }
  await encoder.selectOption("libx264");
  assert.equal(await encoder.inputValue(), "libx264");
  await loc(".dl-settings footer button").first().click();
  assert.equal(await loc("[name=filename]").inputValue(), first.options.name);
  assert.equal(await encoder.inputValue(), "auto");
  await loc(".dl-edit").click();
  await loc("[name=bitrate]").fill("2000");
  await encoder.selectOption("libx264");
  await loc(".dl-update").click();
  await loc(".dl-update").waitFor({ state: "hidden" });
  const [manual] = await request("queue");
  assert.equal(manual.options.exportMode, "simple");
  assert.equal(manual.options.manualEncoder, true);
  assert.equal(await loc(".dl-job .dl-format").getAttribute("data-tip"), "MP4 · H.264");
  assert.doesNotMatch(await loc(".dl-job .dl-info").innerText(), /libx264|FFmpeg|WebCodecs|zh-CN|单个片段/);
  assert.match(await loc(".dl-job .dl-outputs").innerText(), /中文/);
  await loc(".dl-edit").click();
  assert.equal(await encoder.inputValue(), "libx264");
  await encoder.selectOption("auto");
  await loc(".dl-update").click();
  await loc(".dl-update").waitFor({ state: "hidden" });
  const [updated] = await request("queue");
  assert.equal(updated.id, first.id);
  assert.equal(updated.options.bitrate, 2000);
  assert.equal(updated.options.encoder, "cpu");
  assert.equal(updated.options.manualEncoder, false);
  await loc(".dl-audio button").last().click();
  await loc(".dl-video .track-actions button").first().click();
  await loc("[name=individual]").last().check();
  await loc("[name=container]").selectOption("mov");
  await loc("[name=encoder]").selectOption("prores_ks");
  await loc(".dl-add").click();
  await loc(".dl-job").nth(1).waitFor();
  const multiple = loc(".dl-job").nth(1);
  assert.match(await multiple.locator(".dl-format").innerText(), /MOV · ProRes 422/);
  assert.match(await multiple.locator(".dl-outputs").innerText(), /多个单独片段/);
  const formatBox = await multiple.locator(".dl-format").boundingBox();
  const extrasBox = await multiple.locator(".dl-outputs").boundingBox();
  assert.ok(extrasBox.y >= formatBox.y + formatBox.height, "Output details should start on their own line");
  await page.screenshot({ path: path.join(root, "delivery.png") });
  await loc(".dl-job").first().locator("button.dl-select").click();
  await loc(".dl-run").click();
  await loc(".dl-job[data-status=running] progress").waitFor();
  const cancel = loc(".dl-job[data-status=running] .dl-cancel");
  assert.equal(await cancel.getAttribute("title"), "取消导出");
  const stop = loc(".dl-queue footer .dl-stop");
  assert.equal(await stop.innerText(), "停止导出");
  assert.equal(await loc(".dl-run, .dl-run-all").count(), 0);
  page.once("dialog", dialog => dialog.accept());
  await stop.click();
  await loc(".dl-job[data-status=cancelled]").waitFor({ timeout: 60000 });
  const [stopped] = await request("queue");
  assert.equal(stopped.status, "cancelled");
  assert.deepEqual(stopped.files, []);
  assert.ok(stopped.attempt);
  await loc(".dl-run").click();
  await loc(".dl-job[data-status=running] progress").waitFor();
  await assert.rejects(send({ action: "cancel", id: stopped.id, attempt: stopped.attempt }), /attempt changed/);
  await loc(".dl-job:is([data-status=done],[data-status=error])").waitFor({ timeout: 90000 });
  const [finished, second] = await request("queue");
  assert.equal(finished.status, "done", finished.error);
  assert.match(finished.videoEncoder, /^(WebCodecs|FFmpeg) · /);
  const summary = loc(".dl-job").first().locator(".dl-format");
  assert.match(await summary.innerText(), /MP4 · H\.264/);
  assert.doesNotMatch(await summary.innerText(), /WebCodecs|FFmpeg/);
  assert.equal(await summary.getAttribute("data-tip"), "MP4 · H.264");
  assert.equal(second.status, "queued");
  assert.equal(second.options.manualEncoder, true);
  assert.equal(streams(finished.files[0])[0].nb_frames, "24");
  assert.ok((await readFile(finished.files[1], "utf8")).includes("交付测试"));
  const compact = loc('.dl-tracks header button[title="紧凑轨道"]');
  await groups.nth(1).hover();
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Shift");
  await page.waitForFunction((h) => document.querySelector(".dl-picture .dl-lane").getBoundingClientRect().height === h + 16, pictures[0]);
  const expanded = await pictureHeights();
  await compact.click();
  const compactHeight = (await pictureHeights())[0];
  assert.ok(compactHeight < expanded[0]);
  const compactCode = await soundHead.locator("b").boundingBox();
  assert.ok(compactCode.x + compactCode.width <= (await soundHead.locator(".track-name").boundingBox()).x);
  await groups.nth(1).hover();
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Shift");
  await page.waitForFunction((h) => document.querySelector(".dl-picture .dl-lane").getBoundingClientRect().height === h + 8, compactHeight);
  await page.keyboard.press("Escape");
  await loc(".appbar .export").waitFor();
  assert.equal((await loc(".lanes .videos .track-label").first().boundingBox()).height, editHeight);
  assert.equal((await request("studio")).revision, saved.revision);
  await loc(".appbar .export").click();
  await loc(".dl-job").nth(1).waitFor();
  assert.equal(await compact.getAttribute("aria-pressed"), "true");
  assert.equal((await pictureHeights())[0], compactHeight + 8);
  await compact.click();
  assert.deepEqual(await pictureHeights(), expanded);
  const submit = (options) =>
    send({
      action: "add",
      revision: saved.revision,
      options: { ...first.options, sidecar: "off", ...options },
    });
  await assert.rejects(submit({ folder: root }), /Choose the output folder/);
  await assert.rejects(submit({ name: "../file" }), /name/);
  await assert.rejects(submit({ codec: "gif" }), /Incompatible/);
  await submit({ name: "Animation", container: "webp", codec: "webp", audio: false });
  await submit({ name: "Animation", container: "gif", codec: "gif", audio: false });
  await submit({ name: "Video", container: "mkv", codec: "av1", audioCodec: "flac", scale: 0.5 });
  await submit({ name: "Video", container: "webm", codec: "vp9", audioCodec: "opus", scale: 0.5 });
  await submit({ name: "Music", video: false, audioCodec: "mp3" });
  await submit({ name: "Text", video: false, audio: false, sidecar: "vtt" });
  await loc(".dl-run-all").click();
  let jobs = [],
    preview = false;
  for (let n = 0; n < 600; n++) {
    await page.waitForTimeout(300);
    jobs = await request("queue");
    const live = jobs.find((j) => j.status === "running");
    if (live?.preview && live.progress > 0 && live.progress < 1) preview = true;
    if (jobs.every((j) => ["done", "error"].includes(j.status))) break;
  }
  console.log(
    jobs.map((j) => [j.options.name, j.status, j.error || j.files.map((f) => path.basename(f))]),
  );
  assert.ok(preview);
  for (const job of jobs) assert.equal(job.status, "done", job.error);
  assert.equal(jobs[2].media.audio, false);
  assert.equal(jobs[4].media.resolution, "320 × 180");
  assert.match(await loc(".dl-job .dl-outputs").nth(2).innerText(), /无声/);
  assert.match(await loc(".dl-job .dl-outputs").nth(4).innerText(), /FLAC/);
  assert.doesNotMatch(await loc(".dl-job .dl-format").nth(6).innerText(), /×|fps/);
  const parts = jobs[1].files.filter((f) => f.endsWith(".mov"));
  assert.equal(parts.length, 2);
  for (const [i, file] of parts.entries()) {
    const info = streams(file);
    assert.equal(info[0].codec_name, "prores");
    assert.equal(info[0].nb_frames, i ? "12" : "24");
    assert.equal(info[1].codec_name, "aac");
    const raw = ff(
      "-ss",
      "0.35",
      "-i",
      file,
      "-frames:v",
      "1",
      "-vf",
      "scale=8:8",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    );
    assert.equal(raw[0] > 230 && raw[1] < 15 && raw[2] < 15, !!i);
    const pcm = ff("-i", file, "-ac", "1", "-ar", "8000", "-f", "s16le", "-");
    let crossings = 0;
    for (let j = 802; j < 4800; j += 2)
      if (pcm.readInt16LE(j - 2) <= 0 && pcm.readInt16LE(j) > 0) crossings++;
    assert.ok(Math.abs(crossings - (i ? 220 : 110)) < 5, String(crossings));
  }
  assert.ok((await readFile(jobs[2].files[0])).includes(Buffer.from("ANIM")));
  assert.equal(streams(jobs[3].files[0])[0].nb_frames, "24");
  assert.deepEqual(
    streams(jobs[4].files[0]).map((s) => s.codec_name),
    ["av1", "flac"],
  );
  assert.deepEqual(
    streams(jobs[5].files[0]).map((s) => s.codec_name),
    ["vp9", "opus"],
  );
  assert.equal(streams(jobs[6].files[0])[0].codec_name, "mp3");
  assert.ok((await readFile(jobs[7].files[0], "utf8")).startsWith("WEBVTT"));
  await submit({ name: "No sound", video: false, muted: [0, 1] });
  await submit({ name: "Text", video: false, audio: false, sidecar: "vtt" });
  await send({ action: "all" });
  await loc(".dl-job[data-status=error] [role=alert]").waitFor();
  await loc(".dl-job:nth-child(10):is([data-status=done],[data-status=error])").waitFor();
  const after = await request("queue");
  assert.match(after[8].error, /No audible clips/);
  assert.equal(after[9].status, "done");
  assert.equal(path.basename(after[9].files[0]), "Text (2).vtt");
  assert.equal(
    (await fetch(origin + "/__scenotion/narration/result?id=" + after[9].id + "&index=0")).status,
    200,
  );
  await assert.rejects(submit({ range: { start: 1, end: 0 } }), /range/);
  const cut = await submit({
    name: "Cut",
    range: { start: 0.25, end: 0.75 },
    sidecar: "srt",
    keyInterval: 6,
    normalize: -16,
  });
  await send({ action: "run", id: cut.id });
  // Output links can appear while the encoder is still finishing the job.
  await loc(".dl-job:nth-child(11):is([data-status=done],[data-status=error])").waitFor({
    timeout: 90000,
  });
  const result = (await request("queue"))[10];
  assert.equal(result.status, "done", result.error ?? result.status);
  assert.equal(await loc(".dl-job").nth(10).locator("a").count(), 2);
  assert.equal(streams(result.files[0])[0].nb_frames, "12");
  assert.match(await readFile(result.files[1], "utf8"), /00:00:00,000 --> 00:00:00,500/);
  const devices = await request("export-devices");
  console.log(
    "Delivery encoders",
    devices.map((d) => [d.name, Object.keys(d.codecs)]),
  );
  const settings = loc(".dl-settings");
  const field = (name) => settings.locator("[name=" + name + "]");
  await settings.locator(".dl-switch button").last().click();
  const names = await field("encoder")
    .locator("option")
    .evaluateAll((items) => items.map((o) => o.value));
  assert(names.includes("libx264") && names.includes("libx265") && names.includes("libaom-av1"));
  assert.equal(
    names.includes("libsvtav1"),
    devices.some((d) => d.id === "svt"),
  );
  assert.equal(new Set(names).size, names.length);
  assert(!names.some((id) => id.startsWith("GPU-")));
  const nv = devices.find(
    (d) => d.id.startsWith("GPU-") && d.codecs.hevc?.modern && d.codecs.hevc.main10,
  );
  if (nv) assert(names.includes("h264_nvenc") && names.includes("hevc_nvenc"));
  await field("encoder").selectOption("libaom-av1");
  await field("threads").fill("4");
  const svt = devices.find(d => d.id === "svt")?.codecs.av1;
  if (svt) {
    await field("encoder").selectOption("libsvtav1");
    if (svt.main10) await field("bitDepth").selectOption("10");
    if (svt.svtParallelism === "level") {
      assert.equal(await field("threads").count(), 0);
      await field("parallelism").fill("2");
    }
    if (svt.svtTunes?.includes("ssim")) await field("tune").selectOption("ssim");
    await field("rateControl").selectOption("crf");
    await field("quality").fill("24");
    await field("maxBitrate").fill("8000");
    if (svt.main10) assert.equal(await field("bitDepth").inputValue(), "10");
  }
  await field("encoder").selectOption(nv ? "hevc_nvenc" : "libx265");
  assert.equal(await field("bitDepth").count(), 0);
  assert.equal(await field("parallelism").count(), 0);
  await field("encoder").click();
  await settings.screenshot({ path: path.join(root, "encoders.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await field("rateControl").selectOption("cqp");
  await field("quality").fill("15");
  await field("keySeconds").fill("0.5");
  await field("profile").selectOption("main10");
  if (nv) {
    await field("speed").selectOption("p5");
    await field("multipass").selectOption("qres");
    if (nv.codecs.hevc.lookahead) await field("lookahead").check();
    if (nv.codecs.hevc.aq) await field("aq").check();
  }
  await field("scale").selectOption("0.5");
  assert.equal(await field("outputFilter").count(), 0);
  await field("filter").selectOption("bicubic");
  await field("retime").selectOption("blend");
  await field("fps").selectOption("30");
  await field("filename").fill("Advanced");
  await settings.locator(".dl-switch button").first().click();
  assert.equal(await field("profile").count(), 0);
  await settings.locator(".dl-switch button").last().click();
  assert.equal(await field("quality").inputValue(), "15");
  await field("profile").scrollIntoViewIfNeeded();
  await settings.screenshot({ path: path.join(root, "advanced.png") });
  await settings.getByRole("tab").nth(1).click();
  await field("audioMode").selectOption("mixTracks");
  assert.equal(await field("channels").inputValue(), "2");
  await field("channels").selectOption("1");
  await settings.screenshot({ path: path.join(root, "audio.png") });
  await settings.getByRole("tab", { name: "字幕", exact: true }).click();
  await field("embed").check();
  assert.match(await field("embed").locator("..").innerText(), /Timed Text/);
  await field("sidecar").selectOption("ass");
  await field("textEncoding").selectOption("utf8bom");
  await field("subtitleOffset").fill("125");
  await settings.screenshot({ path: path.join(root, "captions.png") });
  await loc(".dl-add").click();
  await loc(".dl-job").nth(11).waitFor();
  const advanced = (await request("queue"))[11];
  assert.equal(advanced.options.exportMode, "advanced");
  assert.equal(advanced.options.manualEncoder, true);
  assert.equal(advanced.options.filter, "bicubic");
  assert.equal(advanced.options.outputFilter, undefined);
  assert.equal(advanced.options.tuning.quality, 15);
  assert.equal(advanced.options.tuning.keySeconds, 0.5);
  await settings.getByRole("tab").first().click();
  await field("rateControl").selectOption("lossless");
  assert.equal(await field("aq").count(), 0);
  await field("preset").selectOption("master");
  assert.equal(await field("rateControl").inputValue(), "auto");
  await modes.first().click();
  assert.equal(await encoder.inputValue(), "auto");
  await loc(".dl-job").nth(11).locator(".dl-edit").click();
  assert.equal(await modes.last().getAttribute("aria-pressed"), "true");
  assert.equal(await field("profile").inputValue(), "main10");
  assert.equal(await field("quality").inputValue(), "15");
  await settings.locator("footer button").first().click();
  assert.equal(await modes.first().getAttribute("aria-pressed"), "true");
  await submit({
    name: "Stems",
    video: false,
    audioMode: "mixFiles",
    audioCodec: "flac",
    compression: 7,
    muted: [],
    channels: 2,
  });
  await submit({
    name: "Sub",
    container: "mkv",
    embed: true,
    audio: false,
    burn: false,
    tuning: { rateControl: "vbr", maxBitrate: 3000, aq: true, multipass: "twopass" },
    bitrate: 1500,
  });
  await submit({
    name: "Opus",
    container: "webm",
    codec: "vp9",
    audioCodec: "opus",
    opusMode: "constrained",
    opusApplication: "voip",
    embed: true,
    audioMode: "tracks",
    muted: [],
    tuning: { rateControl: "vbr", multipass: "twopass" },
    bitrate: 900,
  });
  await submit({
    name: "TwoPass",
    codec: "hevc",
    decoder: "cpu",
    retime: "flow",
    filter: "bicubic",
    tuning: { rateControl: "vbr", multipass: "twopass", speed: "fast" },
    bitrate: 900,
  });
  await assert.rejects(submit({ tuning: { rateControl: "lossless", aq: true } }), /aq/);
  await assert.rejects(
    submit({ tuning: { rateControl: "vbr", maxBitrate: 500 }, bitrate: 2000 }),
    /maxBitrate/,
  );
  await assert.rejects(submit({ tuning: { profile: "main10" } }), /profile/);
  await send({ action: "all" });
  for (let i = 0; i < 360; i++) {
    jobs = (await request("queue")).slice(11);
    if (jobs.every((j) => ["done", "error"].includes(j.status))) break;
    await page.waitForTimeout(300);
  }
  for (const job of jobs) assert.equal(job.status, "done", job.error ?? job.status);
  assert.match(jobs[0].videoEncoder, /^FFmpeg · /);
  const media = streams(jobs[0].files[0]);
  assert.deepEqual(
    media.map((s) => s.codec_name),
    ["hevc", "aac", "aac", "aac", "mov_text"],
  );
  assert.equal(media[0].profile, "Main 10");
  assert.equal(media[0].nb_frames, "30");
  assert.equal(media[0].width, 320);
  for (const track of media.slice(1, 4)) {
    assert.equal(track.channels, 1);
    // The shorter original must be padded to the video duration, within one AAC frame.
    assert.ok(Math.abs(Number(track.duration) - Number(media[0].duration)) <= 1024 / Number(track.sample_rate),
      `AAC track ${track.index} duration: ${track.duration}, video: ${media[0].duration}`);
  }
  const ass = await readFile(jobs[0].files[1], "utf8");
  assert.ok(ass.startsWith("\uFEFF[Script Info]"));
  assert.match(ass, /Dialogue: 0,0:00:00.13,0:00:01.00/);
  assert.deepEqual(
    jobs[1].files.map((f) => path.basename(f)),
    ["Stems.flac", "Stems-A1.flac", "Stems-A2.flac"],
  );
  assert.equal(streams(jobs[1].files[2])[0].channels, 2);
  assert.deepEqual(
    streams(jobs[2].files[0]).map((s) => s.codec_name),
    ["h264", "subrip"],
  );
  assert.deepEqual(
    streams(jobs[3].files[0]).map((s) => s.codec_name),
    ["vp9", "opus", "opus", "webvtt"],
  );
  assert.equal(streams(jobs[4].files[0])[0].nb_frames, "24");
  assert.equal(await subtitle(11).innerText(), "ASS / Timed Text");
  assert.equal(await subtitle(13).innerText(), "SRT");
  assert.equal(await subtitle(14).innerText(), "VTT");
  assert.equal(await subtitle(15).innerText(), "烧录字幕");
  const silent = await submit({ name: "Muted selection", muted: [0, 1], range: { start: 0, end: 0.25 },
    burn: true, subtitleOffset: 500 });
  assert.deepEqual(silent.media, { resolution: "640 × 360", audio: false, subtitles: false });
  const silentCard = loc(".dl-job").filter({ hasText: "Muted selection" });
  await silentCard.locator(".dl-outputs").waitFor();
  assert.match(await silentCard.locator(".dl-outputs").textContent(), /无声.*无字幕/);
  if (nv) {
    await settings.getByRole("tab").first().click();
    await field("encoder").selectOption("hevc_nvenc");
    await loc(".project-name").click();
    await loc(".project-settings").click();
    await loc(".project-dialog [role=tab]").filter({ hasText: "编解码器" }).click();
    await loc(".project-dialog [name=automaticGpu]").uncheck();
    for (const box of await loc(".project-dialog [name=gpu]").all()) await box.uncheck();
    await loc(".project-dialog button.primary").click();
    await loc(".project-dialog").waitFor({ state: "hidden" });
    await settings.getByRole("tab").first().click();
    await field("encoder").waitFor();
    assert.equal(await field("encoder").locator("option[value=hevc_nvenc]").count(), 0);
    assert.equal(await field("encoder").inputValue(), "libx265");
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(hardwareRequests, ["hardware"]);
  console.log("Delivery checks passed");
} finally {
  await browser.close();
  await server.close();
}
