import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { session } from "./session.mjs";

import { scenes, edits, direction, soundDirection } from "./design.mjs";
import { overlays, tracks } from "./cut.mjs";

const file = "content/narration/seed-geometry.json";
let validated;
await session(async (call, _, root) => {
  const project = "seed-geometry";
  const state = await call("read_project", { project });
  const draft = JSON.parse(await readFile(file));
  // Keep all edits in a disposable library. Only publish the validated script.
  const script = { ...draft, ...tracks };
  const native = Object.entries(draft.motionScenes ?? {}).filter(([,scene]) => scene.kind === "tsx");
  script.motionScenes = { ...scenes, ...Object.fromEntries(native) };
  script.transitions = edits.map(({ left, right, kind, value }) => ({ left, right, kind, shared: value }));
  script.video = [...script.video.filter(c => !c.lane), ...overlays.map(overlay => {
    const prior = draft.video.find(clip => clip.id === overlay.id);
    return native.some(([id]) => prior?.source === "project/" + id) ? prior : overlay;
  })];
  const args = { project, revision: state.revision, script };
  const check = await call("write_script", { ...args, preview: true });
  assert.equal(check.preview, true);
  const saved = await call("write_script", { ...args, preview: false });
  for (const locale of script.settings.languages) {
    const { data } = await call("project_context", { project, locale, section: "warnings" });
    assert.equal(saved.tracks[locale].pictureEnd, 216);
    assert.deepEqual(data.lines, []);
    assert.deepEqual(data.missingPlugins, []);
    assert.deepEqual(data.offline, []);
    const subtitles = await call("export_captions", { project, locale, format: "srt" });
    await writeFile(root + "/" + locale + ".srt", subtitles);
  }
  const source = { kind: "timeline", locale: "zh-CN", revision: saved.revision, captions: false };
  const inbox = process.env.SCENOTION_AI_INBOX;
  await mkdir(inbox, { recursive: true });
  const shots = saved.script.storyboard.shots;
  const names = shots.map((shot,i) => String(i+1).padStart(2,"0") + "-" + shot.scene + ".png");
  const moments = [4,3,5,6,2,6,6.3,6.3,6.6,6,6,6,6,7,6,5.5,7,6.5,6.5,6,4,3,6.6,4];
  assert.equal(moments.length, shots.length);
  for (let i = 0; i < shots.length; i += 6) {
    const times = moments.slice(i, i + 6).map((offset,j) => (i+j)*9 + offset);
    let images;
    const info = await call("review_media", { project, source, output: "frames", times, height: 360 },
      blocks => { images = blocks.slice(1); });
    assert.equal(images.length, times.length);
    for (const [j, image] of images.entries()) {
      assert.equal(image.mimeType, "image/png");
      assert.ok(info.frames[j].clips.includes("view-" + (i+j)));
      for (const [overlay, shot] of [["linear",12], ["root",14], ["opening",0], ["floret",2]]) {
        assert.equal(info.frames[j].clips.includes(overlay), i+j === shot, overlay);
      }
      assert.equal(info.frames[j].cue, undefined);
      await writeFile(inbox + "/" + names[i+j], Buffer.from(image.data, "base64"));
    }
  }
  const folder = "content/seed-geometry/Storyboard";
  await mkdir(folder, { recursive: true });
  const updates = [];
  let revision = saved.revision;
  for (const [i, shot] of shots.entries()) {
    const filename = names[i];
    const image = await call("import_media", { project, revision, filename, kind: "storyboard" });
    revision = image.revision;
    await copyFile(inbox + "/" + filename, folder + "/" + image.file);
    updates.push({ op: "update", id: shot.id, images: [{ file: image.file, name: filename }],
      sound: soundDirection(i), visual: shot.visual.split("\n")[0] + "\n" + direction[i] });
  }
  const board = { project, revision, edits: updates };
  assert.ok((await call("edit_storyboard", { ...board, preview: true })).preview);
  const result = await call("edit_storyboard", { ...board, preview: false });
  validated = (await call("read_project", { project })).script;
  assert.equal(new Set(validated.storyboard.shots.map(s => s.images[0].file)).size, shots.length);
  const { data } = await call("project_context", { project, section: "preflight" });
  assert.ok(data.cuts.every(c => !c.lineWarnings && !c.shotOffsets.count && !c.transitionLimits.count));
  console.log("Storyboard", shots.length, result.revision, root);
  console.log("Master", saved.script.master.db, saved.revision);
}, "master-" + Date.now());
await writeFile(file, JSON.stringify(validated, null, 2) + "\n");
