import { sampleProject, type ProjectEntry } from "../src/narration/sample.ts";
import { defaultManagement } from "../src/narration/colorSpaces.ts";
import { defaultProxySettings } from "../src/narration/projectSettings.ts";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { z } from "zod";
import { pluginSettingsSchema, selectionSchema } from "./pluginPackage.ts";
import type { PluginSettings, Selection } from "../src/plugins/catalog";
import type { NarrationLocale, NarrationScript, TakeManifest } from "../src/narration/model.ts";
import { videoLanguages } from "../src/narration/model.ts";
import { videoLanguageSchema } from "./videoLanguage.ts";
import type { Checkpoint, LibraryEntry, Preferences, Reference } from "../src/narration/library";
import { allDeliveryLanguages, type Delivery } from "../src/narration/delivery.ts";
import type { VideoAsset } from "../src/narration/timeline";
import { atomicJson, HttpError, read } from "./files.ts";
import { deliverySchema, fileName } from "./delivery.ts";
import { migrateStoryboard, schema, validateScript } from "./scriptFormat.ts";

const data = process.env.SCENOTION_DATA_DIR;
const indexFile = path.resolve(data || homedir(), ".scenotion/library.json");
const version = 2;
const appVersion = JSON.parse(readFileSync(path.resolve("package.json"), "utf8")).version;
type RecordEntry = Reference & Pick<LibraryEntry, "kind" | "opened">;
type Registry = { items: RecordEntry[]; preferences: Preferences; grants: Record<string, string> };
const defaults: Preferences = {
  root: path.resolve(data || path.join(homedir(), "Videos"), "Scenotion"),
  autoMinutes: 5,
  keep: 20,
  cacheMB: 256,
  codecs: {},
};
export let registry: Registry = existsSync(indexFile)
  ? JSON.parse(readFileSync(indexFile, "utf8"))
  : { preferences: defaults, items: [], grants: {} };

export async function saveRegistry(patch: Partial<Registry>) {
  const next = { ...registry, ...patch };
  await atomicJson(indexFile, next);
  registry = next;
}
export const preferenceSchema = z.strictObject({
  root: z.string().max(4096),
  autoMinutes: z.number().int().min(0).max(1440),
  keep: z.number().int().min(1).max(200),
  cacheMB: schema.shape.settings.unwrap().shape.cacheMB.unwrap(),
  codecs: schema.shape.settings.unwrap().shape.codecs.unwrap(),
});
export const managed = (id: string) => /^p-[a-f0-9-]{36}$/.test(id);
export function record(id: string) {
  const found = registry.items.find((r) => r.id === id);
  if (!found) throw new HttpError(404, "Project unavailable. Import its folder again.");
  return found;
}
export function projectFolder(id: string) {
  const found = record(id);
  if (found.kind !== "project") throw new HttpError(400, "Expected a project");
  return found.folder;
}
export const projectExports = (id: string) => path.join(projectFolder(id), "Exports");
export const projectPath = (folder: string) => path.join(folder, "project.scenotion");
export const groupPath = (folder: string) => path.join(folder, "group.scenotion");
export const assetPath = (folder: string, key: string) =>
  path.join(folder, "Assets", key + ".json");
