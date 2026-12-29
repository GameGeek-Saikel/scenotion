import { ppmBytes } from "./managedColor";

/** Pack two RGB48 pixels into three big-endian words before reading back to the FFmpeg pipe.
 * Each group records the first and last changed pair in a row of up to 64 pixels.
 */
export async function openGpuPpm(width: number, height: number) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter || adapter.info?.isFallbackAdapter) return;
  const size = width * height * 6;
  if (width % 2 || !size || size > adapter.limits.maxStorageBufferBindingSize) return;
  const columns = Math.ceil(width / 64);
  const sparse = size >= 64 * 1024 && size <= 4096 * 2160 * 6;
  const device = await adapter.requestDevice();
  try {
    let failure: Error | undefined;
    device.onuncapturederror = e => { failure = Error(e.error.message); };
    device.lost.then(info => { failure = Error(info.message || "WebGPU device lost"); });
    const module = device.createShaderModule({ code: `
      @group(0) @binding(0) var image: texture_2d<f32>;
      @group(0) @binding(1) var<storage,read_write> pixels: array<u32>;
      @group(0) @binding(2) var<storage,read_write> runs: array<vec4u>;
      @group(0) @binding(3) var<storage,read_write> packet: array<u32>;
      var<workgroup> changed: atomic<u32>;
      var<workgroup> sums: array<u32, 256>;

      fn rgb(p: vec2u) -> vec3u {
        let c = clamp(textureLoad(image, p, 0).rgb, vec3f(0), vec3f(1));
        // Subtract the unit-scale term after splitting off the integer part.
        // This keeps half-way rounding identical to Math.round(c * 65535).
        let scaled = c * 65536.0;
        let v = vec3u(floor(scaled) + floor(fract(scaled) - c + 0.5));
        return ((v & vec3u(255)) << vec3u(8)) | (v >> vec3u(8));
      }

      fn pair(p: vec2u) -> vec3u {
        let a = rgb(p);
        let b = rgb(p + vec2u(1, 0));
        return vec3u(a.r | (a.g << 16u), a.b | (b.r << 16u), b.g | (b.b << 16u));
      }
      fn storePair(i: u32, value: vec3u) {
        pixels[i] = value.x;
        pixels[i+1u] = value.y;
        pixels[i+2u] = value.z;
      }

      @compute @workgroup_size(32)
      fn pack(@builtin(global_invocation_id) id: vec3u) {
        let width = textureDimensions(image).x / 2u;
        if (id.x < width) {
          storePair((id.y * width + id.x) * 3u, pair(vec2u(id.x * 2u, id.y)));
        }
      }

      @compute @workgroup_size(32)
      fn comparePairs(@builtin(workgroup_id) tile: vec3u, @builtin(num_workgroups) grid: vec3u,
                      @builtin(local_invocation_index) lane: u32) {
        let width = textureDimensions(image).x / 2u;
        let x = tile.x * 32u + lane;
        let base = (tile.y * width + tile.x * 32u) * 3u;
        if (x < width) {
          let i = base + lane * 3u;
          let value = pair(vec2u(x * 2u, tile.y));
          if (any(value != vec3u(pixels[i], pixels[i+1u], pixels[i+2u]))) {
            atomicOr(&changed, 1u << lane);
            storePair(i, value);
          }
        }
        workgroupBarrier();
        if (lane == 0u) {
          let mask = atomicLoad(&changed);
          let first = firstTrailingBit(mask);
          let count = select(0u, firstLeadingBit(mask) - first + 1u, mask != 0u);
          runs[tile.y * grid.x + tile.x] = vec4u(base + first * 3u, count * 3u, 0u, 0u);
        }
      }

      // Prefix sums keep the packet in raster order, as required by PixelUnpacker.
      @compute @workgroup_size(256)
      fn offsets(@builtin(local_invocation_index) lane: u32) {
        let chunk = (arrayLength(&runs) + 255u) / 256u;
        let begin = lane * chunk;
        let end = min(arrayLength(&runs), begin + chunk);
        var total = 0u;
        for (var i = begin; i < end; i++) {
          let count = runs[i].y;
          if (count != 0u) { total += count + 2u; }
        }
        sums[lane] = total;
        workgroupBarrier();
        for (var step = 1u; step < 256u; step *= 2u) {
          var value = sums[lane];
          if (lane >= step) { value += sums[lane - step]; }
          workgroupBarrier();
          sums[lane] = value;
          workgroupBarrier();
        }
        if (lane == 255u) { packet[0] = sums[lane] + 1u; }
        var cursor = sums[lane] - total + 1u;
        for (var i = begin; i < end; i++) {
          let count = runs[i].y;
          if (count != 0u) {
            runs[i].z = cursor;
            cursor += count + 2u;
          }
        }
      }

      @compute @workgroup_size(32)
      fn scatter(@builtin(workgroup_id) tile: vec3u, @builtin(num_workgroups) grid: vec3u,
                 @builtin(local_invocation_index) lane: u32) {
        let run = runs[tile.y * grid.x + tile.x];
        if (run.y == 0u || packet[0] > arrayLength(&packet)) { return; }
        if (lane == 0u) {
          packet[run.z] = run.x;
          packet[run.z+1u] = run.y;
        }
        for (var j = lane; j < run.y; j += 32u) {
          packet[run.z + 2u + j] = pixels[run.x + j];
        }
      }` });
    const bindings = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: {} },
      ...[1, 2, 3].map(binding => ({
        binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" as const },
      })),
    ] });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
    const [compute, compare, offsets, scatter] = await Promise.all(
      (sparse ? ["pack", "comparePairs", "offsets", "scatter"] : ["pack"]).map(entryPoint =>
        device.createComputePipelineAsync({ layout, compute: { module, entryPoint } })),
    );
    const image = device.createTexture({
      size: [width, height], format: "rgba16float",
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const runs = device.createBuffer({ size: sparse ? columns * height * 16 : 16, usage: GPUBufferUsage.STORAGE });
    const packet = device.createBuffer({
      size: sparse ? Math.floor(size / 8) * 4 : 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const group = device.createBindGroup({
      layout: bindings,
      entries: [
        { binding: 0, resource: image.createView() }, { binding: 1, resource: { buffer: output } },
        { binding: 2, resource: { buffer: runs } }, { binding: 3, resource: { buffer: packet } },
      ],
    });
    let previous: number | undefined;
    let hint = 4;
    let dense = 0;
    type Mapped = Uint8Array<ArrayBuffer>;
    async function copy<T>(encoder: GPUCommandEncoder, source: GPUBuffer, bytes: number,
      snapshot: (mapped: Mapped) => T, submitted?: () => void, offset = 0) {
      encoder.copyBufferToBuffer(source, offset, read, 0, bytes);
      device.queue.submit([encoder.finish()]);
      // The source textures can now be overwritten in queue order. Keep the
      // rendered texture and packet buffers private until all reads finish.
      submitted?.();
      await read.mapAsync(GPUMapMode.READ, 0, bytes);
      try {
        if (failure) throw failure;
        return snapshot(new Uint8Array(read.getMappedRange(0, bytes)));
      } finally {
        read.unmap();
      }
    }
    async function readFrame<T extends Mapped | Blob>(frame: number | undefined, encoder: GPUCommandEncoder,
      snapshot: (mapped: Mapped, prefix?: T) => T, submitted?: () => void) {
      if (failure) throw failure;
      const reference = previous;
      previous = undefined;
      const pass = encoder.beginComputePass();
      const contiguous = sparse && reference !== undefined && reference >= 0 &&
        reference <= 0xffffffff && frame === reference + 1;
      if (!contiguous) { hint = 4; dense = 0; }
      // Skip comparison briefly after consecutive full-screen changes.
      const delta = contiguous && (dense < 2 || frame % 5 === 0);
      pass.setPipeline(delta ? compare : compute);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(columns, height);
      if (delta) {
        pass.setPipeline(offsets);
        pass.dispatchWorkgroups(1);
        pass.setPipeline(scatter);
        pass.dispatchWorkgroups(columns, height);
      }
      pass.end();
      let pixels: T;
      let readbackBytes = 0;
      if (delta) {
        // Motion usually changes a similar number of pixels on adjacent frames.
        // Read a bounded prefix with the length to avoid a second GPU round trip.
        const { bytes, prefix } = await copy(encoder, packet, hint, mapped => {
          const header = new DataView(mapped.buffer);
          const bytes = header.getUint32(0, true) * 4;
          if (!bytes) throw Error("Missing GPU packet header");
          header.setUint32(0, reference!, true);
          return { bytes, prefix: bytes <= packet.size ? snapshot(mapped.subarray(0, bytes)) : undefined };
        }, submitted);
        readbackBytes = hint;
        if (prefix) {
          // Keep the prefix when motion grows. The second transfer starts at the
          // first missing word, and Blob parts keep the upload in raster order.
          pixels = bytes <= hint ? prefix : await copy(device.createCommandEncoder(), packet, bytes - hint,
            tail => snapshot(tail, prefix), undefined, hint);
          readbackBytes = Math.max(bytes, hint);
          hint = bytes === 4 ? 4 : Math.min(packet.size, Math.ceil(bytes * 1.125 / 4) * 4);
          dense = 0;
        } else {
          hint = 4;
          dense++;
          pixels = await copy(device.createCommandEncoder(), output, size, snapshot);
          readbackBytes += size;
        }
      } else {
        pixels = await copy(encoder, output, size, snapshot, submitted);
        readbackBytes = size;
      }
      previous = frame;
      return { pixels, readback: "webgpu" as const, packet: true as const, readbackBytes };
    }
    function upload(canvas: HTMLCanvasElement) {
      if (canvas.width !== width || canvas.height !== height) throw Error("Output dimensions changed");
      device.queue.copyExternalImageToTexture({ source: canvas }, { texture: image }, [width, height]);
    }
    function packTexture(frame?: number, encoder = device.createCommandEncoder()) {
      return readFrame<Mapped>(frame, encoder, (mapped, prefix) => {
        if (!prefix) return mapped.slice();
        const bytes = new Uint8Array(prefix.length + mapped.length);
        bytes.set(prefix);
        bytes.set(mapped, prefix.length);
        return bytes;
      });
    }
    return {
      device, image, packTexture, upload,
      // Blob snapshots the mapped bytes before unmap. Avoid a second full-frame
      // JavaScript copy when the next consumer is the HTTP frame transport.
      packBlob(frame: number, encoder = device.createCommandEncoder(), submitted?: () => void) {
        return readFrame<Blob>(frame, encoder, (mapped, prefix) =>
          new Blob(prefix ? [prefix, mapped] : [mapped]), submitted);
      },
      async pack(canvas: HTMLCanvasElement) {
        upload(canvas);
        return (await packTexture()).pixels;
      },
      close: () => device.destroy(),
    };
  } catch (e) {
    device.destroy();
    throw e;
  }
}

/** Each export page owns a single output surface. Retry a failed frame on the CPU. */
export function outputPacker() {
  let gpu: Awaited<ReturnType<typeof openGpuPpm>>;
  let attempted = false;
  return async (ctx: CanvasRenderingContext2D, frame?: number) => {
    try {
      if (!attempted) {
        attempted = true;
        gpu = await openGpuPpm(ctx.canvas.width, ctx.canvas.height);
        if (gpu) window.addEventListener("pagehide", gpu.close, { once: true });
      }
      if (gpu) {
        gpu.upload(ctx.canvas);
        // Numbered packets go straight to the upload queue. Snapshot them
        // before unmap, without a second frame-sized JavaScript allocation.
        if (frame !== undefined) return await gpu.packBlob(frame);
        return await gpu.packTexture();
      }
    } catch (error) {
      gpu?.close();
      gpu = undefined;
      console.warn("Falling back to CPU pixel packing", error);
    }
    return { pixels: ppmBytes(ctx, true), readback: undefined, readbackBytes: undefined };
  };
}
