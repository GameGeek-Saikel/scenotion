import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const { packages } = JSON.parse(read("package-lock.json"));
const pkg = JSON.parse(read("package.json"));
const notices = new Set(read("THIRD_PARTY_NOTICES.md").split(/\r?\n/));
const direct = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies };
const problems = [];
const ui = JSON.parse(read("packages/scenotion-ui/package.json"));
if (![...notices].some(row => row.startsWith("| `" + ui.name + "` (Motion Canvas UI fork) | " + ui.version + " | ")))
  problems.push("Check notice for " + ui.name);
const standard = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0"]);
for (const name of Object.keys(direct)) {
  const entry = packages["node_modules/" + name];
  const row = "| `" + name + "`" + (pkg.optionalDependencies?.[name] ? " (optional)" : "")
    + " | " + entry?.version + " | " + entry?.license + " |";
  if (!entry?.license || !notices.has(row)) problems.push("Check notice for " + name);
}
// These older packages ship license texts but omit the modern metadata field.
const reviewed = new Set(["async@0.2.10", "parse-cache-control@1.0.1"]);
const counts = new Map();
for (const [path, entry] of Object.entries(packages)) {
  if (!path) continue;
  const name = path.split("node_modules/").at(-1);
  const id = name + "@" + entry.version;
  if (!entry.license && !reviewed.has(id)) problems.push("Missing license for " + id);
  const license = entry.license ?? "Reviewed manually";
  const isDirect = path === "node_modules/" + name && Object.hasOwn(direct, name);
  if (!standard.has(license) && !isDirect) {
    const row = "| `" + name + "` | " + entry.version + " | " + license + " |";
    if (!notices.has(row)) problems.push("Review transitive license for " + id + " (" + license + ")");
  }
  counts.set(license, (counts.get(license) ?? 0) + 1);
}
console.log(Object.keys(direct).length, "direct dependencies,", Object.keys(packages).length - 1, "lockfile entries");
for (const [license, count] of counts) console.log(count, license);
if (problems.length) throw Error(problems.join("\n"));
