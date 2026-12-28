import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { startTestServer, testDirectory, setPageTimeouts } from "../testServer.mjs";

const root = await testDirectory("seed");
const { server, origin } = await startTestServer(root, 5711);
let browser;
try {
  browser = await chromium.launch(
    process.env.SCENOTION_BROWSER
      ? { executablePath: process.env.SCENOTION_BROWSER }
      : { channel: process.platform === "win32" ? "msedge" : "chrome" },
  );
  const page = await browser.newPage({ viewport: { width: 1680, height: 980 } });
  setPageTimeouts(page, 30000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const answer = await fetch(origin + "/__scenotion/narration/library", {
    method: "POST",
    headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify({ action: "tutorial" }),
  });
  if (!answer.ok) throw Error(await answer.text());
  const original = await answer.json();
  await page.goto(origin + "/?ui=zh-CN");
  await page.locator(".lib-tile").filter({ hasText: "Seed Geometry" }).locator(".lib-more").click();
  await page.getByText("从内置示例新建副本", { exact: true }).click();
  await page.waitForURL("**/src/projects/seed-geometry?**");
  const id = new URL(page.url()).searchParams.get("library");
  assert.ok(id && id !== original.id);
  const { tracks } = await (await fetch(origin + "/__scenotion/narration/studio?project=" + id)).json();
  const motions = tracks["zh-CN"].video.filter((item) => item.clip.source === "Phyllotaxis");
  assert.ok(motions.length > 2);
  const bar = page.locator(".preview-seek");
  const play = page.locator(".transport .play");
  const fps = page.locator(".viewer-scale .preview-fps");
  const canvas = page.locator(".preview .screen canvas").first();
  await canvas.waitFor();
  assert.deepEqual(await canvas.evaluate((el) => [el.width, el.height]), [1920, 1080]);
  // Exclude captions so subtitle changes cannot mask a stalled source.
  const sample = (screen = canvas) =>
    screen.evaluate((el) => {
      const target = document.createElement("canvas");
      target.width = 160;
      target.height = 72;
      const ctx = target.getContext("2d");
      ctx.drawImage(el, 0, 0, el.width, el.height * 0.8, 0, 0, 160, 72);
      return Array.from(ctx.getImageData(0, 0, 160, 72).data);
    });
  const difference = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  async function seek(seconds) {
    const frame = Math.round(seconds * 30);
    await bar.evaluate((el, at) => {
      el.value = String(at);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, frame);
    await page.waitForFunction((at) => {
      const time = document.querySelector(".clock b")?.textContent?.split(":").map(Number);
      return time?.length === 4 && ((time[0] * 60 + time[1]) * 60 + time[2]) * 30 + time[3] === at;
    }, frame);
    return sample();
  }
  // Browser playback must not populate the frame-accurate seek cache.
  await seek(1);
  assert.equal(await fps.textContent(), "30 fps");
  const normalColor = await fps.evaluate((el) => getComputedStyle(el).color);
  const movie = tracks["zh-CN"].video[0].clip.source;
  const nativeFrame = (request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith("/frames") && url.searchParams.get("file") === movie && url.searchParams.get("wide") === "1"
    );
  };
  const requests = [];
  const record = (request) => {
    if (nativeFrame(request)) requests.push(request);
  };
  page.on("request", record);
  await play.click();
  await page.waitForFunction(() => Number(document.querySelector(".preview-seek").value) >= 3 * 30);
  const reading = await fps.evaluate((el) => ({
    rate: parseFloat(el.textContent),
    low: el.dataset.low,
    color: getComputedStyle(el).color,
  }));
  assert.ok(reading.rate >= 0 && reading.rate <= 30);
  assert.equal(reading.low, String(reading.rate < 30));
  assert.equal(reading.color !== normalColor, reading.rate < 30);
  page.off("request", record);
  assert.equal(requests.length, 0, "Continuous SDR playback requested raw frames");
  await Promise.all([page.waitForRequest(nativeFrame), play.click()]);
  assert.equal(await fps.textContent(), "30 fps");
  assert.equal(await fps.evaluate((el) => getComputedStyle(el).color), normalColor);
  const paused = await seek(2);
  await seek(7);
  assert.ok(difference(paused, await seek(2)) < 0.1, "Backward seek reused an approximate frame");
  const firstFrames = [];
  for (const { start } of motions) {
    const first = await seek(start + 0.5);
    const later = await seek(start + 6);
    assert.ok(difference(first, later) > 0.2, "Stalled at " + start);
    firstFrames.push(first);
  }
  assert.ok(difference(firstFrames[0], await seek(motions[0].start + 0.5)) < 0.1, "Unstable backward seek");
  assert.ok(difference(firstFrames.at(-2), firstFrames.at(-3)) > 0.2, "Reused shot variables");
  await seek(161.6);
  await play.click();
  await page.waitForFunction(() => Number(document.querySelector(".preview-seek").value) >= 162.4 * 30);
  const before = await sample();
  await page.waitForFunction(() => Number(document.querySelector(".preview-seek").value) >= 164.5 * 30);
  await play.click();
  assert.ok(difference(before, await sample()) > 0.2);
  const tab = (name) => page.getByRole("tab", { name, exact: true }).click();
  await seek(4);
  await tab("调色");
  await page.locator('.cg-strip button[data-clip="view-0"]').click();
  await page.locator('.cg-chain button[name="node-2"]').waitFor();
  const monitor = page.locator(".cg-screen .screen canvas").first();
  const graded = await sample(monitor);
  const bypass = page.locator('.cg-page button[name="bypass"]');
  await bypass.click();
  const until = async (test) => {
    const deadline = Date.now() + 15000;
    while (!(await test())) {
      assert.ok(Date.now() < deadline, "No expected color change on the monitor");
      await page.waitForTimeout(80);
    }
  };
  await until(async () => difference(graded, await sample(monitor)) > 1);
  await bypass.click();
  await until(async () => difference(graded, await sample(monitor)) < 0.1);
  await tab("脚本");
  await page.locator(".sb-row-cover").first().waitFor();
  assert.equal(await page.locator(".sb-row-cover").count(), 24);
  await page.locator(".sb-row-cover").evaluateAll((images) =>
    Promise.all(
      images.map((img) => {
        img.loading = "eager";
        return img.decode();
      }),
    ),
  );
  assert.deepEqual(errors, []);
  console.log("Fresh sample, motion playback, backward seek, grading bypass and all 24 boards passed");
} finally {
  await browser?.close();
  await server.close();
}
