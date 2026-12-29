import { PixelPacker } from "../../src/narration/pixelDelta";

// The working canvas is display-referred sRGB. Match the existing RGB48 →
// BT.709 limited-range YUV444P16 → YUV420P path before the CPU encoder.
const shader = `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> packed: array<u32>;

// One group writes 64 × 8 luma samples. Cache a three-pixel halo for the
// separable eight-tap bicubic chroma filter, including cross-tile samples.
var<workgroup> chroma: array<vec2f, 980>;
var<workgroup> rows: array<vec2f, 448>;
const taps = array<f32, 8>(-0.0140625, -0.0421875, 0.1203125, 0.4359375,
                           0.4359375, 0.1203125, -0.0421875, -0.0140625);
const dither = array<u32, 64>(
  18,34,30,46,17,33,29,45, 50,2,62,14,49,1,61,13,
  26,42,22,38,25,41,21,37, 58,10,54,6,57,9,53,5,
  16,32,28,44,19,35,31,47, 48,0,60,12,51,3,63,15,
  24,40,20,36,27,43,23,39, 56,8,52,4,59,11,55,7
);
fn quantize(value: f32, x: u32, y: u32) -> u32 {
  let threshold = f32(dither[(y % 8u) * 8u + x % 8u]) / 64.;
  return u32(clamp(value + threshold, 0., 255.));
}
fn rgb(x: u32, y: u32) -> vec3f {
  return clamp(textureLoad(source, vec2u(x, y), 0).rgb, vec3f(0.), vec3f(1.));
}

@compute @workgroup_size(16, 8)
fn pack(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let size = textureDimensions(source);
  let origin = vec2i(group.xy * vec2u(64, 8)) - vec2i(3);
  for (var i = lane; i < 980u; i += 128u) {
    let p = vec2u(clamp(origin + vec2i(vec2u(i % 70u, i / 70u)), vec2i(0), vec2i(size) - vec2i(1)));
    let c = rgb(p.x, p.y);
    chroma[i] = vec2f(dot(c, vec3f(-6596., -22188., 28784.)),
                      dot(c, vec3f(28784., -26146., -2640.))) / 256.;
  }
  workgroupBarrier();
  for (var i = lane; i < 448u; i += 128u) {
    let q = (i / 32u) * 70u + (i % 32u) * 2u;
    var sum = vec2f(0.);
    for (var j = 0u; j < 8u; j++) { sum += taps[j] * chroma[q + j]; }
    rows[i] = sum;
  }
  workgroupBarrier();
  // Each lane writes one luma word. Chroma covers a separate 8 × 4 grid
  // of words, so partial tiles need independent bounds checks.
  let col = group.x * 64u + (lane % 16u) * 4u;
  let row = group.y * 8u + lane / 16u;
  if (col < size.x && row < size.y) {
    var word = 0u;
    for (var j = 0u; j < 4u; j++) {
      let luma = 16. + dot(rgb(col + j, row), vec3f(11966., 40253., 4064.)) / 256.;
      word |= quantize(luma, col + j, row) << (j * 8u);
    }
    packed[(row * size.x + col) / 4u] = word;
  }
  let id = group.xy * vec2u(8, 4) + vec2u(lane % 8u, lane / 8u);
  if (lane >= 32u || id.x * 8u >= size.x || id.y * 2u >= size.y) { return; }
  let x = id.x * 8u;
  var u = 0u;
  var v = 0u;
  for (var j = 0u; j < 4u; j++) {
    let q = (id.y % 4u) * 64u + (id.x % 8u) * 4u + j;
    var uv = vec2f(128.);
    for (var k = 0u; k < 8u; k++) { uv += taps[k] * rows[q + k * 32u]; }
    u |= quantize(uv.x, x / 2u + j, id.y) << (j * 8u);
    v |= quantize(uv.y, x / 2u + j + 3u, id.y) << (j * 8u);
  }
  let n = size.x * size.y;
  let index = id.y * (size.x / 8u) + id.x;
  packed[n / 4u + index] = u;
  packed[n / 4u + n / 16u + index] = v;
}`;


