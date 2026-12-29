/// <reference types="vite/client" />
import { isFloat, floatBuffer } from "../../../editor/narration/floatCanvas";
import { lumaWeights, type Space } from "../../../src/narration/colorSpaces";
import { signal } from "@preact/signals";
import { grade } from "../../../src/narration/color";
import { bands, curveTable, neutral, sampleCenter, secondaryTable, wheels, type ColorNode, type Look } from "../../../src/narration/grading";
import { colorProgram, loadCube } from "./color";
import fragment from "./grading.frag?raw";

// The empty target is the timeline. Drafts stay out of saved data and the render worker.
export const drafts = signal(new Map<string, ColorNode[]>());
export const monitor: {
  frame?: (canvas: HTMLCanvasElement) => void;
  grab?: (canvas: HTMLCanvasElement) => void;
  source?: { target: string; capture: (canvas: HTMLCanvasElement) => void };
  bypass: boolean;
  inspect?: { target: string; index: number; matte?: boolean; sample?: (canvas: HTMLCanvasElement) => void };
} = { bypass: false };

export function readGrade(target: string, saved?: ColorNode[]) {
  if (monitor.bypass || (!target && monitor.inspect?.matte && monitor.inspect.target)) return;
  const nodes = drafts.peek().get(target) ?? saved;
  if (monitor.inspect?.target === target || monitor.source?.target === target) return nodes ?? [{}];
  if (nodes?.some(n => !n.disabled && n.mix !== 0)) return nodes;
}

