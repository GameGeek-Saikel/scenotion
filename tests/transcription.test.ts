import { describe, expect, it } from "vitest";
import { compareTranscript } from "../src/narration/transcription";

describe("transcript review", () => {
  const compare = (a: string, b: string, locale = "en-US") => compareTranscript(a, b, locale);

  it("isolates misheard words without treating case, line breaks and punctuation as speech", () => {
    const review = compare("Which curve does your eye follow first?", "which curd does your IE\nfollow first");
    expect(review).toEqual({ changes: [
      { original: "curve", candidate: "curd" }, { original: "eye", candidate: "IE" },
    ], numbersChanged: false, truncated: false });
    expect(compare("向日葵，开花了！", "向日葵开花了", "zh-CN").changes).toEqual([]);
    expect(compare("IŞIK", "ışık", "tr-TR").changes).toEqual([]);
  });

  it("compares numbers in speech order, normalizing local digits and decimal separators", () => {
    expect(compare("From 13 to 21", "From 21 to 13").numbersChanged).toBe(true);
    expect(compare("从 １３ 到 ２１", "从 13 到 21", "zh-CN").numbersChanged).toBe(false);
    expect(compare("1 234,5 points", "1234,50 points", "fr-FR").numbersChanged).toBe(false);
    expect(compare("降到 −2", "降到 2", "zh-CN").numbersChanged).toBe(true);
    expect(compare("8 points", "eight points").numbersChanged).toBe(true);
  });

  it("distinguishes insertions and omissions and preserves the raw text of each change", () => {
    expect(compare("this is it", "this really is it").changes).toEqual([{ original: "", candidate: "really" }]);
    expect(compare("this is it", "this it").changes).toEqual([{ original: "is", candidate: "" }]);
    expect(compare("go right, then stop", "go home").changes).toEqual([
      { original: "right, then stop", candidate: "home" },
    ]);
    expect(compare("", "").changes).toEqual([]);
  });

  it("bounds comparison memory and feedback when nothing lines up", () => {
    const review = compare("apple ".repeat(3000), "pear ".repeat(3000));
    expect(review.truncated).toBe(true);
    expect(review.changes).toHaveLength(1);
    expect(review.changes[0].original.length).toBeLessThanOrEqual(120);
    const many = compare("x one ".repeat(20), "y one ".repeat(20));
    expect(many.truncated).toBe(true);
    expect(many.changes).toHaveLength(8);
  });
});
