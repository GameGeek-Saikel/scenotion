import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
});
try {
  const { ffmpeg, encoderBinary, checkNvencDriver } = await server.ssrLoadModule("/server/media.ts");
  const { nativeInset, overlayFilter } = await server.ssrLoadModule("/server/nativeOverlay.ts");
  await checkNvencDriver();
  const binaries = new Set([ffmpeg, encoderBinary(["-c:v", "h264_nvenc"])]);
  const width = 384, height = 288, frames = 3;
  const bytes = width * height * 6;
  const input = Buffer.alloc(bytes * frames);
  // Exercise all 16 bits of every channel. An 8-bit intermediate would lose the low byte.
  let seed = 1;
  for (let i = 0; i < input.length; i += 2) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    input.writeUInt16BE(seed >>> 16, i);
  }
  for (const [factor, opacity, moving] of [
    [2, 100], [4, 100], [6, 100], [8, 100], [4, 75], [2, 100, true], [4, 75, true], [6, 25, true],
  ]) {
    const positions = moving ? [[12, 3], [0, 12], [9, 0]]
      : Array.from({ length: frames }, () => [width / 8, -height / 8]);
    const keys = axis => positions.map((value, time) => ({
      time, value: value[axis] * 100 / (axis ? height : width), ease: "linear",
    }));
    const inset = nativeInset({ transform: { zoom: 100 / factor, x: 12.5, y: -12.5, opacity },
      ...(moving && { keys: { x: keys(0), y: keys(1) } }) },
      { width, height, filter: "bilinear" }, { start: 0, end: frames, seconds: n => n });
    assert.equal(inset.factor, factor);
    const expected = Buffer.from(input);
    for (let f = 0; f < frames; f++) {
      for (let y = 0; y < inset.height; y++) for (let x = 0; x < inset.width; x++) {
        const sx = x * factor + factor / 2 - 1;
        const sy = y * factor + factor / 2 - 1;
        const left = (width - inset.width) / 2 + positions[f][0];
        const topY = (height - inset.height) / 2 + positions[f][1];
        const target = f * bytes + ((topY + y) * width + left + x) * 6;
        for (let channel = 0; channel < 6; channel += 2) {
          const source = f * bytes + (sy * width + sx) * 6 + channel;
          const top = input.readUInt16BE(source) + input.readUInt16BE(source + 6);
          const bottom = input.readUInt16BE(source + width * 6) + input.readUInt16BE(source + width * 6 + 6);
          const average = Math.round((top + bottom) / 4);
          const original = input.readUInt16BE(target + channel);
          const globalAlpha = Math.round(opacity * 255 / 100) / 255;
          expected.writeUInt16BE(Math.round(original + (average - original) * globalAlpha), target + channel);
        }
      }
    }
    for (const binary of binaries) {
      const actual = execFileSync(binary, [
        "-nostdin", "-v", "error", "-xerror", "-filter_threads", "2", "-f", "rawvideo", "-pixel_format", "rgb48be",
        "-video_size", width + "x" + height, "-i", "pipe:0", "-vf", overlayFilter(inset, "pip"),
        "-pix_fmt", "rgb48be", "-f", "rawvideo", "pipe:1",
      ], { input, windowsHide: true, timeout: 30000, maxBuffer: input.length * 2 });
      assert.equal(actual.length, expected.length);
      let peak = 0;
      for (let i = 0; i < actual.length; i += 2)
        peak = Math.max(peak, Math.abs(expected.readUInt16BE(i) - actual.readUInt16BE(i)));
      assert.ok(peak <= (opacity === 100 ? 0 : 1), JSON.stringify({ factor, opacity, moving, binary, peak }));
    }
  }
  console.log("Verified RGB48 background, scaling, movement and alpha with", binaries.size, "FFmpeg binaries.");
} finally {
  await server.close();
}
