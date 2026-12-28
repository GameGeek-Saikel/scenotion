// Live SDR monitoring only. A single transparent pixel requires the lossless RGBA path.
function alphaCheck(device, width, height) {
  const source = device.createTexture({
    size: [width, height],
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
  });
  const flag = device.createBuffer({
    size: 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const read = device.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const shader = device.createShaderModule({
    code: `
    @group(0) @binding(0) var inputImage: texture_2d<f32>;
    @group(0) @binding(1) var<storage,read_write> alpha: atomic<u32>;
    @compute @workgroup_size(16,16)
    fn main(@builtin(global_invocation_id) p:vec3u) {
      if(all(p.xy < textureDimensions(inputImage)) && textureLoad(inputImage,p.xy,0).a < 1.0){
        atomicOr(&alpha,1u);
      }
    }`,
  });
  const pipeline = device.createComputePipeline({ layout: "auto", compute: { module: shader, entryPoint: "main" } });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: source.createView() },
      { binding: 1, resource: { buffer: flag } },
    ],
  });
  return async (canvas) => {
    device.queue.copyExternalImageToTexture({ source: canvas }, { texture: source, premultipliedAlpha: true }, [
      width,
      height,
    ]);
    const commands = device.createCommandEncoder();
    commands.clearBuffer(flag);
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(width / 16), Math.ceil(height / 16));
    pass.end();
    commands.copyBufferToBuffer(flag, 0, read, 0, 4);
    device.queue.submit([commands.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    try {
      return new Uint32Array(read.getMappedRange())[0] === 0;
    } finally {
      read.unmap();
    }
  };
}

export function liveEncoder(width, height, fps) {
  let encoder,
    opaque,
    disabled = false,
    stamp = 0,
    deliver;
  return async (canvas, device) => {
    if (
      !device ||
      disabled ||
      device.adapterInfo?.isFallbackAdapter ||
      width % 2 ||
      height % 2 ||
      width > 1920 ||
      height > 1920 ||
      width * height > 1920 * 1080 ||
      !globalThis.VideoEncoder
    )
      return;
    try {
      if (!encoder) {
        const config = {
          codec: "avc1.640033",
          width,
          height,
          framerate: fps,
          bitrate: Math.min(60000000, Math.round(width * height * fps * 0.8)),
          hardwareAcceleration: "prefer-hardware",
          latencyMode: "realtime",
          avc: { format: "annexb" },
        };
        if (!(await VideoEncoder.isConfigSupported(config)).supported) {
          disabled = true;
          return;
        }
        encoder = new VideoEncoder({
          output: (chunk) => deliver?.(chunk),
          error: () => {
            disabled = true;
            deliver?.();
          },
        });
        encoder.configure(config);
      }
      // Queue both GPU consumers before waiting for either. Never publish a
      // compressed frame until the alpha test and validation have succeeded.
      device.pushErrorScope("validation");
      let solid, validation;
      try {
        opaque ??= alphaCheck(device, width, height);
        solid = opaque(canvas).catch(() => {disabled = true; return false;});
      } finally {
        validation=device.popErrorScope().catch(()=>true);
      }
      const packet = new Promise((resolve) => {
        deliver = resolve;
      });
      const input = new VideoFrame(canvas, { timestamp: Math.round((stamp++ * 1e6) / fps), alpha: "discard" });
      try {
        encoder.encode(input, { keyFrame: true });
      } finally {
        input.close();
      }
      const timer = setTimeout(() => deliver?.(), 500);
      const output = await packet;
      clearTimeout(timer);
      deliver = undefined;
      if (output?.type !== "key") throw Error("Missing AVC key frame");
      if (await validation) disabled=true;
      if (!(await solid) || disabled) return;
      const bytes = new Uint8Array(output.byteLength);
      output.copyTo(bytes);
      if (bytes.toBase64) return bytes.toBase64();
      let text = "";
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    } catch {
      disabled = true;
      if (encoder && encoder.state !== "closed") encoder.close();
    }
  };
}
