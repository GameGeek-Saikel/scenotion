import type { Channel } from "./audioModel";
export const sections = {
  deEss: ["deEss", "frequency", "amount", "response", "range"],
  dynamics: [
    "dynamics",
    "compressor",
    "sidechain",
    "threshold",
    "ratio",
    "attack",
    "hold",
    "release",
    "dry",
    "makeup",
    "knee",
    "expander",
    "gateRange",
    "gateRatio",
    "gateAttack",
    "gateHold",
    "gateRelease",
    "limitAttack",
    "limitHold",
    "limitRelease",
    "gate",
    "floor",
    "limiter",
    "ceiling",
  ],
  eq: ["eq", "bands", "trim", "proportionalQ", "eqType"],
  pan: ["pan", "panEnabled", "spread", "extend", "depth", "width", "rotation"],
  normalize: ["normalize"],
} as const;
export type Section = keyof typeof sections;
export type Preset = { type: Section | "chain"; name: string; mix: Channel };
export function applyPreset(to: Channel, preset: Preset): Channel {
  const from = structuredClone(preset.mix);
  if (preset.type === "chain") return { ...from, db: to.db };
  return { ...to, ...Object.fromEntries(sections[preset.type].map((key) => [key, from[key]])) };
}
