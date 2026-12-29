import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import semver from "semver";
import { layersAt } from "../src/narration/layers";
import { expect, it } from "vitest";
import { builtins, ids, pluginApi } from "../src/plugins/catalog";
import { previewPlan } from "../server/previewPlan";
import { previewSize } from "../server/previewCodec";
import { motionSample, sampleProject } from "../src/narration/sample";
import { timeline, type Studio } from "../src/narration/timeline";
import { defaultTakeManifest } from "../src/narration/model";
import { validateScript } from "../server/scriptFormat";
import { captionNumbers } from "../src/narration/translationChecks";
import { captionPace, projectPreflight, voiceOverruns } from "../src/narration/preflight";
import { preflight } from "../plugins/ai/src/server/preflight";
import { nativeGraphics, type Encoding } from "../src/narration/delivery";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const root = "content/" + sampleProject.id;
const script = validateScript(sampleProject.id, read("content/narration/" + sampleProject.id + ".json"));
const takes: Studio["takes"] = read(root + "/takes.json");
const videos: Studio["videos"] = read(root + "/videos.json");
const tracks = Object.fromEntries(Object.entries(takes).map(([locale, lines]) =>
  [locale, timeline(script, { ...defaultTakeManifest(sampleProject.id, locale), lines }, undefined, videos)]));
const studio: Studio = { tracks, script, videos, takes, revision: "sample" };

it("reuses untouched preview segments across project revisions and invalidates local edits", () => {
  const copy = structuredClone(studio);
  const track = copy.tracks["zh-CN"];
  const plan = () => previewPlan(copy, "zh-CN");
  expect(plan().format).toBe("h264");
  copy.plugins = {enabled:[ids.formats], missing:[], signature:"formats"};
  const original = plan();
  expect(original).toMatchObject({width:1280, height:720, step:60, format:"dnxhr-lb"});
  expect(original.segments).toHaveLength(108);
  const dirty = () => plan().segments.flatMap((s,i) => s.key === original.segments[i].key ? [] : [i]);
  copy.revision = "audio edit";
  track.settings!.cacheMB = 64;
  track.settings!.exportFps = 24;
  track.settings!.cacheMode = "manual";
  expect(dirty()).toEqual([]);
  const front = copy.script.motionScenes!.front;
  if (!("kind" in front)) throw Error("Expected a project-local TSX title");
  const previous = front.code;
  front.code += "\n// Edit the shared title";
  expect(dirty()).toEqual([0,1,2,3,4,103,104,105,106,107]);
  front.code = previous;
  const title = track.video!.find(v => v.start === 0 && v.clip.lane === 1)!;
  title.hidden = true;
  expect(dirty()).toEqual([0,1,2,3,4]);
  title.hidden = false;
  expect(dirty()).toEqual([]);
  const cue = track.cues[0];
  cue.text += "!";
  expect(dirty()).toEqual(original.segments.flatMap(({first,last},i) =>
    first < cue.end * 30 && last > cue.start * 30 ? [i] : []));
  track.settings!.proxyFormat = "dnxhr-sq";
  expect(plan().format).toBe("dnxhr-sq");
  expect(dirty()).toHaveLength(108);
  copy.plugins.enabled = [];
  expect(plan().format).toBe("h264");
  expect(track.settings!.proxyFormat).toBe("dnxhr-sq");
  expect(previewSize(2160,3840,1080)).toEqual({width:1080,height:1920});
  expect(previewSize(640,360,720)).toEqual({width:640,height:360});
});

it("maps legacy Phyllotaxis reel times to independent clips and thumbnails", () => {
  const scene = "Phyllotaxis";
  for (const start of [9, 18, 153, 162, 207]) {
    const variables = { shotNumber: start / 9 + 1 };
    expect(motionSample(scene, start + 1, undefined, start)).toEqual({ seconds: 1, variables });
    expect(motionSample(scene, start + 4.5)).toEqual({ seconds: 4.5, variables });
    expect(motionSample(scene, start - .25, undefined, start)).toEqual({ seconds: -.25, variables });
    expect(motionSample(scene, start + 9.25, undefined, start)).toEqual({ seconds: 9.25, variables });
  }
  expect(motionSample(scene, 9.1, { shotNumber: 6 }, 0)).toEqual({ seconds: 9.1, variables: { shotNumber: 6 } });
  expect(motionSample(scene, 12, { shotNumber: 6 }, 9)).toEqual({ seconds: 3, variables: { shotNumber: 6 } });
  expect(motionSample("SeedTitles", 13)).toEqual({ seconds: 13, variables: {} });
});

