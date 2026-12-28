import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";
import { chromium } from "playwright-core";

const root = await testDirectory("localization");
const { server, origin } = await startTestServer(root, 5339);
const headers = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function api(route, data, method = "POST") {
  const result = await fetch(origin + "/__scenotion/narration/" + route,
    data ? { headers, method, body: JSON.stringify(data) } : {});
  if (!result.ok) throw Error(await result.text());
  return result.json();
}

function resource(clan, tag, entries, modern = false) {
  const data = [modern ? "CLIFF 1.2" : "CLIFF 1.1", "namespace: scenotion", "clan: " + clan,
    "source-language: " + (clan === "editor" ? "en-US" : "zh-CN"), "target-language: " + tag];
  if (modern) data.push("format: mf1");
  for (const [group, id, source, value] of entries)
    data.push("", "[" + group + "]", "type: label", "", "<" + id + ">",
      "source: " + JSON.stringify(source), "target: " + JSON.stringify(value), "status: final");
  return { name: tag + ".cliff", mimeType: "text/plain", buffer: Buffer.from(data.join("\n") + "\n") };
}

let browser, page;
try {
  const item = await api("library", { action: "new", name: "CLIFF", sourceLanguage: "zh-CN" });
  const route = "studio?project=" + item.id;
  const { revision, script } = await api(route);
  script.lines = [{ id: "one", scene: "test", start: 0, end: 1, text: { "zh-CN": "示例" } }];
  await api(route, { revision, script }, "PUT");
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER } : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  setPageTimeouts(page, 12000);
  const url = origin + "/src/projects/footage?library=" + item.id;
  await page.goto(url);
  const loc = selector => page.locator(selector);
  await loc(".project-name").click();
  await loc(".project-settings").click();
  async function load(tab, file, values) {
    await loc(".project-dialog").getByRole("tab", { name: tab }).click();
    if (values) {
      await loc(".cliff-params summary").click();
      await loc(".cliff-params textarea").fill(JSON.stringify(values));
    }
    await loc(".cliff-import input[type=file]").setInputFiles(file);
    const result = loc(".cliff-import [role=status]");
    await result.waitFor();
    assert.match(await result.innerText(), /保存后生效/);
  }
  await loc(".project-dialog").getByRole("tab", { name: "项目界面翻译" }).click();
  const [template] = await Promise.all([
    page.waitForEvent("download"),
    loc(".cliff-import").getByRole("button", { name: "下载模板" }).click(),
  ]);
  const dictionary = await readFile(await template.path(), "utf8");
  assert.match(dictionary, /^CLIFF 1\.2\n/);
  assert.match(dictionary, /target-language: ja-JP/);
  assert.ok(dictionary.includes("<materials>") && !dictionary.includes("项目素材"));
  await load("项目界面翻译", resource("editor", "it-IT", [["Workspace", "materials", "Project media", "Test UI"]]));
  await load("视频本地化", resource("video", "ja-JP", [
    ["Captions", "one", "示例", "{sample} caption"], ["Scenes", "codeWorkflow__title", "示例", "Test scene"],
  ], true), { sample: "Test" });
  await loc(".project-dialog button[type=submit]").click();
  await loc(".project-dialog").waitFor({ state: "hidden" });
  const saved = await api(route);
  assert.equal(saved.script.settings.regions["ja-JP"].scenes["codeWorkflow.title"], "Test scene");
  assert.equal(saved.tracks["ja-JP"].clips[0].text, "Test caption");
  assert.equal(saved.script.lines[0].translationStatus["ja-JP"], "final");
  assert.equal(saved.tracks["zh-CN"].clips[0].text, "示例");
  await page.goto(url + "&ui=it-IT&locale=ja-JP");
  await page.getByText("Test UI", { exact: true }).first().waitFor();
  assert.equal(await loc(".video-language select").inputValue(), "ja-JP");
  await loc(".app-menu").click();
  await loc(".plugin-button").click();
  await loc('[data-plugin="scenotion.ui-locales"] .pm-pick').click();
  await loc(".pm-tabs").getByText("设置", { exact: true }).click();
  const tags = await loc(".pm-settings select option").evaluateAll(entries => entries.map(o => o.value));
  assert.deepEqual(tags, ["zh-CN", "en-US", "ja-JP", "ko-KR", "ar-SA", "es-ES", "fr-FR", "pt-BR", "ru-RU", "de-DE", "it-IT"]);
  const config = await api("plugins?project=" + item.id);
  await api("plugins?project=" + item.id, { action: "save", scope: "project", revision: config.revision,
    profiles: config.profiles, selection: { "scenotion.ui-locales": false, "scenotion.video-locales": false, "scenotion.cliff": false } });
  await page.reload();
  await page.getByText("项目素材", { exact: true }).first().waitFor();
  assert.equal(await loc(".video-language").count(), 0);
  assert.deepEqual((await api(route)).script.settings.regions, saved.script.settings.regions);
  for (const directory of ["studio-profile", "review-workspace"]) {
    const folder = path.join("examples/plugins", directory);
    const files = await Promise.all((await readdir(folder)).map(async name =>
      ({ name, text: await readFile(path.join(folder, name), "utf8") })));
    const upload = { files };
    const { digest, manifest } = await api("plugins", { action: "inspect", upload });
    await api("plugins", { action: "install", upload, digest, trust: !!manifest.entries,
      revision: (await api("plugins")).revision });
    const project = "plugins?project=" + item.id;
    const settings = await api(project);
    await api(project, { action: "save", scope: "project", revision: settings.revision,
      profiles: settings.profiles, selection: { ...settings.project, [manifest.id]: true } });
    await page.goto(url);
    if (directory === "studio-profile") {
      await loc(".preview").waitFor();
      assert.ok((await loc(".properties").boundingBox()).x < (await loc(".preview").boundingBox()).x);
      assert.equal(await loc(".preview .play svg path").getAttribute("d"), manifest.resources.appearance.icons.play);
      assert.equal(await loc(".preview").evaluate(el => getComputedStyle(el).borderRadius), "3px");
      await page.screenshot({ path: path.join(root, "profile.png") });
    } else {
      await loc(".review canvas").waitFor();
      assert.ok((await loc(".review canvas").boundingBox()).height > 500);
      await page.keyboard.press("ArrowRight");
      assert.equal(await loc(".workspace").count(), 0);
      await loc(".plugin-button").click();
      await loc(".plugin-manager").waitFor();
      // An uncaught render failure must restore the base view without disabling
      // the other active packages.
      const bad = { files: files.map(f => f.name === "editor.ts"
        ? { ...f, text: f.text.replace('if (!host) return null;', 'throw Error("review failed");') } : f) };
      const inspected = await api("plugins", { action: "inspect", upload: bad });
      await api("plugins", { action: "install", upload: bad, digest: inspected.digest, trust: true,
        revision: (await api("plugins")).revision });
      await page.goto(url);
      await loc(".workspace").waitFor();
      await loc(".notice").filter({ hasText: "review failed" }).waitFor();
      assert.equal(await loc(".preview .play svg path").getAttribute("d"), "M6 4 L20 12 L6 20 Z M3 4 V20");
      await page.goto(url + "&safe=1");
      await loc(".workspace").waitFor();
      assert.equal(await loc(".review").count(), 0);
    }
  }
  console.log("Style profile, workspace takeover and safe recovery passed");
  assert.deepEqual(errors, []);
  console.log("CLIFF import, language selection, persistence and disabled-plugin recovery passed");
} catch (error) {
  console.error(root, (await page?.locator("body").innerText())?.slice(-800));
  await page?.screenshot({ path: path.join(root, "failure.png") });
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
