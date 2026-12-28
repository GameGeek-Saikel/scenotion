import { fitsClip } from "../narration/localizedMedia.ts";
import { cutFor } from "../narration/languageCuts.ts";
import { enUS, zhCN } from "../i18n/scenes.generated.ts";
import type { Cliff } from "./sdk";
import type { CliffDocument, CliffEntry, CliffGroup } from "@cliff-format/core";
import type { Studio } from "../narration/timeline";
import type { Dictionary, Region } from "../narration/projectSettings";
import { videoLanguages, normalizeLanguageTag, type TranslationState } from "../narration/model.ts";
import { motionFields } from "../narration/motionFields.ts";
import { artAt, followsSource, sizeKey, translationKey } from "../narration/cover.ts";
import { storyImageId } from "../narration/storyboard.ts";
import { ids } from "./manifest.ts";

function coverEntries(studio: Studio, source: string, locale: string) {
  const { script } = studio;
  const cover = script.covers?.[source];
  if (!cover || !followsSource(script, locale) || studio.plugins && !studio.plugins.enabled.includes(ids.cover)) return [];
  const sizes = cover.split ? cover.outputs : [cover.art];
  return sizes.flatMap(size => artAt(cover, size).layers.map(l => ({
    id: translationKey(l.id, cover.split ? sizeKey(size) : undefined), layer: l,
  })));
}

type VideoPack = { locale: string; captions: Dictionary; statuses: Record<string, TranslationState>; region: Region };
function checkedTag(tag: string) {
  const locale = normalizeLanguageTag(tag);
  if (!locale || locale !== tag) throw Error("BCP 47 · " + tag);
  return locale;
}

export type TranslationValues = Record<string, string | number | boolean>;

export function translationValues(input: unknown): TranslationValues {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("CLIFF · expected a JSON object");
  const pairs = Object.entries(input);
  if (pairs.length > 128 || pairs.some(([key, value]) =>
      !key || key in Object.prototype || key.length > 160 ||
      !(typeof value === "boolean" || Number.isFinite(value) || (typeof value === "string" && value.length <= 8192))))
    throw Error("CLIFF · expected up to 128 named string, number or boolean arguments");
  return Object.fromEntries(pairs);
}

/** Resolve declared formats at import. Timeline text stays stable during playback and export. */
function targetReader(core: Cliff, doc: CliffDocument, values: TranslationValues) {
  const args = translationValues(values);
  const index = new Map(doc.groups.map(group => [group.path, group]));
  let formatter: ReturnType<Cliff["createI18n"]> | undefined;
  return (group: CliffGroup, entry: CliffEntry) => {
    if (doc.specVersion === "1.1") return entry.target?.trim() ? entry.target : undefined;
    if (entry.target === undefined) return;
    const { format } = core.resolveEntry(doc, group, entry, index);
    if (!format || format === "plain") return entry.target;
    formatter ??= core.createI18n({ locale: doc.header.targetLanguage, missing: "throw" });
    formatter.clearDiagnostics();
    const text = formatter.format(entry.target, args, { dialect: format });
    const problem = formatter.diagnostics().find(d => d.code === "icu-error" || d.severity === "error");
    if (problem) throw Error("CLIFF · " + group.path + " · " + entry.id + " · " + problem.message);
    return text;
  };
}

export function uiTemplate(core: Cliff, catalog: string, locale: string, messages?: Dictionary) {
  const doc = core.read(catalog, "editor");
  doc.specVersion = "1.2";
  doc.header.format = "mf2";
  doc.header.targetLanguage = checkedTag(locale);
  for (const group of doc.groups) for (const entry of group.entries) {
    const text = messages?.[entry.id];
    if (text !== undefined) entry.target = text;
    else delete entry.target;
    entry.status = text !== undefined ? "translated" : "initial";
  }
  return core.serialize(doc);
}

