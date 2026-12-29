import { afterEach, expect, it, vi } from "vitest";
import { openVideoExport } from "../editor/narration/webCodecsExport";

const canvas = { width: 1920, height: 1080 } as HTMLCanvasElement;
const settings = { codec: "h264" as const, bitrate: 8_000_000, keyInterval: 2, width: 1920, height: 1080 };
const fps = 30000 / 1001;

function browser(fault?: "drop" | "reorder" | "key" | "format" | "unsupported" | "error") {
  const inputs: { timestamp: number; keyFrame: boolean }[] = [];
  const closeFrame = vi.fn();
  const closeEncoder = vi.fn();
  let config: VideoEncoderConfig;
  vi.stubGlobal("VideoFrame", class {
    timestamp: number;
    close = closeFrame;
    constructor(_canvas: HTMLCanvasElement, init: VideoFrameInit) {
      this.timestamp = init.timestamp!;
    }
  });
  vi.stubGlobal("VideoEncoder", class {
    static async isConfigSupported(value: VideoEncoderConfig) {
      return { supported: fault !== "unsupported", config: value };
    }
    private callbacks: VideoEncoderInit;
    constructor(callbacks: VideoEncoderInit) { this.callbacks = callbacks; }
    configure(value: VideoEncoderConfig) { config = value; }
    encode({ timestamp }: VideoFrame, { keyFrame }: VideoEncoderEncodeOptions) {
      inputs.push({ timestamp, keyFrame: !!keyFrame });
      if (fault === "drop") return;
      if (fault === "error") {
        this.callbacks.error(new DOMException("Device lost"));
        return;
      }
      const bytes = config.codec.startsWith("av01") ? [0x12, 0] :
        fault === "format" ? [0, 0, 0, 5, 0x65] : [0, 0, 0, 1, 0x65];
      this.callbacks.output({
        byteLength: bytes.length,
        timestamp: timestamp + (fault === "reorder" ? 1 : 0),
        type: keyFrame && fault !== "key" ? "key" : "delta",
        copyTo: (target: Uint8Array) => target.set(bytes),
      } as EncodedVideoChunk);
    }
    async flush() {}
    close = closeEncoder;
  });
  return { inputs, closeFrame, closeEncoder, config: () => config };
}

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["h264", "hevc", "av1"] as const)("encodes %s from a nonzero range without timestamp drift", async codec => {
  const mock = browser();
  const send = vi.fn(async (_data: Blob, _fps: number, _frame: number, _preview?: string) => {});
  const encoder = await openVideoExport({ ...settings, codec }, fps, send);
  for (let i = 0; i < 4; i++) await encoder.push(canvas, 95 + i, i === 0 ? "thumbnail" : undefined, 7);
  await encoder.finish();
  encoder.close();
  expect(mock.config()).toMatchObject({
    hardwareAcceleration: "prefer-hardware", latencyMode: "quality", bitrate: settings.bitrate, framerate: fps,
    ...(codec === "av1" ? { codec: expect.stringMatching(/^av01\./) } :
      { [codec === "h264" ? "avc" : "hevc"]: { format: "annexb" } }),
  });
  expect(mock.inputs.map(x => x.timestamp)).toEqual([0, 33367, 66733, 100100]);
  expect(mock.inputs.map(x => x.keyFrame)).toEqual([true, false, true, false]);
  expect(mock.closeFrame).toHaveBeenCalledTimes(4);
  expect(mock.closeEncoder).toHaveBeenCalledTimes(1);
  expect(send.mock.calls.map(call => call[2])).toEqual([95, 96, 97, 98]);
  expect(send).toHaveBeenCalledWith(expect.any(Blob), fps, 95, "thumbnail", expect.objectContaining({ drawMs: 7 }));
  expect([...new Uint8Array(await send.mock.calls[0][0].arrayBuffer())]).toEqual(
    codec === "av1" ? [0x12, 0] : [0, 0, 0, 1, 0x65],
  );
});

it.each(["drop", "reorder", "key", "format", "error"] as const)("aborts invalid output (%s)", async fault => {
  const mock = browser(fault);
  const send = vi.fn(async () => {});
  const encoder = await openVideoExport(settings, fps, send);
  await expect((async () => {
    await encoder.push(canvas, 0);
    await encoder.finish();
  })()).rejects.toThrow(fault === "error" ? /Device lost/ : /WebCodecs/);
  encoder.close();
  expect(mock.closeFrame).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it("rejects unsupported configurations before rendering", async () => {
  browser("unsupported");
  await expect(openVideoExport(settings, fps, vi.fn())).rejects.toThrow(/WebCodecs/);
});

it("waits for in-flight uploads when rendering fails before flush", async () => {
  browser();
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  const encoder = await openVideoExport(settings, fps, () => pending);
  await encoder.push(canvas, 0);
  const closed = vi.fn();
  const closing = encoder.close().then(closed);
  await Promise.resolve();
  expect(closed).not.toHaveBeenCalled();
  complete();
  await closing;
  expect(closed).toHaveBeenCalledOnce();
});

it("bounds outstanding uploads and propagates transport failures", async () => {
  const mock = browser();
  let reject!: (reason: Error) => void;
  const send = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
  const encoder = await openVideoExport(settings, fps, send);
  const render = (async () => {
    for (let i = 0; i < 50; i++) await encoder.push(canvas, i);
    await encoder.finish();
  })();
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(mock.inputs.length).toBeLessThan(50);
  reject(Error("Upload failed"));
  await expect(render).rejects.toThrow("Upload failed");
  encoder.close();
  expect(send).toHaveBeenCalledOnce();
});
