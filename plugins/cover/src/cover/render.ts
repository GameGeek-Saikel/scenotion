import {
  coverScale, groupOf, localizedArt, type Artwork, type Box, type BrushStroke,
  type CoverOutput, type Layer, type Point, type Size,
} from "../../../../src/narration/cover";
import type { NarrationScript } from "../../../../src/narration/model";
import { coverEncoders } from "../../../../src/narration/coverEncoding";
import { extendedImage } from "../../../../src/plugins/media";
import { BASE } from "../../../../editor/narration/api";
import { motionStill } from "../../../../editor/narration/sources";
import { state } from "../../../../editor/narration/studio";
import { projectMotion } from "../../../../src/motion/project";
import { t } from "../../../../editor/i18n/messages";
import { runtime } from "../../../../editor/plugins/state";
import { codeStill, loadImage } from "./code";

type Context = CanvasRenderingContext2D;
type Source = HTMLImageElement | HTMLCanvasElement;
export const imageUrl = (project: string, file: string, thumb = false) =>
  BASE + "/cover-image?" + new URLSearchParams({ project, file, thumb: thumb ? "1" : "0" });

export function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function matrix(l: Layer) {
  return new DOMMatrix().translate(l.x, l.y).rotate(l.angle ?? 0)
    .scale(l.flipX ? -1 : 1, l.flipY ? -1 : 1).translate(-l.w / 2, -l.h / 2);
}
export function parentMatrix(art: Artwork, l: Layer) {
  const parent = groupOf(art, l);
  return parent ? matrix(parent).scale(parent.w / art.w, parent.h / art.h) : new DOMMatrix();
}
export const world = (art: Artwork, l: Layer) => parentMatrix(art, l).multiply(matrix(l));
export function localPoint(art: Artwork, l: Layer, point: Point) {
  const { x, y } = world(art, l).inverse().transformPoint(point);
  return { x: x / l.w, y: y / l.h };
}

function region(ctx: Context, box: Box, l: Layer, ellipse = false) {
  const w = box.w * l.w, h = box.h * l.h, x = box.x * l.w, y = box.y * l.h;
  if (ellipse) {
    ctx.moveTo(x + w, y + h / 2);
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  }
  else ctx.rect(x, y, w, h);
}

function stroke(ctx: Context, s: BrushStroke, layer: Layer) {
  ctx.save();
  if (s.clip) { ctx.beginPath(); region(ctx, s.clip, layer); ctx.clip(); }
  ctx.globalCompositeOperation = s.mode === "erase" || s.mode === "hide" ? "destination-out" : "source-over";
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.width * layer.w;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  const [x, y] = s.points[0];
  ctx.moveTo(x * layer.w - .001, y * layer.h);
  for (const [x, y] of s.points) ctx.lineTo(x * layer.w, y * layer.h);
  ctx.stroke();
  ctx.restore();
}

