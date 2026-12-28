import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffprobe from "@ffprobe-installer/ffprobe";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";

const root = await testDirectory("plugins");
const { server, origin } = await startTestServer(root, 5316);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const theme = "UEsDBBQAAAAIABCxl13UhMAOewAAAJYAAAASAAAAc2FtcGxlL3BsdWdpbi5qc29uNMdBCsIwEEDRu3y3odRl5gaCS9fCkI41YDMhaQUpvbsg+HZvJ08Ifd2m7EMuU56dQNHFEC7/a80I9zOBt7WevSCch3EYCSRdbfb2Qbg9bTECc/OtIlw96YtAs+5bS9aRHa3VtGlJ9ltKVlaEU4wxPpTjOL4AAAD//wMAUEsBAhQAFAAAAAgAELGXXdSEwA57AAAAlgAAABIAAAAAAAAAAAAAAAAAAAAAAHNhbXBsZS9wbHVnaW4uanNvblBLBQYAAAAAAQABAEAAAACrAAAAAAA=";
let browser, page;
async function api(route, data) {
  const r = await fetch(base + route, data ? { method: "POST", headers, body: JSON.stringify(data) } : {});
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
try {
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER } : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1320, height: 850 } });
  setPageTimeouts(page, 15000);
  const errors = [];
  const requests = [];
  page.on("request", r => requests.push(new URL(r.url()).pathname));
  const expectNoPlugins = () => {
    const pluginModules = /\/(plugins\/[\w-]+\/src\/|editor\/plugins\/(?:projectMotions|MotionEditor)|editor\/workspace\/Effect|src\/narration\/(?:mixer|loudness|metering|filter|color|grading)|@cliff-format|plugins\/module)/;
    assert.deepEqual([...new Set(requests.filter(url => pluginModules.test(url)))], []);
  };
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  page.on("console", m => { if (m.type() === "error") console.error(m.text().slice(0,400)); });
  const loc = selector => page.locator(selector);
  const click = title => page.getByRole("button", { name: title, exact: true }).click();
  const toggle = id => loc('[data-plugin="' + id + '"] [role=switch]').click();
  const pick = id => loc('[data-plugin="' + id + '"] .pm-pick').click();
  const ready = () => loc(".app-menu, .lib-home .plugin-button, .native-plugins .plugin-button").waitFor();
  const menu = async () => {
    await ready();
    if (await loc(".app-menu").count()) await loc(".app-menu").click();
  };
  const open = async (warnings = 0) => {
    await menu();
    await loc(".plugin-button").click();
    await loc(".plugin-manager").waitFor();
    assert.equal(await loc(".pm-warning").count(), warnings, await loc(".pm-scroll").innerText());
  };
  const save = async () => {
    await Promise.all([page.waitForEvent("load"), click("保存并重载")]);
    await ready();
  };
  const english = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  await english.goto(origin + "/?ui=en-US");
  await english.locator(".plugin-button").click();
  for (const item of await english.locator(".pm-item").all()) {
    await item.locator(".pm-pick").click();
    const overview = english.locator(".pm-overview");
    const captions = await overview.locator(".pm-caption button").evaluateAll(buttons => buttons.map(b => b.title));
    assert.doesNotMatch([await overview.innerText(), ...captions].join(" "), /\p{Script=Han}|pluginAbout_|pluginShot_/u);
  }
  await english.close();
  await page.goto(origin);
  await open();
  await toggle("scenotion.appearance");
  await save();
  await page.setViewportSize({ width: 420, height: 680 });
  const nativePlugins = loc(".native-plugins .plugin-button");
  const projectHeader = page.getByText(/^项目\s*MCP$/);
  await projectHeader.locator(".plugin-button").waitFor();
  assert.ok(await projectHeader.locator(".mcp-button").isVisible());
  assert.equal(await loc(".lib-home, .native-bar").count(), 0);
  assert.equal(await nativePlugins.count(), 1);
  await page.screenshot({ path: path.join(root, "native-projects.png") });
  await page.setViewportSize({ width: 1320, height: 850 });
  await open();
  assert.equal(await loc(".pm-scope").count(), 0);
  await toggle("scenotion.appearance");
  await save();
  await loc(".lib-home").waitFor();
  await open();
  assert.equal(await loc(".pm-item").count(), 16);
  const logos = await loc(".pm-item img.pm-glyph").evaluateAll(images => Promise.all(images.map(async img => {
    await img.decode();
    return img.getAttribute("src");
  })));
  assert.equal(new Set(logos).size, 16);
  assert.ok(logos.every(src => /^\/plugins\/[\w-]+\/icon(?:-light)?\.svg$/.test(src) && !src.endsWith("extension.svg")));
  const cliffLogo = loc('[data-plugin="scenotion.cliff"] img.pm-glyph');
  assert.equal(await cliffLogo.getAttribute("src"), "/plugins/cliff/icon.svg");
  const seen = new Set();
  for (const item of await loc(".pm-item").all()) {
    await item.locator(".pm-pick").click();
    const summary = await loc(".pm-summary").innerText();
    assert.ok(summary.length > 8);
    assert.doesNotMatch(await loc(".pm-overview").innerText(), /pluginAbout_|pluginShot_/);
    const count = (await loc(".pm-caption button").count()) || 1;
    for (let i = 0; i < count; i++) {
      if (i) await loc(".pm-caption button").nth(i).click();
      const photo = loc(".pm-image img");
      const { url, w, h, alt } = await photo.evaluate(async img => {
        await img.decode();
        return { url: img.src, w: img.naturalWidth, h: img.naturalHeight, alt: img.alt };
      });
      assert.ok(w >= 1000 && h >= 700, url);
      assert.equal(alt, await loc(".pm-caption span").innerText());
      assert.ok(!seen.has(url), url);
      seen.add(url);
    }
  }
  assert.equal(seen.size, 27);
  await loc(".pm-tools input").fill("ProRes");
  assert.equal(await loc(".pm-item").getAttribute("data-plugin"), "scenotion.formats");
  await loc(".pm-tools input").fill("");
  await pick("scenotion.video-tracks");
  await loc('.pm-image img[src="/plugins/video-tracks/previews/video-tracks.png"]').evaluate(img => img.decode());
  assert.match(await loc(".pm-overview").innerText(), /视频总线/);
  await pick("scenotion.cover");
  for (const shot of ["cover", "cover-export"]) {
    const image = loc(`.pm-image img[src="/plugins/cover/previews/${shot}.png"]`);
    await image.evaluate(img => img.decode());
    if (shot === "cover") await loc(".pm-overview figcaption button").last().click();
  }
  await page.keyboard.press("Escape");
  await loc(".lib-top button").last().click();
  await open();
  await pick("scenotion.cliff");
  await cliffLogo.evaluate(img => img.decode());
  assert.equal(await cliffLogo.getAttribute("src"), "/plugins/cliff/icon-light.svg");
  assert.equal(await loc(".pm-heading img.pm-glyph").getAttribute("src"), "/plugins/cliff/icon-light.svg");
  await page.keyboard.press("Escape");
  await loc(".lib-top button").last().click();
  await open();
  const mixer = loc('[data-plugin="scenotion.mixer"]');
  assert.equal(await mixer.locator("small").innerText(), "1.0.0 · Saikel-Orado-Liu");
  assert.deepEqual(await mixer.locator(".pm-tag").allTextContents(), ["音频", "内置"]);
  await loc(".pm-image img").evaluate(img => img.decode());
  await loc(".pm-tabs button").first().hover();
  const galleryControls = loc(".pm-overview figcaption");
  const checkOverlays = (left, counter, right) => page.waitForFunction(expected => {
    const controls = document.querySelector(".pm-overview figcaption");
    return expected.every((opacity, i) => Number(getComputedStyle(controls.children[i]).opacity) === opacity);
  }, [left, counter, right], {timeout: 3000});
  await checkOverlays(0, 0, 0);
  await page.screenshot({ path: path.join(root, "manager.png"), animations: "disabled" });
  await loc(".pm-image img").hover();
  await checkOverlays(0, 1, 0);
  await loc(".plugin-manager").screenshot({ path: path.join(root, "image-hover.png"), animations: "disabled" });
  await galleryControls.locator("button").last().hover();
  await checkOverlays(0, 1, 1);
  await galleryControls.locator("button").last().click();
  await loc(".pm-image img").evaluate(img => img.decode());
  assert.equal(await galleryControls.locator("span").innerText(), "2 / 2");
  const bounds = await loc(".pm-overview figure").boundingBox();
  const counter = await galleryControls.locator("span").boundingBox();
  const photo = await loc(".pm-image img").boundingBox();
  assert.ok(counter.y > photo.y + photo.height / 2 && counter.y + counter.height <= photo.y + photo.height);
  for (const [i, button] of (await galleryControls.locator("button").all()).entries()) {
    const rect = await button.boundingBox();
    assert.ok(Math.abs(rect.y + rect.height / 2 - bounds.y - bounds.height / 2) < 2);
    assert.ok(i ? bounds.x + bounds.width - rect.x - rect.width < 24 : rect.x - bounds.x < 24);
  }
  await galleryControls.locator("button").first().hover();
  await checkOverlays(1, 1, 0);
  await loc(".plugin-manager").screenshot({ path: path.join(root, "carousel.png"), animations: "disabled" });
  await galleryControls.locator("button").first().click();
  assert.equal(await galleryControls.locator("span").innerText(), "1 / 2");
  await loc(".pm-heading").hover();
  await checkOverlays(0, 0, 0);
  await page.keyboard.press("Tab");
  await checkOverlays(0, 1, 1);
  await page.keyboard.press("Enter");
  assert.equal(await galleryControls.locator("span").innerText(), "2 / 2");
  await click("设置");
  await loc(".pm-tabs").screenshot({ path: path.join(root, "tabs.png"), animations: "disabled" });
  await pick("scenotion.appearance");
  await loc(".pm-image img").evaluate(img => img.decode());
  await loc(".pm-image").click();
  await loc(".pm-zoom[open] img").evaluate(img => img.decode());
  await page.keyboard.press("ArrowRight");
  await loc('.pm-zoom[open] img[src="/plugins/appearance/previews/light.png"]').evaluate(img => img.decode());
  await loc(".pm-zoom-controls button").first().click();
  await loc('.pm-zoom[open] img[src="/plugins/appearance/previews/dark.png"]').evaluate(img => img.decode());
  await page.keyboard.press("Escape");
  await loc(".pm-zoom").waitFor({ state: "hidden" });
  await loc(".pm-overview figcaption button").last().click();
  await loc(".pm-image img").evaluate(img => img.decode());
  await page.setViewportSize({width: 480, height: 760});
  await page.screenshot({ path: path.join(root, "narrow.png") });
  await page.setViewportSize({width: 1320, height: 850});
  await loc(".plugin-manager input[accept='.zip']").setInputFiles({
    name: "theme.zip", mimeType: "application/zip", buffer: Buffer.from(theme, "base64"),
  });
  await click("安装");
  await loc('[data-plugin="studio.indigo"]').waitFor();
  assert.equal(await loc('[data-plugin="studio.indigo"] .pm-glyph').getAttribute("src"), "/plugins/logos/extension.svg");
  assert.doesNotMatch(await loc(".pm-heading small").innerText(), /·/);
  await loc(".plugin-manager input[webkitdirectory]").setInputFiles(path.resolve("examples/plugins/studio-tools"));
  await loc(".pm-review").waitFor();
  assert.ok(await page.getByRole("button", { name: "安装", exact: true }).isDisabled());
  await loc(".pm-review input").check();
  await click("安装");
  await loc('[data-plugin="example.studio-tools"]').waitFor();
  await loc(".pm-overview strong").waitFor();
  await click("设置");
  await loc(".pm-field input").fill("8");
  await page.keyboard.press("Tab");
  await loc(".pm-tools input").fill("");
  await toggle("example.studio-tools");
  await toggle("studio.indigo");
  await click("保存组合");
  await loc(".pm-profile-dialog input").fill("Test profile");
  await loc(".pm-profile-dialog .primary").click();
  await click("保存组合");
  await loc(".pm-profile-dialog input").fill("Test profile");
  await loc(".pm-profile-dialog .primary").click();
  await loc(".pm-profile-dialog [role=alert]").waitFor();
  await page.keyboard.press("Escape");
  await loc(".pm-profile-dialog").waitFor({ state: "hidden" });
  assert.ok(await loc(".plugin-manager").isVisible());
  await save();
  await open();
  await pick("example.studio-tools");
  await click("Amber accent");
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--plugin-accent")), "#f4bd72");
  await click("取消");
  const item = await api("library", { action: "new", name: "Plugin test", sourceLanguage: "zh-CN" });
  const url = origin + "/src/projects/footage?library=" + item.id;
  await page.goto(url);
  const audioBus = () => loc(".strip [data-audio-lane='0']").click({ position: { x: 12, y: 12 } });
  await loc(".properties .project-summary").waitFor();
  assert.equal(await loc(".mixer,.video-transform").count(), 0);
  await audioBus();
  await loc(".mixer").waitFor();
  const brandPaths = selector => loc(selector + " svg path").evaluateAll(paths => paths.map(p => p.getAttribute("d")));
  const studioMark = await brandPaths(".appbar .brand");
  assert.ok(studioMark.length > 0);
  await open();
  await click("设置");
  await loc(".pm-settings button").click();
  await loc(".project-dialog input[name=target], .project-dialog select[name=standard]").first().waitFor();
  await page.keyboard.press("Escape");
  await loc(".project-dialog").waitFor({ state: "hidden" });
  for (const [plugin, selector] of [["color", ".project-dialog select[name=lut]"], ["hardware", ".sn-preferences .ps-codecs"]]) {
    await pick("scenotion." + plugin);
    await loc(".pm-image img").evaluate(img => img.decode());
    if (plugin === "hardware") await page.screenshot({ path: path.join(root, "hardware.png"), animations: "disabled" });
    await click("设置");
    await loc(".pm-settings button").click();
    await loc(selector).waitFor();
    await page.keyboard.press("Escape");
    await loc(selector).waitFor({ state: "hidden" });
    assert.ok(await loc(".plugin-manager").isVisible());
    if (plugin === "hardware") {
      await page.waitForFunction(() => document.activeElement?.closest(".plugin-manager"));
      await loc(".pm-settings button").click();
      await loc(selector).waitFor();
      await page.keyboard.press("Escape");
      await loc(selector).waitFor({ state: "hidden" });
      assert.ok(await loc(".plugin-manager").isVisible());
    }
  }
  await pick("scenotion.appearance");
  await click("设置");
  assert.equal(await loc(".pm-settings select").count(), 8);
  const card = loc(".pm-settings .appearance-sample > div").first();
  const preview = () => card.evaluate(el => {
    const css = getComputedStyle(el);
    return [css.boxShadow, css.borderRadius, css.backgroundColor, el.getBoundingClientRect().height];
  });
  const preference = (key, value) => loc('.pm-settings select[name="' + key + '"]').selectOption(value);
  const raised = await preview();
  assert.notEqual(raised[0], "none");
  await page.screenshot({ path: path.join(root, "settings.png") });
  await preference("scenotion.style.cards", "flat");
  await preference("scenotion.style.density", "comfortable");
  await preference("scenotion.theme", "light");
  await card.evaluate(async el => Promise.all(el.getAnimations().map(a => a.finished)));
  const flat = await preview();
  assert.equal(flat[0], "none");
  assert.notEqual(flat[1], raised[1]);
  assert.notEqual(flat[2], raised[2]);
  assert.ok(flat[3] > raised[3]);
  assert.equal(await loc("html").getAttribute("data-cards"), "raised");
  await preference("scenotion.style.cards", "raised");
  await preference("scenotion.style.density", "compact");
  await preference("scenotion.theme", "dark");
  await pick("example.studio-tools");
  await click("设置");
  assert.equal(await loc(".pm-field input").inputValue(), "8");
  await loc(".pm-field input").fill("12");
  await page.keyboard.press("Tab");
  await toggle("scenotion.cliff");
  assert.equal(await loc('[data-plugin="scenotion.ui-locales"] [role=switch]').getAttribute("aria-checked"), "false");
  await toggle("scenotion.ai");
  await toggle("scenotion.storyboard");
  await toggle("scenotion.cover");
  await toggle("scenotion.effects");
  await toggle("scenotion.video-tracks");
  await toggle("scenotion.mixer");
  await toggle("scenotion.code");
  await toggle("scenotion.three");
  await toggle("scenotion.math");
  await toggle("scenotion.appearance");
  await toggle("scenotion.hardware");
  await toggle("scenotion.formats");
  await toggle("scenotion.color");
  requests.length = 0;
  await save();
  expectNoPlugins();
  assert.equal(await loc(".mixer,.video-language").count(), 0);
  assert.equal(await loc("html").getAttribute("data-appearance"), null);
  await loc("#rendering-tab").waitFor();
  assert.equal(await loc(".workspace, .native-bar").count(), 0);
  const settings = await loc("#settings-tab").boundingBox();
  const pluginButton = await nativePlugins.boundingBox();
  assert.equal(pluginButton.x, settings.x);
  assert.ok(pluginButton.y >= settings.y + settings.height);
  assert.equal(await loc("#project-selection-link").getAttribute("href"), "/");
  assert.deepEqual(await brandPaths("#project-selection-link"), studioMark);
  const iconFill = selector => loc(selector + " svg path").first().evaluate(p => getComputedStyle(p).fill);
  assert.equal(await iconFill("#project-selection-link"), await iconFill("#threads-tab"));
  assert.match(await page.title(), /\| Scenotion$/);
  await page.screenshot({ path: path.join(root, "native.png") });
  const doc = JSON.parse(await readFile(path.join(item.folder, "project.scenotion"), "utf8"));
  assert.equal(doc.plugins["scenotion.video-locales"], false);
  const cpu = await api("hardware?project=" + item.id);
  assert.deepEqual(cpu.devices, []);
  assert.deepEqual(cpu.outputs.map(d => [d.id, Object.keys(d.codecs)]), [["cpu", ["h264"]]]);
  const uploadCube = () => fetch(base + "lut?project=" + item.id, {
    method: "POST", headers, body: "LUT_3D_SIZE 2\n" + "1 0 0\n".repeat(8),
  });
  assert.equal((await uploadCube()).status, 409);
  assert.equal(doc.pluginSettings["example.studio-tools"].height, 12);
  assert.equal((await api("plugins")).globalSettings["example.studio-tools"].height, 8);
  assert.equal((await api("plugins")).global["scenotion.cliff"], true);
  const motions = await api("studio?project=" + item.id + "&motions=1");
  assert.ok(!motions.motions.includes("CodeWorkflow"));
  // Directly opening the editor must not bypass project overrides.
  const sample = origin + "/src/projects/footage?library=" + item.id;
  requests.length = 0;
  await page.goto(sample);
  await ready();
  expectNoPlugins();
  // The two CLIFF consumers are independently switchable.
  const route = "plugins?project=" + item.id;
  for (const consumer of ["ui", "video"]) {
    const config = await api(route);
    const chosen = new Set(["scenotion.cliff", "scenotion." + consumer + "-locales"]);
    await api(route, { action: "save", scope: "project", revision: config.revision, profiles: config.profiles,
      selection: Object.fromEntries(config.plugins.map(p => [p.id, chosen.has(p.id)])) });
    requests.length = 0;
    await page.goto(url + "&ui=en-US");
    await ready();
    assert.equal(requests.some(u => u.includes("/plugins/cliff/src/shared.ts")), true);
    assert.equal(requests.some(u => u.includes("/plugins/ui-locales/src/editor.ts")), consumer === "ui");
    assert.equal(requests.some(u => u.includes("/plugins/video-locales/src/render.ts")), consumer === "video");
    assert.equal(requests.some(u => u.includes("locales/en-US/editor.cliff")), consumer === "ui");
    await menu();
    assert.equal(await loc(".plugin-button").getAttribute("aria-label"), consumer === "ui" ? "Plugins" : "插件管理");
  }
  const config = await api(route);
  await api(route, { action: "save", scope: "project", revision: config.revision, profiles: config.profiles,
    selection: Object.fromEntries(config.plugins.map(p => [p.id, false])) });
  await page.goto(url);
  await open();
  assert.equal(await loc("[role=switch][aria-checked=true]").count(), 0);
  await loc(".pm-combo select").selectOption({label:"Test profile"});
  assert.equal(await loc(".pm-item[data-changed=true]").count(), 18);
  assert.match(await loc(".pm-status").innerText(), /音频轨道拓展/);
  assert.equal((await api(route)).project["scenotion.mixer"], false);
  await page.screenshot({ path: path.join(root, "combination.png") });
  await save();
  await audioBus();
  await loc(".mixer").waitFor();
  await loc(".video-language").waitFor();
  assert.equal(await loc("html").getAttribute("data-appearance"), "motion");
  const scene = await api("studio?project=" + item.id);
  const cube = await uploadCube();
  assert.equal(cube.status, 201);
  const { id: cubeId } = await cube.json();
  Object.assign(scene.script.settings, { space: "rec709", outputSpace: "rec709", lut: "custom", cube: cubeId, lutMix: 100 });
  scene.script.video = [{ id: "intro", source: "CodeWorkflow", in: 0, out: 0.2, speed: 1 }];
  const put = await fetch(base + "studio?project=" + item.id, {
    method: "PUT", headers, body: JSON.stringify({ script: scene.script, revision: scene.revision }),
  });
  assert.ok(put.ok, await put.text());
  await page.reload();
  await open();
  await toggle("scenotion.code");
  assert.match(await loc(".pm-warning").innerText(), /scenotion.code/);
  await save();
  const blocked = await fetch(base + "render?project=" + item.id, { method: "POST", headers, body: "{}" });
  assert.equal(blocked.status, 409);
  assert.match(await blocked.text(), /scenotion.code/);
  await open(1);
  await click("恢复");
  await save();
  const checkPreview = graded => page.waitForFunction(expected => {
    const canvas = document.querySelector(".preview .screen canvas");
    if (!canvas?.width) return false;
    const ctx = canvas.getContext("2d");
    const [r, g, b, a] = ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return a === 255 && (r > 200 && g < 25 && b < 25) === expected;
  }, graded);
  await checkPreview(true);
  async function exportVideo(options) {
    const queue = "queue?project=" + item.id;
    const task = options ? await api(queue, {
      action: "add", revision: (await api("studio?project=" + item.id)).revision, options,
    }) : await api("render?project=" + item.id, { draft: true });
    if (options) await api(queue, { action: "run", id: task.id });
    const start = Date.now();
    let job;
    do {
      await new Promise(resolve => setTimeout(resolve, 250));
      job = await api("job?id=" + task.id);
    } while (!["done", "error"].includes(job.status) && Date.now() - start < 60000);
    assert.equal(job.status, "done", job.error);
    return job.files.find(file => file.endsWith("." + (options?.container ?? "mp4")));
  }
  await loc(".preview-cache").click();
  await loc(".preview-cache[aria-pressed=false]").waitFor();
  const video = await exportVideo();
  const info = JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=color_space,color_transfer,color_primaries", "-of", "json", video]));
  assert.deepEqual(info.streams[0], { color_space: "bt709", color_transfer: "bt709", color_primaries: "bt709" });
  const pixel = (file, y) => execFileSync(ffmpeg.path, ["-v", "error", "-i", file, "-vf", "crop=4:2:0:" + y,
    "-vframes", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const rgb = pixel(video, 8);
  assert.ok(rgb[0] > 200 && rgb[1] > 145 && rgb[2] < 160, "Missing render overlay " + rgb.slice(0,3).toString("hex"));
  const red = pixel(video, 60);
  assert.ok(red[0] > 200 && red[1] < 25 && red[2] < 25, "Missing LUT " + red.slice(0,3).toString("hex"));
  requests.length = 0;
  await Promise.all([
    page.waitForRequest(request => new URL(request.url()).pathname.includes("/plugins/code/src/scenes/CodeWorkflow")),
    page.goto(sample),
  ]);
  await ready();

  async function mediaOptions(hardware, formats) {
    const { revision, profiles, project } = await api(route);
    await api(route, { action: "save", scope: "project", revision, profiles, selection: {
      ...project, "scenotion.color": false, "scenotion.hardware": hardware, "scenotion.formats": formats,
    } });
    return api("hardware?project=" + item.id);
  }
  await page.goto("about:blank");
  const basic = await mediaOptions(true, false);
  assert.ok(basic.outputs.every(d => Object.keys(d.codecs).join() === "h264"));
  const gpu = basic.outputs.find(d => d.id !== "cpu");
  const mp4 = {
    name: "Hardware", folder: "", language: "zh-CN", individual: false, scenes: [], hidden: [], muted: [],
    captions: false, video: true, container: "mp4", codec: "h264", encoder: gpu?.id ?? "nvenc",
    bitrate: 0, fps: 30, scale: 0.5, audio: false, audioCodec: "aac", audioRate: 192,
    sampleRate: 48000, channels: 2, burn: false, sidecar: "off",
  };
  const mov = { ...mp4, name: "Archive", container: "mov", codec: "prores", encoder: "cpu" };
  await assert.rejects(exportVideo(mov), /scenotion.formats/);
  if (gpu) {
    assert.ok(await exportVideo(mp4));
    console.log("Hardware H.264 export passed", gpu.name);
  }
  const importVideo = body => fetch(base + "footage?name=movie.mp4&project=" + item.id, { method: "POST", headers, body });
  const disguised = execFileSync(ffmpeg.path, ["-v", "error", "-i", video, "-an", "-c:v", "copy", "-f", "matroska", "pipe:1"]);
  assert.equal((await importVideo(disguised)).status, 409);
  assert.equal((await importVideo(await readFile(video))).status, 201);
  await page.goto(url);
  await checkPreview(false);
  await loc(".appbar .export").click();
  await loc(".dl-settings select[name=preset]").waitFor();
  assert.deepEqual(await loc(".dl-settings select[name=container] option").evaluateAll(items => items.map(o => o.value)), ["mp4"]);
  assert.equal(await loc(".dl-settings option[value=archive]").count(), 0);
  const expanded = await mediaOptions(false, true);
  assert.ok(expanded.outputs.some(d => d.id === "cpu" && d.codecs.prores));
  assert.deepEqual(expanded.devices, []);
  await assert.rejects(exportVideo(mp4), /scenotion.hardware/);
  assert.ok(await exportVideo(mov));
  console.log("CPU ProRes export passed");
  assert.equal((await importVideo(disguised)).status, 201);
  const original = pixel(await exportVideo(), 60);
  assert.ok(original[0] < 200 || original[1] > 25 || original[2] > 25);
  assert.equal((await api("studio?project=" + item.id)).script.settings.cube, cubeId);

  // A trusted directory package can own the same slots, with all ten defaults disabled.
  const replacement = {
    id: "example.custom", name: "Custom", api: "^1.0.0", version: "1.0.0", category: "Tools", group: "Examples",
    shortcuts: ["Mod+KeyQ"], replaces: ["editTools"],
    provides: ["appearance", "video", "audio"], motions: ["example.custom/Demo", "CodeWorkflow"],
    entries: { editor: "editor.ts", render: "render.js", mix: "mix.js", worklet: "worklet.js" },
  };
  const upload = { files: [
    { name: "plugin.json", text: JSON.stringify(replacement) },
    { name: "mix.js", text: "export default () => ({process(){}});" },
    { name: "worklet.js", text: "registerProcessor('test', class extends AudioWorkletProcessor {process(){return true}});" },
    { name: "editor.ts", text: `export default ctx => {
      ctx.view("workspace", ({children}) => ctx.h("div", { class: "custom-root", style: "display:contents" }, children));
      ctx.editorPage("script", "脚本编辑", () => ctx.h("textarea", { class: "custom-script" }), "file");
      ctx.view("editTools", () => ctx.h("strong", { class: "custom-tools" }, "Tools"));
      ctx.intercept((name, next) => {
        if (["pane.materials", "markIn", "trim", "curves", "pasteAttributes", "insertClips"].includes(name)) {
          document.body.dataset.testIntercept = name;
          return;
        }
        next();
      });
      ctx.shortcut("Mod+KeyQ", "Check", async () => {
        const host = await ctx.editorHost();
        document.body.dataset.testProject = host.current().script.project;
      });
      ctx.style(".custom-mixer { color: rgb(47, 147, 247) }");
      ctx.provide("audio", {
        install: context => context.audioWorklet.addModule(ctx.workletURL),
        stripNode: context => new AudioWorkletNode(context, "test", {numberOfInputs: 2}),
        inspector: props => ctx.h("div", { class: "custom-mixer" }, "Custom " + props.channel.db),
      });
      ctx.provide("appearance", { theme: "light", preferences: [], layout: { materials: 20, inspector: 23, timeline: 37 },
        toggleTheme() { return "light" }, setAccent(){}, setFont(){}, animate(){} });
      ctx.language("fr-FR", "Français", { "脚本编辑": "Scénario", pluginManager: "Extensions de test" });
    }` },
    { name: "render.js", text: `export default ctx => {
      const make = async () => {
        const { core, two } = await ctx.motionCanvas();
        return two.makeScene2D(function* (view) {
          view.add(new two.Rect({ width: 8000, height: 8000, fill: "#26bbde" }));
          yield* core.waitFor(0.25);
        });
      };
      ctx.motion("example.custom/Demo", make);
      ctx.motion("CodeWorkflow", make);
      ctx.provide("video", { languages: () => ["zh-CN", "fr-FR"], register() {} });
    }` },
  ] };
  const { digest } = await api("plugins", { action: "inspect", upload });
  await api("plugins", { action: "install", upload, trust: true, digest, revision: (await api("plugins")).revision });
  const project = "plugins?project=" + item.id;
  const { revision, plugins, profiles } = await api(project);
  await api(project, { action: "save", scope: "project", revision, profiles,
    selection: Object.fromEntries(plugins.map(p => [p.id, p.id === replacement.id])) });
  requests.length = 0;
  await page.goto(url + "&ui=fr-FR");
  await loc(".video-language").waitFor();
  assert.ok(await loc(".video-language option[value='fr-FR']").count());
  await menu();
  assert.equal(await loc(".plugin-button").getAttribute("aria-label"), "插件管理");
  await page.keyboard.press("Escape");
  assert.ok((await api("studio?project=" + item.id + "&motions=1")).motions.includes("example.custom/Demo"));
  await loc(".custom-root .custom-tools").waitFor();
  const tabs = loc(".editor-tabs [role=tab]");
  assert.equal(await tabs.count(), 2);
  assert.equal(await tabs.locator("svg").count(), 2);
  assert.equal(await tabs.first().innerText(), "视频");
  assert.equal(await tabs.last().innerText(), "脚本编辑");
  await tabs.last().click();
  await loc(".editor-page .custom-script").waitFor();
  assert.equal(await loc(".timeline").count(), 0);
  await tabs.last().press("ArrowLeft");
  await loc(".custom-root .custom-tools").waitFor();
  assert.equal(await loc(".pane-switches").count(), 0);
  await loc(".view-menu").click();
  await loc(".view-menu-list [data-pane=materials]").click();
  await page.keyboard.press("Escape");
  assert.equal(await loc("body").getAttribute("data-test-intercept"), "pane.materials");
  assert.ok(await loc(".library").isVisible());
  await page.keyboard.press("i");
  assert.equal(await loc("body").getAttribute("data-test-intercept"), "markIn");
  assert.equal(await loc(".edit-range").count(), 0);
  for (const [key, command] of [["t", "trim"], ["Shift+k", "curves"], ["Alt+v", "pasteAttributes"], ["Control+Shift+v", "insertClips"]]) {
    await page.keyboard.press(key);
    assert.equal(await loc("body").getAttribute("data-test-intercept"), command);
  }
  assert.equal(await loc(".timeline").getAttribute("data-tool"), "select");
  assert.equal(await loc(".paste-options").count(), 0);
  await page.keyboard.press("Control+q");
  await page.waitForFunction(id => document.body.dataset.testProject === id, item.id);
  await audioBus();
  await loc(".custom-mixer").waitFor();
  assert.equal(await loc(".custom-mixer").innerText(), "Custom 0");
  assert.equal(await loc(".custom-mixer").evaluate(el => getComputedStyle(el).color), "rgb(47, 147, 247)");
  assert.ok(requests.filter(u => u.endsWith("/plugins/module")).length >= 2);
  assert.ok(!requests.some(u => u.includes("/plugins/code/src/scenes/Code") || u.includes("/plugins/code/src/core/")));
  const rendered = pixel(await exportVideo(), 0);
  assert.ok(rendered[0] < 60 && rendered[1] > 165 && rendered[2] > 190, "Missing custom motion " + rendered.slice(0,3).toString("hex"));
  await page.goto(origin + "/?ui=en-US");
  await click("Plugins");
  await loc(".plugin-manager").waitFor();
  await click("Cancel");
  const image = await readFile("plugins/code/previews/code.png");
  const gallery = {
    author: "Gallery Author",
    icon: "images/preview.png",
    id: "example.gallery", name: "Gallery", version: "1.0.0", api: "^1.0.0", category: "Themes", group: "Examples",
    resources: { appearance: { accent: "#9988ff" } },
    details: "**Markdown** ![Remote](https://example.invalid/preview.png) <script>window.bad = true</script>",
    previews: ["images/preview.png", "https://example.invalid/second.png"],
  };
  const galleryUpload = { files: [
    { name: "plugin.json", text: JSON.stringify(gallery) },
    { name: "images/preview.png", base64: image.toString("base64") },
  ] };
  const inspected = await api("plugins", { action: "inspect", upload: galleryUpload });
  await api("plugins", { action: "install", upload: galleryUpload, digest: inspected.digest,
    revision: (await api("plugins")).revision, trust: false });
  const external = [];
  await page.route("https://example.invalid/**", async route => {
    external.push(route.request().url());
    await route.fulfill({ contentType: "image/png", body: image });
  });
  await page.reload();
  await open();
  assert.deepEqual(external, []);
  await pick(gallery.id);
  const logo = loc(".pm-heading .pm-glyph");
  await logo.evaluate(img => img.decode());
  assert.match(await logo.getAttribute("src"), /plugins\/image\?.*name=images%2Fpreview.png/);
  assert.equal(await logo.getAttribute("src"), await loc('[data-plugin="example.gallery"] .pm-glyph').getAttribute("src"));
  assert.equal(await loc(".pm-heading small").innerText(), "1.0.0 · Gallery Author");
  await loc(".pm-overview figure .pm-image img").evaluate(img => img.decode());
  await loc(".pm-image img[alt=Remote]").evaluate(img => img.decode());
  assert.equal(await loc(".pm-overview script").count(), 0);
  await loc(".pm-overview figcaption button").last().click();
  await loc(".pm-overview figure .pm-image img").evaluate(img => img.decode());
  assert.equal(external.length, 2);
  assert.deepEqual(errors, []);
  console.log("Plugin management passed");
} catch (e) {
  if (page) {
    console.error((await page.locator("body").innerText().catch(() => "")).slice(-1200));
    await page.screenshot({ path: path.join(root, "failure.png") }).catch(() => {});
  }
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
