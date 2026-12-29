import { browserProxyAllowed, type SourceProxyPlan } from "../../src/narration/sourceProxy";
import { BASE } from "./endpoint";
import { state } from "./session";
import { ordered } from "./frameQueue";

type Result = "cached" | "WebCodecs" | "WebCodecs + WebGPU" | undefined;
type Job = { users: number; abort: AbortController; result: Promise<Result> };
const jobs = new Map<string, Job>();

// Bound individual waits, preserving unrestricted total duration for long takes.
// Browser codec and GPU promises do not accept an AbortSignal.
function waitFor<T>(operation: Promise<T>, signal: AbortSignal, release?: (value: T) => void) {
  return new Promise<T>((resolve, reject) => {
    let expired = false;
    const stop = () => {
      expired = true;
      cleanup();
      reject(signal.reason ?? Error("Proxy operation timed out"));
    };
    const timer = setTimeout(stop, 30000);
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    };
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    operation.then(value => {
      cleanup();
      if (expired) release?.(value);
      else resolve(value);
    }, error => { cleanup(); reject(error); });
  });
}

/** Multiple layers can reference the same take. Only the last consumer can cancel its upload. */
export async function prepareProxy(project: string, file: string, height: number, signal?: AbortSignal): Promise<Result> {
  const current = state.peek();
  if (signal?.aborted || !current || current.script.project !== project || !browserProxyAllowed(current, file, height) ||
      typeof VideoDecoder === "undefined" || typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return;
  const key = JSON.stringify([project, file, height, current.revision]);
  let job = jobs.get(key);
  if (!job || job.abort.signal.aborted) {
    const abort = new AbortController();
    const result = build(project, file, height, current.revision, abort.signal)
      .catch(error => {
        if (!abort.signal.aborted) console.warn("[proxy] Retrying with FFmpeg", String(error));
        return undefined;
      })
      .finally(() => { if (jobs.get(key)?.abort === abort) jobs.delete(key); });
    job = { users: 0, abort, result };
    jobs.set(key, job);
  }
  const shared = job;
  shared.users++;
  // A detached layer can stop waiting while other layers keep the same transcode.
  return new Promise<Result>(resolve => {
    let released = false;
    const cancel = () => finish(undefined);
    function finish(value: Result) {
      if (released) return;
      released = true;
      signal?.removeEventListener("abort", cancel);
      if (!--shared.users) shared.abort.abort();
      resolve(value);
    }
    signal?.addEventListener("abort", cancel, { once: true });
    void shared.result.then(finish);
  });
}

async function build(project: string, file: string, height: number, revision: string, signal: AbortSignal): Promise<Result> {
  const query = new URLSearchParams({ project });
  const endpoint = BASE + "/source-proxy?" + query;
  // Collect the token even if the user changes clips during the source probe.
  // The finally block then releases the server slot without waiting for expiry.
  const reply = await fetch(endpoint, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ file, height, revision }), signal: AbortSignal.timeout(30000),
  });
  if (!reply.ok) return;
  const { plan, cached }: { plan?: SourceProxyPlan; cached?: boolean } = await reply.json();
  if (!plan) return cached ? "cached" : undefined;
  const headers = { "content-type": "application/octet-stream", "x-scenotion-proxy": plan.token };
  const uploads = ordered();
  let offset = 0;
  let committed = false;
  const submit = (packets: Uint8Array<ArrayBuffer>[], finish = false) => {
    const bytes = new Blob(packets);
    const url = endpoint + "&offset=" + offset + (finish ? "&finish=1" : "");
    offset += bytes.size;
    uploads.add(async () => {
      const response = await fetch(url, { method: "POST", headers, body: bytes,
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
      if (!response.ok) throw Error("Proxy upload failed");
    });
  };
  try {
    signal.throwIfAborted();
    query.set("file", file);
    const { openDecoder } = await waitFor(import("./intra/decode"), signal);
    const source = await waitFor(openDecoder(BASE + "/movie?" + query, plan.matrix), signal, late => late.close());
    try {
      const backend = await transcode(plan, source, signal, uploads, submit);
      await uploads.untilBelow(1);
      committed = true;
      return backend;
    } finally {
      source.close();
    }
  } finally {
    if (!committed)
      await fetch(endpoint + "&cancel=1", {
        method: "POST", headers, body: "", signal: AbortSignal.timeout(3000),
      }).catch(() => {});
  }
}

async function transcode(
  plan: SourceProxyPlan, source: Awaited<ReturnType<typeof import("./intra/decode").openDecoder>>,
  signal: AbortSignal, uploads: ReturnType<typeof ordered>, submit: (packets: Uint8Array<ArrayBuffer>[], finish?: boolean) => void,
): Promise<Result> {
  const { width, height, fps, frames, bitrate } = plan;
  const config: VideoEncoderConfig = {
    codec: "avc1.640033", width, height, bitrate, framerate: fps, hardwareAcceleration: "prefer-hardware",
    latencyMode: "realtime", avc: { format: "annexb" },
  };
  const support = await waitFor(VideoEncoder.isConfigSupported(config), signal);
  if (!support.supported || support.config?.avc?.format !== "annexb") throw Error("AVC unavailable");
  const timestamp = (n: number) => Math.round(n * 1e6 / fps);
  let received = 0;
  let bytes = 0;
  let packets: Uint8Array<ArrayBuffer>[] = [];
  let failure: Error | undefined;
  const encoder = new VideoEncoder({
    error(e) { failure = e; },
    output(chunk) {
      if (failure) return;
      if (!chunk.byteLength || chunk.timestamp !== timestamp(received) ||
          (received % 12 === 0 && chunk.type !== "key")) {
        failure = Error("Unexpected proxy frame");
        return;
      }
      const data = new Uint8Array(4 + chunk.byteLength);
      new DataView(data.buffer).setUint32(0, chunk.byteLength);
      chunk.copyTo(data.subarray(4));
      packets.push(data);
      bytes += data.length;
      if (++received % 24 === 0 || bytes >= 512 * 1024) {
        submit(packets);
        bytes = 0;
        packets = [];
      }
    },
  });
  let scaler: Awaited<ReturnType<typeof openScaler>>;
  function dequeue() {
    return new Promise<void>(resolve => {
      const end = () => {
        clearTimeout(timer);
        encoder.removeEventListener("dequeue", end);
        resolve();
      };
      const timer = setTimeout(end, 250);
      encoder.addEventListener("dequeue", end, { once: true });
    });
  }
  try {
    encoder.configure(config);
    for (let n = 0; n < frames; n++) {
      signal.throwIfAborted();
      // Let the driver release queued frames without making each batch a new GOP.
      if (encoder.encodeQueueSize >= 6) await dequeue();
      if (n - received >= 16) await waitFor(encoder.flush(), signal);
      await uploads.untilBelow(3);
      if (failure) throw failure;
      const frame = await waitFor(source.frame((n + 0.1) / fps), signal, late => late.close());
      if (Math.abs(frame.timestamp - timestamp(n)) > 500) throw Error("Variable proxy frame rate");
      // At up to 2:1 reduction, pass the decoded frame directly to the encoder.
      // Larger reductions use a four-tap GPU filter to suppress aliasing.
      if (!n && (frame.displayWidth > width * 2 || frame.displayHeight > height * 2))
        scaler = await waitFor(openScaler(plan), signal, late => late?.close());
      signal.throwIfAborted();
      const input = !scaler && frame.timestamp === timestamp(n) ? frame : new VideoFrame(scaler ? scaler.draw(frame) : frame, {
        timestamp: timestamp(n), duration: timestamp(n + 1) - timestamp(n), alpha: "discard",
      });
      try {
        encoder.encode(input, { keyFrame: n % 12 === 0 });
      } finally {
        if (input !== frame) input.close();
      }
    }
    await waitFor(encoder.flush(), signal);
    if (scaler) await waitFor(scaler.finish(), signal);
    if (failure || received !== frames) throw failure ?? Error("Incomplete proxy output");
    submit(packets, true);
    return scaler ? "WebCodecs + WebGPU" : "WebCodecs";
  } finally {
    if (encoder.state !== "closed") encoder.close();
    scaler?.close();
  }
}

// Sample the decoder's external texture, then hand the canvas to VideoEncoder without a CPU pixel read.
async function openScaler({ width, height }: SourceProxyPlan) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter || adapter.info?.isFallbackAdapter) return;
  const device = await adapter.requestDevice();
  let failure: Error | undefined;
  device.onuncapturederror = e => { failure = Error(e.error.message); };
  void device.lost.then(info => { failure = Error(info.message || "GPU lost"); });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("webgpu")!;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const module = device.createShaderModule({ code: `
      @group(0) @binding(0) var image: texture_external;
      @group(0) @binding(1) var filterSampler: sampler;
      @vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
        return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
      }
      @fragment fn fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
        let size = vec2f(${width}, ${height});
        let uv = position.xy / size;
        let step = 0.25 / size;
        let a = textureSampleBaseClampToEdge(image, filterSampler, uv - step);
        let b = textureSampleBaseClampToEdge(image, filterSampler, uv + step);
        let c = textureSampleBaseClampToEdge(image, filterSampler, uv + step * vec2f(-1, 1));
        let d = textureSampleBaseClampToEdge(image, filterSampler, uv + step * vec2f(1, -1));
        return (a + b + c + d) * 0.25;
      }` });
    const pipeline = await device.createRenderPipelineAsync({
      layout: "auto", vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: "fragment", targets: [{ format }] },
    });
    const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    return {
      draw(frame: VideoFrame) {
        if (failure) throw failure;
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{
          view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store",
        }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: device.importExternalTexture({ source: frame }) },
            { binding: 1, resource: sampler }],
        }));
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
        return canvas;
      },
      async finish() {
        await device.queue.onSubmittedWorkDone();
        if (failure) throw failure;
      },
      close() { context.unconfigure(); device.destroy(); },
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}
