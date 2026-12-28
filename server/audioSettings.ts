import { proxyFormats } from "../src/narration/projectSettings.ts";
import { gamuts, ranges, inputSpaces, outputSpaces } from "../src/narration/colorSpaces.ts";
import { effectTypes, eqShapes, eqTypes, loudnessTargetRange, standards } from "../src/narration/audioModel.ts";
import { z } from "zod";
const range = (a: number, b: number) => z.number().min(a).max(b);
const on = z.boolean();
const gain = range(-60, 24);
export const channelSchema = z.strictObject({
  order: z
    .array(z.enum(effectTypes))
    .max(effectTypes.length)
    .refine((items) => new Set(items).size === items.length)
    .optional(),
  proportionalQ: on.optional(),
  eqType: z.enum(eqTypes).optional(),
  panEnabled: on.optional(),
  sidechain: z.number().int().nonnegative().optional(),
  expander: on.optional(),
  gateRange: range(0, 60).optional(),
  gateRatio: range(1, 13).optional(),
  gateAttack: range(0.5, 100).optional(),
  gateHold: range(0, 4000).optional(),
  gateRelease: range(5, 4000).optional(),
  limitAttack: range(0.1, 30).optional(),
  limitHold: range(0, 4000).optional(),
  limitRelease: range(5, 4000).optional(),
  spread: range(0, 100).optional(),
  extend: range(-60, 10).optional(),
  db: gain,
  pan: range(-100, 100),
  depth: range(0, 100),
  width: range(0, 200),
  rotation: range(0, 360),
  bypass: on,
  normalize: on,
  deEss: on,
  frequency: range(700, 9000),
  amount: range(0, 100),
  response: z.enum(["slow", "medium", "fast"]),
  range: z.enum(["narrow", "wide", "high"]),
  dynamics: on,
  compressor: on,
  threshold: range(-60, 0),
  ratio: range(1, 20),
  attack: range(0.1, 100),
  hold: range(0, 4000),
  release: range(5, 4000),
  knee: range(0, 100),
  dry: range(0, 100),
  makeup: range(-20, 20),
  gate: on,
  floor: range(-80, 0),
  limiter: on,
  ceiling: range(-30, 0),
  eq: on,
  trim: range(-20, 20),
  bands: z
    .array(
      z.strictObject({
        on,
        hz: range(20, 22000),
        db: range(-20, 20),
        q: range(0.3, 12),
        dynamic: range(0, 24).optional(),
        threshold: range(-70, 0).optional(),
        shape: z.enum(eqShapes).optional(),
        slope: range(6, 24).multipleOf(6),
      }),
    )
    .length(6),
});
export const presetSchema = z.strictObject({
  name: z.string().trim().min(1).max(64),
  type: z.enum(["chain", "deEss", "dynamics", "eq", "pan", "normalize"]),
  mix: channelSchema,
});
export const advancedSettings = {
  standard: z.enum(standards).optional(),
  target: range(...loudnessTargetRange).optional(),
  zoom: range(10, 500).optional(),
  proxy: z.union([z.literal(0), z.literal(540), z.literal(720), z.literal(1080)]).optional(),
  proxyFormat: z.enum(proxyFormats).optional(),
  cacheMode: z.enum(["off", "manual", "auto"]).optional(),
  cacheMB: z.union([z.literal(0), z.literal(64), z.literal(128), z.literal(256), z.literal(512), z.literal(1024)]).optional(),
  management: z.strictObject({
    gamut: z.enum(gamuts),
    hdr: z.boolean(),
    input: z.enum(ranges),
    output: z.enum(ranges),
    overrides: z.record(z.string().regex(/^take-[a-f0-9-]+\.mp4$/), z.strictObject({
      space: z.enum(inputSpaces).optional(),
      range: z.enum(ranges).optional(),
    })).optional(),
  }).optional(),
  space: z.enum(inputSpaces).optional(),
  outputSpace: z.enum(outputSpaces).optional(),
  lut: z.enum(["none", "contrast", "warm", "mono", "custom"]).optional(),
  cube: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  cubeName: z.string().max(160).optional(),
  lutMix: range(0, 100).optional(),
  capture: z.enum(["auto", "opus", "pcm"]).optional(),
  pcm: z.enum(["pcm_s16le", "pcm_s24le", "pcm_f32le"]).optional(),
  bitrate: range(32, 320).int().optional(),
  aac: range(64, 320).int().optional(),
  minChars: range(1, 120).int().optional(),
  maxChars: range(1, 120).int().optional(),
  linesPerCue: range(1, 6).int().optional(),
};
