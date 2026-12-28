import type { ProjectMotion } from "./schema";
import type { NarrationScript } from "../narration/model";
import { ids } from "../plugins/manifest.ts";

export const motionPrefix = "project/";
export function projectMotion(source: string, script?: NarrationScript | null) {
  if (!source.startsWith(motionPrefix) || !script?.motionScenes) return;
  const id = source.slice(motionPrefix.length);
  if (Object.prototype.hasOwnProperty.call(script.motionScenes, id)) return script.motionScenes[id];
}

export function motionRequirements(scene: ProjectMotion) {
  // The core runs TSX. Only imported extensions need a plugin.
  if ("kind" in scene) return [...new Set(scene.requires)];
  const kinds = Object.values(scene.objects).map(object => object.kind);
  const spatial = !!scene.camera || kinds.some(kind => ["mesh", "light", "ray", "voxels"].includes(kind));
  const math = !spatial || kinds.some(kind => !["mesh", "light", "text"].includes(kind));
  return [...(spatial ? [ids.three] : []), ...(math ? [ids.math] : [])];
}

export function projectMotionNames(script: NarrationScript, enabled: (id: string) => boolean) {
  return Object.entries(script.motionScenes ?? {}).flatMap(([id, scene]) =>
    motionRequirements(scene).every(enabled) ? [motionPrefix + id] : []);
}
