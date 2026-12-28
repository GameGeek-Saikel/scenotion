import type { FrameRequest } from "../../src/narration/delivery";
import { PixelPacker } from "../../src/narration/pixelDelta";
import type { outputFrames } from "./sequenceExport";
import type { openIntra } from "./intra/encoder";

type Sink = ReturnType<typeof outputFrames>;
type Queue = {
  push(canvas: HTMLCanvasElement, frame: number, drawMs: number): Promise<void>;
  finish(): Promise<void>;
  close(): void;
};

// Keep frame order across the local transport while overlapping GPU work, readback and the previous POST.
function ordered() {
  let tail = Promise.resolve();
  let failure: unknown;
  const pending = new Set<Promise<void>>();
  return {
    add(task: () => Promise<void>) {
      const next = tail.then(() => {
        if (!failure) return task();
      });
      tail = next
        .catch((error) => {
          failure = error;
        })
        .finally(() => pending.delete(done));
      const done = tail;
      pending.add(done);
    },
    async untilBelow(limit: number) {
      while (pending.size >= limit && !failure) await Promise.race(pending);
      if (failure) throw failure;
    },
  };
}

function avc(
  request: FrameRequest,
  fps: number,
  width: number,
  height: number,
  intra?: Awaited<ReturnType<typeof openIntra>>,
): Queue {
  const send = window.__scenotionFrame!;
  const order = ordered();
  const frames = request.review!.frames;
  const pictures = new Map<number, Promise<Blob | undefined>>();
  const encoding = new Set<Promise<Blob | undefined>>();
  let error: Error | undefined;
  let received = 0;
  let submitted = 0;
  const timestamp = (n: number) => Math.round((n * 1e6) / fps);
  const encoder = new VideoEncoder({
    error: (reason) => {
      error = reason;
    },
    output(chunk) {
      const frame = frames[received];
      if (
        chunk.timestamp !== timestamp(received++) ||
        frame === undefined ||
        (frame % request.cacheStep! === 0 && chunk.type !== "key")
      ) {
        error = Error("Unexpected AVC frame order");
        return;
      }
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      const picture = pictures.get(frame);
      pictures.delete(frame);
      order.add(async () => {
        if (!intra) return send(new Blob([bytes]), fps, frame);
        const coded = await picture;
        if (!coded) throw error ?? Error("Missing GPU picture");
        const header = new DataView(new ArrayBuffer(4));
        header.setUint32(0, coded.size);
        await send(new Blob([header, coded, bytes]), fps, frame, undefined, { packMs: 0, readback: "webgpu" });
      });
    },
  });
  encoder.configure({
    codec: "avc1.640033",
    width,
    height,
    framerate: fps,
    bitrate: Math.min(60000000, Math.max(2500000, Math.round(width * height * fps * 0.28))),
    latencyMode: "realtime",
    hardwareAcceleration: "prefer-hardware",
    avc: { format: "annexb" },
  });
  return {
    async push(canvas, frame) {
      if (encoder.encodeQueueSize >= 5 || pictures.size >= 8) await encoder.flush();
      await order.untilBelow(5);
      if (encoding.size >= 4) await Promise.race(encoding);
      if (error) throw error;
      const input = new VideoFrame(canvas, { timestamp: timestamp(submitted++), alpha: "discard" });
      if (intra) {
        // Both hardware consumers submit the same frame before the reference is released.
        const picture = intra.encode(input).catch((e) => {
          error = e;
          return undefined;
        });
        encoding.add(picture);
        pictures.set(frame, picture);
        void picture.then(() => encoding.delete(picture));
      }
      const offset = frame % request.cacheStep!;
      try {
        encoder.encode(input, { keyFrame: offset % 12 === 0 });
      } finally {
        input.close();
      }
    },
    async finish() {
      await encoder.flush();
      await order.untilBelow(1);
      if (error) throw error;
      if (received !== submitted) throw Error("Incomplete AVC preview");
    },
    close() {
      if (encoder.state !== "closed") encoder.close();
      intra?.close();
    },
  };
}

