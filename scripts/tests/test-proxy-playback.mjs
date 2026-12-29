import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { startTestServer, testDirectory } from "../testServer.mjs";

const benchmark = process.argv.includes("--benchmark");
const hardware = process.argv.includes("--hardware");
const root = await testDirectory("proxy-playback");
const { server, origin } = await startTestServer(root, 5957);
const api = origin + "/__scenotion/narration/";
let browser;
try {
  const { ffmpeg } = await server.ssrLoadModule("/server/media.ts");
  const { openRenderBrowser } = await server.ssrLoadModule("/server/render.ts");
  const width = benchmark ? 1920 : 1280, height = width * 9 / 16, fps = 30, proxy = 540;
  const input = path.join(root, "source.mp4");
  execFileSync(ffmpeg, [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i", "testsrc2=size=" + width + "x" + height + ":rate=30:duration=2",
    "-vf", "setparams=range=limited:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709",
    "-color_range", "tv", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1", "-colorspace", "bt709",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", input,
  ], { windowsHide: true, timeout: 30000 });
  const uploaded = await fetch(api + "footage?project=footage&name=source.mp4", {
    method: "POST", body: await readFile(input),
  });
  if (!uploaded.ok) throw Error(await uploaded.text());
  const { file } = await uploaded.json();
  const route = api + "studio?project=footage";
  const { script, revision } = await (await fetch(route)).json();
  Object.assign(script, { video: [], lines: [], originals: [], settings: {
    width, height, fps, exportFps: fps, quality: .5, languages: ["zh-CN"], background: "#000000",
    grid: false, guides: false, fit: "contain", filter: "bilinear", retime: "sample",
    channels: 2, sampleRate: 48000, proxy, proxyFormat: "h264", cacheMode: "off",
    ...(hardware && { codecs: { proxyEncoder: "hardware" } }),
    management: { gamut: "rec2020", hdr: true, input: "sdr", output: "sdr" },
  } });
  const saved = await fetch(route, { method: "PUT", headers: { origin }, body: JSON.stringify({ script, revision }) });
  if (!saved.ok) throw Error(await saved.text());
  browser = await openRenderBrowser();
  const page = await browser.newPage();
  page.on("console", msg => { if (msg.text().includes("[proxy]")) console.log(msg.text()); });
  let published = 0;
  page.on("response", res => {
    if (res.url().startsWith(api + "source-proxy?") && res.url().includes("&finish=1") && res.ok()) published++;
  });
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await page.locator(".preview canvas").first().waitFor({ timeout: 60000 });
  const result = await page.evaluate(async ({ file, fps, proxy, benchmark }) => {
    const { state } = await import("/editor/narration/session.ts");
    const { runtime } = await import("/editor/plugins/state.ts");
    const { SequenceRenderer } = await import("/editor/narration/sources.ts");
    const { timeline } = await import("/src/narration/timeline.ts");
    const { defaultTakeManifest } = await import("/src/narration/model.ts");
    const data = state.peek();
    const pipeline = runtime.grading.pipeline(data.script.settings);
    const script = {
      ...data.script, videoTracks: [{ name: "Base" }, { name: "Inset" }],
      video: [
        { id: "base", source: file, lane: 0, in: 0, out: 2, speed: 1 },
        { id: "inset", source: file, lane: 1, in: 0, out: 2, speed: 1, transform: { zoom: 25 } },
      ],
    };
    const manifest = defaultTakeManifest("footage", "zh-CN");
    const track = timeline(script, manifest);
    const working = document.createElement("canvas");
    working.width = 960;
    working.height = 540;
    const ctx = pipeline.context(working);
    const display = working.cloneNode().getContext("2d");
    const pixels = () => display.getImageData(0, 0, working.width, working.height).data;
    const videos = new Set();
    const native = [];
    const create = document.createElement.bind(document);
    const fetch = window.fetch.bind(window);
    document.createElement = (tag, ...args) => {
      const element = create(tag, ...args);
      if (tag === "video") videos.add(element);
      return element;
    };
    window.fetch = (url, ...args) => {
      if (String(url).includes("/frames?")) native.push(String(url));
      return fetch(url, ...args);
    };
    const live = new SequenceRenderer();
    const exact = new SequenceRenderer();
    const draw = async (renderer, picture, time, playing) => {
      ctx.reset();
      await renderer.draw(ctx, picture, time, fps, playing, false);
      pipeline.display(working, display);
    };
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const count = benchmark ? 30 : 6;
    async function measure(renderer, picture) {
      const times = [];
      const started = performance.now();
      for (let i = 0; i < count; i++) {
        const before = performance.now();
        await draw(renderer, picture, i / fps, true);
        times.push(performance.now() - before);
        const untilNext = started + (i + 1) * 1000 / fps - performance.now();
        if (untilNext > 0) await sleep(untilNext);
      }
      const elapsed = performance.now() - started;
      times.sort((a, b) => a - b);
      return { elapsed, fps: count * 1000 / elapsed, medianDrawMs: times[Math.floor(count / 2)],
        p95DrawMs: times[Math.ceil(count * .95) - 1] };
    }
    try {
      const start = performance.now();
      await draw(live, track, 0, false);
      const pausedMs = performance.now() - start;
      const original = pixels();
      const pausedRequests = native.length;
      const copies = () => [...videos].filter(video => video.src.includes(file) && video.src.includes("proxy=" + proxy));
      while (!copies().some(video => video.readyState >= 2)) {
        if (performance.now() - start > 30000)
          throw Error("Playback proxy unavailable: " + JSON.stringify([...videos].map(v => [v.src, v.error?.message])));
        await sleep(20);
      }
      const active = copies();
      const readyMs = performance.now() - start;
      await draw(live, track, 0, true);
      const preview = pixels();
      let delta = 0;
      for (let i = 0; i < original.length; i += 4)
        for (let j = 0; j < 3; j++) delta += Math.abs(original[i + j] - preview[i + j]);
      const meanError = delta / (original.length * .75);
      const before = active[0].getVideoPlaybackQuality();
      const playback = await measure(live, track);
      const after = active[0].getVideoPlaybackQuality();
      playback.videoFrames = after.totalVideoFrames - before.totalVideoFrames;
      playback.droppedVideoFrames = after.droppedVideoFrames - before.droppedVideoFrames;
      playback.mediaSeconds = active[0].currentTime;
      const advancing = active.some(video => !video.paused && video.currentTime > 0);
      const liveRequests = native.length - pausedRequests;
      await draw(live, track, 59 / fps, false);
      const paused = active.every(video => video.paused);
      const preciseSeek = native.at(-1);
      const last = pixels();
      live.dispose();
      const released = active.every(video => !video.hasAttribute("src"));
      const explicit = { ...track, settings: { ...track.settings, codecs: { previewDecoder: "cpu" } } };
      await draw(exact, explicit, 59 / fps, false);
      const matches = pixels().every((value, i) => value === last[i]);
      await draw(exact, explicit, 0, false);
      const reference = await measure(exact, explicit);
      const cpuUsedProxy = copies().length > 0;
      exact.dispose();
      // The two layers must no longer share a decoder when their time offsets differ.
      const shifted = timeline({ ...script, video: [script.video[0], { ...script.video[1], in: .5 }] }, manifest);
      const initial = native.length;
      await draw(exact, { ...shifted, settings: explicit.settings }, 0, false);
      return { count, pausedMs, readyMs, pausedRequests, liveRequests, playback, reference,
        copies: active.length, advancing, paused, preciseSeek, released, meanError, matches, cpuUsedProxy,
        shiftedRequests: native.length - initial };
    } finally {
      live.dispose();
      exact.dispose();
      document.createElement = create;
      window.fetch = fetch;
    }
  }, { file, fps, proxy, benchmark });
  console.log("Managed preview", { ...result, published });
  assert.equal(published, hardware ? 1 : 0, "Browser proxy publications");
  assert.equal(result.pausedRequests, 1);
  assert.equal(result.liveRequests, 0);
  assert.equal(result.copies, 1);
  assert.equal(result.advancing, true);
  assert.equal(result.paused, true);
  assert.match(result.preciseSeek, /proxy=0.*wide=1/);
  assert.equal(result.matches, true);
  assert.equal(result.released, true);
  assert.equal(result.cpuUsedProxy, false);
  assert.equal(result.shiftedRequests, 2);
  assert.ok(result.meanError < 12, "Unexpected color shift on the playback copy");
  await writeFile(path.join(root, "playback.json"), JSON.stringify({ width, height, fps, proxy, published, ...result }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
