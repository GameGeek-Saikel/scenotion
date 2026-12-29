import { sampleProject } from "../src/narration/sample.ts";
import { installTutorialMedia, sampleDirectory, sampleScript, tutorialAsset } from "./tutorialVoices.ts";
import { audioTrackAt, VOICE_LANE } from "../src/narration/lanes.ts";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { pluginCatalog, planFor } from "./plugins.ts";
import { fitsClip, regionMedia } from "../src/narration/localizedMedia.ts";
import { motionOwner, bundledMotions, provider, ids, pluginSignature, type Plan } from "../src/plugins/catalog.ts";
import { pluginStatus, protectContributions, requirePlugins } from "./pluginPolicy.ts";
import { cutFor } from "../src/narration/languageCuts.ts";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { presetSchema } from "./audioSettings.ts";
import { z } from "zod";
import {
  localeFolder,
  videoLanguages,
  defaultTakeManifest,
  type NarrationLocale,
  type NarrationScript,
  type TakeManifest,
  type TrackKind,
} from "../src/narration/model.ts";
import { timeline, type Studio } from "../src/narration/timeline.ts";
import { mixdown, type MixPrefix } from "./mixdown.ts";
import { inspectAssets, mediaProbe } from "./mediaProbe.ts";
import { read, atomicJson, HttpError } from "./files.ts";
import { migrateStoryboard, validateScript } from "./scriptFormat.ts";
import { imageFile } from "./storyImages.ts";
import { coverFiles, coverMotions } from "../src/narration/cover.ts";
import { projectMotion, projectMotionNames } from "../src/motion/project.ts";
import { videoLanguage } from "./videoLanguage.ts";
import {
  managed,
  projectExports,
  projectFolder,
  assets,
  loadDocument,
  registry,
  updateDocument,
  projectChanges,
  type Document,
} from "./projectFiles.ts";
export { atomicJson, HttpError, validateScript };
const dataRoot = process.env.SCENOTION_DATA_DIR || process.cwd();
export const voiceRoot = () => path.resolve(dataRoot, "voiceover");
export function mediaRoot(id: string) {
  return managed(id) ? path.join(projectFolder(id), "Media") : path.join(voiceRoot(), id);
}
// Keep edits from the development URL separate from the bundled tutorial.
const tutorial = (id: string) => id === sampleProject.id && process.env.SCENOTION_EMPTY_SAMPLE !== "1";
const scriptPath = (id: string) => tutorial(id)
  ? path.join(mediaRoot(id), "script.json")
  : path.resolve(dataRoot, "content/narration", id + ".json");
const manifestPath = (id: string, locale: NarrationLocale) =>
  path.join(voiceRoot(), id, localeFolder(locale), "manifest.json");

export async function mediaLanguages(project: string) {
  const directories = await fs.readdir(mediaRoot(project), { withFileTypes: true }).catch(() => []);
  return directories.flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const tag = videoLanguage(entry.name.replace(/^locale-(con|prn|aux|nul)$/i, "$1"));
    return tag ? [tag] : [];
  });
}

function scriptLanguages(script: NarrationScript) {
  return [
    ...videoLanguages(script.settings),
    ...Object.keys(script.languageCuts ?? {}),
    ...Object.keys(script.settings?.workflows ?? {}),
    ...(script.video ?? []).flatMap(clip => Object.keys(clip.graphic?.text ?? {})),
    ...script.lines.flatMap((line) => Object.keys(line.binding ?? {})),
  ];
}

export async function presets(value?: unknown) {
  const file = path.join(voiceRoot(), "mixer-presets.json");
  const list = z.array(presetSchema).parse(await read(file, []));
  if (value !== undefined) {
    const p = presetSchema.safeParse(value);
    if (!p.success) throw new HttpError(400, "Invalid preset");
    const index = list.findIndex((i) => i.name === p.data.name && i.type === p.data.type);
    if (index >= 0) list[index] = p.data;
    else list.push(p.data);
    await atomicJson(file, list);
  }
  return list;
}