// Each RGBA texel holds two video pixels in Y0 U Y1 V order. Keep both luma samples
// and average chroma horizontally only. The two bottom-up WebGL operations cancel out.
function packed422(width: number, height: number, fps: number): Queue {
  const target = document.createElement("canvas");
  target.width = width / 2;
  target.height = height;
  const gl = target.getContext("webgl2", { antialias: false, depth: false, stencil: false, premultipliedAlpha: false });
  if (!gl) throw Error("WebGL 2 unavailable");
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [
      gl.VERTEX_SHADER,
      `#version 300 es
      void main() {
        vec2 pt = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
        gl_Position = vec4(pt * 2.0 - 1.0, 0.0, 1.0);
      }`,
    ],
    [
      gl.FRAGMENT_SHADER,
      `#version 300 es
      precision highp float;
      uniform sampler2D picture;
      out vec4 packedPair;
      void main() {
        ivec2 pos = ivec2(gl_FragCoord.xy) * ivec2(2,1);
        vec3 a = texelFetch(picture,pos,0).rgb;
        vec3 b = texelFetch(picture,pos+ivec2(1,0),0).rgb;
        vec3 rgb = (a+b)*0.5;
        const vec3 weights = vec3(0.2126,0.7152,0.0722);
        float y = dot(rgb,weights);
        packedPair = (vec4(16.0,128.0,16.0,128.0) +
          vec4(219.0*dot(a,weights),112.0*(rgb.b-y)/0.9278,
               219.0*dot(b,weights),112.0*(rgb.r-y)/0.7874))/255.0;
      }`,
    ],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) || "422 shader failed");
  gl.useProgram(program);
  gl.disable(gl.DITHER);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const length = width * height * 2;
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
  const buffers = Array.from({ length: length <= 1920 * 1080 * 2 ? 4 : 2 }, () => {
    const pbo = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, length, gl.STREAM_READ);
    return pbo;
  });
  // Keep GPU fences independent from HTTP acknowledgements. Blobs own a snapshot,
  // so alternating two staging buffers keeps the previous delta reference intact.
  const staging = [new Uint8Array(length), new Uint8Array(length)];
  const packer = new PixelPacker();
  const order = ordered();
  const transport = ordered();
  const send = window.__scenotionFrame!;
  let index = 0;
  return {
    async push(canvas, frame, drawMs) {
      await order.untilBelow(buffers.length);
      const slot = index++;
      const pbo = buffers[slot % buffers.length];
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.readPixels(0, 0, width / 2, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) throw Error("Missing preview fence");
      gl.flush();
      order.add(async () => {
        const deadline = performance.now() + 5000;
        try {
          while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
            if (performance.now() > deadline) throw Error("Preview GPU timed out");
            await new Promise((resolve) => setTimeout(resolve, 1));
          }
          await transport.untilBelow(3);
          const start = performance.now();
          const bytes = staging[slot % 2];
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
          if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error("Preview readback failed");
          const image = new Blob([packer.encode(bytes.buffer, frame)]);
          const packMs = performance.now() - start;
          transport.add(() => send(image, fps, frame, undefined, { drawMs, packMs }));
        } finally {
          gl.deleteSync(fence);
        }
      });
    },
    async finish() {
      await order.untilBelow(1);
      await transport.untilBelow(1);
    },
    close() {
      buffers.forEach((buffer) => gl.deleteBuffer(buffer));
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    },
  };
}

