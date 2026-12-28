import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import { background, direction, edits, gold, scenes, soundDirection } from "./design.mjs";
import { overlays, picture, sound, tracks } from "./cut.mjs";
import { session } from "./session.mjs";
import assert from "node:assert/strict";

const story = JSON.parse(await readFile("content/seed-geometry/story.json"));
const languages = ["zh-CN", "en-US"];
const length = 9;
const output = "content/seed-geometry";
await session(async (call, client, root) => {
  for (const { name } of (await client.listPrompts()).prompts) await call("guide", { topic: name });
  await call("list_projects");
  for (const section of ["script","video","mix","motion","delivery"]) await call("describe_schema", { section });
  let { project, revision } = await call("create_project", { name: "Seed Geometry " + Date.now(), sourceLanguage: "zh-CN" });
  console.log(project);
  const edit = async (name, edits, extra = {}) => {
    const args = { project, revision, edits, ...extra };
    assert.ok((await call(name, { ...args, preview: true })).preview);
    revision = (await call(name, { ...args, preview: false })).revision;
  };
  const media = async (kind, filename) => {
    const asset = await call("import_media", { project, revision, filename, kind });
    revision = asset.revision;
    console.log(filename, asset.file, asset.duration);
    return asset.file;
  };
  const movie = await media("video", "Sunflower.webm");
  const bed = await media("audio", "canopy.wav");
  const gust = await media("audio", "Gust.wav");
  const husk = await media("audio", "Husk.wav");
  assert.equal(direction.length, story.length);
  await edit("edit_storyboard", [
    { op: "write", field: "music", text: "全片采用双语独立旁白，风声贯穿全片。气流声引出新的段落，种壳敲击声标记每次落点。不配乐。" },
    { op: "write", field: "outline", text: "花盘观察 → 转角实验 → 面积与代码 → 数列和三维推广 → 回到观察" },
    { op: "write", field: "draft", text: story.map(row => row.slice(2).join("\n")).join("\n\n") },
    { op: "soundtrack", file: bed },
    ...story.map(([zh,en,dialogue], i) => ({ op: "add", id: "shot-" + i, scene: zh,
      visual: en + "\n" + direction[i], dialogue, sound: soundDirection(i), duration: length, marker: "auto",
      ...([0,2,21].includes(i) && { picture: movie }), ...([6,7,8].includes(i) && { audio: husk }) })),
  ]);
  const on = { "zh-CN": true, "en-US": true };
  await edit("edit_timeline", [
    { op: "configure", value: { ...tracks, settings: { languages, sourceLanguage: "zh-CN", width: 3840, height: 2160,
      management: { gamut: "srgb", hdr: false, input: "sdr", output: "sdr" },
      workflows: { "zh-CN": "picture", "en-US": "picture" }, maxChars: 42, linesPerCue: 2,
      background, quality: 0.5, proxy: 720, proxyFormat: "dnxhr-lb", cacheMode: "auto",
      fps: 30, exportFps: 60, sampleRate: 48000, channels: 2 }, narration: on, captions: on } },
    ...Object.entries(scenes).map(([id,value]) => ({ op: "motion", action: "create", id, value })),
    ...story.flatMap(([zh,en,cn,us], i) => {
      const start = i * length;
      return [
        { op: "add", collection: "video", value: picture(i, movie) },
        { op: "add", collection: "lines", value: { id: "seed-" + i, scene: zh, start: start + .3, end: start + 8.85,
          text: { "zh-CN": cn, "en-US": us }, style: { size: 39, bottom: 7, backgroundOpacity: 52 } } },
      ];
    }),
  ]);
  await edit("edit_timeline", [
    ...overlays.map(value => ({ op: "add", collection: "video", value })),
    ...sound(bed, gust, husk).map(value => ({ op: "add", collection: "originals", value })),
    ...edits,
  ]);
  console.log("timeline ready");
  await edit("edit_cover", [
    { op: "configure", outputs: [{ w: 3840, h: 2160 }], format: "png" },
    { op: "background", color: background },
    { op: "add", value: { id: "disk", kind: "svg", name: "Phyllotaxis", x: 2890, y: 1080, w: 2200, h: 2200,
      code: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-550 -550 1100 1100">' +
        Array.from({ length: 610 }, (_,i) => '<ellipse transform="rotate(' + (137.507764*i).toFixed(3) + ')" cx="' +
          (20*Math.sqrt(i)).toFixed(2) + '" cy="0" rx="18" ry="11" fill="' + (i%34 ? gold : "#a0de99") + '"/>').join("") + "</svg>" } },
    ...[["title","一粒种子的几何",196,1000,"#fff3dd"],["label","SCENOTION     /     FIELD NOTES      01",58,620,gold],
      ["subtitle","向日葵里的数学",88,1350,"#b0dcc7"]].map(([id,text,fontSize,y,fill]) =>
        ({ op: "add", value: { id, kind: "text", name: id, x: 1110, y, w: 1780, h: 360, text, fontSize,
          bold: id === "title", fill, align: "left" } })),
  ], { locale: "zh-CN" });
  await edit("edit_cover", ["Seed Geometry","Inside a sunflower"].map((text,i) =>
    ({ op: "update", id: i ? "subtitle" : "title", value: { text } })), { locale: "en-US" });
  for (const locale of languages) {
    for (let i=0; i<story.length; i++) {
      const line = "seed-" + i;
      const brief = await call("generation_brief", { project, locale, line, kind: "speech" });
      assert.equal(brief.import.revision, revision);
      const filename = "mix-" + locale + "-" + (i+1) + ".wav";
      const result = i ? await call("import_media", { ...brief.import, filename }) :
        await call("import_recording", { project, locale, line, revision, filename });
      revision = result.revision;
    }
    console.log("speech", locale);
  }
  const state = await call("read_project", { project });
  assert.equal(state.revision, revision);
  for (const locale of languages) assert.equal(state.tracks[locale].pictureEnd, length * story.length);
  await writeFile(root + "/project.json", JSON.stringify({ project, revision }));
  await mkdir(output, { recursive: true });
  for (const locale of languages) {
    await mkdir(output + "/" + locale, { recursive: true });
    for (const { takes } of Object.values(state.takes[locale])) {
      for (const take of takes) {
        const source = state.library.folder + "/Media/" + locale + "/" + take.file;
        take.file = "take-" + take.lineId + ".wav";
        await copyFile(source, output + "/" + locale + "/" + take.file);
      }
    }
    const text = await call("export_captions", { project, locale, format: "srt" });
    await writeFile(root + "/" + locale + ".srt", text);
  }
  // Map transient MCP IDs to stable bundle paths, including storyboard links.
  const ids = new Map([
    [movie, "take-6485c9f7-ad3d-49ad-a79e-1aaf3719a807.mp4"],
    [bed, "take-4e8ac19e-c2bb-440c-a3b4-0ba97c465688.m4a"],
    [gust, "take-b33f3532-fc3d-4db5-b038-25d119b70c52.m4a"],
    [husk, "take-b03e37c1-6ad8-49bd-8497-1e27c1da76e2.m4a"],
  ]);
  for (const { file } of state.videos) {
    await copyFile(state.library.folder + "/Media/" + file, output + "/" + ids.get(file));
  }
  const save = (file, data) => writeFile(file, JSON.stringify(data, (_, value) => ids.get(value) ?? value, 2) + "\n");
  await save(output + "/takes.json", state.takes);
  await save(output + "/videos.json", state.videos);
  delete state.script.settings.cacheMB;
  delete state.script.settings.codecs;
  await save("content/narration/seed-geometry.json", { ...state.script, project: "seed-geometry" });
  console.log(state.library, state.tracks["zh-CN"].pictureEnd);
});
