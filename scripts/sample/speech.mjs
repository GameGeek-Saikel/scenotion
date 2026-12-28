import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const temporary = path.resolve(".cache/seed-tts");
const model = path.join(temporary, "kokoro-multi-lang-v1_0");
const sherpa = createRequire(path.join(temporary, "index.js"))("sherpa-onnx-node");
const story = JSON.parse(await readFile("content/seed-geometry/story.json"));
const inbox = path.resolve(".cache/seed-inbox");
const requested = new Set(process.argv.slice(2));
await mkdir(inbox, { recursive: true });

// The isolated readings of 长 and 数 are different in measurements and counting.
// Derive the local pronunciation guide from this voice's phoneme set. Keep the written script intact.
const original = path.join(model, "lexicon-zh.txt");
const corrected = path.join(temporary, "counting-zh.txt");
let entries = await readFile(original, "utf8");
for (const [word, reading] of [["长", "常"], ["数", "鼠"]]) {
  const sound = new RegExp("^" + reading + " (.+)$", "m").exec(entries)?.[1];
  if (!sound) throw Error("Missing pronunciation for " + word);
  entries = entries.replace(new RegExp("^" + word + " .+$", "m"), word + " " + sound);
}
await writeFile(corrected, entries);
const counting = new Set([10, 17, 21, 22]);
for (const [locale, sid, column, lexicon, silenceScale] of [
  ["zh-CN", 47, 2, original, .48],
  ["zh-CN", 47, 2, corrected, .48],
  ["en-US", 3, 3, original, .8],
]) {
  const selected = story.map((_, i) => i).filter(i =>
    (locale !== "zh-CN" || counting.has(i) === (lexicon === corrected)) &&
    (!requested.size || requested.has(locale) || requested.has(locale + "/" + (i + 1))));
  if (!selected.length) continue;
  const tts = new sherpa.OfflineTts({
    model: { kokoro: {
      model: path.join(model, "model.onnx"), voices: path.join(model, "voices.bin"),
      tokens: path.join(model, "tokens.txt"), dataDir: path.join(model, "espeak-ng-data"),
      lexicon: [path.join(model, "lexicon-us-en.txt"), lexicon].join(","),
    }, numThreads: 3, provider: "cpu" },
    maxNumSentences: 1, silenceScale,
  });
  for (const i of selected) {
    let speed = .97;
    let audio;
    for (let attempt = 0; attempt < 4; attempt++) {
      audio = tts.generate({ text: story[i][column], sid, speed });
      const duration = audio.samples.length / audio.sampleRate;
      if (duration <= 8.4) break;
      speed *= duration / 8.1;
    }
    const duration = audio.samples.length / audio.sampleRate;
    if (duration < 2 || duration > 8.5) throw Error("Check " + locale + " shot " + (i+1) + ": " + duration);
    const filename = path.join(inbox, locale + "-" + (i+1) + ".wav");
    sherpa.writeWave(filename, audio);
    console.log(locale, i+1, duration.toFixed(2), speed.toFixed(2));
  }
}
