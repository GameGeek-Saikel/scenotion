import { readFile } from "node:fs/promises";
import type { NativeMotion } from "../../../../src/motion/schema";
import { motionFields } from "../../../../src/narration/motionFields.ts";
import { codeMotions, ids, type Plan } from "../../../../src/plugins/catalog.ts";
import { HttpError } from "../../../../server/files.ts";

// Keep the guide and the scene an agent can submit to native_motion identical.
export const threeExample: NativeMotion = {
  kind: "tsx", name: "Orbit", duration: 4, requires: [ids.three],
  fields: {
    title: { type: "text", initial: "ORBIT", maxLength: 240 },
    tint: { type: "color", initial: "#37cfc3" },
    turns: { type: "number", initial: 1, min: -3, max: 3, step: .25 },
  },
  code: `import {makeScene2D, Rect, Txt} from "@motion-canvas/2d";
import {createSignal, linear} from "@motion-canvas/core";
import {duration, variables} from "@scenotion/scene";
import {ThreeStage, disposeMeshes} from "@scenotion/three";
import * as T from "three/webgpu";

export default makeScene2D(function* (view) {
  const time = createSignal(0);
  const world = new T.Scene();
  const camera = new T.PerspectiveCamera(40, 16/9, .1, 40);
  camera.position.set(0, 0, 6.5);

  // Displace each ring of the knot along its normals to form fine ribs.
  const rings = 480, sides = 36;
  const geometry = new T.TorusKnotGeometry(1.05, .32, rings, sides);
  const p = geometry.getAttribute("position");
  const n = geometry.getAttribute("normal");
  for (let i = 0; i < p.count; i++) {
    const u = Math.floor(i / (sides + 1)) / rings;
    const d = .018 * Math.cos(2 * Math.PI * 120 * u);
    p.setXYZ(i, p.getX(i)+d*n.getX(i), p.getY(i)+d*n.getY(i), p.getZ(i)+d*n.getZ(i));
  }
  geometry.computeVertexNormals();
  const metal = new T.MeshStandardMaterial({color: variables.tint, metalness: .52, roughness: .3});
  const knot = new T.Mesh(geometry, metal);
  const key = new T.DirectionalLight(0xffefda, 4.6);
  const rim = new T.DirectionalLight(0x87baff, 6);
  rim.position.set(-3, 2, -4);
  world.add(knot, key, rim, new T.HemisphereLight(0xffffff, 0x445577, 1.4));

  view.add(new Rect({size: [1920,1080], fill: "#091627"}));
  view.add(new ThreeStage({
    scene: world, camera, seconds: time, size: [1920,1080],
    update(t) {
      const a = 2 * Math.PI * t / duration;
      knot.rotation.set(.35 + .2*Math.sin(a), variables.turns*a, -.2);
      key.position.set(3 + 2*Math.cos(a), 4, 3);
    },
    release: () => disposeMeshes(world),
  }));
  view.add(new Txt({text: variables.title, fill: "#f8faff", fontSize: 76,
    fontWeight: 700, y: () => 440 - 22*Math.min(1, time()/.5)}));
  yield* time(duration, duration, linear);
});`,
};

const purposes: Record<string, string> = {
  CodeWorkflow: "Animated code edits and highlights",
  CodeDiffScene: "Compare changes side by side",
  CodeScrollScene: "Follow a scrolling listing",
  CodeTabsScene: "Switch between files",
  CodeAnnotations: "Annotate selected lines and tokens",
  CodeTransitionDebug: "Compare code transition behavior",
  CodeSeedAlgorithm: "Explain a polar-coordinate algorithm",
};

export async function motionPresets(plan: Plan, id?: string) {
  const enabled = new Set(plan.active.map(p => p.id));
  const examples = [
    ...codeMotions.map(source => ({ id: source, kind: "builtin", purpose: purposes[source],
      fields: motionFields(source), requires: [ids.code], enabled: enabled.has(ids.code) })),
    { id: "three-orbit", kind: "tsx", purpose: "ThreeStage mesh, lighting and 2D overlays",
      fields: threeExample.fields, requires: [ids.three], enabled: enabled.has(ids.three) },
  ];
  if (!id) return { presets: examples.filter(item => item.enabled),
    next: "Repeat with id for source and usage. To author custom TSX use native_motion in core." };
  const preset = examples.find(item => item.id === id);
  if (!preset) throw new HttpError(404, "Unknown motion preset");
  if (!preset.enabled) throw new HttpError(409, "Enable " + preset.requires[0]);
  if (id === "three-orbit") return { ...preset, scene: threeExample,
    usage: "With scenotion.three enabled, pass scene to native_motion action debug. See guide(three)." };
  // Read only the shipped scene whose name matched the manifest, never a client path.
  return { ...preset, code: await readFile("plugins/code/src/scenes/" + preset.id + ".tsx", "utf8"),
    usage: "Use this edit in edit_timeline. Empty title uses localized text. Source imports internal modules and is for reference only.",
    edit: { op: "add", collection: "video", value: {
      id: "intro", source: preset.id, in: 0, out: 2, speed: 1, variables: { title: "" },
    } } };
}
