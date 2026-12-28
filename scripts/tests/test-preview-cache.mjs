import assert from "node:assert/strict";
import path from "node:path";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import ffprobe from "@ffprobe-installer/ffprobe";
import { testDirectory, startTestServer } from "../testServer.mjs";

const root = await testDirectory("preview-cache");
const { server, origin } = await startTestServer(root, 5824);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function expectRemoved(directory, names) {
  const until = Date.now() + 10000;
  while (true) {
    const left = (await readdir(directory)).filter(file => names.includes(file));
    if (!left.length) return;
    assert.ok(Date.now() < until, "Obsolete cache files: " + left.join(", "));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
const pairs = keys => keys.flatMap(key => [key + ".mp4", key + ".mov"]);
async function api(route, body, method = "POST") {
  const res = await fetch(base + route, body ? { method, headers, body: JSON.stringify(body) } : {});
  if (!res.ok) throw Error(route + " " + (await res.text()));
  return res.json();
}
try {
  const locale = "zh-CN";
  const { id } = await api("library", { action: "new", name: "Cache test", sourceLanguage: locale });
  const route = "studio?project=" + id;
  const input = path.join(root, "source.mp4");
  execFileSync(
    ffmpeg.path,
    ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1600x900:rate=30:duration=3", "-c:v", "libx264", "-preset", "ultrafast", input],
    { windowsHide: true },
  );
  const upload = await fetch(base + "footage?project=" + id + "&name=test.mp4", {
    method: "POST",
    body: await readFile(input),
  });
  assert.equal(upload.status, 201);
  const source = (await upload.json()).file;
  let state = await api(route);
  const initial = state.script.settings;
  assert.equal(initial.proxy, 720);
  assert.equal(initial.proxyFormat, "dnxhr-lb");
  assert.equal(initial.cacheMode, "auto");
  const movie = await fetch(base + "movie?project=" + id + "&file=" + source + "&proxy=" + initial.proxy);
  assert.ok(movie.ok);
  await movie.arrayBuffer();
  const dir = path.join(state.library.folder, "Cache", "Proxies");
  const intermediate = (await readdir(dir)).find(name => name.endsWith("-dnxhr-lb.mov"));
  assert.ok(intermediate);
  const info = JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-show_streams", "-of", "json",
    path.join(dir, intermediate)], { windowsHide: true })).streams[0];
  assert.deepEqual([info.width, info.height, info.profile], [1280, 720, "DNXHR LB"]);
  console.log("Default media proxy", info.width, info.height, info.profile);
  async function save(edit) {
    const { script, revision } = state;
    edit(script);
    state = await api(route, { script, revision }, "PUT");
  }
  await save(s => { s.video = [{ id: "only", source, in: 0, out: 2, speed: 1 }]; });
  await save(s => { s.video[0].in = 0.25; });
  await expectRemoved(dir, pairs([intermediate.slice(0, -4)]));
  console.log("Editing the sole clip retired both source proxies without a cache request");
  await save((s) => {
    Object.assign(s.settings, {
      width: 320,
      height: 180,
      fps: 30,
      proxy: 1080,
      proxyFormat: "prores-proxy",
      cacheMode: "manual",
    });
    s.video = ["first", "second"].map((id) => ({ id, source, in: 0, out: 2, speed: 1 }));
  });
  const cache = "preview-cache?project=" + id;
  let playhead = 0;
  const post = (command) => api(cache, { command, locale, revision: state.revision, frame: playhead, idle: true });
  async function render(command) {
    let status = await post(command);
    const end = Date.now() + 90000;
    while (status.running) {
      assert.ok(Date.now() < end, "Cache timeout");
      await new Promise((resolve) => setTimeout(resolve, 500));
      status = await post("status");
    }
    assert.equal(status.error, "");
    assert.ok(status.keys.every(Boolean));
    assert.ok(status.speed > 0);
    console.log(status.format, status.professionalEncoder, status.encoder, status.speed, "fps");
    return status.keys;
  }
  assert.equal((await post("auto")).running, false);
  const keys = await render("start");
  assert.equal(keys.length, 2);
  assert.equal((await post("status")).metrics.starts, 1);
  const mov = path.join(state.library.folder, "Cache", "Timeline", keys[0] + ".mov");
  const timeline = path.dirname(mov);
  const shared = await fetch(base + "movie?project=" + id + "&file=" + source + "&proxy=1080");
  assert.ok(shared.ok);
  await shared.arrayBuffer();
  const sharedFiles = (await readdir(dir)).filter(name => name.includes("-proxy-1080"));
  assert.equal(sharedFiles.length, 2);
  await writeFile(path.join(timeline, "notes.mp4"), "personal");
  const probe = JSON.parse(
    execFileSync(ffprobe.path, ["-v", "error", "-show_streams", "-of", "json", mov], { windowsHide: true }),
  );
  assert.equal(probe.streams[0].profile, "Proxy");
  assert.equal(probe.streams[0].nb_frames, "60");
  const hardware = await api("hardware?project=" + id);
  const { selectVulkan } = await server.ssrLoadModule("/server/vulkanProres.ts");
  const { proxyFile } = await server.ssrLoadModule("/server/mediaCache.ts");
  const expected = (format) =>
    selectVulkan(hardware.devices, state.script.settings.codecs, format) === undefined
      ? "prores_ks"
      : "prores_ks_vulkan";
  assert.equal((await post("status")).professionalEncoder, expected("prores-proxy"));
  const inspectEncoder = (file) =>
    JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-show_streams", "-of", "json", file], { windowsHide: true }))
      .streams[0].tags.encoder.split(" ")
      .at(-1);
  assert.equal(inspectEncoder(mov), expected("prores-proxy"));
  const proxy = await proxyFile(input, 1080, state.script.settings.codecs, path.join(root, "lt"), "prores-lt");
  assert.equal(inspectEncoder(proxy.slice(0, -4) + ".mov"), expected("prores-lt"));
  // Simulate a device disappearing after detection, without changing the host driver.
  const { hardwareInfo } = await server.ssrLoadModule("/server/codecs.ts");
  const devices = (await hardwareInfo()).devices;
  const adapter = devices.find((d) => d.vulkanProres?.profiles.includes("prores-lt"));
  if (adapter) {
    const original = adapter.vulkanProres.index;
    try {
      adapter.vulkanProres.index = 9999;
      const recovered = await proxyFile(
        input,
        1080,
        { proxyEncoder: adapter.id },
        path.join(root, "recover"),
        "prores-lt",
      );
      assert.equal(inspectEncoder(recovered.slice(0, -4) + ".mov"), "prores_ks");
    } finally {
      adapter.vulkanProres.index = original;
    }
  }
  const get = await fetch(base + cache + "&key=" + keys[0], { headers: { range: "bytes=0-19" } });
  assert.equal(get.status, 206);
  assert.equal((await get.arrayBuffer()).byteLength, 20);
  await save((s) => {
    s.video[1].in = 0.5;
    s.video[1].out = 2.5;
    s.settings.cacheMode = "auto";
  });
  await expectRemoved(timeline, pairs([keys[1]]));
  assert.deepEqual((await readdir(timeline)).sort(), [...pairs([keys[0]]), "notes.mp4"].sort());
  assert.deepEqual((await readdir(dir)).sort(), sharedFiles.sort());
  assert.deepEqual((await post("status")).keys, [keys[0], null]);
  const updated = await render("auto");
  assert.equal(updated[0], keys[0]);
  assert.notEqual(updated[1], keys[1]);
  const catalog = await api("plugins");
  await api("plugins", {
    action: "save",
    scope: "global",
    selection: { ...catalog.global, "scenotion.formats": false },
    profiles: catalog.profiles,
    revision: catalog.revision,
  });
  state = await api(route);
  assert.equal(state.script.settings.proxyFormat, "prores-proxy");
  assert.equal((await post("status")).format, "h264");
  await expectRemoved(dir, sharedFiles);
  await expectRemoved(timeline, pairs(updated));
  assert.ok((await api("hardware?project=" + id)).devices.every((d) => !d.vulkanProres));
  const basic = await render("auto");
  const inspect = (file) =>
    JSON.parse(
      execFileSync(ffprobe.path, ["-v", "error", "-count_frames", "-show_streams", "-of", "json", file], {
        windowsHide: true,
      }),
    ).streams[0];
  for (const key of basic) {
    const stream = inspect(path.join(state.library.folder, "Cache", "Timeline", key + ".mp4"));
    assert.equal(stream.codec_name, "h264");
    assert.equal(stream.nb_read_frames, "60");
    assert.ok(Math.abs(Number(stream.duration) - 2) < 0.01);
  }
  const plugins = await api("plugins");
  await api("plugins", {
    action: "save",
    scope: "global",
    selection: { ...plugins.global, "scenotion.hardware": false },
    profiles: plugins.profiles,
    revision: plugins.revision,
  });
  state = await api(route);
  await save((s) => {
    s.video = [s.video[0]];
    s.video[0].out = 0.5;
  });
  const cpu = await render("auto");
  assert.equal((await post("status")).encoder, "libx264");
  assert.equal(inspect(path.join(state.library.folder, "Cache", "Timeline", cpu[0] + ".mp4")).nb_read_frames, "15");
  const software = await api("plugins");
  await api("plugins", {
    action: "save",
    scope: "global",
    selection: { ...software.global, "scenotion.formats": true },
    profiles: software.profiles,
    revision: software.revision,
  });
  state = await api(route);
  const fallback = await render("start");
  assert.equal((await post("status")).professionalEncoder, "prores_ks");
  assert.equal(inspectEncoder(path.join(state.library.folder, "Cache", "Timeline", fallback[0] + ".mov")), "prores_ks");
  // Start at the short tail and wrap to frame zero. Each output needs its own random access point.
  await save((s) => {
    s.settings.fps = 25;
    s.settings.proxyFormat = "dnxhr-sq";
    s.video[0].out = 2.4;
  });
  playhead = 51;
  const wrapped = await render("start");
  assert.equal(wrapped.length, 2);
  assert.equal((await post("status")).metrics.starts, 1);
  for (const [i, key] of wrapped.entries()) {
    for (const ext of [".mov", ".mp4"]) {
      const stream = inspect(path.join(state.library.folder, "Cache", "Timeline", key + ext));
      assert.equal(Number(stream.nb_read_frames), i === 0 ? 50 : 10);
      assert.equal(Number(stream.start_time), 0);
      if (ext === ".mov") assert.equal(stream.profile, "DNXHR SQ");
    }
  }
  await save(s => { s.settings.proxy = 0; });
  await expectRemoved(timeline, pairs(wrapped));
  await save(s => { s.settings.proxy = 1080; });
  assert.deepEqual((await post("status")).keys, [null, null], "Restoring a revision reused deleted files");
  assert.equal(await readFile(path.join(timeline, "notes.mp4"), "utf8"), "personal");
  assert.ok((await readFile(path.join(state.library.folder, "Media", source))).length);
  console.log("Automatic pruning, partial rebuild, byte ranges, automatic H.264 and CPU fallback passed");
} finally {
  await server.close();
}
