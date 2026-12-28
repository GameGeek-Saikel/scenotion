import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { startTestServer, testDirectory } from "./testServer.mjs";

// Compare transports on the same revision, GPU and source times. No edits or exports.
const root = await testDirectory("native-speed");
const { server, origin } = await startTestServer(root, 5731);
const project = "seed-geometry";
const url = origin + "/src/projects/" + project;
let browser;
try {
  const { bindNativeBitmaps } = await server.ssrLoadModule("/server/nativeBitmaps.ts");
  const state = await (await fetch(origin + "/__scenotion/narration/studio?project=" + project)).json();
  const bundle = await build({
    entryPoints: ["editor/narration/nativeBitmaps.ts"],
    write: false,
    bundle: true,
    format: "iife",
    globalName: "bridge",
    target: "es2022",
  });
  browser = await chromium.launch({
    chromiumSandbox: true,
    ...(process.env.SCENOTION_BROWSER
      ? { executablePath: process.env.SCENOTION_BROWSER }
      : { channel: process.platform === "win32" ? "msedge" : "chrome" }),
  });
  const page = await browser.newPage();
  const children = [];
  page.on("popup", (child) => children.push(child));
  page.on("console", (event) => {
    if (event.text().includes("Falling back")) console.error(event.text());
  });
  await page.route(url, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await bindNativeBitmaps(page, url);
  await page.goto(url);
  await page.evaluate(bundle.outputFiles[0].text + ";window.transport=bridge;void 0");
  // Release the headless graphics contexts before testing the interactive path.
  for (const mode of ["bitmap", "png", "live"]) {
    if (mode === "png") await Promise.all(children.filter(child=>!child.isClosed()).map(child=>child.close()));
    for (const name of mode === "live" ? ["relief", "orbit"] : ["relief", "orbit", "front"]) {
      const request = {
        revision: state.revision,
        source: "project/" + name,
        locale: "zh-CN",
        fps: 30,
        width: 1920,
        height: 1080,
        variables: {},
      };
      const stats = await page.evaluate(
        async ({ mode, request }) => {
          const endpoint = "/__scenotion/narration/native-frame?project=seed-geometry";
          const canvas = document.createElement("canvas");
          canvas.width = request.width;
          canvas.height = request.height;
          const ctx = canvas.getContext("2d");
          let transport = mode;
          const draw = async (i) => {
            const args = { ...request, seconds: 3 + i / 30 };
            let image;
            if (mode === "bitmap") image = await window.transport.nativeBitmap(args);
            else if (mode === "live") {
              image = await window.transport.nativePreview(
                endpoint,
                JSON.stringify(args),
                request.width,
                request.height,
              );
              if (image instanceof ImageBitmap) transport = "png-fallback";
            } else {
              const response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(args),
              });
              if (!response.ok) throw Error(await response.text());
              image = await createImageBitmap(await response.blob());
            }
            if (!image) throw Error("No " + mode + " frame");
            ctx.reset();
            ctx.drawImage(image, 0, 0);
            image.close();
          };
          const start = performance.now();
          await draw(0);
          const first = canvas.toDataURL();
          const warm = performance.now();
          const count = 12;
          for (let i = 1; i <= count; i++) await draw(i);
          // Synchronize the last GPU draw before stopping the clock.
          ctx.getImageData(0, 0, 1, 1);
          const ms = (performance.now() - warm) / count;
          return {
            transport,
            firstMs: Math.round(warm - start),
            ms: +ms.toFixed(2),
            changed: first !== canvas.toDataURL(),
          };
        },
        { mode, request },
      );
      assert.ok(stats.changed);
      if (mode === "bitmap") {
        const child = children.at(-1);
        const details = await child.evaluate(async () => {
          const { backend, adapter, bitmap } = await globalThis.drawNative(90, true);
          bitmap.close();
          return {
            backend,
            adapter,
            secure: isSecureContext,
            offline: !navigator.onLine,
            isolated: !opener && origin === "null",
          };
        });
        assert.ok(details.secure && details.offline && details.isolated);
        if (process.env.SCENOTION_EXPECT_WEBGPU && name !== "front") assert.equal(details.backend, "WebGPU");
        Object.assign(stats, details);
      }
      console.log(name, JSON.stringify(stats));
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
