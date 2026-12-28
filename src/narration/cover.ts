import { captionSource as sourceLocale, type NarrationScript } from "./model.ts";
import type { CoverEncoding } from "./coverEncoding";

export const coverPresets = [
  { w: 1080, h: 1080, ratio: "1:1", platforms: [] },
  { w: 1920, h: 1080, ratio: "16:9", platforms: ["YouTube", "Bilibili"] },
  { w: 1440, h: 1080, ratio: "4:3", platforms: ["Bilibili", "TikTok"] },
  { w: 1080, h: 1440, ratio: "3:4", platforms: ["TikTok"] },
  { w: 1080, h: 1920, ratio: "9:16", platforms: [] },
] as const;
export const layerKinds = ["image", "text", "rect", "ellipse", "paint", "group", "html", "svg", "motion"] as const;
export const blendModes = [
  "source-over", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn",
  "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity",
] as const;
export type Size = { w: number; h: number };
export type Point = { x: number; y: number };
export type Box = Size & Point;
export type CoverFormat = import("../plugins/media").ImageFormat;
export type LayerKind = typeof layerKinds[number];
export type BrushStroke = {
  mode: "paint" | "erase" | "hide" | "reveal";
  color: string;
  width: number;
  points: [number, number][];
  clip?: Box;
};
export type Mask = Box & { ellipse?: boolean; invert?: boolean };
export type Layer = Box & {
  id: string;
  kind: LayerKind;
  name: string;
  parent?: string;
  locked?: boolean;
  hidden?: boolean;
  opacity?: number;
  blend?: typeof blendModes[number];
  angle?: number;
  flipX?: boolean;
  flipY?: boolean;
  file?: string;
  fit?: "contain" | "cover";
  frameRelative?: boolean;
  crop?: Box;
  text?: string;
  font?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  align?: "left" | "center" | "right";
  fill?: string;
  gradient?: string;
  direction?: number;
  border?: string;
  lineWidth?: number;
  radius?: number;
  shadow?: string;
  shadowBlur?: number;
  shadowX?: number;
  shadowY?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  hue?: number;
  blur?: number;
  mask?: Mask;
  strokes?: BrushStroke[];
  code?: string;
  css?: string;
  time?: number;
  variables?: Record<string, string | number>;
};
export type Artwork = Size & { background?: string; layers: Layer[] };
export type Cover = {
  art: Artwork;
  outputs: Size[];
  follow?: boolean;
  split?: boolean;
  variants?: Record<string, Artwork>;
  format?: CoverFormat;
  quality?: number;
};
export type Covers = Record<string, Cover>;
export const coverResolutions = ["1080p", "4k", "8k"] as const;
export type CoverResolution = typeof coverResolutions[number];
export const coverShortEdge = { "1080p": 1080, "4k": 2160, "8k": 4320 } as const;
export const coverResolutionName = { "1080p": "1080p", "4k": "4K", "8k": "8K" } as const;
export const coverFormatName = (k: CoverFormat) => k === "jxl" ? "JPEG XL" : k === "webp" ? "WebP" : k.toUpperCase();

// Keep layout coordinates for variant and translation lookup. Only delivery determines the pixel size.
export type CoverOutput = {
  outputs: Size[]; resolution: CoverResolution; format: CoverFormat; quality: number; encoding?: CoverEncoding;
};
export type CoverOptions = Record<string, Partial<CoverOutput>>;

export function coverScale(layout: Size, resolution: CoverResolution) {
  return coverShortEdge[resolution] / Math.min(layout.w, layout.h);
}

export function coverPixels(layout: Size, resolution: CoverResolution): Size {
  const scale = coverScale(layout, resolution);
  return { w: Math.round(layout.w * scale), h: Math.round(layout.h * scale) };
}

export function fitsCover({ w, h }: Size) {
  return w <= 8192 && h <= 8192 && w * h <= 33_554_432;
}

export const sizeKey = ({ w, h }: Size) => w + "x" + h;
export const copySize = ({ w, h }: Size): Size => ({ w, h });
export const blankCover = (size: Size = coverPresets[0]): Cover => ({
  art: { ...copySize(size), layers: [] },
  outputs: [copySize(size)],
});
export { sourceLocale };
export const round = (value: number) => Math.round(value * 1000) / 1000;
export const bound = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function createLayer(kind: LayerKind, size: Size, name: string, id: string): Layer {
  const full = ["image", "html", "svg", "motion", "paint", "group"].includes(kind);
  const text = kind === "text";
  const side = Math.min(size.w, size.h);
  return {
    id, name, kind, x: size.w / 2, y: size.h / 2,
    w: full ? size.w : text ? size.w * .8 : side * .46,
    h: full ? size.h : text ? side * .24 : side * .36,
    ...(text && { text: name, fill: "#162339", fontSize: side * .12, font: "Microsoft YaHei", bold: true }),
    ...(!full && !text && { fill: "#526de5" }),
    ...(kind === "image" && { fit: "cover" as const }),
  };
}

