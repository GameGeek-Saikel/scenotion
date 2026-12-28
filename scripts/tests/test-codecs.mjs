import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffprobe from "@ffprobe-installer/ffprobe";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";
const root = await testDirectory("codecs");
const { server, origin } = await startTestServer(root, 5283);
const base = origin + "/__scenotion/narration/";
const request = async (route, data) => {
  const r = await fetch(base + route, data);
  if (!r.ok) throw Error(await r.text());
  return r.json();
};
const get = () => request("studio?project=footage");

async function save(update) {
  const { script, revision } = await get();
  update(script);
  return request("studio?project=footage", {
    method: "PUT",
    body: JSON.stringify({ script, revision }),
  });
}
const browser = await chromium.launch({ channel: "msedge" });
try {
  // Managed playback always decodes the full source. Exercise the proxy path separately.
  const catalog = await request("plugins");
  await request("plugins", { method: "POST", headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify({ action: "save", scope: "global", selection: { ...catalog.global, "scenotion.color": false },
      profiles: catalog.profiles, revision: catalog.revision }) });
  const [info, devices, outputs, resources] = await Promise.all(
    ["hardware", "codecs", "export-devices", "resources"].map((route) => request(route)),
  );
  assert.deepEqual(info, { devices, outputs, system: resources });
  const gpu = devices.find(
    (d) => d.id !== "cpu" && d.decode.includes("h264") && d.encode.includes("h264"),
  );
  const backend = gpu?.id.startsWith("GPU-") ? "nvenc" : gpu?.id.split(":")[0];
  const chosen = gpu ? "hardware" : "cpu";
  console.log(devices.map((d) => [d.name, d.encode, d.decode]));
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  const scans = [];
  page.on("request", (r) => {
    const route = r.url().slice(base.length);
    if (r.url().startsWith(base) && /^(hardware|resources|codecs|export-devices)\b/.test(route))
      scans.push(route);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  setPageTimeouts(page, 15000);
  const loc = (s) => page.locator(s);
  const field = (k) => loc(".project-dialog [name='" + k + "']");
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await loc(".project-name:enabled").waitFor();
  assert.deepEqual(scans, ["hardware?project=footage"]);
  await loc(".project-name").click();
  await loc(".project-settings").click();
  await field("preset").selectOption({ label: "自定义" });
  await field("width").fill("640");
  await field("height").fill("360");
  await loc(".project-dialog [role=tab]").nth(3).click();
  await field("proxy").selectOption("540");
  const codecsTab = () => loc(".project-dialog [role=tab]").filter({ hasText: "编解码器" }).click();
  await codecsTab();
  await field("automaticGpu").waitFor();
  await loc(".project-dialog [role=tab]").first().click();
  await codecsTab();
  await field("automaticGpu").waitFor();
  assert.deepEqual(scans, ["hardware?project=footage"]);
  const refresh = page.waitForResponse((r) => r.url() === base + "hardware?project=footage&refresh=1");
  await loc(".ps-codecs h3 button").click();
  assert.equal(await field("exportEncoder").inputValue(), "libx264");
  assert.equal((await refresh).status(), 200);
  await loc(".ps-codecs h3 button:enabled").waitFor();
  assert.deepEqual(scans, ["hardware?project=footage", "hardware?project=footage&refresh=1"]);
  assert.equal(await field("exportEncoder").inputValue(), "libx264");
  assert.equal(await field("automaticGpu").isChecked(), true);
  await field("cacheMB").selectOption("512");
  if (gpu) {
    await field("automaticGpu").uncheck();
    assert(await field("gpu").first().isChecked());
    await field("exportEncoder").selectOption("h264_" + backend);
  }
  const keys = [
    "importDecoder",
    "importEncoder",
    "proxyDecoder",
    "proxyEncoder",
    "previewDecoder",
    "exportDecoder",
  ];
  await field("decodeMode").selectOption(chosen);
  for (const key of ["importEncoder", "proxyEncoder"]) await field(key).selectOption(chosen);
  await field("automaticGpu").scrollIntoViewIfNeeded();
  await loc(".project-dialog").screenshot({
    path: path.join(root, "codecs.png"),
    animations: "disabled",
  });
  await loc(".project-dialog button.primary").click();
  await loc(".project-dialog").waitFor({ state: "hidden" });
  const saved = (await get()).script.settings.codecs;
  for (const key of keys) assert.equal(saved[key], chosen);
  assert.equal((await get()).script.settings.cacheMB, 512);
  assert.equal(saved.exportEncoder, backend);
  if (gpu) assert(saved.gpus.includes(gpu.id));
  const src = path.join(root, "test.mp4");
  execFileSync(ffmpeg.path, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=24:duration=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=500:duration=1",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    src,
  ]);
  const input = await readFile(src);
  const upload = (body = input) =>
    request("footage?project=footage&name=test.mp4", { method: "POST", body });
  const asset = await upload();
  const clip = { id: "sample", source: asset.file, in: 0.125, out: 0.625, speed: 1 };
  await save((s) => {
    s.settings.languages = ["zh-CN"];
    s.settings.exportFps = 30;
    s.settings.retime = "blend";
    s.video = [clip];
    s.originals = [{ ...clip, id: "sound", start: 0, lane: 0 }];
  });
  const preview = page.waitForResponse(
    (r) => r.url().includes("/frames?") && r.url().includes("proxy=540"),
  );
  await page.reload();
  const r = await preview;
  assert.equal(r.status(), 200);
  assert.equal(r.headers()["x-frame-height"], "540");
  await loc(".project-name").click();
  await loc(".project-settings").click();
  await codecsTab();
  await field("automaticGpu").waitFor();
  assert.equal(await field("decodeMode").inputValue(), chosen);
  assert.equal(await field("automaticGpu").isChecked(), !gpu);
  if (gpu) {
    for (const card of await field("gpu").all()) await card.uncheck();
    assert.equal(await field("decodeMode").inputValue(), "cpu");
    assert.equal(await field("decodeMode").isDisabled(), true);
    for (const key of ["importEncoder", "proxyEncoder"])
      assert.equal(await field(key).inputValue(), "cpu");
    assert.equal(await field("exportEncoder").inputValue(), "libx264");
    assert.equal(
      await field("exportEncoder")
        .locator('option[value="h264_' + backend + '"]')
        .count(),
      0,
    );
    await loc(".project-dialog button.primary").click();
    await loc(".project-dialog").waitFor({ state: "hidden" });
    const off = (await get()).script.settings.codecs;
    assert.deepEqual(off.gpus, []);
    for (const key of [...keys, "exportEncoder"]) assert.equal(off[key], "cpu");
    await loc(".project-name").click();
    await loc(".project-settings").click();
    await codecsTab();
    await field("automaticGpu").waitFor();
    assert.equal(await field("automaticGpu").isChecked(), false);
    assert.equal(await field("gpu").first().isChecked(), false);
    assert.equal(await field("decodeMode").inputValue(), "cpu");
    await save((s) => {
      s.settings.codecs = saved;
    });
  }
  await page.keyboard.press("Escape");
  assert.deepEqual(scans, ["hardware?project=footage", "hardware?project=footage&refresh=1", "hardware?project=footage"]);
  assert.deepEqual(errors, []);
  assert.equal(await loc(".notice[role=alert]").count(), 0);
  await page.close();
  let hevc;
  for (const device of devices) {
    for (const format of device.encode) {
      await save((s) =>
        Object.assign(s.settings.codecs, {
          format,
          exportEncoder: device.id,
          exportDecoder: device.decode.includes("h264")
            ? device.id.startsWith("GPU-") || device.id === "cpu"
              ? device.id
              : "hardware"
            : "cpu",
          gpus: device.id === "cpu" ? saved.gpus : [device.id],
        }),
      );
      let job = await request("render?project=footage", {
        method: "POST",
        body: JSON.stringify({ draft: false }),
      });
      for (let i = 0; i < 120 && job.status === "running"; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        job = await request("job?id=" + job.id);
      }
      assert.equal(job.status, "done", JSON.stringify(job));
      const file = job.files.find((f) => f.endsWith(".mp4"));
      if (format === "hevc") hevc = file;
      const { streams } = JSON.parse(
        execFileSync(ffprobe.path, ["-v", "error", "-show_streams", "-of", "json", file]),
      );
      const video = streams.find((s) => s.codec_type === "video");
      assert.equal(video.codec_name, format);
      assert.equal(video.nb_frames, "15");
      assert.equal(video.width, 640);
      assert.equal(streams.find((s) => s.codec_type === "audio").codec_name, "aac");
      const frame = execFileSync(ffmpeg.path, [
        "-v",
        "error",
        "-i",
        file,
        "-frames:v",
        "1",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
        "pipe:1",
      ]);
      assert.ok(frame.some((x) => x < 20));
      assert.ok(frame.some((x) => x > 180));
      console.log("OK", device.name, format, video.codec_tag_string, video.nb_frames);
    }
  }
  if (hevc && (!gpu || gpu.decode.includes("hevc"))) {
    const reimported = await upload(await readFile(hevc));
    assert.equal(reimported.width, 640);
  }
  await save((s) => {
    s.settings.codecs.importDecoder = "GPU-00000000-0000-0000-0000-000000000000";
  });
  await assert.rejects(upload, /Decoder unavailable/);
  const recovery = await browser.newPage();
  await recovery.goto(origin + "/src/projects/footage?locale=zh-CN");
  await recovery.locator(".project-name").click();
  await recovery.locator(".project-settings").click();
  await recovery.locator(".project-dialog [role=tab]").filter({ hasText: "编解码器" }).click();
  await recovery.locator(".ps-codecs [role=alert]").waitFor();
  const decoder = recovery.locator("[name=decodeMode]");
  assert.equal(await decoder.evaluate((e) => e.checkValidity()), false);
  await decoder.selectOption("cpu");
  await recovery.locator("[name=exportEncoder]").selectOption("libx264");
  await recovery.locator(".project-dialog button.primary").click();
  await recovery.locator(".project-dialog").waitFor({ state: "hidden" });
  const restored = (await get()).script.settings.codecs;
  assert.equal(restored.importDecoder, "cpu");
  assert.equal(restored.previewDecoder, "cpu");
  assert.equal(restored.format, "h264");
  assert.equal(restored.proxyDecoder, "cpu");
  console.log("Device recovery OK");
} finally {
  await browser.close();
  await server.close();
}
