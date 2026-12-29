import { sampleProject } from "../src/narration/sample.ts";
import { installTutorialMedia, sampleDirectory, sampleScript, tutorialAsset } from "./tutorialVoices.ts";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Catalog, LibraryEntry, Reference } from "../src/narration/library";
import {
  assets,
  checkDocument,
  createDocument,
  groupPath,
  groupSchema,
  history,
  loadDocument,
  preferenceSchema,
  projectFolder,
  projectPath,
  record,
  registry,
  restore,
  saveRegistry,
  snapshot,
  updateDocument,
  upgrade,
} from "./projectFiles.ts";
import { HttpError, read, atomicJson } from "./files.ts";
import { chosenFolder, deliverySchema, fileName } from "./delivery.ts";
import { validateScript } from "./scriptFormat.ts";
import type { VideoAsset } from "../src/narration/timeline";
import { videoLanguage } from "./videoLanguage.ts";
import { hasCoverArt, sourceLocale } from "../src/narration/cover.ts";

async function group(folder: string) {
  const result = groupSchema.safeParse(await read(groupPath(folder), null));
  if (!result.success) throw new HttpError(422, "Invalid group folder");
  return result.data;
}
export function coverPath(id: string, revision: number) {
  return path.join(projectFolder(id), "Cache", "cover-" + (revision % 2) + ".jpg");
}
export async function catalog(): Promise<Catalog> {
  const items = await Promise.all(
    registry.items.map(async (item): Promise<LibraryEntry> => {
      const { folder, id, kind } = item;
      try {
        if (kind === "group") {
          const info = await group(folder);
          if (info.id !== id) throw new Error("Group ID mismatch");
          return {
            ...item,
            name: info.name,
            members: info.members,
            modified: (await fs.stat(groupPath(folder))).mtimeMs,
          };
        }
        const doc = await loadDocument(id);
        const { width, height, fps } = doc.script.settings ?? {};
        const main = doc.script.covers?.[sourceLocale(doc.script)];
        const cover = await read<{ revision?: number }>(path.join(folder, "Cache/cover.json"), {});
        return {
          ...item,
          width,
          height,
          fps,
          name: doc.name,
          entry: doc.entry,
          modified: doc.modified,
          blank: doc.script.video?.length === 0 && !doc.script.lines.length && !(main && hasCoverArt(main)) &&
            !Object.values(doc.script.languageCuts ?? {}).some(cut => cut.video?.length || cut.originals?.length),
          cover:
            cover.revision === doc.revision && existsSync(coverPath(id, doc.revision))
              ? String(doc.revision)
              : undefined,
        };
      } catch (error) {
        return {
          ...item,
          modified: 0,
          problem: error instanceof HttpError ? error.message : "Folder unavailable",
        };
      }
    }),
  );
  return { items, preferences: registry.preferences };
}

