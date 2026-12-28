import { z } from "zod";
import { blendModes, coverResolutions, fitsCover, layerKinds, sizeKey } from "../src/narration/cover.ts";
import { imageFormats } from "../src/plugins/media.ts";
import { isSafeId } from "../src/narration/model.ts";
import { storyImageId } from "../src/narration/storyboard.ts";
import { videoLanguageSchema } from "./videoLanguage.ts";

const id = z.string().refine(isSafeId);
const color = z.string().regex(/^#[a-f0-9]{6}$/i);
const dimension = z.number().int().min(16).max(8192);
const size = z.strictObject({ w: dimension, h: dimension });
export const coverSize = size.refine(fitsCover, "Maximum cover area is 32 megapixels");
const point = z.number().min(-100000).max(100000);
const length = z.number().min(1).max(65536);
const fraction = z.number().min(0).max(1);
const region = z.strictObject({ x: fraction, y: fraction, w: fraction.positive(), h: fraction.positive() });
const stroke = z.strictObject({
  mode: z.enum(["paint", "erase", "hide", "reveal"]), color, width: z.number().positive().max(128),
  points: z.array(z.tuple([point, point])).min(1).max(10000), clip: region.optional(),
});
const opacity = z.number().min(0).max(100);
const pixels = z.number().min(0).max(65536);
const adjustment = z.number().min(0).max(400);
const angle = z.number().min(-360).max(360);

export const layerSchema = z.strictObject({
  id, kind: z.enum(layerKinds), name: z.string().max(255), parent: id.optional(),
  x: point, y: point, w: length, h: length,
  locked: z.boolean().optional(), hidden: z.boolean().optional(),
  opacity: opacity.optional(), blend: z.enum(blendModes).optional(), angle: angle.optional(),
  flipX: z.boolean().optional(), flipY: z.boolean().optional(),
  file: z.string().regex(storyImageId).optional(), fit: z.enum(["contain", "cover"]).optional(),
  frameRelative: z.boolean().optional(),
  crop: region.refine(r => r.x + r.w <= 1.000001 && r.y + r.h <= 1.000001).optional(),
  text: z.string().max(8192).optional(), font: z.string().max(128).optional(), fontSize: pixels.optional(),
  bold: z.boolean().optional(), italic: z.boolean().optional(), align: z.enum(["left", "center", "right"]).optional(),
  fill: color.optional(), gradient: color.optional(), direction: angle.optional(),
  border: color.optional(), lineWidth: pixels.optional(), radius: pixels.optional(),
  shadow: color.optional(), shadowBlur: pixels.optional(), shadowX: point.optional(), shadowY: point.optional(),
  brightness: adjustment.optional(), contrast: adjustment.optional(), saturation: adjustment.optional(),
  hue: angle.optional(), blur: pixels.optional(),
  mask: region.extend({ ellipse: z.boolean().optional(), invert: z.boolean().optional() }).optional(),
  strokes: z.array(stroke).max(4000).optional(),
  code: z.string().max(100000).optional(), css: z.string().max(50000).optional(),
  time: z.number().min(0).max(86400).optional(),
  variables: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/), z.union([z.string().max(256), point])).optional(),
});
export const artworkSchema = size.extend({
  background: color.optional(), layers: z.array(layerSchema).max(256),
}).refine(art => {
  const groups = new Set(art.layers.filter(l => l.kind === "group").map(l => l.id));
  return fitsCover(art) && new Set(art.layers.map(l => l.id)).size === art.layers.length &&
    art.layers.every(l => (!l.parent || (l.kind !== "group" && groups.has(l.parent))) &&
      (l.kind === "image" ? !!l.file : !l.file) &&
      (l.kind !== "motion" || !!l.code?.trim()));
}, "Check canvas size, layer IDs, groups, source code and image references");

const outputs = z.array(coverSize).min(1).max(16).refine(sizes => new Set(sizes.map(sizeKey)).size === sizes.length);
const quality = z.number().int().min(1).max(100).optional();
const lossless = z.boolean().optional();
const progressive = z.boolean().optional();
const coverEncodingSchema = z.strictObject({
  png: z.strictObject({
    compression: z.number().int().min(0).max(9).optional(), interlaced: z.boolean().optional(),
  }).optional(),
  jpeg: z.strictObject({ quality, progressive, subsampling: z.enum(["444", "420"]).optional() }).optional(),
  webp: z.strictObject({
    quality, lossless, alphaQuality: quality, effort: z.number().int().min(0).max(6).optional(),
  }).optional(),
  avif: z.strictObject({
    quality, lossless, alphaQuality: quality, speed: z.number().int().min(0).max(10).optional(),
    subsampling: z.enum(["444", "422", "420"]).optional(),
  }).optional(),
  jxl: z.strictObject({
    quality, lossless, progressive, effort: z.number().int().min(1).max(9).optional(),
    decodingSpeed: z.number().int().min(0).max(4).optional(),
  }).optional(),
});
export const coverOptionsSchema = z.record(videoLanguageSchema, z.strictObject({
  outputs: outputs.optional(), resolution: z.enum(coverResolutions).optional(),
  format: z.enum(imageFormats).optional(), quality: opacity.min(1).optional(), encoding: coverEncodingSchema.optional(),
}));

export const coverSchema = z.strictObject({
  art: artworkSchema, outputs,
  split: z.boolean().optional(), follow: z.boolean().optional(),
  variants: z.record(z.string().regex(/^\d+x\d+$/), artworkSchema).optional(),
  format: z.enum(imageFormats).optional(), quality: opacity.min(1).optional(),
}).refine(c => {
  const variants = Object.entries(c.variants ?? {});
  return variants.length <= 64 &&
    variants.every(([key, art]) => key === sizeKey(art));
}, "Use unique output sizes and matching variant dimensions");

export const coversSchema = z.record(videoLanguageSchema, coverSchema);
