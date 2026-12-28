import { describe, expect, it } from "vitest";
import { fftTrace, rayTrace, stepAt, voxelTrace } from "../plugins/math/src/core/algorithms";
import { formulaTerms } from "../src/motion/terms";
import { motionSchema, validTex, type MotionScene } from "../src/motion/schema";
import { animateScene } from "../src/motion/animation";
import { motionRequirements, projectMotionNames } from "../src/motion/project";
import { motionFields } from "../src/narration/motionFields";
import { builtins, defaultSelection, ids, requiredForExport, resolvePlugins } from "../src/plugins/catalog";
import { protectContributions, pluginStatus } from "../server/pluginPolicy";
import { validateScript } from "../server/scriptFormat";
import { readVideo, videoTemplate } from "../src/plugins/localization";
import { localizedMedia, inheritRegionCut } from "../src/narration/localizedMedia";
import cliff from "../plugins/cliff/src/shared";
import type { NarrationScript } from "../src/narration/model";
import type { Studio } from "../src/narration/timeline";

describe("algorithm traces", () => {
  it("matches a direct complex DFT and records the permutation and butterflies", () => {
    for (const n of [1, 2, 4, 8, 16, 32, 64]) {
      const input = Array.from({ length: n }, (_, i) => [Math.sin(i / 2), i / 4] as const);
      const trace = fftTrace(input);
      expect(trace.stages).toHaveLength(Math.log2(n));
      for (const stage of trace.stages) expect(stage.butterflies).toHaveLength(n / 2);
      trace.output.forEach(([re, im], k) => {
        let real = 0, imag = 0;
        input.forEach(([a, b], j) => {
          const t = -2 * Math.PI * j * k / n;
          real += a * Math.cos(t) - b * Math.sin(t);
          imag += a * Math.sin(t) + b * Math.cos(t);
        });
        expect(re).toBeCloseTo(real, 8);
        expect(im).toBeCloseTo(imag, 8);
      });
    }
    expect(fftTrace([0, 1, 2, 3]).order).toEqual([0, 2, 1, 3]);
    expect(() => fftTrace([])).toThrow();
    expect(() => fftTrace([1, 2, 3])).toThrow();
    expect(() => fftTrace([1, NaN])).toThrow();
  });

  it("traverses the half-open grid from outside, inside and on boundaries", () => {
    const size = [3, 3, 3] as const;
    expect(voxelTrace([-1, 1, 0], [2, 0, 0], size)).toEqual([
      { cell: [0, 1, 0], enter: 1, exit: 2 }, { cell: [1, 1, 0], enter: 2, exit: 3 },
      { cell: [2, 1, 0], enter: 3, exit: 4 },
    ]);
    expect(voxelTrace([2, 2, 2], [-1, -1, -1], size).map(s => s.cell)).toEqual([[1, 1, 1], [0, 0, 0]]);
    expect(voxelTrace([3, 1, 2], [-1, 0, 0], size).map(s => s.cell[0])).toEqual([2, 1, 0]);
    expect(voxelTrace([1, 3, 2], [1, 0, 0], size)).toEqual([]);
    expect(voxelTrace([.5, .5, .5], [1, 1, 0], size)[0].exit).toBeCloseTo(Math.SQRT1_2);
    expect(() => voxelTrace([0, 0, 0], [0, 0, 0], size)).toThrow();
  });

  it("selects the closest sphere, reflects away and supports inside hits", () => {
    const objects = [{ center: [4, 0, 0] as const, radius: 1 }, { center: [0, 0, 0] as const, radius: 1 }];
    const path = rayTrace([-4, 0, 0], [3, 0, 0], objects);
    expect(path[0].hit).toEqual({ sphere: 1, distance: 3, point: [-1, 0, 0], normal: [-1, 0, 0], reflected: [-1, 0, 0] });
    expect(path[1].hit).toBeUndefined();
    expect(rayTrace([0, 0, 0], [1, 0, 0], objects, 1).map(s => s.hit?.distance)).toEqual([1, 2]);
    expect(rayTrace([-4, 0, 0], [1, 1, 0], objects)[0].hit).toBeUndefined();
    expect(stepAt([0, 1, 2], 1)).toEqual({ index: 2, step: 2, fraction: 1 });
    expect(stepAt(["a", "b"], .5)).toEqual({ index: 1, step: "b", fraction: 0 });
  });
});