function shape(ctx: Context, l: Layer) {
  const { w, h } = l;
  ctx.fillStyle = l.fill ?? "#162339";
  if (l.gradient) {
    const a = (l.direction ?? 0) * Math.PI / 180;
    const r = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    const fill = ctx.createLinearGradient(w / 2 - x, h / 2 - y, w / 2 + x, h / 2 + y);
    fill.addColorStop(0, l.fill ?? "#162339");
    fill.addColorStop(1, l.gradient);
    ctx.fillStyle = fill;
  }
  ctx.strokeStyle = l.border ?? "#000000";
  ctx.lineWidth = l.lineWidth || 1;
  ctx.lineJoin = "round";
  if (l.kind === "text") {
    const lines = (l.text ?? "").split("\n");
    const size = Math.max(.1, Math.min(l.fontSize ?? 96, h / (lines.length * 1.14)));
    const face = (l.font ?? "Microsoft YaHei").replace(/["\\]/g, "");
    ctx.font = (l.italic ? "italic " : "") + (l.bold ? "bold " : "") +
      size + 'px "' + face + '", "Microsoft YaHei", sans-serif';
    ctx.textAlign = l.align ?? "center";
    ctx.textBaseline = "middle";
    const scale = Math.min(1, w / Math.max(1, ...lines.map(s => ctx.measureText(s).width)));
    ctx.translate(l.align === "left" ? 0 : l.align === "right" ? w : w / 2, h / 2);
    ctx.scale(scale, scale);
    lines.forEach((line, index) => {
      const y = (index - (lines.length - 1) / 2) * size * 1.14;
      if (l.lineWidth) ctx.strokeText(line, 0, y);
      ctx.fillText(line, 0, y);
    });
  } else {
    ctx.beginPath();
    const pad = Math.min(w / 2, h / 2, (l.lineWidth ?? 0) / 2);
    if (l.kind === "ellipse") ctx.ellipse(w / 2, h / 2, w / 2 - pad, h / 2 - pad, 0, 0, 2 * Math.PI);
    else ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, l.radius ?? 0);
    ctx.fill();
    if (l.lineWidth) ctx.stroke();
  }
}

function picture(ctx: Context, l: Layer, source: Source) {
  const crop = l.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const w = crop.w * source.width, h = crop.h * source.height;
  const scale = (l.fit === "contain" ? Math.min : Math.max)(l.w / w, l.h / h);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, crop.x * source.width, crop.y * source.height, w, h,
    (l.w - w * scale) / 2, (l.h - h * scale) / 2, w * scale, h * scale);
}

function mask(ctx: Context, l: Layer) {
  const strokes = l.strokes?.filter(s => s.mode === "hide" || s.mode === "reveal") ?? [];
  if (!l.mask && !strokes.length) return;
  const canvas = surface(ctx.canvas.width, ctx.canvas.height);
  const alpha = canvas.getContext("2d")!;
  alpha.scale(canvas.width / l.w, canvas.height / l.h);
  alpha.beginPath();
  if (!l.mask || l.mask.invert) alpha.rect(0, 0, l.w, l.h);
  if (l.mask) region(alpha, l.mask, l, l.mask.ellipse);
  alpha.fill("evenodd");
  for (const s of strokes) stroke(alpha, s, l);
  ctx.save();
  ctx.resetTransform();
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}

export class CoverRenderer {
  private cache = new Map<string, Promise<Source>>();
  private pool: HTMLCanvasElement[] = [];
  constructor(private project: string) {}

  private source(l: Layer, language: string, scale: number) {
    if (!["image", "html", "svg", "motion"].includes(l.kind)) return;
    // Resolve CSS pixels against the artwork, independently of the preview zoom.
    const ratio = Math.min(1, 8192 / Math.max(l.w, l.h), Math.sqrt(33554432 / (l.w * l.h)));
    const width = Math.max(1, Math.round(l.w * ratio)), height = Math.max(1, Math.round(l.h * ratio));
    const raster = Math.max(1, scale);
    const key = l.file ?? JSON.stringify([language, l.kind, l.code, l.css, l.time, l.variables, width, height, raster, l.fit,
      l.kind === "motion" && projectMotion(l.code ?? "", state.peek()?.script)]);
    let entry = this.cache.get(key);
    if (!entry) {
      entry = l.file ? loadImage(imageUrl(this.project, l.file)) : l.kind === "motion"
        ? motionStill(l.code!, language, l.time ?? 0, l.variables,
          { width: width * raster, height: height * raster, contain: l.fit === "contain" })
        : codeStill(l, width, height, raster);
      this.cache.set(key, entry);
      entry.catch(() => this.cache.delete(key));
      if (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value!);
    }
    return entry;
  }

