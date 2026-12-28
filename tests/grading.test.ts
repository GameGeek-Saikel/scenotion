import { describe, expect, it } from "vitest";
import { pluginStatus, protectContributions } from "../server/pluginPolicy";
import { validateScript } from "../server/scriptFormat";
import { defaultTakeManifest, type NarrationScript } from "../src/narration/model";
import { autoColor, whiteBalance } from "../src/narration/autoColor";
import {
  curvePosition, curveTable, flatCurve, huePosition, identityCurve, isolateRange, maxNodes, maxSamples, rgbToHsl,
  sampleCenter, sampleCurve, secondaryTable, type ColorNode, type Point, type Triple,
} from "../src/narration/grading";
import { timeline } from "../src/narration/timeline";
import { splitVideo } from "../src/narration/video";
import { builtins, defaultSelection, ids, requiredForExport, resolvePlugins } from "../src/plugins/catalog";

function fixture(): NarrationScript {
  return { version: 1, project: "demo", lines: [], video: [{ id: "a", source: "Example", in: 0, out: 2, speed: 1 }] };
}

describe("color grading", () => {
  it("balances a sampled neutral patch, avoiding extreme gains and black pixels", () => {
    expect(whiteBalance([0, 0, 0])).toBeUndefined();
    expect(whiteBalance([.5, .5, .5])).toEqual({ temperature: 0, tint: 0 });
    const color: Triple = [.6, .51, .43];
    const { temperature, tint } = whiteBalance(color)!;
    const r = color[0] * (1 + temperature / 300 + tint / 800);
    const g = color[1] * (1 - tint / 400);
    const b = color[2] * (1 - temperature / 300 + tint / 800);
    expect(Math.abs(r - g)).toBeLessThan(.003);
    expect(Math.abs(b - g)).toBeLessThan(.003);
    expect(Math.abs(whiteBalance([.98, .6, .02])!.temperature)).toBe(100);
  });

  it("auto colors the input frame without sampling transparent pixels or fitting a strong subject color", () => {
    const samples = new Uint8ClampedArray([60, 56, 50, 255, 70, 64, 62, 255, 110, 95, 86, 255]);
    const result = autoColor(samples)!;
    expect(result.exposure).toBeGreaterThan(0);
    expect(result.temperature).toBeLessThan(0);
    expect(autoColor(new Uint8ClampedArray([...samples, 255, 255, 255, 0, 0, 0, 0, 255]))).toEqual(result);
    expect(autoColor(new Uint8ClampedArray([255, 0, 0, 255]))?.temperature).toBeUndefined();
    expect(autoColor(new Uint8ClampedArray([0, 0, 0, 255]))).toBeUndefined();
  });

  it("isolates a sampled range and stores all six curves with exact neutral bytes", () => {
    const x = curvePosition("hueSat", [0, 0, 1]);
    expect(x).toBe(huePosition(240));
    const { points, index } = isolateRange(flatCurve, x, true);
    expect(points).toHaveLength(5);
    expect(points[index]).toEqual([x, .5]);
    expect(isolateRange(points, x, true).points).toEqual(points);
    points[index][1] = 0;
    const bytes = secondaryTable({ hueSat: points, satLum: [[0, 0], [1, 1]] });
    expect(bytes[Math.round(x * 511) * 3 + 1]).toBe(1);
    expect(bytes.slice(0, 3)).toEqual(new Uint8Array([128, 128, 128]));
    expect(bytes.at(-1)).toBe(255);
    expect(secondaryTable({}).every(n => n === 128)).toBe(true);
    expect(curvePosition("lumSat", [1, 0, 0])).toBeCloseTo(.2126);
    expect(curvePosition("satSat", [.3, .3, .3])).toBe(0);
    expect(isolateRange(flatCurve, .01, true).points.some(([v]) => v > .9 && v < 1)).toBe(true);
  });

  it("keeps node locks, HSL sample ranges, refinements and hue seams valid", () => {
    const sample = { color: [0, 1, 0] as Triple, hue: 20, saturation: 25, lightness: 15 };
    expect(sampleCenter(sample)).toEqual([120, 100, 50]);
    const qualifier = { ...sample, softness: 15, center: [122, 70, 42] as Triple, samples: [{ ...sample, subtract: true }],
      black: 10, white: 2, blur: 2.5, denoise: 12 };
    const script = fixture();
    script.timelineGrade = [{ locked: true, qualifier, secondary: { hueHue: [[0, .3], [.5, .5], [1, .3]] } }];
    expect(validateScript(script.project, script)).toEqual(script);
    for (const node of [{ locked: "true" }, { secondary: { hueHue: [[0, 1], [1, 0]] } },
      { secondary: { hueLum: [] } }, { qualifier: { ...qualifier, white: 100 } },
      { qualifier: { ...qualifier, center: [400, -1, 0] } },
      { qualifier: { ...qualifier, samples: Array(maxSamples).fill(sample) } }])
      expect(() => validateScript(script.project, { ...script, timelineGrade: [node] })).toThrow();
  });

  it("keeps identity and bounded curves, including local extrema", () => {
    const points: Point[] = [[0, .1], [.16, .66], [.17, .72], [.6, .4], [1, 1]];
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      expect(sampleCurve(identityCurve, x)).toBeCloseTo(x, 8);
      const start = points.filter(p => p[0] <= x).length - 1;
      const a = points[start][1], b = points[start + 1]?.[1] ?? a;
      const y = sampleCurve(points, x);
      expect(y).toBeGreaterThanOrEqual(Math.min(a, b) - 1e-8);
      expect(y).toBeLessThanOrEqual(Math.max(a, b) + 1e-8);
    }
    const table = curveTable({ r: [[0, 1], [1, 0]] });
    expect([...table.slice(512, 516)]).toEqual([128, 127, 128, 128]);
    expect(rgbToHsl([0, 0, 1])).toEqual([240, 1, .5]);
    expect(rgbToHsl([.5, .5, .5])).toEqual([0, 0, .5]);
    expect(rgbToHsl([1, 0, .5])).toEqual([330, 1, .5]);
  });

  it("round trips independent clip and timeline nodes across cuts and languages", () => {
    const script = fixture();
    const grade: ColorNode[] = [{
      gain: [.2, -.04, 0, .04], exposure: 1, bands: { red: [-30, 40, 25] },
      window: { shape: "ellipse", x: 25, y: 10, width: 65, height: 75, feather: 50, invert: true },
      qualifier: { color: [1, .5, 0], hue: 20, saturation: 40, lightness: 50, softness: 25 },
      curves: { y: [[0, 0], [.5, .42], [1, 1]] },
    }, { name: "Look", look: { preset: "custom", cube: "d".repeat(64), name: "A.cube" }, mix: 40 }];
    script.timelineGrade = [{ exposure: -.5 }];
    script.video![0].grade = grade;
    script.video = splitVideo(script.video!, 1, "b")!;
    const parsed = validateScript(script.project, script);
    expect(parsed).toEqual(script);
    for (const locale of ["zh-CN", "en-US"]) {
      const track = timeline(parsed, defaultTakeManifest(script.project, locale));
      expect(track.timelineGrade).toEqual([{ exposure: -.5 }]);
      expect(track.video!.map(c => c.clip.grade)).toEqual([grade, grade]);
    }
  });

  it("rejects invalid numbers, shapes, curves, LUT references and oversized node lists", () => {
    const source = fixture();
    for (const grade of [[], Array(maxNodes + 1).fill({}), [{ exposure: NaN }], [{ lift: [0, 0, 0, -2] }],
      [{ bands: { red: [60, 101, 0] } }], [{ curves: { y: [[0, 0], [0, .5], [1, 1]] } }],
      [{ curves: { y: [[0, 0], [.5, 1]] } }], [{ look: { preset: "custom", name: "A", cube: "../a" } }],
      [{ window: { shape: "rectangle", x: 0, y: 0, width: 0, height: 1, feather: 0 } }], [{ extra: 0 }]]) {
      expect(() => validateScript(source.project, { ...source, timelineGrade: grade })).toThrow();
      expect(() => validateScript(source.project, { ...source, video: [{ ...source.video![0], grade }] })).toThrow();
    }
  });

  it("protects unavailable grades without preventing audio exports or changes to unrelated clips", () => {
    const plan = resolvePlugins(builtins, { ...defaultSelection, [ids.color]: false });
    const base = fixture();
    expect(pluginStatus(plan, base).missing).toEqual([]);
    for (const mode of ["clip", "timeline"]) {
      const script = fixture();
      if (mode === "clip") script.video![0].grade = [{ lift: [.1, 0, 0, 0] }];
      else script.timelineGrade = [{ saturation: 75 }];
      const { missing } = pluginStatus(plan, script);
      expect(missing).toEqual([ids.color]);
      expect(requiredForExport(missing, "zh-CN", { video: false, audio: true, language: "zh-CN" })).toEqual([]);
      expect(requiredForExport(missing, "zh-CN", { video: true, audio: false, language: "zh-CN" })).toEqual(missing);
      expect(() => protectContributions(plan, script, base)).toThrow(ids.color);
      expect(() => protectContributions(plan, base, script)).toThrow(ids.color);
      const next = structuredClone(script);
      next.video!.push({ ...base.video![0], id: "more" });
      expect(() => protectContributions(plan, script, next)).not.toThrow();
    }
  });
});
