import { z } from "zod";
import { isSafeId } from "../narration/model.ts";
import { formulaTerms } from "./terms.ts";

const coord = z.number().min(-100000).max(100000);
const positive = z.number().positive().max(100000);
const unit = z.number().min(0).max(1);
const rgb = z.string().regex(/^#[0-9a-f]{6}$/i);
const pair = z.tuple([coord, coord]);
const triple = z.tuple([coord, coord, coord]);
const direction = triple.refine(v => Math.hypot(...v) > 1e-8, "Expected a nonzero direction");
const fov = z.number().min(5).max(150);
const scale = z.number().min(0.001).max(100);
const seconds = z.number().min(0).max(600);
const id = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).refine(k =>
  isSafeId(k) && k !== "camera" && k !== "prototype" && !k.includes("__"));
const texCommands = new Set((
  "frac dfrac tfrac sqrt sum prod int oint iint iiint lim infty partial nabla cdot times div pm mp circ " +
  "lt gt le leq ge geq ne neq approx equiv sim propto to mapsto rightarrow leftarrow Rightarrow iff implies " +
  "alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho " +
  "sigma tau phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega " +
  "sin cos tan arcsin arccos arctan sinh cosh tanh log ln exp min max arg det mod gcd abs dot ddot " +
  "vec hat widehat tilde bar overline underline overbrace underbrace binom choose left right lvert rvert " +
  "langle rangle lfloor rfloor lceil rceil vert Vert text mathrm mathbf mathit mathbb mathcal operatorname " +
  "in notin subset subseteq cup cap forall exists neg land lor emptyset cdots ldots vdots ddots " +
  "otimes oplus perp parallel angle triangle degree quad qquad displaystyle textstyle limits nolimits " +
  "begin end"
).split(" "));

