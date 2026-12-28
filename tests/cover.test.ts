import { describe, expect, it } from "vitest";
import { editCover, coverOperation } from "../plugins/ai/src/server/cover";
import { coversSchema } from "../server/coverSchema";
import { validateDelivery } from "../server/delivery";
import { coverDefaults, coverEncoders } from "../src/narration/coverEncoding";
import { protectContributions } from "../server/pluginPolicy";
import { validateScript } from "../server/scriptFormat";
import {
  adaptArt, artAt, blankCover, coverFiles, coverFor, coverMotions, coverOutput, coverPixels, coverPresets, coverSelection, createLayer,
  editArt, followsSource, hasCoverArt, imageCrop, linkCover, localizedArt, setSplit, sizeKey,
} from "../src/narration/cover";
import type { NarrationScript } from "../src/narration/model";
import type { Studio } from "../src/narration/timeline";
import { builtins, defaultSelection, ids, resolvePlugins } from "../src/plugins/catalog";
import core from "../plugins/cliff/src/core";
import { mergeRegion, readVideo, videoTemplate } from "../src/plugins/localization";

const wide = { w: 1920, h: 1080 };
const portrait = { w: 1080, h: 1440 };
const photo = "a".repeat(64) + ".jpg";
const replacement = "b".repeat(64) + ".png";
function project(): NarrationScript {
  const c = blankCover(wide);
  c.outputs.push(portrait);
  c.art.layers.push(
    { ...createLayer("image", wide, "Photo", "photo"), file: photo },
    createLayer("text", wide, "标题", "title"),
  );
  return {
    project: "test", version: 1, lines: [], video: [], covers: { "zh-CN": c },
    settings: {
      width: 1920, height: 1080, fps: 30, exportFps: 30, fit: "contain", filter: "bilinear",
      retime: "sample", background: "#000000", guides: false, grid: false, quality: 1,
      sampleRate: 48000, channels: 2, sourceLanguage: "zh-CN", languages: ["zh-CN", "fr-FR"],
    },
  };
}
const studio = (script = project()): Studio => ({ script, revision: "1", videos: [], takes: {}, tracks: {} });
const plan = (disabled: string) => resolvePlugins(builtins, { ...defaultSelection, [disabled]: false });