export function readUI(core: Cliff, input: Uint8Array | string, values: TranslationValues = {}) {
  const doc = core.read(input, "editor");
  const locale = checkedTag(doc.header.targetLanguage);
  if (locale === "zh-CN" || doc.header.sourceLanguage !== "en-US" ||
    doc.groups.length !== 1 || doc.groups[0].path !== "Workspace") throw Error("CLIFF · Workspace · " + locale);
  const target = targetReader(core, doc, values);
  const messages = Object.create(null) as Dictionary;
  for (const entry of doc.groups[0].entries) {
    const text = target(doc.groups[0], entry);
    if (text !== undefined) messages[entry.id] = text;
  }
  if (!Object.keys(messages).length) throw Error("CLIFF · Workspace · 0");
  return { locale, messages };
}

// Resolve all references before changing the draft. A failed import is atomic.
export function readVideo(core: Cliff, input: Uint8Array | string, studio: Studio, source: string, values: TranslationValues = {}): VideoPack {
  const doc = core.read(input, "video");
  const locale = checkedTag(doc.header.targetLanguage);
  if (locale === source || doc.header.sourceLanguage !== source) throw Error("CLIFF · " + source + " → " + locale);
  const script = cutFor(studio.script, locale);
  const video = new Map(script.video?.map(clip => [clip.id, clip]));
  const audio = new Map(script.originals?.map(clip => [clip.id, clip]));
  const lines = new Map(script.lines.map(line => [line.id, line]));
  const media = new Map(studio.videos.map(asset => [asset.file, asset]));
  const cover = new Map(coverEntries(studio, source, locale).map(({ id, layer }) => [id, layer]));
  const region: Region = {};
  const readTarget = targetReader(core, doc, values);
  const captions: Dictionary = Object.create(null);
  const statuses: Record<string, TranslationState> = Object.create(null);
  for (const group of doc.groups) {
    const kind = group.path;
    // Older video packs can still provide captions without changing the shared draft.
    if (kind === "Storyboard") continue;
    if (!["Captions", "Scenes", "Titles", "Pictures", "Sounds", "Variables", "CoverTexts", "CoverImages"].includes(kind))
      throw Error("CLIFF · " + kind);
    for (const entry of group.entries) {
      const { id, source: original } = entry;
      const target = readTarget(group, entry);
      if (target === undefined) continue;
      const invalid = () => Error("CLIFF · " + kind + " · " + id);
      if (id in Object.prototype) throw invalid();
      if (kind === "CoverTexts" || kind === "CoverImages") {
        const layer = cover.get(id);
        if (kind === "CoverTexts") {
          if (layer?.kind !== "text" || (layer.text ?? "") !== original || target.length > 8192) throw invalid();
          (region.coverTexts ??= {})[id] = target;
        } else {
          if (layer?.kind !== "image" || layer.file !== original || !storyImageId.test(target)) throw invalid();
          (region.coverImages ??= {})[id] = target;
        }
      } else if (kind === "Captions") {
        const line = lines.get(id);
        if (!line || (original !== undefined && original !== (line.text[source] ?? ""))) throw invalid();
        captions[id] = target;
        // The CLIFF provider has already validated the status tag.
        statuses[id] = entry.status as TranslationState;
      } else if (kind === "Scenes") {
        (region.scenes ??= {})[id.replace(/__/g, ".")] = target;
      } else if (kind === "Titles") {
        if (!video.get(id)?.graphic || target.length > 80) throw invalid();
        (region.titles ??= {})[id] = target;
      } else if (kind === "Variables") {
        const separator = id.lastIndexOf("__");
        const clipId = id.slice(0, separator);
        const field = id.slice(separator + 2);
        const clip = video.get(clipId);
        if (separator <= 0 || !clip || motionFields(clip.source, studio.script)?.[field]?.type !== "text") throw invalid();
        ((region.variables ??= {})[clipId] ??= {})[field] = target;
      } else {
        const sound = kind === "Sounds";
        const clip = sound ? audio.get(id) : video.get(id);
        const asset = media.get(target);
        if (!asset || asset.offline || !clip || !media.has(clip.source) || original !== clip.source) throw invalid();
        if (!fitsClip(clip, asset)) throw invalid();
        if (sound) {
          (region.sounds ??= {})[id] = target;
        } else {
          if (!target.endsWith(".mp4")) throw invalid();
          (region.pictures ??= {})[id] = target;
        }
      }
    }
  }
  if (!Object.keys(region).length && !Object.keys(captions).length) throw Error("CLIFF · 0");
  return { locale, region, captions, statuses };
}

