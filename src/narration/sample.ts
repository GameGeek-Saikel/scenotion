/** Shared metadata for the single editable project template. */
export const sampleProject = {
  id: "seed-geometry",
  name: "Seed Geometry",
  width: 3840,
  height: 2160,
  fps: 30,
  exportFps: 60,
} as const;

export type ProjectEntry = typeof sampleProject.id | "footage";

/** Older cuts addressed one continuous reel. Keep their edit and keyframe times on that clock. */
export function motionSample(
  source: string, seconds: number, variables: Record<string, string | number> = {}, trim = seconds,
) {
  if (source === "Phyllotaxis" && trim >= 9 && trim < 216) {
    const shot = Math.floor(trim / 9);
    return { seconds: seconds - shot * 9, variables: { shotNumber: shot + 1, ...variables } };
  }
  return { seconds, variables };
}