const { stageOptions } = createRequire(import.meta.url)("../scripts/release/npm-stage.mjs");

it("selects one explicit npm channel independently of the version", () => {
  expect(stageOptions([])).toBeNull();
  for (const tag of ["latest", "beta", "alpha"]) {
    expect(stageOptions(["--stage", "--tag", tag])).toEqual({ tag, dryRun: false });
    expect(stageOptions(["--stage", "--dry-run", "--tag=" + tag])).toEqual({ tag, dryRun: true });
  }
  for (const args of [[], ["--tag", "rc"], ["--tag", "latest", "--tag", "beta"], ["--tag", "dev"]])
    expect(() => stageOptions(["--stage", ...args])).toThrow();
});

it("keeps application release versions in sync independently of the plugin API", () => {
  const lock = read("package-lock.json");
  const packages = ["package.json", "editor/package.json", "packages/scenotion-ui/package.json"].map(read);
  const version = packages[0].version;
  expect(semver.valid(version)).toBe(version);
  for (const item of [...packages, lock, lock.packages[""]]) expect(item.version).toBe(version);
  expect(pluginApi).toBe("1.0.0");
  for (const plugin of builtins) {
    expect(plugin.version, plugin.id).toBe("1.0.0");
    expect(plugin.api, plugin.id).toBe("^1.0.0");
  }
  expect(new Set(builtins.map(p => p.id)).size).toBe(16);
});

it("counts visible graphemes per second for each caption page without treating whitespace as text", () => {
  const cues = ["e\u0301 👩🏾‍🚒", "花\n盘一", "a", "Four", "", "   "].map((text, i) =>
    ({ lineId: String(i), start: i, end: i + 1, text }));
  const pace = captionPace(cues);
  expect(pace.average).toBe(2.5);
  expect(pace.fastest.map(row => [row.id, row.perSecond])).toEqual([["3", 4], ["1", 3], ["0", 2]]);
  expect(captionPace([])).toEqual({ average: null, fastest: [] });
});

it("times active picture-first speech against its shifted line rather than a different language", () => {
  const track = studio.tracks["zh-CN"];
  const clip = { ...track.clips[0], anchor: 1.5, start: 1.5, end: 3.55, muted: false };
  const budgets = new Map([[clip.id, 2]]);
  const check = (row: typeof clip) => voiceOverruns({ ...track, clips: [row] }, budgets, 60);
  expect(check(clip).first[0]).toMatchObject({ start: 1.5, limit: 3.5, extraFrames: 3 });
  expect(check({ ...clip, muted: true }).count).toBe(0);
  expect(check({ ...clip, end: 3.5 }).count).toBe(0);
  expect(check({ ...clip, workflow: "voice" }).count).toBe(0);
});

it("keeps the sample in sync across all languages", () => {
  for (const cut of preflight(studio).cuts) {
    expect(cut.readingPace.fastest).toHaveLength(3);
    expect(cut.voiceOverruns.count).toBe(0);
    expect(cut.coverOptionsKey).toBe("zh-CN");
  }
  const audit = preflight(studio);
  expect(script.settings).toMatchObject({ width: sampleProject.width, height: sampleProject.height,
    fps: sampleProject.fps, exportFps: sampleProject.exportFps, quality: 0.5,
    proxy: 720, proxyFormat: "dnxhr-lb", cacheMode: "auto" });
  expect(audit.planned).toBe(216);
  for (const [i, clip] of script.video!.entries()) if (clip.source === "Phyllotaxis")
    expect(clip).toMatchObject({ in: 0, out: 9, variables: { shotNumber: i + 1 } });
  expect(audit.cuts.map(c => c.locale)).toEqual(["zh-CN", "en-US"]);
  for (const cut of audit.cuts) {
    expect(cut).toMatchObject({ seconds: 216, lineWarnings: 0, sourceDeltaFrames: 0, storyboardDeltaFrames: 0,
      overlappingCaptions: { count: 0 }, shotOffsets: { count: 0 }, transitionLimits: { count: 0 }, numberMismatches: { count: 0 }, covers: [{ w: 3840, h: 2160 }] });
    expect(cut.captionCount).toBeGreaterThanOrEqual(24);
    for (const line of script.lines) {
      const take = takes[cut.locale][line.id].takes.find(voice => voice.active)!;
      expect(take.scriptText).toBe(line.text[cut.locale]);
      const bytes = readFileSync(root + "/" + cut.locale + "/" + take.file);
      expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
      expect(bytes.length).toBe(take.size);
    }
  }
});

