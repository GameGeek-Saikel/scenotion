import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import ffprobe from "@ffprobe-installer/ffprobe";
import { session } from "../sample/session.mjs";

const wave = {
  kind: "tsx", name: "Wave", duration: 2,
  code: `import {makeScene2D, Rect} from "@motion-canvas/2d";
import {createSignal, linear, useScene} from "@motion-canvas/core";
import {duration} from "@scenotion/scene";

export default makeScene2D(function* (view) {
  if (!useScene().experimentalFeatures) throw Error("Expected Motion Canvas draw hooks");
  const phase = createSignal(0);
  view.add(new Rect({size: [1920, 1080], fill: "#0b1427"}));
  for (let i = -20; i <= 20; i++) {
    const envelope = Math.cos(i * Math.PI / 44);
    const angle = () => phase() - i * .24;
    view.add(new Rect({
      x: i * 39, y: () => 166 * envelope * Math.sin(angle()),
      width: 26, height: () => 26 + envelope * (190 + 158 * Math.cos(2 * angle())),
      radius: 13, fill: i === 0 ? "#ffca7a" : i < 0 ? "#61e6dc" : "#909dff",
    }));
  }
  yield* phase(2 * Math.PI, duration, linear);
});`,
};

const rotor = {
  kind: "tsx", name: "Rotor", duration: 2, requires: ["scenotion.three"],
  code: `import {makeScene2D, Rect} from "@motion-canvas/2d";
import {createSignal, linear} from "@motion-canvas/core";
import {duration} from "@scenotion/scene";
import {ThreeStage, disposeMeshes} from "@scenotion/three";
import * as T from "three/webgpu";

export default makeScene2D(function* (view) {
  const time = createSignal(0);
  const world = new T.Scene();
  const camera = new T.PerspectiveCamera(44, 16/9, .1, 40);
  camera.position.set(0, 0, 7.5);
  const ring = new T.Group();
  for (let i = 0; i < 48; i++) {
    const angle = i * Math.PI / 24;
    const pivot = new T.Group();
    pivot.rotation.z = angle;
    const material = new T.MeshStandardMaterial({
      color: i % 12 < 2 ? 0xffa448 : i < 24 ? 0x32ccc7 : 0x798aff,
      metalness: .38, roughness: .34,
    });
    const blade = new T.Mesh(new T.BoxGeometry(1.22, .115, .26), material);
    blade.position.x = 1.83;
    blade.rotation.y = angle * 1.5;
    pivot.add(blade);
    ring.add(pivot);
  }
  const key = new T.DirectionalLight(0xfff4da, 3.4);
  key.position.set(3, 4, 4);
  const rim = new T.DirectionalLight(0x92ddff, 4);
  rim.position.set(-4, 2, -3);
  world.add(ring, key, rim, new T.HemisphereLight(0xffffff, 0x505588, 1.4));
  view.add(new Rect({size: [1920, 1080], fill: "#0b1427"}));
  view.add(new ThreeStage({scene: world, camera, seconds: time, size: [1920, 1080],
    update(t) {
      const a = 2 * Math.PI * t / duration;
      ring.rotation.set(.52 + .44 * Math.sin(a), .38 * Math.cos(a), a);
    },
    release: () => disposeMeshes(world),
  }));
  yield* time(duration, duration, linear);
});`,
};

const settings = { width: 960, height: 540, fps: 24, exportFps: 24 };
const times = [0, .5, 1.5];

async function selectPlugins(origin, project, three) {
  const url = origin + "/__scenotion/narration/plugins?project=" + project;
  const current = await (await fetch(url)).json();
  const selection = { ...current.project, "scenotion.code": false, "scenotion.math": false, "scenotion.three": three };
  const response = await fetch(url, { method: "POST", headers: {
    origin, "sec-fetch-site": "same-origin", "content-type": "application/json",
  }, body: JSON.stringify({ action: "save", scope: "project", revision: current.revision,
    profiles: current.profiles, selection }) });
  assert.ok(response.ok, await response.text());
}

