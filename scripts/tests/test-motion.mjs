import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("motion");
const { server, origin } = await startTestServer(root, 5393);
const base = origin + "/__scenotion/narration/";
const url = origin + "/src/projects/footage?locale=zh-CN&ui=zh-CN";
async function api(route, body, method = "POST") {
  const r = await fetch(base + route, body ? { method, headers: {
    origin, "sec-fetch-site": "same-origin", "content-type": "application/json",
  }, body: JSON.stringify(body) } : {});
  if (!r.ok) throw Error(route + " " + r.status + " " + await r.text());
  return r.json();
}
const studio = () => api("studio?project=footage");
const write = ({ script, revision }) => api("studio?project=footage", { script, revision }, "PUT");
async function selection(overrides) {
  const route = "plugins?project=footage";
  const { revision, profiles } = await api(route);
  await api(route, { action: "save", scope: "project", revision, profiles, selection: overrides });
}
const motion = {
  name: "Spatial", duration: 1, background: "#10182a",
  camera: { position: [0, 0, 5] },
  objects: {
    body: { kind: "mesh", shape: "torusKnot", dimensions: [1.45, 1.45, 1.45], position: [0, .1, 0], color: "#1ae2b6" },
    rule: { kind: "formula", position: [0, 330, 0], lines: ["{{x^2+y^2}}{{=}}{{r^2}}", "{{r^2}}{{=}}{{x^2+y^2}}"], progress: 0, fontSize: 66, color: "#ffcc77" },
    title: { kind: "text", position: [0, -390, 0], text: "半径", color: "#f2f6fa" },
  },
  steps: {
    turn: { target: "body", at: 0, duration: 1, to: { rotation: [90, 180, 0] } },
    orbit: { target: "camera", at: 0, duration: 1, to: { position: [2, 1, 5] } },
    proof: { target: "rule", at: 0, duration: .5, to: { progress: 1 } },
  },
};
let browser, page;
try {
  const upload = { files: [
    { name: "plugin.json", text: JSON.stringify({ id: "test.motion", name: "Math SDK", version: "1.0.0",
      api: "^1.0.0", group: "Test", category: "Motion", requires: { "scenotion.math": "^1" },
      entries: { render: "render.js" }, motions: ["test.motion/test"] }) },
    { name: "render.js", text: `export default ctx => {
      ctx.motion("test.motion/test", () => ctx.service("scenotion.math").createScene({
        name:"Test", duration:1, objects:{cells:{kind:"matrix", values:[[1,2],[3,4]]}}
      }));
    }` },
  ] };
  const { digest } = await api("plugins", { action: "inspect", upload });
  await api("plugins", { action: "install", digest, upload, trust: true, revision: (await api("plugins")).revision });
  await selection({ "test.motion": true });
  browser = await chromium.launch(process.env.SCENOTION_BROWSER ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1450, height: 930 } });
  setPageTimeouts(page, 20000);
  const errors = [];
  const requests = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  page.on("request", r => requests.push(r.url()));
  page.on("console", m => { if (m.type() === "error") console.error(m.text().slice(0, 300)); });
  const loc = s => page.locator(s);
  const save = async fn => {
    const response = page.waitForResponse(r => r.url().includes("/studio?") && r.request().method() === "PUT");
    await fn();
    const r = await response;
    assert.ok(r.ok(), (await r.text()).slice(0, 200));
    await page.waitForTimeout(320);
  };
  const open = async () => {
    await page.goto(url);
    await loc('.asset-tabs button[title="动效"]').click();
  };
  await open();
  assert.ok(!requests.some(s => s.includes("/plugins/three/src/core/") || s.includes("/plugins/math/src/core/")));
  await loc("[data-new-motion]").click();
  await loc('.motion-author button:has-text("JSON")').click();
  const json = loc("[name=motionJSON]");
  await json.fill('{"name":"invalid"}');
  assert.ok(await loc("[data-save-motion]").isDisabled());
  await json.fill(JSON.stringify(motion, null, 2));
  await page.waitForFunction(() => {
    const c = document.querySelector(".motion-author canvas");
    if (!c || c.width < 320) return false;
    const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    return data.some((v, i) => i % 4 === 0 && v > 190 && data[i + 1] > 135 && data[i + 2] < 155);
  });
  await loc('.motion-author button[aria-pressed=false]').click();
  const backend = await loc(".motion-author [data-renderer]").textContent();
  assert.ok(["WebGPU", "WebGL 2"].includes(backend));
  if (process.env.SCENOTION_EXPECT_WEBGPU) assert.equal(backend, "WebGPU");
  console.log("Three.js backend:", backend);
  await page.screenshot({ path: path.join(root, "editor.png") });
  const geometries = () => page.evaluate(async () => {
    const { prepareRenderer } = await import("/plugins/three/src/core/index.ts");
    return (await prepareRenderer()).info.memory.geometries;
  });
  const duringPreview = await geometries();
  await save(() => loc("[data-save-motion]").click());
  const closed = await geometries();
  console.log("Active geometries during and after the draft:", duringPreview, closed);
  assert.ok(closed < duringPreview, "The closed draft still owns its 3D geometry");
  const [id] = Object.keys((await studio()).script.motionScenes);
  const source = "project/" + id;
  const asset = loc('[data-source="' + source + '"]');
  await save(() => asset.click());
  await loc('.inspector-tabs [data-tab=effects]').click();
  const text = loc('.motion-fields input[name="text_title"]');
  await text.fill("局部文字");
  await save(() => text.press("Enter"));
  await save(() => asset.click());
  await loc('[data-edit-motion="' + source + '"]').click();
  await loc("[name=motionName]").fill("Updated");
  await loc("[name=motionName]").press("Tab");
  const setNumber = async (name, value) => {
    const input = loc(".motion-author [name=param_" + name + "]");
    await input.fill(String(value));
    await input.press("Tab");
  };
  await loc(".motion-author details summary").first().click();
  await setNumber("cameraPosition2", 5.2);
  await setNumber("roughness", .26);
  await loc(".motion-author summary:has-text('turn')").click();
  await loc(".motion-author details:has(summary:has-text('turn')) [name=param_ease]").selectOption("smooth");
  await save(() => loc("[data-save-motion]").click());
  const snapshot = await studio();
  const { script } = snapshot;
  assert.equal(script.video.length, 2);
  assert.equal(script.motionScenes[id].name, "Updated");
  assert.equal(script.motionScenes[id].camera.position[2], 5.2);
  assert.equal(script.motionScenes[id].objects.body.roughness, .26);
  assert.equal(script.motionScenes[id].steps.turn.ease, "smooth");
  assert.equal(script.video[0].variables.text_title, "局部文字");
  assert.equal(script.video[1].variables, undefined);
  assert.ok(script.video.every(c => c.source === source));
  script.settings = { fit: "contain", filter: "bilinear", retime: "sample", background: "#000000",
    guides: false, grid: false, quality: 1, sampleRate: 48000, channels: 2, ...script.settings,
    width: 640, height: 360, fps: 24, exportFps: 24, sourceLanguage: "zh-CN", languages: ["zh-CN", "en-US"],
    regions: { "en-US": { variables: { [script.video[0].id]: { text_title: "Radius of the torus knot" } } } } };
  script.motionScenes.math = { name: "Math", duration: 1, objects: {
    axes: { kind: "axes", x: [-5, 5], y: [-3, 3], unit: 112 },
    plot: { kind: "function", fn: "sin", domain: [-5, 5], unit: 112, color: "#ffd076" },
    vector: { kind: "vector", to: [2, 2], unit: 112 }, ring: { kind: "circle", radius: 112 },
    line: { kind: "plot", points: [[-2, 2], [-3, 1]], unit: 112 },
    matrix: { kind: "matrix", values: [[1, 0], [0, 1]], position: [-715, 0, 0] },
    cells: { kind: "array", values: [1, 2, 3], position: [0, 440, 0] },
  } };
  script.motionScenes.fft = { name: "FFT", duration: 1, objects: {
    data: { kind: "fft", samples: [1, 2, 3, 4, 0, 0, 0, 0], progress: 0 },
  }, steps: { step: { target: "data", at: 0, duration: .75, to: { progress: 1 } } } };
  script.motionScenes.solid = { name: "Solid", duration: 1, objects: {
    ball: { kind: "mesh", shape: "sphere", color: "#00ffaa" },
    light: { kind: "light", type: "ambient", intensity: 2, color: "#ffffff" },
  } };
  script.motionScenes.traces = { name: "Traces", duration: 1, camera: { position: [1, 2, 5] }, objects: {
    ray: { kind: "ray", origin: [-3, .2, 0], direction: [1, 0, 0],
      spheres: [{ center: [-1, 0, 0], radius: .5 }], progress: 0 },
    grid: { kind: "voxels", origin: [-1, .5, .3], direction: [1, .42, .8],
      size: [4, 4, 4], position: [0, -1, -1], scale: .5, progress: 0 },
  }, steps: { reflect: { target: "ray", at: 0, duration: 1, to: { progress: 1 } },
    walk: { target: "grid", at: 0, duration: 1, to: { progress: 1 } } } };
  await write(snapshot);
  await open();
  await asset.waitFor();
  const still = (name, time, variables) => page.evaluate(async ({ name, time, variables }) => {
    const { motionStill } = await import("/editor/narration/sources.ts");
    const canvas = await motionStill(name, "zh-CN", time, variables);
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let pixels = 0, title = 0, formula = 0, mesh = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 50 || Math.max(data[i], data[i + 1], data[i + 2]) < 120) continue;
      const y = Math.floor(i / 4 / canvas.width) / canvas.height;
      pixels++;
      if (y < .22) title++;
      if (y > .74) formula++;
      if (y > .26 && y < .74) mesh++;
    }
    return { pixels, title, formula, mesh, png: canvas.toDataURL() };
  }, { name, time, variables });
  const first = await still(source, .25);
  const capture = (name, frame) => writeFile(path.join(root, name + ".png"), Buffer.from(frame.png.split(",")[1], "base64"));
  await capture("spatial", first);
  assert.ok(first.mesh > 1000 && first.formula > 50 && first.title > 50, JSON.stringify({ ...first, png: "" }));
  assert.ok((await still(source, .75)).png !== first.png);
  assert.ok((await still(source, .25, { text_title: "Radius" })).png !== first.png);
  assert.ok((await still(source, .25)).png === first.png, "Seek or override leakage");
  const high = await page.evaluate(async () => {
    const { motionStill } = await import("/editor/narration/sources.ts");
    const target = { width: 3840, height: 2160, contain: true };
    const canvas = await motionStill("project/solid", "zh-CN", .1, {}, target);
    const ctx = canvas.getContext("2d");
    const gpu = await (await import("/plugins/three/src/core/index.ts")).prepareRenderer();
    return { width: canvas.width, height: canvas.height, green: ctx.getImageData(1920, 1080, 1, 1).data[1],
      alpha: ctx.getImageData(0, 0, 1, 1).data[3], gpuWidth: gpu.domElement.width, gpuHeight: gpu.domElement.height };
  });
  assert.deepEqual([high.width, high.height, high.gpuWidth, high.gpuHeight], [3840, 2160, 3840, 2160]);
  assert.ok(high.green > 120 && high.alpha === 0, JSON.stringify(high));
  assert.ok((await still("test.motion/test", .1)).pixels > 80);
  for (const name of ["math", "fft", "traces"]) {
    const frame = await still("project/" + name, .85);
    await capture(name, frame);
    assert.ok(frame.pixels > 1000, name + " is blank");
    if (name !== "math") assert.ok(frame.png !== (await still("project/" + name, .05)).png);
  }
  const lock = async locked => api("track-lock?project=footage&locale=zh-CN", {
    revision: (await studio()).revision, lane: 0, kind: "video", locked,
  });
  await lock(true);
  const altered = await studio();
  altered.script.motionScenes[id].objects.title.text = "Changed";
  await assert.rejects(write(altered), /423.*locked track/);
  await lock(false);
  await selection({ "scenotion.three": false });
  const disabled = await studio();
  assert.ok(disabled.plugins.missing.includes("scenotion.three"));
  assert.deepEqual(disabled.script.motionScenes[id], script.motionScenes[id]);
  await assert.rejects(api("render?project=footage", { draft: true }), /scenotion.three/);
  requests.length = 0;
  await open();
  await loc('[data-source="project/math"]').waitFor();
  assert.equal(await asset.count(), 0);
  assert.ok((await still("project/math", .12)).pixels > 1000);
  await loc('[data-edit-motion="project/fft"]').click();
  await loc(".motion-author details summary").first().click();
  const samples = loc("[name=param_samples]");
  await samples.fill("[1,2,3]");
  await samples.press("Tab");
  await loc(".motion-author [role=alert]").waitFor();
  await samples.fill("[1,0,0,-1]");
  await samples.press("Tab");
  await save(() => loc("[data-save-motion]").click());
  assert.deepEqual((await studio()).script.motionScenes.fft.objects.data.samples, [1, 0, 0, -1]);
  await loc("[data-new-motion]").click();
  await loc("[name=motionLines]").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(!requests.some(s => s.includes("/plugins/three/src/core/")));
  await selection({ "scenotion.math": false });
  requests.length = 0;
  await open();
  await loc('[data-source="project/solid"]').waitFor();
  assert.equal(await asset.count(), 0);
  assert.ok((await still("project/solid", .1)).mesh > 1000);
  assert.ok(!requests.some(s => s.includes("/plugins/math/src/core/")));
  // Directly authored ThreeStage nodes also need to wait for the first asynchronous frame.
  await page.evaluate(async () => (await import("/plugins/three/src/core/index.ts")).releaseRenderer());
  assert.ok((await still("project/solid", .1)).mesh > 1000);
  await selection({ "scenotion.three": true });
  await open();
  await asset.waitFor();
  const job = await api("render?project=footage", { draft: true });
  for (let i = 0; i < 180 && !["done", "error"].includes(job.status); i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    Object.assign(job, await api("job?id=" + job.id));
  }
  assert.equal(job.status, "done", job.error);
  const rgbAt = language => execFileSync(ffmpeg.path, ["-v", "error", "-ss", "0.25", "-i",
    job.files.find(f => f.includes("-" + language + "-") && f.endsWith(".mp4")),
    "-frames:v", "1", "-vf", "scale=320:180", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { windowsHide: true });
  const rgb = rgbAt("zh-CN"), en = rgbAt("en-US");
  assert.ok(rgb.some((n, i) => i % 3 === 1 && n > 140 && rgb[i - 1] < 100), "Missing rendered mesh");
  const title = data => data.subarray(0, 320 * 40 * 3).filter(n => n > 125).length;
  assert.ok(title(en) > title(rgb) * 1.4, "Missing localized title");
  // Also exercise Three.js's automatic fallback when the browser exposes no usable adapter.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "gpu", { value: { requestAdapter: async () => null } });
  });
  await open();
  await asset.waitFor();
  const fallback = await still(source, .25);
  assert.equal(await page.evaluate(async () => (await import("/plugins/three/src/core/index.ts")).rendererBackend()), "WebGL 2");
  assert.ok(fallback.mesh > 1000 && fallback.formula > 50 && fallback.title > 50, "Incomplete fallback frame");
  await capture("fallback", fallback);
  assert.ok((await still("project/traces", .85)).pixels > 1000);
  assert.equal((await still(source, .25)).png === fallback.png, true);
  // Adjacent instances of the same scene should show their own language and variable values.
  async function checkPosters(language) {
    await page.goto(origin + "/src/projects/seed-geometry?locale=" + language);
    await loc(".preview canvas").first().waitFor();
    await loc(".appbar .export").click();
    const strip = loc(".dl-film");
    const cells = strip.locator("button").filter({ has: loc("small span").filter({ hasText: /^V1$/ }) });
    await cells.nth(23).waitFor({ state: "attached" });
    assert.equal(await cells.count(), 24);
    assert.match(await cells.first().innerText(), /花盘里的路/);
    const ready = '[data-motion-poster="ready"] img';
    const first = [];
    for (const i of [16,17,18]) {
      await cells.nth(i).scrollIntoViewIfNeeded();
      const image = cells.nth(i).locator(ready);
      await image.waitFor();
      first.push(await image.evaluate(async el => {
        await el.decode();
        if (el.naturalWidth > 256 || el.naturalHeight > 256) throw Error("Oversized poster");
        return el.src;
      }));
    }
    assert.equal(new Set(first).size, 3);
    await strip.screenshot({ path: path.join(root, "posters-" + language + ".png") });
    await cells.nth(22).scrollIntoViewIfNeeded();
    await cells.nth(22).locator(ready).waitFor();
    await cells.nth(16).scrollIntoViewIfNeeded();
    assert.equal(await cells.nth(16).locator(ready).getAttribute("src"), first[0]);
    return first[0];
  }
  assert.notEqual(await checkPosters("zh-CN"), await checkPosters("en-US"));
  assert.deepEqual(errors, []);
  console.log("Shared scenes, controls, 3D, math, seeks, locks, disabled plugins and video export passed");
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(root, "failure.png") }).catch(() => {});
    console.error(await page.locator(".notice, .motion-author [role=alert]").allTextContents());
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
