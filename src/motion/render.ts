import { makeScene2D, Node, Txt, type View2D } from "@motion-canvas/2d";
import { createComputed, createSignal, linear, useScene } from "@motion-canvas/core";
import { animateScene, type MotionFrame, type ReadFrame } from "./animation";
import type { MotionScene } from "./schema";

export type MotionModules = {
  three?: typeof import("../../plugins/three/src/core");
  math?: typeof import("../../plugins/math/src/core");
};

/** Build a seekable Motion Canvas layer. Coordinates are relative to a centered 1920 × 1080 frame. */
export function addMotion(view: View2D, spec: MotionScene, time: () => number, modules: MotionModules) {
  const sample = animateScene(spec);
  const vars = useScene().variables;
  const root = new Node({ scale: () => Math.min(view.width() / 1920, view.height() / 1080) });
  const frames = new Map<string, () => MotionFrame>();
  const read: ReadFrame = id => frames.get(id)!();
  const camera = spec.camera ?? { position: [0, 0, 6] };
  const fov = vars.get("cameraFov", camera.fov ?? 45);
  frames.set("camera", createComputed(() => sample("camera", { ...camera, fov: fov() }, time())));
  for (const [id, obj] of Object.entries(spec.objects)) {
    const color = vars.get("color_" + id, obj.color ?? "#62ded3");
    const scale = vars.get("scale_" + id, obj.kind === "light" ? 1 : obj.scale ?? 1);
    frames.set(id, createComputed(() => sample(id, { ...obj, color: color(), scale: scale() }, time())));
  }
  if (modules.three) root.add(modules.three.spatialLayer(spec, read, time, modules.math));
  for (const [id, obj] of Object.entries(spec.objects)) {
    if (obj.kind === "mesh" || obj.kind === "light" || obj.kind === "ray" || obj.kind === "voxels") continue;
    const frame = () => read(id);
    const layer = obj.kind === "text" ? new Txt({
      text: vars.get("text_" + id, obj.text), fontSize: obj.fontSize ?? 52,
      fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif', fill: () => frame().color,
    }) : modules.math!.mathLayer(obj, frame);
    layer.position(() => [frame().position[0], frame().position[1]]);
    layer.rotation(() => frame().angle);
    layer.opacity(() => frame().opacity);
    layer.scale(() => frame().scale);
    root.add(layer);
  }
  view.add(root);
  return root;
}

export function makeMotionScene(spec: MotionScene, modules: MotionModules) {
  return makeScene2D(function* (view) {
    const time = createSignal(0);
    if (spec.background) view.fill(spec.background);
    addMotion(view, spec, time, modules);
    yield* time(spec.duration, spec.duration, linear);
  });
}