function effective(doc: Document): NarrationScript {
  const { codecs, cacheMB } = registry.preferences;
  const script = doc.script;
  return script.settings
    ? { ...script, settings: { ...script.settings, codecs, cacheMB } }
    : script;
}
export async function loadScript(project: string) {
  if (managed(project)) return effective(await loadDocument(project));
  const script = validateScript(
    project,
    migrateStoryboard(await read(scriptPath(project), null)) ?? (tutorial(project)
      ? await read(sampleScript, null)
      : { version: 1, project, lines: [] }),
  );
  if (script.implicitScenes && project === "footage") {
    const asset = await read<Studio["footage"]>(footagePath, undefined);
    if (asset) script.video!.unshift({ id: "legacy", source: asset.file, in: 0, out: asset.duration, speed: 1 });
    delete script.implicitScenes;
  }
  return script;
}

/** Check media and motion references for editor saves and automation previews. */
export async function validateEdit(state: Studio, input: unknown) {
  const project = state.script.project;
  const script = validateScript(project, input);
  const lutIds = (s: NarrationScript) => {
    const ids = new Set(s.recentLuts?.map(look => look.cube));
    const groups = [s.timelineGrade, ...pictures(s).map(c => c.grade), ...(s.gradeStills ?? []).map(g => g.nodes)];
    for (const group of groups)
      for (const n of group ?? []) if (n.look?.preset === "custom") ids.add(n.look.cube);
    return ids;
  };
  const existingLuts = lutIds(state.script);
  for (const id of lutIds(script)) {
    if (existingLuts.has(id)) continue;
    const file = path.join(mediaRoot(project), "luts", id + ".rgb");
    if (!(await fs.lstat(file).catch(() => null))?.isFile()) throw new HttpError(400, "Missing LUT");
  }
  const existing = coverFiles(state.script);
  const stills = new Set(state.script.gradeStills?.map(still => still.file));
  for (const { file } of script.gradeStills ?? []) {
    if (!stills.has(file)) await imageFile(mediaRoot(project), file, "Stills");
    stills.add(file);
  }
  for (const file of coverFiles(script)) {
    if (!existing.has(file)) await imageFile(mediaRoot(project), file, "Covers");
  }
  const media = new Map(state.videos.map(v => [v.file, v]));
  function checkReference(file: string | undefined, audio: boolean) {
    if (!file) return;
    const asset = media.get(file);
    if (!asset || (audio ? !asset.audio : asset.audioOnly))
      throw new HttpError(400, "Invalid storyboard media: " + file);
  }
  checkReference(script.storyboard?.soundtrack, true);
  // Preserve offline references when opening a partial backup. Only check new attachments.
  const images = new Set(state.script.storyboard?.shots.flatMap(s => s.images?.map(i => i.file) ?? []));
  for (const shot of script.storyboard?.shots ?? []) {
    for (const { file } of shot.images ?? []) {
      if (images.has(file)) continue;
      await imageFile(mediaRoot(project), file, "Storyboard");
      images.add(file);
    }
    checkReference(shot.picture, false);
    checkReference(shot.audio, true);
  }
  for (const { clip, file } of regionMedia(script)) {
    if (!clip.source.endsWith(".mp4") && !("start" in clip) || !fitsClip(clip, media.get(file)))
      throw new HttpError(400, "Invalid regional media: " + file);
  }
  const motions = new Set(await motionSources(project, script));
  const previousMotions = coverMotions(state.script);
  for (const name of coverMotions(script))
    if (!previousMotions.has(name) && !motions.has(name)) throw new HttpError(400, "Missing motion: " + name);
  for (const clip of pictures(state.script))
    if (motionOwner(clip.source) || projectMotion(clip.source, script)) motions.add(clip.source);
  for (const item of [script, ...Object.values(script.languageCuts ?? {})]
    .flatMap(cut => [...(cut.video ?? []), ...(cut.originals ?? [])])) {
    if (!/\.(mp4|m4a)$/.test(item.source)) {
      if (!("graphic" in item && item.graphic) && !motions.has(item.source))
        throw new HttpError(400, "Missing motion: " + item.source);
      continue;
    }
    if (!fitsClip(item, media.get(item.source)))
      throw new HttpError(400, "Missing media or out of range: " + item.source);
  }
  return script;
}

