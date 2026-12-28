import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type RequestListener } from "node:http";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

let root: string;
let library: typeof import("../server/library");
let files: typeof import("../server/projectFiles");
let storage: typeof import("../server/storage");

vi.mock("../server/delivery", async (load) => ({
  ...(await load<typeof import("../server/delivery")>()),
  chosenFolder: (folder: string) => folder,
  chooseFolder: vi.fn(),
}));

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "scenotion-library-"));
  vi.stubEnv("SCENOTION_DATA_DIR", root);
  library = await import("../server/library");
  files = await import("../server/projectFiles");
  storage = await import("../server/storage");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

const run = (action: string, fields: object) => library.libraryAction({ action, ...fields });
async function create(name: string, sourceLanguage = "zh-CN") {
  await run("new", { name, sourceLanguage });
  return files.registry.items.find((i) => i.name === name)!;
}
describe("project folders", () => {
  it("keeps references in two groups without moving the folder", async () => {
    const { id, folder } = await create("剪辑");
    for (const name of ["Series A", "Series B"]) {
      await run("group", { name });
      const group = files.registry.items.find((i) => i.name === name)!;
      await run("membership", { id: group.id, member: id, include: true });
      await run("membership", { id: group.id, member: id, include: true });
      await run("forget", { id: group.id });
      await run("import", { folder: group.folder });
    }
    await run("forget", { id });
    const g = files.registry.items.find((i) => i.kind === "group")!;
    await run("resolve", { id: g.id });
    expect(files.projectFolder(id)).toBe(folder);
    const { items } = await library.catalog();
    expect(items.filter((i) => i.members?.length === 1 && i.members[0].id === id)).toHaveLength(2);
    await expect(run("new", { name: "../escape", sourceLanguage: "zh-CN" })).rejects.toThrow();
    await expect(run("new", { name: "剪辑", sourceLanguage: "zh-CN" })).rejects.toThrow();
  });

  it("requires a source language and stores custom languages with independent workflows", async () => {
    await expect(run("new", { name: "Localized" })).rejects.toThrow("Choose a source language");
    await expect(run("new", { name: "Localized", sourceLanguage: "en_001" })).rejects.toThrow();
    const { id } = await create("Localized", "ca-ES-valencia");
    const script = await storage.loadScript(id);
    expect(script.settings).toMatchObject({
      sourceLanguage: "ca-ES-valencia",
      languages: ["ca-ES-valencia"],
    });
    await storage.saveScript(id, {
      ...script,
      settings: {
        ...script.settings!,
        languages: ["ca-ES-valencia", "es-419"],
        workflows: { "ca-ES-valencia": "voice", "es-419": "script" },
      },
      lines: [{ id: "line", scene: "scene", start: 0, end: 1, text: { "es-419": "Hola" } }],
    });
    const studio = await storage.studio(id);
    expect(Object.keys(studio.tracks)).toEqual(["ca-ES-valencia", "es-419"]);
    expect(studio.tracks["ca-ES-valencia"].clips[0].workflow).toBe("voice");
    expect(studio.tracks["es-419"].clips[0].workflow).toBe("script");
    expect(studio.tracks["es-419"].cues[0].text).toBe("Hola");
    await storage.saveScript(id, {
      ...studio.script,
      settings: { ...studio.script.settings!, languages: ["ca-ES-valencia"] },
    });
    expect((await storage.loadScript(id)).lines[0].text["es-419"]).toBe("Hola");
  });

  it("restores metadata and asset associations together and keeps a recovery point", async () => {
    const { id, folder } = await create("Save points");
    const script = await storage.loadScript(id);
    await storage.saveScript(id, {
      ...script,
      markers: [0.1],
      audioTracks: [{ name: "Dialogue" }],
    });
    await run("snapshot", { id, name: "Cut 1" });
    await storage.saveScript(id, { ...script, markers: [0.2] });
    await storage.saveLibrary(id, [
      {
        file: "take-00000000-1111-2222-3333-444444444444.mp4",
        duration: 1,
        name: "A",
        audio: false,
      },
    ]);
    const [named] = (await files.history(folder)).filter((i) => i.kind === "manual");
    await run("restore", { id, file: named.file });
    const current = await storage.studio(id);
    expect(current.script.markers).toEqual([0.1]);
    expect(current.script.audioTracks?.[0].name).toBe("Dialogue");
    expect(current.videos).toEqual([]);
    expect((await files.history(folder)).some((i) => i.kind === "restore")).toBe(true);
    expect((await files.loadDocument(id)).script.settings?.cacheMB).toBeUndefined();
    const dest = path.join(root, "migration");
    await fs.mkdir(dest);
    await run("backup", { id, folder: dest });
    const copy = path.join(dest, (await fs.readdir(dest))[0]);
    await run("forget", { id });
    await run("import", { folder: copy });
    const restored = await storage.studio(id);
    expect(restored.script.markers).toEqual([0.1]);
    expect(restored.library?.exportFolder).toBe(path.join(copy, "Exports"));
    expect((await files.history(copy)).some((i) => i.kind === "manual")).toBe(true);
  });

  it("backs up multilingual storyboard fields once, before saving the shared draft", async () => {
    const { id, folder } = await create("共用分镜", "en-US");
    const doc = await files.loadDocument(id);
    const file = files.projectPath(folder);
    const storyboard = { draft: { "zh-CN": "开场", "en-US": "Start" },
      shots: [{ id: "a", duration: 2, dialogue: { "en-US": "Hello", "zh-CN": "你好" } }] };
    const old = JSON.stringify({ ...doc, script: { ...doc.script, storyboard } });
    await fs.writeFile(file, old);
    const script = await storage.loadScript(id);
    expect(script.storyboard).toEqual({ draft: "Start", shots: [{ id: "a", duration: 2, dialogue: "Hello" }] });
    expect(await fs.readFile(file, "utf8")).toBe(old);
    const dest = path.join(root, "storyboard-backup");
    await fs.mkdir(dest);
    await run("backup", { id, folder: dest });
    const copy = files.projectPath(path.join(dest, (await fs.readdir(dest))[0]));
    expect(JSON.parse(await fs.readFile(copy, "utf8")).script.storyboard).toEqual(storyboard);
    await files.updateDocument(id, { script });
    await files.updateDocument(id, { name: "共用分镜 2" });
    const upgrades = (await files.history(folder)).filter(item => item.kind === "upgrade");
    expect(upgrades).toHaveLength(1);
    const saved = JSON.parse(await fs.readFile(path.join(folder, "History", upgrades[0].file), "utf8"));
    expect(saved.document.script.storyboard).toEqual(storyboard);
    expect(JSON.parse(await fs.readFile(file, "utf8")).script.storyboard).toEqual(script.storyboard);
  });

  it("backs up old formats and refuses incompatible future formats without rewriting them", async () => {
    const { id, folder } = await create("Versioned");
    const doc = await files.loadDocument(id);
    const file = files.projectPath(folder);
    await fs.writeFile(file, JSON.stringify({ ...doc, formatVersion: 1, minReaderVersion: 1 }));
    await run("import", { folder });
    expect((await files.loadDocument(id)).formatVersion).toBe(2);
    expect((await files.history(folder))[0].kind).toBe("upgrade");
    const future = JSON.stringify({ ...doc, formatVersion: 5, minReaderVersion: 4 });
    await fs.writeFile(file, future);
    await expect(run("import", { folder })).rejects.toThrow("newer");
    expect(await fs.readFile(file, "utf8")).toBe(future);
    await fs.writeFile(file, JSON.stringify({ ...doc, formatVersion: 3, extra: "future" }));
    await run("rename", { id, name: "Updated" });
    expect(JSON.parse(await fs.readFile(file, "utf8")).extra).toBe("future");
  });
});

