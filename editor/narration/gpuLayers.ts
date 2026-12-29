import { defaultManagement, isSrgbSdr, sourceProfile, workingProfile } from "../../src/narration/colorSpaces";
import { toFrame } from "../../src/narration/frames";
import { layersAt } from "../../src/narration/layers";
import type { Timeline, VideoAsset } from "../../src/narration/timeline";
import { defaults, type Transform } from "../../src/narration/video";
import { openGpuPpm } from "../../plugins/color/src/gpuPpm";
import { pipeline as managedPipeline } from "../../plugins/color/src/managedColor";
import { layerMatrix } from "./compositor";
import { NativeFrames } from "./frames";
import { patchPixels, type SourcePatch } from "./framePackets";
import { decodeShader, screenQuad, wideOutput, workingBackground } from "./gpuColor";

// Read the original 16-bit samples directly. Preserve the floating point working
// precision before interpolation, matching the two stages in the canvas renderer.
const shader = (wide: boolean) => `
struct Layer {
  x: vec4f, y: vec4f, crop: vec4f, color: vec4f,
}
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}
@group(0) @binding(0) var source: texture_2d<${wide ? "f32" : "u32"}>;
@group(0) @binding(1) var<uniform> layer: Layer;
${wide ? "@group(0) @binding(2) var linear: sampler;" : ""}

@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
  let uv = vec2f(f32(index & 1u), f32(index >> 1u));
  let v = vec3f(uv, 1.);
  return Vertex(vec4f(dot(layer.x.xyz, v), dot(layer.y.xyz, v), 0., 1.), uv);
}

fn read(pos: vec2i) -> vec4f {
  let p = clamp(pos, vec2i(0), vec2i(textureDimensions(source)) - 1);
  ${wide ? "return textureLoad(source, p, 0);" : `let rgba = vec4f(textureLoad(source, p, 0)) / 65535.;
  return quantizeToF16(vec4f(working(rgba.rgb, layer.color.x > 0.), rgba.a));`}
}

@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  if (any(v.uv < layer.crop.xy) || any(v.uv > layer.crop.zw)) { discard; }
  let xy = v.uv * vec2f(textureDimensions(source));
  var c: vec4f;
  if (layer.y.w != 0.) {
    c = read(vec2i(floor(xy)));
  } else {
    ${wide ? "c = quantizeToF16(textureSampleLevel(source, linear, v.uv, 0.));" : `
    let p = vec2i(floor(xy - .5));
    let f = round(fract(xy - .5) * 256.) / 256.;
    if (all(f == vec2f(0.))) {
      c = read(p);
    } else {
      let a = mix(read(p), read(p + vec2i(1, 0)), f.x);
      let b = mix(read(p + vec2i(0, 1)), read(p + vec2i(1, 1)), f.x);
      c = quantizeToF16(mix(a, b, f.y));
    }`}
  }
  return vec4f(c.rgb * c.a, c.a) * layer.x.w;
}`;

const unsupported = [
  "brightness", "contrast", "saturation", "hue", "blur", "grayscale", "sepia", "invert",
  "rotate", "skewX", "skewY", "tlX", "tlY", "trX", "trY", "blX", "blY", "brX", "brY",
] as const;

function uniform(w: number, h: number, iw: number, ih: number, t: Transform, track: Timeline, broadcast: boolean) {
  const m = layerMatrix(w, h, iw, ih, t, track.settings);
  // Match the Canvas compositor's global alpha quantization before premultiplying.
  return new Float32Array([
    2 * m.a * iw / w, 2 * m.c * ih / w, 2 * m.e / w - 1, Math.round(t.opacity * 255 / 100) / 255,
    -2 * m.b * iw / h, -2 * m.d * ih / h, 1 - 2 * m.f / h, +(track.settings?.filter === "nearest"),
    t.cropLeft / 100, t.cropTop / 100, 1 - t.cropRight / 100, 1 - t.cropBottom / 100,
    +broadcast, 0, 0, 0,
  ]);
}

