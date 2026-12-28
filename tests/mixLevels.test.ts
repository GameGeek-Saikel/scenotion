import { expect, it } from "vitest";
import { compareLevels, readLevels } from "../server/mixLevels";
import { loudnessTrace } from "../server/loudnessTrace";

it("returns program loudness and true peak separately from the loudness range", () => {
  const result = readLevels("Integrated loudness:\n I: -15.6 LUFS\n LRA: 3.1 LU\nTrue peak:\n Peak: -2.3 dBFS");
  expect(result).toEqual({ integratedLUFS: -15.6, truePeakDb: -2.3 });
  expect(readLevels("I: -70.0 LUFS\n Peak: -inf dBFS")).toEqual({ integratedLUFS: null, truePeakDb: null });
  expect(readLevels("video only")).toEqual({ integratedLUFS: null, truePeakDb: null });
});

it("keeps silent and empty language tracks out of the loudness comparison", () => {
  const rows = [
    { locale: "zh-CN", integratedLUFS: -15.6, truePeakDb: -2.3 },
    { locale: "en-US", integratedLUFS: -16, truePeakDb: -2.2 },
    { locale: "fr", integratedLUFS: null, truePeakDb: null },
  ];
  const report = compareLevels(rows, -16);
  expect(report.spreadLU).toBe(.4);
  expect(report.languages[0]).toMatchObject({ headroomDb: 2.3, deltaLU: .4 });
  expect(report.languages[2]).toMatchObject({ headroomDb: null, deltaLU: null });
  expect(compareLevels(rows.slice(1), -16).spreadLU).toBeNull();
});

it("locates the first peak across stereo channels without reading the running maximum", () => {
  const trace = loudnessTrace();
  for (const line of [
    "t: 0.0999792  TARGET:-23 LUFS M:-120.7 S:-120.7 I: -70.0 LUFS FTPK:  -inf -inf dBFS TPK: -inf -inf dBFS",
    "t: 0.199979 TARGET:-23 LUFS M:-120.7 FTPK: -20.1 -1.4 dBFS TPK: -20.1 -1.4 dBFS",
    "t: 0.399979 TARGET:-23 LUFS M: -20.1 FTPK: -4.2 -3.2 dBFS TPK: -4.2 -1.4 dBFS",
    "t: 0.499979 TARGET:-23 LUFS M: -11.0 FTPK: -1.4 -inf dBFS TPK: -1.4 -1.4 dBFS",
    "   I: -16.0 LUFS", " LRA:  5.1 LU", " Peak: -1.4 dBFS",
  ]) trace.add(line);
  expect(trace.finish()).toEqual({
    integratedLUFS: -16, truePeakDb: -1.4, loudnessRangeLU: 5.1,
    peakAt: .1, loudestAt: .1, momentaryMaxLUFS: -11,
    history: { step: .1, maxLUFS: [null, null, null, -20.1, -11] },
  });
});

it("coarsens long tracks in memory while retaining the loudest time and uncompressed peak", () => {
  const trace = loudnessTrace();
  for (let i = 1; i <= 36000; i++)
    trace.add("t: " + i / 10 + " M:" + (i === 128 ? "-6.1" : "-24") + " FTPK: " + (i === 35999 ? "0.2" : "-22") + " dBFS");
  trace.add("  I: -23.0 LUFS");
  trace.add("  Peak: 0.2 dBFS");
  const { peakAt, loudestAt, history } = trace.finish();
  expect(peakAt).toBe(3599.8);
  expect(loudestAt).toBe(12.4);
  expect(history!.maxLUFS.length).toBeLessThanOrEqual(128);
  expect(history!.step * history!.maxLUFS.length).toBeGreaterThanOrEqual(3600);
  expect(history!.maxLUFS[0]).toBe(-6.1);
});

it("omits silent charts and unknown peak positions at the end of a partial interval", () => {
  const trace = loudnessTrace();
  trace.add("t: 0.5 M:-120.7 FTPK: -inf dBFS");
  trace.add("  I: -70.0 LUFS");
  trace.add("  Peak: -inf dBFS");
  expect(trace.finish()).toMatchObject({ peakAt: null, loudestAt: null, history: undefined });
  const tail = loudnessTrace();
  tail.add("t: 0.5 M: -13.6 FTPK: -5.3 dBFS");
  tail.add("  Peak: -1.2 dBFS");
  expect(tail.finish()).toMatchObject({ truePeakDb: -1.2, peakAt: null });
  expect(readLevels("t: 0.1 I: -70.0 LUFS\nSummary:\n  I: -16.3 LUFS").integratedLUFS).toBe(-16.3);
});
