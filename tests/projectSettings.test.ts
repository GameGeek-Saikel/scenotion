import { describe, expect, it } from "vitest";
import { motionMap } from "../src/narration/opticalFlow";
import { defaultProxySettings, imageSize, playbackFormat } from "../src/narration/projectSettings";

describe("project image settings", () => {
  it("defaults to 720p DNxHR LB and preserves explicit format choices", () => {
    expect(defaultProxySettings).toEqual({ proxy: 720, proxyFormat: "dnxhr-lb", cacheMode: "auto" });
    expect(playbackFormat(undefined, true)).toBe("dnxhr-lb");
    expect(playbackFormat("prores-proxy", true)).toBe("prores-proxy");
    expect(playbackFormat("h264", true)).toBe("h264");
    expect(playbackFormat("dnxhr-lb", false)).toBe("h264");
  });

  it("fits, fills, or stretches a square source on a wide canvas", () => {
    expect(imageSize(640, 360, 100, 100)).toEqual({ width: 360, height: 360 });
    expect(imageSize(640, 360, 100, 100, "cover")).toEqual({ width: 640, height: 640 });
    expect(imageSize(640, 360, 100, 100, "stretch")).toEqual({ width: 640, height: 360 });
  });

  it("estimates opposite motion for the two directions between frames", () => {
    const w = 80,
      h = 48;
    const pattern = (offset: number) =>
      Float32Array.from({ length: w * h }, (_, i) => {
        const x = (i % w) - offset,
          y = Math.floor(i / w);
        return (
          100 + 40 * Math.sin(0.4 * x) + 30 * Math.cos(0.6 * y) + 25 * Math.sin(0.45 * (x + y))
        );
      });
    const a = pattern(0),
      b = pattern(2);
    expect(motionMap(a, a, w, h).every((value) => value === 128)).toBe(true);
    const flow = motionMap(a, b, w, h);
    const mean = (channel: number) => {
      let sum = 0;
      for (let y = 12; y < 36; y++)
        for (let x = 20; x < 60; x++) sum += (flow[4 * (y * w + x) + channel] - 128) / 4;
      return sum / (24 * 40);
    };
    expect(mean(0)).toBeCloseTo(2, 0);
    expect(mean(1)).toBeCloseTo(0, 0);
    expect(mean(2)).toBeCloseTo(-2, 0);
    expect(mean(3)).toBeCloseTo(0, 0);
  });
});