describe("cover delivery", () => {
  it("scales every layout to the delivery short edge, independently of its preview size", () => {
    expect(coverPresets.map(s => sizeKey(coverPixels(s, "1080p")))).toEqual(coverPresets.map(sizeKey));
    expect(coverPresets.map(s => sizeKey(coverPixels(s, "4k")))).toEqual([
      "2160x2160", "3840x2160", "2880x2160", "2160x2880", "2160x3840",
    ]);
    expect(coverPresets.map(s => sizeKey(coverPixels(s, "8k")))).toEqual([
      "4320x4320", "7680x4320", "5760x4320", "4320x5760", "4320x7680",
    ]);
    expect(coverPixels({ w: 320, h: 180 }, "1080p")).toEqual(wide);
    expect(coverPixels({ w: 601, h: 753 }, "4k")).toEqual({ w: 2160, h: 2706 });
  });

  it("keeps previous sizes as editable custom layouts when presets change", () => {
    const source = project();
    const c = source.covers!["zh-CN"];
    const previous = [{ w: 1350, h: 1080 }, { w: 1080, h: 1350 }];
    c.outputs = previous;
    setSplit(c, true);
    editArt(c, previous[1], art => { art.layers[1].text = "Original layout"; });
    const saved = validateScript("test", source);
    expect(coverOutput(saved, "zh-CN")?.outputs).toEqual(previous);
    expect(localizedArt(saved, "zh-CN", previous[1]).layers[1].text).toBe("Original layout");
    expect(coverPresets.map(sizeKey)).toEqual(["1080x1080", "1920x1080", "1440x1080", "1080x1440", "1080x1920"]);
  });

  it("starts new covers at 1:1 and keeps the other ratios out of the export list", () => {
    const square = { w: 1080, h: 1080 };
    expect(blankCover()).toEqual({ art: { ...square, layers: [] }, outputs: [square] });
    const script = project();
    delete script.covers;
    const result = editCover(script, "zh-CN", [{ op: "add", value: { id: "title", kind: "text" } }]);
    expect(coverOutput(result, "zh-CN")?.outputs).toEqual([square]);
    expect(coverFor(result, "fr-FR")?.art.layers[0]).toMatchObject({ x: 540, y: 540 });
  });

  it("starts transparent and skips empty layouts without hiding the remaining size controls", () => {
    const script = project();
    const c = script.covers!["zh-CN"] = blankCover(wide);
    expect(c.art.background).toBeUndefined();
    expect(coverOutput(script, "zh-CN")).toBeUndefined();
    c.outputs.push(portrait);
    setSplit(c, true);
    editArt(c, portrait, art => { art.background = "#ffffff"; });
    expect(hasCoverArt(c)).toBe(false);
    expect(coverOutput(script, "zh-CN")?.outputs).toEqual([portrait]);
    const stale = { "zh-CN": { outputs: [wide] } };
    expect(coverOutput(script, "zh-CN", stale)).toBeUndefined();
    expect(coverSelection(script, "zh-CN", stale)?.outputs).toEqual([]);
  });

  it("keeps the library size intact and shares job settings only for linked covers", () => {
    const script = project();
    const options = {
      "zh-CN": { outputs: [portrait], resolution: "4k" as const, format: "webp" as const, quality: 80 },
      "fr-FR": { outputs: [wide], resolution: "8k" as const, format: "jpeg" as const, quality: 90 },
    };
    expect(coverOutput(script, "fr-FR", options)).toEqual(options["zh-CN"]);
    linkCover(script, "fr-FR", false);
    expect(coverOutput(script, "fr-FR", options)).toEqual(options["fr-FR"]);
    expect(coverOutput(script, "zh-CN")).toEqual({ outputs: [wide, portrait], resolution: "1080p", format: "png", quality: 92 });
  });

  it("keeps encoding profiles per format and uses the source profile until a language detaches", () => {
    const script = project();
    const encoding = { jpeg: { progressive: false, quality: 68 }, webp: { effort: 6, lossless: true, quality: 80 } };
    const options = {
      "zh-CN": { format: "webp" as const, quality: 59, encoding },
      "fr-FR": { format: "jpeg" as const, quality: 71 },
    };
    const linked = coverOutput(script, "fr-FR", options)!;
    expect(linked.quality).toBe(80);
    const settings = coverEncoders(linked);
    expect(settings.webp).toEqual({ effort: 6, lossless: true, quality: 80, alphaQuality: 100 });
    expect(settings.jpeg).toEqual({ quality: 68, progressive: false, subsampling: "444" });
    expect(settings.png).toEqual(coverDefaults.png);
    linkCover(script, "fr-FR", false);
    const independent = coverEncoders(coverOutput(script, "fr-FR", options)!);
    expect(independent.jpeg.quality).toBe(71);
    expect(independent.webp).toEqual(coverDefaults.webp);
    expect(coverDefaults.jpeg.quality).toBe(92);
  });

  it("accepts cover-only jobs with no footage and rejects empty, disabled or invalid outputs", () => {
    const data = studio();
    const job = {
      name: "Still", folder: "", language: "fr-FR", individual: false, scenes: [], hidden: [], muted: [],
      captions: false, video: false, container: "mp4", codec: "h264", encoder: "cpu", bitrate: 0,
      fps: 30, scale: 1, audio: false, audioCodec: "aac", audioRate: 192, sampleRate: 48000,
      channels: 2, burn: false, sidecar: "off", covers: true,
      coverOptions: { "zh-CN": { outputs: [portrait], resolution: "8k", format: "webp", quality: 80 } },
    };
    expect(validateDelivery(job, data)).toEqual(job);
    const encoded = (encoding: unknown) => validateDelivery({ ...job, coverOptions: {
      "zh-CN": { ...job.coverOptions["zh-CN"], encoding },
    } }, data);
    expect(encoded(coverDefaults).coverOptions?.["zh-CN"].encoding).toEqual(coverDefaults);
    for (const invalid of [
      { png: { compression: 10 } }, { png: { compression: 1.5 } }, { png: { quality: 50 } },
      { jpeg: { subsampling: "422" } }, { jpeg: { lossless: true } }, { webp: { effort: 7 } },
      { webp: { alphaQuality: 0 } }, { avif: { speed: 11 } }, { avif: { subsampling: "440" } },
      { jxl: { effort: 0 } }, { jxl: { decodingSpeed: 5 } }, { jxl: { lossless: 1 } }, { tiff: {} },
    ]) expect(() => encoded(invalid)).toThrow(/coverOptions/);
    expect(() => validateDelivery({ ...job, covers: false }, data)).toThrow(/one output/);
    for (const setting of [{ outputs: [wide, wide] }, { outputs: [] }, { format: "tiff" }, { quality: 101 }, { resolution: "original" }]) {
      expect(() => validateDelivery({ ...job, coverOptions: { "zh-CN": setting } }, data)).toThrow(/coverOptions/);
    }
    expect(() => validateDelivery({ ...job, coverOptions: {
      "zh-CN": { outputs: [{ w: 800, h: 200 }], resolution: "8k" },
    } }, data)).toThrow(/Cover resolution/);
    data.plugins = { enabled: [], signature: "", missing: [] };
    expect(() => validateDelivery(job, data)).toThrow(/scenotion.cover/);
    data.plugins.enabled.push(ids.cover);
    delete data.script.covers;
    expect(() => validateDelivery(job, data)).toThrow(/one output/);
  });
});