// WebGPU can map the packed output after the GPU finishes without blocking the page's draw loop.
async function webGpu422(width: number, height: number, fps: number): Promise<Queue | undefined> {
  if (!navigator.gpu) return;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter || adapter.info?.isFallbackAdapter) return;
  const device = await adapter.requestDevice();
  try {
    const length = width * height * 2;
    const module = device.createShaderModule({
      code: `
      @group(0) @binding(0) var image: texture_2d<f32>;
      @group(0) @binding(1) var<storage,read_write> pairs: array<u32>;
      @compute @workgroup_size(16, 8)
      fn convert(@builtin(global_invocation_id) id: vec3u) {
        let size = textureDimensions(image);
        let p = vec2u(id.x * 2u, id.y);
        if (p.x >= size.x || p.y >= size.y) { return; }
        let a = textureLoad(image,p,0).rgb;
        let b = textureLoad(image,p+vec2u(1,0),0).rgb;
        let rgb = 0.5*(a+b);
        let w = vec3f(0.2126,0.7152,0.0722);
        let y = dot(rgb,w);
        let yuyv = vec4f(16,128,16,128) + vec4f(219*dot(a,w),112*(rgb.b-y)/0.9278,
                                                 219*dot(b,w),112*(rgb.r-y)/0.7874);
        pairs[id.y*(size.x/2u)+id.x] = pack4x8unorm(yuyv/255.0);
      }`,
    });
    const compute = await device.createComputePipelineAsync({
      layout: "auto",
      compute: { module, entryPoint: "convert" },
    });
    const image = device.createTexture({
      size: [width, height],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const pairs = device.createBuffer({ size: length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const group = device.createBindGroup({
      layout: compute.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: image.createView() },
        { binding: 1, resource: { buffer: pairs } },
      ],
    });
    const slots = Array.from({ length: length <= 1920 * 1080 * 2 ? 5 : 3 }, () =>
      device.createBuffer({ size: length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
    );
    const order = ordered();
    const transport = ordered();
    const packer = new PixelPacker();
    const send = window.__scenotionFrame!;
    let index = 0;
    let previous: GPUBuffer | undefined;
    let failure: unknown;
    device.onuncapturederror = (event) => {
      failure = event.error;
    };
    device.lost.then((reason) => {
      failure = Error(reason.message || "Preview GPU lost");
    });
    return {
      async push(canvas, frame, drawMs) {
        // One mapped slot stays alive as the exact delta reference for the next packet.
        await order.untilBelow(slots.length - 1);
        if (failure) throw failure;
        const slot = slots[index++ % slots.length];
        device.queue.copyExternalImageToTexture({ source: canvas }, { texture: image }, [width, height]);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(compute);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(width / 32), Math.ceil(height / 8));
        pass.end();
        encoder.copyBufferToBuffer(pairs, 0, slot, 0, length);
        device.queue.submit([encoder.finish()]);
        const mapped = slot.mapAsync(GPUMapMode.READ).catch((error) => {
          failure = error;
        });
        order.add(async () => {
          await mapped;
          await transport.untilBelow(3);
          if (failure) throw failure;
          const start = performance.now();
          const packet = new Blob([packer.encode(slot.getMappedRange(), frame)]);
          previous?.unmap();
          previous = slot;
          const packMs = performance.now() - start;
          transport.add(() => send(packet, fps, frame, undefined, { drawMs, packMs, readback: "webgpu" }));
        });
      },
      async finish() {
        await order.untilBelow(1);
        await transport.untilBelow(1);
        if (failure) throw failure;
      },
      close() {
        device.destroy();
      },
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}

export async function cacheFrames(
  request: FrameRequest,
  fps: number,
  width: number,
  height: number,
  send: Sink,
): Promise<Queue> {
  if (request.cacheIntra) {
    const { openIntra } = await import("./intra/encoder");
    const intra = await openIntra(request.cacheIntra);
    try {
      return avc(request, fps, width, height, intra);
    } catch (e) {
      intra.close();
      throw e;
    }
  }
  if (request.cacheTransport === "avc") return avc(request, fps, width, height);
  if (request.cacheTransport === "yuyv422") {
    const gpu = !request.cacheWebGL && (await webGpu422(width, height, fps).catch(() => undefined));
    return gpu || packed422(width, height, fps);
  }
  return { push: (canvas, frame) => send(canvas, frame), finish: async () => {}, close() {} };
}