export function videoTemplate(studio: Studio, source: string, locale: string) {
  const script = cutFor(studio.script, locale);
  const region = script.settings?.regions?.[locale];
  const rows = ["CLIFF 1.2", "namespace: scenotion", "clan: video",
    "source-language: " + source, "target-language: " + locale, "format: plain"];
  function group(name: string, items: [string, string, string?, TranslationState?][]) {
    if (!items.length) return;
    rows.push("", "[" + name + "]", "type: label");
    for (const [id, value, translated, status] of items) {
      rows.push("", "<" + id + ">", "source: " + JSON.stringify(value));
      if (translated !== undefined) rows.push("target: " + JSON.stringify(translated));
      rows.push("status: " + (translated !== undefined ? status ?? "translated" : "initial"));
    }
  }
  const clips = script.video ?? [];
  const covers = coverEntries(studio, source, locale);
  group("CoverTexts", covers.filter(c => c.layer.kind === "text").map(({ id, layer }) =>
    [id, layer.text ?? "", region?.coverTexts?.[id] ?? region?.coverTexts?.[layer.id]]));
  group("CoverImages", covers.filter(c => c.layer.kind === "image").map(({ id, layer }) =>
    [id, layer.file!, region?.coverImages?.[id] ?? region?.coverImages?.[layer.id]]));
  group("Captions", script.lines.map(line => [line.id, line.text[source] ?? "", line.text[locale], line.translationStatus?.[locale]]));
  const messages = { ...(source.startsWith("zh") ? zhCN : enUS), ...script.settings?.regions?.[source]?.scenes };
  group("Scenes", Object.entries(messages).map(([key, text]) =>
    [key.replace(/\./g, "__"), text, region?.scenes?.[key]]));
  group("Pictures", clips.filter(c => c.source.endsWith(".mp4")).map(c => [c.id, c.source, region?.pictures?.[c.id]]));
  group("Sounds", (script.originals ?? []).map(c => [c.id, c.source, region?.sounds?.[c.id]]));
  group("Titles", clips.filter(c => c.graphic).map(c =>
    [c.id, c.graphic!.text[source] ?? "", region?.titles?.[c.id] ?? c.graphic!.text[locale]]));
  group("Variables", clips.flatMap(c => Object.entries(motionFields(c.source, script) ?? {}).flatMap(([field, spec]) =>
    spec.type === "text" ? [[c.id + "__" + field, String(c.variables?.[field] ?? spec.initial),
      region?.variables?.[c.id]?.[field]] as [string, string, string?]] : [])));
  return rows.join("\n") + "\n";
}

export function mergeRegion(old: import("../narration/projectSettings").ProjectSettings, locale: string, region: Region) {
  const languages = [...new Set([...videoLanguages(old), locale])];
  const previous = old.regions?.[locale];
  const next = { ...previous };
  for (const key of ["pictures", "sounds", "titles", "scenes", "coverTexts", "coverImages"] as const)
    if (region[key]) next[key] = { ...previous?.[key], ...region[key] };
  if (region.variables) {
    next.variables = { ...previous?.variables };
    for (const [id, fields] of Object.entries(region.variables))
      next.variables[id] = { ...next.variables[id], ...fields };
  }
  return { ...old, languages, regions: { ...old.regions, [locale]: next } };
}