// Compare decoded pixels, including color changes inside the frame, across preview and export.
function verifyExport(file, previews) {
  const stream = JSON.parse(execFileSync(ffprobe.path, ["-v", "error", "-select_streams", "v:0",
    "-show_streams", "-of", "json", file], { windowsHide: true })).streams[0];
  assert.equal(stream.width, settings.width);
  assert.equal(stream.height, settings.height);
  assert.equal(stream.avg_frame_rate, settings.fps + "/1");
  const decode = (input, png) => execFileSync(ffmpeg.path, ["-v", "error", "-i", input,
    "-vf", "scale=96:54:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
    { input: png, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  const pixels = decode(file);
  const size = 96 * 54 * 3;
  assert.equal(pixels.length / size, 2 * settings.fps);
  const frame = i => pixels.subarray(i * size, (i + 1) * size);
  const difference = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / size;
  assert.ok(difference(frame(0), frame(12)) > 4, "Export is static or empty");
  for (const [i, seconds] of times.entries()) {
    const preview = decode("pipe:0", previews[i]);
    const delta = difference(frame(seconds * settings.fps), preview);
    assert.ok(delta < 8, "Preview/export difference at " + seconds + "s: " + delta);
  }
  console.log(file, stream.codec_name, stream.width, stream.height, pixels.length / size, "frames");
}

await session(async (call, client, root, origin) => {
  console.log(root);
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), ["guide", "project_context", "discover", "execute"]);
  assert.equal(client.getServerCapabilities().prompts, undefined);
  assert.deepEqual((await client.listResources()).resources.map(r => r.uri), ["scenotion://guide/index"]);
  const execute = (name, args, inspect) => call("execute", { name, args }, inspect);
  const schema = await call("discover", { name: "native_motion" });
  assert.ok(schema.inputSchema.properties.scene);
  for (const scene of [wave, rotor]) {
    const id = scene.name.toLowerCase();
    const { project } = await execute("create_project", { name: scene.name, sourceLanguage: "en-US" });
    await selectPlugins(origin, project, scene === rotor);
    const context = (section, id) => call("project_context", { project, section, id, budget: 64000 });
    const { data: directory, revision } = await context("plugins");
    assert.deepEqual(directory.core.native_motion.requires, []);
    assert.equal(directory.plugins.find(p => p.id === "scenotion.code").enabled, false);
    assert.deepEqual((await context("motions")).data.plugins, scene.requires ?? []);
    const presets = (await context("motionPresets")).data.presets;
    assert.deepEqual(presets.map(p => p.id), scene === rotor ? ["three-orbit"] : []);
    if (scene === rotor) {
      assert.match((await context("motionPresets", "three-orbit")).data.scene.code, /new ThreeStage/);
      assert.match((await call("guide", { topic: "three" })).data, /scenotion.three/);
    }
    const motion = (action, args, inspect) => execute("native_motion", { project, id, revision, action, ...args }, inspect);
    if (scene === wave) await assert.rejects(motion("compile", { scene: rotor }), /Enable scenotion.three/);
    const compiled = await motion("compile", { scene });
    assert.ok(compiled.ok, JSON.stringify(compiled.diagnostics));
    assert.deepEqual(compiled.requires, scene.requires ?? []);
    let previews;
    const preview = await motion("preview", { scene, times, height: 270 },
      blocks => { previews = blocks.slice(1).map(b => Buffer.from(b.data, "base64")); });
    assert.ok(preview.ok, JSON.stringify(preview.diagnostics));
    assert.equal(previews.length, times.length);
    assert.notDeepEqual(previews[0], previews[1]);
    const backend = preview.frames[0].backend;
    assert.ok(scene === wave ? backend === "Canvas2D" : ["WebGPU", "WebGL 2"].includes(backend), backend);
    await writeFile(path.join(root, id + ".png"), previews[1]);
    console.log(scene.name, "preview", backend, "requires", compiled.requires);
    assert.ok((await motion("create", { scene })).preview);
    const saved = await motion("create", { scene, dryRun: false });
    assert.equal((await motion("read", { revision: saved.revision })).scene.code, scene.code);
    const edits = [
      { op: "configure", value: { settings } },
      { op: "add", collection: "video", value: { id, source: "project/" + id, in: 0, out: scene.duration, speed: 1 } },
    ];
    const cut = { project, revision: saved.revision, edits };
    assert.ok((await execute("edit_timeline", cut)).preview);
    const timeline = await execute("edit_timeline", { ...cut, preview: false });
    const source = (await context("motions", "project/" + id)).data.sources[0];
    assert.equal(source.enabled, true);
    assert.deepEqual(source.requires, scene.requires ?? []);
    assert.deepEqual(source.references, [id]);
    const proof = await execute("review_media", { project, output: "frames", times: [.5], height: 270,
      source: { kind: "timeline", locale: "en-US", revision: timeline.revision, captions: false } });
    assert.ok(proof.frames[0].clips.includes(id));
    let job = await execute("render_video", { project, revision: timeline.revision, language: "en-US",
      draft: false, name: scene.name, encoding: { encoder: "cpu", covers: false, audio: false } });
    for (let i = 0; i < 360 && job.status === "running"; i++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      job = await execute("render_status", { id: job.id });
    }
    assert.equal(job.status, "done", job.error);
    verifyExport(job.files.find(f => f.endsWith(".mp4")), previews);
  }
  console.log("Core motion in Pro with scenotion.code disabled passed");
}, "core-motion-" + Date.now(), "compact");