export const groupOf = (art: Artwork, layer: Layer) =>
  layer.parent ? art.layers.find(l => l.id === layer.parent) : undefined;
export const isLocked = (art: Artwork, layer: Layer) => !!(layer.locked || groupOf(art, layer)?.locked);
export const isVisible = (art: Artwork, layer: Layer) => !(layer.hidden || groupOf(art, layer)?.hidden);

/** Convert a normalized layer selection to original image coordinates, excluding letterboxing. */
export function imageCrop(l: Layer, source: Size, selection: Box): Box | undefined {
  const crop = l.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const w = crop.w * source.w, h = crop.h * source.h;
  const scale = (l.fit === "contain" ? Math.min : Math.max)(l.w / w, l.h / h);
  const u = (x: number) => bound(.5 + (x - .5) * l.w / (w * scale), 0, 1);
  const v = (y: number) => bound(.5 + (y - .5) * l.h / (h * scale), 0, 1);
  const x = u(selection.x), y = v(selection.y);
  const right = u(selection.x + selection.w), bottom = v(selection.y + selection.h);
  if (right <= x || bottom <= y) return;
  return { x: crop.x + x * crop.w, y: crop.y + y * crop.h, w: (right - x) * crop.w, h: (bottom - y) * crop.h };
}

export function removeLayer(art: Artwork, id: string) {
  art.layers = art.layers.filter(l => l.id !== id && l.parent !== id);
}

const styleLengths = ["fontSize", "lineWidth", "radius", "shadowBlur", "shadowX", "shadowY", "blur"] as const;
function fullFrame(l: Layer, size: Size) {
  return l.kind === "group" || (["image", "rect", "motion", "html", "svg"].includes(l.kind) &&
    (l.frameRelative ?? (l.w >= size.w && l.h >= size.h)));
}

/** Keep foreground geometry proportional. A full-bleed image crops inside the new frame. */
export function adaptArt(input: Artwork, size: Size): Artwork {
  const art = structuredClone(input);
  const sx = size.w / art.w, sy = size.h / art.h, scale = Math.min(sx, sy);
  if (sx === 1 && sy === 1) return art;
  for (const l of art.layers) {
    const stretch = fullFrame(l, art);
    const dx = stretch ? sx : scale;
    const dy = stretch ? sy : scale;
    l.x = round(l.x * sx);
    l.y = round(l.y * sy);
    l.w = Math.max(1, round(l.w * dx));
    l.h = Math.max(1, round(l.h * dy));
    for (const key of styleLengths)
      if (l[key] !== undefined) l[key] = round(l[key]! * scale);
  }
  return { ...art, ...copySize(size) };
}

export function artAt(cover: Cover, size: Size) {
  return cover.split && cover.variants?.[sizeKey(size)] || adaptArt(cover.art, size);
}

export function editableArt(cover: Cover, size: Size): Artwork {
  if (!cover.split) return cover.art;
  return (cover.variants ??= {})[sizeKey(size)] ??= adaptArt(cover.art, size);
}

/** Map edits back to the original canvas. Switching aspect ratios never resamples the master. */
export function editArt(cover: Cover, size: Size, update: (art: Artwork) => void) {
  const master = editableArt(cover, size);
  if (sizeKey(master) === sizeKey(size)) return update(master);
  const frame = adaptArt(master, size);
  const original = new Map(frame.layers.map(l => [l.id, { ...l }]));
  update(frame);
  const sx = size.w / master.w, sy = size.h / master.h, scale = Math.min(sx, sy);
  const stored = new Map(master.layers.map(l => [l.id, l]));
  master.background = frame.background;
  master.layers = frame.layers.map(l => {
    const old = stored.get(l.id), before = original.get(l.id);
    const resized = !before || before.w !== l.w || before.h !== l.h;
    if (resized) delete l.frameRelative;
    const stretch = !old || resized ? fullFrame(l, size) : fullFrame(old, master);
    function restore(key: "x" | "y" | "w" | "h" | typeof styleLengths[number], factor: number) {
      const value = l[key];
      if (value === undefined) return;
      const resize = resized && (key === "w" || key === "h");
      l[key] = !resize && old && before?.[key] === value ? old[key] ?? value : round(value / factor);
    }
    restore("x", sx);
    restore("y", sy);
    restore("w", stretch ? sx : scale);
    restore("h", stretch ? sy : scale);
    l.w = Math.max(1, l.w);
    l.h = Math.max(1, l.h);
    // A portrait foreground can exceed both master dimensions without being a background.
    if (resized && fullFrame(l, master) !== stretch) l.frameRelative = stretch;
    for (const key of styleLengths) restore(key, scale);
    return l;
  });
}

