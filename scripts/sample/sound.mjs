import { execFileSync } from "node:child_process";
import ffmpeg from "ffmpeg-static";
import { readdir } from "node:fs/promises";
import path from "node:path";

const inbox = path.resolve(".cache/seed-inbox");
const render = args => execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", ...args], { cwd: inbox });
// Two independently seeded noise sources simulate wind moving through leaves.
render(["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=216:sample_rate=48000:seed=508",
  "-f", "lavfi", "-i", "anoisesrc=color=brown:duration=216:sample_rate=48000:seed=137",
  "-filter_complex", "[0]highpass=f=900,lowpass=f=4600,tremolo=f=0.23:d=0.8[a];" +
    "[1]highpass=f=110,lowpass=f=740,tremolo=f=0.11:d=0.7[b];" +
    "[a][b]amix=inputs=2,afade=t=in:d=3,afade=t=out:st=210:d=6,volume=-12dB",
  "-ar", "48000", "canopy.wav"]);
for (const file of await readdir(inbox)) {
  if (!/^(zh-CN|en-US)-\d+\.wav$/.test(file)) continue;
  render(["-i", file, "-af", "highpass=f=75,loudnorm=I=-19:TP=-2.5:LRA=8", "-ar", "48000", "mix-" + file]);
}