it("matches the edit, shot directions and voice scripts to the bilingual story", () => {
  const story: string[][] = read(root + "/story.json");
  expect(story).toHaveLength(24);
  expect(script.storyboard?.music).toBeTruthy();
  expect(script.storyboard?.shots).toHaveLength(story.length);
  expect(script.lines).toHaveLength(story.length);
  expect(script.video!.filter(clip => !clip.lane)).toHaveLength(story.length);
  const directions = new Set<string>();
  for (const [i, [zhTitle, enTitle, zh, en]] of story.entries()) {
    const shot = script.storyboard!.shots[i];
    expect(shot).toMatchObject({ scene: zhTitle, dialogue: zh, duration: 9, marker: "auto" });
    const [title, direction] = (shot.visual ?? "").split("\n");
    expect(title).toBe(enTitle);
    expect(direction?.trim()).toBeTruthy();
    directions.add(direction);
    expect(shot.sound?.trim()).toBeTruthy();
    expect(script.lines[i].text).toEqual({ "zh-CN": zh, "en-US": en });
  }
  expect(directions.size).toBe(story.length);
});

it("ships distinct storyboard frames and the media used by the layered edit", () => {
  const images = script.storyboard!.shots.map(shot => shot.images![0].file);
  expect(new Set(images).size).toBe(24);
  for (const file of images) {
    const bytes = readFileSync(root + "/Storyboard/" + file);
    expect(file).toBe(createHash("sha256").update(bytes).digest("hex") + ".png");
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([640, 360]);
  }
  const movie = videos.find(v => v.file === script.storyboard!.shots[0].picture)!;
  expect(movie).toMatchObject({ width: 1920, height: 1080, fps: 25, duration: 20 });
  for (const { file } of videos)
    expect(readFileSync(root + "/" + file).toString("ascii", 4, 8)).toBe("ftyp");
  for (const track of Object.values(tracks)) {
    expect([track.videoCount, track.audioCount]).toEqual([3, 3]);
    const ids = (seconds: number) => layersAt(track, seconds, 30).map(layer => layer.clip.id);
    expect(ids(4)).toEqual(["view-0", "opening", "pollen-0"]);
    expect(ids(21)).toEqual(["view-2", "floret", "pollen-2"]);
    expect(ids(111)).toEqual(["view-12", "linear"]);
    expect(ids(129)).toEqual(["view-14", "root"]);
    expect(ids(140)).toEqual(["view-15"]);
    const macro = track.video!.filter(item => item.clip.source === movie.file);
    expect(macro.map(item => item.start)).toEqual([0, 18, 189]);
    for (const { clip } of macro) {
      expect(clip.out).toBeLessThanOrEqual(movie.duration);
      expect(clip.grade).toMatchObject([{ highlights: -26 }, { curves: { y: expect.any(Array) } },
        { window: { shape: "ellipse", invert: true } }]);
    }
    for (const index of [35.9, 56.1]) {
      const active = track.originals.filter(c => c.start <= index && index < c.start + (c.out-c.in)/c.speed);
      expect(active.map(c => c.lane)).toEqual([0, index < 40 ? 1 : 2]);
      expect(new Set(active.map(c => c.source)).size).toBe(2);
    }
  }
});

it("retains the managed pipeline for movies, wide gamut and HDR delivery", () => {
  const sample = tracks["zh-CN"];
  const track = { ...sample, video: sample.video!.filter(item => !item.clip.source.endsWith(".mp4")) };
  const delivery = { codec: "h264", managedOutput: { space: "srgb", range: "sdr" } } as Encoding;
  expect(nativeGraphics(track, delivery)).toBe(true);
  expect(nativeGraphics(track, { ...delivery, codec: "prores" })).toBe(false);
  expect(nativeGraphics(track, { ...delivery, managedOutput: { space: "rec2020", range: "pq" } })).toBe(false);
  expect(nativeGraphics({ ...track, settings: { ...track.settings!, management: {
    ...track.settings!.management!, gamut: "display-p3" } } }, delivery)).toBe(false);
  expect(nativeGraphics(sample, delivery)).toBe(false);
});

