import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
function binary(name, command) {
  const manifest = require.resolve(name + "/package.json");
  return path.resolve(path.dirname(manifest), require(manifest).bin[command]);
}

const suites = readdirSync("scripts/tests").filter(file => /^test-[a-z][a-z0-9-]*\.mjs$/.test(file))
  .map(file => file.slice(5, -4)).sort();

function run(args, options = {}) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", windowsHide: true, ...options });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function integrations(names, release) {
  const destination = path.resolve(".cache/release-tests");
  mkdirSync(destination, { recursive: true });
  // Only sequential children of this invocation share the Vite cache.
  const env = { ...process.env, SCENOTION_TEST_VITE_CACHE: mkdtempSync(path.join(destination, "vite-")) };
  const results = [];
  for (const suite of names) {
    console.log("Testing " + suite + "…");
    const start = Date.now();
    const log = path.join(destination, suite + ".log");
    const fd = release ? openSync(log, "w") : undefined;
    let code;
    try {
      code = run(["scripts/tests/test-" + suite + ".mjs"], { env, stdio: release ? ["ignore", fd, fd] : "inherit" });
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    const result = { suite, code, seconds: Math.round((Date.now() - start) / 1000) };
    results.push(result);
    console.log(result);
    if (release) {
      if (code) console.error("See " + log);
      writeFileSync(path.join(destination, "results.json"), JSON.stringify(results, null, 2));
    }
  }
  return results.some(result => result.code !== 0) ? 1 : 0;
}

function main(args) {
  const [first, ...rest] = args;
  if (["--list", "list", "--help", "-h"].includes(first)) {
    console.log([
      "npm test                          Run unit tests",
      "npm test -- unit [filters]        Pass filters and options to Vitest",
      "npm test -- watch [filters]       Watch unit tests",
      "npm test -- types                 Type-check tests and the editor",
      "npm test -- <module> [module…]    Run selected integrations, e.g. localization plugins",
      "npm test -- --module <module>     Select a module explicitly",
      "npm test -- release               Run every integration, including video exports",
      "", "Integration modules (" + suites.length + "):", suites.join("  "),
    ].join("\n"));
    return 0;
  }
  if (first === "watch" || first === "--watch")
    return run([binary("vitest", "vitest"), "watch", ...rest]);
  if (!args.length || first === "unit" || (first.startsWith("-") && first !== "--module") ||
      /(?:^|[\\/])tests[\\/]|\.test\.ts$/.test(first))
    return run([binary("vitest", "vitest"), "run", ...(first === "unit" ? rest : args)]);

  // Validate every name before building the UI or starting any browser or export.
  if (first === "release" && rest.length) {
    console.error("Use release on its own, or name the modules to run without release.");
    return 1;
  }
  const release = first === "release";
  const selected = new Set(first === "--module" ? rest : args);
  const invalid = [...selected].filter(name => name !== "types" && !suites.includes(name));
  if (!release && (!selected.size || invalid.length)) {
    console.error((invalid.length ? "Unknown test module: " + invalid.join(", ") + "." : "Missing test module.") +
      " Run npm test -- --list for available modules.");
    return 1;
  }
  const build = spawnSync("npm run build:ui", { shell: true, stdio: "inherit", windowsHide: true });
  if (build.error) throw build.error;
  if (build.status !== 0) return build.status ?? 1;
  if (selected.delete("types")) {
    for (const project of ["tsconfig.tests.json", "tsconfig.editor.json"]) {
      const code = run([binary("typescript", "tsc"), "-p", project]);
      if (code) return code;
    }
  }
  if (release) return integrations(suites, true);
  return selected.size ? integrations(selected, false) : 0;
}

process.exitCode = main(process.argv.slice(2));