function pictures(script: NarrationScript) {
  return [script, ...Object.values(script.languageCuts ?? {})].flatMap(cut => cut.video ?? []);
}

export async function checkScript(project: string, value: unknown, manifest?: TakeManifest) {
  const before = await loadScript(project);
  const after = validateScript(project, value);
  const plan = planFor(await pluginCatalog(project));
  protectContributions(plan, before, after);
  for (const [id, scene] of Object.entries(after.motionScenes ?? {})) {
    if (!("kind" in scene) || isDeepStrictEqual(scene, before.motionScenes?.[id])) continue;
    const { compileNative } = await import("./nativeCompiler.ts");
    const result = await compileNative(scene);
    if (Array.isArray(result)) throw new HttpError(400, id + " " + JSON.stringify(result));
  }
  if (manifest) protectRecording(plan, before, manifest.locale);
  if (!isDeepStrictEqual(before.trackLocks, after.trackLocks))
    throw new HttpError(423, "Track locks can only be changed from the timeline.");
  const artwork = new Map(pictures(before).filter(c => c.graphic).map(c => [c.id, c.graphic]));
  for (const clip of pictures(after)) {
    if (artwork.has(clip.id) && !isDeepStrictEqual(artwork.get(clip.id), clip.graphic))
      throw new HttpError(423, "Imported title content is read-only.");
  }
  if (hasTrackLocks(before)) {
    const stored = managed(project)
      ? Object.keys((await loadDocument(project)).takes)
      : await mediaLanguages(project);
    const languages = new Set([
      ...scriptLanguages(before), ...scriptLanguages(after), ...stored,
      ...(manifest ? [manifest.locale] : []),
    ]);
    const manifests = await Promise.all(
      [...languages].map((locale) => loadManifest(project, locale)),
    );
    for (const previous of manifests) {
      assertTracksUnchanged(
        before,
        after,
        previous,
        manifest?.locale === previous.locale ? manifest : previous,
      );
    }
  }
  return after;
}

export async function saveScript(project: string, value: unknown, manifest?: TakeManifest) {
  const after = await checkScript(project, value, manifest);
  if (managed(project)) {
    if (after.settings) {
      delete after.settings.codecs;
      delete after.settings.cacheMB;
    }
    const takes = manifest && {
      ...(await loadDocument(project)).takes,
      [manifest.locale]: manifest.lines,
    };
    return updateDocument(project, { script: after, ...(takes && { takes }) });
  }
  const file = scriptPath(project);
  const original = await read<NarrationScript | null>(file, null);
  if (migrateStoryboard(original) !== original)
    await fs.copyFile(file, file + ".storyboard-" + Date.now() + ".bak", fs.constants.COPYFILE_EXCL);
  await atomicJson(file, after);
  if (manifest) await atomicJson(manifestPath(project, manifest.locale), manifest);
  projectChanges.emit("saved", project, original ?? undefined, after);
}

let tutorialMedia: ReturnType<typeof installTutorialMedia> | undefined;

export async function loadManifest(project: string, locale: NarrationLocale) {
  if (managed(project))
    return {
      ...defaultTakeManifest(project, locale),
      lines: (await loadDocument(project)).takes[locale] ?? {},
    };
  const fallback = defaultTakeManifest(project, locale);
  if (tutorial(project)) {
    tutorialMedia ??= installTutorialMedia(mediaRoot(project), true);
    fallback.lines = (await tutorialMedia)[locale] ?? {};
  }
  const data = await read(manifestPath(project, locale), fallback);
  if (data.project !== project || data.locale !== locale || !data.lines)
    throw new Error("Invalid manifest");
  return data;
}

