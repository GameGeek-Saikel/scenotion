import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright-core";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("storyboard");
const { server, origin } = await startTestServer(root, 5472);
const base = origin + "/__scenotion/narration/";
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function api(route, data, method = "POST") {
  const r = await fetch(base + route, data ? { method, headers, body: JSON.stringify(data) } : {});
  if (!r.ok) throw Error(await r.text());
  return r.json();
}

let browser, page;
try {
  const { id } = await api("library", { action: "new", name: "清晨的街道", sourceLanguage: "zh-CN" });
  const studio = "studio?project=" + id;
  const config = "plugins?project=" + id;
  const url = origin + "/src/projects/footage?library=" + id;
  async function plugin(name, enabled) {
    const current = await api(config);
    await api(config, { action: "save", scope: "project", revision: current.revision,
      selection: { ...current.project, ["scenotion." + name]: enabled }, profiles: current.profiles });
  }
  async function asset(audio) {
    const name = audio ? "街道环境声.wav" : "路灯.mp4";
    const file = path.join(root, name);
    execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i",
      audio ? "sine=frequency=330" : "testsrc2=size=320x180:rate=24", "-t", "6", file], { windowsHide: true });
    const params = new URLSearchParams({ project: id, audio: audio ? "1" : "0", name });
    const r = await fetch(base + "footage?" + params, {
      method: "POST", headers: { ...headers, "content-type": "application/octet-stream" }, body: await readFile(file),
    });
    if (!r.ok) throw Error(await r.text());
    return (await r.json()).file;
  }
  const sound = await asset(true);
  const video = await asset(false);
  const pictures = ["png", "jpg", "webp"].map((ext, i) => {
    const file = path.join(root, "sketch." + ext);
    execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i",
      "testsrc2=size=" + (256 + i * 64) + "x144", "-frames:v", "1", file], { windowsHide: true });
    return file;
  });
  const mediaHeaders = { ...headers, "content-type": "application/octet-stream" };
  const upload = base + "storyboard-image?project=" + id;
  assert.equal((await fetch(upload, { method: "POST", headers: mediaHeaders, body: "<svg/>" })).status, 415);
  assert.equal((await fetch(upload + "&file=../project.scenotion")).status, 400);
  const { script, revision } = await api(studio);
  script.markers = [{ time: 0, name: "剪辑标记", duration: 0.5, notes: "检查街道声" }];
  script.video = [{ id: "film", source: video, in: 0, out: 6, speed: 1 }];
  await api(studio, { script, revision }, "PUT");
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER } : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1360, height: 840 } });
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  setPageTimeouts(page, 12000);
  const loc = selector => page.locator(selector);
  const field = name => loc('.plugin-page [name="' + name + '"]');
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const tab = name => page.getByRole("tab", { name, exact: true }).click();
  const saved = async () => {
    await page.getByText("已保存到项目", { exact: true }).waitFor();
    await loc(".editor-tabs button:disabled").first().waitFor({ state: "hidden" });
    return (await api(studio)).script;
  };
  const snapshot = name => page.screenshot({ path: path.join(root, name + ".png"), animations: "disabled" });
  async function dragSplit(side, dx) {
    const box = await loc(".sb-split-" + side).boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 8 });
    await page.mouse.up();
  }
  const size = async selector => (await loc(selector).boundingBox()).width;
  const toggle = key => loc(".view-menu-list button[data-pane=" + key + "]").click();
  await page.goto(url);
  await loc(".timeline").waitFor();
  const videoTop = (await loc(".preview").boundingBox()).y;
  const rulerHeight = (await loc(".ruler").boundingBox()).height;
  const videoWidth = await size(".library");
  const headerHeight = (await loc(".preview .pane-title").boundingBox()).height;
  assert.deepEqual(await loc(".editor-tabs button").allTextContents(), ["脚本", "视频", "调色", "封面"]);
  await tab("脚本");
  await loc(".sb-empty").waitFor();
  const layout = await loc(".sb-layout").boundingBox();
  assert.ok(layout.height > 700 && layout.width > 1300);
  assert.equal(layout.y, videoTop);
  assert.equal(await loc(".sb-toolbar").count(), 0);
  assert.equal((await loc(".sb-writing .pane-title").boundingBox()).height, headerHeight);
  assert.equal(await loc(".sb-layout .splitter").count(), 2);
  await snapshot("empty");
  assert.equal(await loc(".sb-ai, .sb-brief").count(), 0);
  const left = await size(".sb-writing"), right = await size(".sb-list");
  await dragSplit("writing", 52);
  await dragSplit("board", -46);
  assert.ok(Math.abs(await size(".sb-writing") - left - 52) < 2);
  assert.ok(Math.abs(await size(".sb-list") - right - 46) < 2);
  await loc(".view-menu").click();
  await toggle("shot");
  assert.equal(await loc(".sb-empty").isVisible(), false);
  await toggle("board");
  assert.equal(await loc(".sb-layout .splitter").count(), 0);
  assert.ok(await loc(".view-menu-list [data-pane=writing]").isDisabled());
  await toggle("shot");
  await page.keyboard.press("Escape");
  const twoPanes = await size(".sb-writing");
  await tab("视频");
  await loc(".preview").waitFor();
  assert.ok(Math.abs(await size(".library") - videoWidth) < 2);
  await page.reload();
  await tab("脚本");
  await loc(".sb-empty").waitFor();
  assert.equal(await loc(".sb-list").count(), 0);
  assert.ok(Math.abs(await size(".sb-writing") - twoPanes) < 2);
  await loc(".view-menu").click();
  await toggle("board");
  await page.keyboard.press("Escape");
  assert.ok(Math.abs(await size(".sb-writing") - left - 52) < 2);
  await loc(".sb-list .pane-title h2").dblclick();
  assert.ok(await size(".sb-list") > 1300);
  await page.keyboard.press("Escape");
  await loc(".sb-split-writing").dblclick();
  assert.ok(Math.abs(await size(".sb-writing") - left) < 2);
  await loc(".sb-split-board").press("ArrowLeft");
  assert.ok(Math.abs(await size(".sb-list") - right - 54) < 2);
  await loc(".view-menu").click();
  await loc(".view-menu-list .reset-layout").click();
  assert.ok(Math.abs(await size(".sb-list") - right) < 2);
  await click("音乐");
  await field("music").fill("轻快的脚步，第二个镜头切入街道声。");
  await field("soundtrack").selectOption(sound);
  await page.waitForFunction(() => document.querySelector(".sb-asset audio")?.duration > 5);
  assert.equal((await saved()).originals?.length ?? 0, 0);
  await click("在播放头处加入音轨");
  await loc(".notice").filter({ hasText: "已加入音轨" }).waitFor();
  assert.equal((await api(studio)).script.originals[0].role, "music");
  await click("大纲");
  await field("outline").fill("沿着路灯，跟随第一位行人。");
  await loc(".sb-text-pin").click();
  await click("正文");
  const text = "凌晨五点，街灯还亮着。\n\n第一缕阳光照进了早餐铺。";
  await field("draft").fill(text);
  const written = (await saved()).storyboard;
  assert.equal(written.draft, text);
  assert.equal(written.shots.length, 0);
  await click("拆成分镜");
  await loc(".sb-row").nth(1).waitFor();
  assert.equal(await field("draft").inputValue(), text);
  await field("scene").fill("清晨 · 街角");
  await field("visual").fill("远景。沿着路灯缓慢向下摇，焦点落到第一位行人身上。");
  await field("sound").fill("脚步声渐近，远处有自行车铃声。");
  await field("duration").fill("2.5");
  await field("picture").selectOption(video);
  await loc(".sb-asset video").waitFor();
  await click("标记全部镜头");
  const first = await saved();
  assert.equal(first.storyboard.shots[0].picture, video);
  assert.equal(first.storyboard.shots[0].dialogue, text.split("\n")[0]);
  assert.equal(first.storyboard.shots[0].duration, 2.5);
  assert.deepEqual(first.markers, script.markers);
  assert.deepEqual(first.video, script.video);
  assert.equal(first.lines.length, 0);
  await snapshot("writing");
  await field("story-images").setInputFiles(pictures.slice(0, 2));
  await loc(".sb-image-strip button").nth(1).click();
  await click("设为主图");
  const withImages = await saved();
  const images = withImages.storyboard.shots[0].images;
  assert.deepEqual(images.map(img => img.name), ["sketch.jpg", "sketch.png"]);
  assert.equal(withImages.storyboard.shots[0].picture, video);
  assert.deepEqual(withImages.video, first.video);
  assert.deepEqual(new Uint8Array(await (await fetch(upload + "&file=" + images[0].file)).arrayBuffer()),
    new Uint8Array(await readFile(pictures[1])));
  await loc(".sb-image-main").click();
  await loc(".sb-image-full").waitFor();
  await page.keyboard.press("ArrowRight");
  assert.equal(await loc(".sb-image-full").getAttribute("alt"), "sketch.png");
  await page.keyboard.press("Escape");
  await loc(".sb-image-full").waitFor({ state: "hidden" });
  for (const type of ["drop", "paste"]) {
    const name = type + ".webp";
    await loc(".sb-images").evaluate((el, args) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(args.bytes), c => c.charCodeAt(0))], args.name, { type: "image/webp" }));
      el.dispatchEvent(args.type === "drop" ? new DragEvent("drop", { dataTransfer: data, bubbles: true }) :
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    }, { type, name, bytes: (await readFile(pictures[2])).toString("base64") });
    await loc(".sb-image-strip button").nth(2).click();
    assert.equal((await saved()).storyboard.shots[0].images[2].name, name);
    await loc(".sb-image-tools button[title='解除当前图片关联']").click();
    assert.equal((await saved()).storyboard.shots[0].images.length, 2);
  }
  await loc(".sb-editor button[title='下移镜头']").click();
  assert.equal((await saved()).storyboard.shots[1].id, first.storyboard.shots[0].id);
  await loc(".project-name").click();
  await loc('.project-name-list [aria-keyshortcuts="Control+z"]').click();
  await page.waitForFunction(() => document.querySelector(".sb-row")?.innerText.includes("清晨"));
  await tab("视频");
  await loc(".sb-pin").last().waitFor();
  assert.equal((await loc(".ruler").boundingBox()).height, rulerHeight);
  assert.ok(await loc(".viewer-scale").evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".preview .screen canvas");
    return canvas && canvas.getContext("2d").getImageData(80, 80, 1, 1).data[3] > 0;
  });
  const preview = await loc(".preview .screen canvas").evaluate(canvas => canvas.toDataURL().split(",")[1]);
  if (await loc(".capture-frame").isVisible()) await loc(".capture-frame").click();
  await loc(".sb-capture").click();
  await loc(".sb-frame").waitFor();
  await loc(".sb-frame").evaluate(img => img.decode());
  assert.ok(await loc("dialog:has(.sb-frame)").evaluate(dialog =>
    dialog.scrollWidth <= dialog.clientWidth && dialog.scrollHeight <= dialog.clientHeight));
  await loc("select[name=story-target]").selectOption(first.storyboard.shots[1].id);
  await snapshot("capture");
  await loc(".sb-attach").click();
  await loc(".sb-frame").waitFor({ state: "hidden" });
  const captured = (await api(studio)).script.storyboard.shots[1].images[0];
  assert.match(captured.file, /\.png$/);
  const png = await (await fetch(upload + "&file=" + captured.file)).arrayBuffer();
  assert.ok(Buffer.from(png).equals(Buffer.from(preview, "base64")), "Capture must match the preview canvas");
  if (await loc(".capture-frame").isVisible()) await loc(".capture-frame").click();
  await loc(".sb-capture").click();
  await loc("select[name=story-target]").selectOption(first.storyboard.shots[0].id);
  await loc("dialog:has(.sb-frame) input[type=checkbox]").check();
  await loc(".sb-attach").click();
  await loc(".sb-frame").waitFor({ state: "hidden" });
  const withCover = (await api(studio)).script.storyboard.shots[0];
  assert.deepEqual(withCover.images, [captured, ...images]);
  assert.equal(withCover.picture, video);
  await loc(".project-name").click();
  const undo = page.waitForResponse(r => r.url().includes("/studio?") && r.request().method() === "PUT");
  await loc('.project-name-list [aria-keyshortcuts="Control+z"]').click();
  assert.deepEqual((await (await undo).json()).script.storyboard.shots[0].images, images);
  assert.equal((await api(studio)).script.video.length, 1);
  assert.equal(await loc(".ruler-marker").count(), 1);
  for (const pinned of [true, false]) {
    await loc(".sb-marker-menu").click();
    const write = page.waitForResponse(r => r.url().includes("/studio?") && r.request().method() === "PUT");
    await loc(".sb-marker-menu-list button").filter({ hasText: "正文" }).click();
    const saved = (await (await write).json()).script;
    assert.equal(saved.storyboard.markers.draft !== undefined, pinned);
    assert.deepEqual(saved.markers, script.markers);
  }
  const stack = loc(".ruler-stack[data-mixed=true]");
  const normal = stack.locator(".ruler-marker");
  const outline = stack.locator(".sb-pin").first();
  const shot = stack.locator(".sb-pin").last();
  const ref = loc("#sb-reference");
  const transparentPins = () => loc(".ruler-stack, .ruler-choice, .ruler-choice button").evaluateAll(nodes =>
    nodes.every(el => getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)" && getComputedStyle(el).boxShadow === "none"));
  assert.ok(await transparentPins());
  assert.equal(await stack.locator("button:visible").count(), 1);
  const folded = await stack.boundingBox();
  const range = await loc(".ruler-marker-range").boundingBox();
  const ruler = await loc(".ruler").boundingBox();
  await stack.hover();
  await ref.getByText("检查街道声").waitFor();
  assert.ok(await transparentPins());
  assert.equal(await stack.locator("button:visible").count(), 3);
  const opened = await stack.boundingBox();
  assert.ok(opened.width > folded.width && opened.x >= ruler.x && opened.y === folded.y);
  assert.deepEqual(await loc(".ruler-marker-range").boundingBox(), range);
  const clockBeforeHover = await loc(".ruler-timecode").inputValue();
  await outline.hover();
  await ref.getByText(/沿着路灯，跟随第一位行人/).waitFor();
  assert.equal(await ref.locator("img").count(), 0);
  await shot.hover();
  await ref.getByText(/街灯还亮着/).waitFor();
  assert.ok(await transparentPins());
  const previewBox = await ref.boundingBox();
  assert.ok(previewBox.y + previewBox.height <= ruler.y);
  assert.equal(await ref.locator("article").count(), 1);
  assert.equal(await ref.locator("img").getAttribute("alt"), "sketch.jpg");
  assert.equal(await loc(".ruler-timecode").inputValue(), clockBeforeHover);
  assert.equal(await loc(".marker-editor").count(), 0);
  await snapshot("reference");
  await normal.hover();
  await ref.getByText("检查街道声").waitFor();
  await normal.click();
  await loc(".marker-editor:popover-open").waitFor();
  await ref.waitFor({ state: "hidden" });
  assert.equal(await loc(".marker-editor [name=notes]").inputValue(), "检查街道声");
  await page.keyboard.press("Escape");
  await loc(".marker-editor").waitFor({ state: "hidden" });
  await page.mouse.move(1, 1);
  await loc(".ruler-stack[data-mixed=true][data-expanded=false]").waitFor();
  assert.deepEqual(await stack.boundingBox(), folded);
  await normal.focus();
  await normal.press("ArrowRight");
  await ref.getByText(/沿着路灯，跟随第一位行人/).waitFor();
  await page.keyboard.press("ArrowRight");
  await ref.getByText(/街灯还亮着/).waitFor();
  await shot.click();
  assert.equal(await loc(".marker-editor").count(), 0);
  await page.mouse.move(1, 1);
  await ref.waitFor({ state: "hidden" });
  assert.equal(await stack.locator("button:visible").count(), 1);
  await loc(".sb-pin").last().hover();
  await ref.getByText("第一缕阳光照进了早餐铺。").waitFor();
  await ref.locator("button").click();
  await loc(".sb-image-main img").waitFor();
  assert.equal(await loc(".sb-image-main img").getAttribute("alt"), captured.name);
  await field("visual").fill("特写，蒸汽升起。");
  const changed = await saved();
  assert.equal(changed.storyboard.shots[1].visual, "特写，蒸汽升起。");
  await page.reload();
  await tab("脚本");
  assert.equal(await field("draft").inputValue(), text);
  assert.equal(await loc(".sb-row-cover").first().getAttribute("alt"), "sketch.jpg");
  await loc(".project-name").click();
  await loc(".project-settings").click();
  await tab("视频本地化");
  const doc = ["CLIFF 1.1", "namespace: scenotion", "clan: video", "source-language: zh-CN",
    "target-language: en-US", "", "[Scenes]", "type: label", "", "<intro>",
    'source: "早晨"', 'target: "Morning"', "status: final", "", "[Storyboard]", "type: label", "", "<visual__" + first.storyboard.shots[0].id + ">",
    "source: " + JSON.stringify(first.storyboard.shots[0].visual), 'target: "Wide shot"', "status: final", ""];
  await loc(".cliff-import input[type=file]").setInputFiles({
    name: "story.cliff", mimeType: "text/plain", buffer: Buffer.from(doc.join("\n")),
  });
  await loc(".cliff-import [role=status]").filter({ hasText: "保存后生效" }).waitFor();
  await loc(".project-dialog button[type=submit]").click();
  await loc(".project-dialog").waitFor({ state: "hidden" });
  assert.equal(await loc(".sb-ai").count(), 0);
  assert.equal(await loc(".sb-language,.sb-original,[name=story-locale]").count(), 0);
  assert.deepEqual((await api(studio)).script.storyboard, changed.storyboard);
  await tab("视频");
  const language = loc(".preview .video-language select");
  await language.selectOption("en-US");
  assert.equal(await language.inputValue(), "en-US");
  await stack.hover();
  await shot.hover();
  await ref.getByText(first.storyboard.shots[0].dialogue).waitFor();
  await ref.getByText(first.storyboard.shots[0].visual).waitFor();
  assert.equal(await ref.locator("img").getAttribute("alt"), "sketch.jpg");
  await page.mouse.move(1, 1);
  await ref.waitFor({ state: "hidden" });
  await tab("脚本");
  assert.equal(await field("draft").inputValue(), text);
  assert.equal(await field("visual").inputValue(), first.storyboard.shots[0].visual);
  assert.equal(await field("dialogue").inputValue(), first.storyboard.shots[0].dialogue);
  await page.goto(url + "&ui=en-US&locale=en-US");
  await tab("Script");
  assert.equal(await field("dialogue").inputValue(), first.storyboard.shots[0].dialogue);
  await loc(".sb-page").waitFor();
  await page.setViewportSize({ width: 1024, height: 720 });
  assert.ok((await loc(".appbar .view-menu").boundingBox()).y >= 0);
  assert.ok((await loc(".sb-list").boundingBox()).x < 870);
  assert.ok(await loc(".editor-page").evaluate(el => el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight));
  await snapshot("english");
  for (const width of [900, 720]) {
    await page.setViewportSize({ width, height: 720 });
    await snapshot("english-" + width);
    const bar = await loc(".appbar .editor-tabs").boundingBox();
    const mcp = await loc(".appbar .mcp-button").boundingBox();
    assert.ok(bar.x + bar.width <= mcp.x);
    assert.ok(mcp.x + mcp.width <= (await loc(".appbar .view-menu").boundingBox()).x);
    assert.ok(await loc(".appbar .editor-tabs").evaluate(el => el.scrollWidth === el.clientWidth));
    assert.ok(await loc(".sb-list .pane-title").evaluate(el => el.scrollWidth === el.clientWidth));
  }
  await page.setViewportSize({ width: 1024, height: 720 });
  await field("dialogue").fill("The lights are still on.");
  await page.keyboard.press("Control+s");
  await page.getByText("Saved to project", { exact: true }).waitFor();
  const shared = (await api(studio)).script.storyboard;
  assert.equal(shared.shots[0].dialogue, "The lights are still on.");
  await page.goto(url + "&locale=zh-CN");
  await tab("脚本");
  assert.equal(await field("dialogue").inputValue(), shared.shots[0].dialogue);
  assert.equal(await field("draft").inputValue(), text);
  await plugin("storyboard", false);
  await page.goto(url);
  await loc(".timeline").waitFor();
  assert.deepEqual(await loc(".editor-tabs button").allTextContents(), ["视频", "调色", "封面"]);
  assert.equal(await loc(".sb-pin").count(), 0);
  assert.equal(await loc(".sb-capture").count(), 0);
  assert.equal((await fetch(upload, { method: "POST", headers: mediaHeaders, body: await readFile(pictures[0]) })).status, 409);
  assert.deepEqual((await api(studio)).script.storyboard, shared);
  const blocked = await api(studio);
  delete blocked.script.storyboard;
  await assert.rejects(api(studio, blocked, "PUT"), /scenotion.storyboard/);
  await plugin("storyboard", true);
  await plugin("ai", false);
  await plugin("video-locales", false);
  await page.reload();
  await tab("脚本");
  await loc(".sb-editor").waitFor();
  assert.equal(await loc(".sb-ai,.sb-language,.mcp-button").count(), 0);
  assert.equal(await field("visual").inputValue(), first.storyboard.shots[0].visual);
  assert.ok(await loc('.sb-editor button[title="移除镜头"]').isEnabled());
  // Simulate a second client writing after typing begins but before autosave.
  let competing = true;
  await page.route("**/studio?project=*", async route => {
    if (competing && route.request().method() === "PUT") {
      competing = false;
      const other = await api(studio);
      other.script.storyboard.draft = "其他编辑器的新稿";
      await api(studio, { script: other.script, revision: other.revision }, "PUT");
    }
    await route.continue();
  });
  await field("draft").fill("本地未保存的内容");
  await loc(".sb-failed").waitFor();
  assert.equal(await field("draft").inputValue(), "本地未保存的内容");
  assert.equal((await api(studio)).script.storyboard.draft, "其他编辑器的新稿");
  page.once("dialog", dialog => dialog.accept());
  await click("载入已保存版本");
  assert.equal(await field("draft").inputValue(), "其他编辑器的新稿");
  await tab("视频");
  if (await loc(".capture-frame").isVisible()) await loc(".capture-frame").click();
  await loc(".sb-capture").click();
  await loc("select[name=story-target]").selectOption("");
  await loc(".sb-attach").click();
  await loc(".sb-frame").waitFor({ state: "hidden" });
  const created = (await api(studio)).script;
  assert.equal(created.storyboard.shots.length, 3);
  assert.equal(created.storyboard.shots[2].images.length, 1);
  assert.deepEqual(created.video, first.video);

  // A script-only project must work before any media, narration or clips exist.
  const empty = await api("library", { action: "new", name: "最后一班渡船", sourceLanguage: "zh-CN" });
  const planning = "studio?project=" + empty.id;
  const plan = await api(planning);
  const shots = [
    ["江面 · 日落", 4, "远景。最后一班渡船从暮色里驶来。", "每天傍晚六点，江上会响两声汽笛。", "远处传来两声汽笛，留出水声。"],
    ["旧码头", 3, "低机位。女孩的白鞋停在黄线前。", "今天，她比往常晚到了十分钟。", "脚步停住，钥匙轻响。"],
    ["旧码头", 5, "近景。跟着船工的手向右平移，停在一只空着的木凳上。焦点从缆绳移到凳面。", "“给你留的。今天怎么来晚了？”", "缆绳擦过木桩，江水拍岸。说完第一句，音乐渐弱。"],
    ["船舱 · 靠窗", 4, "特写。她从书包里取出一张旧船票。", "“我回去拿了样东西。”", "纸张展开的声音。"],
    ["船舱 · 靠窗", 6, "越肩。船票背面画着一大一小两个背影。", "那一年，他第一次带她过江。", "只留船舱的轻微震动。"],
    ["对岸 · 入夜", 5, "固定镜头。两个人并肩走下跳板。", "明天大桥通车，他也该下班了。", "最后一次汽笛声延续到黑场。"],
  ];
  plan.script.storyboard = {
    outline: "一张旧船票，送父亲结束最后一次摆渡。",
    draft: shots.map(([, , , line]) => line).join("\n\n"),
    music: "以汽笛声开场，过江时让音乐逐渐退到环境声背后。",
    shots: shots.map(([scene, duration, visual, dialogue, sound], i) => ({
      id: "ferry-" + i, scene, visual, dialogue,
      sound, duration, marker: "auto",
    })),
  };
  await api(planning, { script: plan.script, revision: plan.revision }, "PUT");
  await page.setViewportSize({ width: 1320, height: 780 });
  await page.goto(origin + "/src/projects/footage?library=" + empty.id);
  await tab("脚本");
  await loc(".sb-row").nth(2).click();
  assert.equal(await field("scene").inputValue(), "旧码头");
  await page.mouse.move(1, 1);
  await snapshot("storyboard");
  await loc(".view-menu").click();
  await loc(".view-menu-list [data-pane=writing]").waitFor();
  await snapshot("view");
  await loc(".view-menu-list .maximize-panel").click();
  assert.equal(await loc(".sb-layout .card").count(), 1);
  await page.keyboard.press("Escape");
  await dragSplit("writing", -86);
  await dragSplit("board", -58);
  await snapshot("resized");
  await loc(".view-menu").click();
  await loc(".view-menu-list .reset-layout").click();
  await loc(".view-menu").click();
  await toggle("shot");
  await page.keyboard.press("Escape");
  await tab("视频");
  await loc(".sb-pin").nth(5).waitFor();
  const positions = await loc(".sb-pin").evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().x));
  assert.ok(positions.every((x, i) => i === 0 || x > positions[i - 1] + 18), JSON.stringify(positions));
  await loc(".sb-pin").nth(4).hover();
  await ref.getByText(/第一次带她过江/).waitFor();
  await loc(".sb-pin").nth(2).hover();
  await ref.getByText(/给你留的/).waitFor();
  await snapshot("planning");
  await ref.locator("button").click();
  await field("scene").waitFor();
  assert.equal(await field("scene").inputValue(), "旧码头");
  await page.evaluate(() => {
    localStorage.setItem("scenotion.theme", "light");
    localStorage.setItem("scenotion.style.inspectorSide", "left");
    localStorage.setItem("scenotion.style.density", "comfortable");
    localStorage.setItem("scenotion.style.maximize", "disabled");
  });
  await page.reload();
  await tab("脚本");
  await loc(".sb-row").nth(2).click();
  assert.ok((await loc(".sb-list").boundingBox()).x < (await loc(".sb-writing").boundingBox()).x);
  await loc(".sb-editor .pane-title h2").dblclick();
  assert.equal(await loc(".sb-layout .card").count(), 3);
  const mirrored = await size(".sb-writing");
  await dragSplit("writing", 58);
  assert.ok(Math.abs(await size(".sb-writing") - mirrored + 58) < 2);
  await snapshot("light");
  await page.setViewportSize({ width: 720, height: 720 });
  await field("scene").waitFor();
  assert.ok(await loc(".editor-page").evaluate(el => el.scrollWidth === el.clientWidth));
  await snapshot("narrow");
  const long = "过江的最后一班船。\n".repeat(6000);
  await field("draft").focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(long);
  await page.getByText("已保存到项目", { exact: true }).waitFor();
  assert.equal((await api(planning)).script.storyboard.draft === long, true);
  await page.reload();
  await tab("脚本");
  assert.equal((await field("draft").inputValue()) === long, true);
  const end = await api(planning);
  end.script.storyboard.shots.push(
    { id: "near", duration: 1, scene: "岸边", marker: 20.2 },
    { id: "last", duration: 1, scene: "终场", marker: 22.04 },
  );
  await api(planning, { script: end.script, revision: end.revision }, "PUT");
  await page.reload();
  const rightStack = loc(".ruler-stack[data-shared=true]").last();
  await rightStack.hover();
  await rightStack.locator(".sb-pin").last().hover();
  await ref.getByText(/终场/).waitFor();
  const edge = await rightStack.boundingBox();
  const rail = await loc(".scroll .ruler").boundingBox();
  assert.ok(edge.x + edge.width <= rail.x + rail.width + 1);
  assert.equal(await loc(".ruler-stack[data-covered]").count(), 1);
  assert.ok(await transparentPins());
  await snapshot("right-edge");
  await page.mouse.move(1, 1);
  await ref.waitFor({ state: "hidden" });
  assert.equal(await loc(".ruler-stack[data-covered]").count(), 0);
  await rightStack.hover();
  await rightStack.locator(".sb-pin").last().dblclick();
  assert.equal(await field("scene").inputValue(), "终场");
  assert.deepEqual(errors, []);
  console.log("Storyboard, media, markers, CLIFF and plugin recovery passed");
} catch (error) {
  if (page) {
    console.error(error);
    console.error((await page.locator("body").innerText({ timeout: 2000 }).catch(() => "")).slice(0, 850));
    await page.screenshot({ path: path.join(root, "failure.png"), timeout: 3000 }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
