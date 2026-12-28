import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import ffprobe from "@ffprobe-installer/ffprobe";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("comparison");
const { server, origin } = await startTestServer(root, 5483);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function api(route, body, method = "POST") {
  const response = await fetch(base + route, body ? { method, headers,
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {});
  if (!response.ok) throw Error(await response.text());
  return response.json();
}

let browser, page;
try {
  const { id } = await api("library", { action: "new", name: "双语对比", sourceLanguage: "zh-CN" });
  const route = "studio?project=" + id;
  const data = await api(route);
  data.script.settings.languages = ["zh-CN", "en-US", "ja-JP", "fr-FR"];
  await api(route, { revision: data.revision, script: data.script }, "PUT");
  async function movie(color, tag) {
    const file = path.join(root, color + ".mp4");
    execFileSync(ffmpeg.path, ["-v", "error", "-f", "lavfi", "-i", "color=" + color + ":size=320x180:duration=3",
      "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-shortest", "-c:v", "libx264", "-c:a", "aac", file]);
    return api("footage?project=" + id + "&name=" + color + ".mp4" + (tag ? "&mediaLocale=" + tag : ""), await readFile(file));
  }
  const red = await movie("red"), blue = await movie("blue", "en-US");
  const { revision, script } = await api(route);
  const clip = { source: red.file, in: 0, out: 1.5, speed: 1 };
  script.video = [{ ...clip, id: "first" }, { ...clip, id: "next", in: 1.5, out: 3 }];
  script.originals = [{ ...clip, start: 0, id: "sound" }];
  script.captions = { "zh-CN": true, "en-US": true };
  script.lines = [{ id: "one", scene: "Intro", start: 0, end: 1,
    text: { "zh-CN": "你好，世界", "en-US": "Hello, world", "ja-JP": "こんにちは", "fr-FR": "Bonjour" },
    binding: { "en-US": { kind: "free", start: 0, end: 0.5 } } }];
  script.settings.regions = { "en-US": { pictures: { first: blue.file }, sounds: { sound: blue.file } } };
  await api(route, { script, revision }, "PUT");
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER } : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1480, height: 900 } });
  setPageTimeouts(page, 12000);
  const errors = [];
  const stems = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/stem")) stems.push(url.searchParams.get("locale"));
  });
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  page.on("console", msg => { if (msg.type() === "error") console.error(msg.text().slice(0, 200)); });
  const loc = s => page.locator(s);
  const shot = name => page.screenshot({ path: path.join(root, name + ".png"), animations: "disabled" });
  const tab = name => page.getByRole("tab", { name, exact: true }).click();
  const input = name => loc('[name="' + name + '"]');
  const saved = async fn => {
    const response = page.waitForResponse(r => r.request().method() === "PUT" && r.url().includes("/studio?"));
    await fn();
    const result = await response;
    if (!result.ok()) throw Error(await result.text());
    await loc(".editor-tabs button:disabled").first().waitFor({ state: "hidden" });
    return (await result.json()).script;
  };
  await page.goto(origin + "/src/projects/footage?library=" + id + "&locale=zh-CN");
  await loc(".video-language select").selectOption("compare");
  await loc(".import-options").click();
  assert.equal(await loc("[data-import=shared]").getAttribute("aria-checked"), "true");
  await loc("[data-import=local]").click();
  const left = loc('.tracks[data-language="zh-CN"]'), right = loc('.tracks[data-language="en-US"]');
  async function checkTimelineLayout() {
    const stack = await loc(".edit-stack").boundingBox();
    const inspector = await loc(".upper > .properties").boundingBox();
    const timeline = await loc(".edit-stack > .timeline").boundingBox();
    const [a, b] = [await left.boundingBox(), await right.boundingBox()].sort((x, y) => x.x - y.x);
    assert.ok(inspector.y + inspector.height <= timeline.y, "Inspector must end above the timeline");
    assert.ok(Math.abs(a.x - stack.x) <= 2 && Math.abs(b.x + b.width - stack.x - stack.width) <= 2,
      "Tracks must span the full editing area, including the space below the inspector");
    assert.ok(a.y === b.y && a.width > 200 && Math.abs(a.width - b.width) <= 1 && b.x >= a.x + a.width - 1,
      "Both timelines must share one row with equal widths");
  }
  await right.locator(".film").first().waitFor();
  await checkTimelineLayout();
  assert.match(await left.innerText(), /你好，世界/);
  assert.match(await right.innerText(), /Hello, world/);
  const asset = loc('.asset[data-source="' + blue.file + '"]');
  assert.equal(await asset.count(), 0);
  await page.waitForFunction(() => {
    function pixel(side) {
      const c = document.querySelector('[data-side="' + side + '"] canvas');
      return c?.getContext("2d").getImageData(10, 10, 1, 1).data;
    }
    return pixel("left")?.[0] > 200 && pixel("right")?.[2] > 200;
  });
  await right.locator(".filmstrip img").first().waitFor();
  await shot("pair");
  assert.deepEqual([...new Set(stems)], ["zh-CN"]);
  const clock = side => side.locator(".ruler-timecode");
  await clock(left).fill("00:00:00:18");
  await clock(left).press("Enter");
  await page.waitForFunction(() => document.querySelector('.tracks[data-language="en-US"] .ruler-timecode')
    .value === "00:00:00:09");
  assert.equal(await clock(left).inputValue(), "00:00:00:18");
  const picture = (side, id) => side.locator('[data-clip-key="video:' + id + '"]');
  const number = async (name, value) => {
    const box = loc('.properties input[name="' + name + '"]');
    await box.fill(String(value));
    await box.press("Enter");
  };
  await picture(left, "first").click();
  await picture(right, "next").click({ modifiers: ["Control"] });
  let changed = await saved(() => loc(".group-clips").click());
  assert.deepEqual(changed.clipGroups, [["video:first", "video:next"]]);
  await picture(right, "first").click();
  changed = await saved(() => number("zoom", 110));
  assert.deepEqual(changed.video.map(c => c.transform.zoom), [110, 110]);
  assert.equal(changed.video[0].source, red.file);
  assert.equal(changed.settings.regions["en-US"].pictures.first, blue.file);
  await saved(() => loc(".group-clips").click());
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  changed = await saved(() => number("x", 15));
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  assert.equal(changed.languageCuts["en-US"].video[0].transform.x, 15);
  assert.equal(changed.languageCuts["en-US"].video[1].transform.x, undefined);
  assert.equal(changed.video[0].transform.x, undefined);
  changed = await saved(() => number("zoom", 120));
  assert.equal(changed.languageCuts["en-US"].video[0].transform.x, 15);
  assert.equal(changed.video[0].transform.zoom, 120);
  assert.equal(changed.video[1].transform.zoom, 110);
  assert.ok(stems.includes("en-US"));
  await loc(".compare-link").click();
  changed = await saved(() => number("sourceOut", 1.2));
  assert.equal(changed.video[0].out, 1.5);
  assert.equal(changed.languageCuts["en-US"].video[0].out, 1.2);
  changed = await saved(() => page.keyboard.press("Control+z"));
  assert.equal(changed.languageCuts["en-US"].video[0].out, 1.5);
  changed = await saved(() => page.keyboard.press("Control+y"));
  assert.equal(changed.languageCuts["en-US"].video[0].out, 1.2);
  await loc(".compare-link").click();
  changed = await saved(() => asset.first().click());
  assert.equal(changed.languageCuts["en-US"].video.length, 3);
  assert.equal(changed.video.length, 2);
  await saved(() => page.keyboard.press("Control+z"));
  await asset.first().locator("..").locator(".source-more").click();
  changed = await saved(() => loc('[data-media-locale="*"]').click());
  assert.equal(changed.mediaLocales[blue.file], "*");
  await loc(".compare-focus").first().click();
  assert.equal(await asset.count(), 2);
  await asset.first().locator("..").locator(".source-more").click();
  await saved(() => loc('[data-media-locale="en-US"]').click());
  assert.equal(await asset.count(), 0);
  await right.locator(".vo-clip.caption").first().click();
  await loc('.tracks[data-language="en-US"][data-active=true]').waitFor();
  assert.equal(await asset.count(), 2);
  const line = await saved(() => loc('textarea[name="en-US"]').fill("Greetings"));
  assert.equal(line.lines[0].text["zh-CN"], "你好，世界");
  assert.equal(line.lines[0].text["en-US"], "Greetings");
  const timed = await saved(() => loc('.vo-form [name="start"]').fill("0.2"));
  assert.equal(timed.lines[0].binding["en-US"].start, 0.2);
  assert.equal(timed.lines[0].timing["zh-CN"].offset, 0.2);
  await loc(".compare-controls .icon").nth(1).click();
  const handle = loc(".compare-handle");
  const slider = await handle.boundingBox();
  await page.mouse.move(slider.x + 12, slider.y + 12);
  await page.mouse.down();
  await page.mouse.move(slider.x + 95, slider.y + 12);
  await page.mouse.up();
  assert.ok(Number(await handle.getAttribute("aria-valuenow")) > 55);
  await shot("wipe");
  await checkTimelineLayout();
  await input("compare-left").selectOption("ja-JP");
  await input("compare-right").selectOption("fr-FR");
  await loc(".compare-swap").click();
  assert.equal(await input("compare-left").inputValue(), "fr-FR");
  await input("compare-left").selectOption("zh-CN");
  await input("compare-right").selectOption("en-US");
  await tab("封面");
  await loc(".cv-stage canvas").nth(1).waitFor();
  await loc(".compare-controls .icon").first().click();
  await saved(() => loc('.cv-tools [name="text"]').click());
  await loc(".compare-focus").last().click();
  changed = await saved(() => input("cover-text").fill("Hello, world"));
  const title = changed.covers["zh-CN"].art.layers[0];
  assert.notEqual(title.text, "Hello, world");
  assert.equal(changed.settings.regions["en-US"].coverTexts[title.id], "Hello, world");
  await loc(".compare-link").click();
  changed = await saved(async () => { await input("x").fill("450"); await input("x").blur(); });
  assert.equal(changed.covers["zh-CN"].art.layers[0].x, title.x);
  assert.equal(changed.covers["en-US"].art.layers[0].x, 450);
  await loc(".compare-link").click();
  changed = await saved(async () => { await input("fontSize").fill("118"); await input("fontSize").blur(); });
  assert.equal(changed.covers["zh-CN"].art.layers[0].fontSize, 118);
  assert.equal(changed.covers["en-US"].art.layers[0].fontSize, 118);
  assert.equal(changed.covers["en-US"].art.layers[0].text, "Hello, world");
  await shot("cover");
  await loc(".compare-controls .icon").nth(1).click();
  await handle.press("ArrowLeft");
  await handle.dblclick();
  assert.equal(await handle.getAttribute("aria-valuenow"), "50");
  await loc(".compare-toggle").click();
  assert.equal(await loc(".cv-paper").count(), 1);
  await tab("视频");
  await loc(".video-language select").waitFor();
  assert.equal(await loc(".tracks").count(), 1);
  await page.reload();
  await loc(".video-language select").selectOption("compare");
  await left.locator(".film").first().waitFor();
  const reopened = await api(route);
  assert.equal(reopened.tracks["en-US"].pictureEnd, 2.7);
  assert.equal(reopened.tracks["en-US"].video[0].clip.source, blue.file);
  assert.equal(reopened.tracks["zh-CN"].pictureEnd, 3);
  await page.setViewportSize({ width: 2032, height: 1072 });
  await checkTimelineLayout();
  await shot("wide");
  await page.setViewportSize({ width: 1100, height: 800 });
  await checkTimelineLayout();
  await shot("compact");
  assert.deepEqual(errors, []);
  await browser.close();
  page = undefined;
  let job = await api("render?project=" + id, { draft: true });
  for (let i = 0; i < 150 && job.status === "running"; i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    job = await api("job?id=" + job.id);
  }
  assert.equal(job.status, "done", JSON.stringify(job));
  const movies = job.files.filter(file => file.endsWith(".mp4"));
  assert.equal(movies.length, 4);
  const sidecars = job.files.filter(file => file.endsWith(".srt"));
  assert.equal(sidecars.length, 2);
  for (const file of sidecars) {
    const captions = await readFile(file, "utf8");
    assert.ok(captions.includes(file.includes("en-US") ? "Greetings" : "你好，世界"));
  }
  for (const file of movies) {
    const english = file.includes("en-US");
    const duration = Number(execFileSync(ffprobe.path, ["-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=duration", "-of", "default=nw=1:nk=1", file]));
    assert.ok(Math.abs(duration - (english ? 2.7 : 3)) < 0.05, file + " · " + duration);
    const rgb = execFileSync(ffmpeg.path, ["-v", "error", "-i", file, "-frames:v", "1", "-vf", "scale=2:2",
      "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
    assert.ok(english ? rgb[2] > rgb[0] : rgb[0] > rgb[2], file);
  }
  console.log("Language comparison, media scoping, covers, persistence and four localized exports passed");
} catch (e) {
  if (page) await page.screenshot({ path: path.join(root, "failed.png") }).catch(() => {});
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
