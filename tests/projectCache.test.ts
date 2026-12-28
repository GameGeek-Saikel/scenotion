import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type { NarrationScript } from "../src/narration/model";

const rendering = vi.hoisted(() => vi.fn(() => false));
vi.mock("../server/render", () => ({ isRendering: rendering }));

let root: string;
let cache: typeof import("../server/projectCache");
let files: typeof import("../server/projectFiles");
let storage: typeof import("../server/storage");

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "scenotion-cache-"));
  vi.stubEnv("SCENOTION_DATA_DIR", root);
  files = await import("../server/projectFiles");
  storage = await import("../server/storage");
  cache = await import("../server/projectCache");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

describe("derived project files", () => {
  it("keeps source proxies used by an unchanged clip or a translated cut", () => {
    const clip = { id: "a", source: "take-a.mp4", in: 0, out: 2, speed: 1 };
    const script: NarrationScript = { project: "footage", version: 1, video: [clip], lines: [] };
    const edit = { ...script, video: [{ ...clip, in: 0.5 }] };
    expect([...cache.changedSources(script, edit)]).toEqual([clip.source]);
    expect([...cache.changedSources(script, { ...script, video: [] })]).toEqual([clip.source]);
    const other = { ...clip, id: "b" };
    expect(cache.changedSources({ ...script, video: [clip, other] }, { ...edit, video: [...edit.video, other] }).size).toBe(0);
    const languageCuts = { en: { video: [clip] } };
    expect(cache.changedSources({ ...script, languageCuts }, { ...edit, languageCuts }).size).toBe(0);
  });

  it("waits for export, preserves other languages and removes only generated files", async () => {
    const { libraryAction } = await import("../server/library");
    const { previewPlan } = await import("../server/previewPlan");
    await libraryAction({ action: "new", name: "cleanup", sourceLanguage: "zh-CN" });
    const { folder, id } = files.registry.items[0];
    const script = (await files.loadDocument(id)).script;
    script.settings!.languages = ["zh-CN", "en-US"];
    script.video = [{ id: "test", source: "CodeSeedAlgorithm", in: 0, out: 1, speed: 1 }];
    await files.updateDocument(id, { script });
    const state = await storage.studio(id);
    const timeline = path.join(folder, "Cache", "Timeline");
    const audio = path.join(folder, "Media", "zh-CN");
    const proxies = path.join(folder, "Cache", "Proxies");
    await fs.mkdir(timeline, { recursive: true });
    await fs.mkdir(audio, { recursive: true });
    const kept = ["en-US", "zh-CN"].flatMap(locale => {
      const key = previewPlan(state, locale).segments[0].key;
      return [key + ".mov", key + ".mp4"];
    });
    const hash = "a".repeat(64);
    const old = hash + ".mp4";
    const proxy = "take-12345678-1234-1234-1234-123456789abc-proxy-720-dnxhr-lb.mov";
    for (const name of [...kept, old, "notes.mov"]) await fs.writeFile(path.join(timeline, name), name);
    for (const name of ["mix-" + hash + ".wav", "stem-" + hash + ".f32", "mix-personal.wav", "take-original.wav"])
      await fs.writeFile(path.join(audio, name), name);
    for (const name of [proxy, "stream-" + hash + ".m4a", "personal.mp4"]) await fs.writeFile(path.join(proxies, name), name);
    rendering.mockReturnValue(true);
    const close = cache.watchProjectCaches();
    try {
      await storage.studio(id);
      await vi.waitFor(() => expect(rendering).toHaveBeenCalled());
      expect(await fs.readFile(path.join(timeline, old), "utf8")).toBe(old);
      rendering.mockReturnValue(false);
      await vi.waitFor(async () => expect((await fs.readdir(audio)).sort()).toEqual(["mix-personal.wav", "take-original.wav"]), { timeout: 5000 });
      expect((await fs.readdir(timeline)).sort()).toEqual([...kept, "notes.mov"].sort());
      expect(await fs.readdir(proxies)).toEqual(["personal.mp4"]);
      await files.updateDocument(id, { script: { ...script, video: [] } });
      await vi.waitFor(async () => expect(await fs.readdir(timeline)).toEqual(["notes.mov"]), { timeout: 5000 });
    } finally {
      close();
    }
  });
});
