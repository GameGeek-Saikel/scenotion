import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("effects");
const ff = args => execFileSync(ffmpeg.path, ["-v", "error", ...args], { windowsHide: true });
const files = ["red", "blue"].map((color, i) => {
  const file = path.join(root, color + ".mp4");
  ff(["-f", "lavfi", "-i", "color=" + color + ":size=320x180:rate=30:duration=2",
    "-f", "lavfi", "-i", "sine=frequency=" + (i ? 880 : 440) + ":duration=2:sample_rate=48000",
    "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", file]);
  return file;
});
const { server, origin } = await startTestServer(root, 5286);
const base = origin + "/__scenotion/narration/";
const url = origin + "/src/projects/footage?locale=zh-CN";
const api = async (route, body, method = "POST") => {
  const r = await fetch(base + route, body ? { method, headers: {
    origin, "sec-fetch-site": "same-origin", "content-type": "application/json",
  }, body: JSON.stringify(body) } : {});
  if (!r.ok) throw Error(route + " " + r.status + " " + await r.text());
  return r.json();
};
const state = () => api("studio?project=footage");
const config = async selection => {
  const route = "plugins?project=footage";
  const { revision, profiles } = await api(route);
  await api(route, { action: "save", scope: "project", revision, profiles, selection });
};
let browser, page;
try {
  const upload = { files: await Promise.all(["plugin.json", "render.ts"].map(async name =>
    ({ name, text: await readFile(path.join("examples/plugins/iris", name), "utf8") }))) };
  const { digest } = await api("plugins", { action: "inspect", upload });
  await api("plugins", { action: "install", digest, upload, trust: true, revision: (await api("plugins")).revision });
  await config({ "example.iris": true });
  browser = await chromium.launch(process.env.SCENOTION_BROWSER ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1560, height: 960 } });
  setPageTimeouts(page, 15000);
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  const loc = s => page.locator(s);
  const save = async fn => {
    const response = page.waitForResponse(r => r.url().includes("/studio?") && r.request().method() === "PUT");
    await fn();
    const r = await response;
    assert.ok(r.ok(), (await r.text()).slice(0, 220));
    await page.waitForTimeout(240);
  };
  await page.goto(url);
  await loc(".fx-preset").first().waitFor();
  assert.equal(await loc(".fx-preset").count(), 6);
  async function checkLayout() {
    const [media, preview, library, timeline] = await Promise.all(
      [".library", ".preview", ".fx-library", ".timeline"].map(s => loc(s).boundingBox()));
    const aligned = (a, b) => assert.ok(Math.abs(a - b) < 1, a + " should match " + b);
    aligned(media.x, library.x);
    aligned(media.width, library.width);
    aligned(media.y, preview.y);
    aligned(library.y + library.height, timeline.y + timeline.height);
    aligned(preview.x, timeline.x);
    assert.ok(library.y >= media.y + media.height && timeline.x >= library.x + library.width);
    return { media, library, preview, timeline };
  }
  const initial = await checkLayout();
  await loc(".split-materials").press("ArrowRight");
  assert.ok((await checkLayout()).library.width > initial.library.width);
  await loc(".split-materials").press("ArrowLeft");
  const divider = await loc(".split-fxLibrary").boundingBox();
  await page.mouse.move(divider.x + divider.width / 2, divider.y + 3);
  await page.mouse.down();
  await page.mouse.move(divider.x + divider.width / 2, divider.y - 57, { steps: 5 });
  await page.mouse.up();
  const raised = await checkLayout();
  assert.ok(raised.library.height > initial.library.height + 55 && raised.media.height < initial.media.height);
  assert.deepEqual(raised.timeline, initial.timeline);
  assert.deepEqual(raised.preview, initial.preview);
  await loc(".split-timeline").press("ArrowUp");
  const resized = await checkLayout();
  assert.ok(resized.timeline.height > initial.timeline.height);
  assert.deepEqual(resized.media, raised.media);
  assert.deepEqual(resized.library, raised.library);
  await loc(".split-timeline").press("ArrowDown");
  await loc(".view-menu").click();
  await loc("button[data-pane=fxLibrary]").click();
  assert.equal(await loc(".fx-library").isVisible(), false);
  assert.equal(await loc(".split-fxLibrary").count(), 0);
  const fullLeft = await loc(".library").boundingBox();
  assert.ok(fullLeft.height > raised.media.height + raised.library.height);
  assert.deepEqual(await loc(".timeline").boundingBox(), initial.timeline);
  await loc("button[data-pane=materials]").click();
  assert.equal((await loc(".timeline").boundingBox()).x, initial.media.x);
  await loc("button[data-pane=fxLibrary]").click();
  assert.deepEqual(await loc(".fx-library").boundingBox(), fullLeft);
  assert.deepEqual(await loc(".timeline").boundingBox(), initial.timeline);
  await loc("button[data-pane=materials]").click();
  await loc("button[data-pane=timeline]").click();
  assert.deepEqual(await loc(".fx-library").boundingBox(), raised.library);
  assert.equal((await loc(".preview").boundingBox()).height, fullLeft.height);
  await loc("button[data-pane=timeline]").click();
  await page.keyboard.press("Escape");
  await loc(".fx-library h2").dblclick();
  assert.ok((await loc(".fx-library").boundingBox()).width > 1500);
  await page.keyboard.press("Escape");
  await checkLayout();
  await loc(".fx-library button[aria-label='搜索转场']").click();
  await loc(".fx-library input").fill("推移");
  assert.equal(await loc(".fx-preset").count(), 1);
  await loc(".fx-library input").press("Escape");
  await loc(".library input[type=file]").setInputFiles(files);
  await loc(".library .source:enabled").nth(1).waitFor();
  const { script, revision, videos } = await state();
  const clips = ["red", "blue"].map(name => ({
    id: name, source: videos.find(v => v.name.includes(name)).file, in: 0.4, out: 1.6, speed: 1,
  }));
  script.video = clips;
  // The dissolve assertions compare SDR pixel values before any gamut conversion.
  script.settings = {
    width: 1920, height: 1080, fps: 30, exportFps: 30, quality: 1,
    fit: "contain", filter: "bilinear", retime: "sample", background: "#000000",
    guides: false, grid: false, sampleRate: 48000, channels: 2, ...script.settings,
    management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
  };
  script.originals = clips.map((c, i) => ({ ...c, id: "sound-" + i, start: 1.2 * i, videoId: c.id }));
  await api("studio?project=footage", { revision, script }, "PUT");
  await page.reload();
  await loc(".film").nth(1).waitFor();
  assert.deepEqual((await checkLayout()).library, raised.library);
  await loc(".split-fxLibrary").dblclick();
  assert.deepEqual((await checkLayout()).library, initial.library);
  await loc(".split-materials").press("ArrowRight");
  await page.waitForFunction(() => {
    const area = document.querySelector(".timeline .scroll");
    return area.scrollWidth === area.clientWidth && document.querySelector(".zoom-tools button").ariaPressed === "true";
  });
  await loc(".split-materials").press("ArrowLeft");
  const preset = id => loc('[data-preset="' + id + '"]');
  const drop = (id, lane) => save(() => preset(id).dragTo(loc(lane)));
  await drop("scenotion.effects/dissolve", ".video-track");
  await loc(".fx-block").waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".preview .screen canvas");
    const [r, g, b] = canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return r > 100 && r < 158 && g < 20 && b > 100 && b < 158;
  });
  await page.screenshot({ path: path.join(root, "transition.png") });
  const edge = await loc(".fx-end").boundingBox();
  await save(async () => {
    await page.mouse.move(edge.x + 2, edge.y + 6);
    await page.mouse.down();
    await page.mouse.move(edge.x - 80, edge.y + 6, { steps: 6 });
    await page.mouse.up();
  });
  assert.ok((await state()).script.transitions[0].shared.duration < 1);
  await save(() => page.keyboard.press("Delete"));
  assert.equal((await state()).script.transitions, undefined);
  await save(() => page.keyboard.press("Control+z"));
  await loc(".fx-block").click();
  await save(() => loc(".fx-scope button").click());
  const replace = id => save(() => loc(".fx-detail select").first().selectOption(id));
  const check = (left, right) => page.waitForFunction(([left, right]) => {
    const canvas = document.querySelector(".preview .screen canvas");
    const sample = x => canvas.getContext("2d").getImageData(canvas.width * x, canvas.height / 2, 1, 1).data;
    const near = (x, rgb) => rgb.every((v, i) => Math.abs(sample(x)[i] - v) < 25);
    return near(0.22, left) && near(0.78, right);
  }, [left, right]);
  for (const [id, gray] of [["black", 0], ["white", 255]]) {
    await replace("scenotion.effects/" + id);
    await check([gray, gray, gray], [gray, gray, gray]);
  }
  const red = [255, 0, 0], blue = [0, 0, 255];
  await replace("scenotion.effects/wipe");
  await check(red, blue);
  await save(() => loc(".fx-detail select").last().selectOption("1"));
  await check(blue, red);
  await replace("scenotion.effects/push");
  await check(red, blue);
  await replace("example.iris/circle");
  await save(async () => {
    const field = loc(".fx-detail input").last();
    await field.fill("28");
    await field.press("Enter");
  });
  assert.equal((await state()).script.transitions[0].locales["zh-CN"].params.center, 28);
  await check(blue, red);
  await save(() => loc(".fx-summary button.danger").click());
  assert.equal((await state()).script.transitions[0].locales["zh-CN"], null);
  await save(() => loc(".fx-scope button").click());
  assert.equal((await state()).script.transitions[0].locales, undefined);
  await loc(".fx-tabs button").last().click();
  await drop("scenotion.effects/power", ".originals");
  await page.screenshot({ path: path.join(root, "audio.png") });
  const cutLevel = async () => {
    const response = await fetch(base + "stem?project=footage&locale=zh-CN&lane=0");
    assert.ok(response.ok);
    const pcm = new Float32Array(await response.arrayBuffer());
    const middle = 1.2 * 48000 * 2;
    return Math.max(...pcm.slice(middle - 480, middle + 480).map(Math.abs));
  };
  assert.equal((await state()).tracks["zh-CN"].transitions.find(t => t.audio).audio.overlap, true);
  assert.ok(await cutLevel() > 0.05);
  await replace("scenotion.effects/linear");
  const duration = value => save(async () => {
    const field = loc(".fx-detail input").first();
    await field.fill(value);
    await field.press("Enter");
  });
  await duration("1.2");
  assert.equal((await state()).tracks["zh-CN"].transitions.find(t => t.audio).audio.overlap, false);
  assert.ok(await cutLevel() < 0.005);
  await loc(".appbar .export").click();
  await loc(".dl-checks > summary").click();
  const fallback = loc('[data-check-language="zh-CN"] .dl-check-link').filter({ hasText: "素材余量不足" });
  await fallback.waitFor();
  assert.ok(await fallback.isEnabled());
  await fallback.click();
  await page.keyboard.press("Escape");
  await loc('.fx-block[data-transition="scenotion.effects/linear"]').click();
  await duration("0.5");
  await replace("scenotion.effects/power");
  await page.goto(url + "&ui=en-US");
  await loc(".fx-library h2").filter({ hasText: "Effects library" }).waitFor();
  assert.equal(await loc(".fx-block").count(), 2);
  await config({ "scenotion.effects": false, "example.iris": false });
  await page.reload();
  await loc(".film").first().waitFor();
  assert.equal(await loc(".fx-library, .fx-block, .split-fxLibrary").count(), 0);
  assert.deepEqual(await loc(".library").boundingBox(), fullLeft);
  assert.deepEqual(await loc(".timeline").boundingBox(), initial.timeline);
  assert.equal((await state()).script.transitions.length, 2);
  await assert.rejects(api("render?project=footage", { draft: true }), /scenotion.effects/);
  await config({ "scenotion.effects": true, "example.iris": true });
  const setLock = async locked => api("track-lock?project=footage&locale=zh-CN", {
    revision: (await state()).revision, lane: 0, kind: "video", locked,
  });
  const update = async () => {
    const { script, revision } = await state();
    script.transitions[0].locales = { "en-US": { preset: "example.iris/circle", duration: 1, params: { center: 28 } } };
    script.transitions[1].locales = { "en-US": { preset: "example.iris/soft", duration: 0.5 } };
    await api("studio?project=footage", { revision, script }, "PUT");
  };
  await setLock(true);
  await assert.rejects(update(), /423.*locked track/);
  await setLock(false);
  await update();
  await page.goto(url);
  await loc(".fx-block").nth(1).waitFor();
  const job = await api("render?project=footage", { draft: true });
  for (let i = 0; i < 180 && !["done", "error"].includes(job.status); i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    Object.assign(job, await api("job?id=" + job.id));
  }
  assert.equal(job.status, "done", job.error);
  const movie = job.files.find(file => file.includes("-zh-CN-") && file.endsWith(".mp4"));
  const alternate = job.files.find(file => file.includes("-en-US-") && file.endsWith(".mp4"));
  const pixels = ff(["-ss", "1.2", "-i", alternate, "-frames:v", "1", "-vf", "scale=100:50",
    "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  const middle = x => (25 * 100 + x) * 3;
  assert.ok(pixels[middle(22) + 2] > 220 && pixels[middle(78)] > 220);
  const rgb = ff(["-ss", "1.2", "-i", movie, "-frames:v", "1", "-vf", "scale=1:1",
    "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  assert.ok(rgb[0] > 95 && rgb[0] < 160 && rgb[1] < 25 && rgb[2] > 95 && rgb[2] < 160, [...rgb].join(","));
  for (const file of [movie, alternate]) {
    const bytes = ff(["-ss", "1.18", "-i", file, "-t", "0.04", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"]);
    const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    for (const hz of [440, 880]) {
      let real = 0, imag = 0;
      for (const [i, value] of pcm.entries()) {
        real += value * Math.cos(i * hz * Math.PI * 2 / 48000);
        imag += value * Math.sin(i * hz * Math.PI * 2 / 48000);
      }
      assert.ok(Math.hypot(real, imag) / pcm.length > 0.012, "Missing tone " + hz);
    }
  }
  // Exercise the click shortcut and two Motion Canvas clips in an isolated tutorial project.
  const tutorial = await api("library", { action: "tutorial" });
  await page.setViewportSize({ width: 2048, height: 1064 });
  await page.goto(origin + "/src/projects/seed-geometry?locale=zh-CN&ui=zh-CN&library=" + tutorial.id);
  await loc('[data-clip-key="video:view-1"]').press("Enter");
  const transitions = async () => (await api("studio?project=" + tutorial.id)).script.transitions ?? [];
  const existing = await transitions();
  await save(() => preset("scenotion.effects/wipe").click());
  await loc('.fx-block[data-transition="scenotion.effects/wipe"][aria-pressed=true]').waitFor();
  await duration("4");
  const edited = await transitions();
  assert.equal(edited.length, existing.length + 1);
  for (const prior of existing) assert.ok(edited.some(t => t.left === prior.left && t.right === prior.right &&
    t.shared.preset === prior.shared.preset && t.shared.duration === prior.shared.duration));
  assert.ok(edited.some(t => t.shared.preset === "scenotion.effects/wipe" && t.shared.duration === 4));
  await checkLayout();
  await page.mouse.move(8, 8);
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".preview .screen canvas");
    if (!canvas) return false;
    // Check both sides of the wipe. The bee can obscure the middle of the flower.
    const ctx = canvas.getContext("2d");
    const region = (x, y, w, h) => ctx.getImageData(canvas.width * x, canvas.height * y,
      canvas.width * w, canvas.height * h).data;
    const title = region(.05, .24, .32, .36);
    const flower = region(.62, .05, .33, .45);
    return title.some((red, i) => i % 4 === 0 && title[i + 1] > 180 && title[i + 2] > 160 && red < 160)
      && flower.some((red, i) => i % 4 === 0 && red > 160 && red > flower[i + 2] * 1.5);
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(root, "showcase.png") });
  await page.setViewportSize({ width: 1100, height: 720 });
  await checkLayout();
  assert.ok(await loc(".timeline > .pane-title").evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: path.join(root, "compact.png") });
  assert.deepEqual(errors, []);
  console.log("Effects library, timeline, localized overrides, plugin recovery, preview and export passed");
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(root, "failure.png") }).catch(() => {});
    console.error(await page.locator(".notice").allTextContents());
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
