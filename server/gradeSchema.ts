import { z } from "zod";
import { bands, channels, maxNodes, maxPoints, maxRecentLuts, maxSamples, maxStills, primaryRanges, secondaryCurves, type Primary } from "../src/narration/grading.ts";
import { storyImageId } from "../src/narration/storyboard.ts";

const percent = z.number().min(0).max(100);
const unit = z.number().min(0).max(1);
const signed = z.number().min(-1).max(1);
const balance = z.tuple([signed, signed, signed, signed]);
const custom = z.strictObject({ preset: z.literal("custom"), cube: z.string().regex(/^[a-f0-9]{64}$/), name: z.string().max(160) });
export const recentLutsSchema = z.array(custom).max(maxRecentLuts);
const curve = z.array(z.tuple([unit, unit])).min(2).max(maxPoints).refine(points =>
  points[0]?.[0] === 0 && points.at(-1)?.[0] === 1 &&
  points.every(([x], i) => !i || x > points[i - 1][0]), "Curve points must increase from 0 to 1");
const primary = Object.fromEntries(Object.entries(primaryRanges).map(([key, [min, max]]) =>
  [key, z.number().min(min).max(max)])) as Record<Primary, z.ZodNumber>;
const keySample = {
  color: z.tuple([unit, unit, unit]),
  center: z.tuple([z.number().min(0).max(360), percent, percent]).optional(),
  hue: z.number().min(0).max(180), saturation: percent, lightness: percent,
};

export const gradeSchema = z.array(z.strictObject({
  ...primary,
  name: z.string().max(64),
  locked: z.boolean(),
  disabled: z.boolean(),
  mix: percent,
  lift: balance, gamma: balance, gain: balance, offset: balance,
  curves: z.partialRecord(z.enum(channels), curve),
  secondary: z.partialRecord(z.enum(secondaryCurves), curve).refine(curves =>
    Object.entries(curves).every(([key, points]) => !key.startsWith("hue") || points[0]?.[1] === points.at(-1)?.[1]),
    "Hue curves must meet at the seam"),
  bands: z.partialRecord(z.enum(bands), z.tuple([z.number().min(-60).max(60),
    z.number().min(-100).max(100), z.number().min(-100).max(100)])),
  qualifier: z.strictObject({
    ...keySample, softness: percent,
    samples: z.array(z.strictObject({ ...keySample, subtract: z.boolean().optional() })).max(maxSamples - 1).optional(),
    black: z.number().min(0).max(49).optional(), white: z.number().min(0).max(49).optional(),
    blur: z.number().min(0).max(12).optional(), denoise: percent.optional(),
    invert: z.boolean().optional(),
  }),
  window: z.strictObject({
    shape: z.enum(["ellipse", "rectangle"]), x: percent, y: percent,
    width: z.number().min(1).max(200), height: z.number().min(1).max(200), feather: percent,
    invert: z.boolean().optional(),
  }),
  look: z.union([
    z.strictObject({ preset: z.enum(["contrast", "warm", "mono"]) }),
    custom,
  ]),
  lutMix: percent,
}).partial()).min(1).max(maxNodes);

export const stillsSchema = z.array(z.strictObject({
  file: z.string().regex(storyImageId), name: z.string().max(255), nodes: gradeSchema,
})).max(maxStills);
