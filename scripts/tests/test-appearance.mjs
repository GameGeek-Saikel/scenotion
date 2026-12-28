import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("appearance");
const { server, origin } = await startTestServer(root, 5317);
let browser, page;
try {
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1536, height: 900 } });
  setPageTimeouts(page, 9000);
  const loc = selector => page.locator(selector);
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error); });
  const shot = name => page.screenshot({ path: path.join(root, name + ".png"), animations: "disabled" });
  const surface = loc(".dock-surface");
  const pane = name => surface.locator('[data-dock-pane="' + name + '"]').first();
  const box = name => pane(name).boundingBox();
  const tab = name => page.getByRole("tab", { name, exact: true }).click();
  const saved = name => page.evaluate(id => localStorage.getItem("scenotion.dock." + id), name);
  async function settle() {
    await surface.evaluate(async el => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      await Promise.all(el.getAnimations({ subtree: true }).filter(a =>
        a.effect.getComputedTiming().endTime < 500).map(a => a.finished.catch(() => {})));
    });
  }
  async function reset(id) {
    await loc(".view-menu").click();
    await loc(".view-menu-list .reset-layout").click();
    await settle();
    assert.equal(await saved(id), null);
  }
  async function move(name, dest, fraction = .5, cancel = false) {
    const header = pane(name).locator(":scope > .pane-title");
    const start = await header.evaluate(el => {
      const b = el.getBoundingClientRect();
      const y = b.top + b.height / 2;
      for (let x = b.left + 5; x < b.right - 3; x += 5) {
        const hit = document.elementFromPoint(x, y);
        if (el.contains(hit) && !hit.closest("label,button,input,select,a,[role=slider]")) return [x, y];
      }
    });
    assert.ok(start, "Missing drag handle for " + name);
    const target = await (dest ? box(dest) : surface.boundingBox());
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width * fraction, target.y + target.height / 2, { steps: 8 });
    await loc(".dock-target").waitFor();
    assert.equal(await loc(".dock-target").innerText(), fraction === .5 ? "交换位置" : "停靠到这里");
    if (name === "materials" && !cancel) await shot("docking");
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    await loc(".dock-ghost").waitFor({ state: "hidden" });
    await settle();
  }
  async function visible(count) {
    const boxes = await surface.locator("[data-dock-pane]:visible").evaluateAll(nodes =>
      nodes.map(n => n.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length, count);
    const area = await surface.boundingBox();
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.width > 0 && a.height > 0 && a.right <= area.x + area.width + 2 &&
        a.bottom <= area.y + area.height + 2, "Card outside workspace " + JSON.stringify(a));
      for (const b of boxes.slice(i + 1)) assert.ok(a.right <= b.left || b.right <= a.left ||
        a.bottom <= b.top || b.bottom <= a.top, "Cards overlap " + JSON.stringify([a, b]));
    }
  }
  await page.goto(origin + "/src/projects/seed-geometry?locale=zh-CN");
  await loc(".project-summary").waitFor();
  const favicon = await loc('link[rel=icon]').getAttribute("href");
  assert.equal(favicon, "/scenotion.svg");
  const icon = await page.request.get(origin + favicon);
  assert.match(icon.headers()["content-type"], /image\/svg\+xml/);
  const sample = await browser.newPage({ viewport: { width: 32, height: 32 } });
  await sample.goto(origin + favicon);
  for (const [colorScheme, expected] of [["dark", "rgb(245, 245, 246)"], ["light", "rgb(25, 25, 27)"]]) {
    await sample.emulateMedia({ colorScheme });
    await sample.waitForFunction(fill => getComputedStyle(document.querySelector("path")).fill === fill, expected);
  }
  await sample.setViewportSize({ width: 1330, height: 800 });
  await sample.route("**/src/projects/seed-geometry?locale=zh-CN", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "permissions-policy": "fullscreen=()" } });
  });
  await sample.goto(page.url());
  await sample.locator(".preview-fullscreen").click();
  await sample.locator(".notice").filter({ hasText: "当前页面无法使用全屏" }).waitFor();
  assert.equal(await sample.locator(".preview-fullscreen").getAttribute("title"), "全屏预览");
  await sample.close();
  async function checkFullscreen(exitInBrowser) {
    const control = loc(".preview-fullscreen:visible");
    const shape = () => control.locator("svg").innerHTML();
    const normal = await shape();
    await control.click();
    await loc(':fullscreen .preview-fullscreen[aria-label="退出全屏"][title="退出全屏"]').waitFor();
    assert.notEqual(await shape(), normal);
    await page.mouse.move(1, 1);
    await shot(exitInBrowser ? "grading-fullscreen" : "video-fullscreen");
    if (exitInBrowser) await page.evaluate(() => document.exitFullscreen());
    else await control.click();
    await loc('.preview-fullscreen[aria-label="全屏预览"][title="全屏预览"]').waitFor();
    assert.equal(await shape(), normal);
    assert.equal(await page.evaluate(() => document.fullscreenElement === null), true);
    await settle();
  }
  const joined = await loc(".import-tools :is(.primary, .import-options)").evaluateAll(buttons =>
    buttons.map(el => {
      const box = el.getBoundingClientRect(), css = getComputedStyle(el);
      return [box.x, box.right, box.height, css.borderTopLeftRadius, css.borderTopRightRadius];
    }));
  assert.equal(joined.length, 2);
  assert.equal(joined[0][1], joined[1][0]);
  assert.equal(joined[0][2], joined[1][2]);
  assert.equal(joined[0][4], "0px");
  assert.equal(joined[1][3], "0px");
  assert.equal(joined[0][3], joined[1][4]);
  assert.notEqual(joined[0][3], "0px");
  const commands = loc(".appbar .history-tools button");
  assert.deepEqual(await commands.evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-label"))),
    ["保存项目", "撤销", "重做"]);
  const checkColors = async () => {
    const heads = await loc(".lanes .track-label").evaluateAll(rows => rows.map(row => {
      const style = getComputedStyle(row);
      return {
        fill: style.backgroundColor,
        panel: getComputedStyle(row.closest(".timeline")).backgroundColor,
        width: style.borderLeftWidth,
        stripe: style.borderLeftColor,
        code: getComputedStyle(row.querySelector("b")).color,
      };
    }));
    assert.equal(new Set(heads.map(h => h.stripe)).size, 3);
    for (const {fill, panel, width, stripe, code} of heads) {
      assert.equal(fill, panel);
      assert.equal(width, "2px");
      assert.equal(stripe, code);
      assert.notEqual(fill, stripe);
    }
  };
  await checkColors();
  const meters = loc(".monitor .dim + .mx-loudness-icon");
  await meters.waitFor();
  assert.equal(await loc(".mixer").count(), 0);
  assert.equal(await meters.locator("i:visible").count(), 2);
  await page.waitForFunction(() => document.querySelector(".preview .screen canvas")?.getContext("2d")?.getImageData(80, 80, 1, 1).data[3]);
  await settle();
  const seek = async time => {
    const input = loc(".ruler-timecode");
    await input.fill(time);
    await input.press("Enter");
    await page.waitForFunction(t => document.querySelector(".ruler-timecode").value === t, time);
    await settle();
  };
  await shot("video");
  await loc(".lanes").screenshot({ path: path.join(root, "track-heads.png") });
  await seek("00:00:01:00");
  await loc(".playhead-split").waitFor();
  await loc(".timeline").screenshot({ path: path.join(root, "playhead-motion.png") });
  await shot("editing");
  await seek("00:00:00:00");
  await commands.first().click();
  const notice = loc(".notice").filter({ hasText: "项目已保存" });
  await notice.waitFor();
  await notice.locator("button").click();
  await page.mouse.move(0, 0);
  await loc(".capture-frame").click();
  await loc(".sb-capture").waitFor();
  await loc(".cv-capture").waitFor();
  await shot("capture");
  await page.keyboard.press("Escape");
  await move("materials", "timeline", .88, true);
  assert.equal(await saved("video"), null);
  await move("materials", "timeline", .88);
  await visible(5);
  const media = await box("materials"), tracks = await box("timeline");
  assert.ok(media.x > tracks.x && media.y === tracks.y && media.height === tracks.height);
  await shot("bottom-right");
  const splitter = loc(".dock-divider").last();
  await splitter.press("ArrowLeft");
  await settle();
  assert.ok((await box("materials")).width > media.width);
  const persisted = await saved("video");
  await page.reload();
  await loc(".project-summary").waitFor();
  await settle();
  assert.equal(await saved("video"), persisted);
  assert.ok((await box("materials")).x > (await box("timeline")).x);
  const inspector = await box("inspector");
  await move("materials", "inspector");
  assert.deepEqual(await box("materials"), inspector);
  await move("inspector", null, .997);
  assert.equal((await box("inspector")).height, (await surface.boundingBox()).height);
  await visible(5);
  await reset("video");
  await loc(".film").first().click();
  await shot("selected");
  await loc(".help-menu").click();
  await loc(".help-menu-list button").filter({ hasText: "快捷键" }).click();
  await loc(".hotkeys header small").filter({hasText:"Scenotion 默认"}).waitFor();
  const blade = loc(".hotkeys [data-action=blade]");
  await blade.locator("[data-key=KeyB]").click();
  await page.keyboard.press("n");
  await loc(".hotkeys .danger").waitFor();
  await shot("shortcuts");
  await page.keyboard.press("g");
  await blade.locator("[data-key=KeyG]").waitFor();
  await loc(".hotkeys .primary").click();
  await page.keyboard.press("g");
  await loc(".timeline[data-blade=true]").waitFor();
  await page.keyboard.press("Escape");
  await page.reload();
  await loc(".timeline").waitFor();
  await loc(".help-menu").click();
  await loc(".help-menu-list button").filter({ hasText: "快捷键" }).click();
  await blade.locator(".key-reset").click();
  await blade.locator("[data-key=KeyB]").waitFor();
  await loc(".hotkeys .primary").click();
  console.log("Video docking, persistence, cancellation, resize, swap and key mapping passed");

  for (const [name, id, source, count] of [
    ["脚本", "storyboard", "board", 3], ["调色", "grading", "nodes", 7],
    ["封面", "cover", "layers", 3], ["导出", "delivery", "queue", 5],
  ]) {
    if (id === "delivery") { await tab("视频"); await loc(".appbar .export").click(); }
    else await tab(name);
    await loc('[data-workspace="' + id + '"]').waitFor();
    await pane(source).waitFor();
    await settle();
    await visible(count);
    await shot(id);
    if (id === "grading") {
      await page.keyboard.press("Alt+s");
      await loc('[name="node-1"]').waitFor();
      await loc('[name="node-actions"]').click();
      await loc('[name="menu-rename"]').click();
      await loc('[name="nodeName"]').fill("色彩");
      await loc('[name="nodeName"]').press("Enter");
      await loc('[name="node-1"]').filter({hasText:"色彩"}).waitFor();
      await commands.nth(1).click();
      await loc('[name="node-1"]').filter({hasText:"色彩"}).waitFor({state:"hidden"});
      await commands.nth(2).click();
      await loc('[name="node-1"]').filter({hasText:"色彩"}).waitFor();
    }
    if (id === "cover") {
      const ink = loc(".cv-tools .cv-ink");
      const swatch = await ink.evaluate(el => {
        const style = getComputedStyle(el);
        return [style.width, style.height, style.borderRadius];
      });
      assert.deepEqual(swatch, ["28px", "28px", "50%"]);
      await loc(".cv-tools").screenshot({ path: path.join(root, "cover-tools.png") });
      await ink.fill("#b55783");
      assert.match(await ink.getAttribute("title"), /#B55783/);
      await ink.blur();
      await page.keyboard.press("h");
      await loc('.cv-tools [name=pan][aria-pressed=true]').waitFor();
      await page.keyboard.press("v");
      await loc('.cv-tools [name=move][aria-pressed=true]').waitFor();
    }
    await move(source, null, .003);
    await visible(count);
    assert.ok(await saved(id));
    assert.equal((await box(source)).height, (await surface.boundingBox()).height);
    await reset(id);
    console.log(id + " docking and reset passed");
  }
  await loc(".dl-back").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await loc("html[data-appearance=static]").waitFor({ state: "attached" });
  await page.evaluate(() => localStorage.setItem("scenotion.theme", "light"));
  await page.evaluate(() => localStorage.setItem("scenotion.style.cards", "flat"));
  await page.reload();
  await loc(".workspace[data-theme=light] .timeline").waitFor();
  await settle();
  assert.equal(await pane("materials").evaluate(el => getComputedStyle(el).boxShadow), "none");
  await checkColors();
  await shot("light");
  for (const width of [1280, 1100, 960]) {
    await page.setViewportSize({ width, height: 720 });
    await settle();
    await shot("compact-" + width);
    const monitor = await meters.boundingBox(), bar = await box("timeline");
    assert.ok(monitor.x + monitor.width < bar.x + bar.width && monitor.y + monitor.height < bar.y + 80);
    const overflow = await loc(".timeline-actions").evaluate(el => el.scrollWidth - el.clientWidth);
    assert.ok(overflow < 2, "Timeline toolbar overflows by " + overflow + "px at " + width);
    if (bar.width < 980) {
      await loc(".timeline .range-menu").click();
      await loc(".range-menu-list [data-command=copyClips]").waitFor();
      await loc(".range-menu-list [data-command=markIn]").waitFor();
      await page.keyboard.press("Escape");
    }
  }
  const retina = await browser.newPage({ viewport: {width: 1536, height: 920}, deviceScaleFactor: 2 });
  await retina.goto(origin + "/src/projects/seed-geometry?locale=zh-CN");
  await retina.getByRole("tab", {name:"调色", exact:true}).click();
  for (const width of [1536, 1940]) {
    await retina.setViewportSize({width, height: 920});
    await retina.waitForFunction(() => [".cg-distribution", ".cg-scope canvas"].every(selector => {
      const c = document.querySelector(selector);
      return c?.clientWidth && Math.abs(c.width - c.clientWidth * devicePixelRatio) < 3 &&
        Math.abs(c.height - c.clientHeight * devicePixelRatio) < 3;
    }), undefined, {timeout: 9000});
    const dot = await retina.locator(".cg-plot circle").first().boundingBox();
    assert.ok(Math.abs(dot.width - dot.height) < .1);
  }
  await retina.locator(".cg-plot").screenshot({ path: path.join(root, "curve-2x.png") });
  await retina.close();
  console.log("Joined import, compact menus, flat cards and high-DPI grading passed");
  await page.goto(origin);
  await loc(".lib-tile").first().waitFor();
  await shot("library");

  // The two channels carry different test tones and levels. No mixer panel is opened.
  const file = path.join(root, "stereo.mp4");
  execFileSync(ffmpeg.path, ["-v", "error", "-f", "lavfi", "-i", "color=c=0x252d3a:s=320x180:d=6",
    "-f", "lavfi", "-i", "aevalsrc=0.36*sin(2*PI*330*t)|0.045*sin(2*PI*880*t):s=48000:d=6",
    "-c:v", "libx264", "-c:a", "aac", file], { windowsHide: true });
  const request = async (route, method, body) => {
    const response = await fetch(origin + "/__scenotion/narration/" + route, { method, body,
      headers: { origin, "sec-fetch-site": "same-origin" } });
    assert.ok(response.ok, route);
    return response.json();
  };
  const asset = await request("footage?project=footage&name=stereo.mp4", "POST", await readFile(file));
  const route = "studio?project=footage";
  const { script, revision } = await request(route, "GET");
  const clip = { source: asset.file, in: 0, out: 6, speed: 1 };
  script.video = [{ ...clip, id: "picture" }];
  script.originals = [{ ...clip, id: "sound", start: 0, lane: 0, videoId: "picture" }];
  script.audioTracks = [{ name: "Stereo", channels: 2 }];
  await request(route, "PUT", JSON.stringify({ script, revision }));
  await page.evaluate(() => localStorage.setItem("scenotion.theme", "dark"));
  await page.setViewportSize({ width: 1536, height: 900 });
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await meters.waitFor();
  await loc(".monitor .icon").click();
  await loc(".transport .play").click();
  await page.waitForFunction(() => {
    const bars = [...document.querySelectorAll(".mx-loudness-icon [data-lit=true] b")];
    const empty = bars.map(b => parseFloat(b.style.clipPath.slice(6)));
    return empty.length === 2 && empty[0] + 8 < empty[1];
  });
  await loc(".monitor").screenshot({ path: path.join(root, "stereo.png") });
  await shot("audio");
  const scissors = loc(".playhead-split");
  assert.equal(await scissors.count(), 0);
  await loc(".transport .play").click();
  console.log("Stereo levels, narrow screens, light theme and reduced motion passed");
  const toggle = async checked => {
    await loc(".track-display").click();
    await loc(".track-display-list [name=scissors]").setChecked(checked);
    await page.keyboard.press("Escape");
  };
  await seek("00:00:00:00");
  assert.equal(await scissors.count(), 0);
  await seek("00:00:02:00");
  await scissors.waitFor();
  const audioLock = loc(".lanes .audios .track-lock").first();
  await audioLock.click();
  await loc('.lanes .audios .track-lock[aria-pressed="true"]:enabled').waitFor();
  assert.equal(await scissors.count(), 0);
  await audioLock.click();
  await scissors.waitFor();
  await toggle(false);
  assert.equal(await scissors.count(), 0);
  await page.reload();
  await loc(".film").waitFor();
  await seek("00:00:02:00");
  assert.equal(await scissors.count(), 0);
  await toggle(true);
  await scissors.waitFor();
  const head = await scissors.boundingBox(), film = await loc(".film").boundingBox();
  assert.ok(head.y > film.y && head.y + head.height < film.y + film.height);
  const clipAt = y => page.evaluate(([x,y]) => document.elementFromPoint(x,y)?.closest("[data-clip-key]")?.dataset.clipKey,
    [head.x + head.width / 2, y]);
  assert.equal(await clipAt(film.y + film.height - 8), "video:picture");
  for (const key of ["Control", "Shift", "Meta"]) {
    await page.keyboard.down(key);
    await scissors.waitFor({ state: "hidden" });
    assert.equal(await clipAt(head.y + head.height / 2), "video:picture");
    await page.keyboard.up(key);
    await scissors.waitFor();
  }
  await page.mouse.move(head.x + 3, head.y + 8);
  await page.mouse.down();
  await page.mouse.move(head.x + 3 + film.width / 6, head.y + 8, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector(".ruler-timecode").value === "00:00:03:00");
  await settle();
  assert.equal(await loc(".film").count(), 1);
  await page.mouse.move(10, 10);
  await loc(".timeline").screenshot({ path: path.join(root, "playhead.png") });
  const expectSplit = async () => {
    await loc(".film").nth(1).waitFor();
    await loc(".originals .segment").nth(1).waitFor();
    const result = (await request(route, "GET")).script;
    assert.deepEqual(result.video.map(c => [c.in,c.out]), [[0,3],[3,6]]);
    assert.deepEqual(result.originals.map(c => [c.in,c.out]), [[0,3],[3,6]]);
    assert.equal(await scissors.count(), 0);
    await commands.nth(1).click();
    await loc(".film").nth(1).waitFor({ state: "detached" });
  };
  await scissors.click();
  await expectSplit();
  await loc(".originals .segment").click({ position: { x: 80, y: 8 } });
  await seek("00:00:03:00");
  await scissors.waitFor();
  const audio = await loc(".originals .segment").boundingBox(), handle = await scissors.boundingBox();
  assert.ok(handle.y > audio.y && handle.y + handle.height < audio.y + audio.height);
  assert.equal(await clipAt(audio.y + audio.height - 8), "original:sound");
  await scissors.press("Enter");
  await expectSplit();
  console.log("Playhead scissors, drag, display preference, linked video/audio and undo passed");

  // Exercise the full multi-track tutorial, including the responsive voice inspector.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => localStorage.setItem("scenotion.style.cards", "raised"));
  await page.setViewportSize({width: 1920, height: 1080});
  await page.goto(origin + "/?ui=zh-CN");
  await loc(".lib-tile").filter({hasText:"Seed Geometry"}).locator(".lib-open").click();
  await loc(".vo-clip.voice").first().waitFor({timeout: 30000});
  // The timeline mounts before the tutorial player finishes its initial seek.
  await page.waitForFunction(() => document.querySelector(".preview .screen canvas")
    ?.getContext("2d")?.getImageData(80, 80, 1, 1).data[3], undefined, { timeout: 30000 });
  await seek("00:00:04:19");
  await page.waitForFunction(() => document.querySelector(".asset .thumb img")?.naturalWidth >= 480);
  await page.waitForFunction(() => {
    const c = document.querySelector(".originals .vo-wave canvas");
    return c && c.width > 800 &&
      c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((value, i) => i % 4 === 3 && value);
  }, undefined, {timeout: 30000});
  assert.ok(await loc(".clip-duration:visible").evaluateAll(times =>
    times.every(time => parseFloat(getComputedStyle(time).fontSize) >= 10)));
  await page.mouse.move(1, 1);
  await shot("seed-video");
  await checkFullscreen(false);
  await loc(".asset-tabs [aria-label=音频]").click();
  await loc(".import-tools [aria-label=导入音频], .import-tools [title=导入音频]").first().waitFor();
  await loc(".vo-clip.voice").first().click();
  const wave = loc(".take-monitor canvas");
  await wave.waitFor();
  const readyWave = () => page.waitForFunction(() => {
    const c = document.querySelector(".take-monitor canvas");
    return c && c.width >= c.clientWidth - 1 &&
      c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((value, i) => i % 4 === 3 && value);
  });
  await readyWave();
  const small = await wave.evaluate(c => c.width);
  await page.setViewportSize({width: 2560, height: 1340});
  await settle();
  await readyWave();
  assert.ok(await wave.evaluate(c => c.width) > small);
  await loc(".narration-waveform").click();
  await page.mouse.move(1, 1);
  await shot("seed-voice");
  await seek("00:00:04:19");
  await tab("调色");
  await loc(".cg-strip > button").first().click();
  await settle();
  await page.waitForFunction(() => {
    const c = document.querySelector(".cg-thumb canvas");
    return c && c.width >= c.clientWidth - 1 &&
      c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((value, i) => i % 4 === 3 && value);
  });
  await page.mouse.move(1, 1);
  await shot("seed-grading");
  await checkFullscreen(true);
  assert.deepEqual(errors, []);
  console.log("Tutorial, high-resolution thumbnails and voice waveform resizing passed");
} catch (error) {
  await page?.screenshot({ path: path.join(root, "failure.png") });
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