// Generate the queue thumbnail from the existing mapping. Reading the float16
// canvas for a JPEG would serialize rendering and GPU readback again.
function preview(pixels: Uint8Array, width: number, height: number, canvas: HTMLCanvasElement) {
  const scale = Math.min(1, 800 / width, 450 / height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const picture = context.createImageData(w, h);
  const { data } = picture;
  const n = width * height;
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.floor((y + 0.5) * height / h);
    const start = row * width;
    const uv = n + (row >> 1) * (width / 2);
    for (let x = 0; x < w; x++) {
      const col = Math.floor((x + 0.5) * width / w);
      const luma = 1.16438 * (pixels[start + col] - 16);
      const u = pixels[uv + (col >> 1)] - 128;
      const v = pixels[uv + (col >> 1) + n / 4] - 128;
      data[i++] = luma + 1.79274 * v;
      data[i++] = luma - 0.21325 * u - 0.53291 * v;
      data[i++] = luma + 2.1124 * u;
      data[i++] = 255;
    }
  }
  context.putImageData(picture, 0, 0);
  return canvas.toDataURL("image/jpeg", 0.8);
}

export async function openGpuYuv(width: number, height: number, reducedQueue = false) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter || adapter.info?.isFallbackAdapter || width % 8 || height % 2) throw Error("Unsupported adapter or dimensions");
  const size = width * height * 3 / 2;
  const device = await adapter.requestDevice();
  try {
    let failure: Error | undefined;
    device.onuncapturederror = event => { failure ??= Error(event.error.message); };
    device.lost.then(info => { failure ??= Error("Device lost (" + info.reason + "): " + info.message); });
    const module = device.createShaderModule({ code: shader });
    const issue = (await module.getCompilationInfo()).messages.find(message => message.type === "error");
    if (issue) throw Error("YUV shader at line " + issue.lineNum + ": " + issue.message);
    const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "pack" } });
    const image = device.createTexture({
      size: [width, height], format: "rgba16float",
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: image.createView() }, { binding: 1, resource: { buffer: output } }],
    });
    // Overlap drawing, mapping and the previous upload. Above UHD, bound
    // memory to two frames in flight plus the preceding delta reference.
    const depth = !reducedQueue && size <= 3840 * 2160 * 1.5 ? 3 : 2;
    const slots = Array.from({ length: depth + 1 }, () =>
      device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
    const packer = new PixelPacker();
    let cursor = 0;
    let checking = false;
    function beginFrame() {
      if (checking) return;
      device.pushErrorScope("out-of-memory");
      device.pushErrorScope("validation");
      checking = true;
    }
    return {
      device, image, beginFrame, depth,
      close: () => device.destroy(),
      submit(canvas: HTMLCanvasElement, frame: number, thumbnail?: HTMLCanvasElement, composed = false) {
        if (failure) throw failure;
        if (canvas.width !== width || canvas.height !== height) throw Error("Unexpected canvas size");
        const read = slots[cursor++ % slots.length];
        if (read.mapState === "mapped") read.unmap();
        beginFrame();
        if (!composed) device.queue.copyExternalImageToTexture({ source: canvas }, { texture: image }, [width, height]);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(width / 64), Math.ceil(height / 8));
        pass.end();
        encoder.copyBufferToBuffer(output, 0, read, 0, size);
        device.queue.submit([encoder.finish()]);
        // Observe rejections even when an earlier upload aborts the queue.
        const ready = Promise.all([read.mapAsync(GPUMapMode.READ), device.popErrorScope(), device.popErrorScope()]);
        checking = false;
        void ready.catch(() => {});
        return async () => {
          const [, validation, memory] = await ready;
          const error = failure ?? validation ?? memory;
          if (error) throw Error(error.message);
          const buffer = read.getMappedRange();
          const bytes = packer.encode(buffer, frame);
          return {
            pixels: new Blob([bytes]), readbackBytes: size,
            preview: thumbnail && preview(new Uint8Array(buffer), width, height, thumbnail),
          };
        };
      },
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}
