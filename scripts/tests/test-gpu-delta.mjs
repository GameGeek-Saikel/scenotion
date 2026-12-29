import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const server = await createServer({
  configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, watch: null },
});
let browser;
try {
  const { PixelUnpacker } = await server.ssrLoadModule("/server/pixelDelta.ts");
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { openGpuPpm, outputPacker } from "./plugins/color/src/gpuPpm";
      export { pipeline, ppmBytes } from "./plugins/color/src/managedColor";
    ` },
    bundle: true, write: false, globalName: "testDelta", loader: { ".frag": "text" },
    plugins: [{ name: "no-api", setup(build) {
      build.onResolve({ filter: /api$/ }, () => ({ path: "api", external: true }));
    } }],
  });
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  const page = await browser.newPage();
  await page.route("http://localhost/", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }));
  await page.goto("http://localhost/");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  // A partial final tile, more than 256 tiles and changes at lanes 0 and 31.
  const width = 322, height = 73, size = width * height * 6;
  const results = await page.evaluate(async ({ width, height }) => {
    const { pipeline, ppmBytes, openGpuPpm, outputPacker } = testDelta;
    const surface = w => pipeline().context(Object.assign(document.createElement("canvas"), { width: w, height }));
    const odd = surface(65);
    const fallback = await outputPacker()(odd, 0);
    if (fallback.packet || fallback.readback || fallback.pixels.length !== 65 * height * 6)
      throw Error("Unexpected CPU fallback");
    const ctx = surface(width);
    const gpu = await openGpuPpm(width, height);
    if (!gpu) return;
    function base64(bytes) {
      let s = "";
      for (let i = 0; i < bytes.length; i += 8192)
        s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s);
    }
    const frame = ctx.createImageData(width, height, { pixelFormat: "rgba-float16" });
    const bits = new Uint16Array(frame.data.buffer);
    for (let i = 0; i < bits.length; i += 4) {
      bits[i] = (i / 4) % 0x3c01;
      bits[i + 1] = 0x3c00 - bits[i];
      bits[i + 2] = 0x3800;
      bits[i + 3] = 0x3c00;
    }
    const output = [];
    let submissions = 0;
    try {
      for (const index of [20, 21, 22, 23, 24, 27, 28, 29, 30, 31, 32, 33, 34, 35]) {
        if (index === 22) {
          for (const x of [0, 63, 64, width - 1, width * height - 1]) bits[x * 4 + 1] = 0x36ab;
        }
        if (index === 23) for (let i = 2; i < bits.length; i += 4) bits[i] = 0x3777;
        if (index === 24) for (let y = 0; y < height; y++) bits[(width * y + y * 3) * 4] = 0x3888;
        // Reuse a predicted prefix, switch to dense output and resume sparse reads.
        if (index === 29 || index === 30) bits[8] = index === 29 ? 0x3555 : 0x3666;
        if (index >= 31 && index <= 33) for (let i = 2; i < bits.length; i += 4) bits[i] = 0x3500 + index;
        ctx.putImageData(frame, 0, 0);
        gpu.upload(ctx.canvas);
        const { pixels, packet, readback, readbackBytes } = index === 20 || index === 22 || index === 24 || index === 31
          ? await gpu.packTexture(index)
          : await gpu.packBlob(index, gpu.device.createCommandEncoder(), () => submissions++);
        if (!packet || readback !== "webgpu") throw Error("GPU packet missing");
        output.push({ index, readbackBytes, pixels, expected: base64(ppmBytes(ctx, true)) });
      }
    } finally {
      gpu.close();
    }
    if (submissions !== output.length - 4) throw Error("Unexpected source upload boundary");
    const pack = outputPacker();
    const full = await pack(ctx, 0);
    const same = await pack(ctx, 1);
    if (!full.packet || !(full.pixels instanceof Blob) || full.pixels.size !== width * height * 6)
      throw Error("Canvas path did not snapshot a complete frame");
    if (!same.packet || !(same.pixels instanceof Blob) || same.pixels.size !== 4)
      throw Error("Canvas path did not emit a sparse packet");
    const plain = await pack(ctx);
    const expected = base64(ppmBytes(ctx, true));
    if (!(plain.pixels instanceof Uint8Array) || base64(plain.pixels) !== expected)
      throw Error("Canvas path changed the unnumbered RGB48 frame");
    output.push({ ...full, index: 0, expected }, { ...same, index: 1, expected });
    // The queue can hold a Blob after the next draw has reused its mapped buffer,
    // or even after the final frame has closed the device.
    return Promise.all(output.map(async ({ pixels, ...item }) => ({
      ...item, data: base64(pixels instanceof Blob ? new Uint8Array(await pixels.arrayBuffer()) : pixels),
    })));
  }, { width, height });
  if (results) {
    const unpacker = new PixelUnpacker({ width, height }, 6);
    for (const { index, data, expected, readbackBytes } of results) {
      const packet = Buffer.from(data, "base64");
      assert.ok(unpacker.decode(packet, index).equals(Buffer.from(expected, "base64")), "RGB48 mismatch on " + index);
      if ([20, 23, 27, 31, 32, 33].includes(index)) assert.equal(packet.length, size);
      if ([21, 28, 35].includes(index)) assert.equal(readbackBytes, 4);
      if ([22, 24, 29, 30].includes(index)) assert.ok(readbackBytes < size / 8);
      if ([22, 29].includes(index)) assert.equal(readbackBytes, packet.length, "GPU prefix was read twice");
    }
    console.log("WebGPU packets match RGB48 byte for byte, including dense changes and seeks.");
  } else console.log("CPU fallback verified. No hardware WebGPU adapter.");
} finally {
  await browser?.close();
  await server.close();
}
