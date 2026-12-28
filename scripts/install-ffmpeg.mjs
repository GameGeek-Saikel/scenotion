import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../.cache/", import.meta.url));
const build = "ffmpeg-9.1-full_build";
const sha256 = "1a86f2c8b51b4990ae9a0b0f8bd4f345f5c79389d293ac3fda128a58ec507b16";
const archive = path.join(root, build + ".7z");
const url = "https://www.gyan.dev/ffmpeg/builds/packages/" + build + ".7z";
const target = path.join(root, build);
const run = (file, args) => execFileSync(file, args, { windowsHide: true, encoding: "utf8", timeout: 600000 });
async function digest(file) {
  const hash = createHash("sha256");
  for await (const data of createReadStream(file)) hash.update(data);
  return hash.digest("hex");
}
async function install() {
  if (process.platform !== "win32" || process.arch !== "x64" || process.env.SCENOTION_FFMPEG) return;
  const tools = ["ffmpeg.exe", "ffprobe.exe"];
  if (tools.every((file) => existsSync(path.join(target, "bin", file)))) return;
  await mkdir(root, { recursive: true });
  const tmp = path.join(root, build + "-" + randomUUID());
  await mkdir(tmp);
  try {
    if (!existsSync(archive) || (await digest(archive)) !== sha256) {
      const partial = path.join(tmp, "download.7z");
      run("curl.exe", ["--proto", "=https", "-fsSL", "--retry", "2", "--max-time", "480", "-o", partial, url]);
      if ((await digest(partial)) !== sha256) throw Error("FFmpeg archive checksum mismatch");
      await rename(partial, archive);
    }
    run("tar.exe", ["-xf", archive, "-C", tmp, ...tools.map((file) => build + "/bin/" + file), build + "/LICENSE"]);
    const bin = path.join(tmp, build, "bin");
    for (const name of tools) {
      const version = run(path.join(bin, name), ["-version"]).split("\n")[0];
      if (!version.includes("version 9.1-")) throw Error(version);
      console.log(version);
    }
    await rename(path.join(tmp, build), target);
  } finally {
    await rm(tmp, { force: true, recursive: true });
  }
}
try {
  await install();
} catch (error) {
  if (!process.argv.includes("--optional")) throw error;
  console.warn("FFmpeg 9.1 unavailable. Using the installed fallback.", error.message);
}
