import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { localeFolder, type NarrationScript } from "../src/narration/model.ts";
import type { Studio } from "../src/narration/timeline";
import { provider } from "../src/plugins/catalog.ts";
import { projectChanges } from "./projectFiles.ts";
import { mediaFile, mediaRoot, resolveMedia, studio } from "./storage.ts";
import { audioCacheNames } from "./mixdown.ts";
import { pendingMedia, proxyName, proxySettings, streamName } from "./mediaCache.ts";
import { planFor, pluginCatalog } from "./plugins.ts";
import { cacheRoot, mediaVersions, proxyRoot, retirePreviews } from "./timelineCache.ts";
import { previewPlan } from "./previewPlan.ts";
import { isRendering } from "./render.ts";

const segment = /^[a-f0-9]{64}\.(?:mp4|mov)$/;
const proxy = /^(take-[a-f0-9-]{36})-proxy-(?:540|720|1080)(?:-[a-f0-9]{16})?(?:-(?:prores-(?:proxy|lt)|dnxhr-(?:lb|sq)))?\.(?:mp4|mov)$/;
const stream = /^stream-[a-f0-9]{64}\.m4a$/;
const audio = /^(?:mix-[a-f0-9]{64}\.wav|stem-[a-f0-9]{64}\.f32(?:\.wav)?)$/;

// A source can back multiple independent clips, including translated cuts.
export function changedSources(before: NarrationScript, after: NarrationScript) {
  const changed = new Set<string>();
  const shared = new Set<string>();
  for (const language of ["", ...Object.keys(before.languageCuts ?? {})]) {
    const old = language ? before.languageCuts?.[language] : before;
    const next = language ? after.languageCuts?.[language] : after;
    const clips = new Map(next?.video?.map(clip => [clip.id, clip]));
    for (const clip of old?.video ?? []) {
      if (!clip.source.endsWith(".mp4")) continue;
      if (isDeepStrictEqual(clip, clips.get(clip.id))) shared.add(clip.source);
      else changed.add(clip.source);
    }
  }
  for (const file of shared) changed.delete(file);
  return changed;
}

async function listFiles(folder: string, directory: string) {
  // A project can be imported from another computer. Never follow a nested link out of it.
  const real = await fs.realpath(directory).catch(() => undefined);
  if (!real || real !== path.resolve(await fs.realpath(folder), path.relative(folder, directory))) return [];
  return (await fs.readdir(directory, { withFileTypes: true })).filter(e => e.isFile()).map(e => e.name);
}

type Current = () => boolean;

async function discard(directory: string, files: string[], current: Current) {
  for (let i = 0; i < files.length; i += 16) {
    if (!current()) return;
    await Promise.all(files.slice(i, i + 16).map(name => fs.unlink(path.join(directory, name)).catch(error => {
      if (error.code !== "ENOENT") throw error;
    })));
  }
}

async function cleanTimeline(state: Studio, root: string, current: Current) {
  const directory = cacheRoot(state.script.project);
  const files = (await listFiles(root, directory)).filter(name => segment.test(name));
  if (!files.length) return;
  const keep = new Set<string>();
  const languages = Object.keys(state.tracks).filter(locale => {
    const track = state.tracks[locale];
    return track.video?.length && track.settings?.proxy && track.settings.cacheMode !== "off";
  });
  if (languages.length) {
    const versions = await mediaVersions(state);
    for (const locale of languages) {
      const plan = previewPlan(state, locale, versions);
      for (const { key } of plan.segments) {
        keep.add(key + ".mp4");
        if (plan.format !== "h264") keep.add(key + ".mov");
      }
    }
  }
  await discard(directory, files.filter(name => !keep.has(name)), current);
}

