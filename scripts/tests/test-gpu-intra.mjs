import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { build } from "esbuild";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadPreviewTools, testDirectory } from "../testServer.mjs";

const result = await build({
  entryPoints: ["editor/narration/intra/encoder.ts"],
  bundle: true,
  write: false,
  format: "esm",
  loader: { ".wgsl": "text" },
});
const decoder = await build({
  entryPoints: ["editor/narration/intra/decode.ts"],
  bundle: true,
  write: false,
  format: "esm",
});
let movie;
const server = createServer((req, res) => {
  if (req.url === "/test.mp4") {
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Length", movie.length);
    return res.end(movie);
  }
  const js = req.url.endsWith(".ts");
  res.setHeader("Content-Type", js ? "application/javascript" : "text/html");
  res.end(js ? (req.url.endsWith("decode.ts") ? decoder : result).outputFiles[0].contents : "<body></body>");
});
const out = await testDirectory("gpu-codec");
const { ffmpeg } = await loadPreviewTools();
const browser = await chromium.launch(
  process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" },
);
try {
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const page = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text().slice(0, 400));
  });
  await page.goto("http://127.0.0.1:" + server.address().port + "/intra-test");
  const file = path.join(out, "test.mp4");
  execFileSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=25:duration=2",
      "-c:v",
      "libx264",
      "-bf",
      "2",
      "-g",
      "16",
      "-movflags",
      "+faststart",
      file,
    ],
    { windowsHide: true },
  );
  movie = await fs.readFile(file);
  const timestamps = await page.evaluate(async () => {
    const { openDecoder } = await import("/decode.ts");
    const reader = await openDecoder("/test.mp4");
    try {
      const pts = [];
      for (const time of [0, 0.004, 0.044, 0.164, 1.924, 0.084, 0.084, 1.964])
        pts.push((await reader.frame(time)).timestamp);
      return pts;
    } finally {
      reader.close();
    }
  });
  assert.deepEqual(timestamps, [0, 0, 40000, 160000, 1920000, 80000, 80000, 1960000]);
  console.log("Verified forward, repeated and backward frame selection at 25 fps");
  for (const format of ["dnxhr-lb", "prores-proxy"]) {
    const sample = await page.evaluate(async (fmt) => {
      const { openIntra } = await import("/editor/narration/intra/encoder.ts");
      const gpu = await openIntra(fmt);
      const canvas = document.createElement("canvas");
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext("2d");
      for (let y = 0; y < 1080; y += 27)
        for (let x = 0; x < 1920; x += 32) {
          ctx.fillStyle = "hsl(" + (x + y) * 0.2 + " 70% " + (10 + y / 15) + "%)";
          ctx.fillRect(x, y, 32, 27);
        }
      ctx.font = "bold 75px Arial";
      ctx.fillStyle = "white";
      ctx.fillText("Seed Geometry 12345", 215, 210);
      const start = performance.now();
      let blob;
      for (let i = 0; i < 6; i++) {
        const frame = new VideoFrame(canvas, { timestamp: i, alpha: "discard" });
        const pending = gpu.encode(frame);
        frame.close();
        blob = await pending;
      }
      gpu.close();
      const data = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
      return { png: canvas.toDataURL(), data, time: (performance.now() - start) / 6 };
    }, format);
    const base = path.join(out, format);
    const data = Buffer.from(sample.data.split(",")[1], "base64");
    await fs.writeFile(base + ".png", Buffer.from(sample.png.split(",")[1], "base64"));
    const raw = base + ".bin";
    await fs.writeFile(raw, data);
    console.log(format, sample.time.toFixed(2), "ms/frame", data.length, "bytes");
    const args = [
      "-y",
      "-v",
      "error",
      "-xerror",
      "-f",
      "image2",
      "-c:v",
      format === "dnxhr-lb" ? "dnxhd" : "prores",
      "-i",
      raw,
      "-vf",
      "scale=in_color_matrix=bt709",
      "-frames:v",
      "1",
      base + "-decoded.png",
    ];
    execFileSync(ffmpeg, args, { windowsHide: true });
    const r = execFileSync(
      ffmpeg,
      [
        "-hide_banner",
        "-v",
        "error",
        "-i",
        base + ".png",
        "-i",
        base + "-decoded.png",
        "-lavfi",
        "ssim=stats_file=-",
        "-f",
        "null",
        "-",
      ],
      { windowsHide: true },
    ).toString();
    console.log(r);
    assert.ok(Number(/All:([0-9.]+)/.exec(r)?.[1]) > 0.93);
  }
} finally {
  server.close();
  await browser.close();
}
