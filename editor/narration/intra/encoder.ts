import dct from "./dct.wgsl?raw";
import prores from "./prores.wgsl?raw";
import dnxhr from "./dnxhr.wgsl?raw";
import { codecTables, dnxBytes, packet, type IntraFormat } from "./packets";

export async function openIntra(format: IntraFormat) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter || adapter.info?.isFallbackAdapter) throw Error("Hardware WebGPU unavailable");
  const device = await adapter.requestDevice();
  let error: Error | undefined;
  device.onuncapturederror = (e) => {
    error = Error(e.error.message);
  };
  device.lost.then((info) => {
    error = Error(info.message || "GPU lost");
  });
  try {
    const dnx = format === "dnxhr-lb";
    const bytes = dnx ? dnxBytes : 512 * 1024;
    const storage = (size: number, usage = 0) => device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | usage });
    const clear = GPUBufferUsage.COPY_DST;
    const coeff = storage(65280 * 64 * 4);
    const tmp = storage(dnx ? 5 * 1024 * 1024 : 512 * 1024);
    const totals = storage(4097 * 4, clear);
    const output = storage(bytes, clear | GPUBufferUsage.COPY_SRC);
    const tables = codecTables(format);
    const lut = storage(tables.byteLength, clear);
    device.queue.writeBuffer(lut, 0, tables);
    const buffers = [coeff, tmp, totals, output, lut];
    const visibility = GPUShaderStage.COMPUTE;
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility, externalTexture: {} },
        ...buffers.map((buf, i): GPUBindGroupLayoutEntry => ({
          binding: i + 1,
          visibility,
          buffer: { type: buf === lut ? "read-only-storage" : "storage" },
        })),
      ],
    });
    const entries = buffers.map((buffer, i) => ({ binding: i + 1, resource: { buffer } }));
    const module = device.createShaderModule({ code: dct + "\n" + (dnx ? dnxhr : prores) });
    const messages = (await module.getCompilationInfo()).messages.filter((m) => m.type === "error");
    if (messages.length) throw Error(messages.map((m) => m.lineNum + " " + m.message).join("\n"));
    const stages: [string, number, number?][] = dnx
      ? [
          ["transform", 65280],
          ["predict", 1020, 2],
          ["choose", 1],
          ["measure", 1020, 16],
          ["choose", 1],
          ["layoutRows", 68],
          ["offsets", 1],
          ["encode", 1020],
        ]
      : [
          ["transform", 65280],
          ["estimate", 96],
          ["adjust", 32],
          ["offsets", 1],
          ["encode", 96],
        ];
    stages.push(["bigEndian", Math.ceil(bytes / 512)]);
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    // Both DNxHR quantizer passes use the same selection kernel.
    const kernels = new Map<string, Promise<GPUComputePipeline>>();
    const pipelines = await Promise.all(
      stages.map(([entryPoint]) => {
        if (!kernels.has(entryPoint)) {
          kernels.set(
            entryPoint,
            device.createComputePipelineAsync({
              layout: pipelineLayout,
              compute: { module, entryPoint },
            }),
          );
        }
        return kernels.get(entryPoint)!;
      }),
    );
    const pool = Array.from({ length: 4 }, () =>
      device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
    );
    return {
      async encode(source: VideoFrame) {
        if (error) throw error;
        if (source.displayWidth !== 1920 || source.displayHeight !== 1080)
          throw Error("Invalid intra frame dimensions");
        const slot = pool.pop();
        if (!slot) throw Error("Intra queue full");
        try {
          const texture = device.importExternalTexture({ source });
          const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: texture }, ...entries] });
          const encoder = device.createCommandEncoder();
          encoder.clearBuffer(output);
          encoder.clearBuffer(totals);
          const pass = encoder.beginComputePass();
          pass.setBindGroup(0, group);
          stages.forEach(([, x, y], i) => {
            pass.setPipeline(pipelines[i]);
            pass.dispatchWorkgroups(x, y);
          });
          pass.end();
          encoder.copyBufferToBuffer(output, 0, slot, 0, bytes);
          device.queue.submit([encoder.finish()]);
          await slot.mapAsync(GPUMapMode.READ);
          if (error) throw error;
          return new Blob([packet(slot.getMappedRange(), format)]);
        } finally {
          slot.unmap();
          pool.push(slot);
        }
      },
      close() {
        device.destroy();
      },
    };
  } catch (e) {
    device.destroy();
    throw e;
  }
}
