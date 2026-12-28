import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import ffmpeg from "ffmpeg-static";

const source = ".cache/seed-sunflower.webm";
const inbox = ".cache/seed-inbox/";
await mkdir(inbox, { recursive: true });
const bytes = await readFile(source);
if (
  createHash("sha256").update(bytes).digest("hex") !==
  "e4848a0eec59fe29e287192596d186c1d2691f70aa2230b94f19c9faebf2f1eb"
)
  throw Error("Use the Wikimedia Commons file linked in content/seed-geometry/ASSETS.md");
const render = (...args) => execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", ...args], { windowsHide: true });
render("-i", source, "-an", "-c:v", "copy", inbox + "Sunflower.webm");

// A dry seed hitting paper and a soft rush of air, with no recorded or musical source.
for (const [name, filter] of [
  [
    "Husk",
    "highpass=f=680,lowpass=f=6500,afade=t=in:d=0.003,afade=t=out:st=0.004:d=0.19:curve=exp,aecho=0.9:0.42:47|89:0.28|0.12",
  ],
  ["Gust", "highpass=f=90,lowpass=f=1050,afade=t=in:d=1.1:curve=qsin,afade=t=out:st=1.1:d=1.9:curve=exp"],
]) {
  render(
    "-f",
    "lavfi",
    "-i",
    "anoisesrc=color=pink:duration=3:sample_rate=48000:seed=233",
    "-af",
    filter,
    "-ar",
    "48000",
    inbox + name + ".wav",
  );
}
