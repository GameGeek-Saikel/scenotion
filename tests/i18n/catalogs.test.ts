import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse } from "@cliff-format/core";
import { strFromU8, unzipSync } from "fflate";
import { expect, it } from "vitest";

it("syncs plugin catalogs without losing translations, and rejects conflicting sources before writing", () => {
  const root = mkdtempSync(join(tmpdir(), "scenotion-cliff-"));
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  const run = (action: string) => execFileSync(process.execPath, [resolve("scripts/build/catalogs.mjs"), action],
    { cwd: root, windowsHide: true, stdio: "pipe" });
  const path = (tag: string) => "plugins/cover/locales/" + tag + "/cover.cliff";
  try {
    const config = "plugins/cover/plugin.json";
    put(config, readFileSync(config, "utf8"));
    for (const name of ["README.md", "icon.svg", "src/editor.tsx", ...JSON.parse(read(config)).previews]) put("plugins/cover/" + name, "");
    for (const dir of ["editor", "src"]) mkdirSync(join(root, dir));
    for (const tag of ["en-US", "zh-CN"]) {
      for (const file of [path(tag), ...["editor", "native", "scenes"].map(c => "locales/" + tag + "/" + c + ".cliff")])
        put(file, readFileSync(file, "utf8"));
    }
    mkdirSync(join(root, "locales/fr-FR"));
    const source = "plugins/cover/src/Example.tsx";
    put(source, 't("cvExample", "Example"); t(dynamicId);');
    run("extract");
    expect(JSON.parse(read("output/cliff-references.json")).references[1].expression).toBe("dynamicId");
    expect(read(path("en-US"))).not.toContain("<cvExample>");
    run("sync");
    const french = path("fr-FR");
    expect(read(french)).toContain('<cvExample>\nsource: "Example"\nstatus: initial');
    put(french, read(french).replace('source: "Example"\nstatus: initial', 'source: "Example"\ntarget: "Exemple"\nstatus: final'));
    put(source, 't("cvExample", "Sample");');
    run("export");
    const saved = read(french);
    expect(saved).toContain('source: "Sample"\ntarget: "Exemple"\nstatus: translated');
    const zip = unzipSync(readFileSync(join(root, "output/scenotion-cliff.zip")));
    expect(Object.keys(zip)).toHaveLength(12);
    expect(strFromU8(zip[french])).toBe(saved);
    expect(parse(read("locales/en-US/editor.cliff")).groups[0].entries.some(e => e.id === "cvExample")).toBe(false);
    put(source, "");
    run("sync");
    expect(read(french)).toBe(saved);
    put(source, 't("cvExample", "One"); t("cvExample", "Two");');
    expect(() => run("sync")).toThrow(/conflicting source/);
    expect(read(french)).toBe(saved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