/** Accept mathematical notation without user macros, external resources or markup. */
export function validTex(tex: string) {
  if (/[<>%#$\u0000-\u001f]/.test(tex) || /\\(?:begin|end)(?!\{(?:[pbvV]?matrix|cases|aligned)\})/.test(tex))
    return false;
  let depth = 0;
  for (const [token] of tex.matchAll(/\\[a-zA-Z]+|\\.|[{}]|\\/g)) {
    if (token === "{" && ++depth > 16 || token === "}" && --depth < 0) return false;
    if (token.startsWith("\\") && !/^\\[\\{}| ,;:!]/.test(token) && !texCommands.has(token.slice(1))) return false;
  }
  return depth === 0 && formulaTerms(tex).length > 0;
}
const tex = z.string().trim().min(1).max(512).refine(validTex, "Unsupported or unbalanced math notation");
const base = {
  position: triple.optional(), color: rgb.optional(), opacity: unit.optional(), scale: scale.optional(),
};
const flat = { ...base, angle: coord.optional() };
const drawn = { ...flat, progress: unit.optional(), stroke: z.number().positive().max(50).optional() };
const fontSize = z.number().min(8).max(300).optional();
const directionFields = { origin: triple, direction };
const row = z.array(coord).min(1).max(32);

export const objectSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("mesh"), ...base,
    shape: z.enum(["box", "sphere", "cone", "cylinder", "torus", "torusKnot", "plane", "icosahedron"]),
    rotation: triple.optional(), dimensions: z.tuple([positive, positive, positive]).optional(),
    roughness: unit.optional(), metalness: unit.optional(), wireframe: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("light"), position: triple.optional(), color: rgb.optional(),
    type: z.enum(["ambient", "directional", "point"]), intensity: z.number().min(0).max(1000) }),
  z.strictObject({ kind: z.literal("text"), ...flat, text: z.string().min(1).max(240), fontSize }),
  z.strictObject({ kind: z.literal("formula"), ...flat, lines: z.array(tex).min(1).max(24),
    fontSize, progress: unit.optional() }),
  z.strictObject({ kind: z.literal("axes"), ...drawn, x: pair, y: pair, unit: positive, grid: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("plot"), ...drawn, points: z.array(pair).min(2).max(4096),
    unit: positive, closed: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("function"), ...drawn, fn: z.enum(["sin", "cos", "exp", "polynomial"]),
    domain: pair, unit: positive, coefficients: row.optional(), amplitude: coord.optional(), frequency: coord.optional(),
    phase: coord.optional() }),
  z.strictObject({ kind: z.literal("vector"), ...drawn, from: pair.optional(), to: pair, unit: positive }),
  z.strictObject({ kind: z.literal("circle"), ...drawn, radius: positive }),
  z.strictObject({ kind: z.literal("matrix"), ...flat, values: z.array(row).min(1).max(32), fontSize,
    progress: unit.optional() }),
  z.strictObject({ kind: z.literal("array"), ...flat, values: row, fontSize, progress: unit.optional() }),
  z.strictObject({ kind: z.literal("fft"), ...flat, samples: z.array(coord).min(2).max(64).refine(
    a => !(a.length & (a.length - 1)), "FFT requires a power of two"), progress: unit.optional() }),
  z.strictObject({ kind: z.literal("ray"), ...base, ...directionFields, progress: unit.optional(),
    spheres: z.array(z.strictObject({ center: triple, radius: positive })).min(1).max(64),
    bounces: z.number().int().min(0).max(32).optional(), length: positive.optional() }),
  z.strictObject({ kind: z.literal("voxels"), ...base, ...directionFields, progress: unit.optional(),
    size: z.tuple([z.int().min(1).max(64), z.int().min(1).max(64), z.int().min(1).max(64)]) }),
]);
const step = z.strictObject({
  target: z.union([id, z.literal("camera")]), at: seconds, duration: seconds,
  ease: z.enum(["linear", "smooth", "hold", "in", "out"]).optional(),
  to: z.strictObject({
    position: triple.optional(), rotation: triple.optional(), scale: scale.optional(), angle: coord.optional(),
    color: rgb.optional(), progress: unit.optional(), opacity: unit.optional(), lookAt: triple.optional(),
    fov: fov.optional(), intensity: z.number().min(0).max(1000).optional(),
  }),
});
const camera = z.strictObject({ position: triple, lookAt: triple.optional(), fov: fov.optional() });
export const motionId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/).refine(isSafeId);
export const motionSchema = z.strictObject({
  name: z.string().trim().min(1).max(96), duration: seconds.min(0.04),
  background: rgb.optional(), camera: camera.optional(),
  objects: z.record(id, objectSchema), steps: z.record(id, step).optional(),
}).superRefine((scene, ctx) => {
  const error = (message: string, ...path: string[]) => ctx.addIssue({ code: "custom", message, path });
  const objects = Object.entries(scene.objects);
  if (!objects.length || objects.length > 128) error("Expected 1–128 objects", "objects");
  for (const [key, obj] of objects) {
    if (obj.kind === "axes" && [obj.x, obj.y].some(([min, max]) => max <= min || max - min > 200))
      error("Expected increasing axes of at most 200 units", "objects", key);
    if (obj.kind === "function" && (obj.domain[0] >= obj.domain[1] || obj.fn === "polynomial" && !obj.coefficients))
      error("Check domain and coefficients", "objects", key);
    if (obj.kind === "matrix" && obj.values.some(r => r.length !== obj.values[0].length))
      error("Expected rectangular matrix", "objects", key);
  }
  const steps = Object.entries(scene.steps ?? {});
  if (steps.length > 512) error("Too many steps", "steps");
  const ends = new Map<string, number>();
  for (const [key, s] of steps.sort((a, b) => a[1].at - b[1].at)) {
    const object = s.target === "camera" ? scene.camera : scene.objects[s.target];
    if (!object || s.at + s.duration > scene.duration + 1e-8 || !Object.keys(s.to).length) {
      error("Check step target, timing and properties", "steps", key);
      continue;
    }
    const shape = "kind" in object ? objectSchema.options.find(o => o.shape.kind.value === object.kind)!.shape : camera.shape;
    for (const prop of Object.keys(s.to)) {
      const lane = s.target + "." + prop;
      if (!Object.prototype.hasOwnProperty.call(shape, prop) || s.at < (ends.get(lane) ?? 0) - 1e-8)
        error("Unsupported property or overlapping steps", "steps", key, "to", prop);
      ends.set(lane, s.at + s.duration);
    }
  }
});
const nativeField = z.discriminatedUnion("type", [
  z.strictObject({ type:z.literal("text"), initial:z.string().max(240), maxLength:z.literal(240).default(240) }),
  z.strictObject({ type:z.literal("color"), initial:rgb }),
  z.strictObject({ type:z.literal("number"), initial:coord, min:coord, max:coord, step:positive.optional() }),
]).refine(field => field.type !== "number" || field.min <= field.initial && field.initial <= field.max,
  "Initial value outside the numeric range");

export const nativeMotionSchema = z.strictObject({
  kind: z.literal("tsx"),
  name: z.string().trim().min(1).max(96),
  duration: seconds.min(0.04),
  code: z.string().min(1).max(131072),
  requires: z.array(z.enum(["scenotion.three", "scenotion.math"])).max(2).optional(),
  fields: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/).refine(key=>!(key in Object.prototype)&&key!=="prototype"),nativeField)
    .refine(fields => Object.keys(fields).length <= 64).optional(),
});
export type NativeMotion = z.infer<typeof nativeMotionSchema>;
export type ProjectMotion = MotionScene | NativeMotion;
export const motionScenesSchema = z.record(motionId, z.union([nativeMotionSchema, motionSchema]))
  .refine(s => Object.keys(s).length <= 256, "Too many project motions");

export type MotionScene = z.infer<typeof motionSchema>;
export type MotionObject = z.infer<typeof objectSchema>;
export type MotionStep = z.infer<typeof step>;
export type MotionCamera = z.infer<typeof camera>;
