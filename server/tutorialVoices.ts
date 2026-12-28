import { sampleProject } from "../src/narration/sample.ts";
import fs from "node:fs/promises";
import path from "node:path";
import type { NarrationScript, TakeManifest } from "../src/narration/model";
import { storyImageId } from "../src/narration/storyboard.ts";
import { read } from "./files.ts";

export const sampleDirectory = path.resolve("content", sampleProject.id);
export const sampleScript = path.resolve("content/narration", sampleProject.id + ".json");
export const tutorialAsset = /^take-[a-f0-9-]{36}\.(m4a|mp4)$/;

async function installStoryboard(root: string, reuse: boolean, script: NarrationScript | null) {
  const files = new Set(script?.storyboard?.shots.flatMap(shot => shot.images?.map(image => image.file) ?? []));
  if (!files.size) return;
  const folder = path.join(root, "Storyboard");
  await fs.mkdir(folder, { recursive: true });
  for (const file of files) {
    if (!storyImageId.test(file) || !file.endsWith(".png")) throw Error("Invalid tutorial image");
    // MCP captures are already thumbnail-sized PNGs. Keep a single copy in the release.
    const source = path.join(sampleDirectory, "Storyboard", file);
    for (const name of [file, file + ".thumb.png"]) {
      await fs.cp(source, path.join(folder, name), { force: false, errorOnExist: !reuse });
    }
  }
}

export async function installTutorialMedia(root: string, reuse = false, script?: NarrationScript) {
  await installStoryboard(root, reuse, script ?? await read<NarrationScript | null>(sampleScript, null));
  const takes = await read<Record<string, TakeManifest["lines"]>>(path.join(sampleDirectory, "takes.json"), {});
  for (const locale of ["zh-CN", "en-US"]) {
    const folder = path.join(root, locale);
    await fs.mkdir(folder, { recursive: true });
    for (const { takes: clips } of Object.values(takes[locale])) {
      for (const { file } of clips) {
        if (!/^take-seed-[0-9]+\.wav$/.test(file)) throw Error("Invalid tutorial voice file");
        const source = path.join(sampleDirectory, locale, file);
        const dest = path.join(folder, file);
        if (reuse) await fs.cp(source, dest, { force: false });
        else await fs.copyFile(source, dest, fs.constants.COPYFILE_EXCL);
      }
    }
  }
  return takes;
}