function hasTrackLocks(script: NarrationScript) {
  const locks = script.trackLocks;
  return locks?.audio?.length || locks?.video?.length || locks?.caption;
}

function assertTracksUnchanged(
  before: NarrationScript,
  after: NarrationScript,
  oldTake: TakeManifest,
  newTake: TakeManifest,
) {
  const locks = before.trackLocks!;
  const prev = timeline(before, oldTake);
  const next = timeline(after, newTake);
  const same = (left: unknown, right: unknown) => {
    if (!isDeepStrictEqual(left, right))
      throw new HttpError(423, "The edit would change a locked track.");
  };
  const video = (s: NarrationScript, track: Studio["tracks"][NarrationLocale], lane: number) => {
    const items = track.video?.filter((item) => (item.clip.lane ?? 0) === lane);
    const ids = new Set(items?.map((item) => item.clip.id));
    return [
      lane < track.videoCount,
      cutFor(s, track.locale).transitions?.filter(c => c.kind === "video" && ids.has(c.left)) ?? [],
      s.videoTracks?.[lane] ?? {},
      items?.map(item => projectMotion(item.clip.source, s)),
      track.clocks[lane],
      lane ? (items ?? []) : items,
      track.originals
        .filter((item) => item.videoId && ids.has(item.videoId))
        .map((item) => item.id),
    ];
  };
  const audio = (
    s: NarrationScript,
    track: Studio["tracks"][NarrationLocale],
    manifest: TakeManifest,
    lane: number,
  ) => [
    lane === VOICE_LANE ? track.narration : lane < track.audioCount,
    cutFor(s, track.locale).transitions?.filter(c => lane === VOICE_LANE ? c.kind === "voice" :
      c.kind === "audio" && track.originals.some(a => a.id === c.left && a.lane === lane)) ?? [],
    audioTrackAt(s, lane) ?? {},
    track.originals.filter((item) => item.lane === lane),
    track.clips
      .filter((clip) => clip.lane === lane && (clip.take || manifest.lines[clip.id]))
      .map((clip) => [
        clip.id,
        clip.start,
        clip.end,
        clip.scale,
        clip.muted,
        clip.take?.id,
        manifest.lines[clip.id],
      ]),
  ];
  for (const lane of locks.video ?? []) same(video(before, prev, lane), video(after, next, lane));
  for (const lane of locks.audio ?? [])
    same(audio(before, prev, oldTake, lane), audio(after, next, newTake, lane));
  if (locks.caption) {
    const caption = (s: NarrationScript, track: Studio["tracks"][NarrationLocale]) => [
      track.captions,
      track.captionTrackVisible,
      track.cues,
      track.clips
        .filter((clip) => clip.text || clip.take || clip.link)
        .map((clip) => [clip.id, clip.text, clip.captionStart, clip.captionEnd, clip.link]),
      s.lines
        .filter(
          (line) =>
            line.style || line.styles?.[track.locale] || line.binding?.[track.locale] || line.text[track.locale] !== undefined,
        )
        .map((line) => [
          line.id,
          line.styles?.[track.locale] ?? line.style,
          line.binding?.[track.locale],
          line.text[track.locale],
          line.translationStatus?.[track.locale],
        ]),
    ];
    same(caption(before, prev), caption(after, next));
  }
}

function protectRecording(plan: Plan, script: NarrationScript, locale: string) {
  const source = script.settings?.sourceLanguage ?? videoLanguages(script.settings)[0];
  if (!provider(plan, "video") && locale !== source) requirePlugins([ids.video], 423);
}

export async function saveManifest(data: TakeManifest) {
  const script = await loadScript(data.project);
  const plan = planFor(await pluginCatalog(data.project));
  protectRecording(plan, script, data.locale);
  if (hasTrackLocks(script))
    assertTracksUnchanged(script, script, await loadManifest(data.project, data.locale), data);
  if (managed(data.project)) {
    const doc = await loadDocument(data.project);
    return updateDocument(data.project, { takes: { ...doc.takes, [data.locale]: data.lines } });
  }
  await atomicJson(manifestPath(data.project, data.locale), data);
  projectChanges.emit("saved", data.project);
}

