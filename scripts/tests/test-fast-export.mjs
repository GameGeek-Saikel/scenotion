import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("fast-export");
const { server, origin, port } = await startTestServer(root, 5931);
const fps = 29.97;
const width = 640, height = 360;
const count = 16;
let browser;
try {
  const { openRenderBrowser } = await server.ssrLoadModule("/server/render.ts");
  const { renderFrames } = await server.ssrLoadModule("/server/renderFrames.ts");
  // Vite loads its config separately. Use the same frame receiver registry as renderFrames.
  const { receiveFrame } = await server.ssrLoadModule("/server/frameTransport.ts");
  const rejectedUploads = [];
  server.middlewares.stack.unshift({
    route: "/__scenotion/narration/frame",
    handle(req, res) {
      receiveFrame(req).then(() => res.end(), error => {
        rejectedUploads.push(error.message);
        res.writeHead(409).end(error.message);
      });
    },
  });
  const { createVideoEncoder } = await server.ssrLoadModule("/server/videoExport.ts");
  const { ffmpeg, ffprobe } = await server.ssrLoadModule("/server/media.ts");
  const exec = (file, args) => execFileSync(file, ["-v", "error", ...args], { windowsHide: true, timeout: 60000 });
  function check(file, codec, frames) {
    const { streams, format } = JSON.parse(exec(ffprobe, [
      "-count_frames", "-show_streams", "-show_format", "-of", "json", file,
    ]));
    assert.equal(streams[0].codec_name, codec);
    assert.equal(Number(streams[0].nb_read_frames), frames);
    assert.ok(Math.abs(Number(streams[0].start_time)) < 0.002);
    assert.ok(Math.abs(Number(format.duration) - frames / fps) < 0.002);
    exec(ffmpeg, ["-xerror", "-i", file, "-f", "null", "-"]);
  }
  // Exercise the remuxer even when this machine has no HEVC or AV1 hardware encoder.
  for (const [codec, name, args] of [
    ["h264", "libx264", []],
    ["hevc", "libx265", ["-x265-params", "log-level=error:pools=1"]],
    ["av1", "libaom-av1", ["-cpu-used", "8"]],
  ]) {
    const sample = exec(ffmpeg, [
      "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-frames:v", "1", "-c:v", name,
      ...args, "-f", codec === "av1" ? "ivf" : codec, "pipe:1",
    ]);
    const data = codec === "av1" ? sample.subarray(44) : sample;
    for (const container of codec === "av1" ? ["mp4", "mkv"] : ["mp4"]) {
      const file = path.join(root, codec + "-copy." + container);
      const encoder = await createVideoEncoder(file, { codec, fps, container }, width * height, {
        webCodecs: { codec, width, height, bitrate: 2e6, keyInterval: 1 },
      });
      let success = false;
      try {
        for (let i = 0; i < count; i++) await encoder.write(data, fps);
        success = true;
      } finally {
        await encoder.finish(success);
      }
      check(file, codec, count);
      console.log("Verified stream copy at", fps, codec, container);
    }
  }

  const url = origin + "/__scenotion/narration/studio?project=footage";
  const { script, revision } = await (await fetch(url)).json();
  script.settings = {
    width, height, fps: 30, exportFps: 30, quality: 1, languages: ["zh-CN"], background: "#161820",
    grid: false, guides: false, fit: "contain", filter: "bilinear", retime: "sample",
    channels: 2, sampleRate: 48000, management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
  };
  script.video = [{ id: "text", source: "LocalizedTitle", in: 0, out: 2, speed: 1,
    graphic: { text: { "zh-CN": "Scenotion" }, position: "center" } }];
  script.lines = [];
  const saved = await fetch(url, { method: "PUT", headers: { origin }, body: JSON.stringify({ script, revision }) });
  assert.ok(saved.ok, await saved.text());
  const snapshot = await (await fetch(url)).json();
  browser = await openRenderBrowser();
  for (const scenario of ["stage", "unsupported", "interrupted", "manual", "advanced", "twopass", "hevc", "av1"]) {
    const codec = ["hevc", "av1"].includes(scenario) ? scenario : "h264";
    let pages = 0;
    const controlled = {
      isConnected: () => browser.isConnected(),
      async newPage() {
        pages++;
        const page = await browser.newPage();
        if (scenario === "unsupported") await page.addInitScript(() => { globalThis.VideoEncoder = undefined; });
        if (scenario === "interrupted") await page.addInitScript(() => {
          // The first page has already sent compressed data when the next submission fails.
          const encode = VideoEncoder.prototype.encode;
          let n = 0;
          VideoEncoder.prototype.encode = function (...args) {
            if (++n === 12) throw Error("Simulated encoder loss");
            return encode.apply(this, args);
          };
        });
        return page;
      },
    };
    const options = {
      exportMode: ["advanced", "twopass"].includes(scenario) ? "advanced" : "simple", manualEncoder: scenario === "manual",
      ...(scenario === "twopass" && { tuning: { rateControl: "vbr", multipass: "twopass" } }),
      fps, scale: 1, codec, video: true, encoder: "cpu", container: codec === "av1" ? "mkv" : "mp4",
      hidden: [], captions: false, burn: false, bitrate: 2000,
    };
    const job = { id: randomUUID(), locale: "zh-CN", warnings: [] };
    const target = path.join(root, scenario, "picture." + options.container);
    await mkdir(path.dirname(target));
    const output = await renderFrames(controlled, port, job, snapshot, options, target, {
      options, start: 3 / fps, end: (3 + count) / fps, nativeGraphics: true, useStage: scenario === "stage",
    }, false, () => {}, width * height);
    check(output, codec, count);
    assert.equal(job.renderStats.frames, count);
    if (["stage", "hevc", "av1"].includes(scenario)) {
      assert.equal(pages, job.videoFallback ? 2 : 1);
      assert.match(job.videoEncoder, job.videoFallback ? /^FFmpeg/ : /^WebCodecs/);
    } else {
      assert.equal(output, target);
      assert.match(job.videoEncoder, /^FFmpeg/);
      assert.equal(pages, ["manual", "advanced", "twopass"].includes(scenario) ? 1 : 2);
      if (scenario === "twopass") {
        assert.equal(job.renderStats.pass, 2);
        assert.equal(job.renderStats.reusedFrames, count);
        assert.equal(job.renderStats.bytesPerFrame, 0);
      }
      if (pages === 2) assert.ok(job.videoFallback);
    }
    console.log(scenario, job.videoEncoder, job.warnings);
  }
  assert.deepEqual(rejectedUploads, []);
} finally {
  await browser?.close();
  await server.close();
}