const scene: MotionScene = {
  name: "Sample", duration: 4, camera: { position: [0, 0, 6] },
  objects: {
    box: { kind: "mesh", shape: "box", color: "#000000" },
    formula: { kind: "formula", lines: ["a+b", "b+a"], progress: 0 },
    note: { kind: "text", text: "说明" },
  },
  steps: {
    walk: { target: "box", at: 0, duration: 2, to: { color: "#ffffff", position: [2, 4, 6] } },
    end: { target: "box", at: 2, duration: 2, to: { position: [4, 4, 6] } },
    cut: { target: "camera", at: 1, duration: 0, to: { fov: 32 } },
  },
};
const script: NarrationScript = {
  version: 1, project: "p", lines: [], motionScenes: { sample: scene },
  video: [{ id: "clip", source: "project/sample", in: 0, out: 4, speed: 1 }],
};
describe("reusable project motions", () => {
  it("keeps LaTeX arguments intact while matching grouped terms", () => {
    expect(formulaTerms("{{\\frac{1}{2}}} + {{x^{n+1}}}")).toEqual(["\\frac{1}{2}", "+", "x^{n+1}"]);
    expect(formulaTerms("{{\\{x\\}}}{{=}}{{x}}")).toEqual(["\\{x\\}", "=", "x"]);
    expect(formulaTerms("e^{x^{2}}")).toEqual(["e^{x^{2}}"]);
    expect(validTex("{{ }}")).toBe(false);
  });
  it("samples absolute animation values regardless of seek order", () => {
    const sample = animateScene(motionSchema.parse(scene));
    const at = (t: number) => sample("box", scene.objects.box, t);
    expect(at(3).position).toEqual([3, 4, 6]);
    expect(at(1)).toMatchObject({ position: [1, 2, 3], color: "#808080" });
    expect(at(4).position).toEqual([4, 4, 6]);
    expect(at(0).position).toEqual([0, 0, 0]);
    expect(sample("camera", scene.camera!, 1).fov).toBe(32);
  });

  it("rejects invalid references, executable data, malformed formulas and conflicting animations", () => {
    expect(validateScript("p", script)).toEqual(script);
    expect(() => validateScript("p", { ...script, motionScenes: {} })).toThrow(/Missing/);
    expect(() => validateScript("p", { ...script, video: [{ ...script.video![0], out: 5 }] })).toThrow(/out of range/);
    for (const target of ["absent", "camera", "box", "formula"]) {
      const bad = { target, at: 1, duration: 1, to: { color: "#000000", rotation: [0, 1, 0] } };
      expect(motionSchema.safeParse({ ...scene, steps: { ...scene.steps, bad } }).success).toBe(false);
    }
    for (const data of [
      { kind: "text", text: "Hello", code: "alert()" }, { kind: "ray", origin: [0, 0, 0], direction: [0, 0, 0], spheres: [] },
      { kind: "matrix", values: [[1, 2], [1]] }, { kind: "fft", samples: [0, 1, 2] },
      { kind: "formula", lines: ["\\require{html}"] }, { kind: "axes", x: [1, 0], y: [0, 3], unit: 1 },
    ]) expect(motionSchema.safeParse({ ...scene, objects: { ...scene.objects, extra: data } }).success).toBe(false);
    expect(validTex("\\sum_{i=0}^{n-1}\\frac{x_i}{n}")).toBe(true);
    expect(validTex("\\href{http://example.com}{x}")).toBe(false);
    expect(validTex("{a")).toBe(false);
  });

  it("requires only the renderers used by each scene and keeps disabled definitions recoverable", () => {
    expect(builtins.find(p => p.id === ids.three)?.name).toBe("三维动效扩展");
    expect(builtins.find(p => p.id === ids.math)?.name).toBe("数学与算法动效包");
    const math = { name: "Only math", duration: 2, objects: { f: scene.objects.formula } };
    expect(motionRequirements(math)).toEqual([ids.math]);
    expect(motionRequirements({ ...math, objects: { box: scene.objects.box } })).toEqual([ids.three]);
    const plan = resolvePlugins(builtins, { ...defaultSelection, [ids.three]: false });
    const next = { ...script, motionScenes: { ...script.motionScenes, math } };
    expect(projectMotionNames(next, id => id === ids.math)).toEqual(["project/math"]);
    const status = pluginStatus(plan, next);
    expect(status.missing).toEqual([ids.three]);
    expect(requiredForExport(status.missing, "en-US", { video: false, audio: true, language: "en-US" },
      status.motionPlugins)).toEqual([]);
    expect(pluginStatus(plan, { ...next, video: [] }).missing).toEqual([]);
    expect(() => protectContributions(plan, script, next)).not.toThrow();
    expect(() => protectContributions(plan, script, { ...script, motionScenes: {} })).toThrow(ids.three);
  });

  it("translates only text, preserves overrides on cuts and leaves the original definition unchanged", () => {
    const studio = { script, videos: [], tracks: {}, takes: {}, revision: "a" } as Studio;
    expect(motionFields("project/sample", script)?.text_note).toMatchObject({ initial: "说明" });
    const template = videoTemplate(studio, "zh-CN", "en-US");
    expect(template).toContain("<clip__text_note>");
    expect(template).not.toContain("clip__color_box");
    expect(template).not.toContain("a+b");
    const { region } = readVideo(cliff(), template.replace('source: "说明"\nstatus: initial',
      'source: "说明"\ntarget: "Note"\nstatus: final'), studio, "zh-CN");
    const next: NarrationScript = { ...script, settings: {
      sourceLanguage: "zh-CN", regions: { "en-US": region }, languages: ["zh-CN", "en-US"],
      width: 640, height: 360, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear", retime: "sample",
      background: "#000000", guides: false, grid: false, quality: 1, sampleRate: 48000, channels: 2,
    } };
    inheritRegionCut(next, "clip", "right", "video");
    expect(region.variables?.right.text_note).toBe("Note");
    expect(localizedMedia(next, "en-US").video![0].variables?.text_note).toBe("Note");
    expect(scene.objects.note).toEqual({ kind: "text", text: "说明" });
  });
});