export function setSplit(cover: Cover, split: boolean) {
  cover.split = split;
  if (split) for (const size of cover.outputs) editableArt(cover, size);
}

export function allArt(cover: Cover) {
  return [cover.art, ...Object.values(cover.variants ?? {})];
}

export function followsSource(script: NarrationScript, language: string) {
  const own = script.covers?.[language];
  return language !== sourceLocale(script) && (!own || !!own.follow);
}

export function coverFor(script: NarrationScript, language: string) {
  return script.covers?.[followsSource(script, language) ? sourceLocale(script) : language];
}

export function hasCoverArt(design: Cover, size = design.outputs[0]) {
  const art = design.split && design.variants?.[sizeKey(size)] || design.art;
  return !!art.background || art.layers.length > 0;
}

/** Keep the size controls available when a previously selected layout has been cleared. */
export function coverSelection(script: NarrationScript, language: string, options?: CoverOptions): CoverOutput | undefined {
  const design = coverFor(script, language);
  if (!design) return;
  const key = followsSource(script, language) ? sourceLocale(script) : language;
  const override = options?.[key];
  const outputs = (override?.outputs ?? design.outputs).filter(size => hasCoverArt(design, size));
  if (!outputs.length && !design.outputs.some(size => hasCoverArt(design, size))) return;
  const format = override?.format ?? design.format ?? "png";
  const encoding = override?.encoding;
  const quality = format !== "png" ? encoding?.[format]?.quality : undefined;
  return {
    outputs, resolution: override?.resolution ?? "1080p", format,
    quality: quality ?? override?.quality ?? (format === design.format ? design.quality : undefined) ?? 92,
    ...(encoding && { encoding }),
  };
}

export function coverOutput(script: NarrationScript, language: string, options?: CoverOptions) {
  const selection = coverSelection(script, language, options);
  return selection?.outputs.length ? selection : undefined;
}

export function ensureCover(script: NarrationScript, language: string) {
  const key = followsSource(script, language) ? sourceLocale(script) : language;
  return (script.covers ??= {})[key] ??= blankCover();
}

export const translationKey = (id: string, variant?: string) => (variant ? variant + "__" : "") + id;

function translateArt(script: NarrationScript, language: string, art: Artwork, variant?: string) {
  const region = followsSource(script, language) && script.settings?.regions?.[language];
  if (!region) return art;
  const result = structuredClone(art);
  for (const layer of result.layers) {
    const id = translationKey(layer.id, variant);
    if (layer.kind === "text") layer.text = region.coverTexts?.[id] ?? region.coverTexts?.[layer.id] ?? layer.text;
    if (layer.kind === "image") layer.file = region.coverImages?.[id] ?? region.coverImages?.[layer.id] ?? layer.file;
  }
  return result;
}

export function localizedArt(script: NarrationScript, language: string, size: Size): Artwork {
  const cover = coverFor(script, language) ?? blankCover();
  return translateArt(script, language, artAt(cover, size), cover.split ? sizeKey(size) : undefined);
}

/** Keep detached artwork when switching back to the shared design. */
export function linkCover(script: NarrationScript, language: string, follow: boolean) {
  if (language === sourceLocale(script)) throw Error("The source cover cannot follow itself");
  const stored = script.covers?.[language];
  if (stored) { stored.follow = follow; return; }
  if (follow) return;
  const copy = structuredClone(coverFor(script, language) ?? blankCover());
  copy.art = translateArt(script, language, copy.art);
  for (const [key, variant] of Object.entries(copy.variants ?? {}))
    copy.variants![key] = translateArt(script, language, variant, key);
  copy.follow = false;
  (script.covers ??= {})[language] = copy;
}

export function coverFiles(script: NarrationScript) {
  const files = new Set<string>();
  for (const cover of Object.values(script.covers ?? {}))
    for (const art of allArt(cover)) for (const l of art.layers) if (l.file) files.add(l.file);
  for (const region of Object.values(script.settings?.regions ?? {}))
    for (const file of Object.values(region.coverImages ?? {})) files.add(file);
  return files;
}

export function coverMotions(script: NarrationScript) {
  const names = new Set<string>();
  for (const cover of Object.values(script.covers ?? {}))
    for (const art of allArt(cover)) for (const l of art.layers)
      if (l.kind === "motion" && l.code) names.add(l.code);
  return names;
}
