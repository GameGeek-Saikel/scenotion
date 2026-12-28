import type { MotionCamera, MotionObject, MotionScene, MotionStep } from "./schema";

type Values = MotionStep["to"];
const defaults: Required<Values> = {
  position: [0, 0, 0], rotation: [0, 0, 0], angle: 0, scale: 1, opacity: 1, progress: 1,
  color: "#62ded3", fov: 45, lookAt: [0, 0, 0], intensity: 1,
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function interpolate(a: number | string | number[], b: number | string | number[], t: number) {
  if (Array.isArray(a) && Array.isArray(b)) return a.map((v, i) => mix(v, b[i], t));
  if (typeof a === "number" && typeof b === "number") return mix(a, b, t);
  if (typeof a !== "string" || typeof b !== "string") throw Error("Mismatched animation values");
  const channel = (v: string, i: number) => parseInt(v.slice(i, i + 2), 16);
  return "#" + [1, 3, 5].map(i =>
    Math.round(mix(channel(a, i), channel(b, i), t)).toString(16).padStart(2, "0")).join("");
}

/** Compile once. Sample in any order at source times in seconds. */
export function animateScene(scene: MotionScene) {
  const tracks = new Map<string, MotionStep[]>();
  for (const step of Object.values(scene.steps ?? {}).sort((a, b) => a.at - b.at)) {
    if (!tracks.has(step.target)) tracks.set(step.target, []);
    tracks.get(step.target)!.push(step);
  }
  return function sample<T extends MotionObject | MotionCamera>(target: string, initial: T, time: number) {
    const frame = { ...defaults, ...initial };
    for (const step of tracks.get(target) ?? []) {
      if (step.at > time) break;
      const p = step.duration ? Math.min(1, (time - step.at) / step.duration) : 1;
      const t = step.ease === "hold" ? Math.floor(p) : step.ease === "in" ? p ** 2 :
        step.ease === "out" ? 1 - (1 - p) ** 2 : step.ease === "smooth" ? p * p * (3 - 2 * p) : p;
      for (const key of Object.keys(step.to) as (keyof Values)[]) {
        Reflect.set(frame, key, interpolate(frame[key], step.to[key]!, t));
      }
    }
    return frame;
  };
}
export type MotionFrame = ReturnType<ReturnType<typeof animateScene>>;
export type ReadFrame = (id: string) => MotionFrame;
