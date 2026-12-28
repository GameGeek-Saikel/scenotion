import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { session } from "../sample/session.mjs";

// Force a fresh compositor for the second shot after a concurrent save.
process.env.SCENOTION_RENDER_BATCH_FRAMES = "12";

async function checkBuiltinTitle(call) {
  const { project, revision } = await call("create_project", { name: "Code preset", sourceLanguage: "en-US" });
  const { edit } = (await call("project_context", { project, section: "motionPresets",
    id: "CodeWorkflow", budget: 64000 })).data;
  const edits = ["ALPHA", "BETA", "ALPHA"].map((title, i) => ({
    ...edit, value: { ...edit.value, id: "shot-" + i, variables: { title } },
  }));
  const saved = await call("edit_timeline", { project, revision, preview: false, edits });
  let images;
  await call("review_media", { project, source: { kind: "timeline", locale: "en-US", revision: saved.revision,
    captions: false }, output: "frames", times: [1, 3, 5], height: 270 }, blocks => { images = blocks.slice(1); });
  assert.notEqual(images[0].data, images[1].data);
  assert.equal(images[0].data, images[2].data);
  console.log("Builtin preset title follows each clip");
}

async function checkRenderSnapshot(call, client) {
  const { project, revision } = await call("create_project", { name: "Snapshot", sourceLanguage: "en-US" });
  const solid = async (id, tint, current, action = "create") => call("native_motion", {
    project, revision: current, action, id, dryRun: false,
    scene: { kind: "tsx", name: id, duration: 1,
      code: `import {makeScene2D, Rect} from "@motion-canvas/2d";
import {waitFor} from "@motion-canvas/core";
export default makeScene2D(function* (view) {
  view.add(new Rect({size: [1920,1080], fill: "${tint}"}));
  yield* waitFor(1);
});` },
  });
  const first = await solid("first", "#ff0000", revision);
  const second = await solid("second", "#0000ff", first.revision);
  const saved = await call("edit_timeline", { project, revision: second.revision, preview: false, edits: [
    { op: "configure", value: { settings: { width: 320, height: 180, fps: 24, exportFps: 24 } } },
    ...["first", "second"].map(id => ({ op: "add", collection: "video",
      value: { id, source: "project/" + id, in: 0, out: .5, speed: 1 } })),
  ] });
  const args = { project, revision: saved.revision, language: "en-US", draft: false,
    encoding: { encoder: "cpu", covers: false, audio: false }, range: { start: 0, end: 1 } };
  let job = await call("render_video", args);
  assert.equal(job.status, "running");
  const updated = await solid("second", "#00ff00", saved.revision, "update");
  assert.notEqual(updated.revision, saved.revision);
  for (let i = 0; i < 240 && job.status === "running"; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    job = await call("render_status", { id: job.id });
  }
  assert.equal(job.status, "done", job.error);
  assert.equal(job.revision, saved.revision);
  assert.equal((await call("project_context", { project })).revision, updated.revision);
  const stale = await client.callTool({ name: "render_video", arguments: args });
  assert.match(stale.content[0].text, /Stale revision/);
  const pixels = execFileSync(ffmpeg.path, ["-v", "error", "-i", job.files.find(f => f.endsWith(".mp4")),
    "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { windowsHide: true });
  assert.equal(pixels.length, 24 * 3);
  for (let i = 0; i < 24; i++) {
    const [r, g, b] = pixels.subarray(i * 3, i * 3 + 3);
    assert.ok(g < 40 && (i < 12 ? r > 200 && b < 40 : b > 200 && r < 40), "Unexpected frame " + i + " " + [r,g,b]);
  }
  console.log("Export preserved both original shots across a mid-render edit");
}

await session(async (call, client) => {
  const project = "seed-geometry";
  const read = () => call("read_project", { project });
  let { revision } = await read();
  const gpu = await call("native_motion", {
    project,
    revision,
    id: "orbit",
    action: "debug",
    times: [1, 4],
    height: 180,
  });
  assert.equal(gpu.ok, true, JSON.stringify(gpu.diagnostics));
  assert.ok(gpu.frames.every((f) => ["WebGPU", "WebGL 2"].includes(f.backend)));
  if (process.env.SCENOTION_EXPECT_WEBGPU)
    assert.ok(gpu.frames.every((f) => f.backend === "WebGPU" && f.adapter?.fallback !== true));
  console.log("Three.js", gpu.frames[0].backend, gpu.frames[0].adapter);
  const args = (action, rest) => ({ project, revision, id: "native-test", action, ...rest });
  const motion = (action, rest, inspect) => call("native_motion", args(action, rest), inspect);
  const example = (await call("project_context", { project, section: "motionPresets", id: "three-orbit" })).data;
  let exampleFrames;
  const probe = await motion("debug", { scene: example.scene, times: [0, 1, 3.5], height: 180,
    variables: { title: "HELIX", tint: "#d79854", turns: .5 } }, blocks => { exampleFrames = blocks.slice(1); });
  assert.ok(probe.ok, JSON.stringify(probe.diagnostics));
  assert.equal(probe.frames.length, 3);
  assert.equal(new Set(exampleFrames.map(frame => frame.data)).size, 3);
  assert.ok(probe.frames.every(f => ["WebGPU", "WebGL 2"].includes(f.backend)));
  const scene = {
    kind: "tsx",
    name: "Probe",
    duration: 9,
    requires: ["scenotion.math"],
    code: `import {makeScene2D, Circle} from "@motion-canvas/2d";
import {createSignal,linear} from "@motion-canvas/core";
export default makeScene2D(function* (view) {
  console.log("scene probe");
  const x = createSignal(stepAt([-400,400],0).step);
  view.add(<Circle x={x} size={240} fill="#ffbb66" />);
  yield* x(400,9,linear);
});
import {stepAt} from "@scenotion/math";
if (typeof process !== "undefined" || navigator.onLine || !isSecureContext || window.origin!=="null" || window.opener)
  throw Error("Expected isolated secure context");
fetch("https://assets.invalid/image.png").then(() => console.error("unexpected response"), () => console.log("offline"));`,
  };
  assert.ok((await motion("compile", { scene })).ok);
  for (const code of [
    "export default <",
    "import fs from 'fs';export default fs;",
    "export default import('./test')",
  ]) {
    const result = await motion("create", { scene: { ...scene, code }, dryRun: false });
    assert.equal(result.diagnostics[0].stage, "compile");
  }
  const broken = await motion("debug", {
    scene: { ...scene, code: scene.code.replace('console.log("scene probe");', 'throw Error("probe failure");') },
  });
  assert.equal(broken.diagnostics[0].line, 4, JSON.stringify(broken.diagnostics));
  let images;
  const preview = await motion(
    "debug",
    { scene, times: [1, 7, 1], height: 180 },
    (blocks) => (images = blocks.slice(1)),
  );
  assert.ok(preview.ok, JSON.stringify(preview));
  assert.ok(preview.logs.some((log) => log.includes("scene probe")));
  assert.ok(preview.logs.some((log) => log.includes("log: offline")));
  assert.equal(images.length, 3);
  assert.notEqual(images[0].data, images[1].data);
  assert.equal(images[0].data, images[2].data);
  assert.ok((await motion("create", { scene })).preview);
  assert.equal((await read()).revision, revision);
  const stale = args("create", { scene, dryRun: false });
  revision = (await motion("create", { scene, dryRun: false })).revision;
  assert.ok((await client.callTool({ name: "native_motion", arguments: stale })).isError);
  const patches = [{ find: "#ffbb66", replace: "#8844ff" }];
  const invalid = args("update", { patches: [{ find: "view", replace: "other" }], dryRun: false });
  assert.ok((await client.callTool({ name: "native_motion", arguments: invalid })).isError);
  let changed;
  const trial = await motion("preview", { patches, times: [1], height: 180 }, (blocks) => (changed = blocks[1]));
  assert.ok(trial.ok);
  assert.notEqual(changed.data, images[0].data);
  assert.equal((await motion("read")).scene.code, scene.code);
  revision = (await motion("update", { patches, dryRun: false })).revision;
  assert.match((await motion("read")).scene.code, /#8844ff/);
  const link = async (source) => {
    revision = (
      await call("edit_timeline", {
        project,
        revision,
        preview: false,
        edits: [{ op: "update", collection: "video", id: "view-3", value: { source } }],
      })
    ).revision;
  };
  const original = (await read()).script.video.find((c) => c.id === "view-3").source;
  await link("project/native-test");
  assert.ok((await client.callTool({ name: "native_motion", arguments: args("remove", { dryRun: false }) })).isError);
  const result = await call(
    "review_media",
    {
      project,
      source: { kind: "timeline", locale: "zh-CN", revision, captions: false },
      output: "frames",
      times: [28, 34],
      height: 270,
    },
    (blocks) => (images = blocks.slice(1)),
  );
  assert.equal(images.length, 2);
  assert.notEqual(images[0].data, images[1].data);
  assert.ok(result.frames.every((f) => f.clips.includes("view-3")));
  await link(original);
  await motion("remove", { dryRun: false });
  assert.ok(!(await read()).script.motionScenes["native-test"]);
  console.log("Native motion MCP and timeline passed");
  await checkBuiltinTitle(call);
  await checkRenderSnapshot(call, client);
}, "native-" + Date.now());
