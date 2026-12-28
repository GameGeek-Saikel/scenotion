import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import semver from "semver";
import { stageOptions } from "./npm-stage.mjs";
import { packageReadme } from "./readme.mjs";

const pkg = JSON.parse(readFileSync("package.json"));
const { version, license, engines, repository, description } = pkg;
const name = "@gamegeek-saikel/scenotion";
assert.equal(pkg.name, "scenotion");
assert.equal(pkg.private, true);
assert.equal(semver.valid(version), version);
const root = pkg.name + "-" + version;
const dir = path.resolve(process.env.SCENOTION_OUTPUT_DIR || "output", root);
const tarball = path.join(dir, name.slice(1).replace("/", "-") + "-" + version + ".tgz");
const sha = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const npm = (args, options = {}) => execFileSync(process.execPath, [process.env.npm_execpath, ...args],
  { encoding: "utf8", stdio: "inherit", ...options });
const stage = stageOptions(process.argv.slice(2));
execFileSync(process.execPath, ["scripts/release/package-release.mjs", "--check"], { stdio: "inherit" });

if (stage) {
  const record = JSON.parse(readFileSync(tarball + ".json"));
  assert.equal(record.name, name);
  assert.equal(record.version, version);
  assert.equal(record.archive, sha(path.join(dir, root + "-source.zip")));
  assert.equal(record.tarball, sha(tarball));
  assert.ok(semver.gte(process.version, "22.14.0") && semver.gte(npm(["--version"], { stdio: "pipe" }).trim(), "11.15.0"),
    "Staging requires Node.js 22.14+ and npm 11.15+.");
  console.log(`${stage.dryRun ? "Dry run" : "Staging"}: ${name}@${version} → ${stage.tag}`);
  npm(["stage", "publish", tarball, "--tag", stage.tag, "--access", "public",
    "--registry=https://registry.npmjs.org/", ...(stage.dryRun ? ["--dry-run"] : [])]);
} else {
  const folder = mkdtempSync(path.join(dir, "npm-"));
  try {
    packCandidate(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function packCandidate(folder) {
  const archive = path.join(dir, root + "-source.zip");
  const sourceSha256 = sha(archive);
  const manifest = {
    name, version, license, engines, repository, description, type: "module",
    bin: { scenotion: "cli.mjs" },
    dependencies: { fflate: pkg.dependencies.fflate },
    files: ["source.zip", "cli.mjs", "THIRD_PARTY_NOTICES.md"],
    publishConfig: { access: "public", registry: "https://registry.npmjs.org/" },
    sourceSha256,
  };
  writeFileSync(path.join(folder, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) copyFileSync(file, path.join(folder, file));
  copyFileSync(archive, path.join(folder, "source.zip"));
  const ref = existsSync(".git") ? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() : "main";
  writeFileSync(path.join(folder, "README.md"), packageReadme(readFileSync("README.md", "utf8"), ref));
  writeFileSync(path.join(folder, "cli.mjs"), readFileSync("scripts/release/cli.mjs", "utf8").replaceAll("\r\n", "\n"), { mode: 0o755 });
  const [pack] = JSON.parse(npm(["pack", folder, "--pack-destination", dir, "--json", "--ignore-scripts"], { stdio: "pipe" }));
  assert.equal(pack.name, name);
  assert.equal(pack.version, version);
  assert.equal(pack.filename, path.basename(tarball));
  assert.deepEqual(pack.files.map(f => f.path).sort(),
    ["LICENSE", "README.md", "THIRD_PARTY_NOTICES.md", "cli.mjs", "package.json", "source.zip"]);
  const record = { name, version, archive: sourceSha256, tarball: sha(tarball) };
  writeFileSync(tarball + ".json", JSON.stringify(record, null, 2) + "\n");
  console.log(tarball, record.tarball);
}
