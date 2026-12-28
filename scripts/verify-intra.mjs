import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { loadPreviewTools } from "./testServer.mjs";

// Decode every frame of both tracks, independent of the wall clock benchmark.
assert.ok(process.argv[2], "Usage: node scripts/verify-intra.mjs <benchmark-directory>");
const { ffmpeg, frameSyncArgs } = await loadPreviewTools();
const sync = await frameSyncArgs();
const root = path.resolve(process.argv[2]);
const read = async (file) => JSON.parse(await fs.readFile(path.join(root, file), "utf8"));
const plan = await read("measured.json");
const status = await read("timing.json");
assert.equal(plan.length, 108);
assert.equal(status.metrics.intraFrames, 6480);
assert.equal(status.metrics.rawBytes, 0);
assert.equal(status.rawRequests, 0);
for (const ext of ["mov", "mp4"]) {
  const files = [];
  let bytes = 0;
  for (const { key } of plan) {
    assert.match(key, /^[a-f0-9]{64}$/);
    const name = "seed/Cache/Timeline/" + key + "." + ext;
    bytes += (await fs.stat(path.join(root, name))).size;
    files.push("file " + name);
  }
  await fs.writeFile(path.join(root, ext + ".ffconcat"), files.join("\n") + "\n");
  const progress = execFileSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-xerror",
      "-nostdin",
      "-threads",
      "4",
      "-f",
      "concat",
      "-i",
      ext + ".ffconcat",
      "-map",
      "0:v:0",
      ...sync,
      "-progress",
      "pipe:1",
      "-f",
      "null",
      "-",
    ],
    { cwd: root, windowsHide: true, encoding: "utf8", timeout: 240000 },
  );
  const count = Number([...progress.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]);
  assert.equal(count, 6480);
  console.log(status.professionalEncoder, ext, count, "frames", bytes, "bytes");
}
console.log(status.wallMs, "ms", status.metrics.bytes, "encoded transfer bytes");
