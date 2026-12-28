import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("video-tracks");
const { server, origin } = await startTestServer(root, 5288);
const base = origin + "/__scenotion/narration/";
const url = origin + "/src/projects/footage?locale=zh-CN";
const api = async (route, body, method = "POST") => {
  const r = await fetch(base + route, body ? {
    method, headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify(body),
  } : {});
  if (!r.ok) throw Error(route + " " + r.status + " " + await r.text());
  return r.json();
};
const state = () => api("studio?project=footage");
const put = ({ script, revision }) => api("studio?project=footage", { script, revision }, "PUT");
const ff = args => execFileSync(ffmpeg.path, ["-v", "error", ...args], { windowsHide: true });
const configure = async enabled => {
  const route = "plugins?project=footage";
  const { revision, profiles } = await api(route);
  await api(route, { action: "save", revision, profiles, scope: "project", selection: { "scenotion.video-tracks": enabled } });
};
let browser, page;
try {
  const upload = async color => {
    const file = path.join(root, color + ".mp4");
    ff(["-f", "lavfi", "-i", "color=" + color + ":size=320x180:rate=30:duration=2", "-c:v", "libx264", file]);
    const r = await fetch(base + "footage?project=footage&name=" + color + ".mp4", { method: "POST", body: await readFile(file) });
    assert.equal(r.status, 201);
    return (await r.json()).file;
  };
  const red = await upload("red"), blue = await upload("blue");
  const start = await state();
  const video = [
    { id: "base", lane: 0, in: 0, out: 2, speed: 1, source: red },
    { id: "first", lane: 1, in: 0.2, out: 0.8, speed: 1, source: blue,
      keys: { zoom: [{ time: 0.2, value: 80, ease: "linear" }] } },
    { id: "second", lane: 1, in: 0.2, out: 0.8, speed: 1, source: blue, transform: { zoom: 80 } },
  ];
  Object.assign(start.script, {
    video, videoTracks: [{ name: "底片" }, { name: "特写" }], audioTracks: [{}],
    settings: { width: 640, height: 360, fps: 30, exportFps: 30, quality: 1, fit: "contain", filter: "bilinear",
      retime: "sample", background: "#000000", guides: false, grid: false, sampleRate: 48000, channels: 2,
      // All pixel expectations below, including 50% bus opacity, are in the sRGB working space.
      management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
      cacheMB: 64, languages: ["zh-CN", "en-US"], sourceLanguage: "zh-CN" },
    captions: { "zh-CN": true, "en-US": true },
    lines: [{ id: "caption", scene: "Footage", start: 0, end: 1.2, text: { "zh-CN": "独立字幕", "en-US": "Caption" },
      style: { color: "#00ff00", size: 80 } }],
    transitions: [{ kind: "video", left: "first", right: "second", shared: { preset: "scenotion.effects/dissolve", duration: 0.3 } }],
  });
  await put(start);
  browser = await chromium.launch(process.env.SCENOTION_BROWSER ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1600, height: 1080 } });
  setPageTimeouts(page, 14000);
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
  const loc = s => page.locator(s);
  const videoHead = loc(".lanes .videos [data-lane='1'] .track-name");
  const field = name => loc(".video-transform input[name=" + name + "]");
  const save = async fn => {
    const [r] = await Promise.all([
      page.waitForResponse(r => r.url().includes("/studio?") && r.request().method() === "PUT"), fn(),
    ]);
    assert.ok(r.ok(), (await r.text()).slice(0, 220));
    await page.waitForFunction(() => !document.querySelector(".toggle-narration")?.disabled);
  };
  const change = (name, n) => save(async () => {
    await field(name).fill(String(n));
    await field(name).press("Enter");
  });
  const blank = async selector => {
    const row = loc(".strip " + selector);
    const box = await row.boundingBox();
    await row.click({ position: { x: Math.floor(box.width * 0.86), y: Math.floor(box.height / 2) } });
  };
  const bus = async () => {
    await blank("[data-video-lane='1']");
    await loc('.video-transform[data-lane="-1"]').waitFor();
    assert.equal(await loc(".track-label[data-active=true]").count(), 0);
  };
  const check = pixels => page.waitForFunction(pixels => {
    const canvas = document.querySelector(".preview .screen canvas");
    if (!canvas) return false;
    const ctx = canvas.getContext("2d");
    return pixels.every(([x, r, g, b, y = 0.5]) => {
      const data = ctx.getImageData(x * canvas.width, y * canvas.height, 1, 1).data;
      return [r, g, b].every((v, i) => Math.abs(data[i] - v) < 16);
    });
  }, pixels);
  await page.goto(url);
  await videoHead.waitFor();
  assert.equal(await loc(".properties h2").innerText(), "检查器");
  const summary = loc(".properties .project-summary");
  await summary.waitFor();
  assert.match(await summary.innerText(), /640\s*×\s*360/);
  assert.match(await summary.innerText(), /30 fps/);
  assert.ok(await summary.evaluate(el => el.scrollWidth <= el.clientWidth));
  await loc(".properties").screenshot({ path: path.join(root, "inspector.png") });
  await check([[0.2, 0, 0, 255]]);
  await videoHead.click();
  await loc('.video-transform[data-lane="1"]').waitFor();
  assert.equal(await loc(".video-transform strong").innerText(), "特写");
  assert.equal(await loc(".video-transform input").count(), 7);
  await field("zoom").fill("50");
  await check([[0.2, 255, 0, 0], [0.5, 0, 0, 255]]);
  await field("zoom").press("Escape");
  await check([[0.2, 0, 0, 255]]);
  assert.equal((await state()).script.videoTracks[1].transform, undefined);
  await change("zoom", 50);
  await change("x", 20);
  await check([[0.35, 255, 0, 0], [0.8, 0, 0, 255]]);
  // Rotation swaps the scaled dimensions in pixels, even on a non-square canvas.
  const adjustment = { width: 50, height: 125, rotate: 90, y: 10 };
  for (const [key, value] of Object.entries(adjustment)) await change(key, value);
  await check([[0.57, 0, 0, 255, 0.6], [0.82, 0, 0, 255, 0.6], [0.86, 255, 0, 0, 0.6],
    [0.7, 255, 0, 0, 0.36], [0.7, 0, 0, 255, 0.74]]);
  for (const key of Object.keys(adjustment))
    await save(() => field(key).locator("..").locator("button").click());
  assert.deepEqual((await state()).script.videoTracks[1].transform, { x: 20, zoom: 50 });
  await bus();
  assert.equal(await field("zoom").inputValue(), "100");
  await change("zoom", 80);
  await change("opacity", 50);
  const expected = [[0.05, 0, 0, 0], [0.4, 127, 0, 0], [0.7, 0, 0, 127]];
  await check(expected);
  await page.screenshot({ path: path.join(root, "video-bus.png") });
  const panel = await loc(".track-video").boundingBox();
  const hint = await loc(".video-transform small").boundingBox();
  await page.screenshot({ path: path.join(root, "video-tracks.png"),
    clip: { ...panel, height: hint.y + hint.height - panel.y + 12 } });
  await save(() => loc('.video-transform button[aria-label="重置全部变换"]').click());
  assert.equal((await state()).script.videoMaster, undefined);
  await save(() => page.keyboard.press("Control+z"));
  await check(expected);
  await loc('[data-clip-key="video:first"]').click();
  await loc(".choose-tool").click();
  await loc('[data-tool="crop"]').click();
  await loc(".frame-box.crop").waitFor();
  await videoHead.click();
  assert.equal(await loc(".choose-tool").isDisabled(), true);
  const handles = await loc(".frame-box:not(.crop)").boundingBox();
  const x = handles.x + handles.width / 2, y = handles.y + handles.height / 2;
  const move = async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - handles.width / 5, y, { steps: 6 });
  };
  await move();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await check(expected);
  assert.equal((await state()).script.videoTracks[1].transform.x, 20);
  await save(async () => {
    await move();
    await page.mouse.up();
  });
  const moved = (await state()).script;
  assert.ok(Math.abs(moved.videoTracks[1].transform.x - 10) < 0.5);
  assert.deepEqual(moved.video, video);
  await loc('[data-clip-key="video:first"]').click();
  await loc(".frame-box.crop").waitFor();
  await loc(".frame-tools > .icon").click();
  await save(() => page.keyboard.press("Control+z"));
  await blank("[data-audio-lane='0']");
  await loc('.mixer[data-lane="-1"]').waitFor();
  await blank(".lane.caption");
  assert.equal(await loc(".properties h2").innerText(), "检查器");
  await bus();
  await loc('[data-clip-key="video:first"]').click();
  await loc('.inspector-tabs [data-tab="video"][aria-pressed=true]').waitFor();
  assert.equal(await loc(".video-transform").count(), 0);
  const saved = await state();
  assert.deepEqual(saved.script.video, video);
  assert.deepEqual(saved.script.videoMaster, { zoom: 80, opacity: 50 });
  assert.deepEqual(saved.script.videoTracks, [{ name: "底片" }, { name: "特写", transform: { x: 20, zoom: 50 } }]);
  await page.goto(origin + "/src/projects/footage?locale=en-US&ui=en-US");
  await videoHead.waitFor();
  assert.match(await summary.innerText(), /Timeline frame rate/);
  await bus();
  assert.equal(await loc(".properties h2").innerText(), "Video bus");
  await check(expected);
  await configure(false);
  await page.reload();
  await videoHead.waitFor();
  await blank("[data-video-lane='1']");
  assert.equal(await loc(".video-transform,.mixer").count(), 0);
  await check([[0.2, 0, 0, 255]]);
  await assert.rejects(api("render?project=footage", { draft: true }), /scenotion.video-tracks/);
  const blocked = await state();
  delete blocked.script.videoMaster;
  await assert.rejects(put(blocked), /423.*scenotion.video-tracks/);
  await configure(true);
  assert.deepEqual((await state()).script.videoMaster, saved.script.videoMaster);
  const lock = async locked => api("track-lock?project=footage&locale=zh-CN", {
    revision: (await state()).revision, lane: 1, kind: "video", locked,
  });
  await lock(true);
  const locked = await state();
  delete locked.script.videoTracks[1].transform;
  await assert.rejects(put(locked), /423.*locked track/);
  await lock(false);
  const job = await api("render?project=footage", { draft: true });
  for (let i = 0; i < 180 && !["done", "error"].includes(job.status); i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    Object.assign(job, await api("job?id=" + job.id));
  }
  assert.equal(job.status, "done", job.error);
  for (const tag of ["zh-CN", "en-US"]) {
    const file = job.files.find(f => f.includes("-" + tag + "-") && f.endsWith(".mp4"));
    assert.ok(file);
    // Sample both clips and the dissolve. Opaque foreground must occlude red even at 50% bus opacity.
    for (const at of ["0.2", "0.6", "0.9"]) {
      const pixels = ff(["-ss", at, "-i", file, "-frames:v", "1", "-vf", "scale=320:180",
        "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
      for (const [x, ...rgb] of expected) {
        const i = (90 * 320 + Math.round(x * 320)) * 3;
        assert.ok(rgb.every((v, j) => Math.abs(pixels[i + j] - v) < 24), [tag, at, x, ...pixels.subarray(i, i + 3)].join(","));
      }
      assert.ok(pixels.subarray(150 * 320 * 3).some((v, i) => i % 3 === 1 && v > 155), "Caption missing");
    }
  }
  // The empty fixture starts with the standalone chapter scene.
  const scene = "studio?project=seed-geometry";
  const { script, revision } = await api(scene);
  assert.equal(script.video, undefined);
  await api(scene, { script: { ...script, videoMaster: { zoom: 80 } }, revision }, "PUT");
  await page.goto(origin + "/src/projects/seed-geometry?locale=zh-CN");
  await loc(".lanes .videos [data-lane='0'] .track-name").click();
  await check([[0.5, 255, 227, 175]]);
  await change("x", 25);
  await check([[0.5, 6, 14, 28], [0.62, 255, 227, 175], [0.7, 255, 227, 175]]);
  const motion = (await api(scene)).script;
  assert.equal(motion.video, undefined);
  assert.deepEqual(motion.videoTracks[0].transform, { x: 25 });
  assert.deepEqual(errors, []);
  console.log("Video track and bus checks passed");
} catch (error) {
  await page?.screenshot({ path: path.join(root, "failure.png") });
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
