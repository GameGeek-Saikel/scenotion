import { expect, it } from "vitest";
import { clipFrame, toFrame } from "../src/narration/frames";
import {
  changeMarks, clipAt, effectiveRange, markerDestination, moveEdge,
} from "../editor/workspace/timelineRange";

it("includes the visible out frame exactly once, including at fractional frame rates", () => {
  for (const fps of [24, 30, 30000 / 1001]) {
    const start = changeMarks({}, "markIn", 10, fps, 4);
    const both = changeMarks(start, "markOut", 10, fps, 4);
    expect(effectiveRange(both, 4)).toEqual({ start: 10 / fps, end: 11 / fps });
    expect(toFrame(both.end!, fps) - toFrame(both.start!, fps)).toBe(1);
  }
});

it("clips an incomplete last frame and handles a shortened or empty timeline", () => {
  const start = changeMarks({}, "markIn", 120, 30, 1.01);
  expect(effectiveRange(start, 1.01)).toEqual({ start: 1, end: 1.01 });
  expect(changeMarks(start, "markOut", 30, 30, 1.01).end).toBe(1.01);
  expect(effectiveRange(start, 1)).toBeUndefined();
  expect(effectiveRange({}, 4)).toBeUndefined();
  expect(effectiveRange({ end: 1 }, 0)).toBeUndefined();
});

it("drops a conflicting mark on direct entry and clamps a dragged edge", () => {
  const marks = { start: 1, end: 2 };
  const input = (command: Parameters<typeof changeMarks>[1], at = 0) =>
    effectiveRange(changeMarks(marks, command, at, 30, 4), 4);
  expect(input("markIn", 60)).toEqual({ start: 2, end: 4 });
  expect(input("markOut", 29)).toEqual({ start: 0, end: 1 });
  expect(input("clearOut")).toEqual({ start: 1, end: 4 });
  expect(input("clearIn")).toEqual({ start: 0, end: 2 });
  expect(input("clearRange")).toBeUndefined();
  expect(moveEdge(marks, "start", 95, 30, 4)).toEqual({ start: 59 / 30, end: 2 });
  expect(moveEdge(marks, "end", 0, 30, 4)).toEqual({ start: 1, end: 31 / 30 });
});

it("marks the top visible clip at an edit point and leaves gaps empty", () => {
  const clips = [
    { start: 0, end: 1, clip: { lane: 3 } },
    { start: 1, end: 2, clip: { lane: 1 } },
    { start: 0, end: 3, clip: { lane: 0 } },
    { start: 0, end: 4, clip: { lane: 5 }, hidden: true },
  ];
  expect(clipAt(clips, 29, 30)).toEqual({ start: 0, end: 1 });
  expect(clipAt(clips, 30, 30)).toEqual({ start: 1, end: 2 });
  expect(clipAt(clips, 90, 30)).toBeUndefined();
});

it("navigates to the nearest distinct marker without wrapping or leaving the project", () => {
  const markers = [2, { time: 1 }, 0.5, 1.4, -1, 15];
  const jump = (at: number, forward: boolean) => markerDestination(markers, at, 30, 89, forward);
  expect(jump(30, true)).toBe(42);
  expect(jump(30, false)).toBe(15);
  expect(jump(60, true)).toBeUndefined();
  expect(jump(15, false)).toBeUndefined();
});

it("keeps seeks inside clips with fractional frame boundaries", () => {
  const fps = 30000 / 1001;
  const clip = { start: 10.25 / fps, end: (20 + 1e-10) / fps };
  expect(clipFrame(clip, fps, 10)).toBe(11);
  expect(clipFrame(clip, fps, 15)).toBe(15);
  expect(clipFrame(clip, fps, 20)).toBe(19);
});