export async function setTrackLock(
  script: NarrationScript,
  kind: TrackKind,
  lane: number,
  locked: boolean,
) {
  const locks = { ...script.trackLocks };
  if (kind === "audio" || kind === "video") {
    const lanes = new Set(locks[kind]);
    if (locked) lanes.add(lane);
    else lanes.delete(lane);
    if (lanes.size) locks[kind] = [...lanes].sort((a, b) => a - b);
    else delete locks[kind];
  } else if (locked) locks[kind] = true;
  else delete locks[kind];
  const next = { ...script };
  if (Object.keys(locks).length) next.trackLocks = locks;
  else delete next.trackLocks;
  if (managed(script.project)) {
    const doc = await loadDocument(script.project);
    return updateDocument(script.project, { script: { ...next, settings: doc.script.settings } });
  }
  await atomicJson(scriptPath(script.project), next);
}
export const footagePath = path.join(voiceRoot(), "footage/source.json");
export const libraryPath = (project: string) => path.join(voiceRoot(), project, "videos.json");
export async function loadLibrary(project: string) {
  if (managed(project)) return assets(projectFolder(project), await loadDocument(project));
  const saved = await read<Studio["videos"] | null>(libraryPath(project), null);
  return saved ?? (tutorial(project) ? await read<Studio["videos"]>(path.join(sampleDirectory, "videos.json"), []) : []);
}
export async function saveLibrary(project: string, videos: Studio["videos"]) {
  if (managed(project)) return updateDocument(project, {}, videos);
  await atomicJson(libraryPath(project), videos);
  projectChanges.emit("saved", project);
}

export async function motionSources(project: string, script?: NarrationScript) {
  const { active } = planFor(await pluginCatalog(project));
  const motions = active.flatMap(p => p.motions ?? []);
  const local = projectMotionNames(script ?? await loadScript(project), id => active.some(p => p.id === id));
  if (managed(project)) project = (await loadDocument(project)).entry;
  const files = async (folder: string, prefix = "") => {
    const names = await fs.readdir(folder).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    return names
      .filter((name) => name.endsWith(".tsx") && (prefix || name !== "Footage.tsx"))
      .map((name) => prefix + name.slice(0, -4));
  };
  return [
    ...local,
    ...(await files(path.resolve("src/motions", project), "local/")),
    ...(await files("src/scenes")).filter(name => !bundledMotions.includes(name)),
    ...motions,
  ];
}

