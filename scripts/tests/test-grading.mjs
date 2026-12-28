import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("grading");
const { server, origin } = await startTestServer(root, 5489);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function api(route, data, method = "POST") {
  const r = await fetch(base + route, data ? { method, headers, body: JSON.stringify(data) } : {});
  if (!r.ok) throw Error(route + " " + r.status + " " + await r.text());
  return r.json();
}
const state = () => api("studio?project=footage");
const put = ({ script, revision }) => api("studio?project=footage", { script, revision }, "PUT");
const ff = args => execFileSync(ffmpeg.path, ["-v", "error", ...args], { windowsHide: true });
let browser, page;
try {
  browser = await chromium.launch(process.env.SCENOTION_BROWSER ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  setPageTimeouts(page, 12000);
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  page.on("console", m => { if (m.type() === "error") console.error(m.text().slice(0, 320)); });
  const loc = s => page.locator(s);
  const shot = name => page.screenshot({ path: path.join(root, name + ".png"), animations: "disabled" });
  const tab = name => page.getByRole("tab", { name, exact: true }).click();
  const click = name => loc('.cg-page button[name="' + name + '"]').click();
  const field = name => loc('.cg-page input[name="' + name + '"]');
  const number = async (name, value) => {
    await field(name).fill(String(value));
    await field(name).press("Enter");
  };
  const pick = async (name, x, y = .5) => {
    await click(name);
    const picker = loc(".cg-picker:enabled");
    await picker.waitFor();
    const box = await picker.boundingBox();
    await picker.click({ position: { x: box.width * x, y: box.height * y } });
  };
  const mode = name => loc("select[name=curve]").selectOption(name);
  const nodeActions = async i => { await click("node-" + i); await click("node-actions"); };
  async function saved() {
    await loc('.cg-page[aria-busy="false"]').waitFor();
    return (await state()).script;
  }
  const check = (pixels, selector = ".cg-screen .screen canvas") => page.waitForFunction(({ pixels, selector }) => {
    const canvas = document.querySelector(selector);
    if (!canvas?.width) return false;
    const ctx = canvas.getContext("2d");
    return pixels.every(([x, r, g, b, y = .5]) => {
      const rgb = ctx.getImageData(x * canvas.width, y * canvas.height, 1, 1).data;
      return rgb[3] && [r, g, b].every((v, i) => Math.abs(rgb[i] - v) < 10);
    });
  }, { pixels, selector });
  // The expected RGB values below describe sRGB, independent of the default project gamut.
  const management = { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" };
  const sample = await api("studio?project=seed-geometry");
  sample.script.settings = { width: 1920, height: 1080, fps: 30, exportFps: 30, quality: 1,
    fit: "contain", filter: "bilinear", retime: "sample", background: "#000000",
    guides: false, grid: false, sampleRate: 48000, channels: 2, ...sample.script.settings, management };
  await api("studio?project=seed-geometry", { script: sample.script, revision: sample.revision }, "PUT");
  await page.goto(origin + "/src/projects/seed-geometry?locale=zh-CN");
  await tab("调色");
  await loc(".cg-page").waitFor();
  assert.deepEqual(await loc(".editor-tabs button").allTextContents(), ["脚本", "视频", "调色", "封面"]);
  await check([[.5, 255, 227, 175]]);
  await page.waitForFunction(() => {
    const canvas = document.querySelector("canvas[data-node]");
    return canvas?.getContext("2d").getImageData(64, 36, 1, 1).data[3];
  });
  await shot("grading");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForFunction(() => [...document.querySelectorAll(".cg-thumb")].every(el => el.scrollHeight <= el.clientHeight + 1));
  assert.equal(await loc(".cg-pad").first().evaluate(el => getComputedStyle(el).borderRadius), "50%");
  await shot("compact");
  await page.setViewportSize({ width: 2560, height: 1440 });
  await shot("large");
  await page.setViewportSize({ width: 1024, height: 720 });
  await shot("small");
  await page.setViewportSize({ width: 1600, height: 960 });
  await loc(".cg-tools button").last().click();
  await loc(".project-dialog select[name=lut]").waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await loc(".project-dialog").waitFor({ state: "hidden" });
  await pick("whiteBalance", .5);
  await check([[.5, 214, 214, 214]]);
  assert.ok(Number(await field("temperature").inputValue()) < -40);
  await loc('.cg-page[aria-busy="false"]').waitFor();
  await page.keyboard.press("Control+z");
  await check([[.5, 255, 227, 175]]);
  await click("autoColor");
  await page.waitForFunction(() => Number(document.querySelector('input[name=exposure]').value) !== 0);
  await loc('.cg-page[aria-busy="false"]').waitFor();
  await page.keyboard.press("Control+z");
  await check([[.5, 255, 227, 175]]);
  console.log("White balance and auto color passed");
  await number("saturation", 0);
  await check([[.5, 229, 229, 229]]);
  await saved();
  await click("bypass");
  await check([[.5, 255, 227, 175]]);
  await tab("视频");
  await check([[.5, 229, 229, 229]], ".preview .screen canvas");
  assert.deepEqual(errors, []);
  console.log("Motion and bypass passed");

  const file = path.join(root, "split.mp4");
  ff(["-f", "lavfi", "-i", "color=red:size=320x180:rate=30:duration=2",
    "-vf", "drawbox=x=160:y=0:w=160:h=180:color=blue:t=fill", "-c:v", "libx264", file]);
  const upload = await fetch(base + "footage?project=footage&name=split.mp4", { method: "POST", body: await readFile(file) });
  assert.equal(upload.status, 201);
  const source = (await upload.json()).file;
  const start = await state();
  Object.assign(start.script, {
    video: [{ id: "a", source, in: 0, out: .8, speed: 1 }, { id: "b", source, in: .8, out: 1.6, speed: 1 }],
    settings: { management, width: 640, height: 360, fps: 30, exportFps: 30, quality: 1, fit: "contain", filter: "bilinear",
      retime: "sample", background: "#000000", guides: false, grid: false, sampleRate: 48000, channels: 2,
      cacheMB: 64, languages: ["zh-CN", "en-US"], sourceLanguage: "zh-CN" },
    captions: { "zh-CN": true, "en-US": true },
    lines: [{ id: "caption", scene: "Footage", start: 0, end: 1.6, text: { "zh-CN": "独立字幕", "en-US": "Caption" },
      style: { color: "#00ff00", size: 80 } }],
  });
  await put(start);
  const url = origin + "/src/projects/footage?locale=zh-CN";
  await page.goto(url);
  await tab("调色");
  const original = [[.25, 255, 0, 0], [.75, 0, 0, 255]];
  const mono = [[.25, 54, 54, 54], [.75, 18, 18, 18]];
  await check(original);
  await page.waitForFunction(() => {
    const ctx = document.querySelector(".cg-distribution")?.getContext("2d");
    return ctx?.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data.some((v, i) => i % 4 === 3 && v);
  });
  await click("curveHistogram");
  assert.equal(await loc(".cg-distribution").count(), 0);
  await click("curveHistogram");
  await click("node-0");
  await page.keyboard.press("Alt+s");
  await number("exposure", -1);
  await check([[.25, 127, 0, 0], [.75, 0, 0, 127]]);
  await page.keyboard.press("Control+d");
  await check(original);
  await page.keyboard.press("Control+d");
  await page.keyboard.press("F2");
  await page.keyboard.type("Blue");
  await page.keyboard.press("Enter");
  await nodeActions(1);
  await loc('.cg-node-menu:popover-open').waitFor();
  const menuBounds = await loc(".cg-node-menu").boundingBox();
  assert.ok(menuBounds.width < 300 && menuBounds.x + menuBounds.width <= 1600);
  await shot("nodeMenu");
  await click("menu-lock");
  const lockedNodes = (await saved()).video[0].grade;
  assert.equal(lockedNodes[1].locked, true);
  assert.equal(lockedNodes[1].name, "Blue");
  await page.reload();
  await tab("调色");
  await click("node-1");
  assert.ok(await field("exposure").isDisabled());
  assert.ok(await loc(".cg-page button[name=resetNode]").isDisabled());
  await page.keyboard.press("Shift+Backspace");
  await page.keyboard.press("Control+d");
  await click("copyGrade");
  await click("node-0");
  assert.ok(await loc("[name=pasteGrade]").isDisabled());
  assert.ok(await loc(".cg-page [name=later]").isDisabled());
  await page.keyboard.press("Shift+s");
  assert.equal((await saved()).video[0].grade[2].locked, true);
  await page.keyboard.press("Shift+Backspace");
  await nodeActions(1);
  await click("menu-lock");
  assert.ok(await field("exposure").isEnabled());
  await page.keyboard.press("Shift+Backspace");
  await check(original);
  assert.equal((await saved()).video[0].grade, undefined);
  console.log("Node menu, locks and keyboard passed");
  await click("hsl");
  await number("band-hue", 60);
  await check([[.25, 255, 255, 0], original[1]]);
  await click("resetNode");
  await check(original);
  await click("curves");
  await loc(".cg-curves button[data-channel=r]").click();
  const graph = await loc(".cg-plot svg").boundingBox();
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
  };
  await drag(graph.x + graph.width - 1, graph.y + 1, 0, graph.height / 2);
  await check([[.25, 127, 0, 0], original[1]]);
  await saved();
  await click("resetNode");
  await click("bars");
  assert.equal(await loc(".cg-columns input[type=range]").count(), 16);
  const bar = await field("offset-rRange").boundingBox();
  assert.ok(bar.height > bar.width);
  await drag(bar.x + bar.width / 2, bar.y + bar.height / 2, 0, -.1 * (bar.height - 6));
  await check([original[0], [.75, 51, 0, 255]]);
  await shot("bars");
  await saved();
  await page.keyboard.press("Control+z");
  await check(original);
  await click("wheels");
  await mode("hueSat");
  await pick("curvePick", .75);
  await number("pointY", 0);
  await check([original[0], [.75, 127, 127, 127]]);
  assert.equal((await saved()).video[0].grade[0].secondary.hueSat.length, 5);
  await shot("secondary");
  await click("resetCurve");
  await check(original);
  await mode("hueLum");
  await click("isolate-red");
  await number("pointY", .5);
  await check([[.25, 127, 0, 0], original[1]]);
  await click("resetCurve");
  await mode("lumSat");
  await pick("curvePick", .25);
  await number("pointY", 0);
  await check([[.25, 127, 127, 127], original[1]]);
  await click("resetCurve");
  await mode("satSat");
  await pick("curvePick", .25);
  await number("pointY", 0);
  await check([[.25, 127, 127, 127], [.75, 127, 127, 127]]);
  await click("resetCurve");
  await mode("satLum");
  await pick("curvePick", .25);
  await number("pointY", .5);
  await check([[.25, 127, 0, 0], [.75, 0, 0, 127]]);
  await click("resetNode");
  await mode("custom");
  await check(original);
  console.log("Primary bars, histogram and continuous curves passed");
  const wheel = await loc('[data-wheel="offset"] .cg-pad').boundingBox();
  await drag(wheel.x + wheel.width / 2, wheel.y + wheel.height / 2, 0, -wheel.height / 4);
  await check([original[0], [.75, 51, 0, 229]]);
  await saved();
  await page.keyboard.press("Control+z");
  await check(original);
  await field("cube").setInputFiles({ name: "green.cube", mimeType: "text/plain",
    buffer: Buffer.from("LUT_3D_SIZE 2\n" + "0 1 0\n".repeat(8)) });
  await check([[.25, 0, 255, 0], [.75, 0, 255, 0]]);
  const mix = await field("lutMixRange").boundingBox();
  await drag(mix.x + mix.width - 3, mix.y + mix.height / 2, 3 - mix.width / 2, 0);
  await check([[.25, 127, 127, 0], [.75, 0, 127, 127]]);
  await saved();
  await page.keyboard.press("Control+z");
  await check([[.25, 0, 255, 0], [.75, 0, 255, 0]]);
  await field("lutMixRange").press("Home");
  await check(original);
  assert.equal((await saved()).video[0].grade[0].lutMix, 0);
  await click("resetNode");
  await loc('.cg-library button[name^="lut-"][title="green.cube"]').waitFor();
  await number("saturation", 0);
  await check(mono);
  assert.equal((await saved()).video[0].grade[0].saturation, 0);
  await page.keyboard.press("Control+z");
  await check(original);
  await page.keyboard.press("Control+y");
  await check(mono);
  await click("window");
  await page.getByRole("button", { name: "矩形", exact: true }).click();
  await number("window-x", 25);
  const local = [mono[0], original[1]];
  await check(local);
  await shot("window");
  await click("copyGrade");
  await loc("[data-clip=b]").click();
  await check(original);
  await click("pasteGrade");
  await check(local);
  await saved();
  await click("addNode");
  await number("exposure", -1);
  await check([[.25, 27, 27, 27], [.75, 0, 0, 127]]);
  await click("bypassNode");
  await check(local);
  await click("earlier");
  assert.equal((await saved()).video[1].grade[0].disabled, true);
  await click("removeNode");
  await click("gallery");
  await click("grab");
  await loc(".cg-still img").waitFor();
  assert.equal((await saved()).gradeStills.length, 1);
  await loc(".cg-still .cg-thumb").click();
  await loc(".cg-reference img").evaluate(img => img.decode());
  await page.keyboard.press("Escape");
  await loc(".cg-reference").waitFor({ state: "hidden" });
  await click("resetNode");
  await check(original);
  await click("applyStill-0");
  await check(local);
  await click("key");
  await click("picker");
  await loc(".cg-picker").click({ position: { x: 44, y: 40 } });
  assert.ok((await saved()).video[1].grade[0].qualifier.color[0] > .96);
  await page.getByRole("button", { name: "显示选区", exact: true }).click();
  await check([[.25, 255, 255, 255], [.75, 0, 0, 0]]);
  await page.keyboard.press("Escape");
  await check(local);
  await click("resetNode");
  await number("saturation", 0);
  await pick("picker", .25);
  await check(local);
  const ramp = await loc('.cg-key-range[data-axis="hue"] .cg-ramp').boundingBox();
  await drag(ramp.x + ramp.width / 18, ramp.y + 6, ramp.width / 18, 0);
  assert.ok((await saved()).video[1].grade[0].qualifier.hue > 30);
  await number("key-hue-lo", 120);
  await check(original);
  await number("key-hue-lo", 0);
  await check(local);
  await pick("pickAdd", .75);
  await check(mono);
  await pick("pickSubtract", .25);
  await check([original[0], mono[1]]);
  await click("showKey");
  await check([[.25, 0, 0, 0], [.75, 255, 255, 255]]);
  await number("key-black", 10);
  await number("key-white", 15);
  await number("key-denoise", 40);
  await number("key-blur", 12);
  await saved();
  await check([[.25, 0, 0, 0], [.75, 255, 255, 255]]);
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".cg-screen .screen canvas");
    const p = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < p.length; i += 4) if (p[i] !== p[i + 1] || p[i] !== p[i + 2]) return false;
    return true;
  });
  await shot("keyer");
  await page.setViewportSize({ width: 1024, height: 720 });
  await shot("keyer-small");
  await click("refine");
  await field("key-blur").waitFor();
  await click("refine");
  await page.setViewportSize({ width: 1600, height: 960 });
  await click("removeSample");
  await click("removeSample");
  await pick("pickAdd", .75);
  await check([[.25, 255, 255, 255], [.75, 255, 255, 255]]);
  await click("removeSample");
  await click("showKey");
  await check(local);
  console.log("HSL ranges, add/subtract sampling and matte finesse passed");
  await click("timeline");
  await number("exposure", -1);
  await click("curves");
  await mode("hueHue");
  await click("isolate-blue");
  await number("pointY", -120);
  const final = [[.25, 27, 27, 27], [.75, 0, 127, 0]];
  await check(final);
  assert.equal((await saved()).timelineGrade[0].exposure, -1);
  await shot("timeline");
  await page.addInitScript(() => {
    if (!new URLSearchParams(location.search).has("cover")) return;
    window.addEventListener("message", async ({ data, origin }) => {
      if (origin !== location.origin || data?.type !== "cover" || !data.image) return;
      const image = new Image();
      image.src = data.image;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d").drawImage(image, 0, 0);
      canvas.id = "fallback-cover";
      document.body.append(canvas);
    });
  });
  await page.goto(url + "&cover=1");
  await check(original, "#fallback-cover");
  await page.goto(url + "&ui=en-US");
  await tab("Color");
  await check(final);
  assert.equal(await field("saturation").inputValue(), "0");
  await loc("select[name=scope]").selectOption("vector");
  await page.waitForFunction(() => {
    const out = document.querySelector(".cg-scope canvas");
    return out.getContext("2d").getImageData(0, 0, out.width, out.height).data.some((v, i) => i % 4 !== 3 && v > 150);
  });
  await shot("english");
  await loc("select[name=scope]").selectOption("parade");
  const lock = async locked => api("track-lock?project=footage&locale=zh-CN", {
    revision: (await state()).revision, lane: 0, kind: "video", locked,
  });
  await lock(true);
  await page.reload();
  await tab("Color");
  await field("saturation").waitFor();
  assert.ok(await field("saturation").isDisabled());
  await click("timeline");
  assert.ok(await field("saturation").isEnabled());
  const locked = await state();
  delete locked.script.video[0].grade;
  await assert.rejects(put(locked), /423.*locked track/);
  await lock(false);
  const config = async enabled => {
    const route = "plugins?project=footage";
    const { revision, profiles } = await api(route);
    await api(route, { action: "save", revision, profiles, scope: "project", selection: { "scenotion.color": enabled } });
  };
  await config(false);
  await page.reload();
  await loc(".timeline").waitFor();
  assert.equal(await loc(".editor-tabs button[title=Color]").count(), 0);
  await check(original, ".preview .screen canvas");
  const disabled = await state();
  delete disabled.script.timelineGrade;
  await assert.rejects(put(disabled), /423.*scenotion.color/);
  await assert.rejects(api("render?project=footage", { draft: true }), /scenotion.color/);
  await config(true);
  const transition = await state();
  transition.script.transitions = [{ kind: "video", left: "a", right: "b",
    shared: { preset: "scenotion.effects/dissolve", duration: .3 } }];
  await put(transition);
  console.log("Checking rendered frames");
  const job = await api("render?project=footage", { draft: true });
  for (let i = 0; i < 160 && !["done", "error"].includes(job.status); i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    Object.assign(job, await api("job?id=" + job.id));
  }
  assert.equal(job.status, "done", job.error);
  for (const tag of ["zh-CN", "en-US"]) {
    const file = job.files.find(f => f.includes("-" + tag + "-") && f.endsWith(".mp4"));
    assert.ok(file);
    for (const at of ["0.2", "0.8", "1.2"]) {
      const pixels = ff(["-ss", at, "-i", file, "-frames:v", "1", "-vf", "scale=320:180",
        "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
      for (const [x, ...rgb] of final) {
        const i = (90 * 320 + Math.round(x * 320)) * 3;
        assert.ok(rgb.every((v, j) => Math.abs(pixels[i + j] - v) < 16),
          [tag, at, x, ...pixels.subarray(i, i + 3)].join(","));
      }
      assert.ok(pixels.subarray(150 * 320 * 3).some((v, i) => i % 3 === 1 && v > 160), "Ungraded caption missing");
    }
  }
  assert.deepEqual(errors, []);
  console.log("Grading checks passed");
} catch (e) {
  await page?.screenshot({ path: path.join(root, "failure.png") });
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
