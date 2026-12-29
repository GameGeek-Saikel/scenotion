import type { ColorNode } from "../../src/narration/grading";
import type { Timeline } from "../../src/narration/timeline";
import { defaults, parameters } from "../../src/narration/video";
import type { layersAt } from "../../src/narration/layers";
import { screenQuad, workingBackground } from "./gpuColor";

// Source artwork is authored on 8-bit sRGB canvases. Blend premultiplied
// samples in the packer's float16 attachment, including the caption strip.
const code = screenQuad + `
struct Grade {
  balance: vec4f,
  tone: vec4f,
  chroma: vec4f,
}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<uniform> grade: Grade;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let sample = textureLoad(source, vec2i(pos.xy) - vec2i(0, i32(grade.chroma.w)), 0);
  let pixel = quantizeToF16(sample * grade.chroma.z);
  if (grade.balance.w == 0. || pixel.a == 0.) { return pixel; }
  let rgb = quantizeToF16(pixel.rgb / pixel.a);
  let luma = vec3f(.212639, .715169, .072192);
  var c = rgb * grade.balance.rgb;
  c = (c - grade.tone.y) * grade.tone.x + grade.tone.y;
  let y = dot(c, luma);
  c += vec3f(grade.tone.z * (1. - smoothstep(0., .6, y)) + grade.tone.w * smoothstep(.4, 1., y));
  c = max(c, vec3f(0.));
  let sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  c = mix(vec3f(dot(c, luma)), c, grade.chroma.x * (1. + grade.chroma.y * (1. - min(1., sat))));
  let color = quantizeToF16(mix(rgb, clamp(c, vec3f(0.), vec3f(1.)), grade.balance.w));
  return vec4f(color * pixel.a, pixel.a);
}`;

const controls = new Set(["temperature", "tint", "exposure", "contrast", "pivot", "shadows", "highlights",
  "saturation", "vibrance"]);
const metadata = new Set(["name", "locked", "mix", "disabled"]);
function active(node: ColorNode) {
  return !node.disabled && node.mix !== 0 && Object.keys(node).some(key => !metadata.has(key));
}

// Decide before consuming any source. A transition or unsupported operation
// keeps the entire frame on the regular compositor, in the original order.
export function supportsGraphics(track: Timeline, layers: ReturnType<typeof layersAt>) {
  const settings = track.settings;
  if (!settings || !/^#[0-9a-f]{6}$/i.test(settings.background) ||
      (settings.lut && settings.lut !== "none" && settings.lutMix !== 0) ||
      track.timelineGrade?.some(active) || !layers.length) return false;
  return layers.every(({ clip, transform, transition }) => {
    if (transition || clip.source.endsWith(".mp4") ||
        parameters.some(key => key !== "opacity" && transform[key] !== defaults[key])) return false;
    const nodes = clip.grade?.filter(active) ?? [];
    return nodes.length <= 1 && (!nodes.length || Object.keys(nodes[0]).every(k => metadata.has(k) || controls.has(k)));
  });
}

// Tag only GPU operations for the existing segment retry. Errors from the
// project or a motion renderer must still reach the caller unchanged.
function guarded<T extends unknown[]>(draw: (...args: T) => void) {
  return (...args: T) => {
    try { draw(...args); }
    catch (error) { throw Error("WebGPU YUV420: " + String(error)); }
  };
}

export async function openGpuGraphics({ device, image: output, beginFrame }: {
  device: GPUDevice; image: GPUTexture; beginFrame: () => void;
}) {
  const module = device.createShaderModule({ code });
  const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto", vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint: "fs", targets: [{ format: output.format, blend: { color: blend, alpha: blend } }] },
    primitive: { topology: "triangle-strip" },
  });
  const view = output.createView();
  const params = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  function surface(height: number, format: GPUTextureFormat) {
    const texture = device.createTexture({
      size: [output.width, height], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer: params } },
    ] });
    return { texture, group };
  }
  type Surface = ReturnType<typeof surface>;
  let artwork: Surface | undefined;
  let caption: (Surface & { key: string; top: number; fonts: Promise<FontFaceSet> }) | undefined;
  let clear: number[] | undefined;
  let bytes = 0;

  function blendLayer(layer: Surface, top: number, opacity: number, n?: ColorNode) {
    const temp = (n?.temperature ?? 0) / 300, tint = (n?.tint ?? 0) / 400;
    const scale = 2 ** (n?.exposure ?? 0);
    device.queue.writeBuffer(params, 0, new Float32Array([
      scale * (1 + temp + tint / 2), scale * (1 - tint), scale * (1 - temp + tint / 2), n ? (n.mix ?? 100) / 100 : 0,
      n?.contrast ?? 1, n?.pivot ?? .435, (n?.shadows ?? 0) / 250, (n?.highlights ?? 0) / 250,
      (n?.saturation ?? 100) / 100, (n?.vibrance ?? 0) / 100, Math.round(opacity * 255 / 100) / 255, top,
    ]));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view, loadOp: clear ? "clear" : "load", clearValue: clear, storeOp: "store",
    }] });
    clear = undefined;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, layer.group);
    pass.setViewport(0, top, output.width, layer.texture.height, 0, 1);
    pass.draw(4);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  return {
    get bytes() { return bytes; },
    begin(background: string) {
      beginFrame();
      clear = [...workingBackground(background, false), 1];
      bytes = 0;
    },
    add: guarded((source: HTMLCanvasElement | ImageBitmap, opacity: number, nodes?: ColorNode[]) => {
      if (source.width !== output.width || source.height !== output.height ||
          (source instanceof HTMLCanvasElement && source.getContext("2d")?.isContextLost?.()))
        throw Error("Invalid graphics surface");
      artwork ??= surface(output.height, "rgba8unorm");
      device.queue.copyExternalImageToTexture({ source }, { texture: artwork.texture, premultipliedAlpha: true },
        [output.width, output.height]);
      bytes += output.width * output.height * 4;
      blendLayer(artwork, 0, opacity, nodes?.find(active));
    }),
    caption: guarded((key: string, source: HTMLCanvasElement, draw: () => { top: number; height: number }) => {
      const fonts = document.fonts.ready;
      if (caption?.key !== key || caption.fonts !== fonts || document.fonts.status === "loading") {
        const { top, height } = draw();
        if (caption?.texture.height !== height) {
          caption?.texture.destroy();
          caption = { ...surface(height, "rgba16float"), key, top, fonts };
        }
        caption.fonts = fonts;
        caption.key = key;
        caption.top = top;
        device.queue.copyExternalImageToTexture({ source, origin: [0, top] },
          { texture: caption.texture, premultipliedAlpha: true }, [output.width, height]);
        bytes += output.width * height * 8;
      }
      blendLayer(caption, caption.top, 100);
    }),
    release() {
      bytes = 0;
      artwork?.texture.destroy();
      artwork = undefined;
      caption?.texture.destroy();
      caption = undefined;
    },
  };
}
export type GpuGraphics = Awaited<ReturnType<typeof openGpuGraphics>>;

// Footage and unsupported effects never use this pipeline. Compile it once,
// on the first eligible frame, and keep the canvas fallback on failure.
export function deferredGraphics(target: Parameters<typeof openGpuGraphics>[0]) {
  let current: GpuGraphics | undefined;
  let pending: Promise<GpuGraphics | undefined> | undefined;
  return {
    get current() { return current; },
    open() {
      return pending ??= openGpuGraphics(target).then(graphics => current = graphics).catch(error => {
        console.warn("WebGPU graphics unavailable", error);
        return undefined;
      });
    },
  };
}
export type DeferredGraphics = ReturnType<typeof deferredGraphics>;