async function cleanProxies(state: Studio, root: string, changed: Map<string, number>, current: Current) {
  const project = state.script.project;
  const directory = proxyRoot(project);
  const files = (await listFiles(root, directory)).filter(name => proxy.test(name) || stream.test(name));
  if (!files.length) return;
  const { height, codecs, format } = proxySettings(state);
  const keep = new Map<string, number>();
  const hasStreams = files.some(name => stream.test(name));
  for (const asset of state.videos) {
    if (asset.offline || !current()) continue;
    const source = mediaFile(project, asset);
    const stat = await fs.stat(source);
    if (height && !asset.audioOnly) {
      const base = proxyName(asset.file.slice(0, -4), height, codecs, format);
      const since = Math.max(stat.mtimeMs, changed.get(asset.file) ?? 0);
      keep.set(base + ".mp4", since);
      if (format !== "h264") keep.set(base + ".mov", since);
    }
    if (hasStreams && asset.audio) {
      for (let i = 0; i < (asset.streams?.length || 1); i++)
        keep.set(streamName(source, i, stat), 0);
    }
  }
  const stale: string[] = [];
  for (const name of files) {
    const since = keep.get(name);
    if (since === undefined || (since && (await fs.stat(path.join(directory, name))).mtimeMs < since))
      stale.push(name);
  }
  await discard(directory, stale, current);
}

async function cleanAudio(state: Studio, root: string, current: Current) {
  const project = state.script.project;
  for (const locale of Object.keys(state.tracks)) {
    const directory = path.join(mediaRoot(project), localeFolder(locale));
    const files = (await listFiles(root, directory)).filter(name => audio.test(name));
    if (!files.length) continue;
    const plan = planFor(await pluginCatalog(project));
    const keep = audioCacheNames(directory, state, locale, resolveMedia(state), provider(plan, "audio"));
    await discard(directory, files.filter(name => !keep.has(name)), current);
  }
}

type Pending = { timer?: NodeJS.Timeout; changed: Map<string, number> };

// Coalesce saves and let the previous revision's writers close before scanning.
export function watchProjectCaches() {
  const pending = new Map<string, Pending>();
  const revisions = new Map<string, string>();
  function schedule(project: string, before?: NarrationScript, after?: NarrationScript) {
    const previous = pending.get(project);
    clearTimeout(previous?.timer);
    const changed = new Map(previous?.changed);
    if (before && after) {
      const time = Date.now();
      for (const file of changedSources(before, after)) changed.set(file, time);
    }
    const work: Pending = { changed };
    pending.set(project, work);
    const latest = () => pending.get(project) === work;
    const current = () => latest() && !isRendering(project);
    async function run(attempt = 0) {
      if (!latest()) return;
      if (isRendering(project)) {
        work.timer = setTimeout(run, 1000).unref();
        return;
      }
      try {
        const state = await studio(project);
        if (!latest()) return;
        const root = state.library?.folder ?? mediaRoot(project);
        await Promise.allSettled([retirePreviews(project, state.revision), ...pendingMedia(root)]);
        if (!latest()) return;
        await cleanTimeline(state, root, current);
        await cleanProxies(state, root, changed, current);
        await cleanAudio(state, root, current);
        if (latest() && !current()) {
          work.timer = setTimeout(run, 1000).unref();
          return;
        }
        if (latest()) revisions.set(project, state.revision);
      } catch (error) {
        if (!latest()) return;
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt < 3 && (code === "EBUSY" || code === "EPERM" || code === "EACCES")) {
          work.timer = setTimeout(() => run(attempt + 1), 500 * (attempt + 1)).unref();
          return;
        }
        if (code !== "ENOENT") console.warn("[preview] Cache cleanup skipped", project, String(error));
      }
      if (latest()) pending.delete(project);
    }
    work.timer = setTimeout(run, 200).unref();
  }

  function observe(project: string, revision: string) {
    if (!pending.has(project) && revisions.get(project) !== revision) schedule(project);
  }
  projectChanges.on("saved", schedule);
  projectChanges.on("loaded", observe);
  return () => {
    projectChanges.off("saved", schedule);
    projectChanges.off("loaded", observe);
    for (const work of pending.values()) clearTimeout(work.timer);
    pending.clear();
    revisions.clear();
  };
}