export type LayerProject = {
  project: string;
  track: Timeline;
  videos: Pick<VideoAsset, "file" | "duration" | "width" | "height" | "fps" | "offline" | "direct" |
    "colorTags" | "primaries" | "transfer" | "colorMatrix">[];
};

// Keep asynchronous device errors on the frame that issued the commands.
// Calling the returned function pops all scopes before the first await.
function captureErrors(device: GPUDevice) {
  device.pushErrorScope("validation");
  device.pushErrorScope("out-of-memory");
  device.pushErrorScope("internal");
  return async () => {
    const errors = await Promise.all([device.popErrorScope(), device.popErrorScope(), device.popErrorScope()]);
    const error = errors.find(e => e);
    if (error) throw Error(error.message);
  };
}

/** The GPU keeps the preceding source image. Apply only validated, non-overlapping
 * pixel runs. One pair of scratch buffers serves all layers in device queue order.
 */
async function sourcePatcher(device: GPUDevice) {
  const module = device.createShaderModule({ code: `
    @group(0) @binding(0) var image: texture_storage_2d<rgba16uint, write>;
    @group(0) @binding(1) var<storage, read> words: array<u32>;
    @group(0) @binding(2) var<storage, read> blocks: array<vec2u>;

    @compute @workgroup_size(32)
    fn applyPatch(@builtin(workgroup_id) tile: vec3u, @builtin(num_workgroups) grid: vec3u,
                  @builtin(local_invocation_index) lane: u32) {
      let i = tile.y * grid.x + tile.x;
      if (i >= arrayLength(&blocks)) { return; }
      let header = blocks[i].x;
      let offset = blocks[i].y;
      let start = words[header] / 2u;
      let stop = min(words[header + 1u] / 2u, offset + ${patchPixels}u);
      let width = textureDimensions(image).x;
      for (var j = offset + lane; j < stop; j += 32u) {
        let pos = start + j;
        let word = header + 2u + j * 2u;
        let a = words[word];
        let b = words[word + 1u];
        textureStore(image, vec2u(pos % width, pos / width), vec4u(a & 65535u, a >> 16u, b & 65535u, b >> 16u));
      }
    }` });
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto", compute: { module, entryPoint: "applyPatch" },
  });
  const buffers: GPUBuffer[] = [];
  function upload(index: number, data: Uint32Array<ArrayBuffer>) {
    let buffer = buffers[index];
    const size = data.byteLength;
    if (!buffer || buffer.size < size) {
      buffer?.destroy();
      buffer = buffers[index] = device.createBuffer({
        label: index ? "RGBA64 patch blocks" : "RGBA64 patch",
        size: Math.max(65536, 2 ** Math.ceil(Math.log2(size))),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
    }
    device.queue.writeBuffer(buffer, 0, data);
    return { buffer, size };
  }
  return (texture: GPUTexture, { words, blocks }: SourcePatch) => {
    if (!blocks.length) return 0;
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: texture.createView() },
        { binding: 1, resource: upload(0, words) },
        { binding: 2, resource: upload(1, blocks) },
      ],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    const count = blocks.length / 2;
    const columns = Math.min(count, 1024);
    pass.dispatchWorkgroups(columns, Math.ceil(count / columns));
    pass.end();
    device.queue.submit([encoder.finish()]);
    return words.byteLength + blocks.byteLength;
  };
}

