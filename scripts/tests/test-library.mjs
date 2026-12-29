import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, copyFile, stat } from "node:fs/promises";
import path from "node:path";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";
import ffmpeg from "@ffmpeg-installer/ffmpeg";

const root = await testDirectory("library");
await mkdir(path.join(root, "content/narration"), { recursive: true });
await copyFile(
  "content/narration/seed-geometry.json",
  path.join(root, "content/narration/seed-geometry.json"),
);
const { server, origin } = await startTestServer(root, 5292);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function api(route, body, method = "POST") {
  const res = await fetch(
    base + route,
    body ? { method, headers, body: JSON.stringify(body) } : {},
  );
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
const run = (action, args) => api("library", { action, ...args });
const doc = async (p) =>
  JSON.parse(await readFile(path.join(p.folder, "project.scenotion"), "utf8"));
async function until(test, timeout = 15000) {
  const end = Date.now() + timeout;
  while (!(await test())) {
    if (Date.now() > end) throw Error("Timeout: " + test);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
let browser, page;
try {
  browser = await chromium.launch({ channel: "msedge" });
  page = await browser.newPage({ viewport: { width: 1320, height: 820 } });
  setPageTimeouts(page, 30000);
  const errors = [];
  page.on("pageerror", (e) => {
    console.log(String(e));
    errors.push(String(e));
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.warn(m.text().slice(0, 300));
  });
  page.on("response", async (r) => {
    if (r.status() >= 400 && r.url().includes("/__scenotion"))
      console.log(r.url(), r.status(), (await r.text().catch(() => "")).slice(0, 180));
  });
  const loc = (selector) => page.locator(selector);
  const snap = (name) => page.screenshot({ path: path.join(root, name + ".png") });
  await page.goto(origin + "/?ui=zh-CN");
  await loc(".lib-tile").waitFor();
  assert.equal(await loc(".lib-tile").count(), 1);
  await loc(".lib-welcome .primary").click();
  await loc(".lib-modal [name=name]").fill("剪辑一");
  assert.equal(await loc(".lib-modal .primary").isDisabled(), true);
  await loc(".lib-modal [name=sourceLanguage]").fill("zh-CN");
  await loc(".lib-modal .primary").click();
  await loc(".sn.workspace").waitFor();
  assert.equal(await loc(".workspace .fold, [title='素材关联']").count(), 0);
  assert.equal(await loc(".appbar .history-tools button").count(), 3);
  const clickMenu = async (menu, label) => {
    await loc("." + menu).click();
    await loc("." + menu + "-list button")
      .filter({ hasText: label })
      .click();
  };
  await clickMenu("app-menu", "插件管理");
  await loc("dialog.plugin-manager[open]").waitFor();
  await page.keyboard.press("Escape");
  await loc(".plugin-manager").waitFor({ state: "hidden" });
  await clickMenu("help-menu", "快捷键");
  await loc("dialog.hotkeys[open]").waitFor();
  assert.match(await loc(".hotkeys").innerText(), /Ctrl/);
  await page.keyboard.press("Escape");
  await loc(".hotkeys").waitFor({ state: "hidden" });
  await loc(".app-menu").click();
  assert.equal(await loc(".app-menu-list").getByText("关于 Scenotion").count(), 0);
  await loc(".hub-item[aria-current=page]").waitFor();
  await loc(".switch-project").click();
  await loc(".hub-item[aria-current=page]").waitFor();
  await loc(".hub-item:focus").waitFor();
  await page.keyboard.press("ArrowLeft");
  await loc(".switch-project:focus").waitFor();
  await page.keyboard.press("ArrowRight");
  await loc(".hub-item:focus").waitFor();
  await page.keyboard.press("ArrowUp");
  await loc(".back-to-projects:focus").waitFor();
  await page.keyboard.press("Escape");
  await loc(".project-name").click();
  assert.equal(await loc(".project-name-list").getByText("切换项目").count(), 0);
  assert.equal(await loc(".project-name-list [aria-keyshortcuts]").count(), 3);
  await page.keyboard.press("Escape");
  await clickMenu("project-name", "项目设置");
  await loc(".project-dialog[open]").waitFor();
  const projectDialog = loc(".project-dialog");
  await projectDialog.getByRole("tab", { name: "优化媒体与渲染缓存" }).click();
  const checkProxyDefaults = async () => {
    assert.equal(await projectDialog.locator("[name=proxy]").inputValue(), "720");
    assert.equal(await projectDialog.locator("[name=proxyFormat]").inputValue(), "dnxhr-lb");
    assert.equal(await projectDialog.locator("[name=cacheMode]").inputValue(), "auto");
  };
  await checkProxyDefaults();
  await projectDialog.screenshot({ path: path.join(root, "new-project-proxy.png") });
  await projectDialog.locator("[name=proxyFormat]").selectOption("h264");
  await projectDialog.locator("[name=proxy]").selectOption("0");
  await projectDialog.getByRole("button", { name: "恢复默认" }).click();
  await checkProxyDefaults();
  await page.keyboard.press("Escape");
  await clickMenu("project-name", "项目设置");
  await loc(".project-dialog").getByRole("tab", { name: "视频本地化" }).click();
  assert.equal(await loc(".ps-language").count(), 1);
  assert.equal(await loc(".ps-source-badge").innerText(), "源语言");
  await loc('[name="workflow-zh-CN"]').selectOption("voice");
  await loc('[name="newLanguage"]').fill("es-419");
  await loc(".project-dialog").getByRole("button", { name: "添加语言" }).click();
  assert.equal(await loc('[name="workflow-es-419"]').inputValue(), "script");
  await loc(".project-dialog button[type=submit]").click();
  await loc(".project-dialog").waitFor({ state: "hidden" });
  assert.equal(await loc(".timeline .workflow").count(), 0);
  await clickMenu("project-name", "项目设置");
  await loc(".project-dialog").getByRole("tab", { name: "视频本地化" }).click();
  assert.equal(await loc('[name="workflow-zh-CN"]').inputValue(), "voice");
  assert.equal(await loc('[name="workflow-es-419"]').inputValue(), "script");
  await page.keyboard.press("Escape");
  await clickMenu("project-name", "存档与恢复");
  await loc(".lib-modal input").waitFor();
  await page.keyboard.press("Escape");
  for (const title of ["剪辑一 · 修订", "剪辑一"]) {
    await clickMenu("project-name", "重命名项目");
    await loc(".lib-modal input[name=name]").fill(title);
    await loc(".lib-modal .primary").click();
    await loc(".lib-modal").waitFor({ state: "hidden" });
    assert.equal(await loc(".project-name").innerText(), title);
    assert.equal((await api("library")).items[0].name, title);
  }
  await clickMenu("project-name", "保存项目");
  await loc(".notice[role=status]").waitFor();
  await loc(".view-menu").click();
  const panes = ["materials", "preview", "inspector", "timeline", "fxLibrary"];
  const cards = [".library", ".preview", ".properties", ".timeline", ".fx-library"];
  const check = (i) => loc(".view-menu-list button[data-pane=" + panes[i] + "]");
  const all = (1 << panes.length) - 1;
  let current = all;
  for (let mask = 1; mask <= all; mask++) {
    for (const bit of [true, false]) {
      for (let i = 0; i < panes.length; i++) {
        if (Boolean(mask & (1 << i)) === bit && Boolean(current & (1 << i)) !== bit)
          await check(i).click();
      }
    }
    current = mask;
    for (let i = 0; i < panes.length; i++) {
      assert.equal(await loc(".workspace " + cards[i]).isVisible(), Boolean(mask & (1 << i)));
      assert.equal(await check(i).isDisabled(), mask === 1 << i);
    }
    assert.equal(
      await loc(".workspace .splitter:visible").count(),
      mask.toString(2).split("1").length - 2,
    );
  }
  await loc(".reset-layout").click();
  await loc(".library h2").dblclick();
  await loc(".timeline").waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await loc(".timeline").waitFor();
  await clickMenu("app-menu", "新建项目");
  await loc(".lib-modal input[name=name]").waitFor();
  await page.keyboard.press("Escape");
  await loc(".app-menu").click();
  await loc('.workspace .appbar [title="偏好设置"]').click();
  await loc(".pref-ai").click();
  assert.equal(await loc(".sn-preferences select[name=tier]").inputValue(), "pro");
  await loc(".pref-tabs button").last().click();
  await loc(".sn-preferences [name=automaticGpu]").waitFor();
  await page.mouse.move(0, 0);
  await loc(".sn-preferences").screenshot({ path: path.join(root, "editor-preferences.png") });
  await loc(".sn-preferences > header button").click();
  const p = (await api("library")).items[0];
  const id = p.id;
  console.log(id);
  const studio = () => api("studio?project=" + id);
  const save = async (patch) => {
    const s = await studio();
    return api(
      "studio?project=" + id,
      { revision: s.revision, script: { ...s.script, ...patch } },
      "PUT",
    );
  };
  const file = path.join(root, "input.mp4");
  execFileSync(ffmpeg.path, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:size=320x180:duration=1",
    "-c:v",
    "libx264",
    file,
  ]);
  const asset = await fetch(base + "footage?project=" + id + "&name=red.mp4", {
    method: "POST",
    body: await readFile(file),
  });
  assert.equal(asset.status, 201);
  const clip = (await asset.json()).file;
  await save({
    video: [{ id: "v1", source: clip, in: 0, out: 0.6, speed: 1 }],
    settings: { ...(await studio()).script.settings, width: 320, height: 180, proxy: 540, proxyFormat: "h264" },
  });
  await run("snapshot", { id, name: "第一版" });
  await save({ markers: [0.2] });
  const version = (await run("history", { id })).find((v) => v.name === "第一版");
  await run("restore", { id, file: version.file });
  assert.equal((await studio()).script.markers, undefined);
  assert.equal((await studio()).script.video.length, 1);
  const proxy = await fetch(base + "movie?project=" + id + "&file=" + clip + "&proxy=540");
  assert.ok(proxy.ok);
  await proxy.arrayBuffer();
  assert.ok(
    (await stat(path.join(p.folder, "Cache/Proxies", clip.slice(0, -4) + "-proxy-540.mp4"))).size,
  );
  for (const name of ["项目组 A", "项目组 B"]) {
    const group = await run("group", { name });
    await run("membership", { id: group.id, member: id, include: true });
  }
  assert.equal((await api("library")).items.filter((i) => i.members?.[0]?.id === id).length, 2);
  await page.reload();
  await loc(".source-entry:has(.asset.source) .source-more").first().click();
  await loc(".source-actions").getByText("重新链接").waitFor();
  await page.keyboard.press("Escape");
  await loc(".workspace .export").click();
  const destination = path.join(p.folder, "Exports");
  const locationField = loc(".dl-folder input");
  assert.equal(await locationField.inputValue(), destination);
  assert.equal(await locationField.getAttribute("data-tip"), destination);
  await loc(".dl-folder").screenshot({ path: path.join(root, "destination.png") });
  let pickerProject;
  await page.route(
    "**/__scenotion/narration/folder*",
    (route) => {
      pickerProject = new URL(route.request().url()).searchParams.get("project");
      return route.fulfill({ json: { folder: destination } });
    },
    { times: 1 },
  );
  await loc(".dl-folder button").first().click();
  await until(() => pickerProject !== undefined);
  assert.equal(pickerProject, id);
  const resolution = loc(".dl-settings [name=scale]");
  assert.equal(await resolution.inputValue(), "timeline");
  await resolution.selectOption("1");
  await loc("input[name=filename]").fill("final-video");
  await until(async () => (await doc(p)).delivery?.name === "final-video");
  assert.equal((await doc(p)).delivery.folder, "");
  assert.equal((await doc(p)).delivery.name, "final-video");
  assert.equal((await doc(p)).delivery.exportMode, undefined);
  assert.equal((await doc(p)).deliveryUi.exportMode, "simple");
  assert.equal((await doc(p)).deliveryUi.fixedShortEdge, Math.min((await studio()).script.settings.width,
    (await studio()).script.settings.height));
  assert.equal((await studio()).delivery.exportMode, "simple");
  await page.reload();
  await loc(".workspace .export").click();
  assert.equal(await loc("input[name=filename]").inputValue(), "final-video");
  assert.equal(await resolution.inputValue(), "1");
  await loc("input[name=filename]").fill("fast-exit");
  await loc(".dl-back").click();
  await until(async () => (await doc(p)).delivery?.name === "fast-exit");
  const queue = "queue?project=" + id;
  const options = { ...(await studio()).delivery, audio: false, sidecar: "off" };
  const job = await api(queue, { action: "add", options, revision: (await studio()).revision });
  await api(queue, { action: "run", id: job.id, revision: (await studio()).revision });
  await until(
    async () => (await api(queue)).some((j) => ["error", "done"].includes(j.status)),
    90000,
  );
  const result = (await api(queue))[0];
  assert.equal(result.status, "done", result.error);
  assert.ok((await stat(path.join(p.folder, "Exports/fast-exit.mp4"))).size);
  await loc(".workspace .export").click();
  assert.equal(await loc(".dl-info .dl-path").innerText(), destination);
  await page.goto(origin + "/?ui=zh-CN");
  await loc(".lib-frame img[alt='剪辑一']").waitFor({ timeout: 40000 });
  await loc(".lib-frame img[alt='Seed Geometry']").waitFor({ timeout: 40000 });
  await snap("home");
  await loc(".lib-tile").filter({ hasText: "项目组 A" }).locator(".lib-open").click();
  await loc(".lib-welcome h1").filter({ hasText: "项目组 A" }).waitFor();
  assert.equal(await loc(".lib-tile").count(), 1);
  await loc(".lib-tile .lib-more").click();
  await loc(".lib-actions button").filter({ hasText: "存档与恢复" }).click();
  await loc(".lib-rows strong").filter({ hasText: "第一版" }).waitFor();
  await page.keyboard.press("Escape");
  await loc(".lib-nav[aria-label='全部项目']").click();
  await loc("button[title='列表视图']").click();
  await loc(".lib-items.rows").waitFor();
  await loc("input[type=search]").fill("剪辑一");
  assert.equal(await loc(".lib-tile").count(), 1);
  await loc("input[type=search]").fill("");
  const tutorial = await run("tutorial");
  const migrated = await doc(tutorial);
  assert.ok(migrated.script.video.some(clip => clip.source === "Phyllotaxis"));
  assert.match(migrated.script.video[0].source, /\.mp4$/);
  assert.ok((await stat(path.join(tutorial.folder, "Media", migrated.script.video[0].source))).size);
  assert.equal(migrated.script.overlays, undefined);
  assert.equal(migrated.script.storyboard.shots.length, 24);
  assert.equal(migrated.script.video.filter(clip => !clip.lane).length, 24);
  for (const shot of migrated.script.storyboard.shots) {
    const file = path.join(tutorial.folder, "Media/Storyboard", shot.images[0].file);
    assert.ok((await stat(file)).size && (await stat(file + ".thumb.png")).size);
  }
  assert.ok(migrated.script.video.some(c => c.source === "CodeSeedAlgorithm"));
  assert.equal(migrated.script.motionScenes.globe.objects.p0.kind, "mesh");
  assert.equal(migrated.script.covers["zh-CN"].art.layers.length, 4);
  assert.equal(migrated.script.settings.cacheMB, undefined);
  assert.equal(migrated.entry, "seed-geometry");
  assert.deepEqual([...new Set(migrated.script.originals.map(c => c.lane))], [0, 1, 2]);
  const { tracks } = await api("studio?project=" + tutorial.id);
  for (const locale of ["zh-CN", "en-US"]) {
    const track = tracks[locale];
    assert.equal(track.videoCount, 3);
    assert.equal(track.audioCount, 3);
    assert.equal(track.narration, true);
    assert.equal(track.pictureEnd, 216);
    assert.equal(track.audioEnd, 216);
    const spoken = track.clips.filter(clip => clip.take && !clip.muted);
    assert.deepEqual(spoken.map(clip => clip.start), Array.from({ length: 24 }, (_, i) => 9 * i + .3));
    assert.equal(Object.keys(migrated.takes[locale]).length, 24);
    for (const line of migrated.script.lines) {
      const [take] = migrated.takes[locale][line.id].takes;
      assert.ok(take.active && take.duration > 0 && take.duration <= line.end - line.start);
      assert.equal(take.scriptText, line.text[locale]);
      assert.equal((await stat(path.join(tutorial.folder, "Media", locale, take.file))).size, take.size);
    }
  }
  for (const clip of migrated.script.originals)
    assert.ok((await stat(path.join(tutorial.folder, "Media", clip.source))).size > 0);
  await loc(".lib-nav[title]").click();
  const dialog = loc("dialog.sn-preferences");
  const capture = (name) => dialog.screenshot({ path: path.join(root, name + ".png") });
  await capture("general");
  await loc("input[name=autoMinutes]").fill("12");
  await loc(".pref-tabs button").last().click();
  await dialog.locator("[name=automaticGpu]").waitFor();
  assert.equal(await dialog.locator("small:not([role])").count(), 0);
  await page.mouse.move(0, 0);
  await capture("preferences");
  if ((await dialog.locator("[name=gpu]").count()) === 1) {
    assert(
      await dialog.locator(".pref-body").evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    );
  }
  await dialog.locator("[name=decodeMode]").hover();
  const hint = loc("[role=tooltip]");
  await hint.waitFor({ timeout: 4000 });
  assert.match(await hint.innerText(), /时间轴预览/);
  await capture("tooltip");
  await page.keyboard.press("Escape");
  await hint.waitFor({ state: "hidden" });
  assert(await dialog.isVisible());
  await page.mouse.move(0, 0);
  await dialog.locator("[name=cacheMB]").focus();
  await page.keyboard.press("Shift+Tab");
  await hint.waitFor({ timeout: 4000 });
  assert.equal(
    await dialog.locator(".pref-rescan").getAttribute("aria-describedby"),
    "scenotion-tooltip",
  );
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 620, height: 510 });
  await dialog.locator("[name=proxyEncoder]").scrollIntoViewIfNeeded();
  await capture("compact");
  const proxyBox = await dialog.locator("[name=proxyEncoder]").boundingBox();
  const footer = await dialog.locator("footer").boundingBox();
  assert(proxyBox.y + proxyBox.height <= footer.y && footer.y + footer.height <= 510);
  assert(await dialog.evaluate((d) => d.scrollWidth === d.clientWidth));
  await page.setViewportSize({ width: 1320, height: 820 });
  await dialog.locator(".primary").click();
  await until(async () => (await api("library")).preferences.autoMinutes === 12);
  assert.equal((await doc(p)).script.settings.cacheMB, undefined);
  await dialog.waitFor({ state: "hidden" });
  await page.goto(origin + "/?ui=en-US");
  await loc(".lib-top button").last().click();
  await loc(".lib-home[data-theme=light] .lib-nav[title]").click();
  await loc(".pref-tabs button").last().click();
  await dialog.locator("[name=automaticGpu]").waitFor();
  await page.mouse.move(0, 0);
  await capture("light");
  assert.deepEqual(errors, []);
  console.log("Library passed");
} catch (e) {
  if (page) {
    await page.screenshot({ path: path.join(root, "failure.png") }).catch(() => {});
    console.log((await page.locator("body").innerText()).slice(0, 500));
  }
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
