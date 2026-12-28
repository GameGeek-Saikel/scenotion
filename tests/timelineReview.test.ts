import { encode } from "fast-png";
import { expect, it } from "vitest";
import { reviewFrames, screenScopes } from "../plugins/ai/src/server/timelineReview";

it("decodes each required frame once while preserving repeated and unsorted review times", () => {
  expect(reviewFrames([3, 0.01, 0, 2.999, 3], 4, 60)).toEqual({
    order: [180, 0, 0, 179, 180], frames: [0, 179, 180],
  });
  expect(reviewFrames([12 / 23.976, 1 - 1e-9], 1, 23.976).order).toEqual([12, 23]);
  expect(reviewFrames([1 - 1e-9], 1, 60).order).toEqual([59]);
});

it("rejects out-of-range samples and requests over the per-call limit", () => {
  for (const times of [[], [-1], [0, 1], [Infinity], [NaN], Array(13).fill(0)])
    expect(() => reviewFrames(times, 1, 30)).toThrow("timeline interval");
});

it.each([3, 4])("counts all display pixels and ignores alpha for %i-channel inputs", async channels => {
  const colors = [[0,0,0], [255,255,255], [255,0,0], [0,255,0], [0,0,255]];
  const data = Uint8Array.from(colors.flatMap(rgb => channels === 4 ? [...rgb,255] : rgb));
  const bytes = Buffer.from(encode({ width: 5, height: 1, data, channels }));
  const scopes = await screenScopes(bytes);
  expect(scopes).toEqual({
    meanRGB: [102,102,102], meanLuma: 102, shadowsPercent: 20, highlightsPercent: 20,
    histogram: [1,1,0,1,0,0,0,0,0,0,0,1,0,0,0,1],
  });
});