const uuid = z.string().uuid();
const reference = z.object({
  id: z.string().regex(/^p-[a-f0-9-]{36}$/),
  name: fileName,
  folder: z.string().max(4096),
});
export const groupSchema = z.looseObject({
  formatVersion: z.literal(1),
  id: z.string().regex(/^g-[a-f0-9-]{36}$/),
  name: fileName,
  members: z.array(reference).max(5000),
});
export type Document = {
  plugins?: Selection;
  pluginSettings?: PluginSettings;
  id: string;
  name: string;
  entry: ProjectEntry;
  formatVersion: number;
  minReaderVersion: number;
  appVersion: string;
  revision: number;
  modified: number;
  assets: string;
  script: NarrationScript;
  takes: Partial<Record<TakeManifest["locale"], TakeManifest["lines"]>>;
  delivery?: Delivery;
  deliveryUi?: Pick<Delivery, "exportMode" | "manualEncoder" | "fixedShortEdge">;
};
const take = z.looseObject({
  file: z.string().regex(/^take-[a-z0-9-]+\.(webm|wav|m4a|ogg)$/),
  id: z.string(),
  duration: z.number().positive(),
  trimStart: z.number(),
  trimEnd: z.number(),
  offset: z.number(),
  gainDb: z.number(),
  fadeIn: z.number(),
  fadeOut: z.number(),
});
const docSchema = z.looseObject({
  plugins: selectionSchema.optional(),
  pluginSettings: pluginSettingsSchema.optional(),
  id: reference.shape.id,
  name: fileName,
  entry: z.enum(["footage", sampleProject.id]),
  formatVersion: z.number().int().positive(),
  minReaderVersion: z.number().int().positive().default(2),
  appVersion: z.string(),
  revision: z.number().int().nonnegative(),
  modified: z.number(),
  assets: uuid,
  delivery: deliverySchema.optional(),
  deliveryUi: deliverySchema.pick({ exportMode: true, manualEncoder: true, fixedShortEdge: true }).optional(),
  script: z.unknown(),
  takes: z.record(
    videoLanguageSchema,
    z.record(z.string(), z.object({ takes: z.array(take) })),
  ),
});
const videoSchema = z.looseObject({
  locale: videoLanguageSchema.optional(),
  name: z.string(),
  file: z.string().regex(/^take-[a-f0-9-]{36}\.(mp4|m4a)$/),
  duration: z.number().positive(),
  audio: z.boolean(),
  originalPath: z.string().optional(),
  collected: z
    .string()
    .regex(/^[a-f0-9-]{36}\.[a-z0-9]{1,12}$/i)
    .optional(),
  streams: z.array(z.object({ duration: z.number().positive() })).optional(),
});
export async function assets(folder: string, doc: Document) {
  const list = await read<VideoAsset[] | null>(assetPath(folder, doc.assets), null);
  if (!list || !z.array(videoSchema).safeParse(list).success)
    throw new HttpError(422, "Missing or invalid asset manifest");
  return list;
}
export function checkDocument(raw: unknown, id?: string): Document {
  const header = z
    .object({ formatVersion: z.number(), minReaderVersion: z.number().optional() })
    .safeParse(raw);
  if (header.success && (header.data.minReaderVersion ?? header.data.formatVersion) > version)
    throw new HttpError(409, "This project requires a newer Scenotion. Original left unchanged.");
  const parsed = docSchema.safeParse(raw);
  if (!parsed.success)
    throw new HttpError(422, "Invalid project: " + parsed.error.issues[0].path.join("."));
  let doc = raw as Document;
  if (id && doc.id !== id) throw new HttpError(409, "Project ID mismatch");
  const input = migrateStoryboard(doc.script);
  const script = validateScript(doc.id, input);
  if (input !== doc.script) doc = { ...doc, script };
  if ("overlays" in doc.script || "overlayTrackVisible" in doc.script ||
    "overlaysVisible" in doc.script || (doc.script.trackLocks && "overlay" in doc.script.trackLocks))
    doc.script = script;
  if (doc.delivery?.language === "all" && !videoLanguages(doc.script.settings).includes("all"))
    return { ...doc, delivery: { ...doc.delivery, language: allDeliveryLanguages } };
  return doc;
}
export async function loadDocument(id: string) {
  return checkDocument(await read(projectPath(projectFolder(id)), null), id);
}
export async function createDocument(
  folder: string,
  name: string,
  initial: { sourceLanguage: NarrationLocale } | {
    seed: { script: NarrationScript; takes: Document["takes"]; videos: VideoAsset[] };
  },
) {
  const seed = "seed" in initial ? initial.seed : undefined;
  const id = "p-" + randomUUID();
  const doc: Document = {
    id,
    name,
    entry: seed ? sampleProject.id : "footage",
    formatVersion: version,
    minReaderVersion: version,
    appVersion,
    revision: 1,
    modified: Date.now(),
    assets: randomUUID(),
    script: "seed" in initial
      ? { ...initial.seed.script, project: id }
      : {
          version: 1,
          project: id,
          lines: [],
          video: [],
          settings: {
            ...defaultProxySettings,
            management: { ...defaultManagement },
            width: 1920,
            height: 1080,
            fps: 30,
            exportFps: 30,
            fit: "contain",
            filter: "bilinear",
            retime: "sample",
            background: "#000000",
            grid: false,
            guides: false,
            quality: 1,
            sampleRate: 48000,
            channels: 2,
            sourceLanguage: initial.sourceLanguage,
            languages: [initial.sourceLanguage],
            workflows: { [initial.sourceLanguage]: "script" },
          },
        },
    takes: seed?.takes ?? {},
  };
  if (doc.script.settings) {
    const { codecs, cacheMB, ...settings } = doc.script.settings;
    doc.script.settings = settings;
  }
  checkDocument(doc);
  for (const dir of ["Media", "Originals", "Cache/Proxies", "Exports", "History", "Assets"])
    await fs.mkdir(path.join(folder, dir), { recursive: true });
  await atomicJson(assetPath(folder, doc.assets), seed?.videos ?? []);
  await atomicJson(projectPath(folder), doc);
  return doc;
}