  private async stack(ctx: Context, art: Artwork, language: string, scale: number, parent?: string) {
    for (const l of art.layers) {
      if (l.hidden || l.parent !== parent || l.opacity === 0) continue;
      const ratio = Math.min(scale, 8192 / Math.max(l.w, l.h), Math.sqrt(33554432 / (l.w * l.h)));
      const index = parent ? 1 : 0;
      const canvas = this.pool[index] ??= surface(1, 1);
      canvas.width = Math.max(1, Math.round(l.w * ratio));
      canvas.height = Math.max(1, Math.round(l.h * ratio));
      const paint = canvas.getContext("2d")!;
      paint.scale(canvas.width / l.w, canvas.height / l.h);
      paint.save();
      if (l.kind === "group") {
        paint.scale(l.w / art.w, l.h / art.h);
        await this.stack(paint, art, language, scale, l.id);
      } else if (l.kind === "text" || l.kind === "rect" || l.kind === "ellipse") shape(paint, l);
      else {
        const source = await this.source(l, language, ratio);
        if (source) picture(paint, l, source);
      }
      paint.restore();
      for (const s of l.strokes ?? []) if (s.mode === "paint" || s.mode === "erase") stroke(paint, s, l);
      mask(paint, l);
      ctx.save();
      ctx.globalAlpha = (l.opacity ?? 100) / 100;
      ctx.globalCompositeOperation = l.blend ?? "source-over";
      if (l.shadow) {
        ctx.shadowColor = l.shadow;
        ctx.shadowBlur = (l.shadowBlur ?? 16) * scale;
        ctx.shadowOffsetX = (l.shadowX ?? 0) * scale;
        ctx.shadowOffsetY = (l.shadowY ?? 8) * scale;
      }
      if ([l.contrast, l.brightness, l.saturation, l.hue, l.blur].some(n => n !== undefined))
        ctx.filter = `brightness(${l.brightness ?? 100}%) contrast(${l.contrast ?? 100}%) saturate(${l.saturation ?? 100}%) hue-rotate(${l.hue ?? 0}deg) blur(${(l.blur ?? 0) * scale}px)`;
      const m = matrix(l);
      ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
      ctx.drawImage(canvas, 0, 0, l.w, l.h);
      ctx.restore();
    }
  }

  async render(art: Artwork, language: string, scale = 1, white = false) {
    const canvas = surface(art.w * scale, art.h * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(canvas.width / art.w, canvas.height / art.h);
    if (art.background || white) {
      ctx.fillStyle = art.background ?? "#ffffff";
      ctx.fillRect(0, 0, art.w, art.h);
    }
    await this.stack(ctx, art, language, scale);
    return canvas;
  }
}

export function blobOf(canvas: HTMLCanvasElement, type = "image/png", quality = .92) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob && blob.type === type ? resolve(blob) : reject(Error(t("cvEncodeError"))), type, quality);
  });
}

export async function exportImage(script: NarrationScript, language: string, layout: Size, output: CoverOutput) {
  await document.fonts.ready;
  const { resolution, format } = output;
  const art = localizedArt(script, language, layout);
  const canvas = await new CoverRenderer(script.project).render(art, language, coverScale(layout, resolution), format === "jpeg");
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  const settings = coverEncoders(output);
  if (extendedImage(format)) {
    if (!runtime.formats) throw Error(t("cvNeedFormats"));
    return runtime.formats.encodeImage(data, format, settings);
  }
  if (format === "png") {
    const { encode } = await import("fast-png");
    const { compression, interlaced } = settings.png;
    const bytes = encode(data, {
      zlib: { level: compression as import("fflate").ZlibOptions["level"] },
      interlace: interlaced ? "Adam7" : "null",
    });
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" });
  }
  if (format === "jpeg") {
    const { default: encode } = await import("@jsquash/jpeg/encode.js");
    const { quality, progressive, subsampling } = settings.jpeg;
    const bytes = await encode(data, {
      quality, progressive, auto_subsample: false, chroma_subsample: subsampling === "444" ? 1 : 2,
    });
    return new Blob([bytes], { type: "image/jpeg" });
  }
  const { default: encode } = await import("@jsquash/webp/encode.js");
  const { quality, lossless, effort, alphaQuality } = settings.webp;
  const bytes = await encode(data, lossless
    ? { lossless: 1, exact: 1, method: effort }
    : { quality, method: effort, alpha_quality: alphaQuality });
  return new Blob([bytes], { type: "image/webp" });
}
