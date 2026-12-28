import { expect, it } from "vitest";
import { chapterStarts, chapterIntervals, chapterMetadata, chapterContainer } from "../src/narration/chapters";
import type { NarrationScript } from "../src/narration/model";

const script: NarrationScript = {
  version: 2,
  project: "demo",
  lines: [],
  markers: [1, { time: 2, name: "Part A", notes: "never publish" }, { time: 2.0001, name: "Part B" },
    { time: 3, notes: "internal" }, { time: 0, name: " Opening  " }],
  storyboard: { shots: [
    { id: "a", scene: "Start", duration: 3, marker: "auto", dialogue: "private" },
    { id: "b", scene: "Pinned", duration: 3, marker: 7, visual: "not a title" },
    { id: "c", scene: "Auto", duration: 3, marker: "auto" },
    { id: "d", scene: "Not marked", duration: 3 },
  ] },
};

it("uses only named entries and merges markers at the same millisecond", () => {
  expect(chapterStarts(script, "markers")).toEqual([
    { time: 0, title: "Opening" }, { time: 2, title: "Part A · Part B" },
  ]);
  expect(chapterStarts(script, "storyboard")).toEqual([
    { time: 0, title: "Start" }, { time: 6, title: "Auto" }, { time: 7, title: "Pinned" },
  ]);
  expect(chapterContainer("mp4")).toBe(true);
  expect(chapterContainer("gif")).toBe(false);
});

it("uses the chapter active at the in point and excludes the out point", () => {
  const chapters = chapterStarts(script, "storyboard");
  expect(chapterIntervals(chapters, 5.5, 1.5)).toEqual([
    { from: 0, to: 500, title: "Start" }, { from: 500, to: 1500, title: "Auto" },
  ]);
  expect(chapterIntervals(chapters, 7, 1.001)).toEqual([{ from: 0, to: 1001, title: "Pinned" }]);
  expect(chapterIntervals(chapters.slice(1), 5, 2)).toEqual([
    { from: 0, to: 1000, title: "" }, { from: 1000, to: 2000, title: "Auto" },
  ]);
  expect(chapterIntervals(chapters.slice(1), 0, 5)).toEqual([]);
});

it("keeps punctuation and newlines inside a title inert in FFmetadata", () => {
  const starts = chapterStarts(script, [{ time: 0, title: "A=#1;B\\C\n[CHAPTER]\nSTART=0" }]);
  expect(chapterMetadata(chapterIntervals(starts, 0, 1))).toBe(
    ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1000\ntitle=A\\=\\#1\\;B\\\\C [CHAPTER] START\\=0\n",
  );
});
