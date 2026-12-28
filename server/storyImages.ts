import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { maxStoryImageBytes, storyImageId, type StoryImage } from "../src/narration/storyboard.ts";
import { atomicWrite, HttpError } from "./files.ts";
import { ffmpeg } from "./media.ts";

const run = promisify(execFile);
const formats = {
  png: { decoder: "png_pipe", mime: "image/png" },
  jpg: { decoder: "jpeg_pipe", mime: "image/jpeg" },
  webp: { decoder: "webp_pipe", mime: "image/webp" },
};

function format(input: Buffer) {
  if (input.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "png";
  if (input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) return "jpg";
  if (input.toString("ascii", 0, 4) === "RIFF" && input.toString("ascii", 8, 12) === "WEBP") return "webp";
  throw new HttpError(415, "Use a PNG, JPEG or WebP image.");
}

type Folder = "Storyboard" | "Covers" | "Stills";
async function directory(root: string, folder: Folder, create = false) {
  const dir = path.join(root, folder);
  if (create) await fs.mkdir(dir, { recursive: true });
  if (!(await fs.lstat(dir).catch(() => null))?.isDirectory())
    throw new HttpError(404, "Missing image folder: " + folder);
  return dir;
}

export async function imageFile(root: string, file: string, folder: Folder, thumbnail = false) {
  if (!storyImageId.test(file)) throw new HttpError(400, "Invalid image ID");
  const source = path.join(await directory(root, folder), file + (thumbnail ? ".thumb.png" : ""));
  const stat = await fs.lstat(source).catch(() => null);
  if (!stat?.isFile() || !stat.size || stat.size > maxStoryImageBytes)
    throw new HttpError(404, "Missing image: " + file);
  const ext = file.split(".")[1] as keyof typeof formats;
  return { source, mime: thumbnail ? "image/png" : formats[ext].mime };
}

// Decode only a single raster image. Never pass an upload path or its name to a demuxer.
export async function storyThumbnail(input: Buffer, height = 480) {
  const { decoder } = formats[format(input)];
  const task = run(ffmpeg, ["-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "pipe",
    "-f", decoder, "-max_pixels", "40000000", "-i", "pipe:0", "-frames:v", "1", "-vf",
    "scale='min(iw,960)':'min(ih," + height + ")':force_original_aspect_ratio=decrease",
    "-c:v", "png", "-f", "image2pipe", "pipe:1"],
    { windowsHide: true, encoding: "buffer", maxBuffer: 6 * 1024 * 1024, timeout: 15000 });
  // The decoder may reject a header and close the pipe before all bytes arrive.
  task.child.stdin?.on("error", () => {});
  task.child.stdin?.end(input);
  const result = await task.catch(() => null);
  if (!result?.stdout.length) throw new HttpError(415, "Invalid or oversized image");
  return result.stdout;
}

export async function storeImage(root: string, name: string, input: Buffer, folder: Folder): Promise<StoryImage> {
  if (!input.length || input.length > maxStoryImageBytes) throw new HttpError(413, "Use a nonempty image up to 20 MiB");
  const file = createHash("sha256").update(input).digest("hex") + "." + format(input);
  const thumb = await storyThumbnail(input);
  const dir = await directory(root, folder, true);
  await atomicWrite(path.join(dir, file), input);
  await atomicWrite(path.join(dir, file + ".thumb.png"), thumb);
  const label = path.win32.basename(name).replace(/[\x00-\x1f]/g, "").trim().slice(0, 255);
  return { file, name: label || file };
}
