import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("av1-import");
const { server, origin } = await startTestServer(root, 5935);
const base = origin + "/__scenotion/narration";
let browser;
try {
  const { ffmpeg, ffprobe } = await server.ssrLoadModule("/server/media.ts");
  const run = (program, args) => execFileSync(program, ["-v", "error", ...args],
    { windowsHide: true, timeout: 30000 });
  const source = path.join(root, "input.mp4");
  run(ffmpeg, [
    "-f", "lavfi", "-i", "testsrc2=size=128x72:rate=24:duration=0.5",
    "-f", "lavfi", "-i", "anullsrc=sample_rate=48000:duration=0.5",
    "-map", "0:v", "-map", "1:a", "-map", "1:a", "-c:a", "aac",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    "-c:v", "libaom-av1", "-strict", "experimental", "-cpu-used", "8", "-threads", "2", source,
  ]);
  const body = await readFile(source);
  const pixels = file => run(ffmpeg, ["-i", file, "-map", "0:v:0", "-f", "rawvideo", "-"]);
  browser = await chromium.launch({ channel: "msedge" });
  const page = await browser.newPage();
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  const legacy = "/footage?project=footage&name=input.mp4";
  const upload = await page.evaluate(async () => {
    const { footageUrl } = await import("/editor/narration/api.ts");
    return footageUrl(new URLSearchParams({ project: "footage", name: "input.mp4" }));
  });
  const supported = upload.includes("av1=1");
  for (const copy of [true, false]) {
    const response = await fetch(base + (copy ? legacy + "&av1=1" : legacy), { method: "POST", body });
    if (!response.ok) throw Error(await response.text());
    const asset = await response.json();
    assert.equal(asset.streams.length, 2);
    assert.equal(asset.fps, 24);
    const query = "?project=footage&file=" + asset.file;
    const url = base + "/movie" + query;
    const file = path.join(root, asset.file);
    await writeFile(file, new Uint8Array(await (await fetch(url)).arrayBuffer()));
    const { streams } = JSON.parse(run(ffprobe, ["-show_streams", "-of", "json", file]));
    assert.deepEqual(streams.map(s => s.codec_name), [copy ? "av1" : "h264", "aac", "aac"]);
    if (copy) {
      assert.equal(asset.colorMatrix, "bt709");
      assert.deepEqual(pixels(file), pixels(source));
      const frames = await fetch(base + "/frames" + query + "&start=0&render=1&decoder=cpu&wide=1");
      assert.equal((await frames.arrayBuffer()).byteLength, 12 * 128 * 72 * 8);
    }
    if (supported === copy) await page.evaluate(src => new Promise((resolve, reject) => {
      const video = document.createElement("video");
      const timeout = setTimeout(() => reject(Error("Media preview stalled")), 10000);
      video.onloadeddata = () => { clearTimeout(timeout); resolve(); };
      video.onerror = () => reject(Error(video.error?.message));
      video.src = src;
    }), url);
  }
  console.log("AV1 remux, CPU frames, browser playback and H.264 fallback passed", { supported });
} finally {
  await browser?.close();
  await server.close();
}
