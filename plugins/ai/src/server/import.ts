import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { encode } from "../../../../server/media.ts";
import { HttpError } from "../../../../server/files.ts";
import { mediaRoot } from "../../../../server/storage.ts";
import { maxStoryImageBytes } from "../../../../src/narration/storyboard.ts";
import { storeImage } from "../../../../server/storyImages.ts";
import type { TranscriptPreview } from "../../../../src/narration/transcription";
import type { Studio } from "../../../../src/narration/timeline";

export const inbox = path.resolve(process.env.SCENOTION_AI_INBOX || "assets/local");

export type Host = {
  uploadTake(url: URL, data: Buffer): Promise<object>;
  importFootage(url: URL, stream: ReturnType<typeof createReadStream>): Promise<object | null>;
  patchTake(args: Record<string, unknown>): Promise<object>;
  transcribeTake(state: Studio, locale: string, line: string, revision: string, preview?: boolean): Promise<void | TranscriptPreview>;
};

export async function importMedia(host: Host, state: Studio, args: {
  filename: string; locale?: string; line?: string; kind?: string; duration?: number;
}, approve: (identity: unknown) => Promise<unknown>) {
  const { filename, line, locale } = args;
  const root = await fs.realpath(inbox).catch(() => "");
  const file = root && await fs.realpath(path.join(root, filename)).catch(() => "");
  if (!file || path.dirname(file) !== root) throw new HttpError(400, "Place the file directly in " + inbox);
  const stat = await fs.stat(file);
  const kind = args.kind ?? (line ? "speech" : /\.(mp4|webm|mov|mkv)$/i.test(filename) ? "video" : "audio");
  if (!stat.isFile() || !stat.size || stat.size > (kind === "speech" ? 64 * 1024 ** 2 : 2 * 1024 ** 3))
    throw new HttpError(400, "Select a nonempty file (64 MiB take, 2 GiB media)");
  const url = new URL("http://localhost/");
  url.searchParams.set("project", state.script.project);
  url.searchParams.set("name", filename);
  if (kind === "speech") {
    if (!line || !locale || !state.tracks[locale]) throw new HttpError(400, "Supply line and locale for speech");
    url.searchParams.set("locale", locale);
    url.searchParams.set("line", line);
  } else if (line) throw new HttpError(400, "Only speech attaches to a line");
  const folder = kind === "cover" ? "Covers" : kind === "storyboard" ? "Storyboard" : undefined;
  if (folder && stat.size > maxStoryImageBytes) throw new HttpError(413, "Image exceeds 20 MiB");
  await approve([file, stat.size, stat.mtimeMs]);
  if (folder) return storeImage(mediaRoot(state.script.project), filename, await fs.readFile(file), folder);
  if (kind === "speech") return host.uploadTake(url, await fs.readFile(file));
  url.searchParams.set("audio", kind === "audio" ? "1" : "0");
  if (kind !== "image") return host.importFootage(url, createReadStream(file));
  const codec = /\.png$/i.test(file) ? "png_pipe" : /\.jpe?g$/i.test(file) ? "jpeg_pipe" : /\.webp$/i.test(file) ? "webp_pipe" : "";
  if (!codec) throw new HttpError(400, "Use PNG, JPEG or WebP");
  const temp = path.join(tmpdir(), randomUUID() + ".mp4");
  try {
    const fps = String(state.script.settings?.fps ?? 30);
    await encode(["-protocol_whitelist", "file,pipe", "-f", codec, "-i", file, "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2,loop=loop=-1:size=1:start=0,setpts=N/(" + fps + "*TB)",
      "-t", String(args.duration ?? 3), "-r", fps, "-c:v", "libx264", "-pix_fmt", "yuv420p", temp]);
    url.searchParams.set("name", filename + ".mp4");
    return await host.importFootage(url, createReadStream(temp));
  } finally { await fs.rm(temp, { force: true }); }
}
