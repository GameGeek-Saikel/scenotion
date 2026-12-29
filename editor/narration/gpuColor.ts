import { changeBasis } from "../../src/narration/colorSpaces";

// Use the same primaries, 203 nit reference white and highlight roll-off as
// managedColor.ts. Interpolate layers in the project's working space.
const toWide = changeBasis("srgb", "rec2020");
const fromWide = changeBasis("rec2020", "srgb");
const srgb = `
fn srgb(rgb: vec3f) -> vec3f {
  return select(1.055 * pow(rgb, vec3f(1. / 2.4)) - .055, rgb * 12.92, rgb <= vec3f(.0031308));
}`;
const pq = srgb + `
const m1 = 2610. / 16384.;
const m2 = 2523. / 32.;
const c1 = 3424. / 4096.;
const c2 = 2413. / 128.;
const c3 = 2392. / 128.;`;

export const decodeShader = srgb + `
fn working(rgb: vec3f, broadcast: bool) -> vec3f {
  if (!broadcast) {
    return srgb(select(pow((rgb + .055) / 1.055, vec3f(2.4)), rgb / 12.92, rgb <= vec3f(.04045)));
  }
  return srgb(select(pow((rgb + .099) / 1.099, vec3f(1. / .45)), rgb / 4.5, rgb < vec3f(.081)));
}`;

export function workingBackground(hex: string, wide: boolean) {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  if (!wide) return rgb;
  const linear = rgb.map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  return rgb.map((_, i) => {
    const value = linear.reduce((sum, x, j) => sum + x * toWide[3 * j + i], 0);
    const p = (Math.max(0, value) * 203 / 10000) ** (2610 / 16384);
    return ((3424 / 4096 + 2413 / 128 * p) / (1 + 2392 / 128 * p)) ** (2523 / 32);
  });
}

export const screenQuad = `
  @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    return vec4f(f32(i & 1u) * 2. - 1., f32(i >> 1u) * 2. - 1., 0., 1.);
  }`;

/** Convert the working texture on the GPU, without a CPU copy between passes. */
export async function wideOutput(device: GPUDevice, image: GPUTexture) {
  const view = device.createTexture({
    size: [image.width, image.height], format: "rgba16float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
  }).createView();
  const destination = image.createView();
  const module = device.createShaderModule({ code: pq + screenQuad + `
    @group(0) @binding(0) var image: texture_2d<f32>;
    @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
      let x = textureLoad(image, vec2i(pos.xy), 0).rgb;
      let p = pow(x, vec3f(1. / m2));
      let linear = pow(max(p - c1, vec3f(0.)) / (c2 - c3 * p), vec3f(1. / m1)) * 10000. / 203.;
      var rgb = max(mat3x3f(${fromWide.join(",")}) * linear, vec3f(0.));
      let peak = max(rgb.r, max(rgb.g, rgb.b));
      if (peak > .9) { rgb *= (1. - .1 * exp(-10. * (peak - .9))) / peak; }
      return vec4f(clamp(srgb(rgb), vec3f(0.), vec3f(1.)), 1.);
    }` });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto", vertex: { module, entryPoint: "vs" }, primitive: { topology: "triangle-strip" },
    fragment: { module, entryPoint: "fs", targets: [{ format: "rgba16float" }] },
  });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }] });
  return { view, finish(encoder: GPUCommandEncoder) {
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: destination, loadOp: "clear", storeOp: "store",
    }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(4);
    pass.end();
  } };
}
