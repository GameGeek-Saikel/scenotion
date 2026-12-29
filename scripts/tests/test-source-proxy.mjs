import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { testDirectory, startTestServer } from "../testServer.mjs";

const benchmark = process.argv.includes("--benchmark");
const large = process.argv.includes("--4k");
const nativeScale = process.argv.includes("--native-scale");
const root = await testDirectory("source-proxy");
const { server, origin } = await startTestServer(root, 5993);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const runs = benchmark ? 3 : 1;
const count = benchmark ? 120 : 54;
let browser;
try {
  const load = module => server.ssrLoadModule("/server/" + module + ".ts");
  const { ffmpeg, ffprobe } = await load("media");
  const { openRenderBrowser } = await load("render");
  const { proxyFile } = await load("mediaCache");
  async function api(route, body, method = "POST") {
    const res = await fetch(base + route, body ? { method, headers, body: JSON.stringify(body) } : {});
    if (!res.ok) throw Error(await res.text());
    return res.json();
  }
  const { id } = await api("library", { action: "new", name: "Source proxy", sourceLanguage: "zh-CN" });
  const { preferences } = await api("library");
  preferences.codecs = { proxyEncoder: "hardware" };
  await api("library", { action: "preferences", preferences });
  const route = "studio?project=" + id;
  const { script, revision, library } = await api(route);
  const sourceFile = asset => path.join(library.folder, "Media", asset.file);
  Object.assign(script.settings, { proxy: 540, proxyFormat: "h264", cacheMode: "off" });
  await api(route, { script, revision }, "PUT");
  const pattern = path.join(root, "input.mp4");
  const cli = (binary, args) => execFileSync(binary, ["-v", "error", ...args], {
    encoding: "utf8", timeout: 90000, windowsHide: true,
  });
  const resolution = large ? "3840x2160" : "1920x1080";
  cli(ffmpeg, ["-f", "lavfi", "-i", "testsrc2=size=" + resolution + ":rate=30", "-frames:v", String(count),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", pattern]);
  async function upload() {
    const res = await fetch(base + "footage?project=" + id + "&name=input.mp4", { method: "POST", body: await readFile(pattern) });
    if (!res.ok) throw Error(await res.text());
    return res.json();
  }
  const info = file => JSON.parse(cli(ffprobe, ["-show_streams", "-of", "json", file])).streams;
  function verify(source, file) {
    const streams = info(file);
    assert.equal(streams.length, 1);
    const [v] = streams;
    assert.deepEqual([v.codec_name, v.width, v.height, Number(v.nb_frames)], ["h264", 960, 540, count]);
    assert.ok(Number(v.start_time) === 0 && Math.abs(Number(v.duration) - count / 30) < .002);
    // Convert the full-resolution source with its own matrix before resampling RGB.
    const sample = spawnSync(ffmpeg, ["-nostdin", "-nostats", "-hide_banner", "-xerror", "-i", source, "-i", file,
      "-filter_complex", "[0:v]format=gbrp,scale=960:540:flags=lanczos,format=gbrp[ref];[1:v]format=gbrp[out];[ref][out]ssim",
      "-an", "-f", "null", "-"], { windowsHide: true, encoding: "utf8", timeout: 90000 });
    assert.equal(sample.status, 0, sample.stderr);
    const ssim = Number(/SSIM .* All:([\d.]+)/.exec(sample.stderr)?.[1]);
    assert.ok(ssim > .90, "Unexpected proxy RGB SSIM " + ssim);
    return { ssim, bitrate: Number(v.bit_rate) };
  }
  browser = await openRenderBrowser();
  const page = await browser.newPage();
  await page.route(origin + "/proxy-test", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto(origin + "/proxy-test");
  page.on("console", msg => { if (["error", "warning"].includes(msg.type())) console.log(msg.text()); });
  await page.evaluate(async nativeScale => {
    if (nativeScale) Object.defineProperty(navigator, "gpu", { value: undefined });
    window.session = await import("/editor/narration/session.ts");
    window.prepare = (await import("/editor/narration/prepareProxy.ts")).prepareProxy;
    await import("/editor/narration/intra/decode.ts");
  }, nativeScale);
  let attempts = 0;
  page.on("request", req => {
    if (req.url().includes("/source-proxy?") && !req.headers()["x-scenotion-proxy"]) attempts++;
  });
  const run = async (asset, mode) => page.evaluate(async ({ snapshot, file, mode }) => {
    window.session.state.value = snapshot;
    const encode = VideoEncoder.prototype.encode;
    let frames = 0;
    VideoEncoder.prototype.encode = function (...args) {
      if (++frames === 51 && mode === "interrupt") throw Error("Simulated encoder failure");
      return encode.apply(this, args);
    };
    try {
      const start = performance.now();
      const warm = () => window.prepare(snapshot.script.project, file, 540);
      const [first, second] = await Promise.all([warm(), warm()]);
      if (first !== second) throw Error("Expected one shared proxy job");
      return { backend: first, ms: Math.round(performance.now() - start), frames };
    } finally {
      VideoEncoder.prototype.encode = encode;
    }
  }, { snapshot: await api(route), file: asset.file, mode });
  const movie = async (asset, name) => {
    const res = await fetch(base + "movie?project=" + id + "&file=" + asset.file + "&proxy=540");
    if (!res.ok) throw Error(await res.text());
    const file = path.join(root, name + ".mp4");
    await writeFile(file, new Uint8Array(await res.arrayBuffer()));
    return file;
  };
  const results = [];
  for (let i = 0; i < runs; i++) {
    const asset = await upload();
    const source = sourceFile(asset);
    const previous = attempts;
    const result = await run(asset);
    assert.match(result.backend ?? "", /^WebCodecs/);
    if (!large || nativeScale) assert.equal(result.backend, "WebCodecs");
    assert.equal(result.frames, count);
    assert.equal(attempts, previous + 1);
    const reused = await run(asset);
    assert.equal(reused.backend, "cached");
    const file = await movie(asset, "browser-" + i);
    const start = performance.now();
    const native = await proxyFile(source, 540, { proxyDecoder: "cpu", proxyEncoder: "cpu" },
      path.join(root, "native-" + i), "h264");
    const nativeMs = Math.round(performance.now() - start);
    const row = { browser: { ...result, ...verify(source, file) }, reusedMs: reused.ms,
      native: { ms: nativeMs, ...verify(source, native) } };
    results.push(row);
    console.log(row);
  }
  if (!benchmark) {
    const asset = await upload();
    const failed = await run(asset, "interrupt");
    assert.equal(failed.frames, 51);
    assert.equal(failed.backend, undefined);
    const recovered = await movie(asset, "fallback");
    verify(sourceFile(asset), recovered);
    // A reader arriving before a browser abort must receive a complete native file.
    const concurrent = await upload();
    const { plan } = await api("source-proxy?project=" + id, {
      file: concurrent.file, height: 540, revision: (await api(route)).revision,
    });
    assert.ok(plan?.token);
    const readers = Promise.all([movie(concurrent, "reader-one"), movie(concurrent, "reader-two")]);
    await new Promise(resolve => setTimeout(resolve, 100));
    const cancel = await fetch(base + "source-proxy?project=" + id + "&cancel=1", {
      method: "POST", headers: { ...headers, "content-type": "application/octet-stream", "x-scenotion-proxy": plan.token },
      body: "",
    });
    assert.ok(cancel.ok);
    const [one, two] = await readers;
    assert.ok((await readFile(one)).equals(await readFile(two)));
    verify(sourceFile(concurrent), one);
    const response = await fetch(base + "source-proxy?project=" + id, { method: "POST", body: "{}" });
    assert.equal(response.status, 403);
    console.log("Proxy recovery and origin checks passed");
  }
  await writeFile(path.join(root, "results.json"), JSON.stringify({ resolution, count, results }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