const historyFile = /^(auto-\d{1,3}|[a-f0-9-]{36})\.scenotion$/;
export async function history(folder: string) {
  const dir = path.join(folder, "History");
  const entries: Checkpoint[] = [];
  for (const file of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!historyFile.test(file)) continue;
    const item = await read<{ checkpoint?: Checkpoint }>(path.join(dir, file), {}).catch(
      () => null,
    );
    if (item?.checkpoint) entries.push({ ...item.checkpoint, file });
  }
  let automatic = 0;
  return entries
    .sort((a, b) => b.time - a.time)
    .filter((item) => item.kind !== "auto" || ++automatic <= registry.preferences.keep);
}
const lastAuto = new Map<string, number>();
export async function snapshot(folder: string, doc: Document, kind: Checkpoint["kind"], name = "") {
  let file = randomUUID() + ".scenotion";
  if (kind === "auto") {
    const { autoMinutes, keep } = registry.preferences;
    if (!autoMinutes || Date.now() - (lastAuto.get(folder) ?? 0) < autoMinutes * 60000) return;
    const list = (await history(folder)).filter((item) => item.kind === "auto");
    if (list[0] && Date.now() - list[0].time < autoMinutes * 60000) {
      lastAuto.set(folder, list[0].time);
      return;
    }
    const used = new Set(list.map((item) => item.file));
    file =
      list.length >= keep
        ? list.at(-1)!.file
        : Array.from({ length: keep }, (_, i) => "auto-" + i + ".scenotion").find(
            (name) => !used.has(name),
          )!;
  }
  await atomicJson(path.join(folder, "History", file), {
    checkpoint: { kind, name, time: Date.now() },
    document: doc,
  });
  if (kind === "auto") lastAuto.set(folder, Date.now());
  return file;
}
// Notify derived-data consumers only after the document has been published.
export const projectChanges = new EventEmitter<{
  saved: [id: string, before?: NarrationScript, after?: NarrationScript];
  loaded: [id: string, revision: string];
}>();

export async function updateDocument(id: string, patch: Partial<Document>, videos?: VideoAsset[]) {
  const folder = projectFolder(id);
  const original = await read<Document | null>(projectPath(folder), null);
  const before = checkDocument(original, id);
  if (original && original.script.storyboard !== before.script.storyboard)
    await snapshot(folder, original, "upgrade", "Storyboard");
  else await snapshot(folder, before, "auto");
  const next = {
    ...before,
    ...patch,
    id,
    modified: Date.now(),
    appVersion,
    revision: before.revision + 1,
  };
  if (videos) {
    next.assets = randomUUID();
    await atomicJson(assetPath(folder, next.assets), videos);
  }
  await atomicJson(projectPath(folder), checkDocument(next, id));
  if (videos || patch.script || patch.takes || "plugins" in patch || "pluginSettings" in patch)
    projectChanges.emit("saved", id, before.script, next.script);
}
export async function restore(id: string, file: string) {
  if (!historyFile.test(file)) throw new HttpError(400, "Invalid snapshot");
  const folder = projectFolder(id);
  const saved = await read<{ document?: Document }>(path.join(folder, "History", file), {});
  const doc = checkDocument(saved.document, id);
  await assets(folder, doc);
  const current = await loadDocument(id);
  await snapshot(folder, current, "restore");
  await updateDocument(id, {
    ...doc,
    plugins: doc.plugins,
    pluginSettings: doc.pluginSettings,
    name: current.name,
    delivery: doc.delivery,
    deliveryUi: doc.deliveryUi,
    formatVersion: Math.max(version, doc.formatVersion),
    minReaderVersion: version,
  });
}
export async function upgrade(folder: string, doc: Document) {
  if (doc.formatVersion >= version) return;
  await snapshot(folder, await read(projectPath(folder), doc), "upgrade");
  await atomicJson(projectPath(folder), {
    ...doc,
    formatVersion: version,
    minReaderVersion: version,
    appVersion,
  });
}
