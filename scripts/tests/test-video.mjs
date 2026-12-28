import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import ffprobe from "@ffprobe-installer/ffprobe";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";

const root = await testDirectory("video");
const files = ["red", "blue"].map((color, i) => {
  const file = path.join(root, color + ".mp4");
  execFileSync(ffmpeg.path, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=" + color + ":size=320x180:rate=24:duration=1.5",
    ...(i ? [] : ["-f", "lavfi", "-i", "sine=frequency=330:duration=1.5"]),
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    file,
  ]);
  return file;
});
const { server, origin, port } = await startTestServer(root, 5221, { hmr: true });
const base = origin + "/__scenotion/narration/";
const state = async () => (await (await fetch(base + "studio?project=seed-geometry")).json()).script;
let browser, page;
try {
  browser = await chromium.launch({ channel: "msedge" });
  page = await browser.newPage({ viewport: { width: 1360, height: 830 } });
  setPageTimeouts(page, 10000);
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e.message.slice(0, 300));
    errors.push(e.message);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text().slice(0, 220));
  });
  page.on("response", async (r) => {
    if (r.status() >= 400) console.error(r.url(), (await r.text().catch(() => "")).slice(0, 160));
  });
  const loc = (s) => page.locator(s);
  const tool = async (id) => {
    await loc(".choose-tool").click();
    await loc('[data-tool="' + id + '"]').click();
  };
  const film = loc(".film");
  const waitCount = async (n) =>
    page.waitForFunction((n) => document.querySelectorAll(".film").length === n, n);
  const save = async (fn) => {
    const response = page.waitForResponse(
      (r) => r.url().includes("/studio?") && r.request().method() === "PUT",
    );
    await fn();
    assert.ok((await response).ok());
    await page.waitForTimeout(240);
  };
  const number = async (field, value) =>
    save(async () => {
      const input = loc('.inspector input[name="' + field + '"]');
      await input.fill(String(value));
      await input.press("Enter");
    });
  const seek = async (fraction) => {
    await loc(".zoom-tools button").first().click();
    const r = await loc(".ruler").boundingBox();
    await page.mouse.click(r.x + fraction * r.width, r.y + 6);
    await page.waitForTimeout(450);
  };
  const trim = async (target, dx, shift = false) =>
    save(async () => {
      const box = await target.boundingBox();
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      if (shift) await page.keyboard.down("Shift");
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 6 });
      await page.mouse.up();
      if (shift) await page.keyboard.up("Shift");
    });
  await page.goto(origin + "/src/projects/footage?locale=zh-CN");
  await loc(".drop-hint").waitFor();
  assert.equal(await loc('.source[data-source="local/Chapter"]').count(), 0);
  await loc(".library input[type=file]").setInputFiles(files[1]);
  await loc(".source:enabled").first().waitFor();
  await save(() => loc(".source").first().dragTo(loc(".video-track")));
  await waitCount(1);
  await loc(".import-prompt").waitFor({ state: "hidden" });
  const rowHeights = () =>
    page.evaluate(() =>
      ["subtitles", "videos", "audios"].map(
        (name) =>
          document.querySelector(".lanes .track-group." + name).getBoundingClientRect().height,
      ),
    );
  const dragRow = async (target, delta) => {
    const box = await target.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + delta, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(150);
  };
  const beforeRows = await rowHeights();
  assert.equal(await loc(".track-splitter").count(), 2);
  await dragRow(loc(".track-splitter").first(), 16);
  const afterCaption = await rowHeights();
  assert.ok(afterCaption[0] > beforeRows[0] + 8, "Dragging the caption splitter grows captions");
  assert.ok(afterCaption[1] < beforeRows[1] - 8, "Dragging the caption splitter shrinks video");
  assert.ok(Math.abs(afterCaption[2] - beforeRows[2]) < 0.5, "Audio keeps its height");
  await dragRow(loc(".track-splitter").nth(1), -16);
  const afterAudio = await rowHeights();
  assert.ok(afterAudio[1] < afterCaption[1] - 8, "Dragging the audio splitter shrinks video");
  assert.ok(afterAudio[2] > afterCaption[2] + 8, "Dragging the audio splitter grows audio");
  await loc(".track-splitter").first().dblclick();
  await page.waitForTimeout(150);
  assert.ok(Math.abs((await rowHeights())[0] - beforeRows[0]) < 0.5, "Double click resets rows");
  const footageUrl = base + "studio?project=footage";
  const footage = await (await fetch(footageUrl)).json();
  const seed = footage.script.video[0];
  const response = await fetch(footageUrl, {
    method: "PUT",
    body: JSON.stringify({
      revision: footage.revision,
      script: {
        ...footage.script,
        video: [seed, { ...seed, id: "after-gap", gap: 4.5 }, { ...seed, id: "adjacent", gap: 0 }],
      },
    }),
  });
  assert.ok(response.ok);
  await page.reload();
  await waitCount(3);
  await loc(".zoom-tools button").first().click();
  const ruler = await loc(".ruler").boundingBox();
  const join = (await film.nth(2).boundingBox()).x;
  await page.mouse.click(join - 5, ruler.y + 6);
  const seekInput = loc(".preview-seek");
  const expectedJoin = Number(await seekInput.getAttribute("max")) * 7.5 / 9;
  await page.waitForFunction((frame) => Number(document.querySelector(".preview-seek").value) === frame, expectedJoin);
  await page.keyboard.down("Alt");
  await page.mouse.click(join - 5, ruler.y + 6);
  await page.keyboard.up("Alt");
  await page.waitForFunction((frame) => Number(document.querySelector(".preview-seek").value) < frame, expectedJoin);
  const timecode = loc(".ruler-timecode");
  await timecode.click();
  await timecode.fill("00:00:00:07");
  await timecode.press("Enter");
  await page.waitForFunction(() => Number(document.querySelector(".preview-seek").value) === 7);
  assert.equal(await timecode.inputValue(), "00:00:00:07");
  await timecode.fill("00:00:99:00");
  await timecode.press("Enter");
  assert.equal(await timecode.evaluate((el) => el.validity.valid), false);
  assert.equal(await seekInput.inputValue(), "7");
  await timecode.press("Escape");
  assert.equal(await timecode.inputValue(), "00:00:00:07");
  await timecode.fill("00:00:01:00");
  await timecode.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ruler-timecode").value === "00:00:01:00");
  const markerToggle = loc(".marker-toggle");
  assert.equal(await markerToggle.locator("svg").getAttribute("fill"), "none");
  await loc(".marker-colors").click();
  await save(() => loc(".marker-colors-list").getByRole("menuitemradio", { name: "绿色" }).click());
  assert.equal(await markerToggle.locator("svg").getAttribute("fill"), "currentColor");
  const mark = loc(".ruler-marker");
  await mark.click();
  const markerEditor = loc(".marker-editor");
  assert.equal(await markerEditor.evaluate((el) => el.matches(":popover-open") && !el.matches(":modal")), true);
  const popupBox = await markerEditor.boundingBox();
  const anchorBox = await mark.boundingBox();
  assert.ok(popupBox.x <= anchorBox.x && popupBox.x + popupBox.width >= anchorBox.x);
  await page.mouse.click(ruler.x + 20, ruler.y + 3);
  await markerEditor.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelector(".ruler-timecode").value !== "00:00:01:00");
  await mark.click();
  const frameRate = Number(await seekInput.getAttribute("max")) / 9;
  await markerEditor.locator('[name="time"]').fill("00:00:02:00");
  await markerEditor.locator('[name="duration"]').fill("00:00:00:04");
  await markerEditor.locator('[name="name"]').fill("检查转场");
  await markerEditor.locator('[name="notes"]').fill("检查这个位置");
  await markerEditor.locator('[name="keywords"]').fill("转场，复查, 转场");
  await markerEditor.getByRole("button", { name: "红色", exact: true }).click();
  await save(() => markerEditor.getByRole("button", { name: "完成" }).click());
  assert.deepEqual((await (await fetch(footageUrl)).json()).script.markers,
    [{ time: 2, duration: 4 / frameRate, color: "#fc625a", name: "检查转场", notes: "检查这个位置", keywords: ["转场", "复查"] }]);
  await loc(".ruler-marker-range").waitFor();
  await timecode.fill("00:00:00:00");
  await timecode.press("Enter");
  await page.waitForFunction(() => Number(document.querySelector(".preview-seek").value) === 0);
  const markerBox = await mark.boundingBox();
  await page.mouse.click(markerBox.x + markerBox.width / 2 + 5, ruler.y + 3);
  await page.waitForFunction(() => document.querySelector(".ruler-timecode").value === "00:00:02:00");
  await save(() => markerToggle.click());
  assert.equal(await markerToggle.locator("svg").getAttribute("fill"), "none");
  const videoLock = loc('.track-label.video[data-lane="0"] .track-lock');
  const setLock = async (button, value) => {
    const changed = page.waitForResponse((r) => r.url().includes("/track-lock?") && r.request().method() === "POST");
    await button.click();
    const result = await changed;
    assert.ok(result.ok(), await result.text());
    await button.and(loc(`[aria-pressed="${value}"]`)).waitFor();
  };
  await setLock(videoLock, true);
  assert.equal(await loc('.video-track[data-video-lane="0"]').evaluate((lane) => lane.inert), true);
  const write = async (update) => {
    const data = await (await fetch(footageUrl)).json();
    update(data.script);
    return fetch(footageUrl, { method: "PUT", body: JSON.stringify({ revision: data.revision, script: data.script }) });
  };
  assert.equal((await write((script) => { script.video[0].transform = { zoom: 110 }; })).status, 423);
  assert.equal((await write((script) => { delete script.trackLocks; })).status, 423);
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const mcp = new Client({ name: "scenotion-track-test", version: "1.0.0" });
  try {
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ["scripts/mcp.mjs"],
      env: { ...process.env, SCENOTION_PORT: String(port) } }));
    const { revision, script } = await (await fetch(footageUrl)).json();
    script.video[0].transform = { zoom: 110 };
    const result = await mcp.callTool({ name: "write_script", arguments: { project: "footage", revision, script } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /locked track/);
  } finally {
    await mcp.close();
  }
  assert.ok((await write((script) => { script.markers = [0.5]; })).ok);
  assert.ok((await write((script) => { script.markers = []; })).ok);
  const outside = await fetch(base + "track-lock?project=footage", { method: "POST", body: "{}" });
  assert.equal(outside.status, 403);
  await setLock(videoLock, false);
  assert.equal(await loc('.video-track[data-video-lane="0"]').evaluate((lane) => lane.inert), false);
  const originalScript = (await (await fetch(footageUrl)).json()).script;
  assert.ok((await write((script) => {
    script.lines = [{ id: "lock-test", scene: "Footage", start: 0, end: 1, text: { "zh-CN": "字幕" } }];
    script.overlays = { "zh-CN": [{ id: "lock-overlay", start: 0, end: 1, position: "center", text: "标注" }] };
  })).ok);
  await page.reload();
  const audioLock = loc('.track-label.voice[data-lane="0"] .track-lock');
  const captionLock = loc(".track-label.caption .track-lock");
  const title = loc('[data-clip-key="video:lock-overlay"]');
  await title.waitFor();
  const migrated = (await (await fetch(footageUrl)).json()).script;
  assert.equal(migrated.overlays, undefined);
  assert.equal(migrated.video.find(c => c.id === "lock-overlay").graphic.text["zh-CN"], "标注");
  assert.equal(await title.locator(".edge").count(), 2);
  await title.click();
  await loc('[data-tab="video"][aria-pressed="true"]').waitFor();
  assert.equal(await loc('[data-tab="overlay"], .label-form, .segment.overlay').count(), 0);
  await number("zoom", 75);
  const graphic = (await (await fetch(footageUrl)).json()).script.video.find(c => c.id === "lock-overlay");
  assert.equal(graphic.transform.zoom, 75);
  assert.equal(graphic.graphic.text["zh-CN"], "标注");
  assert.equal((await write((script) => {
    script.video.find(c => c.id === "lock-overlay").graphic.text["zh-CN"] = "改写";
  })).status, 423);
  const textLane = await loc('.video-track:has([data-clip-key="video:lock-overlay"])').getAttribute("data-video-lane");
  const graphicLock = loc('.track-label.video[data-lane="' + textLane + '"] .track-lock');
  await setLock(audioLock, true);
  await setLock(captionLock, true);
  await setLock(graphicLock, true);
  assert.equal((await write((script) => { script.audioTracks = [{ disabled: true }]; })).status, 423);
  assert.equal((await write((script) => { script.lines[0].text["zh-CN"] = "改写"; })).status, 423);
  assert.equal((await write((script) => { script.video.find(c => c.id === "lock-overlay").transform.zoom = 50; })).status, 423);
  assert.ok((await write((script) => { script.video[0].transform = { zoom: 110 }; })).ok);
  await page.reload();
  await setLock(audioLock, false);
  await setLock(captionLock, false);
  await setLock(graphicLock, false);
  assert.ok((await write((script) => Object.assign(script, originalScript))).ok);
  await page.reload();
  await waitCount(3);
  await film.first().click();
  await save(() => page.keyboard.press("Backspace"));
  assert.equal((await (await fetch(footageUrl)).json()).tracks["zh-CN"].video[0].start, 6);
  await save(() => page.keyboard.press("Control+z"));
  await film.first().press("Enter");
  await save(() => page.keyboard.press("Shift+Backspace"));
  assert.equal((await (await fetch(footageUrl)).json()).tracks["zh-CN"].video[0].start, 4.5);
  // The 65% brightness check below targets encoded sRGB values.
  const sampleUrl = base + "studio?project=seed-geometry";
  const sample = await (await fetch(sampleUrl)).json();
  sample.script.settings = {
    width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
    retime: "sample", background: "#060e1c", grid: false, guides: false, quality: 1,
    channels: 2, sampleRate: 48000, management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
  };
  const init = await fetch(sampleUrl, { method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ script: sample.script, revision: sample.revision }) });
  assert.ok(init.ok, (await init.text()).slice(0, 150));
  await page.goto(origin + "/src/projects/seed-geometry?locale=zh-CN");
  await waitCount(1);
  await loc('.source[data-source="local/Chapter"]').waitFor();
  await loc(".library input[type=file]").setInputFiles(files);
  await loc('.source[data-source$=".mp4"]:enabled').nth(1).waitFor();
  assert.equal((await state()).video, undefined);
  await save(() => loc('.source[data-source="local/Chapter"]').click());
  await waitCount(2);
  console.log("Scenes", (await state()).video);
  const lane = loc(".video-track");
  await save(() =>
    loc('.source[data-source$=".mp4"]')
      .first()
      .dragTo(lane, { targetPosition: { x: 10, y: 15 } }),
  );
  await waitCount(3);
  await save(() => loc(".link-av").click());
  const [original] = (await state()).originals;
  assert.ok(!original.videoId);
  assert.equal(original.start, 0);
  assert.equal((await state()).video[1].in, 1.5);
  await save(() => loc('.source[data-source$=".mp4"]').nth(1).click());
  await waitCount(4);
  await page.keyboard.down("Shift");
  await save(() => film.last().dragTo(film.first(), { targetPosition: { x: 16, y: 12 } }));
  await page.keyboard.up("Shift");
  assert.equal((await state()).video[1].source, original.source);
  assert.deepEqual((await state()).originals, [original]);
  // The editor preserves its scale after edits. Bring both trim handles into view.
  await loc(".zoom-tools button").first().click();
  await trim(film.nth(1).locator(".in"), 18);
  assert.ok((await state()).video[1].in > 0);
  await trim(film.nth(1).locator(".out"), -20, true);
  assert.ok((await state()).video[1].speed > 1);
  await film.first().click();
  await number("speed", 2);
  await save(() => loc('input[name="x"] + button').click());
  await save(() => loc('input[name="zoom"] + button').click());
  await seek(0.04);
  // Decoding and seeking can take longer than one second during a parallel export.
  for (const name of ["x", "zoom"])
    await loc(`input[name="${name}"] + button[aria-pressed="false"]:enabled`).waitFor();
  await number("x", 12);
  await number("zoom", 115);
  assert.equal(
    await loc('input[name="zoom"] + button svg').getAttribute("fill"),
    "currentColor",
  );
  assert.equal((await state()).video[0].keys.zoom.length, 2);
  assert.equal((await state()).video[0].keys.x.length, 2);
  await page.screenshot({ path: path.join(root, "inspector.png") });
  await loc("details summary").last().click();
  await number("tlX", 6);
  await save(() => page.keyboard.press("Control+k"));
  await waitCount(5);
  assert.deepEqual((await state()).originals, [original]);
  await loc(".project-name").click();
  await save(() => loc(".project-name-list [aria-keyshortcuts='Control+z']").click());
  await waitCount(4);
  await save(() => page.keyboard.press("Control+k"));
  await waitCount(5);
  console.log(
    "Split",
    (await state()).video.map((c) => [c.source, c.in, c.out]),
  );
  // The gain handle runs through the center of the audio clip.
  await loc(".originals .segment").click({ position: { x: 36, y: 7 } });
  await number("start", 6);
  await loc(".tail-warning").waitFor();
  await seek(0.98);
  await page.screenshot({ path: path.join(root, "mix.png") });
  console.log("Preview", root);
  await page.reload();
  await waitCount(5);
  await loc(".tail").waitFor();
  await page.locator(".video-language select").click();
  await page.screenshot({ path: path.join(root, "picker.png") });
  await page.keyboard.press("Escape");
  await loc(".asset-tabs button").nth(1).hover();
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(root, "hover.png") });
  assert.equal(await loc(".inspector-tabs").count(), 0);
  await loc(".asset-tabs button").last().click();
  await page.getByRole("button", { name: "录音设置" }).click();
  await loc(".vo-input").click();
  await page.screenshot({ path: path.join(root, "mic.png") });
  await page.keyboard.press("Escape");
  await loc(".asset-tabs button").first().click();
  // Composite an animation and a second movie over the first movie.
  const newVideo = () => save(() => loc('.videos [title="添加视频轨"]').first().click());
  await newVideo();
  await save(() => loc('.source[data-source="local/Chapter"]').click());
  assert.deepEqual(await loc(".inspector-tabs button").allTextContents(), ["视频", "特效"]);
  await number("zoom", 30);
  await number("x", -25);
  await loc('[data-tab="effects"]').click();
  await number("seedRadius", 210);
  await save(async () => {
    const text = loc('.motion-fields [name="chapterText"]');
    await text.fill("42");
    await text.press("Enter");
  });
  await save(() => loc('.motion-fields [name="canvasColor"]').fill("#128455"));
  assert.deepEqual((await state()).video.at(-1).variables, {
    seedRadius: 210,
    chapterText: "42",
    canvasColor: "#128455",
  });
  await page.screenshot({ path: path.join(root, "motion.png") });
  await newVideo();
  await save(() => loc('.source[data-source$=".mp4"]').nth(1).click());
  await number("zoom", 30);
  await number("x", 25);
  await loc('[data-tab="effects"]').click();
  await number("brightness", 65);
  assert.equal((await state()).video.at(-1).transform.zoom, 30);
  await seek(0.08);
  await tool("zoom");
  await save(() => loc(".apply-zoom").click());
  assert.equal((await state()).video.at(-1).dynamicZoom.to, 125);
  const layered = await state();
  assert.deepEqual(
    layered.video.slice(-2).map((c) => c.lane),
    [1, 2],
  );
  await page.screenshot({ path: path.join(root, "layers.png") });
  const job = await (
    await fetch(base + "render?project=seed-geometry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"draft":true}',
    })
  ).json();
  // Both locales render sequentially. Keep a stall limit even on slow CPU encoders.
  const deadline = Date.now() + 600_000;
  let lastProgress = Date.now();
  while (job.status === "running" && Date.now() < deadline && Date.now() - lastProgress < 180_000) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const previous = job.progress;
    Object.assign(job, await (await fetch(base + "job?id=" + job.id)).json());
    if (job.progress > previous) lastProgress = Date.now();
  }
  console.log(job);
  assert.equal(job.status, "done");
  assert.equal(job.files.length, 2);
  assert.equal(job.warnings.filter((w) => w.includes("audio-tail")).length, 2);
  for (const file of job.files) {
    const probe = JSON.parse(
      execFileSync(ffprobe.path, ["-v", "error", "-show_streams", "-of", "json", file]),
    );
    for (const kind of ["audio", "video"]) {
      const duration = Number(probe.streams.find((s) => s.codec_type === kind).duration);
      assert.ok(duration >= 7.49 && duration < 7.6, kind + " " + duration);
    }
    const pixel = (seconds, x = 0.5) =>
      execFileSync(ffmpeg.path, [
        "-v",
        "error",
        "-ss",
        String(seconds),
        "-i",
        file,
        "-frames:v",
        "1",
        "-vf",
        "crop=8:8:iw*" + x + "-4:ih/2-4,scale=1:1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "-",
      ]);
    assert.ok(pixel(0.12)[2] > 200);
    assert.ok(pixel(1)[0] > 200);
    const disk = pixel(1, 0.25);
    assert.ok(disk[0] > 210 && disk[1] > 165 && disk[2] < 195, "Seed disk: " + [...disk]);
    const motion = pixel(1, 0.15);
    assert.ok(
      motion[0] < 40 && motion[1] > 105 && motion[2] > 60,
      "Animation over red: " + [...motion],
    );
    const filtered = pixel(1, 0.75);
    assert.ok(filtered[2] > 145 && filtered[2] < 190, "65% brightness: " + [...filtered]);
    // The blue layer starts at 30% width and expands past x=90% during the zoom.
    const expanded = pixel(1.3, 0.92);
    assert.ok(
      expanded[2] > 145 && expanded[2] < 190 && expanded[0] < 30,
      "Dynamic zoom: " + [...expanded],
    );
    assert.deepEqual(pixel(6.5), pixel(7.4));
    const sound = execFileSync(ffmpeg.path, [
      "-v",
      "error",
      "-ss",
      "7.15",
      "-i",
      file,
      "-t",
      "0.2",
      "-map",
      "0:a",
      "-ac",
      "1",
      "-f",
      "s16le",
      "-",
    ]);
    assert.ok(
      sound.some((v) => v !== 0),
      "the final hold must contain sound",
    );
  }
  assert.deepEqual(errors, []);
} catch (e) {
  console.log(root, (await page?.locator("body").innerText({ timeout: 1000 }))?.slice(0, 550));
  await page?.screenshot({ path: path.join(root, "fail.png") });
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
