import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("tracks");
const { server, origin } = await startTestServer(root, 5267, { hmr: true });
const base = origin + "/__scenotion/narration/";
const url = base + "studio?project=footage";
const read = async () => (await (await fetch(url)).json()).script;
let browser, page;
try {
  const file = path.join(root, "clip.mp4");
  execFileSync(ffmpeg.path, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:duration=2",
    "-f", "lavfi", "-i", "sine=duration=2", "-c:v", "libx264", "-c:a", "aac", file]);
  const filename = "2026-12-09_04-00-59_take-03_camera-A_preview.mp4";
  const asset = await fetch(base + "footage?project=footage&name=" + filename, {
    method: "POST", body: await readFile(file),
  });
  const { file: source } = await asset.json();
  const { script, revision } = await (await fetch(url)).json();
  const clip = { source, in: 0, out: 2, speed: 1 };
  Object.assign(script, {
    videoTracks: [{ name: "底片" }, { name: "特写" }],
    audioTracks: [{ name: "原声" }, { name: "音乐" }, { name: "音效" }],
    video: [{ ...clip, id: "picture", lane: 0 }, { ...clip, id: "detail", lane: 1, speed: 2 }],
    originals: [{ ...clip, start: 0, lane: 0, id: "sound", videoId: "picture" }],
    narration: { "zh-CN": true },
    lines: [{ id: "line", scene: "Footage", start: 0, end: 2, text: { "zh-CN": "字幕" },
      binding: { "zh-CN": { kind: "original", id: "sound" } } }],
  });
  const result = await fetch(url, { method: "PUT", body: JSON.stringify({ script, revision }) });
  assert.ok(result.ok, await result.text());
  browser = await chromium.launch({ channel: "msedge" });
  page = await browser.newPage({ viewport: { width: 1440, height: 1080 } });
  setPageTimeouts(page, 9000);
  const errors = [];
  page.on("pageerror", (e) => { errors.push(e.message); console.error(e.message); });
  const loc = (s) => page.locator(s);
  const v = (i) => loc(".lanes .videos .track-name").nth(i);
  const a = (i) => loc(".lanes .audios .track-name").nth(i);
  const shot = (name) => loc(".timeline").screenshot({ path: path.join(root, name + ".png") });
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  // The first load includes Vite's cold module transforms and media probes.
  await v(1).waitFor({ timeout: 30000 });
  const ordinaryInspector = async () => {
    assert.equal(await loc(".properties h2").innerText(), "检查器");
    assert.equal(await loc(".mixer,.video-transform").count(), 0);
  };
  await ordinaryInspector();
  const save = async (run) => {
    const response = page.waitForResponse((r) => r.url().includes("/studio?") && r.request().method() === "PUT");
    await run();
    assert.ok((await response).ok());
    await page.waitForFunction(() => !document.querySelector(".toggle-narration")?.disabled);
  };
  const undo = () => save(() => page.keyboard.press("Control+z"));
  const drag = async (source, target) => {
    await source.scrollIntoViewIfNeeded();
    const box = await source.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y);
    assert.equal(await loc(".tracks[data-dragging-track]").count(), 1);
    await loc('.track-drop[data-held="false"][data-over="false"]').waitFor();
    if (target) {
      const to = await target.evaluate((node) => node.closest(".track-label").getBoundingClientRect().toJSON());
      await page.mouse.move(x, to.y + to.height / 2 + (to.y < box.y ? -6 : 6), { steps: 6 });
      await loc(".track-insert").waitFor();
    } else {
      const zone = await loc(".track-drop").boundingBox();
      await page.mouse.move(zone.x + 70, zone.y + zone.height / 2, { steps: 6 });
      await loc('.track-drop[data-over="true"]').waitFor();
    }
  };
  const release = () => page.mouse.up();
  const positions = (kind) => page.evaluate(async (kind) => {
    const rows = [...document.querySelectorAll(`.lanes .${kind}s .track-label, .strip .${kind}s .lane`)];
    await Promise.all(rows.flatMap((row) => row.getAnimations()
      .filter((animation) => animation.transitionProperty === "translate")
      .map((animation) => animation.finished)));
    return rows.map((row) => row.getBoundingClientRect().top);
  }, kind);
  const swapped = ([a, b, c, d]) => [b, a, d, c];
  const tag = loc(".lanes .videos .track-label b").first();
  const input = loc(".lanes input.track-rename");
  const lock = loc(".lanes .videos .track-lock").first();
  const lockX = (await lock.boundingBox()).x;
  const first = await v(0).boundingBox();
  const head = loc(".lanes .videos .track-label").first();
  const count = head.locator(".track-count");
  const limit = (await count.boundingBox()).x;
  assert.equal(await count.innerText(), "1 个片段");
  assert.ok(first.width < 50 && first.x + first.width + 30 < limit);
  assert.ok((await tag.boundingBox()).y >= first.y + first.height);
  await loc(".lanes .audios .track-actions").first().click({ position: { x: 92, y: 10 } });
  await loc('.mixer[data-lane="0"]').waitFor();
  await head.locator(".track-count").click();
  await loc('.video-transform[data-lane="1"]').waitFor();
  assert.equal(await loc(".video-transform strong").innerText(), "特写");
  assert.equal(await head.getAttribute("data-active"), "true");
  assert.equal(await loc('.lanes .track-label[data-active="true"]').count(), 1);
  await loc(".film .filmstrip img").first().waitFor();
  for (const [selector, preview] of [[".film", ".filmstrip"], [".originals .segment", ".vo-wave"]]) {
    const clip = loc(selector).first();
    const top = await clip.locator(preview).boundingBox();
    const bottom = await clip.locator(".clip-name").boundingBox();
    assert.ok(top.height > 0 && top.y + top.height <= bottom.y + 1);
  }
  for (const group of [".audios", ".narration"]) {
    const row = loc(".lanes " + group + " .track-actions").first();
    const code = await row.locator("b").boundingBox();
    const format = await row.locator(".track-format").boundingBox();
    const lock = await row.locator(".track-lock").boundingBox();
    const gap = format.x - code.x - code.width;
    assert.ok(gap >= 0 && gap <= 8);
    assert.ok(format.x + format.width < lock.x);
    assert.ok(Math.abs(format.y + format.height / 2 - code.y - code.height / 2) < 1);
  }
  assert.deepEqual(await loc(".film .clip-duration").allTextContents(), ["00:01:00", "00:02:00"]);
  assert.equal(await loc(".originals .clip-duration").innerText(), "00:02:00");
  const checkRows = async () => {
    const separators = await page.evaluate(() => {
      const headers = [...document.querySelectorAll(".lanes .track-label")];
      const rows = [...document.querySelectorAll(".strip .lane")];
      return rows.map((row, i) => {
        const gap = parseFloat(getComputedStyle(row).marginBottom);
        return headers[i].getBoundingClientRect().bottom - row.getBoundingClientRect().bottom - gap / 2;
      });
    });
    assert.ok(separators.every((diff) => Math.abs(diff) < 0.5), JSON.stringify(separators));
    for (const [kind, clip] of [["videos", ".film"], ["audios", ".originals .segment"]]) {
      const actions = await loc(".lanes ." + kind + " .track-actions").first().boundingBox();
      const name = await loc(clip + " .clip-name").first().boundingBox();
      assert.ok(Math.abs(actions.y - name.y) < 1, JSON.stringify({ actions, name }));
      assert.ok(Math.abs(actions.height - name.height) < 1, JSON.stringify({ actions, name }));
    }
  };
  await checkRows();
  await loc(".strip .audios .lane").nth(1).click({ position: { x: 20, y: 15 } });
  assert.equal(await loc('.lanes .track-label[data-active="true"]').count(), 0);
  await tag.click();
  assert.equal(await head.getAttribute("data-active"), "true");
  await shot("layout");
  await page.mouse.dblclick(first.x + first.width + 20, first.y + first.height / 2);
  assert.equal(await input.count(), 0);
  await page.mouse.move(first.x + 12, first.y + first.height / 2);
  await page.mouse.down();
  const hint = loc('.track-drop[data-held="true"]');
  assert.equal(await loc(".track-drop").count(), 0);
  await hint.waitFor();
  assert.equal(await loc(".track-ghost").count(), 0);
  assert.equal(await hint.evaluate((node) => getComputedStyle(node).outlineStyle), "dashed");
  await shot("press");
  await release();
  await hint.waitFor({ state: "hidden" });
  assert.equal(await input.count(), 0);
  assert.equal(await tag.evaluate((node) => getComputedStyle(node).userSelect), "none");
  // Catch a transient flash even if it disappears before click() returns.
  const flashes = await loc(".track-drag-layer").evaluateHandle((layer) => {
    let count = 0;
    const observer = new MutationObserver((changes) => {
      for (const change of changes) count += change.addedNodes.length;
    });
    observer.observe(layer, { childList: true });
    return () => { observer.disconnect(); return count; };
  });
  await v(1).click({ delay: 45 });
  await tag.dblclick();
  assert.equal(await input.count(), 0);
  await v(0).dblclick({ delay: 40 });
  await input.waitFor();
  await page.waitForTimeout(250);
  assert.equal(await flashes.evaluate((stop) => stop()), 0);
  await flashes.dispose();
  assert.equal(await tag.innerText(), "V2");
  assert.equal(await input.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), "特写");
  assert.ok((await input.boundingBox()).y < (await tag.boundingBox()).y);
  const shortWidth = (await input.boundingBox()).width;
  assert.ok(Math.abs(shortWidth - first.width) < 5);
  await input.fill("较长的轨道名称".repeat(6));
  const long = await input.boundingBox();
  assert.ok(long.width > shortWidth * 2 && long.x + long.width <= limit);
  assert.equal((await lock.boundingBox()).x, lockX);
  await input.fill("特写");
  assert.equal((await input.boundingBox()).width, shortWidth);
  await shot("rename");
  await input.fill("并排对照 / PBF");
  const mediumWidth = (await input.boundingBox()).width;
  assert.ok(mediumWidth > shortWidth && mediumWidth < long.width);
  await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
  assert.ok(await input.isVisible());
  await save(() => input.press("Enter"));
  assert.equal((await read()).videoTracks[1].name, "并排对照 / PBF");
  assert.ok(Math.abs((await v(0).boundingBox()).width - mediumWidth) < 5);
  await v(0).dblclick();
  await input.fill("取消");
  await input.press("Escape");
  await input.waitFor({ state: "detached" });
  assert.equal(await v(0).innerText(), "并排对照 / PBF");
  await undo();
  await a(0).dblclick();
  await input.fill("现场原声");
  await save(() => input.blur());
  assert.equal((await read()).audioTracks[0].name, "现场原声");
  await undo();
  await loc(".lanes .narration .track-name").dblclick();
  await input.fill("   ");
  await input.press("Enter");
  await input.waitFor({ state: "detached" });
  assert.equal(await loc(".lanes .narration .track-name").innerText(), "真人旁白");
  await drag(v(0));
  await page.waitForTimeout(250);
  assert.ok(await loc('.track-drop[data-over="true"]').isVisible());
  await shot("delete");
  await page.keyboard.press("Escape");
  await release();
  await loc(".track-drop").waitFor({ state: "hidden" });
  assert.equal((await read()).video.length, 2);
  await drag(v(0));
  const home = await v(0).boundingBox();
  await page.mouse.move(home.x + 15, home.y + home.height / 2);
  await loc('.track-drop[data-over="false"]').waitFor();
  await release();
  assert.equal((await read()).video.length, 2);
  const videos = await positions("video");
  const audios = await positions("audio");
  await lock.click();
  await loc('.lanes .videos .track-lock[aria-pressed="true"]').waitFor();
  await drag(v(1), v(0));
  await loc('.track-insert[data-blocked="true"]').waitFor();
  assert.deepEqual(await positions("video"), videos);
  await release();
  assert.equal((await read()).videoTracks[0].name, "底片");
  await lock.click();
  await loc('.lanes .videos .track-lock[aria-pressed="true"]').waitFor({ state: "hidden" });
  await drag(loc(".lanes .videos .track-label").first(), v(1));
  assert.deepEqual(await positions("video"), swapped(videos));
  assert.deepEqual(await positions("audio"), audios);
  assert.equal((await read()).videoTracks[0].name, "底片");
  await shot("sort");
  await page.keyboard.press("Escape");
  await release();
  assert.deepEqual(await positions("video"), videos);
  await drag(v(0), v(1));
  assert.deepEqual(await positions("video"), swapped(videos));
  await save(release);
  assert.deepEqual(await positions("video"), videos);
  assert.equal((await read()).videoTracks[0].name, "特写");
  assert.equal((await read()).video[0].lane, 1);
  await undo();
  const [a1, a2, a3, c1, c2, c3] = audios;
  await drag(a(2), a(0));
  assert.deepEqual(await positions("audio"), [a2, a3, a1, c2, c3, c1]);
  // Reverse direction without releasing, then leave the group for the delete zone.
  await page.mouse.move(home.x + 10, a2 + (a3 - a2) / 2 - 5);
  assert.deepEqual(await positions("audio"), [a1, a3, a2, c1, c3, c2]);
  const zone = await loc(".track-drop").boundingBox();
  await page.mouse.move(zone.x + 80, a2);
  await loc('.track-drop[data-over="true"]').waitFor();
  assert.deepEqual(await positions("audio"), audios);
  await page.keyboard.press("Escape");
  await release();
  await drag(a(1), a(0));
  assert.deepEqual(await positions("audio"), [a2, a1, a3, c2, c1, c3]);
  await save(release);
  assert.equal((await read()).originals[0].lane, 1);
  await undo();
  await drag(v(0));
  await save(release);
  assert.equal((await read()).video.length, 1);
  await drag(v(0));
  await loc('.track-drop[data-blocked="true"]').waitFor();
  await release();
  assert.equal((await read()).video.length, 1);
  await undo();
  const captionLock = loc(".lanes .caption .track-lock");
  await captionLock.click();
  await loc('.lanes .caption .track-lock[aria-pressed="true"]').waitFor();
  await drag(v(1));
  await release();
  await loc(".track-choice[open]").waitFor();
  assert.ok(await loc(".track-choice [value=remove]").isDisabled());
  assert.ok(await loc(".track-choice [value=unlink]").isEnabled());
  await loc(".track-choice [value=cancel]").click();
  await captionLock.click();
  await loc('.lanes .caption .track-lock[aria-pressed="false"]').waitFor();
  for (const choice of ["cancel", "unlink", "remove"]) {
    await drag(v(1));
    await release();
    const dialog = loc(".track-choice[open]");
    await dialog.waitFor();
    if (choice === "cancel") {
      await page.screenshot({ path: path.join(root, "choice.png") });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal((await read()).video.length, 2);
      continue;
    }
    await save(() => dialog.locator("button[value=" + choice + "]").click());
    const after = await read();
    assert.equal(after.video[0].id, "detail");
    assert.equal(after.originals.length, choice === "remove" ? 0 : 1);
    assert.equal(after.originals[0]?.videoId, undefined);
    await undo();
    assert.equal((await read()).originals[0].videoId, "picture");
  }
  await drag(a(0));
  await release();
  await save(() => loc(".track-choice [value=unlink]").click());
  assert.equal((await read()).video.length, 2);
  assert.deepEqual((await read()).lines[0].binding["zh-CN"], { kind: "free", start: 0, end: 2 });
  await undo();
  for (const kind of ["captions", "narration"]) {
    await drag(loc(".lanes [data-track-kind=" + kind + "] b").first());
    await save(release);
    assert.equal((await read())[kind]["zh-CN"], false);
    await undo();
  }
  const wheel = async (key, delta) => {
    if (key) await page.keyboard.down(key);
    await page.mouse.wheel(0, delta);
    if (key) await page.keyboard.up(key);
  };
  const heights = () => loc(".lanes .track-label, .strip .lane").evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().height));
  const original = await heights();
  const view = loc(".tracks > .scroll");
  const width = await view.evaluate((el) => el.scrollWidth);
  await loc(".strip .videos").hover();
  await wheel("Alt", -120);
  await page.waitForFunction((w) => document.querySelector(".tracks > .scroll").scrollWidth > w, width);
  await page.waitForFunction(() => document.querySelector(".tracks > .scroll").scrollLeft > 0);
  await loc(".lanes .videos").hover();
  const left = await view.evaluate((el) => el.scrollLeft);
  const zoomedWidth = await view.evaluate((el) => el.scrollWidth);
  await wheel("Control", -100);
  await page.waitForFunction((x) => document.querySelector(".tracks > .scroll").scrollLeft < x, left);
  const panned = await view.evaluate((el) => el.scrollLeft);
  assert.equal(panned, left - 100);
  assert.equal(await view.evaluate((el) => el.scrollWidth), zoomedWidth);
  const viewportBox = await view.boundingBox();
  for (const selector of [".film", ".originals .segment"]) {
    const label = await loc(selector + " .clip-name").first().boundingBox();
    assert.ok(label.x >= viewportBox.x - 1 && label.x < viewportBox.x + 10);
  }
  assert.deepEqual(await heights(), original);
  for (const [column, name] of [["lanes", "videos"], ["strip", "subtitles"], ["strip", "audios"]]) {
    const group = loc("." + column + " ." + name);
    const before = await group.boundingBox();
    const start = await heights();
    const selected = await loc(".lanes .track-label, .strip .lane").evaluateAll((rows, name) =>
      rows.map((row) => row.parentElement.classList.contains(name)), name);
    await group.hover();
    await wheel("Shift", -100);
    await page.waitForFunction(([name, h]) =>
      document.querySelector(".lanes ." + name + " .track-label").getBoundingClientRect().height > h,
      [name, start[selected.indexOf(true)]]);
    assert.deepEqual(await heights(), start.map((h, i) => selected[i] ? h + 8 : h));
    assert.deepEqual(await group.boundingBox(), before);
    assert.equal(await view.evaluate((el) => el.scrollLeft), panned);
  }
  await loc(".lanes .audios").hover();
  await wheel("Shift", -300);
  await page.waitForFunction(() => document.querySelector(".lanes .audios").scrollHeight >
    document.querySelector(".lanes .audios").clientHeight + 60);
  const anchorTop = await loc(".lanes .audios").evaluate((el) => el.scrollTop);
  await wheel("", 100);
  await page.waitForFunction((before) => {
    const top = document.querySelector(".lanes .audios").scrollTop;
    return top > before && document.querySelector(".strip .audios").scrollTop === top;
  }, anchorTop);
  await wheel("", -300);
  await page.waitForFunction(() => document.querySelector(".strip .audios").scrollTop === 0 &&
    document.querySelector(".lanes .audios").scrollTop === 0);
  assert.equal(await view.evaluate((el) => el.scrollLeft), panned);
  await shot("wheel");
  await checkRows();
  const adjusted = await heights();
  await page.reload();
  await loc(".lanes .narration .track-name").waitFor();
  await a(2).waitFor();
  assert.deepEqual(await heights(), adjusted);
  const audioHeight = (await loc(".lanes .audios .track-label").first().boundingBox()).height;
  await loc(".lanes .audios").hover();
  await wheel("Shift", 100);
  await page.waitForFunction((h) =>
    document.querySelector(".lanes .audios .track-label").getBoundingClientRect().height === h - 8,
    audioHeight);
  const readjusted = await heights();
  await page.goto(origin + "/src/projects/seed-geometry?locale=zh-CN");
  await a(0).waitFor();
  assert.equal((await loc(".lanes .audios .track-label").first().boundingBox()).height, 48);
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await a(2).waitFor();
  assert.deepEqual(await heights(), readjusted);
  await loc(".strip .videos").hover();
  await wheel("Alt", 290);
  await page.waitForFunction(() => document.querySelector(".film").clientWidth < 220);
  const detail = loc(".film").first();
  const clock = detail.locator(".clip-duration");
  const title = detail.locator(".clip-title");
  assert.ok(await title.evaluate((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth &&
    getComputedStyle(el).textOverflow === "ellipsis"));
  const checkClock = async () => {
    assert.equal(await clock.innerText(), "00:01:00");
    const box = await detail.boundingBox();
    const time = await clock.boundingBox();
    assert.ok(time.x >= box.x && time.x + time.width <= box.x + box.width);
  };
  await checkClock();
  await shot("ellipsis");
  const ruler = await loc(".strip .ruler").boundingBox();
  const upper = await detail.boundingBox();
  const lower = await loc(".film").last().boundingBox();
  const sound = await loc(".originals .segment").boundingBox();
  const playheadX = async () => (await loc(".strip .playhead").boundingBox()).x;
  const initialX = await playheadX();
  await page.mouse.move(ruler.x + 32, ruler.y + 8);
  await page.mouse.down();
  await page.mouse.move(ruler.x + 100, upper.y + 9);
  await release();
  await page.waitForFunction(x => document.querySelector(".strip .playhead").getBoundingClientRect().x > x + 40, initialX);
  const parked = await playheadX();
  const pickedKeys = () => loc(".strip [data-box-selected]").evaluateAll((clips) =>
    clips.map((clip) => clip.dataset.clipKey).sort());
  const clickClip = async (box, modifier) => {
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.click(box.x + 70, box.y + 18);
    if (modifier) await page.keyboard.up(modifier);
  };
  await clickClip(upper, "Control");
  await clickClip(lower, "Shift");
  await clickClip(lower, "Shift");
  assert.deepEqual(await pickedKeys(), ["video:detail", "video:picture"]);
  await clickClip(upper, "Control");
  assert.deepEqual(await pickedKeys(), ["video:picture"]);
  await clickClip(sound, "Control");
  assert.deepEqual(await pickedKeys(), ["original:sound", "video:picture"]);
  assert.ok(await loc(".link-av").isEnabled());
  await clickClip(lower, "Control");
  assert.deepEqual(await pickedKeys(), ["original:sound"]);
  await clickClip(sound, "Control");
  assert.deepEqual(await pickedKeys(), []);
  assert.equal(await playheadX(), parked);
  await clickClip(upper);
  await clickClip(sound, "Shift");
  assert.deepEqual(await pickedKeys(), ["original:sound", "video:detail"]);
  await page.keyboard.down("Control");
  await page.mouse.move(upper.x + 490, lower.y + 8);
  await page.mouse.down();
  await page.mouse.move(lower.x + 55, lower.y + 18, { steps: 3 });
  await release();
  await page.keyboard.up("Control");
  assert.deepEqual(await pickedKeys(), ["original:sound", "video:detail", "video:picture"]);
  await shot("add-selection");
  await page.keyboard.press("Escape");
  assert.deepEqual(await pickedKeys(), []);
  await page.mouse.click(ruler.x + 100, ruler.y + 8);
  await page.waitForFunction(x => document.querySelector(".strip .playhead").getBoundingClientRect().x === x, parked);
  async function marquee() {
    await page.mouse.move(upper.x + 500, upper.y + 18);
    await page.mouse.down();
    await page.mouse.move(upper.x + 60, sound.y + 18, { steps: 8 });
    await loc(".clip-marquee").waitFor();
    assert.equal(await loc(".film[data-marquee-hit]").count(), 2);
    assert.equal(await loc(".originals [data-marquee-hit]").count(), 0);
  }
  await marquee();
  await shot("marquee");
  await page.keyboard.press("Escape");
  await release();
  assert.equal(await loc("[data-box-selected]").count(), 0);
  await marquee();
  await release();
  assert.equal(await loc(".film[data-box-selected]").count(), 2);
  await ordinaryInspector();
  await page.mouse.click(upper.x + 510, upper.y + 18);
  await loc('.video-transform[data-lane="-1"]').waitFor();
  assert.equal(await loc("[data-box-selected]").count(), 0);
  assert.equal(await playheadX(), parked);
  await marquee();
  await release();
  await save(async () => {
    await page.mouse.move(upper.x + 70, upper.y + 18);
    await page.mouse.down();
    await page.mouse.move(upper.x + 120, upper.y + 18, { steps: 4 });
    await release();
  });
  const shifted = await read();
  assert.ok(shifted.video[0].gap > 0.1);
  assert.equal(shifted.video[1].gap, shifted.video[0].gap);
  assert.equal(shifted.originals[0].start, shifted.video[0].gap);
  assert.equal(await playheadX(), parked);
  await undo();
  for (const choice of ["cancel", "unlink", "remove"]) {
    await marquee();
    await release();
    await page.keyboard.press("Delete");
    const button = loc('.clip-choice [value="' + choice + '"]');
    await button.waitFor();
    if (choice === "cancel") {
      await button.click();
      assert.equal((await read()).video.length, 2);
      continue;
    }
    await save(() => button.click());
    const deleted = await read();
    assert.equal(deleted.video.length, 0);
    assert.equal(deleted.originals.length, choice === "remove" ? 0 : 1);
    assert.equal(deleted.originals[0]?.videoId, undefined);
    await undo();
  }
  assert.ok(lower.y > upper.y);
  await page.mouse.move(sound.x + 550, sound.y + 20);
  await page.mouse.down();
  await page.mouse.move(upper.x + 48, upper.y + 8, { steps: 4 });
  await release();
  assert.equal(await loc(".originals [data-box-selected]").count(), 1);
  assert.equal(await loc(".film[data-box-selected]").count(), 0);
  await page.keyboard.press("Delete");
  await loc(".clip-choice").waitFor();
  await save(() => loc('.clip-choice [value="unlink"]').click());
  assert.equal((await read()).video.length, 2);
  assert.equal((await read()).originals.length, 0);
  assert.equal((await read()).lines[0].binding["zh-CN"].kind, "free");
  await undo();
  await lock.click();
  await loc('.lanes .videos .track-lock[aria-pressed="true"]').waitFor();
  await page.mouse.move(upper.x + 500, upper.y + 18);
  await page.mouse.down();
  await page.mouse.move(lower.x + 60, lower.y + 12, { steps: 4 });
  await release();
  assert.equal(await loc(".film[data-box-selected]").count(), 1);
  assert.equal(await detail.getAttribute("data-box-selected"), null);
  await save(async () => {
    await page.mouse.move(lower.x + 75, lower.y + 11);
    await page.mouse.down();
    await page.mouse.move(lower.x + 115, lower.y + 11, { steps: 4 });
    await release();
  });
  const unlockedMove = await read();
  assert.ok(unlockedMove.video.find((c) => c.lane === 0).gap > 0);
  assert.equal(unlockedMove.video.find((c) => c.lane === 1).gap ?? 0, 0);
  await undo();
  await lock.click();
  await loc('.lanes .videos .track-lock[aria-pressed="true"]').waitFor({ state: "hidden" });
  await loc(".strip .videos").hover();
  // Target the duration-only breakpoint. Below 46px both labels are hidden.
  await wheel("Alt", Math.round(Math.log((await detail.boundingBox()).width / 62) / 0.004));
  await page.waitForFunction(() => {
    const width = document.querySelector(".film").clientWidth;
    return width >= 46 && width < 76;
  });
  assert.ok(await title.isHidden());
  await checkClock();
  await loc(".lanes .audios").hover();
  await wheel("Shift", 1000);
  await page.waitForFunction(() => document.querySelector(".lanes .audios .track-label").clientHeight < 30);
  const small = loc(".lanes .audios .track-label").first();
  assert.ok(await small.locator(".track-mute").isVisible());
  assert.ok(await small.locator(".track-format").isVisible());
  const compactCode = await small.locator("b").boundingBox();
  const compactName = await small.locator(".track-name").boundingBox();
  assert.ok(compactCode.x + compactCode.width <= compactName.x);
  assert.ok(compactName.x + compactName.width < (await small.locator(".track-format").boundingBox()).x);
  await shot("compact");
  // Hold the pointer still near either edge, then check clips that have left the viewport.
  const many = await (await fetch(url)).json();
  many.script.audioTracks = Array.from({ length: 12 }, (_, i) => ({ name: "分轨 " + i }));
  many.script.originals = many.script.audioTracks.map((_, lane) => ({
    ...clip, lane, id: lane ? "audio-" + lane : "sound", start: 0, out: 0.8,
  }));
  const updated = await fetch(url, { method: "PUT", body: JSON.stringify({
    script: many.script, revision: many.revision,
  }) });
  assert.ok(updated.ok, await updated.text());
  await page.reload();
  await a(11).waitFor();
  const section = await loc(".strip .audios").boundingBox();
  const scrollBox = async (down) => {
    const top = section.y + 11, bottom = section.y + section.height - 12;
    await page.mouse.move(section.x + section.width * 0.8, down ? top : bottom - 31);
    await page.mouse.down();
    await page.mouse.move(section.x + 100, down ? bottom : top, { steps: 4 });
    await page.waitForFunction(down => {
      const area = document.querySelector(".strip .audios");
      const edge = down ? area.scrollHeight - area.clientHeight : 0;
      return Math.abs(area.scrollTop - edge) < 1 &&
        document.querySelector(".lanes .audios").scrollTop === area.scrollTop;
    }, down);
    assert.equal(await loc(".originals [data-marquee-hit]").count(), 12);
    await release();
    assert.equal(await loc(".originals [data-box-selected]").count(), 12);
    assert.equal(await loc(".film[data-box-selected]").count(), 0);
  };
  await scrollBox(true);
  await scrollBox(false);
  await page.keyboard.press("Escape");
  await loc(".film").first().click({ modifiers: ["Control"] });
  await page.keyboard.down("Control");
  await page.mouse.move(section.x + section.width * 0.8, section.y + 10);
  await page.mouse.down();
  await page.mouse.move(section.x + 120, section.y + section.height - 12, { steps: 5 });
  await page.waitForFunction(() => document.querySelectorAll(".originals [data-marquee-hit]").length === 12);
  await release();
  await page.keyboard.up("Control");
  assert.equal((await pickedKeys()).length, 13);
  assert.equal(await loc(".film[data-box-selected]").count(), 1);
  await shot("scroll-selection");

  // Zoom in so the first and last clips cannot be seen together.
  const wide = await (await fetch(url)).json();
  for (const c of wide.script.originals) {
    c.start = c.lane === 11 ? 1.5 : 0.1;
    c.out = 0.2;
  }
  const changed = await fetch(url, { method: "PUT", body: JSON.stringify({
    script: wide.script, revision: wide.revision,
  }) });
  assert.ok(changed.ok, await changed.text());
  await page.reload();
  await a(11).waitFor();
  await loc(".lanes .audios").hover();
  await wheel("Alt", -280);
  await page.waitForFunction(() => {
    const pane = document.querySelector(".tracks > .scroll");
    return pane.scrollWidth > pane.clientWidth * 2.5;
  });
  const pane = await view.boundingBox();
  const x1 = pane.x + 3, x2 = pane.x + pane.width - 3, middle = (x1 + x2) / 2;
  const y1 = section.y + 10, y2 = section.y + section.height - 5;
  const offset = () => view.evaluate(el => el.scrollLeft);
  const stopped = async () => {
    const before = await offset();
    await page.waitForTimeout(100);
    assert.equal(await offset(), before);
  };
  const waitPan = (min) => page.waitForFunction(min =>
    document.querySelector(".tracks > .scroll").scrollLeft > min, min);
  await page.mouse.move(x1 + 70, y1);
  await page.mouse.down();
  await page.mouse.move(x2, y2);
  await page.waitForFunction(() => document.querySelectorAll(".originals [data-marquee-hit]").length === 12);
  await page.waitForFunction(() => {
    const pane = document.querySelector(".tracks > .scroll");
    return pane.scrollLeft >= pane.scrollWidth - pane.clientWidth - 1;
  });
  await shot("corner-selection");
  await release();
  await stopped();
  assert.equal((await pickedKeys()).length, 12);
  const lastAudio = await loc('[data-clip-key="original:audio-11"]').boundingBox();
  await page.mouse.move(x2 - 30, lastAudio.y + lastAudio.height / 2);
  await page.mouse.down();
  await page.mouse.move(x1, y1);
  await page.waitForFunction(() => document.querySelector(".tracks > .scroll").scrollLeft === 0 &&
    document.querySelector(".strip .audios").scrollTop === 0);
  await release();
  assert.equal((await pickedKeys()).length, 12);
  await page.keyboard.press("Escape");

  const segment = loc('[data-clip-key="original:audio-1"]');
  const audioRect = await segment.boundingBox();
  const grabX = audioRect.x + 70, grabY = audioRect.y + audioRect.height - 5;
  const pxPerSecond = audioRect.width / 0.2;
  const dragRight = async () => {
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(x2, grabY);
    await waitPan(200);
    await page.mouse.move(middle, grabY);
    await stopped();
    assert.ok(Math.abs((await segment.boundingBox()).x + 70 - middle) < 2);
  };
  await dragRight();
  const expectedStart = 0.1 + (middle - grabX + await offset()) / pxPerSecond;
  await save(release);
  const movedAudio = (await read()).originals.find(c => c.id === "audio-1");
  assert.ok(Math.abs(movedAudio.start - expectedStart) < 0.002);
  await undo();
  await view.evaluate(el => { el.scrollLeft = 0; });
  await page.keyboard.press("Escape");
  await page.keyboard.down("Control");
  await page.mouse.click(grabX, grabY);
  await page.mouse.click(grabX, grabY - 26);
  await page.keyboard.up("Control");
  assert.equal((await pickedKeys()).length, 2);
  await dragRight();
  await page.mouse.move(x1, grabY);
  await page.waitForFunction(() => document.querySelector(".tracks > .scroll").scrollLeft < 80);
  await page.mouse.move(x2, grabY);
  await waitPan(200);
  await page.keyboard.press("Escape");
  await stopped();
  await release();
  assert.equal(await loc("[data-group-moving]").count(), 0);
  assert.equal((await read()).originals.find(c => c.id === "audio-1").start, 0.1);

  // Moving a video left and dragging a new asset right both update the placement preview.
  await page.keyboard.press("Escape");
  const detailY = (await detail.boundingBox()).y + 15;
  await page.mouse.move(middle, detailY);
  await page.mouse.down();
  await page.mouse.move(x1, detailY);
  await page.waitForFunction(() => document.querySelector(".tracks > .scroll").scrollLeft === 0);
  await page.keyboard.press("Escape");
  await release();
  await loc(".source:enabled").first().hover();
  await page.mouse.down();
  await page.mouse.move(x2, detailY, { steps: 8 });
  await page.mouse.move(x2, detailY + 1);
  await waitPan(pane.width);
  await page.mouse.move(middle + 150, detailY);
  await page.waitForFunction(([x, tolerance]) => Math.abs(document.querySelector(".video-track .insert-line")
    ?.getBoundingClientRect().x - x) < tolerance, [middle + 150, pxPerSecond / 60 + 1]);
  await stopped();
  const insert = await loc(".video-track .insert-line").boundingBox();
  const insertFrame = (insert.x - pane.x + await offset()) / pxPerSecond * 30;
  assert.ok(Math.abs(insertFrame - Math.round(insertFrame)) < 0.01);
  await page.keyboard.press("Escape");
  await release();
  assert.equal(await loc(".video-track .insert-line").count(), 0);
  assert.equal((await read()).video.length, 2);

  // A multi-row selection scrolls down as a unit. Escape clears the preview.
  await view.evaluate(el => { el.scrollLeft = 0; });
  await page.keyboard.down("Control");
  await page.mouse.click(grabX, grabY - 26);
  await page.mouse.click(grabX, grabY);
  await page.keyboard.up("Control");
  await page.mouse.move(grabX, grabY);
  await page.mouse.down();
  await page.mouse.move(grabX + 5, y2);
  await page.waitForFunction(() => {
    const g = document.querySelector(".strip .audios");
    return g.scrollTop + g.clientHeight >= g.scrollHeight - 1;
  });
  await loc('[data-audio-lane="11"][data-target]').waitFor();
  assert.equal(await loc(".originals [data-group-moving]").count(), 2);
  await page.keyboard.press("Escape");
  await release();
  assert.equal(await loc("[data-group-moving]").count(), 0);
  assert.equal((await read()).originals.find(c => c.id === "audio-1").lane, 1);

  // Drag V1 to V6 with a slight sideways wobble. The pointer stops in the upper
  // gutter while the target, preview and track headers continue to scroll.
  const stack = await (await fetch(url)).json();
  stack.script.videoTracks = Array.from({ length: 6 }, () => ({}));
  stack.script.video = [
    { ...clip, id: "moving", lane: 0, gap: 0.5, out: 0.5 },
    { ...clip, id: "base", lane: 1, out: 1 },
    { ...clip, id: "next", lane: 1, in: 1 },
  ];
  stack.script.originals = [
    { ...clip, id: "linked", videoId: "base", lane: 0, start: 0, out: 1 },
    { ...clip, id: "linked-next", videoId: "next", lane: 0, start: 1, in: 1 },
  ];
  stack.script.originals.push({ ...clip, id: "cue", start: 1.2, out: 0.3, lane: 2 });
  stack.script.lines = [];
  const loaded = await fetch(url, { method: "PUT", body: JSON.stringify({
    script: stack.script, revision: stack.revision,
  }) });
  assert.ok(loaded.ok, await loaded.text());
  await page.reload();
  const moving = loc('[data-clip-key="video:moving"]');
  await moving.scrollIntoViewIfNeeded();
  const videoArea = loc(".strip .videos");
  const region = await videoArea.boundingBox();
  const grab = await moving.boundingBox();
  const cx = grab.x + grab.width / 2;
  const fromV1 = async () => {
    await moving.scrollIntoViewIfNeeded();
    const box = await moving.boundingBox();
    // The split handle can cover the thumbnail when the playhead is on this clip.
    const y = box.y + box.height - Math.min(10, box.height / 4);
    await page.mouse.move(cx, y);
    assert.ok(await moving.evaluate((el, point) => el.contains(document.elementFromPoint(...point)), [cx, y]));
    await page.mouse.down();
  };
  await fromV1();
  assert.ok(await videoArea.evaluate(el => el.scrollTop > 0));
  await page.mouse.move(cx + 8, region.y + 4);
  await page.waitForFunction(() => document.querySelector(".strip .videos").scrollTop === 0 &&
    document.querySelector(".lanes .videos").scrollTop === 0);
  await loc('[data-video-lane="5"][data-target]').waitFor();
  await loc(".snap-guide").waitFor();
  const preview = await moving.boundingBox();
  assert.ok(Math.abs(preview.x - grab.x) < 1);
  assert.ok(Math.abs(preview.y - (await loc('[data-video-lane="5"]').boundingBox()).y) < 2);
  await shot("vertical-snap");
  await save(release);
  assert.deepEqual((await read()).video.find(c => c.id === "moving"), { ...stack.script.video[0], lane: 5 });
  await undo();

  // Snap to another section's edge and release the magnet without moving the pointer.
  await fromV1();
  const cueX = (await loc('[data-clip-key="original:cue"]').boundingBox()).x;
  const rowY = (await moving.boundingBox()).y + 15;
  await page.mouse.move(cx + cueX - grab.x + 4, rowY);
  assert.ok(Math.abs((await moving.boundingBox()).x - cueX) < 1);
  assert.ok(Math.abs((await loc(".snap-guide").boundingBox()).x - cueX) < 1);
  await page.keyboard.down("Alt");
  assert.equal(await loc(".snap-guide").isVisible(), false);
  await page.keyboard.up("Alt");
  await loc(".snap-guide").waitFor();
  await page.keyboard.press("Escape");
  await release();

  // Ordinary dragging covers part of the left clip. Shift uses the existing V2 cut.
  const ranges = loc("[data-edit-range]");
  const pushed = loc("[data-edit-shift]");
  const cue = loc('[data-clip-key="original:cue"]');
  const startInsert = async () => {
    await fromV1();
    const dest = await loc('[data-video-lane="1"]').boundingBox();
    await page.mouse.move(cx + 6, dest.y + dest.height / 2);
  };
  await startInsert();
  const coverage = loc('[data-edit-range="overwrite"]');
  assert.equal(await coverage.count(), 2);
  for (const patch of await coverage.all()) {
    const box = await patch.boundingBox();
    assert.ok(Math.abs(box.x - grab.x) < 1 && Math.abs(box.width - grab.width) < 1);
  }
  await shot("overwrite-preview");
  await page.keyboard.down("Shift");
  assert.equal(await coverage.count(), 0);
  assert.equal(await pushed.count(), 2);
  assert.equal(await loc("[data-edit-piece]").count(), 0);
  assert.equal(await loc(".videos .film").count(), 3);
  assert.ok(Math.abs((await moving.boundingBox()).x - grab.x - grab.width) < 1);
  assert.ok(Math.abs((await loc(".snap-guide").boundingBox()).x - grab.x - grab.width) < 1);
  assert.ok(Math.abs((await cue.boundingBox()).x - cueX) < 1);
  await shot("insert-preview");
  await page.keyboard.up("Shift");
  assert.equal(await pushed.count(), 0);
  assert.equal(await loc("[data-edit-piece]").count(), 0);
  assert.equal(await coverage.count(), 2);
  assert.ok(Math.abs((await cue.boundingBox()).x - cueX) < 1);
  await page.keyboard.down("Shift");
  await page.keyboard.press("Escape");
  await release();
  await page.keyboard.up("Shift");
  assert.equal(await pushed.count(), 0);
  assert.equal(await ranges.count(), 0);
  assert.deepEqual((await read()).originals, stack.script.originals);
  for (const insert of [false, true]) {
    if (insert) await page.keyboard.down("Shift");
    await startInsert();
    assert.equal(await loc(".tracks .strip").getAttribute("data-edit-mode"), insert ? "插入" : "覆盖");
    await save(release);
    assert.equal(await pushed.count(), 0);
    assert.equal(await ranges.count(), 0);
    if (insert) await page.keyboard.up("Shift");
    const saved = await read();
    assert.deepEqual(saved.video.map(c => c.id), ["base", "moving", "next"]);
    assert.deepEqual(saved.video.map(c => [c.in, c.out]), [[0, insert ? 1 : 0.5], [0, 0.5], [1, 2]]);
    assert.deepEqual(saved.originals.map(c => [c.start, c.in, c.out]),
      [[0, 0, insert ? 1 : 0.5], [insert ? 1.5 : 1, 1, 2], [1.2, 0, 0.3]]);
    assert.equal(saved.originals[1].videoId, saved.video[2].id);
    if (insert) {
      // Move the final clip between its two neighbors, then move it back.
      // Grab near its right edge so the pointer and the clip start straddle the midpoint.
      const last = loc('[data-clip-key="video:next"]');
      const baseClip = loc('[data-clip-key="video:base"]');
      for (const forward of [false, true]) {
        await last.scrollIntoViewIfNeeded();
        const box = await last.boundingBox();
        const dest = await (forward ? moving : baseClip).boundingBox();
        const y = box.y + box.height / 2;
        await page.keyboard.down("Shift");
        await page.mouse.move(box.x + box.width * 0.8, y);
        await page.mouse.down();
        await page.mouse.move(dest.x + dest.width * 0.72, y);
        const seam = dest.x + dest.width - (forward ? box.width : 0);
        assert.ok(Math.abs((await last.boundingBox()).x - seam) < 1);
        assert.ok(Math.abs((await loc(".snap-guide").boundingBox()).x - seam) < 1);
        assert.ok(Math.abs((await moving.boundingBox()).x - (forward ? dest.x - box.width : seam + box.width)) < 1);
        await shot(forward ? "reorder-forward" : "reorder-back");
        await save(release);
        await page.keyboard.up("Shift");
        const edited = await read();
        assert.deepEqual(edited.video.map(c => c.id), forward ? ["base", "moving", "next"] : ["base", "next", "moving"]);
        assert.ok(edited.video.every(c => !c.gap));
        assert.equal(edited.originals[1].start, forward ? 1.5 : 1);
        assert.deepEqual(edited.originals[2], stack.script.originals[2]);
      }
      await undo();
      await undo();
    }
    await undo();
    assert.deepEqual((await read()).video, stack.script.video);
  }
  // A library drop uses the same seam and places its own audio there.
  const baseFilm = loc('[data-clip-key="video:base"]');
  await baseFilm.scrollIntoViewIfNeeded();
  const targetBox = await baseFilm.boundingBox();
  await page.keyboard.down("Shift");
  await loc(".source:enabled").first().hover();
  await page.mouse.down();
  const targetX = targetBox.x + targetBox.width * 0.7;
  const targetY = targetBox.y + targetBox.height / 2;
  await page.mouse.move(targetX, targetY, { steps: 8 });
  await page.mouse.move(targetX + 1, targetY);
  const assetPreview = await loc('[data-edit-range="asset"]').boundingBox();
  assert.ok(Math.abs(assetPreview.x - targetBox.x - targetBox.width) < 1);
  assert.equal(await pushed.count(), 2);
  await save(release);
  await page.keyboard.up("Shift");
  const inserted = await read();
  const placed = inserted.video.filter(c => c.lane === 1);
  assert.equal(placed.length, 3);
  assert.equal(placed[0].id, "base");
  assert.equal(placed[2].id, "next");
  assert.equal(inserted.originals.find(c => c.videoId === placed[1].id).start, 1);
  assert.deepEqual(inserted.originals[2], stack.script.originals[2]);
  await undo();
  // Native drags must resolve the final row even when no new dragover event arrives.
  await moving.scrollIntoViewIfNeeded();
  await loc(".source:enabled").first().hover();
  await page.mouse.down();
  await page.mouse.move(cx, region.y + 6, { steps: 8 });
  await page.mouse.move(cx, region.y + 5);
  await page.waitForFunction(() => document.querySelector(".strip .videos").scrollTop === 0);
  await loc('[data-video-lane="5"] .insert-line').waitFor();
  assert.equal(await loc('[data-edit-range="asset"]').count(), 1);
  await save(release);
  assert.equal(await ranges.count(), 0);
  const imported = await read();
  const added = imported.video.find(c => c.lane === 5);
  assert.ok(added);
  assert.equal(imported.originals.find(c => c.videoId === added.id).lane, 1);
  assert.deepEqual(imported.originals[0], stack.script.originals[0]);
  await undo();
  assert.deepEqual(errors, []);
  console.log("Track drag checks passed");
} catch (error) {
  await page?.screenshot({ path: path.join(root, "fail.png") });
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
