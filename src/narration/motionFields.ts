import { projectMotion } from "../motion/project.ts";
import { codeMotions } from "../plugins/manifest.ts";
import type { NarrationScript } from "./model";

export type MotionField =
  | { type: "color" | "text"; initial: string; maxLength?: number }
  | { type: "number"; initial: number; min: number; max: number; step?: number };

export const chapterFields = {
  chapterText: { type: "text", initial: "SEED GEOMETRY" },
  seedRadius: { type: "number", initial: 232, min: 80, max: 270 },
  canvasColor: { type: "color", initial: "#060e1c" },
} satisfies Record<string, MotionField>;

export function motionFields(source: string, script?: NarrationScript | null): Record<string, MotionField> | undefined {
  if (source === "local/Chapter") return chapterFields;
  if (codeMotions.includes(source)) return { title: { type: "text", initial: "", maxLength: 240 } };
  if (source === "Phyllotaxis")
    return { shotNumber: { type: "number", initial: 1, min: 1, max: 24, step: 1 } };
  const motion = projectMotion(source, script);
  if (!motion) return;
  if ("kind" in motion) return motion.fields ?? {};
  const fields: Record<string, MotionField> = {};
  if (motion.camera) fields.cameraFov = { type: "number", initial: motion.camera.fov ?? 45, min: 5, max: 150 };
  for (const [id, obj] of Object.entries(motion.objects)) {
    if (obj.kind === "text") fields["text_" + id] = { type: "text", initial: obj.text, maxLength: 240 };
    fields["color_" + id] = { type: "color", initial: obj.color ?? "#62ded3" };
    if (obj.kind !== "light")
      fields["scale_" + id] = { type: "number", initial: obj.scale ?? 1, min: .001, max: 100, step: .01 };
  }
  return fields;
}
