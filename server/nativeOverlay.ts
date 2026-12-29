import { sample, type VideoClip } from "../src/narration/video.ts";
import type { ProjectSettings } from "../src/narration/projectSettings";

type Motion = { distance: number; crop: string };
export type NativeOverlay = {
  width: number;
  height: number;
  x: number;
  y: number;
  factor: number;
  opacity?: number;
  motion?: { x: Motion; y: Motion };
};

type SpanClock = { start: number; end: number; seconds: (frame: number) => number };

// Express the exact sampled coordinates as a sum of changes in velocity.
// Keep expressions small even for long linear pans. The crop moves in the
// opposite direction to the inset within a padded tile.
function axis(values: number[]) {
  let min = values[0], max = min, speed = 0;
  const terms: string[] = [];
  for (let i = 1; i < values.length; i++) {
    min = Math.min(min, values[i]);
    max = Math.max(max, values[i]);
    const next = values[i] - values[i - 1];
    if (next === speed) continue;
    if (terms.length === 12) return;
    const delta = speed - next;
    terms.push((delta < 0 ? "" : "+") + delta + "*" + (i === 1 ? "n" : "max(n-" + (i - 1) + ",0)"));
    speed = next;
  }
  return { min, move: { distance: max - min, crop: String(max - values[0]) + terms.join("") } };
}

/** An even integer downscale has four equal bilinear weights. Require the
 * inset to align to the pixel grid at every output sample, including trims.
 */
export function nativeInset(clip: VideoClip, settings: ProjectSettings, clock?: SpanClock): NativeOverlay | undefined {
  if (settings.filter !== "bilinear") return;
  const { width: w, height: h } = settings;
  const { zoom = 100, x = 0, y = 0, opacity = 100 } = clip.transform ?? {};
  const factor = 100 / zoom;
  if (![2, 4, 6, 8].includes(factor) || w % factor || h % factor || !(opacity > 0 && opacity <= 100)) return;
  const width = w / factor;
  const height = h / factor;
  const kx = clip.keys?.x, ky = clip.keys?.y;
  const keyed = !!(kx?.length || ky?.length);
  if (keyed && (!clock || clock.end <= clock.start || clock.end - clock.start > 36000 ||
      (kx?.length ?? 0) + (ky?.length ?? 0) > 64)) return;
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < (keyed ? clock!.end - clock!.start : 1); i++) {
    const t = keyed ? clock!.seconds(clock!.start + i) : 0;
    const left = (w - width) / 2 + w * (kx?.length ? sample(kx, t) : x) / 100;
    const top = (h - height) / 2 + h * (ky?.length ? sample(ky, t) : y) / 100;
    const px = Math.round(left), py = Math.round(top);
    if (!Number.isSafeInteger(px) || !Number.isSafeInteger(py) ||
        Math.abs(px - left) > 1e-6 || Math.abs(py - top) > 1e-6 ||
        px <= 0 || py <= 0 || px + width >= w || py + height >= h) return;
    xs.push(px);
    ys.push(py);
  }
  const horizontal = axis(xs), vertical = axis(ys);
  if (!horizontal || !vertical) return;
  const dx = horizontal.move.distance, dy = vertical.move.distance;
  // The color and alpha pads coexist. Bound their combined working set.
  if ((width + 2 * dx) * (height + 2 * dy) > 4096 * 2160) return;
  return { width, height, factor, x: horizontal.min, y: vertical.min,
    ...(opacity < 100 && { opacity }),
    ...((dx || dy) && { motion: { x: horizontal.move, y: vertical.move } }) };
}

/** Keep the background outside the motion bounds in packed RGB48. Scale
 * planes separately to avoid a packed RGB to YUV round trip through swscale.
 * The narrow Gaussian has two symmetric central taps per axis. Further taps
 * are below fixed-point precision at the supported integer ratios.
 */
export function overlayFilter(overlay: NativeOverlay, prefix: string, foreground?: string) {
  const { width, height, x, y, factor, motion, opacity = 100 } = overlay;
  const dx = motion?.x.distance ?? 0, dy = motion?.y.distance ?? 0;
  const boxW = width + dx, boxH = height + dy;
  const right = x + boxW, bottom = y + boxH;
  const label = (name: string) => "[" + prefix + name + "]";
  const regions = [
    { crop: "iw:" + y + ":0:0", position: "0_0" },
    { crop: "iw:ih-" + bottom + ":0:" + bottom, position: "0_" + bottom },
    { crop: x + ":" + boxH + ":0:" + y, position: "0_" + y },
    { crop: "iw-" + right + ":" + boxH + ":" + right + ":" + y, position: right + "_" + y },
  ];
  const plane = (channel: string) => label(channel) + "scale=" + width + ":" + height +
    ":flags=gauss:param0=" + (8 * factor ** 2) + ",format=gray16le" + label("scaled" + channel);
  const blend = motion || opacity < 100;
  const branches = regions.map((_, i) => label("src" + i));
  if (blend) branches.push(label("background"));
  if (!foreground) branches.push(label("inset"));
  const filters = [
    "split=" + branches.length + branches.join(""),
    ...regions.map(({ crop }, i) => label("src" + i) + "crop=" + crop + label("edge" + i)),
    (foreground ?? label("inset")) + "format=gbrp16le,extractplanes=r+g+b" + label("r") + label("g") + label("b"),
    plane("r"), plane("g"), plane("b"),
    label("scaledg") + label("scaledb") + label("scaledr") + "mergeplanes=0x001020:gbrp16le",
  ];
  if (blend) {
    // Match the Canvas and WebGPU compositors' global alpha before expanding
    // to 16 bits. Keep the color channels at full precision throughout.
    const alpha = Math.round(255 * opacity / 100) * 257;
    // lutrgb clamps 16-bit white to 255 << 8 in some FFmpeg builds.
    // A full-opacity mask must reach 65535 to avoid leaking the base layer.
    const mask = alpha > 65280 ? "geq" : "lutrgb";
    const move = motion ? ",pad=" + (width + dx * 2) + ":" + (height + dy * 2) + ":" + dx + ":" + dy +
      ":black,crop=" + boxW + ":" + boxH + ":x='" + motion.x.crop + "':y='" + motion.y.crop + "'" : "";
    filters[filters.length - 1] += ",split" + label("image") + label("matte");
    filters.push(
      label("background") + "crop=" + boxW + ":" + boxH + ":" + x + ":" + y + ",format=gbrp16le" + label("base"),
      label("image") + "null" + move + label("fg"),
      label("matte") + mask + "=r=" + alpha + ":g=" + alpha + ":b=" + alpha + move + label("mask"),
      label("base") + label("fg") + label("mask") + "maskedmerge,format=gbrp16le",
    );
  }
  filters[filters.length - 1] += ",format=rgb48be" + label("scaled");
  filters.push(regions.map((_, i) => label("edge" + i)).join("") + label("scaled") +
    "xstack=inputs=5:layout=" + regions.map(({ position }) => position).join("|") +
    "|" + x + "_" + y + ",setsar=1,format=rgb48be");
  return filters.join(";");
}
