// Persisted audio settings are readable even without a signal processor.
export const eqShapes = ["lowShelf", "peak", "highShelf", "highPass", "lowPass"] as const;
export type EqShape = (typeof eqShapes)[number];
export type Band = {
  on: boolean;
  hz: number;
  db: number;
  q: number;
  slope: number;
  shape?: EqShape;
  dynamic?: number;
  threshold?: number;
};

export const effectTypes = ["deEss", "dynamics", "eq", "normalize", "pan"] as const;
export type EffectType = (typeof effectTypes)[number];
export const eqTypes = ["digital", "ssl4k", "nevev", "focusrite"] as const;
export type EqType = (typeof eqTypes)[number];

export type Channel = {
  order?: EffectType[];
  eqType?: EqType;
  proportionalQ?: boolean;
  panEnabled?: boolean;
  sidechain?: number;
  expander?: boolean;
  gateRange?: number;
  gateRatio?: number;
  gateAttack?: number;
  gateHold?: number;
  gateRelease?: number;
  limitAttack?: number;
  limitHold?: number;
  limitRelease?: number;
  spread?: number;
  extend?: number;
  db: number;
  pan: number;
  depth: number;
  width: number;
  rotation: number;
  bypass: boolean;
  normalize: boolean;
  deEss: boolean;
  frequency: number;
  amount: number;
  response: "slow" | "medium" | "fast";
  range: "narrow" | "wide" | "high";
  dynamics: boolean;
  compressor: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  hold: number;
  release: number;
  knee: number;
  dry: number;
  makeup: number;
  gate: boolean;
  floor: number;
  limiter: boolean;
  ceiling: number;
  eq: boolean;
  bands: Band[];
  trim: number;
};

export function channel(vo = false): Channel {
  return {
    db: 0,
    pan: 0,
    depth: 0,
    width: 100,
    rotation: 0,
    bypass: false,
    normalize: false,
    deEss: vo,
    frequency: 8020,
    amount: 90,
    response: "medium",
    range: "narrow",
    dynamics: vo,
    compressor: true,
    threshold: -15,
    ratio: 4,
    attack: 10,
    hold: 0,
    release: 244,
    knee: 0,
    dry: 0,
    makeup: 0,
    gate: false,
    floor: -50,
    limiter: false,
    ceiling: -7.8,
    eq: vo,
    trim: 0,
    bands: [
      { on: true, hz: 70, db: 0, q: 1, slope: 18 },
      { on: true, hz: 102, db: -4, q: 7, slope: 12 },
      { on: true, hz: 1200, db: 3, q: 3, slope: 12 },
      { on: true, hz: 3600, db: -5, q: 4, slope: 12 },
      { on: true, hz: 6300, db: -3, q: 4.5, slope: 12 },
      { on: false, hz: 22000, db: 0, q: 1, slope: 12 },
    ],
  };
}

export type AudioChannels = 1 | 2;
export type AudioTrack = { name?: string; disabled?: boolean; mix?: Channel; channels?: AudioChannels };

export function trackChannels(track?: AudioTrack, outputChannels?: number): AudioChannels {
  return track?.channels ?? (outputChannels === 1 ? 1 : 2);
}
export const standards = [
  "BS.1770-1",
  "BS.1770-4",
  "EBU R128",
  "ATSC A/85",
  "OP-59",
  "TR-B32",
  "AGCOM 219",
  "Netflix",
  "YouTube",
  "Podcast",
  "Custom",
] as const;
export type Standard = (typeof standards)[number];
export const defaultTarget = -16;
export const loudnessTargetRange = [-40, -5] as const;
export const targetFor = (s?: { standard?: Standard; target?: number }) => s?.target ?? defaultTarget;
export type Reading = {
  left: number;
  right: number;
  peak: number;
  lra: number;
  momentary: number;
  short: number;
  integrated: number;
  keyDb?: number;
  inputDb?: number;
  gateGr?: number;
  limitGr?: number;
  gr: number;
  ess: number;
};