/** Draw compatible layers into the packer's own texture without a canvas round trip. */
export async function openLayerComposer({ track, project, videos }: LayerProject, width: number, height: number,
  sequenceEnd?: number) {
  const settings = track.settings;
  const output = window.__scenotionRequest?.managedOutput;
  const working = workingProfile(settings?.management ?? defaultManagement);
  const wide = working.space === "rec2020" && working.range === "pq";
  if (!project || !settings || !output || !(wide || isSrgbSdr(working)) || !isSrgbSdr(output) ||
      settings.retime !== "sample" || !["bilinear", "nearest"].includes(settings.filter) ||
      (settings.lut && settings.lut !== "none" && settings.lutMix !== 0) || track.videoMaster ||
      track.timelineGrade?.some(node => !node.disabled && node.mix !== 0) ||
      !/^#[0-9a-f]{6}$/i.test(settings.background)) return;
  const decoder = settings.codecs?.exportDecoder;
  if (decoder && !["browser", "cpu"].includes(decoder)) return;
  const gpu = await openGpuPpm(width, height);
  if (!gpu) return;
  const { device, image } = gpu;
  const bg = workingBackground(settings.background, wide);
  // Preserve the editor's exact PQ quantization before blending in wide gamut.
  const input = wide ? managedPipeline(settings) : undefined;
  let patcher: Awaited<ReturnType<typeof sourcePatcher>> | undefined;
  if (!input && sequenceEnd !== undefined) {
    // Keep the complete texture upload path available if compilation fails.
    const pop = captureErrors(device);
    patcher = await sourcePatcher(device).finally(pop).catch(() => undefined);
  }
  const sampler = wide ? device.createSampler({ minFilter: "linear", magFilter: "linear" }) : undefined;
  const module = device.createShaderModule({ code: (wide ? "" : decodeShader) + shader(wide) });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto", vertex: { module, entryPoint: "vertex" },
    primitive: { topology: "triangle-strip" },
    fragment: { module, entryPoint: "fragment", targets: [{ format: "rgba16float", blend: {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
    } }] },
  }).catch(error => { gpu.close(); throw error; });
  const slots = new Map<number, {
    frames: NativeFrames; file: string; index: number; canvas: HTMLCanvasElement; texture?: GPUTexture;
  }>();
  const uniforms: GPUBuffer[] = [];
  const assets = new Map(videos.map(asset => [asset.file, asset]));
  const conversion = wide ? await wideOutput(device, image).catch(error => { gpu.close(); throw error; }) : undefined;
  const view = conversion?.view ?? image.createView();
  const preview = createPreview(device, image.createView(), width, height);
  function release(lane: number) {
    const slot = slots.get(lane);
    slot?.texture?.destroy();
    slot?.frames.close();
    slots.delete(lane);
  }
  function pause() {
    for (const lane of slots.keys()) release(lane);
  }
  type Source = { lane: number; file: string; index: number; rate: number };
  let closed = false;
  async function loadSource({ lane, file, index, rate }: Source, speculative: boolean) {
    let slot = slots.get(lane);
    if (!slot || slot.file !== file) {
      release(lane);
      slot = { frames: new NativeFrames(), file, index: -1, canvas: document.createElement("canvas") };
      slots.set(lane, slot);
    }
    if (index === slot.index) return { sourceBytes: 0, textureUploadBytes: 0 };
    const target = slot;
    let textureUploadBytes = 0;
    function upload(data: Uint16Array) {
      if (closed || slots.get(lane) !== target) throw Error("Stopped GPU source");
      const { width: w, height: h } = target.canvas;
      if (data.length !== w * h * 4 || w * h > 4096 * 2160 || Math.max(w, h) > device.limits.maxTextureDimension2D)
        throw Error("Invalid GPU source size");
      if (target.texture && (target.texture.width !== w || target.texture.height !== h)) {
        target.texture.destroy();
        target.texture = undefined;
      }
      target.texture ??= device.createTexture({ size: [w, h], format: input ? "rgba16float" : "rgba16uint",
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING |
          (input ? GPUTextureUsage.RENDER_ATTACHMENT : patcher ? GPUTextureUsage.STORAGE_BINDING : 0) });
      if (input) {
        const ctx = input.context(target.canvas);
        input.decode(ctx, data, input.source(assets.get(file)));
        if (ctx.isContextLost?.()) throw Error("Lost color conversion surface");
        device.queue.copyExternalImageToTexture({ source: target.canvas }, { texture: target.texture }, [w, h]);
      } else {
        device.queue.writeTexture({ texture: target.texture }, new Uint16Array(data.buffer as ArrayBuffer, data.byteOffset, data.length),
          { bytesPerRow: w * 8 }, [w, h]);
      }
      textureUploadBytes += data.byteLength;
    }
    const checks: Promise<void>[] = [];
    let invalid: unknown;
    function submit(action: () => void) {
      if (!speculative) return action();
      // Never span a decoder await with an error scope. A concurrent source
      // upload or the current frame's readback may use the same device.
      const pop = captureErrors(device);
      try { action(); }
      finally { checks.push(pop().catch(error => { invalid ??= error; })); }
    }
    try {
      await target.frames.draw(target.canvas, project, file, 0, index, rate, "cpu",
        data => submit(() => upload(data)), undefined, patcher && (patch => submit(() => {
          if (closed || slots.get(lane) !== target || !target.texture) throw Error("Missing GPU source reference");
          textureUploadBytes += patcher(target.texture, patch);
        })));
    } finally {
      if (checks.length) await Promise.all(checks);
    }
    if (invalid) throw invalid;
    target.index = index;
    return { sourceBytes: target.frames.lastBytes, textureUploadBytes };
  }
  const composer = {
    async prepare(frame: number, fps: number, beforeDecode?: () => void, speculative = false) {
      if (closed) return;
      const start = performance.now();
      const time = frame / fps;
      if (track.captions && track.captionTrackVisible && track.cues.some(c => time >= c.start && time < c.end)) return;
      const layers = layersAt(track, time, fps, () => true);
      if (!layers.length || layers.length > 8) return;
      const images = new Map<string, Source>();
      const keys: string[] = [];
      const broadcast: boolean[] = [];
      let area = 0;
      for (const { lane, clip, seconds, transform, transition } of layers) {
        const asset = assets.get(clip.source);
        if (!asset?.fps || !asset.width || !asset.height || asset.offline || asset.direct || !clip.source.endsWith(".mp4") ||
            clip.graphic || transition || track.videoTracks?.[lane]?.transform || clip.grade?.some(n => !n.disabled && n.mix !== 0) ||
            unsupported.some(k => transform[k] !== defaults[k])) return;
        const profile = sourceProfile(settings, asset);
        const rec709 = profile.range === "sdr" && ["srgb", "rec709"].includes(profile.space) &&
          (profile.sdrCurve ?? profile.space) === "rec709";
        if (!rec709 && !isSrgbSdr(profile)) return;
        broadcast.push(rec709);
        const index = Math.floor(Math.max(0, Math.min(seconds * asset.fps,
          toFrame(asset.duration, asset.fps) - 1)) + 1e-6);
        const key = clip.source + "/" + index;
        keys.push(key);
        if (!images.has(key)) {
          area += asset.width * asset.height;
          images.set(key, { lane, file: clip.source, index, rate: asset.fps });
        }
      }
      // Leave connections for uploads and for the next range's decoder.
      if (area > 2 * 4096 * 2160 || images.size > 4) return;
      const used = new Set([...images.values()].map(i => i.lane));
      if (used.size !== images.size) return;
      const sources = [...images.values()];
      // Reuse only existing textures. Defer cuts and large uploads to avoid
      // allocating another working set while the previous frame is in flight.
      if (speculative && (area * 8 > 64 * 1024 ** 2 || sources.length !== slots.size ||
          sources.some(s => slots.get(s.lane)?.file !== s.file))) return;
      beforeDecode?.();
      for (const lane of slots.keys()) if (!used.has(lane)) release(lane);
      let sourceBytes = 0, textureUploadBytes = 0;
      const decoded = await Promise.allSettled(sources.map(source => loadSource(source, speculative)));
      for (const result of decoded) {
        if (result.status === "rejected") throw result.reason;
        sourceBytes += result.value.sourceBytes;
        textureUploadBytes += result.value.textureUploadBytes;
      }
      return { layers, images, keys, broadcast, sourceBytes, textureUploadBytes, sourceMs: performance.now() - start };
    },
    async render(frame: number, fps: number, beforeDecode?: () => void) {
      const start = performance.now();
      const next = pending;
      pending = undefined;
      const ready = await next;
      if (ready && "error" in ready) throw ready.error;
      const prepared = ready?.frame === frame && ready.fps === fps && ready.value
        ? ready.value : await composer.prepare(frame, fps, beforeDecode);
      if (!prepared) return;
      const { layers, images, keys, broadcast, sourceBytes, textureUploadBytes, sourceMs } = prepared;
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{
        view, clearValue: { r: bg[0], g: bg[1], b: bg[2], a: 1 }, loadOp: "clear", storeOp: "store",
      }] });
      pass.setPipeline(pipeline);
      for (const [i, layer] of layers.entries()) {
        const texture = slots.get(images.get(keys[i])!.lane)!.texture!;
        const buffer = uniforms[i] ??= device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(buffer, 0, uniform(width, height, texture.width, texture.height, layer.transform, track, broadcast[i]));
        pass.setBindGroup(0, device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0), entries: [
            { binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer } },
            ...(sampler ? [{ binding: 2, resource: sampler }] : []),
          ],
        }));
        pass.draw(4);
      }
      pass.end();
      conversion?.finish(encoder);
      const packedAt = performance.now();
      const packet = await gpu.packBlob(frame, encoder, () => {
        if (input || sequenceEnd === undefined || frame + 1 >= sequenceEnd) return;
        // Resolve errors as data until the next draw. A failed future source
        // must not cancel this packet or reject before its turn in the queue.
        pending = composer.prepare(frame + 1, fps, undefined, true).then(
          value => ({ frame: frame + 1, fps, value }), error => ({ error }));
      });
      return { ...packet, preview, sourceBytes, textureUploadBytes, sourceMs, drawMs: packedAt - start, packedAt };
    },
  };
  let pending: Promise<{ frame: number; fps: number; value: Awaited<ReturnType<typeof composer.prepare>> } |
    { error: unknown }> | undefined;
  return {
    pause,
    close() {
      closed = true;
      pause();
      gpu.close();
    },
    async draw(frame: number, fps: number, beforeDecode?: () => void) {
      // Failed texture uploads and invalid command buffers can be reported asynchronously.
      // Do not allow the last good image to be delivered again under a new frame number.
      const pop = captureErrors(device);
      try {
        return await composer.render(frame, fps, beforeDecode);
      } finally {
        await pop();
      }
    },
  };
}

// A thumbnail is the only display surface. Never copy the full-size image to a CPU canvas.
function createPreview(device: GPUDevice, view: GPUTextureView, width: number, height: number) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 480 / width, 270 / height);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("webgpu");
  if (!ctx) return () => undefined;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format });
  const module = device.createShaderModule({ code: screenQuad + `
    @group(0) @binding(0) var image: texture_2d<f32>;
    @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
      return textureLoad(image, vec2i(p.xy * vec2f(textureDimensions(image)) / vec2f(${canvas.width},${canvas.height})), 0);
    }` });
  const pipeline = device.createRenderPipeline({
    layout: "auto", vertex: { module, entryPoint: "vs" }, primitive: { topology: "triangle-strip" },
    fragment: { module, entryPoint: "fs", targets: [{ format }] },
  });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }] });
  return () => {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store",
    }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(4);
    pass.end();
    device.queue.submit([encoder.finish()]);
    return canvas.toDataURL("image/jpeg", .8);
  };
}

type Composer = NonNullable<Awaited<ReturnType<typeof openLayerComposer>>>;
export type ComposedFrame = NonNullable<Awaited<ReturnType<Composer["draw"]>>>;