it("starts export browsing in the project unless a chosen destination is authorized", async () => {
  const { pickerStart } = await import("../server/delivery");
  const { id, folder } = await create("Export destination");
  const destination = files.projectExports(id);
  const custom = path.join(root, "Custom");
  expect(destination).toBe(path.join(folder, "Exports"));
  expect(pickerStart("", destination, custom)).toBe(destination);
  expect(pickerStart(custom, destination)).toBe(destination);
  expect(pickerStart(custom, destination, custom)).toBe(custom);
});

it("links, relinks and collects actual media without changing the original", async () => {
  const { narrationPlugin } = await import("../server/narration");
  const { chooseFolder } = await import("../server/delivery");
  const { ffmpeg } = await import("../server/media");
  const { id, folder } = await create("Links");
  const source = path.join(root, "source.mp4");
  const moved = path.join(root, "moved.mp4");
  execFileSync(ffmpeg, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:size=160x90:duration=1",
    "-c:v",
    "libx264",
    source,
  ]);
  const original = await fs.readFile(source);
  const server = createServer();
  const configure = narrationPlugin().configureServer as (config: unknown) => void;
  configure({ middlewares: { use: (handler: RequestListener) => server.on("request", handler) } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const origin = "http://127.0.0.1:" + (server.address() as { port: number }).port;
    const post = async (route: string, query: string) => {
      const result = await fetch(
        origin + "/__scenotion/narration/" + route + "?project=" + id + "&" + query,
        {
          method: "POST",
          headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
          body: "{}",
        },
      );
      if (!result.ok) throw Error(await result.text());
      return result.json();
    };
    vi.mocked(chooseFolder).mockResolvedValueOnce("");
    await post("folder", "");
    expect(chooseFolder).toHaveBeenLastCalledWith(
      {}, expect.any(AbortSignal), undefined, path.join(folder, "Exports"),
    );
    vi.mocked(chooseFolder).mockResolvedValueOnce(source).mockResolvedValueOnce(moved);
    const asset = await post("footage", "link=1");
    expect(asset.direct).toBe(true);
    expect(asset.originalPath).toBe(source);
    expect(await fs.readdir(path.join(folder, "Media"))).toEqual([]);
    const script = await storage.loadScript(id);
    await storage.saveScript(id, {
      ...script,
      video: [{ id: "clip", source: asset.file, in: 0, out: 0.8, speed: 1 }],
    });
    await fs.rename(source, moved);
    expect((await storage.studio(id)).videos[0].offline).toBe(true);
    const next = await post("footage", "link=1&replace=" + asset.file);
    expect((await storage.studio(id)).script.video?.[0].source).toBe(next.file);
    await post("collect", "file=" + next.file);
    const collected = (await storage.studio(id)).videos[0];
    expect(await fs.readFile(storage.mediaFile(id, collected))).toEqual(original);
    expect(await fs.readFile(moved)).toEqual(original);
    expect(storage.mediaFile(id, collected)).toContain(path.join(folder, "Originals"));
  } finally {
    server.close();
  }
}, 15000);

it("rotates automatic checkpoints and keeps named ones when automatic history is disabled", async () => {
  const preferences = files.registry.preferences;
  const { id, folder } = await create("Automatic history");
  const clock = vi.spyOn(Date, "now");
  const start = Date.now();
  try {
    await run("preferences", { preferences: { ...preferences, autoMinutes: 1, keep: 2 } });
    await run("snapshot", { id, name: "Milestone" });
    for (let n = 0; n < 4; n++) {
      clock.mockReturnValue(start + n * 60001);
      await files.updateDocument(id, { name: "Stage " + n });
    }
    const list = await files.history(folder);
    expect(list.filter((i) => i.kind === "auto")).toHaveLength(2);
    expect(list.some((i) => i.name === "Milestone")).toBe(true);
    await run("preferences", { preferences: { ...preferences, autoMinutes: 0 } });
    clock.mockReturnValue(start + 600000);
    await files.updateDocument(id, { name: "Next" });
    expect(await files.history(folder)).toEqual(list);
  } finally {
    clock.mockRestore();
    await run("preferences", { preferences });
  }
});
