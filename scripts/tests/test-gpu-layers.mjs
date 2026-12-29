import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("gpu-layers");
const { server, origin, port } = await startTestServer(root, 5943);
const width = 640, height = 360, fps = 30, count = 16;
const first = 2, last = 12;
const base = origin + "/__scenotion/narration/";
const studio = base + "studio?project=footage";
const size = width * height * 6;
let browser;
try {
  const { ffmpeg } = await server.ssrLoadModule("/server/media.ts");
  const { openRenderBrowser } = await server.ssrLoadModule("/server/render.ts");
  const { renderPage, renderUrl } = await server.ssrLoadModule("/server/renderFrames.ts");
  const { PixelUnpacker } = await server.ssrLoadModule("/server/pixelDelta.ts");
  const { defaultManagement } = await server.ssrLoadModule("/src/narration/colorSpaces.ts");
  // Vite loads the HTTP middleware separately from the test's frame registry.
  const { receiveFrame } = await server.ssrLoadModule("/server/frameTransport.ts");
  server.middlewares.stack.unshift({
    route: "/__scenotion/narration/frame",
    handle(req, res) {
      receiveFrame(req).then(() => res.end(), error => res.writeHead(409).end(error.message));
    },
  });

  async function createSource(name, filters) {
    const file = path.join(root, name + ".mp4");
    execFileSync(ffmpeg, [
      "-nostdin", "-v", "error", "-f", "lavfi",
      "-i", "testsrc2=size=" + width + "x" + height + ":rate=" + fps + "," + filters,
      "-frames:v", "30", "-c:v", "libx264", "-crf", "12", "-preset", "veryfast", file,
    ], { windowsHide: true, timeout: 60000 });
    const result = await fetch(base + "footage?project=footage&name=" + name + ".mp4", {
      method: "POST", body: await readFile(file),
    });
    if (!result.ok) throw Error(await result.text());
    return (await result.json()).file;
  }
  // Add constant bands within moving pictures so the pan and opacity can be
  // checked independently of the reference renderer and the input compression.
  const background = await createSource("back", "drawbox=x=0:y=130:w=iw:h=100:color=0x102040:t=fill");
  const inset = await createSource("front", "negate,drawbox=x=0:y=100:w=iw:h=160:color=0xf04020:t=fill");
  assert.notEqual(background, inset);
  const { script } = await (await fetch(studio)).json();
  const keys = (a, b) => [
    { time: 0, value: a, ease: "linear" },
    { time: (last - first) / fps, value: b, ease: "linear" },
  ];
  Object.assign(script, {
    settings: {
      width, height, fps, exportFps: fps, quality: 1, languages: ["zh-CN"], background: "#161820",
      grid: false, guides: false, fit: "contain", filter: "bilinear", retime: "sample",
      channels: 2, sampleRate: 48000,
      management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
    },
    videoTracks: [{ name: "Base" }, { name: "Inset" }],
    video: [
      { id: "back", source: background, lane: 0, in: 0, out: count / fps, speed: 1 },
      {
        id: "front", source: inset, lane: 1, gap: first / fps, in: 0, out: (last - first + 1) / fps,
        speed: 1, transform: { zoom: 50 }, keys: { x: keys(-12.5, 12.5), opacity: keys(25, 75) },
      },
    ],
    lines: [], originals: [],
  });
  browser = await openRenderBrowser();

  async function capture(snapshot, mode) {
    const frames = [], timing = [], warnings = [];
    let lightweight = false, overlapped = false;
    const target = {
      async newPage() {
        const page = await browser.newPage();
        await page.addInitScript(() => {
          window.addEventListener("DOMContentLoaded", () => {
            if (window.__scenotionLayers) console.debug("Standalone compositor");
          });
        });
        page.on("console", message => {
          if (message.text() === "Standalone compositor") lightweight = true;
          if (message.text() === "Overlapped source upload") overlapped = true;
        });
        if (mode === "invalid") await page.addInitScript(() => {
          if (!window.GPUQueue) return;
          // Hold the first readback until the second frame's upload. Its
          // validation error must belong to frame 1 and keep frame 0 valid.
          let notify;
          const secondUpload = new Promise(resolve => { notify = resolve; });
          const map = GPUBuffer.prototype.mapAsync;
          let initial = true;
          GPUBuffer.prototype.mapAsync = async function (...args) {
            await map.apply(this, args);
            if (!window.__scenotionLayers || !initial) return;
            initial = false;
            const concurrent = await Promise.race([secondUpload, new Promise(resolve => setTimeout(resolve, 3000))]);
            if (concurrent) console.debug("Overlapped source upload");
          };
          let uploads = 0;
          const write = GPUQueue.prototype.writeTexture;
          GPUQueue.prototype.writeTexture = function (destination, ...args) {
            if (window.__scenotionLayers && ++uploads === 2) {
              notify(true);
              // The full-width write now extends past the texture's right edge.
              return write.call(this, { ...destination, origin: [1, 0] }, ...args);
            }
            return write.call(this, destination, ...args);
          };
          const writeBuffer = GPUQueue.prototype.writeBuffer;
          GPUQueue.prototype.writeBuffer = function (buffer, offset, ...args) {
            if (window.__scenotionLayers && buffer.label === "RGBA64 patch" && ++uploads === 2) {
              notify(true);
              return writeBuffer.call(this, buffer, buffer.size, ...args);
            }
            return writeBuffer.call(this, buffer, offset, ...args);
          };
        });
        if (mode === "interrupted") await page.addInitScript(() => {
          if (!window.GPUQueue) return;
          let uploads = 0;
          const write = GPUQueue.prototype.writeTexture;
          GPUQueue.prototype.writeTexture = function (...args) {
            if (window.__scenotionLayers && ++uploads === 6) throw Error("Injected texture upload failure");
            return write.apply(this, args);
          };
          const writeBuffer = GPUQueue.prototype.writeBuffer;
          GPUQueue.prototype.writeBuffer = function (buffer, ...args) {
            if (window.__scenotionLayers && buffer.label === "RGBA64 patch" && ++uploads === 6)
              throw Error("Injected texture patch failure");
            return writeBuffer.call(this, buffer, ...args);
          };
        });
        page.on("console", msg => { if (msg.type() === "warning") warnings.push(msg.text()); });
        if (mode === "disabled")
          await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
        // The reference also bypasses the server's lossless source packets.
        if (mode === "reference" || mode === "full") await page.route("**/__scenotion/narration/frames?*", route => {
          const url = new URL(route.request().url());
          url.searchParams.delete("delta");
          return route.continue({ url: url.href });
        });
        return page;
      },
    };
    const unpacker = new PixelUnpacker({ width, height }, 6);
    await renderPage(target, renderUrl(port, snapshot, "zh-CN", randomUUID(), false), {
      start: 0, end: count / fps, options: { fps, scale: 1, hidden: [], captions: false, burn: false },
      compositeSequence: true, rgb48: { width, height }, managedOutput: { space: "srgb", range: "sdr" },
      gpuLayers: mode !== "reference", gpuDelta: mode !== "reference",
    }, async (bytes, rate, frame, _preview, metrics) => {
      assert.equal(rate, fps);
      assert.equal(frame, frames.length);
      // The unpacker applies later deltas to its backing array.
      frames.push(Buffer.from(unpacker.decode(bytes, frame)));
      timing.push(metrics);
    }, snapshot);
    assert.equal(frames.length, count);
    for (let i = 1; i < count; i++) assert.ok(!frames[i].equals(frames[i - 1]), "Repeated frame " + i);
    const red = (i, x = 320) => frames[i].readUInt16BE((180 * width + x) * 6);
    const dark = red(first - 1);
    assert.ok(red(first) > dark + 3500 && red(last) > dark + 21000, "Inset at both cuts");
    assert.ok(Math.abs(red(last + 1) - dark) < 1024, "Inset survived its end cut");
    assert.ok(red(first, 110) > dark + 3500 && red(last, 110) < dark + 1024, "Left pan edge");
    assert.ok(red(first, 530) < dark + 1024 && red(last, 530) > dark + 21000, "Right pan edge");
    for (let i = first + 1; i <= last; i++) {
      if (snapshot.script.video[1].keys.opacity) assert.ok(red(i) > red(i - 1) + 500, "Opacity at frame " + i);
      else assert.ok(Math.abs(red(i) - red(first)) < 1024, "Fixed opacity at frame " + i);
    }
    const composed = timing.filter(t => t.gpuLayers).length;
    const packed = timing.filter(t => t.readback === "webgpu").length;
    const readback = timing.reduce((sum, t) => sum + (t.readbackBytes ?? 0), 0);
    const uploads = timing.reduce((sum, t) => sum + (t.textureUploadBytes ?? 0), 0);
    console.log(mode, { composed, packed, readback, uploads });
    return { frames, composed, packed, readback, warnings, lightweight, overlapped, uploads };
  }

  async function compare(snapshot, reference, mode, native) {
    const result = native ?? await capture(snapshot, mode);
    if (native) assert.equal(result.frames.length, reference.frames.length);
    else if (mode !== "disabled" && reference.packed) {
      assert.ok(result.lightweight, "Expected the standalone GPU page");
      if (mode === "invalid") {
        assert.ok(result.overlapped, "Expected the next source upload during readback");
        assert.equal(result.composed, 1, "Preserve frame 0 and resume the failed upload at frame 1");
      } else if (mode === "interrupted") assert.equal(result.composed, 3, "Retry frame 3 after its sixth source upload fails");
      else assert.equal(result.composed, count, result.warnings.join("\n"));
      assert.equal(result.packed, count);
      assert.ok(result.readback > 0 && result.readback < size * count, "Expected sparse GPU readback");
      if (mode === "accelerated" && !snapshot.script.settings.management.hdr) {
        const full = await capture(snapshot, "full");
        assert.equal(full.composed, count);
        assert.equal(full.uploads, (count + last - first + 1) * width * height * 8);
        if (process.env.SCENOTION_INPUT_DELTA !== "0")
          assert.ok(result.uploads > 0 && result.uploads < full.uploads, "Expected sparse texture uploads");
        for (const [i, frame] of full.frames.entries())
          assert.ok(frame.equals(result.frames[i]), "Texture patch changed an RGB48 sample at frame " + i);
      }
    } else if (mode === "disabled") {
      assert.equal(result.composed, 0);
      assert.equal(result.packed, 0);
    } else console.log("WebGPU unavailable. Verified the fallback only.");
    const stats = result.frames.map((pixels, index) => {
      const original = reference.frames[index];
      let peak = 0, absolute = 0, square = 0;
      for (let i = 0; i < size; i += 2) {
        const error = Math.abs(pixels.readUInt16BE(i) - original.readUInt16BE(i));
        absolute += error;
        square += error * error;
        peak = Math.max(peak, error);
      }
      const mean = absolute / (size / 2), rms = Math.sqrt(square / (size / 2));
      return { index, peak, mean, rms };
    });
    const rms = Math.sqrt(stats.reduce((sum, s) => sum + s.rms ** 2, 0) / stats.length);
    console.log(mode, "RGB48 errors", {
      meanAbsolute: stats.reduce((sum, s) => sum + s.mean, 0) / stats.length,
      psnr: 20 * Math.log10(65535 / rms),
      worstFrame: {
        mean: Math.max(...stats.map(s => s.mean)), rms: Math.max(...stats.map(s => s.rms)),
        peak: Math.max(...stats.map(s => s.peak)),
      },
    });
    return stats;
  }
  const comparisons = [];
  // Compare the complete managed compositor and FFmpeg before lossy encoding.
  // Use separate moving sources, a nonzero trim on the base and a 75% inset.
  const { planNativeVideo, decodeNativeSpan } = await server.ssrLoadModule("/server/nativeVideo.ts");
  const nativeScript = structuredClone(script);
  nativeScript.video[0].in = 2 / fps;
  nativeScript.video[0].out += 2 / fps;
  delete nativeScript.video[1].keys.opacity;
  nativeScript.video[1].transform.opacity = 75;
  const initial = await (await fetch(studio)).json();
  const edited = await fetch(studio, {
    method: "PUT", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ script: nativeScript, revision: initial.revision }),
  });
  if (!edited.ok) throw Error(await edited.text());
  const snapshot = await (await fetch(studio)).json();
  const managedOutput = { space: "srgb", range: "sdr" };
  const options = { fps, scale: 1, hidden: [], captions: false, burn: false };
  const spans = await planNativeVideo(snapshot, snapshot.tracks["zh-CN"], {
    options, managedOutput, start: 0, end: count / fps,
  }, { ...options, managedOutput, codec: "av1", exportMode: "advanced" }, {});
  assert.ok(spans?.every(s => s.source) && spans[1].foreground && spans[1].overlay?.motion);
  const decoded = [];
  for (const span of spans) await decodeNativeSpan(span, fps, { width, height }, true, {}, async (pixels, index) => {
    assert.equal(index, decoded.length);
    decoded.push(Buffer.from(pixels));
  });
  comparisons.push({ gamut: "srgb", mode: "native", stats: await compare(snapshot,
    await capture(snapshot, "reference"), "native", { frames: decoded }) });
  for (const management of [script.settings.management, defaultManagement]) {
    console.log("Working color", management);
    script.settings.management = management;
    const { revision } = await (await fetch(studio)).json();
    const saved = await fetch(studio, {
      method: "PUT", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ script, revision }),
    });
    if (!saved.ok) throw Error(await saved.text());
    const snapshot = await (await fetch(studio)).json();
    const reference = await capture(snapshot, "reference");
    assert.equal(reference.composed, 0);
    for (const mode of management.hdr ? ["accelerated", "disabled"] : ["accelerated", "disabled", "interrupted", "invalid"]) {
      const stats = await compare(snapshot, reference, mode);
      comparisons.push({ gamut: management.gamut, mode, stats });
    }
  }
  // Per-channel units are 1/65535. Bound both the global error and single-pixel outliers.
  for (const { gamut, mode, stats } of comparisons) {
    for (const s of stats)
      assert.ok(s.mean <= 16 && s.rms <= 32 && s.peak <= 192, [gamut, mode, JSON.stringify(s)].join(" "));
  }
} finally {
  await browser?.close();
  await server.close();
}
