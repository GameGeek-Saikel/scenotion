import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const server = await createServer({
  configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, watch: null },
});
let browser;
try {
  const { PixelUnpacker } = await server.ssrLoadModule("/server/pixelDelta.ts");
  const { videoFilter } = await server.ssrLoadModule("/server/encoderArgs.ts");
  const { ffmpeg } = await server.ssrLoadModule("/server/media.ts");
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { deferredGraphics } from "./editor/narration/gpuGraphics";
      export { nativeBitmap, trimNativeBitmaps } from "./editor/narration/nativeBitmaps";
      export { renderGrade, releaseGradeSurfaces } from "./plugins/color/src/grading";
      export { openGpuYuv } from "./editor/narration/gpuYuv";
      export { pipeline, ppmBytes } from "./plugins/color/src/managedColor";
    ` },
    bundle: true, write: false, globalName: "testYuv", loader: { ".frag": "text" },
    plugins: [{ name: "no-api", setup(build) {
      build.onResolve({ filter: /api$/ }, () => ({ path: "api", external: true }));
    } }],
  });
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  const page = await browser.newPage();
  page.on("console", message => {
    if (message.type() === "error" || /WGSL|ShaderModule/.test(message.text())) console.error(message.text());
  });
  await page.route("http://localhost/", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }));
  await page.goto("http://localhost/");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  // Keep the source window while a frame is in flight. No drain is needed within a shot.
  const lifecycle = await page.evaluate(async () => {
    const events = [];
    window.__nativeOpen = async id => {
      const port = window.__takeNativePort(id);
      port.onmessage = async () => {
        const canvas = new OffscreenCanvas(4, 4);
        canvas.getContext("2d").fillRect(0, 0, 4, 4);
        const bitmap = canvas.transferToImageBitmap();
        port.postMessage({ bitmap }, [bitmap]);
        port.close();
      };
    };
    window.__nativeClose = async () => { events.push("close"); };
    const image = await testYuv.nativeBitmap({ source: "motion", seconds: 0, fps: 60, width: 4, height: 4 });
    image.close();
    const drain = async () => { await Promise.resolve(); events.push("drained"); };
    await testYuv.trimNativeBitmaps(new Set(["motion"]), drain);
    events.push("cut");
    await testYuv.trimNativeBitmaps(new Set(["footage"]), drain);
    return events;
  });
  assert.deepEqual(lifecycle, ["cut", "drained", "close"]);
  // Both right and bottom workgroups have inactive lanes after the shared filter.
  const width = 344, height = 138, area = width * height, size = area * 1.5;
  const results = await page.evaluate(async ({ width, height }) => {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || adapter.info?.isFallbackAdapter) return;
    const { pipeline, ppmBytes, openGpuYuv } = testYuv;
    const ctx = pipeline().context(Object.assign(document.createElement("canvas"), { width, height }));
    const thumbnail = document.createElement("canvas");
    const packer = await openGpuYuv(width, height);
    const frame = ctx.createImageData(width, height, { pixelFormat: "rgba-float16" });
    const set = (x, y, rgb) => frame.data.set([...rgb, 1], (y * width + x) * 4);
    const bars = [[1, 1, 1], [1, 1, 0], [0, 1, 1], [0, 1, 0], [1, 0, 1], [1, 0, 0], [0, 0, 1], [0, 0, 0]];
    function base64(bytes) {
      let s = "";
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s);
    }
    const output = [], pending = [];
    async function drain() {
      const { index, reference, read } = pending.shift();
      const { pixels, preview } = await read();
      if (!(pixels instanceof Blob)) throw Error("Expected YUV packet");
      if (index === 20 && !preview?.startsWith("data:image/jpeg;base64,")) throw Error("Missing thumbnail");
      output.push({ index, reference, pixels });
    }
    try {
      for (const index of [20, 21, 22, 23, 24, 25, 26, 29, 30]) {
        if (index === 20 || index === 24) {
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const u = x / (width - 1), v = y / (height - 1);
            set(x, y, index === 20 ? bars[Math.floor(x * 8 / width)] : [u, v, 1.1 - u * v * 1.2]);
          }
        }
        // Saturated changes straddle workgroup boundaries and touch the outer halo.
        if (index === 22 || index === 26) {
          for (const x of [0, 63, 64, width - 1]) for (const y of [0, 7, 8, height - 1])
            set(x, y, x % 2 ? [1, 0, 0] : [0, 0, 1]);
        }
        ctx.putImageData(frame, 0, 0);
        const reference = base64(ppmBytes(ctx, true));
        const read = packer.submit(ctx.canvas, index, index === 20 ? thumbnail : undefined);
        pending.push({ index, reference, read });
        if (pending.length === packer.depth) await drain();
      }
      while (pending.length) await drain();
    } finally {
      packer.close();
    }
    // Blob snapshots must survive reuse of both the GPU mappings and delta scratch.
    return Promise.all(output.map(async ({ pixels, ...row }) => ({
      ...row, packet: base64(new Uint8Array(await pixels.arrayBuffer())),
    })));
  }, { width, height });
  if (!results) {
    console.log("No hardware WebGPU adapter. Skipping YUV conversion.");
  } else {
    const graphicsResults = await page.evaluate(async ({ width, height }) => {
      const { openGpuYuv, deferredGraphics, pipeline, renderGrade, releaseGradeSurfaces } = testYuv;
      const canvas = () => Object.assign(document.createElement("canvas"), { width, height });
      const source = canvas().getContext("2d");
      const reference = pipeline().context(canvas());
      const scratch = pipeline().context(canvas());
      const gpu = await openGpuYuv(width, height);
      const lazy = deferredGraphics(gpu);
      if (lazy.current) throw Error("Unexpected startup graphics pipeline");
      const layers = await lazy.open();
      if (!layers || lazy.current !== layers || await lazy.open() !== layers)
        throw Error("Expected a reusable graphics pipeline");
      const grade = [{ exposure: -.17, saturation: 88, temperature: 3, highlights: -7, contrast: 1.04, mix: 80 }];
      const stats = [];
      try {
        let draws = 0;
        for (const index of [0, 1, 2]) {
          const top = index === 2 ? 7 : 85;
          reference.reset();
          reference.fillStyle = "#203050";
          reference.fillRect(0, 0, width, height);
          layers.begin("#203050");
          source.reset();
          source.fillStyle = "#e06320";
          source.fillRect(6, 3, width - 26, height - 6);
          source.fillStyle = "rgba(100, 50, 200, .58)";
          source.fillRect(0, 12, width, 35);
          scratch.reset();
          scratch.drawImage(source.canvas, 0, 0);
          await renderGrade(scratch, "test", "layer", grade, "srgb");
          reference.drawImage(scratch.canvas, 0, 0);
          releaseGradeSurfaces();
          const bitmap = await createImageBitmap(source.canvas);
          layers.add(bitmap, 100, grade);
          bitmap.close();
          source.reset();
          source.fillStyle = "rgba(60,200,180,.67)";
          source.fillRect(40 + index * 16, 0, 32, height);
          layers.add(source.canvas, 60);
          reference.globalAlpha = .6;
          reference.drawImage(source.canvas, 0, 0);
          reference.globalAlpha = 1;
          scratch.reset();
          const strip = ctx => {
            ctx.fillStyle = "rgba(255,255,255,.8)";
            ctx.fillRect(30, top + 2, 264, 18);
          };
          strip(reference);
          layers.caption(String(top), scratch.canvas, () => {
            draws++;
            strip(scratch);
            return { top, height: 24 };
          });
          // Nonconsecutive indices force independent full packets.
          const read = gpu.submit(scratch.canvas, index * 4, undefined, true);
          const original = gpu.submit(reference.canvas, index * 4 + 2);
          const a = new Uint8Array(await (await read()).pixels.arrayBuffer());
          const b = new Uint8Array(await (await original()).pixels.arrayBuffer());
          let peak = 0, sum = 0;
          for (let i = 0; i < a.length; i++) {
            const delta = Math.abs(a[i] - b[i]);
            peak = Math.max(peak, delta);
            sum += delta * delta;
          }
          stats.push({ peak, rms: Math.sqrt(sum / a.length), draws });
        }
        return stats;
      } finally { gpu.close(); }
    }, { width, height });
    console.log("WebGPU graphics vs float canvas", graphicsResults);
    assert.deepEqual(graphicsResults.map(row => row.draws), [1, 1, 2]);
    for (const { peak, rms } of graphicsResults) assert.ok(peak <= 2 && rms < .5);
    const filter = videoFilter({ codec: "av1", scale: 1, managedOutput: { space: "srgb", range: "sdr" } });
    const reference = execFileSync(ffmpeg, ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb48be",
      "-s", width + "x" + height, "-i", "pipe:0", "-vf", filter, "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"], {
      input: Buffer.concat(results.map(row => Buffer.from(row.reference, "base64"))),
      maxBuffer: size * results.length * 2, windowsHide: true,
    });
    assert.equal(reference.length, size * results.length);
    const unpacker = new PixelUnpacker({ width, height }, 1.5);
    const planes = ["Y", "U", "V"].map(name => ({ name, square: 0, peak: 0, count: 0 }));
    let previous;
    for (const [i, { index, packet }] of results.entries()) {
      const data = Buffer.from(packet, "base64");
      const pixels = unpacker.decode(data, index);
      assert.equal(pixels.length, size);
      if ([20, 24, 29].includes(index)) assert.equal(data.length, size);
      if ([21, 23, 25, 30].includes(index)) {
        assert.equal(data.length, 4);
        assert.ok(pixels.equals(previous));
      }
      if ([22, 26].includes(index)) assert.ok(data.length > 4 && data.length < size / 8);
      if (index === 29) assert.ok(pixels.equals(previous), "Sparse edits must match a fresh full frame");
      previous = Buffer.from(pixels);
      for (let j = 0; j < size; j++) {
        const plane = planes[j < area ? 0 : j < area * 1.25 ? 1 : 2];
        const error = Math.abs(pixels[j] - reference[i * size + j]);
        plane.peak = Math.max(plane.peak, error);
        plane.square += error * error;
        plane.count++;
      }
    }
    const stats = planes.map(({ name, peak, square, count }) => ({
      name, peak, psnr: 10 * Math.log10(255 ** 2 * count / square),
    }));
    console.log("WebGPU YUV420P vs FFmpeg RGB48 conversion", stats);
    for (const { name, peak, psnr } of stats) {
      assert.ok(psnr >= (name === "Y" ? 48 : 45), name + " PSNR " + psnr);
      assert.ok(peak <= (name === "Y" ? 2 : 16), name + " peak " + peak);
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