export function originalFile(id: string, asset: Studio["videos"][number]) {
  if (asset.collected && managed(id))
    return path.join(projectFolder(id), "Originals", asset.collected);
  if (asset.originalPath && registry.grants[id + "/" + asset.file] === asset.originalPath)
    return asset.originalPath;
}
export function mediaFile(id: string, asset: Studio["videos"][number]) {
  if (managed(id) && asset.direct) {
    const source = originalFile(id, asset);
    if (!source) throw new HttpError(404, "Relink this source first.");
    return source;
  }
  if (tutorial(id) && tutorialAsset.test(asset.file)) {
    const bundled = path.resolve(sampleDirectory, asset.file);
    if (existsSync(bundled)) return bundled;
  }
  return path.join(mediaRoot(id), asset.file);
}
export function resolveMedia(state: Studio) {
  return (file: string) => {
    const asset = state.videos.find((item) => item.file === file);
    if (!asset) throw new HttpError(404, "Missing asset");
    return mediaFile(state.script.project, asset);
  };
}
const mediaInfo = mediaProbe();
export async function studio(project: string): Promise<Studio> {
  const doc = managed(project) ? await loadDocument(project) : undefined;
  const [script, library, stored] = await Promise.all([
    doc ? effective(doc) : loadScript(project),
    doc ? assets(projectFolder(project), doc) : loadLibrary(project),
    doc ? Object.keys(doc.takes) : mediaLanguages(project),
  ]);
  const languages = [...new Set([...scriptLanguages(script), ...stored])];
  const manifests = doc
    ? languages.map((locale) => ({
        ...defaultTakeManifest(project, locale),
        lines: doc.takes[locale] ?? {},
      }))
    : await Promise.all(languages.map((locale) => loadManifest(project, locale)));
  const footage =
    project === "footage" ? await read<Studio["footage"]>(footagePath, undefined) : undefined;
  const takes = Object.fromEntries(manifests.map((m) => [m.locale, m.lines])) as Studio["takes"];
  // Legacy projects keep their extracted audio in the take manifest.
  const videos: Studio["videos"] = footage
    ? [{ ...footage, name: "", audio: false }, ...library]
    : library;
  const plan = planFor(await pluginCatalog(project, doc));
  const colorEnabled = plan.active.some(p => p.id === ids.color);
  // Older libraries may lack frame rates or color tags. Probe once without rewriting the user's library.
  await inspectAssets(videos, async asset => {
    if (doc && asset.originalPath) {
      const original = originalFile(project, asset);
      asset.offline = !original || !(await fs.stat(original).catch(() => null))?.isFile();
    }
    const needsColor = colorEnabled && !asset.colorTags && !asset.primaries && !asset.transfer;
    if ((asset.fps && !needsColor) || asset.audioOnly || !/^take-[a-f0-9-]{36}\.mp4$/.test(asset.file)) return;
    if (asset.offline) return;
    const pathToMedia = mediaFile(project, asset);
    const info = await mediaInfo(pathToMedia);
    if (info) {
      if (needsColor) {
        asset.primaries = info.primaries;
        asset.transfer = info.transfer;
        asset.colorMatrix = info.colorMatrix;
        asset.colorTags = [info.primaries,info.transfer,info.colorMatrix].filter(Boolean).join(" / ") || undefined;
      }
      asset.fps ??= info.fps;
      asset.width ??= info.width;
      asset.height ??= info.height;
    }
  });
  const playback =
    footage && !script.video
      ? {
          ...script,
          video: [{ id: "legacy", source: footage.file, in: 0, out: footage.duration, speed: 1 }],
        }
      : script;
  const signature = pluginSignature(plan);
  const plugins = { ...pluginStatus(plan, script), signature };
  const revision = createHash("sha256")
    .update(JSON.stringify({ script, takes, videos, plugins }))
    .digest("hex");
  const state: Studio = {
    ...(doc && {
      library: {
        name: doc.name,
        entry: doc.entry,
        folder: projectFolder(project),
        exportFolder: projectExports(project),
      },
      delivery: doc.delivery && { ...doc.delivery, ...doc.deliveryUi },
    }),
    script,
    takes,
    plugins,
    revision,
    footage,
    videos,
    tracks: Object.fromEntries(
      manifests.map((m) => [m.locale, timeline(playback, m, undefined, videos, plan.active.flatMap(p => p.transitions ?? []))]),
    ) as Studio["tracks"],
  };
  projectChanges.emit("loaded", project, revision);
  return state;
}

export async function mix(state: Studio, locale: NarrationLocale, individual = false, prefix?: MixPrefix) {
  if (!individual) requirePlugins(state.plugins?.transitionPlugins
    ?.filter(t => t.kind === "audio" && t.language === locale).map(t => t.id) ?? []);
  const plan = planFor(await pluginCatalog(state.script.project));
  if (state.plugins && state.plugins.signature !== pluginSignature(plan)) throw new HttpError(409, "Plugin configuration changed");
  return mixdown(
    path.join(mediaRoot(state.script.project), localeFolder(locale)),
    state.tracks[locale],
    resolveMedia(state),
    provider(plan, "audio"),
    prefix,
  );
}
