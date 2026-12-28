import { expect, it } from "vitest";
import { compileNative } from "../server/nativeCompiler";
import { resolveNative } from "../server/nativeMotion";
import { timeline, type Studio } from "../src/narration/timeline";
import { defaultTakeManifest } from "../src/narration/model";
import { nativeMotionSchema, type NativeMotion } from "../src/motion/schema";
import { motionRequirements, projectMotionNames } from "../src/motion/project";
import { motionFields } from "../src/narration/motionFields";
import { ids } from "../src/plugins/manifest";

const scene: NativeMotion = {
  kind: "tsx",
  name: "Orbit",
  duration: 2,
  code: "import * as T from 'three/webgpu';\nexport default new T.Scene();",
  fields: { count: { type: "number", initial: 12, min: 1, max: 50 } },
  requires: ["scenotion.three"],
};

it("runs TSX in core and checks only the extensions declared by each scene", () => {
  const plain: NativeMotion = { kind: "tsx", name: "Pulse", duration: 1, code: "export default 1" };
  const formula: NativeMotion = { ...plain, requires: [ids.math] };
  const script = { version: 1 as const, project: "x", motionScenes: { plain, orbit: scene, formula }, lines: [] };
  expect(motionRequirements(plain)).toEqual([]);
  expect(motionRequirements(scene)).toEqual([ids.three]);
  expect(motionRequirements(formula)).toEqual([ids.math]);
  expect(projectMotionNames(script, () => false)).toEqual(["project/plain"]);
  expect(projectMotionNames(script, id => id === ids.three)).toEqual(["project/plain", "project/orbit"]);
  expect(projectMotionNames(script, id => id === ids.math)).toEqual(["project/plain", "project/formula"]);
  expect(projectMotionNames(script, id => id !== ids.code)).toEqual(["project/plain", "project/orbit", "project/formula"]);
  expect(motionFields("project/orbit", script)).toEqual(scene.fields);
  expect(
    nativeMotionSchema.safeParse({ ...scene, fields: { count: { type: "number", initial: 99, min: 1, max: 50 } } })
      .success,
  ).toBe(false);
});

it("keeps render snapshots private and rejects mismatched projects and stale interactive requests", async () => {
  const script = { version: 1 as const, project: "render-test", motionScenes: { orbit: scene }, lines: [] };
  const track = timeline(script, defaultTakeManifest(script.project, "zh-CN"));
  const snapshot: Studio = { script, revision: "a".repeat(64), videos: [], tracks: { "zh-CN": track }, takes: {},
    plugins: { enabled: [ids.three], missing: [], signature: "test" } };
  const body = { revision: snapshot.revision, source: "project/orbit", seconds: 1,
    locale: "zh-CN", width: 320, height: 180, fps: 24 };
  const current = { ...snapshot, revision: "b".repeat(64) };
  expect((await resolveNative(script.project, body, snapshot)).scene).toBe(scene);
  await expect(resolveNative(script.project, body, { ...snapshot,
    plugins: { ...snapshot.plugins!, enabled: [ids.code] } })).rejects.toThrow(ids.three);
  await expect(resolveNative("other", body, snapshot)).rejects.toThrow("Stale motion revision");
  await expect(resolveNative(script.project, body, current)).rejects.toThrow("Stale motion revision");
  await expect(resolveNative(script.project, body, async () => current)).rejects.toThrow("Stale motion revision");
});

it("checks module declarations without resolving project paths or running user code", async () => {
  expect(await compileNative(scene)).toMatchObject({ imports: ["three/webgpu"] });
  expect(await compileNative({ ...scene, requires: [] })).toMatchObject([{ stage: "compile", line: 1 }]);
  for (const code of [
    "export default import('three')",
    "export default require('fs')",
    "export {default} from '../other.ts'",
    "import fs from 'node:fs';export default fs",
    "export default <",
  ]) {
    expect(await compileNative({ ...scene, code })).toMatchObject([{ stage: "compile", line: 1 }]);
  }
  expect(await compileNative({ ...scene, code: "throw Error('stop');export default 1" })).toMatchObject({
    imports: [],
  });
});
