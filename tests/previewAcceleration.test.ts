import { segmentCuts } from "../server/segmentWriter";
import { renderWorkers } from "../server/previewAcceleration";
import { expect, it } from "vitest";
import type { VideoDevice } from "../src/narration/codecs";
import { cacheArguments, previewBackends, selectDevices } from "../server/previewAcceleration";
import { PixelPacker } from "../src/narration/pixelDelta";
import { PixelUnpacker } from "../server/pixelDelta";

const devices: VideoDevice[] = [
  { id: "cpu", name: "CPU", encode: ["h264"], decode: ["h264"] },
  { id: "first", name: "Decoder", encode: [], decode: ["h264"] },
  { id: "second", name: "Encoder", encode: ["h264"], decode: ["hevc"] },
];

it("uses only permitted H.264 devices and keeps explicit CPU preferences", () => {
  expect(selectDevices(devices)).toMatchObject({ decode: devices[1], encode: devices[2], automatic: true });
  expect(selectDevices(devices, { gpus: ["first"] })).toEqual({
    decode: devices[1],
    encode: undefined,
    automatic: false,
  });
  expect(selectDevices(devices, { gpus: [] })).toEqual({ decode: undefined, encode: undefined, automatic: false });
  expect(selectDevices(devices, { proxyEncoder: "cpu", previewDecoder: "cpu" })).toEqual({
    decode: undefined,
    encode: undefined,
    automatic: false,
  });
  expect(selectDevices(devices, { proxyEncoder: "missing" }).encode).toBeUndefined();
});

it("does not probe or use a GPU when the hardware plugin is disabled", async () => {
  const backends = await previewBackends(false, { proxyEncoder: "hardware" }, "prores-lt", 1920 * 1080);
  expect(backends).toEqual([{ transport: "rgba", decoder: "cpu", encoder: "libx264", workers: 1 }]);
  expect(cacheArguments(backends[0], 1920, 1080, 30).output).toContain("libx264");
});

it("remuxes WebCodecs samples without a second encode and retains fractional fps", () => {
  const settings = cacheArguments(
    { transport: "avc", encoder: "WebCodecs AVC", decoder: "cpu", workers: 1 },
    1280,
    720,
    29.97,
  );
  expect(settings.input).toContain("29.97");
  expect(settings.output).toEqual(["-c:v", "copy"]);
});

it("reconstructs packed 4:2:2 pairs across sparse changes and noncontiguous segments", () => {
  const width = 320,
    height = 180;
  const packer = new PixelPacker();
  const unpacker = new PixelUnpacker({ width: width / 2, height });
  const data = new Uint8Array(width * height * 2);
  for (const frame of [0, 1, 2, 120, 121]) {
    data[frame * 2] = frame;
    const packet = packer.encode(data.slice().buffer, frame);
    expect(packet.byteLength === data.length).toBe(frame === 0 || frame === 120);
    expect(unpacker.decode(Buffer.from(packet), frame).equals(Buffer.from(data))).toBe(true);
  }
});

it("counts submitted frames for wrapped playheads, gaps and a short tail", () => {
  expect(
    segmentCuts([
      { first: 120, last: 139 },
      { first: 0, last: 60 },
      { first: 600, last: 660 },
    ]),
  ).toEqual([19, 79]);
  expect(segmentCuts([{ first: 600, last: 660 }])).toEqual([]);
});

it("bounds parallel rendering by CPU, free memory, size and number of pending segments", () => {
  const backend = { transport: "yuyv422" as const, encoder: "h264_nvenc", decoder: "cpu", workers: 2 };
  const hd = 1920 * 1080;
  const ram = 8 * 1024 ** 3;
  expect(renderWorkers(backend, 108, hd, true, 12, ram)).toBe(2);
  expect(renderWorkers(backend, 1, hd, true, 12, ram)).toBe(1);
  expect(renderWorkers(backend, 108, hd, true, 12, ram / 4)).toBe(1);
  expect(renderWorkers(backend, 108, hd * 4, true, 12, ram)).toBe(1);
  expect(renderWorkers(backend, 108, hd, false, 8, ram)).toBe(1);
});