describe("cover artwork", () => {
  it("preserves the master across all preset projections and maps edits to original coordinates", () => {
    const cover = project().covers!["zh-CN"];
    const original = structuredClone(cover.art);
    for (const s of coverPresets) {
      const [a, b] = s.ratio.split(":").map(Number);
      expect(s.w * b).toBe(s.h * a);
      editArt(cover, s, art => {
        expect(art.layers[0]).toMatchObject({ w: s.w, h: s.h });
        expect(art.layers[1].w / art.layers[1].h).toBeCloseTo(original.layers[1].w / original.layers[1].h);
      });
    }
    expect(cover.art).toEqual(original);
    editArt(cover, portrait, art => { art.layers[1].x = 270; art.layers[1].text = "新标题"; });
    expect(cover.art.layers[1]).toEqual({ ...original.layers[1], x: 480, text: "新标题" });
    expect(artAt(cover, portrait).layers[1].x).toBe(270);
    editArt(cover, portrait, art => { art.layers[0].h = 1200; });
    expect(artAt(cover, portrait).layers[0]).toMatchObject({ w: 1080, h: 1200 });
    editArt(cover, portrait, art => { art.layers[0].h = portrait.h; });
    expect(artAt(cover, wide).layers[0]).toMatchObject(wide);
  });

  it("keeps separate compositions after switching modes and removing a target from the export list", () => {
    const c = project().covers!["zh-CN"];
    setSplit(c, true);
    editArt(c, portrait, a => { a.layers.pop(); });
    expect(artAt(c, wide).layers).toHaveLength(2);
    setSplit(c, false);
    c.outputs = [wide];
    expect(artAt(c, portrait).layers).toHaveLength(2);
    c.outputs.push(portrait);
    setSplit(c, true);
    expect(artAt(c, portrait).layers).toHaveLength(1);
    expect(adaptArt(c.art, wide)).not.toBe(c.art);
  });

  it("clips a selection to actual image pixels and composes successive crops", () => {
    const l = createLayer("image", { w: 100, h: 100 }, "img", "photo");
    const image = { w: 200, h: 100 };
    const all = { x: 0, y: 0, w: 1, h: 1 };
    expect(imageCrop(l, image, all)).toEqual({ ...all, x: .25, w: .5 });
    l.crop = imageCrop(l, image, all);
    expect(imageCrop(l, image, { ...all, w: .5 })).toEqual({ ...all, x: .25, w: .25 });
    l.fit = "contain";
    delete l.crop;
    expect(imageCrop(l, image, { ...all, h: .2 })).toBeUndefined();
    expect(imageCrop(l, image, { ...all, h: .5 })).toEqual({ ...all, h: .5 });
  });

  it("stores shared text and image overrides, snapshots a detached language and restores it on demand", () => {
    const script = project(), source = script.covers!["zh-CN"];
    expect(coverFor(script, "fr-FR")).toBe(source);
    setSplit(source, true);
    script.settings!.regions = { "fr-FR": {
      coverTexts: { title: "Titre", "1080x1440__title": "Portrait" }, coverImages: { photo: replacement },
    } };
    expect(localizedArt(script, "fr-FR", portrait).layers[1].text).toBe("Portrait");
    expect(localizedArt(script, "fr-FR", wide).layers[0].file).toBe(replacement);
    expect(coverFiles(script)).toEqual(new Set([photo, replacement]));
    linkCover(script, "fr-FR", false);
    const own = coverFor(script, "fr-FR")!;
    expect(own.art.layers[1].text).toBe("Titre");
    expect(artAt(own, portrait).layers[1].text).toBe("Portrait");
    editArt(own, portrait, a => { a.layers[1].text = "Autonome"; });
    linkCover(script, "fr-FR", true);
    expect(followsSource(script, "fr-FR")).toBe(true);
    expect(localizedArt(script, "fr-FR", portrait).layers[1].text).toBe("Portrait");
    linkCover(script, "fr-FR", false);
    expect(localizedArt(script, "fr-FR", portrait).layers[1].text).toBe("Autonome");
    expect(localizedArt(script, "zh-CN", portrait).layers[1].text).toBe("标题");
    expect(() => linkCover(script, "zh-CN", true)).toThrow();
  });

  it("round-trips split CLIFF translations and rejects stale sources and bad image IDs", () => {
    const data = studio();
    const c = data.script.covers!["zh-CN"];
    setSplit(c, true);
    const template = videoTemplate(data, "zh-CN", "fr-FR");
    expect(core().validate(template)).toEqual([]);
    const translated = template.replace('source: "标题"', 'source: "标题"\ntarget: "Titre"')
      .replace('source: "' + photo + '"', 'source: "' + photo + '"\ntarget: "' + replacement + '"');
    const read = (pack: string) => readVideo(core(), pack, data, "zh-CN");
    const pack = read(translated);
    data.script.settings = mergeRegion(data.script.settings!, pack.locale, pack.region);
    expect(localizedArt(data.script, "fr-FR", wide).layers[1].text).toBe("Titre");
    expect(localizedArt(data.script, "fr-FR", portrait).layers[1].text).toBe("标题");
    expect(() => read(translated.replace(replacement, "../logo.png"))).toThrow(/CoverImages/);
    editArt(c, wide, a => { a.layers[1].text = "变更"; });
    expect(() => read(translated)).toThrow(/CoverTexts/);
    linkCover(data.script, "fr-FR", false);
    expect(videoTemplate(data, "zh-CN", "fr-FR")).not.toMatch(/CoverTexts|CoverImages/);
  });

  it("checks layer IDs, groups, attachments, dimensions and output uniqueness before saving", () => {
    const script = project();
    expect(validateScript("test", script).covers).toEqual(script.covers);
    const c = script.covers!["zh-CN"];
    const valid = () => coversSchema.safeParse(script.covers).success;
    c.art.layers[1].parent = "photo";
    expect(valid()).toBe(false);
    delete c.art.layers[1].parent;
    c.art.layers[0].file = "../bad.png";
    expect(valid()).toBe(false);
    c.art.layers[0].file = photo;
    c.art.layers.push({ ...c.art.layers[1] });
    expect(valid()).toBe(false);
    c.art.layers.pop();
    c.outputs.push(wide);
    expect(valid()).toBe(false);
    c.outputs.pop();
    c.variants = { [sizeKey(portrait)]: c.art };
    expect(valid()).toBe(false);
    delete c.variants;
    c.outputs.push({ w: 8192, h: 8192 });
    expect(valid()).toBe(false);
  });

  it("protects disabled contributions without blocking unrelated edits", () => {
    const script = project(), other = structuredClone(script);
    const image = other.covers!["zh-CN"];
    image.format = "avif";
    expect(() => protectContributions(plan(ids.formats), script, other)).toThrow(/scenotion.formats/);
    expect(() => protectContributions(plan(ids.cover), script, other)).toThrow(/scenotion.cover/);
    expect(() => protectContributions(plan(ids.formats), other, structuredClone(other))).not.toThrow();
    image.format = "png";
    expect(() => protectContributions(plan(ids.formats), script, other)).not.toThrow();
    linkCover(other, "fr-FR", false);
    expect(() => protectContributions(plan(ids.video), script, other)).toThrow(/scenotion.video/);
  });

  it("applies MCP batches atomically with locale, scene and group lock rules", () => {
    const script = project();
    const update = coverOperation.parse({ op: "update", id: "title", value: { text: "Titre" } });
    const linked = editCover(script, "fr-FR", [update]);
    expect(localizedArt(linked, "fr-FR", wide).layers[1].text).toBe("Titre");
    expect(script.settings!.regions).toBeUndefined();
    expect(() => editCover(linked, "fr-FR", [{ op: "remove", id: "photo" }])).toThrow(/Detach/);
    const result = editCover(linked, "fr-FR", [
      { op: "link", follow: false },
      { op: "configure", outputs: [portrait, wide], split: true },
      { op: "add", value: { id: "group", kind: "group" } },
      { op: "update", id: "title", value: { parent: "group" } },
      { op: "update", id: "group", value: { locked: true } },
      { op: "add", value: { id: "motion", kind: "motion", code: "local/Intro", time: 1.2 } },
    ]);
    expect(coverMotions(result)).toEqual(new Set(["local/Intro"]));
    expect(() => editCover(result, "fr-FR", [{ op: "remove", id: "title" }])).toThrow(/Locked/);
    expect(coverFor(result, "zh-CN")!.split).toBeUndefined();
    expect(coversSchema.safeParse(result.covers).success).toBe(true);
  });
});
