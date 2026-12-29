import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";

const version = JSON.parse(await readFile("package.json")).version;
// Extracted archives must support offline verification before npm ci.
assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
if (existsSync(".git")) assert.equal((await import("semver")).default.valid(version), version);
const root = "scenotion-" + version;
const destination = path.resolve(process.env.SCENOTION_OUTPUT_DIR || "output", root);
const manifest = "RELEASE.json";
const check = process.argv.includes("--check");
const git = existsSync(".git");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const list = (...flags) => execFileSync("git", ["ls-files", "-z", ...flags], { encoding: "utf8" }).split("\0").filter(Boolean);

// Before a release commit, package only known additions alongside the tracked tree.
const additions = [
  /^docs\/export-benchmark\.md$/,
  /^scripts\/benchmark-(?:export|seed-export)\.mjs$/,
  /^editor\/narration\/(?:endpoint|flowSamples|framePackets|frameQueue|gpuColor|gpuExport|gpuGraphics|gpuLayers|gpuYuv|prepareProxy|renderEntry|webCodecsExport)\.ts$/,
  /^server\/(?:av1|importAv1|framePackets|gpuPage|nativeOverlay|nativeTimeline|nativeVideo|passCache|sourceProxy|webCodecsMux)\.ts$/,
  /^src\/narration\/(?:fastExport|sourceProxy)\.ts$/,
  /^tests\/(?:av1|av1Encoding|diskPreview|importAv1|fastExport|inputFramePackets|mixPrefix|nativeTimeline|passCache|sourceProxy|webCodecsExport)\.test\.ts$/,
  /^(?:CHANGELOG|README\.en|CONTRIBUTING\.en)\.md$/,
  /^docs\/(?:assets|i18n|parity|requirements|transitions|ui-fork)\.en\.md$/,
  /^docs\/assets\/(?:(?:architecture(?:\.zh-CN)?|banner-scenotion|seed-geometry)\.svg|(?:color|cover|script|timeline)-(?:zh-CN|en-US)\.png)$/,
  /^scripts\/release\/(?:cli|npm|npm-stage|readme)\.mjs$/,
  /^plugins\/[a-z][a-z0-9-]*\/(?:plugin\.json|README\.md|icon(?:-light)?\.svg|CLIFF-LICENSE\.txt|previews\/[\w-]+\.png|src\/[\w/.-]+\.(?:ts|tsx|css|frag|meta))$/,
  /^server\/builtinEntries\.generated\.ts$/,
  /^plugins\/([a-z][a-z0-9-]*)\/locales\/[a-z]{2}-[A-Z]{2}\/\1\.cliff$/,
  /^locales\/[a-z]{2}-[A-Z]{2}\/(?:editor|native|scenes)\.cliff$/,
  /^editor\/i18n\/(?:locale|native|native\.generated|messages|index)\.ts$/,
  /^scripts\/(?:tests\/test-[a-z][a-z0-9-]*|release\/(?:check-licenses|package-release)|build\/(?:catalogs|sync|extract))\.mjs$/,
  /^tests\/i18n\/[a-z-]+\.test\.ts$/,
  /^src\/i18n\/scenes\.generated\.ts$/,
  /^src\/plugins\/builtins\.generated\.ts$/,
  /^editor\/narration\/nativeBitmaps\.ts$/,
  /^server\/native(?:(?:Bitmaps|Compiler|Motion|Renderer)\.ts|(?:Stage|Live)\.mjs)$/,
  /^server\/ai\/(?:capabilities|plan|presets)\.ts$/,
  /^src\/code\/presetTitle\.ts$/,
  /^scripts\/benchmark-native\.mjs$/,
  /^tests\/nativeMotion\.test\.ts$/,
  /^scripts\/(?:install-ffmpeg|benchmark-preview|benchmark-prores|codec-tables|verify-intra)\.mjs$/,
  /^server\/(?:mediaCache|projectCache|previewAcceleration|previewCodec|previewPlan|segmentWriter|timelineCache|vulkanProres|intraMov)\.ts$/,
  /^editor\/narration\/intra\/(?:COPYING\.LGPLv2\.1|(?:decode|encoder|packets|tables|shader\.d)\.ts|(?:dct|dnxhr|prores)\.wgsl)$/,
  /^editor\/narration\/(?:cacheFrames|diskPreview)\.ts$/,
  /^tests\/(?:projectCache|previewAcceleration|vulkanProres)\.test\.ts$/,
  /^docs\/preview-benchmark\.md$/,
  /^\.vscode\/settings\.json$/,
  /^content\/(?:seed-geometry\/(?:(?:zh-CN|en-US)\/take-seed-\d+\.wav|take-[a-f0-9-]+\.m4a|(?:story|videos|takes)\.json|ASSETS\.md)|narration\/seed-geometry\.json)$/,
  /^content\/seed-geometry\/(?:take-[a-f0-9-]{36}\.mp4|Storyboard\/[a-f0-9]{64}\.png)$/,
  /^docs\/(?:seed-geometry|release-1\.0\.0)\.md$/,
  /^editor\/(?:narration\/(?:(?:TrimRenderer|composite|sequenceExport)\.ts|TranscriptReview\.tsx)|workspace\/(?:Delivery(?:Checks|Chapters)\.tsx|useMotionPoster\.ts))$/,
  /^scripts\/(?:sample\/(?:archive|assemble|audit|cut|design|exercise|field|master|proof|render|session|sound|speech|verify)|test)\.mjs$/,
  /^server\/(?:ai\/(?:preflight|timelineReview)|mediaProbe|mixLevels|loudnessTrace|frameTransport|pixelDelta|renderFrames|renderPage|renderProgress|renderQueue)\.ts$/,
  /^src\/narration\/(?:sample|layers|pixelDelta|preflight|translationChecks|transcription|chapters|captionClipboard)\.ts$/,
  /^src\/(?:motions\/seed-geometry\/Chapter|projects\/seed-geometry|scenes\/(?:Phyllotaxis|CodeSeedAlgorithm|SeedTitles))\.(?:tsx?|meta)$/,
  /^tests\/(?:mediaProbe|release|frameQueue|frameTransport|renderProgress|timelineReview|pixelDelta|mixLevels|chapters|transcription|renderQueue)\.test\.ts$/,
];
function allowed(file) {
  return file && file !== manifest && !/[\\:\0\r\n]/.test(file) &&
    !file.split("/").some(part => !part || part === "." || part === "..") &&
    !/(?:^|\/)(?:output|voiceover|node_modules|\.cache|\.codex|\.git|dist)(?:\/|$)|\.timestamp-.*\.mjs$|\.(?:onnx|bz2|pem|local|env)$|(?:^|\/)\.env\./i.test(file);
}
async function inputs() {
  if (git) return [...new Set([...list("--cached"),
    ...list("--others", "--exclude-standard").filter(file => additions.some(p => p.test(file)))])].filter(allowed);
  assert.ok(existsSync(manifest), "Run in the Git checkout or an extracted source release.");
  const release = JSON.parse(await readFile(manifest));
  assert.equal(release.version, version);
  assert.ok(release.files && typeof release.files === "object" && !Array.isArray(release.files));
  return Object.keys(release.files);
}

