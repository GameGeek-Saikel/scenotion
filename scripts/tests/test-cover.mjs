import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { unzipSync } from "fflate";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("cover");
const { server, origin } = await startTestServer(root, 5480);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function api(route, data, method = "POST") {
  const r = await fetch(base + route, data ? { method, headers, body: JSON.stringify(data) } : {});
  if (!r.ok) throw Error(await r.text());
  return r.json();
}

let browser, page;
try {
  const { id } = await api("library", { action: "new", name: "星海之上", sourceLanguage: "zh-CN" });
  const studio = "studio?project=" + id;
  const url = origin + "/src/projects/footage?library=" + id;
  const settings = "plugins?project=" + id;
  async function plugin(name, enabled) {
    const config = await api(settings);
    await api(settings, { action: "save", scope: "project", revision: config.revision, profiles: config.profiles,
      selection: { ...config.project, ["scenotion." + name]: enabled } });
  }
  const { script, revision } = await api(studio);
  script.settings.languages.push("en-US");
  await api(studio, { script, revision }, "PUT");
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER } : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1360, height: 840 } });
  setPageTimeouts(page, 15000);
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  page.on("console", m => { if (m.type() === "error") console.error(m.text().slice(0, 240)); });
  const loc = s => page.locator(s);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const tab = name => page.getByRole("tab", { name, exact: true }).click();
  const input = name => loc('[name="' + name + '"]');
  const tool = name => loc('.cv-tools [name="' + name + '"]').click();
  const shot = name => page.screenshot({ path: path.join(root, name + ".png"), animations: "disabled" });
  const saved = async () => {
    await loc('.cv-page[aria-busy="false"]').waitFor();
    await loc(".editor-tabs button:disabled").first().waitFor({ state: "hidden" });
    return (await api(studio)).script;
  };
  const history = async key => {
    await loc(".project-name").click();
    await loc(`.project-name-list [aria-keyshortcuts~="Control+${key}"]`).click();
    await saved();
  };
  const delivery = async () => {
    await loc(".appbar .export").click();
    await loc(".dl-settings").waitFor();
    assert.deepEqual(await loc(".dl-settings .inspector-tabs button").allTextContents(), ["视频","音频","字幕","封面"]);
    assert.equal(await loc(".dl-settings .inspector-tabs [aria-selected=true]").textContent(), "封面");
    await input("covers").waitFor();
  };
  const queueJob = async name => {
    const count = (await api("queue?project=" + id)).length;
    await input("filename").fill(name);
    await loc(".dl-add").click();
    await loc(".dl-job").nth(count).waitFor();
  };
  const render = async () => {
    await loc(".dl-run-all").click();
    await page.waitForFunction(() => [...document.querySelectorAll(".dl-job")]
      .every(job => ["done", "error"].includes(job.dataset.status)), null, { timeout: 120000 });
    const jobs = await api("queue?project=" + id);
    for (const job of jobs) assert.equal(job.status, "done", job.error);
    return jobs;
  };
  const download = async name => {
    const [file] = await Promise.all([
      page.waitForEvent("download", { timeout: 30000 }),
      click(name),
    ]);
    return [file.suggestedFilename(), await readFile(await file.path())];
  };
  const open = async (suffix = "&locale=zh-CN") => {
    await page.goto(url + suffix);
    await tab("封面");
    await loc(".cv-stage canvas").waitFor();
  };
  await open();
  assert.ok(await loc(".appbar .export").isEnabled());
  assert.equal(await loc(".cv-toolbar [role=status], .cv-toolbar button[aria-label='撤销'], .cv-toolbar button[aria-label='重做'], .cv-toolbar button[aria-label='保存到项目']").count(), 0);
  assert.equal(await loc(".cv-export, .cv-start").count(), 0);
  await page.waitForFunction(() => {
    const el = document.querySelector(".cv-paper");
    return getComputedStyle(el).backgroundImage === "none" && getComputedStyle(el).boxShadow === "none" &&
      !el.querySelector("canvas").getContext("2d").getImageData(1, 1, 1, 1).data[3];
  });
  const checkGuides = async current => {
    const { box, outline, frames } = await loc(".cv-paper").evaluate(paper => ({
      box: paper.getBoundingClientRect().toJSON(),
      outline: getComputedStyle(paper).outlineStyle,
      frames: [...paper.querySelectorAll(".cv-aspect")].map(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const { borderStyle, pointerEvents } = getComputedStyle(el);
        return { ratio: el.dataset.ratio, x, y, width, height, borderStyle, pointerEvents };
      }),
    }));
    const [w, h] = current.split(":").map(Number);
    assert.ok(Math.abs(box.width - box.height * w / h) < 0.1);
    assert.equal(outline, "solid");
    const ratios = ["1:1", "16:9", "4:3", "3:4", "9:16"].filter(r => r !== current);
    assert.deepEqual(frames.map(f => f.ratio).sort(), ratios.sort());
    for (const f of frames) {
      const [rw, rh] = f.ratio.split(":").map(Number);
      const fit = Math.min(box.width / rw, box.height / rh);
      assert.equal(f.borderStyle, "dashed");
      assert.equal(f.pointerEvents, "none");
      assert.ok(Math.abs(f.width - fit * rw) < 0.1 && Math.abs(f.height - fit * rh) < 0.1,
        JSON.stringify({ box, f }));
      assert.ok(Math.abs(f.x + f.width / 2 - box.x - box.width / 2) < 0.1);
      assert.ok(Math.abs(f.y + f.height / 2 - box.y - box.height / 2) < 0.1);
    }
  };
  assert.equal(await input("cover-size").inputValue(), "1080x1080");
  assert.deepEqual(await input("cover-size").locator("option").allTextContents(), [
    "1:1 · 1080 × 1080", "16:9 · YouTube / 哔哩哔哩 · 1920 × 1080",
    "4:3 · 哔哩哔哩 / TikTok · 1440 × 1080", "3:4 · TikTok · 1080 × 1440", "9:16 · 1080 × 1920",
  ]);
  await page.waitForFunction(() => {
    const stage = document.querySelector(".cv-stage");
    const size = Math.min(stage.clientWidth, stage.clientHeight) - 68;
    return Math.abs(size - stage.querySelector(".cv-paper").clientWidth) <= 1;
  });
  await checkGuides("1:1");
  await shot("blank");
  assert.equal(await loc(".cv-ai, [name=cover-request]").count(), 0);
  assert.equal(await page.getByRole("button", { name: "刷新项目改动", includeHidden: true }).count(), 0);
  await click("缩小");
  await checkGuides("1:1");
  await click("适应画布");
  await click("比例参考框");
  assert.equal(await loc(".cv-aspect").count(), 0);
  assert.equal(await loc(".cv-paper").evaluate(el => getComputedStyle(el).outlineStyle), "solid");
  await click("比例参考框");
  assert.equal((await api(studio)).script.covers, undefined);
  await delivery();
  assert.ok(await input("covers").isDisabled());
  assert.ok(await loc(".dl-add").isDisabled());
  await page.keyboard.press("Escape");
  await loc(".cv-stage").waitFor();
  await input("cover-size").selectOption("1920x1080");
  assert.deepEqual((await saved()).covers["zh-CN"].outputs, [{ w: 1920, h: 1080 }]);
  await checkGuides("16:9");
  await tool("text");
  await saved();
  // Another editor saves the cover between the local edit and its autosave.
  await page.route(base + studio, async route => {
    if (route.request().method() === "PUT") {
      const other = await api(studio);
      other.script.covers["zh-CN"].art.layers[0].text = "外部保存的标题";
      await api(studio, other, "PUT");
    }
    await route.continue();
  });
  await input("cover-text").fill("尚未保存的标题");
  await loc(".cv-error").waitFor();
  await page.unroute(base + studio);
  assert.equal(await input("cover-text").inputValue(), "尚未保存的标题");
  assert.equal((await api(studio)).script.covers["zh-CN"].art.layers[0].text, "外部保存的标题");
  page.once("dialog", dialog => dialog.accept());
  await click("载入已保存版本");
  await saved();
  assert.equal(await input("cover-text").inputValue(), "外部保存的标题");
  await input("cover-text").fill("跨越星海");
  await input("layer-name").fill("主标题");
  const field = async (key, value) => {
    await input(key).fill(String(value));
    await input(key).press("Enter");
  };
  await field("x", 570);
  await field("y", 383);
  await field("w", 810);
  await field("h", 212);
  await field("fontSize", 174);
  await saved();
  await input("cover-language").selectOption("en-US");
  await loc(".cv-linked").waitFor();
  await input("cover-text").fill("Across the stars");
  const shared = await saved();
  assert.equal(shared.covers["zh-CN"].art.layers[0].text, "跨越星海");
  assert.equal(Object.values(shared.settings.regions["en-US"].coverTexts)[0], "Across the stars");
  await loc(".cv-linked").click();
  await tool("ellipse");
  const own = await saved();
  assert.equal(own.covers["en-US"].art.layers.length, 2);
  assert.equal(own.covers["en-US"].art.layers[0].text, "Across the stars");
  assert.equal(own.covers["zh-CN"].art.layers.length, 1);
  await input("cover-language").selectOption("zh-CN");
  await loc(".cv-linked").waitFor({ state: "hidden" });
  await tool("svg");
  const stars = Array.from({ length: 68 }, (_, i) =>
    `<circle cx="${(i * 79 + 41) % 640}" cy="${(i * i * 13 + 26) % 220}" r="${.4 + (i % 7) / 10}"/>`).join("");
  await input("cv-code").fill(`<svg viewBox="0 0 640 360">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#132543"/><stop offset=".26" stop-color="#132543"/><stop offset="1" stop-color="#306677"/></linearGradient>
      <linearGradient id="sun" x2="0" y2="1"><stop stop-color="#ffe7ad"/><stop offset="1" stop-color="#ff8052"/></linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#sky)"/>
    <g fill="#88cccf">${stars}</g>
    <circle cx="456" cy="146" r="96" fill="url(#sun)"/>
    <ellipse cx="456" cy="146" rx="158" ry="24" transform="rotate(-19 456 146)" fill="none" stroke="#fff1c7" stroke-width="3"/>
    <path d="M0 270L85 208 145 246 230 210 315 254 500 185 640 243V360H0Z" fill="#548c95"/>
    <path d="M0 314L170 189 380 324 640 170V360H0Z" fill="#36a9a4"/>
    <path d="M0 275L310 305 495 211 640 270V360H0Z" fill="#255466"/>
    <path d="M0 300L150 256 352 339 640 250V360H0Z" fill="#0f3049"/>
  </svg>`);
  await input("layer-name").fill("远山");
  await click("下移图层");
  await tool("text");
  await input("cover-text").fill("A C R O S S   T H E   S T A R S");
  await input("layer-name").fill("副标题");
  await field("x", 470);
  await field("y", 532);
  await field("w", 550);
  await field("h", 68);
  await field("fontSize", 33);
  await loc('.cv-color input[type=color]').first().fill("#8ae9e0");
  await click("下移图层");
  await loc(".cv-layer .cv-select").first().click();
  await loc('.cv-color input[type=color]').first().fill("#ffffff");
  await saved();
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".cv-stage canvas");
    return canvas.getContext("2d").getImageData(4,4,1,1).data[0] === 19;
  });
  await shot("design");
  for (const width of [800, 1024, 1360]) {
    await page.setViewportSize({ width, height: width === 1360 ? 840 : 650 });
    await page.waitForFunction(() => {
      const page = document.querySelector(".cv-page").getBoundingClientRect();
      const stage = document.querySelector(".cv-stage").getBoundingClientRect();
      const exportButton = document.querySelector(".appbar .export").getBoundingClientRect();
      const tabs = document.querySelector(".editor-tabs").getBoundingClientRect();
      return page.right <= window.innerWidth && page.bottom <= window.innerHeight &&
        stage.width > 260 && stage.height > 250 && tabs.right < exportButton.left && exportButton.right <= window.innerWidth;
    });
  }
  await loc(".cv-layer").first().locator("button").last().click();
  assert.ok(await input("cover-text").isDisabled());
  await loc(".cv-layer").first().locator("button").last().click();
  await click("编组");
  await saved();
  assert.equal(await loc('.cv-layer[data-child="true"]').count(), 1);
  await history("z");
  await loc('.cv-layer[data-child="true"]').waitFor({ state: "hidden" });
  await saved();
  await history("y");
  await loc('.cv-layer[data-child="true"]').waitFor();
  await saved();
  await click("取消编组");
  await tool("brush");
  const paper = await loc(".cv-stage canvas").boundingBox();
  const draw = async (x, y, toX, toY) => {
    await page.mouse.move(paper.x + paper.width * x, paper.y + paper.height * y);
    await page.mouse.down();
    await page.mouse.move(paper.x + paper.width * toX, paper.y + paper.height * toY, { steps: 8 });
    await page.mouse.up();
  };
  await draw(.15,.36,.44,.36);
  await tool("erase");
  await draw(.3,.32,.3,.42);
  await tool("select");
  await draw(.12,.28,.48,.45);
  await click("椭圆蒙版");
  const edited = (await saved()).covers["zh-CN"].art.layers.at(-1);
  assert.equal(edited.strokes.length, 2);
  assert.equal(edited.mask.ellipse, true);
  await click("移除蒙版");
  await saved();
  for (let i = 0; i < 4; i++) {
    await history("z");
    await saved();
  }
  assert.equal((await api(studio)).script.covers["zh-CN"].art.layers.at(-1).strokes, undefined);
  await tool("move");
  await tool("svg");
  await input("cv-code").fill('<svg viewBox="0 0 640 360"><rect width="640" height="360" fill="red"><animate attributeName="fill" from="red" to="blue" dur="2s" fill="freeze"/></rect></svg>');
  await field("time", 1);
  await saved();
  await page.waitForFunction(() => {
    const px = document.querySelector(".cv-stage canvas").getContext("2d").getImageData(4,4,1,1).data;
    return Math.abs(px[0] - 128) < 3 && Math.abs(px[2] - 128) < 3;
  });
  await click("删除图层");
  await tool("html");
  await input("cv-code").fill('<div class="test">HELLO</div><script>parent.attack=true</script>');
  await input("cv-css").fill(".test{height:100%;background:#ff0000;animation:shade 2s linear both}@keyframes shade{to{background:#0000ff}}");
  await saved();
  assert.equal(await page.evaluate(() => window.attack), undefined);
  await page.waitForFunction(() => {
    const px = document.querySelector(".cv-stage canvas").getContext("2d").getImageData(120,120,1,1).data;
    return Math.abs(px[0]-128) < 3 && Math.abs(px[2]-128) < 3;
  });
  await click("删除图层");
  await tool("motion");
  await loc('select[name="motion"]').waitFor();
  await page.getByText("自定义场景参数", { exact: true }).click();
  await input("variable-name").fill("titleText");
  await click("添加参数");
  await input("var-titleText").fill("远山");
  await input("time").fill("1.5");
  await input("time").press("Enter");
  const motion = (await saved()).covers["zh-CN"].art.layers.at(-1);
  assert.equal(motion.variables.titleText, "远山");
  assert.equal(motion.time, 1.5);
  await page.waitForFunction(() => {
    const px = document.querySelector(".cv-stage canvas").getContext("2d").getImageData(8,8,1,1).data;
    return px[0] !== 19 && px[0] !== 128;
  });
  await shot("motion");
  await click("删除图层");
  await input("cover-size").selectOption("1080x1920");
  await checkGuides("9:16");
  await input("cover-size").selectOption("1920x1080");
  assert.equal((await saved()).covers["zh-CN"].art.layers.at(-1).fontSize, 174);
  await loc(".cv-layer .cv-select").first().click();
  await delivery();
  assert.ok(await input("covers").isChecked());
  assert.ok(await loc(".cv-only").getAttribute("aria-pressed") === "true");
  await loc(".cv-proof img").waitFor();
  assert.equal(await input("cover-resolution").inputValue(), "1080p");
  assert.deepEqual(await input("cover-resolution").locator("option").allTextContents(), [
    "1080p · 短边 1080 px", "4K · 短边 2160 px", "8K · 短边 4320 px",
  ]);
  await input("cover-resolution").selectOption("4k");
  assert.match(await loc(".cv-proof-caption").innerText(), /4K · 3840 × 2160/);
  assert.deepEqual(await loc(".cv-sizes button span").allTextContents(), [
    "2160 × 2160", "3840 × 2160", "2880 × 2160", "2160 × 2880", "2160 × 3840",
  ]);
  await tab("视频");
  await loc(".dl-monitor .screen").first().waitFor({ state: "attached" });
  await tab("封面");
  await loc(".cv-proof img").waitFor();
  await input("covers").uncheck();
  assert.ok(await loc(".dl-add").isDisabled());
  await input("covers").check();
  await page.keyboard.press("Escape");
  await loc(".cv-stage").waitFor();
  assert.equal(await input("cover-size").inputValue(), "1920x1080");
  await loc(".canvas-options").click();
  await click("自定义尺寸");
  await input("cover-width").fill("320");
  await input("cover-height").fill("180");
  await click("应用尺寸");
  await saved();
  await checkGuides("16:9");
  await delivery();
  assert.equal(await input("cover-resolution").inputValue(), "4k");
  await input("cover-resolution").selectOption("1080p");
  await input("320x180").check();
  await input("1920x1080").uncheck();
  await input("1080x1920").uncheck();
  const extras = [];
  const formats = ["png", "jpeg", "webp", "avif", "jxl"];
  const advanced = () => loc(".dl-switch").getByText("高级", { exact: true }).click();
  const simple = () => loc(".dl-switch").getByText("简易", { exact: true }).click();
  const range = async (name, value) => {
    await input("cover-" + name).fill(String(value));
    assert.equal(await input("cover-" + name).inputValue(), String(value));
  };
  assert.equal(await input("cover-compression").count(), 0);
  await advanced();
  for (const format of formats) {
    await input("cover-format").selectOption(format);
    if (format === "png") {
      await range("compression", 0);
      await input("cover-interlaced").check();
    } else if (format === "jpeg") {
      await range("quality", 83);
      await input("cover-subsampling").selectOption("420");
      await input("cover-progressive").uncheck();
    } else if (format === "webp") {
      await range("quality", 77);
      await range("alpha-quality", 89);
      await range("effort", 3);
      await input("cover-lossless").check();
      assert.equal(await input("cover-alpha-quality").count(), 0);
      await simple();
      assert.equal(await input("cover-quality").count(), 0);
      assert.equal(await input("cover-effort").count(), 0);
      await advanced();
      assert.ok(await input("cover-lossless").isChecked());
    } else if (format === "avif") {
      await range("quality", 85);
      await range("speed", 9);
      await range("alpha-quality", 87);
      await input("cover-subsampling").selectOption("422");
      await input("cover-lossless").check();
      assert.equal(await input("cover-subsampling").count(), 0);
      await input("cover-lossless").uncheck();
      assert.equal(await input("cover-subsampling").inputValue(), "422");
    } else {
      await range("effort", 3);
      await range("decoding-speed", 2);
      await input("cover-progressive").check();
      await input("cover-lossless").check();
      assert.equal(await input("cover-decoding-speed").count(), 0);
    }
    await queueJob("星海之上-" + format.toUpperCase());
  }
  await input("cover-format").selectOption("jpeg");
  assert.equal(await input("cover-quality").inputValue(), "83");
  assert.equal(await input("cover-subsampling").inputValue(), "420");
  assert.ok(!await input("cover-progressive").isChecked());
  await input("cover-reset-encoding").click();
  assert.equal(await input("cover-quality").inputValue(), "92");
  assert.equal(await input("cover-subsampling").inputValue(), "444");
  assert.ok(await input("cover-progressive").isChecked());
  await input("cover-format").selectOption("png");
  assert.equal(await input("cover-compression").inputValue(), "0");
  assert.ok(await input("cover-interlaced").isChecked());
  await input("cover-reset-encoding").click();
  assert.equal(await input("cover-compression").inputValue(), "6");
  await simple();
  await input("cover-resolution").selectOption("8k");
  assert.match(await loc(".cv-proof-caption").innerText(), /8K · 7680 × 4320/);
  await queueJob("星海之上-8K");
  assert.match(await loc(".dl-job .dl-format").nth(5).innerText(), /PNG · 8K/);
  await input("cover-resolution").selectOption("1080p");
  await input("1920x1080").check();
  await input("1440x1080").check();
  await input("language").selectOption("*");
  await input("cover-preview-language").selectOption("en-US");
  await input("cover-format").selectOption("webp");
  assert.equal(await input("cover-quality").inputValue(), "92");
  await input("cover-format").selectOption("png");
  await input("cover-preview-language").selectOption("zh-CN");
  await queueJob("星海之上-多语言");
  const jobs = await render();
  assert.equal(jobs.length, 7);
  assert.equal(jobs[5].options.coverOptions["zh-CN"].resolution, "8k");
  assert.ok(jobs[5].files[0].endsWith("-cover-7680x4320.png"));
  const eight = await readFile(jobs[5].files[0]);
  assert.deepEqual([eight.readUInt32BE(16), eight.readUInt32BE(20)], [7680, 4320]);
  for (const [i, format] of formats.entries()) {
    assert.equal(jobs[i].files.length, 1);
    const file = path.basename(jobs[i].files[0]), image = await readFile(jobs[i].files[0]);
    assert.ok(file.endsWith("-1920x1080." + (format === "jpeg" ? "jpg" : format)), file);
    if (format === "png") {
      assert.equal(image.readUInt32BE(16), 1920);
      assert.equal(image[28], 1); // Adam7
      assert.ok(image.length > 1920 * 1080 * 4);
    }
    if (format === "jpeg") {
      const start = image.indexOf(Buffer.from([0xff, 0xc0]));
      assert.ok(start > 0);
      assert.equal(image[start + 11], 0x22); // 4:2:0
    }
    if (format === "webp") assert.equal(image.toString("ascii", 12, 16), "VP8L");
    if (format === "avif") {
      const av1 = image.indexOf("av1C");
      assert.ok(av1 > 0);
      assert.equal((image[av1 + 6] >> 2) & 3, 2); // 4:2:2
    }
    if (format === "jxl") assert.ok(image.toString("hex",0,2)==="ff0a" || image.toString("ascii",4,8)==="JXL ");
    if (["avif", "jxl"].includes(format)) extras.push({ name: file, mimeType: "image/" + format, buffer: image });
  }
  const [, all] = await download("将封面打包为 ZIP 下载");
  const archive = unzipSync(all);
  const files = Object.keys(archive);
  assert.equal(files.length, 4);
  assert.equal(files.filter(f => f.includes("-en-US-")).length, 1);
  assert.equal(files.filter(f => f.includes("-zh-CN-")).length, 3);
  const dims = files.filter(f => f.includes("-zh-CN-")).map(f => {
    const bytes = Buffer.from(archive[f]);
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  });
  assert.deepEqual(dims, [[1920,1080],[1920,1080],[1440,1080]]);
  assert.ok(files.some(f => f.endsWith("-zh-CN-cover-1920x1080-2.png")));
  await loc(".dl-job .dl-edit").nth(5).click();
  assert.equal(await input("cover-resolution").inputValue(), "8k");
  await click("取消");
  await loc(".dl-job .dl-edit").nth(2).click();
  assert.equal(await input("cover-resolution").inputValue(), "1080p");
  assert.equal(await input("cover-format").inputValue(), "webp");
  await advanced();
  assert.ok(await input("cover-lossless").isChecked());
  assert.equal(await input("cover-effort").inputValue(), "3");
  await input("cover-lossless").uncheck();
  assert.equal(await input("cover-quality").inputValue(), "77");
  assert.equal(await input("cover-alpha-quality").inputValue(), "89");
  await simple();
  assert.equal(await loc(".cv-sizes input:checked").count(), 1);
  await click("取消");
  await page.keyboard.press("Escape");
  await loc(".cv-stage").waitFor();
  await loc(".canvas-options").click();
  await input("cover-mode").selectOption("split");
  await page.keyboard.press("Escape");
  await input("cover-size").selectOption("1440x1080");
  await tool("rect");
  const split = (await saved()).covers["zh-CN"];
  assert.equal(split.variants["1440x1080"].layers.length, split.art.layers.length + 1);
  const alternate = await api(studio);
  alternate.script.covers["en-US"].art.background = "#123456";
  await api(studio, alternate, "PUT");
  const pulled = page.waitForResponse(base + studio);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await pulled;
  assert.equal(await input("cover-size").inputValue(), "1440x1080");
  const activeLayout = await api(studio);
  activeLayout.script.covers["zh-CN"].variants["1440x1080"].layers.at(-1).name = "新矩形";
  await api(studio, activeLayout, "PUT");
  await page.waitForFunction(() => document.querySelector('[name="layer-name"]')?.value === "新矩形");
  assert.equal(await input("cover-size").inputValue(), "1440x1080");
  assert.equal(await input("layer-name").inputValue(), "新矩形");
  await input("cover-file").setInputFiles(extras);
  await loc(".cv-layer[data-kind=image]").nth(1).waitFor();
  const decoded = (await saved()).covers["zh-CN"].variants["1440x1080"].layers.slice(-2);
  assert.ok(decoded.every(l => l.file.endsWith(".png")));
  await tool("select");
  const bounds = await loc(".cv-stage canvas").boundingBox();
  Object.assign(paper, bounds);
  await draw(.31, .34, .61, .63);
  await loc(".cv-selection button").nth(2).click();
  const cropped = (await saved()).covers["zh-CN"].variants["1440x1080"].layers.at(-1);
  assert.ok(cropped.crop.w < 1 && cropped.crop.h < 1);
  await click("重置裁切");
  await saved();
  await page.goto(origin);
  const tile = loc(".lib-frame img[alt='星海之上']");
  await tile.waitFor({timeout: 35000});
  await tile.evaluate(img => img.decode());
  assert.equal(await tile.evaluate(img => img.naturalWidth), 320);
  const file = path.join(root, "movie.mp4");
  const frame = archive[files.find(f => f.endsWith("-zh-CN-cover-1920x1080.png"))];
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "image2pipe", "-i", "pipe:0",
    "-vf", "tpad=stop_mode=clone:stop_duration=1", "-pix_fmt", "yuv420p", "-t", "1", file],
    { windowsHide: true, input: frame });
  const response = await fetch(base + "footage?project=" + id + "&name=Orbit.mp4", {
    method: "POST", headers: { ...headers, "content-type": "application/octet-stream" }, body: await readFile(file),
  });
  const asset = await response.json();
  const sequence = await api(studio);
  sequence.script.video = [{ id: "clip", source: asset.file, in: 0, out: 1, speed: 1 }];
  await api(studio, sequence, "PUT");
  await plugin("storyboard", false);
  await page.goto(url + "&locale=zh-CN");
  await loc(".cv-capture").waitFor();
  assert.equal(await loc(".sb-capture").count(), 0);
  await loc(".appbar .export").click();
  await input("container").waitFor();
  assert.equal(await loc(".dl-settings .inspector-tabs [aria-selected=true]").textContent(), "视频");
  await tab("封面");
  await input("covers").waitFor();
  assert.ok(await input("covers").isChecked());
  await input("covers").uncheck();
  assert.ok(await loc(".dl-add").isEnabled());
  await input("covers").check();
  await page.keyboard.press("Escape");
  await loc(".cv-capture").waitFor();
  await page.waitForFunction(() => document.querySelector(".preview .screen canvas")?.getContext("2d").getImageData(80,80,1,1).data[3]);
  await loc(".cv-capture").click();
  await loc(".cv-layer[data-kind=image]").waitFor();
  const attached = (await saved()).covers["zh-CN"].variants["320x180"].layers.at(-1).file;
  assert.match(attached, /\.png$/);
  await delivery();
  await input("preset").selectOption("master");
  await tab("封面");
  await input("covers").check();
  await input("1440x1080").uncheck();
  await input("320x180").uncheck();
  assert.equal(await loc(".cv-sizes label").count(), 6);
  assert.equal(await loc(".cv-sizes label").filter({has: input("320x180")}).textContent(), "16:9 · 自定义");
  assert.equal(await loc(".cv-sizes label").filter({has: input("1440x1080")}).textContent(), "4:3 · 哔哩哔哩 / TikTok");
  assert.equal(await loc(".cv-sizes label").filter({has: input("1080x1440")}).textContent(), "3:4 · TikTok");
  await input("1080x1440").check();
  await input("cover-resolution").selectOption("4k");
  await loc('.cv-sizes > div:has(input[name="1920x1080"]) button').click();
  await page.setViewportSize({width: 1640, height: 1040});
  await loc(".cv-proof img").waitFor();
  await input("cover-format").selectOption("png");
  await input("filename").fill("星海之上");
  await page.mouse.move(0,0);
  await shot("export");
  await advanced();
  await input("cover-format").selectOption("avif");
  assert.equal(await input("cover-speed").inputValue(), "9");
  await page.mouse.move(0,0);
  await loc(".cv-proof img").waitFor();
  await shot("encoding");
  await input("cover-format").selectOption("png");
  await simple();
  await tab("视频");
  await input("preset").selectOption("share");
  await input("scale").selectOption("0.25");
  await tab("封面");
  await queueJob("星海之上");
  const combined = (await render()).at(-1);
  assert.deepEqual(combined.files.map(f => path.basename(f)), [
    "星海之上.mp4", "星海之上-cover-3840x2160.png", "星海之上-cover-2160x2880.png",
  ]);
  const vertical = await readFile(combined.files[2]);
  assert.deepEqual([vertical.readUInt32BE(16), vertical.readUInt32BE(20)], [2160, 2880]);
  await loc(".cv-only").click();
  await input("320x180").check();
  await input("1920x1080").uncheck();
  await input("1080x1440").uncheck();
  await input("cover-format").selectOption("jxl");
  await page.keyboard.press("Escape");
  await saved();
  await page.waitForFunction(async url => (await (await fetch(url)).json()).delivery?.coverOptions?.["zh-CN"]?.format === "jxl", base + studio);
  await plugin("formats", false);
  await open();
  await delivery();
  assert.equal(await input("cover-format").locator("option").count(), 3);
  assert.equal(await input("cover-format").inputValue(), "png");
  await queueJob("Fallback");
  const fallback = (await render()).at(-1);
  assert.equal(await input("cover-resolution").inputValue(), "4k");
  assert.ok(fallback.files[0].endsWith("-3840x2160.png"));
  assert.equal((await api(studio)).delivery.coverOptions["zh-CN"].format, "jxl");
  await plugin("formats", true);
  await open();
  await delivery();
  assert.equal(await input("cover-format").inputValue(), "jxl");
  await advanced();
  assert.ok(await input("cover-lossless").isChecked());
  assert.equal(await input("cover-effort").inputValue(), "3");
  await page.keyboard.press("Escape");
  await page.goto(url + "&locale=en-US&ui=en-US");
  await tab("Cover");
  await loc(".cv-tools").waitFor();
  assert.equal(await loc(".cv-ai, [name=cover-request]").count(), 0);
  await plugin("video-locales", false);
  await open("&locale=en-US&ui=zh-CN");
  assert.equal(await input("cover-language").count(), 0);
  assert.equal(await loc(".cv-layer[data-kind=image]").count(), 1);
  await plugin("video-locales", true);
  await plugin("cover", false);
  await page.goto(url);
  await loc(".timeline").waitFor();
  assert.equal(await loc(".cv-capture").count(), 0);
  assert.deepEqual(await loc(".editor-tabs button").allTextContents(), ["视频", "调色"]);
  assert.equal((await fetch(base + "cover-image?project=" + id + "&file=" + attached)).status,409);
  await loc(".appbar .export").click();
  await loc(".dl-settings").waitFor();
  assert.equal(await loc(".dl-settings .inspector-tabs button").count(), 3);
  assert.ok(await loc(".dl-settings .dl-check input").first().isChecked());
  const blocked = await api(studio);
  delete blocked.script.covers;
  await assert.rejects(api(studio, blocked, "PUT"), /scenotion.cover/);
  assert.deepEqual(errors, []);
  console.log("Cover workspace, localization, layers, codecs, library and capture passed");
} catch (e) {
  if (page) {
    console.error((await page.locator("body").innerText({ timeout: 2000 }).catch(() => "")).slice(0, 980));
    await page.screenshot({path: path.join(root, "failure.png"), timeout: 3000}).catch(() => {});
  }
  throw e;
} finally {
  await browser?.close();
  await server.close();
}