async function register(item: Reference & { kind: "project" | "group" }) {
  const old = registry.items.find((r) => r.id === item.id);
  if (old && old.folder !== item.folder && existsSync(old.folder))
    throw new HttpError(409, "A copy with this ID is already registered.");
  await saveRegistry({ items: [...registry.items.filter((r) => r.id !== item.id), item] });
  return item;
}
// Imported folders must not redirect reads or writes outside the selected project.
async function checkProjectTree(folder: string) {
  for (const dir of ["Assets", "History", "Media", "Originals", "Cache", "Exports"]) {
    const start = path.join(folder, dir);
    if (!existsSync(start)) continue;
    const pending = [start];
    while (pending.length) {
      const current = pending.pop()!;
      if ((await fs.lstat(current)).isSymbolicLink())
        throw new HttpError(400, "Linked project directory");
      for (const entry of await fs.readdir(current, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new HttpError(400, "Linked files in project directory");
        if (entry.isDirectory()) pending.push(path.join(current, entry.name));
      }
    }
  }
}
async function importFolder(folder: string, expected?: string) {
  if (existsSync(projectPath(folder))) {
    if ((await fs.lstat(projectPath(folder))).isSymbolicLink())
      throw new HttpError(400, "Linked project file");
    await checkProjectTree(folder);
    const doc = checkDocument(await read(projectPath(folder), null), expected);
    await assets(folder, doc);
    const old = registry.items.find((item) => item.id === doc.id);
    if (old && old.folder !== folder && existsSync(old.folder))
      throw new HttpError(409, "A copy with this ID is already registered.");
    await upgrade(folder, doc);
    return register({ kind: "project", id: doc.id, name: doc.name, folder });
  }
  if (expected) throw new HttpError(404, "Project unavailable");
  const info = await group(folder);
  return register({ kind: "group", id: info.id, name: info.name, folder });
}
function nameOf(input: unknown) {
  const value = fileName.safeParse(input);
  if (!value.success) throw new HttpError(400, "Invalid name");
  return value.data;
}
async function newFolder(parent: string, name: string) {
  await fs.mkdir(parent, { recursive: true });
  const folder = path.join(parent, name);
  try {
    await fs.mkdir(folder);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST")
      throw new HttpError(409, "Folder already exists. Choose another name or location.");
    throw e;
  }
  return folder;
}

async function copyMedia(from: string, to: string) {
  if (!existsSync(from)) return;
  await fs.cp(from, to, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: async (file) =>
      !(await fs.lstat(file)).isSymbolicLink() &&
      !/^(mix-|stem-)|-proxy-|\.(part|tmp)$/.test(path.basename(file)),
  });
}
async function createTutorial(parent: string) {
  const script = validateScript(sampleProject.id, await read(sampleScript, null));
  const videos = await read<VideoAsset[]>(path.join(sampleDirectory, "videos.json"), []);
  const name = sampleProject.name;
  const folder = await newFolder(
    parent,
    existsSync(path.join(parent, name)) ? name + " " + Date.now() : name,
  );
  const target = path.join(folder, "Media");
  await fs.mkdir(target, { recursive: true });
  for (const { file } of videos) {
    if (!tutorialAsset.test(file)) throw new HttpError(400, "Invalid tutorial asset");
    await fs.copyFile(path.join(sampleDirectory, file), path.join(target, file));
  }
  const takes = await installTutorialMedia(target, false, script);
  await createDocument(folder, name, { seed: { script, videos, takes } });
  return { ...await importFolder(folder), entry: sampleProject.id };
}
async function backup(id: string, parent: string) {
  const source = projectFolder(id);
  const original = await read(projectPath(source), null);
  const doc = checkDocument(original, id);
  const relative = path.relative(await fs.realpath(source), await fs.realpath(parent));
  if (
    !relative ||
    (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))
  )
    throw new HttpError(400, "Choose a location outside the project.");
  const folder = await newFolder(parent, doc.name + "-" + Date.now());
  for (const dir of ["Media", "Originals", "Assets", "History"])
    await copyMedia(path.join(source, dir), path.join(folder, dir));
  // Keep every draft when backing up a project before its first save after migration.
  await atomicJson(projectPath(folder), original);
  return { folder };
}
export async function libraryAction(body: Record<string, unknown>) {
  const { action, preferences } = body;
  const id = String(body.id);
  const root = registry.preferences.root;
  if (action === "preferences") {
    const result = preferenceSchema.safeParse(preferences);
    if (!result.success) throw new HttpError(400, "Invalid preferences");
    if (result.data.root !== root) chosenFolder(result.data.root);
    await saveRegistry({ preferences: result.data });
    return {};
  }
  if (action === "import") return importFolder(chosenFolder(String(body.folder)));
  if (action === "tutorial") {
    const existing = body.fresh === true ? undefined : (await catalog()).items.find((item) => item.entry === sampleProject.id);
    return existing ?? createTutorial(body.folder ? chosenFolder(String(body.folder)) : root);
  }
  if (action === "new" || action === "group") {
    const sourceLanguage = action === "new" ? videoLanguage(body.sourceLanguage) : undefined;
    if (action === "new" && !sourceLanguage)
      throw new HttpError(400, "Choose a source language");
    const name = nameOf(body.name);
    const parent = body.folder && body.folder !== root ? chosenFolder(String(body.folder)) : root;
    const folder = await newFolder(parent, name);
    if (sourceLanguage)
      await createDocument(folder, name, { sourceLanguage });
    else
      await atomicJson(groupPath(folder), {
        id: "g-" + randomUUID(),
        formatVersion: 1,
        name,
        members: [],
      });
    return importFolder(folder);
  }
  const item = record(id);
  if (action === "forget") {
    await saveRegistry({ items: registry.items.filter((r) => r.id !== id) });
    return {};
  }
  if (action === "opened") {
    await saveRegistry({
      items: registry.items.map((r) => (r.id === id ? { ...r, opened: Date.now() } : r)),
    });
    return {};
  }
  if (item.kind === "group") {
    const info = await group(item.folder);
    if (info.id !== id) throw new HttpError(409, "Group mismatch");
    if (action === "resolve") {
      const failures: string[] = [];
      for (const ref of info.members) {
        if (registry.items.some((r) => r.id === ref.id)) continue;
        try {
          const folder = path.resolve(item.folder, ref.folder);
          await importFolder(folder, ref.id);
        } catch {
          failures.push(ref.name);
        }
      }
      return { failures };
    }
    if (action === "rename") info.name = nameOf(body.name);
    else if (action === "membership") {
      const memberId = String(body.member);
      info.members = info.members.filter((r) => r.id !== memberId);
      if (body.include) {
        const doc = await loadDocument(memberId);
        info.members.push({
          id: memberId,
          name: doc.name,
          folder: path.relative(item.folder, projectFolder(memberId)),
        });
      }
    } else throw new HttpError(400, "Invalid group action");
    await atomicJson(groupPath(item.folder), info);
    return {};
  }
  const doc = await loadDocument(id);
  switch (action) {
    case "rename":
      await updateDocument(id, { name: nameOf(body.name) });
      break;
    case "history":
      return history(item.folder);
    case "snapshot":
      await snapshot(item.folder, doc, "manual", nameOf(body.name));
      break;
    case "restore":
      await restore(id, String(body.file));
      break;
    case "backup":
      return backup(id, chosenFolder(String(body.folder)));
    case "delivery": {
      const options = deliverySchema.safeParse(body.options);
      if (!options.success)
        throw new HttpError(400, "Invalid delivery: " + options.error.issues[0].path.join("."));
      const key = id + "/export";
      const { folder } = options.data;
      if (folder && folder !== registry.grants[key] && folder !== doc.delivery?.folder) {
        chosenFolder(folder);
        await saveRegistry({ grants: { ...registry.grants, [key]: folder } });
      }
      // Earlier readers validate the nested delivery object strictly, but allow new document fields.
      const { exportMode, manualEncoder, fixedShortEdge, ...delivery } = options.data;
      await updateDocument(id, { delivery, deliveryUi: { exportMode, manualEncoder, fixedShortEdge } });
      break;
    }
    default:
      throw new HttpError(400, "Unknown library action");
  }
  return {};
}
