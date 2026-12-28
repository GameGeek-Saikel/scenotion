import { ValueDispatcher, type FullSceneDescription } from "@motion-canvas/core";
import { ids } from "../../src/plugins/catalog";
import { motionRequirements } from "../../src/motion/project";
import type { MotionScene } from "../../src/motion/schema";
import type { ThreeService, MathService } from "../../src/plugins/sdk";
import { enabled, runtime } from "./state";

export async function createScene(input: MotionScene) {
  const { motionSchema } = await import("../../src/motion/schema");
  const scene = motionSchema.parse(input);
  const needed = motionRequirements(scene);
  for (const id of needed) if (!enabled(id)) throw Error("Missing plugin · " + id);
  const three = runtime.services.get(ids.three) as ThreeService;
  const math = runtime.services.get(ids.math) as MathService;
  const [{ makeMotionScene }, spatial, graphics] = await Promise.all([
    import("../../src/motion/render"),
    needed.includes(ids.three) ? three.load() : undefined,
    needed.includes(ids.math) ? math.load() : undefined,
  ]);
  return makeMotionScene(scene, { three: spatial, math: graphics });
}

export async function loadProjectMotion(source: string, scene: MotionScene) {
  const description = await createScene(scene) as FullSceneDescription;
  return { ...description, name: source, onReplaced: new ValueDispatcher(description) };
}
