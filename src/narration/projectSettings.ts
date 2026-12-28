import type { inputSpaces, outputSpaces } from "./colorSpaces";
export const frameRates = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 90, 120];
export const sizes = [
  [1280, 720],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
  [4096, 2160],
  [1080, 1920],
  [1080, 1080],
] as const;
export const fits = ["contain", "cover", "stretch"] as const;
export const filters = ["nearest", "bilinear", "bicubic"] as const;
export const retimes = ["sample", "blend", "flow"] as const;
export const proxyFormats = ["h264", "prores-proxy", "prores-lt", "dnxhr-lb", "dnxhr-sq"] as const;
export type ProxyFormat = typeof proxyFormats[number];
export const defaultProxySettings = { proxy: 720, proxyFormat: "dnxhr-lb", cacheMode: "auto" } as const;
export const proxyLabels: Record<ProxyFormat, string> = {
  h264: "H.264", "prores-proxy": "ProRes 422 Proxy", "prores-lt": "ProRes 422 LT",
  "dnxhr-lb": "DNxHR LB", "dnxhr-sq": "DNxHR SQ",
};
export function playbackFormat(format: ProxyFormat | undefined, extended: boolean): ProxyFormat {
  return extended ? format ?? defaultProxySettings.proxyFormat : "h264";
}
export type Dictionary = Record<string, string>;
export type Region = {
  coverTexts?: Dictionary;
  coverImages?: Dictionary;
  scenes?: Dictionary;
  pictures?: Dictionary;
  sounds?: Dictionary;
  titles?: Dictionary;
  variables?: Record<string, Dictionary>;
};
export type ProjectSettings = {
  uiMessages?: Record<string, Dictionary>;
  regions?: Record<string, Region>;
  codecs?: import("./codecs").CodecSettings;
  width: number;
  height: number;
  fps: number;
  exportFps: number;
  fit: (typeof fits)[number];
  filter: (typeof filters)[number];
  retime: (typeof retimes)[number];
  background: string;
  guides: boolean;
  grid: boolean;
  quality: number;
  sampleRate: number;
  channels: number;
  languages?: import("./model").NarrationLocale[];
  sourceLanguage?: import("./model").NarrationLocale;
  workflows?: import("./model").Localized<import("./model").Workflow>;
  standard?: import("./audioModel").Standard;
  target?: number;
  zoom?: number;
  proxy?: number;
  proxyFormat?: ProxyFormat;
  cacheMode?: "off" | "manual" | "auto";
  cacheMB?: number;
  management?: import("./colorSpaces").Management;
  space?: typeof inputSpaces[number];
  outputSpace?: typeof outputSpaces[number];
  lut?: "none" | "contrast" | "warm" | "mono" | "custom";
  cube?: string;
  cubeName?: string;
  lutMix?: number;
  capture?: "auto" | "opus" | "pcm";
  pcm?: "pcm_s16le" | "pcm_s24le" | "pcm_f32le";
  bitrate?: number;
  aac?: number;
  minChars?: number;
  maxChars?: number;
  linesPerCue?: number;
};

export function draftScale({ width, height }: ProjectSettings) {
  return width % 4 === 0 && height % 4 === 0 ? 0.5 : 1;
}

export function imageSize(
  w: number,
  h: number,
  iw: number,
  ih: number,
  fit: ProjectSettings["fit"] = "contain",
) {
  if (fit === "stretch") return { width: w, height: h };
  const scale = fit === "cover" ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
  return { width: iw * scale, height: ih * scale };
}
