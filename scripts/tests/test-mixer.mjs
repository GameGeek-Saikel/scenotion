import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";
const root = await testDirectory("mixer");
const { server, origin } = await startTestServer(root, 5271, { hmr: true });
const base = origin + "/__scenotion/narration/";
const request = async (route, data) => {
  const r = await fetch(base + route, data);
  if (!r.ok) throw Error(await r.text());
  return r.json();
};
const get = () => request("studio?project=footage");
let browser, page;
try {
  const src = path.join(root, "test.mp4");
  execFileSync(ffmpeg.path, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=480x270:rate=24:duration=10",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=0.12*sin(2*PI*1200*t)|0.035*sin(2*PI*2400*t):s=48000:d=10",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    src,
  ]);
  const asset = await request("footage?project=footage&name=test.mp4", {
    method: "POST",
    body: await readFile(src),
  });
  const { script, revision } = await get();
  const clip = { id: "demo", source: asset.file, in: 0, out: 10, speed: 1 };
  script.video = [clip];
  script.originals = [{ ...clip, id: "sound", start: 0, lane: 0 }];
  script.audioTracks = [{ name: "VO", channels: 2 }, { name: "BGM", channels: 1 }];
  await request("studio?project=footage", {
    method: "PUT",
    body: JSON.stringify({ script, revision }),
  });
  browser = await chromium.launch({
    channel: "msedge",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  setPageTimeouts(page, 9000);
  const loc = (s) => page.locator(s);
  const errors = [];
  let prefetched = false;
  page.on("response", (r) => {
    if (r.url().includes("file=stem-") && r.status() === 206) prefetched = true;
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) console.error(r.status(), r.url());
  });
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await loc(".project-name").click();
  await loc(".project-settings").click();
  const tab = (i) => loc(".project-dialog [role=tab]").nth(i).click();
  const field = (k) => loc(".project-dialog [name='" + k + "']");
  await field("preset").selectOption("1080 × 1920");
  assert.equal(await field("width").inputValue(), "1080");
  assert.equal(await field("height").inputValue(), "1920");
  assert.ok(await field("width").isDisabled());
  assert.ok(await field("height").isDisabled());
  await field("preset").selectOption({ label: "自定义" });
  assert.ok(await field("width").isEnabled());
  assert.ok(await field("height").isEnabled());
  await field("width").fill("640");
  await field("height").fill("360");
  await tab(2);
  for (const tag of ["fr-FR", "ru-RU"]) {
    await field("newLanguage").fill(tag);
    await loc(".project-dialog").getByRole("button", { name: "添加语言" }).click();
  }
  await page.screenshot({ path: path.join(root, "languages.png") });
  await tab(3);
  await field("proxy").selectOption("540");
  await field("cacheMB").selectOption("64");
  await tab(5);
  await loc(".ps-upload input").setInputFiles({
    name: "red.cube",
    mimeType: "text/plain",
    buffer: Buffer.from("LUT_3D_SIZE 2\n" + "1 0 0\n".repeat(8)),
  });
  await page.waitForFunction(
    () => document.querySelector("select[name=lut]").value === "custom",
  );
  await tab(7);
  assert.equal(
    await field("standard").evaluate((el) => el.labels[0].firstChild.textContent.trim()),
    "响度标准",
  );
  assert.ok(await field("target").isEnabled());
  assert.equal(await field("target").inputValue(), "-16");
  await field("standard").selectOption("ATSC A/85");
  assert.equal(await field("target").inputValue(), "-16");
  assert.ok(await field("target").isEnabled());
  await field("target").fill("");
  await field("target").pressSequentially("-30");
  assert.equal(await field("target").inputValue(), "-30");
  await field("target").fill("");
  await field("target").pressSequentially("-18.5");
  assert.equal(await field("standard").inputValue(), "ATSC A/85");
  await tab(6);
  await tab(7);
  assert.equal(await field("target").inputValue(), "-18.5");
  await field("standard").selectOption("YouTube");
  assert.ok(await field("target").isEnabled());
  assert.equal(await field("target").inputValue(), "-18.5");
  await field("target").fill("");
  await field("target").pressSequentially("-16");
  await loc(".project-dialog button.primary").click();
  await loc(".video-language select option[value=fr-FR]").waitFor({ state: "attached" });
  const { settings } = (await get()).script;
  assert.equal(settings.target, -16);
  assert.equal(settings.standard, "YouTube");
  await loc(".project-name").click();
  await loc(".project-settings").click();
  await tab(7);
  assert.equal(await field("standard").inputValue(), "YouTube");
  assert.equal(await field("target").inputValue(), "-16");
  await tab(0);
  assert.equal(await field("preset").inputValue(), "");
  assert.equal(await field("width").inputValue(), "640");
  assert.equal(await field("height").inputValue(), "360");
  assert.ok(await field("width").isEnabled());
  assert.ok(await field("height").isEnabled());
  await field("preset").selectOption("1920 × 1080");
  assert.ok(await field("width").isDisabled());
  assert.ok(await field("height").isDisabled());
  const resolution = loc(".project-dialog");
  assert.equal(await resolution.locator('[aria-selected="true"]').innerText(), "时间轴格式");
  await resolution.screenshot({
    path: path.join(root, "resolution.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  for (const channels of [1, 2]) {
    await loc(".lanes .audios .add-track-row").click();
    const option = loc(`.track-format-labels-list [data-channels="${channels}"]`);
    assert.equal(await option.innerText(), channels + ".0");
    await option.click();
    const added = loc(`.lanes .audios .track-label[data-lane="2"][data-channels="${channels}"]`);
    await added.waitFor();
    assert.equal(await added.locator(".track-format").innerText(), channels + ".0");
    assert.equal((await get()).script.audioTracks[2].channels, channels);
    await added.locator(".track-name").dragTo(loc(".tracks > .scroll"));
    await added.waitFor({ state: "detached" });
  }
  const firstAudio = loc('.lanes .audios .track-label[data-lane="0"]');
  const chooseFormat = async (channels) => {
    await firstAudio.locator(".track-format").click();
    const menu = loc(".track-format-lane-0-list");
    await menu.getByRole("menuitemradio", { name: channels === 1 ? "单声道" : "立体声" }).click();
    await firstAudio.locator(".track-format").filter({ hasText: channels + ".0" }).waitFor();
  };
  await firstAudio.locator(".track-format").click();
  assert.equal(
    await loc(".track-format-lane-0-list [aria-checked=true]").innerText(),
    "立体声",
  );
  await page.keyboard.press("Escape");
  assert.equal((await get()).script.audioTracks[0].channels, 2);
  for (const channels of [1, 2]) {
    await chooseFormat(channels);
    const { script } = await get();
    assert.equal(script.audioTracks[0].channels, channels);
    assert.equal(script.originals[0].id, "sound");
  }
  const labelSplitter = loc(".track-label-splitter");
  const titles = loc(".timeline .lanes");
  const titleBox = await titles.boundingBox();
  const scrollBox = await loc(".timeline .tracks > .scroll").boundingBox();
  const originalWidth = titleBox.width;
  assert.equal(scrollBox.x, titleBox.x + originalWidth);
  const splitterBox = await labelSplitter.boundingBox();
  assert.equal(splitterBox.width, 12);
  await page.mouse.move(splitterBox.x + splitterBox.width / 2, splitterBox.y + 15);
  await page.mouse.down();
  await page.mouse.move(splitterBox.x + 52, splitterBox.y + 15, { steps: 4 });
  await page.mouse.up();
  assert.ok((await titles.boundingBox()).width >= originalWidth + 40);
  assert.equal(
    Number(await page.evaluate(() => localStorage.getItem("scenotion.trackLabelWidth"))),
    (await titles.boundingBox()).width,
  );
  const draggedWidth = (await titles.boundingBox()).width;
  await labelSplitter.press("ArrowLeft");
  assert.equal((await titles.boundingBox()).width, draggedWidth - 8);
  await labelSplitter.dblclick({ position: { x: 3, y: 15 } });
  assert.equal((await titles.boundingBox()).width, originalWidth);
  await loc(".strip [data-audio-lane='1']").click({ position: { x: 12, y: 16 } });
  const track = (i) => loc(".lanes .audios .track-name").nth(i).click();
  const gain = loc(".mx-gain input[type=number]");
  const pick = loc(".mixer");

  const savedMix = () => loc(".mixer[aria-busy=false]").waitFor();
  const selectBus = async () => {
    await loc(".strip [data-audio-lane='1']").click({ position: { x: 12, y: 16 } });
    assert.equal(await pick.getAttribute("data-lane"), "-1");
    assert.equal(await loc(".properties .pane-title small").innerText(), "主总线");
    assert.equal(await loc(".lanes .audios .track-label[data-active=true]").count(), 0);
  };
  await pick.waitFor();
  assert.equal(await pick.getAttribute("data-lane"), "-1");
  assert.equal(await loc(".mx-bus,.mx-track-actions,.mixer footer").count(), 0);
  assert.equal(await loc(".lanes .audios > .add-track-row").count(), 1);
  await loc(".toggle-narration").click();
  const vo = loc(".lanes .narration").first();
  await vo.locator(".track-name").click();
  await gain.fill("-4");
  await loc(".mx-add").click();
  await loc("[data-add=eq]").click();
  await savedMix();
  const narration = (await get()).script;
  assert.equal(narration.voiceTrack.mix.db, -4);
  assert.ok(narration.voiceTrack.mix.order.includes("eq"));
  assert.ok(narration.audioTracks.every((track) => !track.mix));
  await vo.locator(".track-mute").click();
  await savedMix();
  assert.equal((await get()).script.voiceTrack.disabled, true);
  await vo.locator(".track-mute").click();
  await savedMix();
  await selectBus();
  const enabled = async (kind) =>
    assert.equal(await loc("[data-effect=" + kind + "]").getAttribute("data-enabled"), "true");
  assert.equal(await loc(".open-mixer,dialog.mixer,.lanes [title^='调音台']").count(), 0);
  await loc(".view-menu").click();
  await loc("button[data-pane=inspector]").click();
  await page.keyboard.press("Escape");
  await track(1);
  await loc(".properties .mixer").waitFor();
  assert.equal(await loc(".mx-source,.mx-tools,.mixer .audition").count(), 0);
  assert.equal(await loc(".mixer input[type=checkbox],.mixer button[type=submit]").count(), 0);
  assert.equal(await loc(".mx-gain .mx-level").count(), 3);
  const zeroes = await loc(".mx-gain [data-tick='0']").evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().y),
  );
  assert.equal(zeroes.length, 2);
  assert.ok(Math.abs(zeroes[0] - zeroes[1]) < 1);
  assert.equal(await loc(".monitor .dim + .mx-loudness-icon[role=img]").count(), 1);
  const fader = await loc(".mx-gain input[type=range]").boundingBox();
  assert.ok(fader.height > fader.width * 4);
  assert.equal(await loc(".mx-loudness-icon i").count(), 2);
  const meter = await loc(".mx-metering").boundingBox();
  const effects = await loc(".mx-scroll").boundingBox();
  assert.ok(
    meter.x + meter.width <= effects.x + 1 &&
      Math.abs(meter.y - effects.y) < 2 &&
      Math.abs(meter.height - effects.height) < 2,
  );
  assert.equal(await loc(".lanes .sound-add").count(), 0);
  const solo = loc(".audios .track-solo").first(),
    mute = loc(".audios .track-mute").first();
  await solo.click();
  assert.equal(await solo.getAttribute("aria-pressed"), "true");
  await loc(".lanes .audios").screenshot({ path: path.join(root, "audio-tracks.png") });
  assert.equal(await loc(".properties h2").innerText(), "调音台");
  assert.equal(await loc(".properties .inspector-tabs").count(), 0);
  await loc(".view-menu").click();
  assert.equal(await loc("button[data-pane=inspector]").innerText(),"调音台");
  await page.keyboard.press("Escape");
  const fx = loc("dialog.mx-module");
  const openFx = async (kind) => {
    if (!(await loc("[data-effect=" + kind + "]").count())) {
      await loc(".mx-add").click();
      await loc("[data-add=" + kind + "]").click();
    }
    await loc("[data-effect=" + kind + "] .mx-edit").click();
    await fx.waitFor();
    assert.ok(await fx.evaluate((el) => el.matches(":popover-open") && !el.matches(":modal")));
    assert.equal(await fx.getAttribute("data-kind"), kind);
    assert.equal(await fx.locator("header button").count(), 3);
    assert.equal(await fx.locator('header .mx-restore-edit + button[title="关闭"]').count(), 1);
    assert.equal(await fx.locator("footer").count(), 0);
    assert.equal(await fx.locator(".mx-power").count(), 0);
    assert.equal(
      await fx.locator("input[type=checkbox], .mx-peak, .mx-output, .mx-loudness").count(),
      0,
    );
    assert.ok(!(await fx.locator("h2").innerText()).includes("A1"));
  };
  const done = async () => {
    await fx.locator('header [aria-label="关闭"]').click();
    await fx.waitFor({ state: "detached" });
  };
  assert.equal(await pick.getAttribute("data-lane"), "1");
  await solo.click();
  const add = loc(".mx-add");
  const menu = loc(".mx-add-list");
  await add.click();
  await menu.waitFor();
  const buttonBox = await add.boundingBox();
  const menuBox = await menu.boundingBox();
  assert.ok(menuBox.y >= buttonBox.y + buttonBox.height);
  assert.ok(Math.abs(menuBox.x + menuBox.width - buttonBox.x - buttonBox.width) < 2);
  assert.equal(await menu.locator("[role=menuitem] .mx-art svg").count(), 5);
  assert.equal(await menu.locator("[role=menuitem][data-tip]").count(), 5);
  assert.equal(await menu.locator(".mx-option-copy small").count(), 0);
  await menu.locator("[data-add=eq]").hover();
  await page.locator("[role=tooltip]").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("[role=tooltip]").waitFor({state:"hidden"});
  await menu.screenshot({ path: path.join(root, "effect-menu.png"), animations: "disabled" });
  await page.screenshot({ path: path.join(root, "effect-menu-context.png") });
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await add.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await menu.locator(":focus").getAttribute("data-add"), "dynamics");
  await page.keyboard.press("End");
  assert.equal(await menu.locator(":focus").getAttribute("data-add"), "normalize");
  await loc(".properties h2").click();
  await menu.waitFor({ state: "hidden" });
  const theme = async (value) => {
    await loc(".app-menu").click();
    await loc(".app-menu-list [title=偏好设置]").click();
    await loc(".pref-style").click();
    await loc(".pref-appearance select").first().selectOption(value);
    await loc(".sn-preferences .primary").click();
    await loc(".workspace[data-theme=" + value + "]").waitFor();
    await track(1);
  };
  await theme("light");
  await page.setViewportSize({ width: 1100, height: 650 });
  await add.click();
  await menu.waitFor();
  assert.equal(await menu.locator(".mx-option-copy strong:visible").count(), 5);
  assert.ok(await menu.evaluate((el) => el.scrollWidth === el.clientWidth));
  const narrow = await menu.boundingBox();
  assert.ok(
    narrow.x >= 0 && narrow.x + narrow.width <= 1100 && narrow.y + narrow.height <= 650,
  );
  await menu.screenshot({ path: path.join(root, "effect-menu-light.png") });
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await theme("dark");
  const studioUrl = base + "studio?project=footage";
  let releaseWrite;
  const hold = new Promise((resolve) => (releaseWrite = resolve));
  const slowSave = async (route) => {
    if (route.request().method() === "PUT") await hold;
    await route.continue();
  };
  await page.route(studioUrl, slowSave);
  const writing = page.waitForRequest((r) => r.url() === studioUrl && r.method() === "PUT");
  await gain.fill("-3");
  await writing;
  await gain.fill("-6");
  await mute.click();
  assert.equal(await mute.getAttribute("aria-pressed"), "true");
  await selectBus();
  assert.equal(await gain.inputValue(), "0");
  await gain.fill("-2");
  await track(1);
  assert.equal(await gain.inputValue(), "-6");
  releaseWrite();
  await savedMix();
  await page.unroute(studioUrl, slowSave);
  const initial = (await get()).script;
  assert.equal(initial.audioTracks[0].disabled, true);
  assert.equal(initial.audioTracks[1].mix.db, -6);
  assert.equal(initial.master.db, -2);
  await mute.click();
  assert.equal(await pick.getAttribute("data-lane"), "1");
  const offline = (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 503, body: "Test offline" })
      : route.continue();
  await page.route(studioUrl, offline);
  await gain.fill("0");
  const retry = loc(".mx-save-error").getByText("重试");
  await retry.waitFor();
  assert.equal(await gain.inputValue(), "0");
  await page.unroute(studioUrl, offline);
  await retry.click();
  await savedMix();
  assert.equal((await get()).script.audioTracks[1].mix.db, 0);
  assert.equal(await loc(".notice[role=alert]").count(), 0);
  await selectBus();
  await gain.fill("0");
  // Select the clip above its gain line.
  await loc("[data-audio-lane='0'] .segment").first().click({ position: { x: 60, y: 8 } });
  assert.equal(
    await loc(".inspector-tabs [aria-pressed=true]").getAttribute("data-tab"),
    "original",
  );
  assert.equal(await loc("[data-tab=mixer],.mixer").count(), 0);
  await selectBus();
  assert.equal(await loc(".strip .segment[aria-pressed=true]").count(), 0);
  await loc(".properties").screenshot({ path: path.join(root, "bus.png") });
  await track(0);
  await loc(".strip .ruler").click({ position: { x: 12, y: 8 } });
  assert.equal(await pick.getAttribute("data-lane"), "0");
  await openFx("normalize");
  assert.equal(await fx.locator(".mx-target strong").innerText(), "-16 LUFS");
  await track(1);
  await fx.waitFor({ state: "detached" });
  assert.equal(await pick.getAttribute("data-lane"), "1");
  await track(0);
  const normalize = loc("[data-effect=normalize]");
  assert.equal(await normalize.locator(".mx-mini-target strong").innerText(), "-16");
  const effectsToggle = loc(".mx-bypass");
  assert.equal(await effectsToggle.innerText(), "禁用效果");
  await effectsToggle.click();
  assert.equal(await effectsToggle.innerText(), "启用效果");
  assert.equal(await normalize.getAttribute("data-enabled"), "false");
  assert.equal(await normalize.locator("small").innerText(), "已禁用");
  await openFx("normalize");
  assert.equal(await fx.getByRole("button", { name: "启用效果", exact: true }).count(), 0);
  await done();
  await effectsToggle.click();
  assert.equal(await effectsToggle.innerText(), "禁用效果");
  await enabled("normalize");
  const normalizePower = normalize.locator(".mx-power");
  assert.equal(await normalize.locator(".mx-power + .mx-remove").count(), 1);
  assert.match(await normalizePower.getAttribute("title"), /^禁用效果/);
  await normalizePower.click();
  assert.equal(await normalize.getAttribute("data-enabled"), "false");
  assert.match(await normalizePower.getAttribute("title"), /^启用效果/);
  await savedMix();
  assert.equal((await get()).script.audioTracks[0].mix.normalize, false);
  await normalizePower.click();
  await enabled("normalize");
  await normalize.locator(".mx-remove").click();
  await savedMix();
  assert.equal((await get()).script.master.db, 0);
  assert.equal(await pick.getAttribute("data-lane"), "0");
  await loc(".properties").screenshot({ path: path.join(root, "clip-inspector.png") });

  await track(0);
  await page.screenshot({ path: path.join(root, "inspector.png") });
  await loc(".mx-library").selectOption({ label: "人声预设" });
  assert.equal(await loc(".mx-library option:checked").textContent(), "人声预设");
  await loc("[data-effect=eq] .mx-grip").dragTo(loc("[data-effect=dynamics]"));
  assert.deepEqual(
    await loc(".mx-unit").evaluateAll((rows) => rows.map((r) => r.dataset.effect)),
    ["deEss", "eq", "dynamics"],
  );
  await loc(".mx-add").click();
  assert.equal(await menu.locator("[data-add]").count(), 2);
  await loc("[data-add=normalize]").click();
  await menu.waitFor({ state: "hidden" });
  await loc("[data-effect=normalize] .mx-remove").click();
  assert.equal(await loc("[data-effect=normalize]").count(), 0);
  if (await loc(".transport [title='开启试听']").count())
    await loc(".transport [title='开启试听']").click();
  await loc(".transport .play").click();
  const reading = loc(".mx-readings").first().locator("b").first();
  await page.waitForFunction(
    () => document.querySelector(".mx-readings").querySelector("b").textContent !== "—",
  );
  await page.waitForFunction(() => {
    const levels = document.querySelectorAll(".mixer .mx-stereo .mx-level");
    return parseFloat(levels[0]?.title) - parseFloat(levels[1]?.title) > 3;
  });
  const before = Number(await reading.textContent());
  await gain.fill("-12");
  // Measure peak hold from the gain change. Saving the project can outlast the 1.5s hold.
  await page.waitForTimeout(850);
  const after = Number(await reading.textContent());
  console.log("live", before, after);
  assert.ok(Math.abs(after - before + 12) < 1);
  const cutFill = await loc(".mx-gain input[type=range]").evaluate((el) => ({
    start: parseFloat(el.style.getPropertyValue("--fill-start")),
    end: parseFloat(el.style.getPropertyValue("--fill-end")),
    color: el.style.getPropertyValue("--fill-color"),
  }));
  assert.ok(cutFill.start < cutFill.end && cutFill.end > 70 && cutFill.end < 73);
  assert.equal(cutFill.color, "var(--blue)");
  const held = loc(".mx-stereo .mx-peak-hold");
  assert.equal(await held.count(), 2);
  assert.equal(await loc(".mx-relative .mx-peak-hold").count(), 0);
  const gap = await held.evaluateAll((markers) =>
    markers.map((marker) => {
      const bar = marker.previousElementSibling;
      const fill = parseFloat(bar.style.clipPath.slice(6));
      return fill - parseFloat(marker.style.top);
    }),
  );
  assert.ok(
    gap.every((value) => value > 8),
    "Both peak markers should remain above the bars, got " + gap.join(", "),
  );
  await savedMix();
  assert.equal((await get()).script.audioTracks[0].mix.db, -12);
  assert.ok(prefetched, "Expected a second range request");
  await loc(".properties").screenshot({ path: path.join(root, "effects-list.png") });
  await loc(".mx-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert.deepEqual(await loc(".mx-metering").boundingBox(), meter);
  await loc(".mx-scroll").evaluate((el) => (el.scrollTop = 0));
  await loc(".properties").screenshot({ path: path.join(root, "track-inspector.png") });
  await page.screenshot({ path: path.join(root, "mixer.png") });
  await loc(".monitor").screenshot({ path: path.join(root, "monitor.png") });
  assert.ok(await loc(".mx-loudness-icon [data-lit=true]").count());
  await page.waitForFunction(() => {
    const markers = document.querySelectorAll(".mx-peak-hold");
    return (
      markers.length === 2 &&
      Array.from(markers).every((marker) => {
        const bar = marker.previousElementSibling;
        return parseFloat(bar.style.clipPath.slice(6)) - parseFloat(marker.style.top) < 2;
      })
    );
  });
  const peakDb = await held
    .first()
    .evaluate((marker) => 24 - (parseFloat(marker.style.top) / 100) * 84);
  await gain.fill(String(Number(await gain.inputValue()) + (-6 - peakDb)));
  await savedMix();
  await page.waitForFunction(() => {
    const marker = document.querySelector(".mx-stereo .mx-peak-hold");
    return (
      marker?.getAttribute("data-warn") === "true" &&
      marker?.getAttribute("data-clip") === "false"
    );
  });
  assert.equal(
    await held.first().evaluate((marker) => getComputedStyle(marker).backgroundColor),
    "rgb(241, 194, 105)",
  );
  await gain.fill(String(Number(await gain.inputValue()) + 9));
  await savedMix();
  await page.waitForFunction(
    () => document.querySelector(".mx-stereo .mx-peak-hold")?.getAttribute("data-clip") === "true",
  );
  assert.equal(
    await held.first().evaluate((marker) => getComputedStyle(marker).backgroundColor),
    "rgb(255, 112, 108)",
  );
  await gain.fill("-12");
  await savedMix();
  await loc(".transport .play").click();
  await held.first().waitFor({ state: "detached" });
  await openFx("eq");
  await loc(".mx-bands").waitFor();
  assert.ok(await fx.locator(".mx-module-body").evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  const play = loc(".transport .play");
  await fx.locator("h2").focus();
  await page.keyboard.press("Space");
  await loc('.transport .play[title^="暂停"]').waitFor();
  assert.equal(await loc(".mixer .mx-bands").count(), 0);
  assert.equal(await loc(".mx-bands>div").count(), 6);
  const curvePoints = () => loc(".mx-plot svg polyline").getAttribute("points");
  const thumbnailCurve = (kind) =>
    loc(`[data-effect="${kind}"] .mx-chart polyline`).getAttribute("points");
  const typeSelect = loc(".mx-module-tools .mx-choice select");
  assert.deepEqual(await typeSelect.locator("option").allTextContents(), [
    "数字",
    "SSL 4K",
    "Neve V",
    "Focusrite",
  ]);
  const digitalCurve = await curvePoints();
  assert.equal(await thumbnailCurve("eq"), digitalCurve);
  const shapeToggle = fx.locator(".mx-shape-1.mx-shape-toggle");
  await shapeToggle.click();
  const shapeMenu = fx.locator(".mx-shape-1-list");
  assert.equal(await shapeMenu.locator("[role=menuitemradio] svg").count(), 4);
  await shapeMenu.getByRole("menuitemradio", { name: "低频搁架" }).click();
  assert.notEqual(await curvePoints(), digitalCurve);
  await shapeToggle.click();
  await shapeMenu.getByRole("menuitemradio", { name: "钟形" }).click();
  assert.equal(await curvePoints(), digitalCurve);
  const firstShape = fx.locator(".mx-shape-0.mx-shape-toggle");
  const firstMenu = fx.locator(".mx-shape-0-list");
  await firstShape.click();
  assert.equal(await firstMenu.getByRole("menuitemradio", { name: "高通" }).getAttribute("aria-checked"), "true");
  await firstMenu.getByRole("menuitemradio", { name: "钟形" }).click();
  assert.notEqual(await curvePoints(), digitalCurve);
  await firstShape.click();
  await firstMenu.getByRole("menuitemradio", { name: "高通" }).click();
  assert.equal(await curvePoints(), digitalCurve);
  for (const value of ["ssl4k", "nevev", "focusrite"]) {
    await typeSelect.selectOption(value);
    await page.waitForFunction(
      (base) => document.querySelector(".mx-plot svg polyline").getAttribute("points") !== base,
      digitalCurve,
    );
  }
  await typeSelect.selectOption("digital");
  await page.waitForFunction(
    (base) => document.querySelector(".mx-plot svg polyline").getAttribute("points") === base,
    digitalCurve,
  );
  const trimNumber = loc(".mx-fader input[type=number]");
  const trimRange = loc(".mx-fader input[type=range]");
  assert.ok((await loc(".mx-fader .mx-value > span").innerText()).startsWith("增益"));
  assert.equal(await trimNumber.inputValue(), "0");
  const trimZeroCurve = await curvePoints();
  await trimNumber.fill("-6");
  assert.notEqual(await curvePoints(), trimZeroCurve, "Trim should move the main EQ curve");
  assert.equal(await thumbnailCurve("eq"), await curvePoints());
  assert.match(await play.getAttribute("title"), /^暂停/);
  await fx.locator("h2").focus();
  await page.keyboard.press("Space");
  await loc('.transport .play[title^="播放"]').waitFor();
  await savedMix();
  assert.equal(
    await trimRange.evaluate((el) => el.style.getPropertyValue("--fill-color")),
    "var(--blue)",
  );
  await trimNumber.fill("0");
  await savedMix();
  await page.waitForTimeout(150);
  await fx.screenshot({ path: path.join(root, "eq.png") });
  const beforeMove = await fx.boundingBox();
  const title = await fx.locator("header").boundingBox();
  await page.mouse.move(title.x + 220, title.y + 23);
  await page.mouse.down();
  await page.mouse.move(title.x + 267, title.y + 42, { steps: 5 });
  await page.mouse.up();
  assert.ok((await fx.boundingBox()).x - beforeMove.x > 40);
  const marker = await loc(".mx-node[data-node='3']").boundingBox();
  await page.mouse.move(marker.x + 9, marker.y + 9);
  await page.mouse.down();
  await page.mouse.move(marker.x + 55, marker.y - 12, { steps: 5 });
  await page.mouse.up();
  const hz = loc(".mx-bands>div").nth(2).locator("input[type=number]").first();
  assert.ok(Number(await hz.inputValue()) > 1200);
  await fx.locator(".mx-restore-edit").click();
  assert.equal(await hz.inputValue(), "1200");
  assert.equal(await gain.inputValue(), "-12");
  await enabled("deEss");
  await page.setViewportSize({ width: 1100, height: 780 });
  await fx.screenshot({ path: path.join(root, "compact.png") });
  assert.ok(
    await fx.locator("fieldset").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  assert.ok(await loc(".mx-scroll").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.equal(await loc(".mixer button.primary").count(), 0);
  await page.setViewportSize({ width: 800, height: 620 });
  await page.waitForTimeout(100);
  const moved = await fx.boundingBox();
  assert.ok(
    moved.x >= 0 &&
      moved.y >= 0 &&
      moved.x + moved.width <= 801 &&
      moved.y + moved.height <= 621,
  );
  assert.ok(
    await fx.locator("fieldset").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  page.once("dialog", (d) => d.accept("Vocal EQ"));
  await loc(".mx-module [title^='存为预设']").click();
  await loc(".mx-module .mx-library option").nth(2).waitFor({ state: "attached" });
  assert.equal((await request("presets"))[0].type, "eq");
  await done();
  await openFx("eq");
  const popout = page.waitForEvent("popup");
  await fx.locator(".mx-detach").click();
  const effectPage = await popout;
  const detached = effectPage.locator("dialog.mx-module[open]");
  await detached.waitFor();
  await fx.waitFor({ state: "detached" });
  assert.ok(await detached.evaluate((el) => el.clientWidth === window.innerWidth));
  await loc(".transport .play").click();
  await loc('.transport .play[title^="暂停"]').waitFor();
  await detached.locator(".mx-fader input[type=number]").fill("-3");
  await savedMix();
  assert.equal((await get()).script.audioTracks[0].mix.trim, -3);
  await detached.locator(".mx-restore-edit").click();
  await savedMix();
  assert.equal((await get()).script.audioTracks[0].mix.trim, 0);
  await loc(".transport .play").click();
  await effectPage.close();
  await openFx("eq");
  await done();
  for (const kind of ["deEss", "dynamics", "pan"]) {
    if (kind === "dynamics") await loc(".transport .play").click();
    await openFx(kind);
    await savedMix();
    assert.ok(
      await fx
        .locator(".mx-dial")
        .evaluateAll((items) =>
          items.every(
            (item) =>
              item.offsetWidth === item.offsetHeight &&
              getComputedStyle(item).backgroundColor === "rgba(0, 0, 0, 0)",
          ),
        ),
    );
    await fx.screenshot({ path: path.join(root, kind + ".png") });
    if (kind === "dynamics") {
      await fx.locator(".mx-key select").selectOption("0");
      await fx.locator(".mx-key button").click();
      assert.equal(await fx.locator(".mx-key button").getAttribute("aria-pressed"), "true");
      await page.waitForFunction(
        () =>
          document.querySelector(".mx-analysis .mx-bank:last-child output").textContent !== "—",
      );
      await fx.locator(".mx-key button").click();
      const line = fx.locator(".mx-threshold");
      assert.equal(await line.getAttribute("x1"), "525");
      const threshold = fx.locator('input[type=number][aria-label="阈值"]').first();
      await threshold.fill("-30");
      assert.equal(await line.getAttribute("x1"), "350");
      assert.equal(await loc("[data-effect=dynamics] .mx-threshold").getAttribute("x1"), "350");
      assert.equal(await thumbnailCurve(kind), await curvePoints());
      await threshold.fill("-15");
    }
    if (kind === "deEss") {
      const dialControl = fx.locator(".mx-dial").first();
      await dialControl.scrollIntoViewIfNeeded();
      const dial = await dialControl.boundingBox();
      const frequency = fx.locator(".mx-knob input[type=number]").first();
      await page.mouse.move(dial.x + 25, dial.y + 25);
      await page.mouse.down();
      await page.mouse.move(dial.x + 25, dial.y + 45, { steps: 4 });
      await page.mouse.up();
      assert.ok(Number(await frequency.inputValue()) < 8020);
      assert.equal(await thumbnailCurve(kind), await curvePoints());
      await fx.locator(".mx-ab button").last().click();
      assert.equal(await frequency.inputValue(), "8020");
    }
    if (kind !== "pan") {
      await page.keyboard.press("Escape");
      await fx.waitFor({ state: "detached" });
      if (kind === "dynamics") await loc(".transport .play").click();
    }
  }
  const panReference = loc(".mx-pad .mx-pan-reference");
  const sourceDots = fx.locator(".mx-pan-source");
  assert.equal(await sourceDots.count(), 2);
  const sourceShape = await sourceDots.first().evaluate((dot) => getComputedStyle(dot).cornerShape);
  assert.ok(["round", "superellipse(1)"].includes(sourceShape));
  const stereoDots = await sourceDots.evaluateAll((dots) => dots.map((dot) => dot.style.left));
  assert.deepEqual(stereoDots, ["0%", "100%"]);
  const widthControl = fx.locator('.mx-spatial input[type=number][aria-label="宽度"]');
  await widthControl.fill("50");
  assert.deepEqual(
    await sourceDots.evaluateAll((dots) => dots.map((dot) => dot.style.left)),
    ["25%", "75%"],
  );
  await widthControl.fill("100");
  await done();
  await chooseFormat(1);
  await openFx("pan");
  assert.equal(await sourceDots.count(), 0);
  assert.equal(await fx.locator(".mx-pan-center").count(), 1);
  assert.equal(await loc("[data-effect=pan] .mx-mini-pan .mx-pan-source").count(), 0);
  await done();
  await chooseFormat(2);
  await openFx("pan");
  assert.equal(await sourceDots.count(), 2);
  assert.ok(await panReference.isVisible());
  assert.equal(await panReference.getAttribute("width"), "50");
  await loc(".mx-perspective").click();
  await loc(".mx-pad").click();
  assert.equal(await loc(".mx-pad").getAttribute("data-perspective"), "true");
  assert.equal(await panReference.count(), 0);
  await loc(".mx-fields input[type=number]").nth(1).fill("0");
  await loc(".mx-fields input[type=number]").first().fill("-100");
  assert.deepEqual(
    await loc("[data-effect=pan] .mx-mini-pan .mx-pan-center").evaluate((point) => [
      point.style.left,
      point.style.top,
    ]),
    ["0%", "0%"],
  );
  await done();
  await savedMix();
  await page.waitForFunction(
    () => !document.querySelector(".lanes .audios .track-name").disabled,
  );
  assert.equal(await gain.inputValue(), "-12");
  const saved = await get();
  assert.deepEqual(saved.script.audioTracks[0].mix.order, ["deEss", "eq", "dynamics", "pan"]);
  assert.equal(saved.script.audioTracks[0].mix.sidechain, 0);
  assert.equal(saved.script.audioTracks[0].mix.frequency, 8020);
  assert.equal(saved.script.audioTracks[1].mix.db, 0);
  const mixdownPeaks = async () => {
    const wav = await fetch(base + "mix?project=footage&locale=zh-CN");
    assert.ok(wav.ok);
    const pcm = Buffer.from(await wav.arrayBuffer());
    const start = pcm.indexOf("data") + 8;
    let left = 0;
    let right = 0;
    for (let i = start + 48000; i < pcm.length - 4; i += 4) {
      left = Math.max(left, Math.abs(pcm.readInt16LE(i)));
      right = Math.max(right, Math.abs(pcm.readInt16LE(i + 2)));
    }
    return [left, right];
  };
  const [left, right] = await mixdownPeaks();
  assert.ok(left > 500 && right === 0);
  await effectsToggle.click();
  await savedMix();
  assert.equal(await loc("[data-effect=pan]").getAttribute("data-enabled"), "false");
  const [dryLeft, dryRight] = await mixdownPeaks();
  assert.ok(dryLeft > 0 && dryRight > 0);
  await loc(".transport .play").click();
  await page.waitForFunction(() =>
    Number.isFinite(parseFloat(document.querySelectorAll(".mx-stereo .mx-level")[1]?.title)),
  );
  await loc(".transport .play").click();
  await effectsToggle.click();
  await savedMix();
  await enabled("pan");
  assert.deepEqual(await mixdownPeaks(), [left, right]);
  await loc(".video-language select").selectOption("fr-FR");
  await page.waitForURL(/locale=fr-FR/);
  await track(0);
  assert.equal(await gain.inputValue(), "-12");
  await track(1);
  assert.equal(await gain.inputValue(), "0");
  await add.click();
  await menu.locator("[data-preset='Vocal EQ']").waitFor();
  assert.equal(await menu.locator("[role=group]").count(), 2);
  await menu.screenshot({ path: path.join(root, "effect-presets.png") });
  await menu.locator("[data-preset='Vocal EQ']").click();
  await enabled("eq");
  await loc("[data-effect=eq] .mx-remove").click();
  await openFx("eq");
  await loc(".mx-module .mx-library").selectOption({ label: "Vocal EQ" });
  assert.equal(await loc(".mx-module .mx-library option:checked").textContent(), "Vocal EQ");
  await fx.locator("header [aria-label='关闭']").click();
  await fx.waitFor({ state: "detached" });
  await enabled("eq");
  assert.equal(await loc("[data-effect=deEss]").count(), 0);
  await savedMix();
  assert.deepEqual(errors, []);
  assert.equal(await loc(".notice[role=alert]").count(), 0);
  const copy = await get();
  copy.script.settings.languages = ["fr-FR", "ru-RU"];
  copy.script.settings.sourceLanguage = "fr-FR";
  copy.script.lines = [
    {
      id: "intro",
      scene: "Footage",
      start: 0,
      end: 0.6,
      text: { "fr-FR": "Bonjour", "ru-RU": "Привет" },
    },
  ];
  copy.script.video[0].out = copy.script.originals[0].out = 0.6;
  await request("studio?project=footage", {
    method: "PUT",
    body: JSON.stringify({ script: copy.script, revision: copy.revision }),
  });
  const takeQuery = "project=footage&locale=en-US&line=intro";
  const { take } = await request("take?" + takeQuery, {
    method: "POST",
    body: await readFile(src),
  });
  const takeFile = await fetch(base + "audio?" + takeQuery + "&take=" + take.id);
  assert.ok(takeFile.ok);
  const takeAudio = Buffer.from(await takeFile.arrayBuffer());
  assert.equal(takeAudio.readUInt16LE(takeAudio.indexOf("fmt ") + 10), 2);
  let job = await request("render?project=footage", {
    method: "POST",
    body: JSON.stringify({ draft: false }),
  });
  for (let i = 0; i < 90 && job.status === "running"; i++) {
    await page.waitForTimeout(1000);
    job = await request("job?id=" + job.id);
  }
  assert.equal(job.status, "done", JSON.stringify(job));
  assert.equal(job.files.length, 4);
  for (const locale of copy.script.settings.languages) {
    const files = job.files.filter((f) => f.includes("/footage/" + locale + "/"));
    const srt = await readFile(
      files.find((f) => f.endsWith(".srt")),
      "utf8",
    );
    assert.ok(srt.includes(copy.script.lines[0].text[locale]));
    const mp4 = files.find((f) => f.endsWith(".mp4"));
    const frame = execFileSync(ffmpeg.path, [
      "-v",
      "error",
      "-i",
      mp4,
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
    assert.ok(frame[0] > 240 && frame[1] < 10 && frame[2] < 10, "LUT was not applied");
    const out = execFileSync(ffmpeg.path, [
      "-v",
      "error",
      "-i",
      mp4,
      "-vn",
      "-f",
      "s16le",
      "-",
    ]);
    let left = 0,
      right = 0;
    for (let i = 0; i < out.length - 4; i += 4) {
      left += out.readInt16LE(i) ** 2;
      right += out.readInt16LE(i + 2) ** 2;
    }
    assert.ok(left > 1000000 && right < left * 0.001, "Unexpected stereo export");
  }
  console.log("Mixer and multilingual export smoke passed");
} catch (e) {
  if (page) {
    console.log((await page.locator("body").innerText()).slice(-900));
    await page.screenshot({ path: path.join(root, "failed.png") });
  }
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