const base = await realpath(".");
const files = Object.create(null);
const hashes = Object.create(null);
for (const file of (await inputs()).sort()) {
  assert.ok(allowed(file), "Unexpected release path: " + file);
  const stat = await lstat(file).catch(error => {
    if (!git || error.code !== "ENOENT") throw error;
  });
  if (!stat) continue;
  assert.ok(stat.isFile() && await realpath(file) === path.join(base, file), file);
  const bytes = new Uint8Array(await readFile(file));
  files[root + "/" + file] = bytes;
  hashes[file] = digest(bytes);
}
for (const file of ["README.md", "README.en.md", "CHANGELOG.md",
  "package.json", "package-lock.json", "editor/package.json", "packages/scenotion-ui/package.json",
  "src/projects/seed-geometry.ts", "content/narration/seed-geometry.json", "content/seed-geometry/ASSETS.md",
  "content/seed-geometry/story.json", "plugins/ai/src/server/preflight.ts", "editor/narration/sequenceExport.ts",
  "server/renderQueue.ts", "tests/renderQueue.test.ts", "server/renderFrames.ts", "server/renderPage.ts", "server/renderProgress.ts",
  "server/mixLevels.ts", "server/loudnessTrace.ts", "plugins/ai/src/server/timelineReview.ts", "src/narration/translationChecks.ts",
  "src/narration/transcription.ts", "editor/narration/TranscriptReview.tsx", "tests/transcription.test.ts",
  "src/narration/chapters.ts", "editor/workspace/DeliveryChapters.tsx", "editor/workspace/useMotionPoster.ts", "scripts/tests/test-chapters.mjs",
  "scripts/test.mjs", "scripts/mcp.mjs", "scripts/sample/archive.mjs", "scripts/sample/verify.mjs", "scripts/sample/audit.mjs"])
  assert.ok(hashes[file], file);
for (const locale of ["zh-CN", "en-US"]) {
  for (const clan of ["editor", "native", "scenes"]) {
    const file = "locales/" + locale + "/" + clan + ".cliff";
    assert.ok(hashes[file], file);
  }
  for (let i = 0; i < 24; i++) {
    const file = "content/seed-geometry/" + locale + "/take-seed-" + i + ".wav";
    assert.ok(hashes[file], file);
  }
}
const sample = JSON.parse(await readFile("content/narration/seed-geometry.json"));
for (const { file } of JSON.parse(await readFile("content/seed-geometry/videos.json")))
  assert.ok(hashes["content/seed-geometry/" + file], file);
for (const shot of sample.storyboard.shots)
  for (const { file } of shot.images)
    assert.equal(hashes["content/seed-geometry/Storyboard/" + file] + ".png", file);
const index = { version, algorithm: "SHA-256", files: hashes };
if (!git) {
  // This check works offline, before npm ci. Extra personal files are never added to a repacked release.
  const release = JSON.parse(await readFile(manifest));
  assert.equal(release.algorithm, index.algorithm);
  for (const [file, hash] of Object.entries(hashes)) assert.equal(release.files[file], hash, file);
  console.log(Object.keys(hashes).length, "extracted files verified");
}
if (git || !check) {
  const { zipSync, unzipSync } = await import("fflate");
  files[root + "/" + manifest] = Buffer.from(JSON.stringify(index, null, 2) + "\n");
  const filename = root + "-source.zip";
  const target = path.join(destination, filename);
  if (!check) {
    await mkdir(destination, { recursive: true });
    const bytes = zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
    await writeFile(target, bytes);
    await writeFile(target + ".sha256", digest(bytes) + "  " + filename + "\n");
  }
  const archive = new Uint8Array(await readFile(target));
  assert.equal(await readFile(target + ".sha256", "utf8"), digest(archive) + "  " + filename + "\n");
  const copy = unzipSync(archive);
  assert.equal(Object.keys(copy).length, Object.keys(files).length);
  for (const [key, bytes] of Object.entries(files)) assert.equal(digest(copy[key]), digest(bytes), key);
  console.log(filename, Object.keys(copy).length, "files verified", archive.length, "bytes", digest(archive));
}
