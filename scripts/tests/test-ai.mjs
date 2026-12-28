import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { mkdir, readFile, stat } from "node:fs/promises";
import { chromium } from "playwright-core";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { setPageTimeouts, startTestServer, testDirectory } from "../testServer.mjs";

const root = await testDirectory("ai");
const inbox = process.env.SCENOTION_AI_INBOX = path.join(root, "inbox");
await mkdir(inbox);
const { server, origin, port } = await startTestServer(root, 5456);
const base = origin + "/__scenotion/narration/";
const ui = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" };
async function post(route, body) {
  const r = await fetch(base + route, { method: "POST", headers: ui, body: JSON.stringify(body) });
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
async function configure(mode, enabled = true, project) {
  const route = "plugins" + (project ? "?project=" + project : "");
  const c = await (await fetch(base + route)).json();
  await post(route, { action: "save", scope: project ? "project" : "global", profiles: c.profiles,
    revision: c.revision, selection: { ...project ? c.project : c.global, "scenotion.ai": enabled },
    settings: { "scenotion.ai": { mode } } });
}
const clients = [];
let browser;
async function connect(context) {
  const client = new Client({ name: "ai-test", version: "1" });
  clients.push(client);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["scripts/mcp.mjs"],
    env: { SCENOTION_PORT: String(port), ...(context && { SCENOTION_CONTEXT: context }) } }));
  return client;
}
try {
  const pro = await connect();
  assert.deepEqual((await pro.listTools()).tools.map(t => t.name), ["guide", "project_context", "discover", "execute"]);
  assert.equal(pro.getServerCapabilities().prompts, undefined);
  const index = "scenotion://guide/index";
  assert.deepEqual((await pro.listResources()).resources.map(r => r.uri), [index]);
  assert.ok((await pro.readResource({ uri: index })).contents[0].text.includes("scenotion://guide/edit"));
  assert.match((await pro.readResource({ uri: "scenotion://guide/edit" })).contents[0].text, /split/);
  const client = await connect("full");
  const invoke = async (name, args, connection = client) => connection.callTool({ name, arguments: args });
  const call = async (name, args, connection = client) => {
    const r = await invoke(name, args, connection);
    const text = r.content[0].text;
    assert.ok(!r.isError, name + " " + text.slice(0, 1500));
    return JSON.parse(text);
  };
  const tools = await client.listTools();
  assert.equal(tools.tools.length, 24);
  assert.ok(tools.tools.find(t => t.name === "native_motion"));
  assert.ok(tools.tools.find(t => t.name === "cancel_render"));
  assert.match(tools.tools.find(t => t.name === "edit_timeline").description, /latest revision/);
  assert.equal((await client.listPrompts()).prompts.length, 12);
  assert.equal((await client.listResources()).resources.length, 12);
  assert.match((await pro.readResource({ uri: "scenotion://guide/three" })).contents[0].text, /new ThreeStage/);
  assert.match((await pro.readResource({ uri: "scenotion://guide/plugins" })).contents[0].text, /motionPresets/);
  assert.match(pro.getInstructions(), /edit_storyboard/);
  assert.match((await pro.readResource({ uri: "scenotion://guide/motion" })).contents[0].text, /project\/spin/);
  assert.match((await client.readResource({ uri: "scenotion://guide/edit" })).contents[0].text, /split/);
  assert.match((await client.getPrompt({ name: "generate", arguments: { brief: "Test" } })).messages[0].content.text, /Test/);
  browser = await chromium.launch(process.env.SCENOTION_BROWSER
    ? { executablePath: process.env.SCENOTION_BROWSER } : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  const home = await browser.newPage();
  setPageTimeouts(home, 15000);
  await home.goto(origin);
  const preferences = home.locator("dialog.sn-preferences");
  const tier = preferences.locator("select[name=tier]");
  async function openPreferences() {
    await home.locator(".lib-nav[title]").click();
    await preferences.locator(".pref-ai").click();
    assert.equal(await tier.inputValue(), "pro");
    assert.deepEqual(await tier.locator("option").allTextContents(), ["Pro", "Flash"]);
  }
  await openPreferences();
  await home.waitForFunction(() => document.querySelector("[data-mcp-config]")?.textContent.includes("SCENOTION_PORT"));
  const connection = JSON.parse(await preferences.locator("[data-mcp-config]").innerText()).mcpServers.scenotion;
  assert.equal(connection.command, process.execPath);
  assert.equal(connection.args[0], path.resolve("scripts/mcp.mjs"));
  assert.equal(connection.env.SCENOTION_PORT, String(port));
  await tier.selectOption("flash");
  await preferences.locator("footer button[type=button]").click();
  await openPreferences();
  await tier.selectOption("flash");
  assert.match(await preferences.locator(".ai-tier-hint").innerText(), /Flash/);
  await preferences.screenshot({ path: path.join(root, "ai-settings.png") });
  await Promise.all([home.waitForEvent("load"), preferences.locator("footer .primary").click()]);
  await home.close();
  const flash = await connect();
  assert.deepEqual(await flash.listTools(), tools);
  assert.equal((await flash.listResources()).resources.length, 12);
  assert.equal((await flash.listPrompts()).prompts.length, 12);
  assert.match(flash.getInstructions(), /edit_storyboard/);
  assert.equal((await pro.listTools()).tools.length, 4);
  const compact = await connect("compact");
  assert.equal((await compact.listTools()).tools.length, 4);
  assert.match((await compact.callTool({ name: "discover", arguments: { name: "edit_timeline" } })).content[0].text, /edits/);
  assert.match((await compact.callTool({ name: "execute", arguments: { name: "list_projects", args: {} } })).content[0].text, /seed-geometry/);
  const audit = await call("project_context", { project: "seed-geometry", section: "preflight" });
  assert.equal(audit.data.cuts.length, 2);
  for (const cut of audit.data.cuts) {
    assert.equal(cut.seconds, 216);
    assert.equal(cut.sourceDeltaFrames, 0);
    assert.equal(cut.storyboardDeltaFrames, 0);
    assert.equal(cut.lineWarnings, 0);
    assert.equal(cut.overlappingCaptions.count, 0);
  }
  const schema = await call("describe_schema", { section: "script", budget: 512 });
  assert.equal(schema.next, 512);
  const { project, planning } = await call("create_project", { name: "Studio", sourceLanguage: "en-US" });
  assert.equal(planning.status, "empty");
  const directory = (await call("project_context", { project, section: "plugins" }, pro)).data;
  assert.equal(directory.api, "1.0.0");
  assert.equal(directory.plugins.length, 16);
  assert.equal(directory.plugins.find(p => p.id === "scenotion.three").guide, "three");
  assert.ok(directory.plugins.find(p => p.id === "scenotion.storyboard").tools.includes("edit_storyboard"));
  const presets = (await call("project_context", { project, section: "motionPresets" }, pro)).data.presets;
  assert.equal(presets.filter(p => p.kind === "builtin").length, 7);
  const preset = (await call("project_context", { project, section: "motionPresets", id: "CodeWorkflow", budget: 64000 })).data;
  assert.match(preset.code, /makeScene2D/);
  assert.equal(preset.fields.title.type, "text");
  assert.ok((await invoke("project_context", { project, section: "motionPresets", id: "../package" })).isError);
  const route = "plugins?project=" + project;
  const catalog = await (await fetch(base + route)).json();
  await assert.rejects(post(route, { action: "save", scope: "project", revision: catalog.revision,
    selection: catalog.project, profiles: catalog.profiles, settings: { "scenotion.ai": { tier: "pro" } } }),
    /Invalid setting · scenotion.ai.tier/);
  const state = () => call("read_project", { project });
  let { revision } = await state();
  preset.edit.value.variables.title = "First revision";
  assert.ok((await call("edit_timeline", { project, revision, edits: [preset.edit] })).preview);
  assert.equal((await call("describe_schema", { section: "motion", budget: 512 })).next, 512);
  const creation = { project, revision, edits: [
    { op: "motion", action: "create", id: "geometry", value: { name: "Geometry", duration: 2,
      camera: { position: [0, 0, 5] }, objects: {
        cube: { kind: "mesh", shape: "box" }, equation: { kind: "formula", lines: ["r^2"] },
        caption: { kind: "text", text: "Radius" },
      }, steps: { turn: { target: "cube", at: 0, duration: 2, to: { rotation: [0, 180, 0] } } } } },
    { op: "add", collection: "video", value: { id: "geom", source: "project/geometry", in: 0, out: 2, speed: 1 } },
  ] };
  assert.deepEqual((await call("edit_timeline", creation)).motions, [{ id: "geometry", clips: ["geom"] }]);
  assert.equal((await state()).script.motionScenes, undefined);
  revision = (await call("edit_timeline", { ...creation, preview: false })).revision;
  const motion = { op: "motion", action: "update", id: "geometry", value: { objects: { cube: { color: "#1144cc" } } } };
  revision = (await call("edit_timeline", { project, revision, edits: [motion], preview: false })).revision;
  const { data: { sources: [geometry] } } = await call("project_context", { project, section: "motions", id: "project/geometry" });
  assert.equal(geometry.scene.objects.cube.color, "#1144cc");
  assert.equal(geometry.fields.text_caption.initial, "Radius");
  assert.deepEqual(geometry.requires, ["scenotion.three", "scenotion.math"]);
  const remove = { op: "motion", action: "remove", id: "geometry" };
  assert.ok((await invoke("edit_timeline", { project, revision, edits: [remove] })).isError);
  revision = (await call("edit_timeline", { project, revision, preview: false, edits: [
    { op: "remove", collection: "video", id: "geom" }, remove,
  ] })).revision;
  const proposal = { project, revision, edits: [
    { op: "write", field: "outline", text: "First light", marker: 0 },
    { op: "add", id: "sky", scene: "Morning", visual: "Sunrise", duration: 1, marker: "auto" },
  ] };
  const draft = await call("edit_storyboard", { ...proposal, edits: [proposal.edits[0]] });
  assert.equal(draft.planning.status, "script-only");
  const incomplete = await call("edit_storyboard", { ...proposal, edits: [{ op: "add", id: "sky" }] });
  assert.deepEqual(incomplete.planning.ids, ["sky"]);
  const preview = await call("edit_storyboard", proposal);
  assert.equal(preview.planning.status, "planned");
  assert.deepEqual(preview.storyboard, { shots: 1, duration: 1, markers: 2 });
  assert.equal((await state()).script.storyboard, undefined);
  const plan = await call("edit_storyboard", { ...proposal, preview: false });
  assert.ok(plan.history);
  revision = plan.revision;
  assert.equal((await invoke("edit_storyboard", proposal)).isError, true);
  const board = await call("project_context", { project, section: "storyboard", id: "sky" });
  assert.equal(board.data.shots[0].visual, "Sunrise");
  assert.equal(board.data.shots[0].end, 1);
  const imageBrief = await call("generation_brief", { project, locale: "en-US", kind: "image", shot: "sky" });
  assert.equal(imageBrief.seconds, 1);
  assert.equal(imageBrief.import.kind, "storyboard");
  assert.equal((await call("project_context", { project, section: "markers" })).data.length, 2);
  const edits = [
    { op: "configure", value: { settings: { width: 320, height: 180, fps: 24, exportFps: 24 } } },
    { op: "add", collection: "lines", value: { id: "hello", scene: "Opening", start: 0, end: 1,
      text: { "en-US": "Hello" }, removedCaption: { "fr-FR": true } } },
  ];
  const edit = { project, revision, edits };
  assert.ok((await call("edit_timeline", edit)).preview);
  assert.equal((await state()).script.lines.length, 0);
  const saved = await call("edit_timeline", { ...edit, preview: false });
  assert.ok(saved.history);
  assert.equal((await invoke("edit_timeline", edit)).isError, true);
  revision = saved.revision;
  const brief = await call("generation_brief", { project, kind: "video", locale: "en-US", line: "hello" });
  assert.equal(brief.inbox, inbox);
  assert.equal(brief.seconds, 1);
  const generate = (...args) => execFileSync(ffmpeg.path, ["-loglevel", "error", ...args], { windowsHide: true });
  const movie = path.join(inbox, "movie.mp4");
  generate("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24", "-f", "lavfi", "-i", "sine=frequency=523",
    "-t", "1.2", "-c:v", "libx264", "-c:a", "aac", movie);
  generate("-i", movie, "-frames:v", "1", path.join(inbox, "still.png"));
  const imported = await call("import_media", { ...brief.import, filename: "movie.mp4" });
  const still = await call("import_media", { project, revision: imported.revision, filename: "still.png", kind: "image", duration: 1 });
  assert.ok(Math.abs(still.duration - 1) < 0.1);
  const source = { kind: "asset", file: imported.file };
  const review = (output, extra = {}) => call("review_media", { project, source, output, ...extra });
  const ref = await review("reference");
  assert.equal(ref.streams.length, 2);
  const analysis = await review("analysis");
  assert.ok(analysis.integratedLUFS < 0 && analysis.integratedLUFS !== null);
  const proxy = await review("proxy", { duration: 0.75, height: 144 });
  assert.equal(proxy.streams.length, 2);
  assert.ok((await stat(proxy.file)).size);
  for (const [output, type] of [["audio", "audio"], ["frames", "image"]]) {
    const result = await invoke("review_media", { project, source, output, duration: 0.5, times: [0, 0.5] });
    assert.equal(result.content[1]?.type, type, result.content[0].text);
  }
  const value = { id: "pic", source: imported.file, in: 0, out: 1, speed: 1 };
  const art = await call("import_media", { ...imageBrief.import, revision: still.revision, filename: "still.png" });
  assert.match(art.file, /^[0-9a-f]{64}\.png$/);
  const images = [{ file: art.file, name: art.name }];
  const linked = await call("edit_storyboard", { project, revision: art.revision, preview: false,
    edits: [{ op: "update", id: "sky", picture: still.file, audio: imported.file, images }] });
  assert.deepEqual((await state()).script.storyboard.shots[0].images, images);
  const sketch = await invoke("review_media", { project, source: { kind: "storyboard", file: art.file }, output: "frames" });
  assert.equal(sketch.content[1]?.mimeType, "image/png", sketch.content[0].text);
  const designer = await browser.newPage();
  setPageTimeouts(designer, 15000);
  await designer.goto(origin + "/src/projects/footage?library=" + project + "&locale=en-US&ui=zh-CN");
  const mcp = designer.locator(".appbar .mcp-button");
  const checkOrder = async () => {
    const button = await mcp.boundingBox();
    const layout = await designer.locator(".appbar .view-menu").boundingBox();
    assert.ok(button.x + button.width <= layout.x);
  };
  await checkOrder();
  await mcp.click();
  await designer.locator(".mcp-dialog[open] .pm-ai").waitFor();
  await designer.keyboard.press("Escape");
  await designer.locator(".mcp-dialog").waitFor({ state: "detached" });
  const current = await state();
  const rejected = { project, revision: current.revision, script: current.script };
  assert.match((await invoke("write_script", rejected)).content[0].text, /MCP.*toolbar/);
  await designer.locator(".mcp-notice .icon").click();
  await designer.locator('.appbar .mcp-button[data-pending="true"]').waitFor();
  await checkOrder();
  await mcp.click();
  await designer.locator(".mcp-dialog").getByRole("button", { name: "拒绝", exact: true }).click();
  await designer.locator('.appbar .mcp-button[data-pending="false"]').waitFor();
  await designer.keyboard.press("Escape");
  assert.match((await invoke("write_script", rejected)).content[0].text, /declined/);
  assert.equal((await state()).revision, current.revision);
  await designer.getByRole("tab", { name: "封面", exact: true }).click();
  await designer.locator(".cv-tools").waitFor();
  assert.equal(await designer.locator(".cv-ai, [name=cover-request]").count(), 0);
  const coverBrief = await call("generation_brief", { project, locale: "en-US", kind: "cover" });
  assert.equal(coverBrief.import.kind, "cover");
  const photo = await call("import_media", { ...coverBrief.import, filename: "still.png" });
  const coverEdit = { project, revision: photo.revision, edits: [
    { op: "configure", outputs: [{ w: 320, h: 180 }, { w: 240, h: 180 }] },
    { op: "add", value: { id: "sky", kind: "image", file: photo.file } },
    { op: "add", value: { id: "title", kind: "text", text: "Morning" } },
  ] };
  assert.equal((await call("edit_cover", coverEdit)).preview, true);
  assert.equal((await state()).script.covers, undefined);
  const studioUrl = base + "studio?project=" + project;
  await designer.waitForResponse(studioUrl);
  assert.equal(await designer.locator(".cv-layer").count(), 0);
  const savedCover = await call("edit_cover", { ...coverEdit, preview: false });
  await designer.waitForFunction(() => {
    const image = document.querySelector(".cv-stage canvas");
    return image.width === 320 && image.height === 180 && image.getContext("2d").getImageData(20, 20, 1, 1).data[3] === 255;
  });
  assert.equal(await designer.locator(".cv-layer").count(), 2);
  await designer.locator('[data-layer="title"] .cv-select').click();
  assert.equal(await designer.locator("[name=cover-text]").inputValue(), "Morning");
  // Returning from the MCP client should pull the latest position even when a field has focus.
  const position = designer.locator(".cv-page input[name=x]");
  await position.focus();
  await designer.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const moved = await call("edit_cover", { project, revision: savedCover.revision, preview: false,
    edits: [{ op: "update", id: "title", value: { x: 141 } }] });
  assert.equal(await position.inputValue(), "160");
  await designer.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  await designer.waitForFunction(() => document.querySelector(".cv-page input[name=x]")?.value === "141");
  await designer.close();
  const cover = await call("project_context", { project, section: "cover" });
  assert.equal(cover.data.resolution, "1080p");
  assert.deepEqual(cover.data.encoding, { compression: 6, interlaced: false });
  assert.deepEqual(cover.data.shortEdges, { "1080p": 1080, "4k": 2160, "8k": 4320 });
  assert.deepEqual((await call("generation_brief", { project, locale: "en-US", kind: "cover" })).exportSizes,
    [{ w: 1920, h: 1080 }, { w: 1440, h: 1080 }]);
  assert.deepEqual(cover.data.presets.map(({ ratio, platforms }) => [ratio, platforms]), [
    ["1:1", []], ["16:9", ["YouTube", "Bilibili"]], ["4:3", ["Bilibili", "TikTok"]],
    ["3:4", ["TikTok"]], ["9:16", []],
  ]);
  assert.equal(cover.data.layouts[0].layers[0].file, photo.file);
  assert.equal((await invoke("review_media", { project, source: { kind: "cover", file: photo.file }, output: "frames" })).content[1]?.type, "image");
  const cut = await call("edit_timeline", { project, revision: moved.revision, preview: false, edits: [
    { op: "add", collection: "video", value },
    { op: "add", collection: "originals", value: { ...value, id: "sound", videoId: "pic", start: 0 } },
    { op: "split", id: "pic", at: 0.5, right: "second" },
    { op: "videoTransform", target: 0, value: { x: 5 } },
    { op: "videoTransform", target: "master", value: { zoom: 90 } },
    { op: "transition", kind: "video", left: "pic", right: "second",
      value: { preset: "scenotion.effects/dissolve", duration: 0.4 } },
  ] });
  assert.equal((await state()).script.originals.length, 2);
  const transforms = await call("project_context", { project, section: "videoTracks" });
  assert.deepEqual(transforms.data.tracks[0].transform, { x: 5 });
  assert.deepEqual(transforms.data.master, { zoom: 90 });
  assert.equal(transforms.data.parameters.zoom.default, 100);
  assert.equal((await call("edit_timeline", { project, revision: cut.revision, edits: [
    { op: "videoTransform", target: "master", value: null },
  ] })).preview, true);
  assert.deepEqual((await state()).script.videoMaster, { zoom: 90 });
  const transitions = await call("project_context", { project, section: "transitions" });
  assert.equal(transitions.data.transitions[0].spec.preset, "scenotion.effects/dissolve");
  assert.ok(transitions.data.presets.some(p => p.id === "scenotion.effects/power"));
  assert.equal((await call("edit_timeline", { project, revision: cut.revision, edits: [
    { op: "transition", kind: "video", left: "pic", right: "second", value: null },
  ] })).preview, true);
  assert.equal((await call("project_context", { project, section: "video", start: 0.6 })).data[0].clip.id, "second");
  const template = (await invoke("video_translation", { project, locale: "fr-FR" })).content[0].text;
  assert.match(template, /^CLIFF 1\.2\n/);
  assert.doesNotMatch(template, /\[Storyboard\]|Sunrise|First light/);
  assert.match(template, /\[CoverTexts\]/);
  const translation = template.replace('source: "Hello"\nstatus: initial', 'source: "Hello"\ntarget: "Bonjour"\nstatus: translated')
    .replace('source: "Morning"\nstatus: initial', 'source: "Morning"\ntarget: "Matin"\nstatus: translated');
  await call("video_translation", { project, locale: "fr-FR", document: translation, revision: cut.revision });
  const script = (await state()).script;
  const replace = { project, revision: cut.revision, script };
  const ask = await invoke("write_script", replace);
  assert.match(ask.content[0].text, /Approval required/);
  const [request] = await post("ai/approvals", {});
  assert.equal(request.projectName, "Studio");
  assert.equal(await post("ai/approvals", { known: [request.id] }), null);
  const page = await browser.newPage();
  setPageTimeouts(page, 15000);
  await page.goto(origin);
  await page.locator('.lib-top .mcp-button[data-pending="true"]').waitFor();
  assert.match(await page.locator(".mcp-notice").innerText(), /write_script/);
  assert.match(await page.locator(".mcp-notice").innerText(), /Studio/);
  await page.screenshot({ path: path.join(root, "mcp-notice.png") });
  await page.locator(".mcp-notice .primary").click();
  const toolbar = page.locator(".mcp-dialog[open]");
  assert.ok((await toolbar.locator("article").innerText()).includes(request.id));
  await toolbar.locator("summary").click();
  assert.match(await toolbar.locator("article pre").innerText(), /removedCaption/);
  await toolbar.screenshot({ path: path.join(root, "mcp-approvals.png") });
  await toolbar.getByRole("button", { name: "允许一次", exact: true }).click();
  await toolbar.locator("article").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.locator('.mcp-button[data-pending="false"]').waitFor();
  assert.deepEqual(await post("ai/approvals", {}), []);
  await page.locator(".plugin-button").click();
  await page.locator('[data-plugin="scenotion.ai"] .pm-pick').click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  assert.equal(await page.locator(".pm-settings select[name=tier]").inputValue(), "flash");
  assert.doesNotMatch(await page.locator(".pm-ai > pre").innerText(), /SCENOTION_CONTEXT/);
  assert.equal(await page.locator(".pm-ai article").count(), 0);
  await browser.close();
  browser = undefined;
  const after = await call("write_script", replace);
  assert.ok(after.script.lines[0].removedCaption["fr-FR"]);
  assert.match((await invoke("write_script", replace)).content[0].text, /Approval required/);
  const final = await invoke("render_video", { project, revision: after.revision, language: "en-US", draft: false });
  assert.match(final.content[0].text, /Approval required/);
  const job = await call("render_video", { project, revision: after.revision, language: "en-US", range: { start: 0, end: 0.75 } });
  let status;
  for (let i = 0; i < 120; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    status = await call("render_status", { id: job.id });
    if (["done", "error"].includes(status.status)) break;
  }
  assert.equal(status.status, "done", status.error);
  assert.ok(status.files.every(f => !f.includes("-cover-")));
  assert.ok(job.attempt);
  assert.match((await invoke("cancel_render", { project, id: job.id, attempt: job.attempt })).content[0].text,
    /can no longer be cancelled/);
  assert.match((await invoke("cancel_render", { project: "footage", id: job.id, attempt: job.attempt })).content[0].text,
    /Unknown render job/);
  const result = await review("reference", { source: { kind: "render", job: job.id, index: 0 } });
  assert.ok(result.streams.some(s => s.codec_type === "audio"));
  const localized = await call("video_translation", { project, locale: "fr-FR", document: translation, revision: after.revision, preview: false });
  assert.deepEqual((await state()).script.storyboard, script.storyboard);
  const french = await call("project_context", { project, section: "storyboard", locale: "fr-FR", id: "sky" });
  assert.equal(french.data.shots[0].visual, "Sunrise");
  const frenchCover = await call("project_context", { project, section: "cover", locale: "fr-FR" });
  assert.equal(frenchCover.data.layouts[0].layers[1].text, "Matin");
  assert.equal((await invoke("edit_storyboard", { project, revision: localized.revision, locale: "fr-FR",
    edits: [{ op: "update", id: "sky", visual: "Aube" }] })).isError, true);
  assert.match((await invoke("export_captions", { project, locale: "fr-FR", format: "srt" })).content[0].text, /Bonjour/);
  generate("-i", movie, "-vn", path.join(inbox, "voice.wav"));
  const speech = await call("import_recording", { project, revision: localized.revision, filename: "voice.wav", line: "hello", locale: "fr-FR" });
  await call("edit_take", { project, revision: speech.revision, line: "hello", locale: "fr-FR", takeId: speech.take.id, gainDb: -3 });
  for (const source of [{ kind: "take", locale: "fr-FR", line: "hello" },
    { kind: "mix", locale: "fr-FR", lane: 2000 }, { kind: "mix", locale: "fr-FR" }]) {
    assert.equal((await review("reference", { source })).streams[0].codec_type, "audio");
  }
  await configure("step");
  revision = (await state()).revision;
  assert.match((await invoke("edit_storyboard", { project, revision, preview: false,
    edits: [{ op: "update", id: "sky", visual: "Dawn" }] })).content[0].text, /Approval required/);
  const marker = { project, revision, edits: [{ op: "marker", time: 0, name: "Test" }] };
  assert.ok((await call("edit_timeline", marker)).preview);
  assert.match((await invoke("edit_timeline", { ...marker, preview: false })).content[0].text, /Approval required/);
  await configure("auto");
  const latest = await state();
  await call("write_script", { project, revision: latest.revision, script: latest.script });
  const linkedProfile = await call("project_context", { project, section: "cover", locale: "fr-FR", budget: 64000 });
  assert.equal(linkedProfile.data.coverOptionsKey, "en-US");
  const delivery = await call("render_video", { project, revision: latest.revision, language: "fr-FR",
    draft: false, name: "French", encoding: { sidecar: "srt", encoder: "cpu", burn: false,
      coverOptions: { "fr-FR": { resolution: "4k", encoding: { png: { compression: 3, interlaced: true } } } } } });
  for (let i = 0; i < 120; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    status = await call("render_status", { id: delivery.id });
    if (["done", "error"].includes(status.status)) break;
  }
  assert.equal(status.status, "done", status.error);
  assert.ok(status.files.some(f => f.endsWith("French.srt")));
  assert.ok(status.files.some(f => f.endsWith("French.mp4")));
  for (const size of ["3840x2160", "2880x2160"]) {
    const coverFile = status.files.find(f => f.endsWith("French-cover-" + size + ".png"));
    assert.ok(coverFile);
    assert.equal((await readFile(coverFile))[28], 1);
  }
  for (const format of ["avif", "jxl", undefined]) {
    const before = (await state()).revision;
    const change = format && await call("edit_cover", { project, revision: before, preview: false,
      edits: [{ op: "configure", outputs: [{ w: 320, h: 180 }], format }] });
    const movie = await call("render_video", { project, revision: change?.revision ?? before, language: "fr-FR",
      draft: false, name: format ?? "NoCovers", encoding: { covers: !!format, encoder: "cpu", burn: false } });
    for (let i = 0; i < 120; i++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      status = await call("render_status", { id: movie.id });
      if (["done", "error"].includes(status.status)) break;
    }
    assert.equal(status.status, "done", status.error);
    const files = status.files.filter(f => f.includes("-cover-"));
    assert.equal(files.length, format ? 1 : 0);
    if (!format) continue;
    assert.ok(files[0].endsWith("-cover-1920x1080." + format));
    const bytes = await readFile(files[0]);
    if (format === "avif") assert.equal(bytes.toString("ascii", 4, 12), "ftypavif");
    else assert.ok(bytes.toString("hex", 0, 2) === "ff0a" || bytes.toString("ascii", 4, 8) === "JXL ");
  }
  await configure("standard", false, project);
  const manual = await (await fetch(base + "studio?project=" + project)).json();
  assert.equal(manual.tracks["en-US"].picturePlan, undefined);
  assert.equal(manual.script.lines[0].text["fr-FR"], "Bonjour");
  assert.equal(manual.script.originals.length, 2);
  assert.ok((await invoke("render_status", { id: delivery.id })).isError);
  assert.ok((await invoke("read_project", { project })).isError);
  assert.ok(!(await call("list_projects", {})).some(p => p.project === project));
  await configure("standard", false);
  assert.ok((await invoke("list_projects", {})).isError);
  console.log("AI production passed");
} finally {
  await browser?.close();
  await Promise.all(clients.map(c => c.close()));
  await server.close();
}