it("checks interleaved caption pages and treats exactly 800 ms as readable", () => {
  const track = structuredClone(studio.tracks["en-US"]);
  track.cues = [
    { lineId: "first", start: 0, end: 6, text: "one" },
    { lineId: "later", start: 7, end: 7.8, text: "four" },
    { lineId: "inside", start: 1, end: 1.3, text: "two" },
    { lineId: "inside-again", start: 2, end: 3, text: "three" },
  ];
  const state = { ...studio, tracks: { ...studio.tracks, "en-US": track } };
  const checked = preflight(state).cuts.find(cut => cut.locale === "en-US")!;
  expect(checked.overlappingCaptions.first.map(c => c.id)).toEqual(["inside", "inside-again"]);
  expect(checked.shortCaptions.first.map(c => c.id)).toEqual(["inside"]);
  expect(track.cues[1].lineId).toBe("later");
  track.captionTrackVisible = false;
  expect(preflight(state).cuts[1]).toMatchObject({ captionCount: 0, overlappingCaptions: { count: 0 } });
});

it("excludes disabled design plugins and reports differences at the chosen frame rate", () => {
  const state: Studio = {
    ...studio,
    tracks: { ...studio.tracks, "en-US": { ...studio.tracks["en-US"], pictureEnd: 215.5 } },
    plugins: { enabled: [], missing: ["example.missing"], signature: "test" },
  };
  const report = projectPreflight(state, 120);
  expect(report.planned).toBeUndefined();
  expect(report.missing).toEqual(["example.missing"]);
  expect(report.cuts[1]).toMatchObject({ covers: [], sourceDeltaFrames: -60, audioTailFrames: 60 });
  expect(report.cuts[1].storyboardDeltaFrames).toBeUndefined();
});


it("finds displaced automatic shot markers even when the whole cut is on time", () => {
  const state = structuredClone(studio);
  const cut = state.tracks["en-US"];
  const shot = state.script.storyboard!.shots[5];
  const picture = cut.video![5];
  picture.start += .25;
  const result = projectPreflight(state, 120);
  expect(result.cuts[0].shotOffsets.count).toBe(0);
  expect(result.cuts[1].storyboardDeltaFrames).toBe(0);
  expect(result.cuts[1].shotOffsets).toEqual({ count: 1, first: [
    { id: shot.id, start: 45, nearest: 45.25, clip: picture.clip.id, deltaFrames: 30 },
  ] });
  shot.marker = 45;
  expect(projectPreflight(state).cuts[1].shotOffsets.count).toBe(0);
  shot.marker = "auto";
  state.plugins = { enabled: [], missing: [], signature: "" };
  expect(projectPreflight(state).cuts[1].shotOffsets.count).toBe(0);
});

it("understands locale delimiters and digit scripts without rounding long numbers", () => {
  const numbers = captionNumbers("en-US")("−1,200.50 and 999999999999999999");
  expect(numbers).toEqual(["-1200.5", "999999999999999999"]);
  expect(captionNumbers("fr-FR")("999999999999999999 et -1 200,5")).toEqual(numbers);
  expect(captionNumbers("zh-CN")("０３．５０ 米")).toEqual(["3.5"]);
  expect(captionNumbers("ar-EG")("١٬٢٣٤٫٥")).toEqual(["1234.5"]);
  expect(captionNumbers("hi-IN")("१२,३४,५६७")).toEqual(["1234567"]);
  expect(captionNumbers("en")("5–7  5-7  -0.0")).toEqual(["0", "5", "5", "7", "7"]);
});

it("checks numbers on visible translations, ignoring order and spelled-out text", () => {
  const state = structuredClone(studio);
  const originals = state.tracks["zh-CN"].clips;
  const target = state.tracks["en-US"].clips;
  originals[0].text = "３４ 或 ５５";
  target[0].text = "55 or 34";
  originals[1].text = "120 帧";
  target[1].text = "one hundred and twenty frames";
  expect(projectPreflight(state).cuts[1].numberMismatches.count).toBe(0);
  target[0].text = "55 or 35";
  expect(projectPreflight(state).cuts[1].numberMismatches).toEqual({ count: 1, first: [
    { id: target[0].id, start: target[0].captionStart, source: ["34", "55"], target: ["35", "55"] },
  ] });
  state.tracks["en-US"].captionTrackVisible = false;
  expect(projectPreflight(state).cuts[1].numberMismatches.count).toBe(0);
  state.tracks["en-US"].captionTrackVisible = true;
  state.plugins = { enabled: [], missing: [], signature: "" };
  expect(projectPreflight(state).cuts[1].numberMismatches.count).toBe(0);
});
