import { expect, it } from "vitest";
import { clipClock, curvePoint, keyFrame, moveCurveKeys, replaceCurve, type Clock } from "../editor/workspace/curveEdit";
import type { Keyframe } from "../src/narration/video";

const clock: Clock = {
  fps: 30, start: 4, end: 7,
  toSource: time => (time - 4) * 2 + 1,
  toOutput: time => (time - 1) / 2 + 4,
};
const keys: Keyframe[] = [1, 2, 4].map(time => ({ time, value: 50, ease: "smooth" }));

it("snaps to output frames on a retimed clip and respects its exclusive end", () => {
  expect(curvePoint(clock, "opacity", keys, -1, 6.999, 200))
    .toEqual({ value: 100, time: 6.933333, ease: "linear" });
  expect(curvePoint(clock, "opacity", keys, -1, 3, -10).time).toBe(1);
});

it("prevents crossing neighboring keys and keeps interpolation", () => {
  expect(curvePoint(clock, "zoom", keys, 1, 6, 80))
    .toEqual({ value: 80, time: 3.933333, ease: "smooth" });
  expect(curvePoint(clock, "zoom", keys, 1, 3, 80).time).toBeCloseTo(1 + 2 / 30);
});

it("moves a multi-selection in source time on a 2x clip, bounded by its neighbors", () => {
  const points: Keyframe[] = [
    { time: 1, value: 75, ease: "linear" }, { time: 2, value: 82, ease: "hold" },
    { time: 3, value: 95, ease: "smooth" }, { time: 4, value: 97, ease: "linear" },
  ];
  const selected = new Set([1, 2]);
  for (const [target, time] of [[0, 1 + 2 / 30], [10, 3 - 2 / 30], [4.75, 2.533333]]) {
    const moved = moveCurveKeys(clock, points, selected, 1, target);
    expect(moved[1].time).toBeCloseTo(time, 5);
    expect(moved[2].time - moved[1].time).toBeCloseTo(1, 6);
    expect(moved[1]).toMatchObject({ value: 82, ease: "hold" });
    expect(moved[2]).toMatchObject({ value: 95, ease: "smooth" });
    expect(moved[0]).toBe(points[0]);
    expect(moved[3]).toBe(points[3]);
  }
  expect(points[1].time).toBe(2);
});

it("moves disjoint keys together and keeps the exclusive end visible", () => {
  const selected = new Set([0, 2]);
  expect(moveCurveKeys(clock, keys, selected, 0, 3)).toBe(keys);
  const moved = moveCurveKeys(clock, keys, selected, 2, 10);
  expect(moved.map(k => k.time)).toEqual([1.933333, 2, 4.933333]);
  const last = moveCurveKeys(clock, keys, new Set([0, 1, 2]), 1, 10);
  expect(last.map(k => k.time)).toEqual([3.933333, 4.933333, 6.933333]);
});

it("preserves the last value when removing a parameter's last key", () => {
  const clip = { id: "v", source: "demo", in: 0, out: 6, speed: 1,
    keys: { x: keys, y: keys }, transform: { zoom: 150 } };
  expect(replaceCurve(clip, "x", [], 42)).toMatchObject({
    transform: { x: 42, zoom: 150 }, keys: { y: keys },
  });
  expect(replaceCurve(clip, "x", [], 42).keys!.x).toBeUndefined();
  expect(clip.keys.x).toBe(keys);
});

it("round-trips retimed source keys on a warped lane and clamps seeks to visible frames", () => {
  const clip = { id: "v", source: "demo", in: 2, out: 5, speed: 2 };
  const start = 1.01;
  const clock = clipClock(clip, start, start + 3, 30, t => t / 2, t => t * 2);
  expect(clock.toOutput(clip.in)).toBe(start);
  expect(clock.toSource(clock.toOutput(3.7))).toBeCloseTo(3.7);
  expect(keyFrame(clock, clip.in)).toBe(31);
  expect(keyFrame(clock, clip.out)).toBe(120);
});
