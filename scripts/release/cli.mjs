#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { unzipSync } from "fflate";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url)));
const [command, ...extra] = process.argv.slice(2);
if (command === "--version" || command === "-v") {
  console.log(pkg.version);
} else if (command === "start" && !extra.length) {
  const runtime = prepare();
  process.chdir(runtime);
  const vite = path.join(runtime, "node_modules/vite/bin/vite.js");
  process.argv = [process.execPath, vite, "--host", "127.0.0.1", "--open"];
  await import(pathToFileURL(vite).href);
} else {
  console.log("Scenotion " + pkg.version + "\n\n  scenotion start       启动本地编辑器 / Start the local editor\n  scenotion --version   显示版本 / Show version");
  if (command && command !== "--help" && command !== "-h") process.exitCode = 1;
}

// The editor needs its own dependency tree for the Vite peer overrides and writable caches.
function prepare() {
  const parent = path.join(homedir(), ".scenotion", "runtime");
  const platform = [process.platform, process.arch, process.versions.modules].join("-");
  const runtime = path.join(parent, pkg.version + "-" + platform + "-" + pkg.sourceSha256.slice(0, 12));
  if (existsSync(path.join(runtime, "node_modules/vite/bin/vite.js"))) return runtime;

  const archive = readFileSync(new URL("./source.zip", import.meta.url));
  if (createHash("sha256").update(archive).digest("hex") !== pkg.sourceSha256)
    throw Error("Scenotion source archive checksum mismatch");
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(path.join(parent, "install-"));
  try {
    const prefix = "scenotion-" + pkg.version + "/";
    for (const [name, bytes] of Object.entries(unzipSync(archive))) {
      const relative = name.slice(prefix.length);
      if (!name.startsWith(prefix) || /[\\:]/.test(relative) ||
          relative.split("/").some(part => !part || part === "." || part === ".."))
        throw Error("Invalid archive path: " + name);
      const file = path.join(temp, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes, { flag: "wx" });
    }
    console.log("Scenotion 首次启动，正在安装依赖并构建界面… / Installing dependencies and building the UI…");
    for (const args of [["ci", "--include=dev", "--no-audit", "--no-fund"], ["run", "build:ui"]]) {
      const options = { cwd: temp, stdio: "inherit" };
      const result = process.platform === "win32"
        ? spawnSync("cmd.exe", ["/d", "/c", "npm", ...args], options)
        : spawnSync("npm", args, options);
      if (result.error) throw result.error;
      if (result.status !== 0) throw Error("npm " + args[0] + " failed");
    }
    renameSync(temp, runtime);
    return runtime;
  } catch (error) {
    rmSync(temp, { force: true, recursive: true });
    throw error;
  }
}
