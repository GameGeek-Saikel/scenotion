import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { session } from "../sample/session.mjs";

// Only this test process intercepts canvas encoding. Production has no fault switch.
const launch = chromium.launch.bind(chromium);
const workspaceRequests = new Set();
let failures = 0;
let reload = false;
chromium.launch = async options => {
  const browser = await launch(options);
  const open = browser.newPage.bind(browser);
  browser.newPage = async options => {
    const page = await open(options);
    page.on("request", request => {
      const name = new URL(request.url()).pathname;
      if (/\/editor\/(shell\.ts|workspace\/Workspace\.tsx)$/.test(name)) workspaceRequests.add(name);
    });
    if (failures > 0) {
      failures--;
      await page.addInitScript(({ delta, reload }) => {
        let remaining = 3;
        if (delta) {
          const read = CanvasRenderingContext2D.prototype.getImageData;
          CanvasRenderingContext2D.prototype.getImageData = function(...args) {
            const data = read.call(this, ...args);
            if (this.canvas.width === 960 && args[2] === 960 && --remaining === 0)
              this.isContextLost = () => true;
            return data;
          };
          return;
        }
        const encode = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function(callback, type, ...rest) {
          if (type === "image/png" && this.width === 960 && --remaining === 0) {
            if (reload) location.reload();
            else queueMicrotask(() => callback(null));
            return;
          }
          return encode.call(this, callback, type, ...rest);
        };
      }, { delta: process.env.SCENOTION_RENDER_RGBA === "1", reload });
    }
    return page;
  };
  return browser;
};
try {
  await session(async call => {
    const project = "seed-geometry";
    let { revision } = await call("project_context", { project });
    const still = await call("review_media", { project, source: { kind: "timeline", locale: "zh-CN", revision, scopes: true },
      output: "frames", height: 180, times: [73, 1, 73] });
    assert.deepEqual(still.frames[0], still.frames[2]);
    assert.equal(still.frames[1].scopes.histogram.reduce((sum, n) => sum + n), 320 * 180);
    // The sample includes footage outside this cut. Force the graphics-only path
    // in this disposable copy so the PNG and RGBA fault hooks actually fire.
    const { script } = await call("read_project", { project });
    const edits = script.video.filter(c => c.source.endsWith(".mp4")).map(c => ({
      op: "update", collection: "video", id: c.id, value: { source: "Phyllotaxis", in: 0, out: c.out - c.in },
    }));
    if (edits.length) revision = (await call("edit_timeline", { project, revision, edits, preview: false })).revision;
    async function run(interruptions) {
      failures = interruptions;
      const { id } = await call("render_video", {
        project, revision, language: "zh-CN", name: "Resume-" + interruptions, draft: false,
        range: { start: 73, end: 73.5 }, encoding: { scale: .25, fps: 24, encoder: "cpu", audio: false,
          covers: false, sidecar: "off", burn: true },
      });
      for (let i = 0; i < 600; i++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        const job = await call("render_status", { id });
        if (!["error","done"].includes(job.status)) continue;
        assert.equal(job.recoveries, Math.min(interruptions, 2), job.error ?? JSON.stringify(job.renderStats));
        if (interruptions > 2) {
          assert.equal(job.status, "error");
          assert.match(job.error, /lost its canvas/);
          assert.equal(job.files.length, 0);
          return;
        }
        assert.equal(job.status, "done", job.error);
        assert.equal(job.files.length, 1);
        assert.equal(job.renderStats.frames, 12);
        assert.equal(job.renderStats.secondsLeft, 0);
        assert.ok(job.renderStats.fps > 0);
        if (process.env.SCENOTION_RENDER_RGBA === "1")
          assert.ok(job.renderStats.bytesPerFrame < 960 * 540 * 4);
        assert.equal(job.time, 73 + 11 / 24);
        return createHash("sha256").update(await readFile(job.files[0])).digest("hex");
      }
      throw Error("Recovery test timeout");
    }
    process.env.SCENOTION_RENDER_RGBA = "0";
    process.env.SCENOTION_RENDER_STAGE = "1";
    const continuous = await run(0);
    delete process.env.SCENOTION_RENDER_STAGE;
    assert.equal(await run(2), continuous);
    reload = true;
    assert.equal(await run(1), continuous);
    reload = false;
    process.env.SCENOTION_RENDER_RGBA = "1";
    assert.equal(await run(2), continuous);
    await run(3);
    assert.deepEqual([...workspaceRequests], [], "Background rendering loaded the interactive workspace");
    console.log("Identical 12-frame cut across Motion Canvas, PNG and sparse RGBA export after two canvas losses or a document reload. A third failure published no files.", continuous);
  }, "recovery-" + Date.now());
} finally {
  chromium.launch = launch;
}