function renderer() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: false, antialias: false, depth: false })!;
  if (!gl) throw Error("Color grading requires WebGL 2");
  const program = colorProgram(gl, fragment);
  const loc = (name: string) => gl.getUniformLocation(program, name);
  const u = Object.fromEntries(Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) },
    (_, i) => gl.getActiveUniform(program, i)!.name).map(key => [key.replace("[0]", ""), loc(key)]));
  gl.uniform1i(u.image, 0);
  gl.uniform1i(u.curves, 1);
  gl.uniform1i(u.lut, 2);
  gl.uniform1i(u.secondary, 3);
  gl.uniform1i(u.matteImage, 4);
  function texture(type: number) {
    const t = gl.createTexture()!;
    gl.bindTexture(type, t);
    gl.texParameteri(type, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(type, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(type, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(type, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  // Once the first pass has sampled the input, the second can overwrite it.
  // Keep the attachments across uploads and changes in size or color depth.
  const buffers = [0, 1].map(() => {
    const image = texture(gl.TEXTURE_2D);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image, 0);
    return { image, fbo };
  });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const input = buffers[1].image;
  gl.activeTexture(gl.TEXTURE1);
  texture(gl.TEXTURE_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveTable(undefined));
  gl.activeTexture(gl.TEXTURE2);
  const empty = texture(gl.TEXTURE_3D);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, 1, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
  gl.activeTexture(gl.TEXTURE3);
  texture(gl.TEXTURE_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 512, 2, 0, gl.RGB, gl.UNSIGNED_BYTE, secondaryTable({}));
  gl.activeTexture(gl.TEXTURE4);
  const masks = [0, 1].map(() => ({ image: texture(gl.TEXTURE_2D), fbo: gl.createFramebuffer()! }));
  // Even an unused sampler must never reference the active render target.
  const emptyMask = texture(gl.TEXTURE_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null);
  let maskSize = "";
  // Only spatial refinement needs intermediate masks. Keep them in source orientation.
  function filterMask(width: number, height: number) {
    gl.activeTexture(gl.TEXTURE4);
    gl.uniform1i(u.intermediate, 1);
    const resize = maskSize !== width + "/" + height;
    masks.forEach((m, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
      if (resize) {
        gl.bindTexture(gl.TEXTURE_2D, m.image);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, m.image, 0);
      }
      gl.bindTexture(gl.TEXTURE_2D, i ? masks[0].image : emptyMask);
      gl.uniform1i(u.filterStage, i + 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    maskSize = width + "/" + height;
    gl.bindTexture(gl.TEXTURE_2D, masks[1].image);
  }
  const luts = new Map<string, { image: WebGLTexture; size: number }>();
  function lookup(project: string, look: Look, custom?: Uint8Array) {
    const key = look.preset === "custom" ? project + "/" + look.cube : look.preset;
    let item = luts.get(key);
    if (!item) {
      const { size, table } = grade({ lut: look.preset }, custom);
      gl.activeTexture(gl.TEXTURE2);
      const image = texture(gl.TEXTURE_3D);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, size, size, size, 0, gl.RGB, gl.UNSIGNED_BYTE, table);
      if (luts.size >= 32) {
        const oldest = luts.keys().next().value!;
        gl.deleteTexture(luts.get(oldest)!.image);
        luts.delete(oldest);
      }
      item = { image, size };
      luts.set(key, item);
    }
    return item;
  }
  let curveKey = "";
  let secondaryKey = "";
  let bufferSize = "";
  const draw = async (ctx: CanvasRenderingContext2D, project: string, nodes: ColorNode[], matte = false, gamut?: Space) => {
    const passes = nodes.filter((n, i) => (matte && i === nodes.length - 1) ||
      (!n.disabled && n.mix !== 0 && Object.keys(n).some(k => !["name", "locked", "mix", "disabled", "window", "qualifier"].includes(k))));
    if (!passes.length) return;
    // Load LUTs before touching any frame buffers. All passes then run synchronously.
    const cubes = await Promise.all(passes.map(n => n.look?.preset === "custom" ? loadCube(project, n.look.cube) : undefined));
    const { width, height } = ctx.canvas;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const wide = isFloat(ctx.canvas);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    floatBuffer(gl, wide);
    gl.uniform3fv(u.luma, gamut ? lumaWeights(gamut) : [.2126, .7152, .0722]);
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    const size = width + "/" + height + "/" + wide;
    const format = wide ? gl.RGBA16F : gl.RGBA8;
    const type = wide ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    if (passes.length > 1 && bufferSize !== size) {
      gl.bindTexture(gl.TEXTURE_2D, buffers[0].image);
      gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, gl.RGBA, type, null);
      bufferSize = size;
    }
    gl.bindTexture(gl.TEXTURE_2D, input);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, type, ctx.canvas);
    passes.forEach((n, i) => {
      const last = i === passes.length - 1;
      const table = n.look && lookup(project, n.look, cubes[i]);
      gl.uniform1i(u.showMatte, +(matte && last));
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, buffers[(i + 1) % 2].image);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_3D, table?.image ?? empty);
      gl.uniform1f(u.lutSize, table?.size ?? 1);
      gl.uniform1f(u.lutMix, table ? (n.lutMix ?? 100) / 100 : 0);
      gl.uniform1f(u.amount, (n.mix ?? 100) / 100);
      const temp = (n.temperature ?? 0) / 300, tint = (n.tint ?? 0) / 400;
      const scale = 2 ** (n.exposure ?? 0);
      gl.uniform3f(u.whiteBalance, scale * (1 + temp + tint / 2), scale * (1 - tint), scale * (1 - temp + tint / 2));
      gl.uniform4f(u.tone, n.contrast ?? 1, n.pivot ?? .435, (n.shadows ?? 0) / 250, (n.highlights ?? 0) / 250);
      gl.uniform3f(u.chroma, (n.saturation ?? 100) / 100, n.hue ?? 0, (n.vibrance ?? 0) / 100);
      for (const wheel of wheels) gl.uniform4fv(u[wheel], n[wheel] ?? neutral);
      gl.uniform1i(u.useBands, +!!n.bands);
      if (n.bands) gl.uniform3fv(u.bands, bands.flatMap(b => {
        const [h, s, l] = n.bands?.[b] ?? [0, 0, 0];
        return [h, s / 100, l / 100];
      }));
      gl.uniform1i(u.useCurves, +!!n.curves);
      const key = n.curves && JSON.stringify(n.curves);
      if (key && curveKey !== key) {
        curveKey = key;
        gl.activeTexture(gl.TEXTURE1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, curveTable(n.curves));
      }
      gl.uniform1i(u.useSecondary, +!!n.secondary);
      const nextKey = n.secondary && JSON.stringify(n.secondary);
      if (n.secondary && nextKey && secondaryKey !== nextKey) {
        secondaryKey = nextKey;
        gl.activeTexture(gl.TEXTURE3);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 2, gl.RGB, gl.UNSIGNED_BYTE, secondaryTable(n.secondary));
      }
      const w = n.window, q = n.qualifier;
      gl.uniform3f(u.windowMode, w ? w.shape === "ellipse" ? 1 : 2 : 0, (w?.feather ?? 0) / 100, +!!w?.invert);
      if (w) gl.uniform4f(u.windowRect, w.x / 100, w.y / 100, w.width / 200, w.height / 200);
      const spatial = q && (q.blur || q.denoise);
      if (q) {
        const samples = [q, ...(q.samples ?? [])];
        gl.uniform1i(u.sampleCount, samples.length);
        gl.uniform1i(u.inverse, +!!q.invert);
        gl.uniform4fv(u.targetColor, samples.flatMap(s => {
          const [h, sat, l] = sampleCenter(s);
          return [h, sat / 100, l / 100, "subtract" in s && s.subtract ? -1 : 1];
        }));
        gl.uniform4fv(u.tolerance, samples.flatMap(s => [
          !s.center && sampleCenter(s)[1] < 5 ? 180 : s.hue, s.saturation / 100, s.lightness / 100, q.softness / 100,
        ]));
        gl.uniform4f(u.refine, (q.black ?? 0) / 100, (q.white ?? 0) / 100, (q.denoise ?? 0) / 100,
          (q.blur ?? 0) * height / 1080);
        if (spatial) filterMask(width, height);
      } else gl.uniform1i(u.sampleCount, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, last ? null : buffers[i % 2].fbo);
      gl.uniform1i(u.intermediate, +!last);
      gl.uniform1i(u.filterStage, spatial ? 3 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    ctx.save();
    ctx.resetTransform();
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
  };
  // Keep the program and LUTs, but return large scratch surfaces on a cut
  // to the WebGPU compositor. The next draw rebuilds them at source depth.
  draw.release = () => {
    if (canvas.width === 1 && canvas.height === 1) return;
    canvas.width = canvas.height = 1;
    floatBuffer(gl, false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    for (const buffer of buffers) {
      gl.bindTexture(gl.TEXTURE_2D, buffer.image);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    if (maskSize) {
      gl.activeTexture(gl.TEXTURE4);
      for (const mask of masks) {
        gl.bindTexture(gl.TEXTURE_2D, mask.image);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      }
      gl.bindTexture(gl.TEXTURE_2D, emptyMask);
    }
    maskSize = bufferSize = "";
  };
  return draw;
}

export function releaseGradeSurfaces() {
  render?.release();
}

let render: ReturnType<typeof renderer> | undefined;
let thumbnail: ReturnType<typeof renderer> | undefined;
export function renderThumbnail(ctx: CanvasRenderingContext2D, project: string, node: ColorNode, gamut?: Space) {
  if (!Object.keys(node).length) return;
  thumbnail ??= renderer();
  return thumbnail(ctx, project, [node], false, gamut);
}
export async function renderGrade(ctx: CanvasRenderingContext2D, project: string, target: string, nodes: ColorNode[], gamut?: Space) {
  if (monitor.source?.target === target) monitor.source.capture(ctx.canvas);
  if (monitor.inspect?.target !== target && nodes.every(n => !Object.keys(n).length)) return;
  render ??= renderer();
  const inspect = monitor.inspect;
  if (inspect?.target === target) {
    if (inspect.matte) return render(ctx, project, nodes.slice(0, inspect.index + 1), true, gamut);
    if (inspect.sample) {
      await render(ctx, project, nodes.slice(0, inspect.index), false, gamut);
      inspect.sample(ctx.canvas);
      return render(ctx, project, nodes.slice(inspect.index), false, gamut);
    }
  }
  return render(ctx, project, nodes, false, gamut);
}
