import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix as path } from "node:path";
import { marked } from "marked";
import { expect, it } from "vitest";

const docs = new Map<string, string>();
for (const root of [".", "docs"]) {
  for (const name of readdirSync(root)) {
    if (!name.endsWith(".md")) continue;
    const file = path.join(root, name);
    docs.set(file, readFileSync(file, "utf8"));
  }
}

it("links to existing repository files and Markdown sections", () => {
  const headings = new Map<string, Set<string>>();
  const links: [string, string][] = [];
  for (const [file, text] of docs) {
    const ids = new Set<string>();
    headings.set(file, ids);
    marked.walkTokens(marked.lexer(text), token => {
      if (token.type === "heading") {
        const base = token.text.toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu, "").replaceAll(" ", "-");
        let id = base;
        for (let n = 1; ids.has(id); n++) id = base + "-" + n;
        ids.add(id);
      }
      if (token.type === "link" || token.type === "image") links.push([file, token.href]);
      if (token.type === "html") {
        for (const match of token.text.matchAll(/(?:href|src)="([^"]+)"/g)) links.push([file, match[1]]);
      }
    });
  }
  const broken: string[] = [];
  for (const [file, href] of links) {
    if (/^(?:[a-z]+:|\/\/)/i.test(href)) continue;
    const [relative, fragment] = decodeURIComponent(href).split("#");
    const target = relative ? path.join(path.dirname(file), relative.split("?")[0]) : file;
    if (!existsSync(target) || (fragment && headings.has(target) && !headings.get(target)!.has(fragment)))
      broken.push(file + " → " + href);
  }
  expect(broken).toEqual([]);
});

const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

it("points to existing npm scripts, Node entry points and unit test files", () => {
  const missing: string[] = [];
  for (const [file, text] of docs) {
    for (const [, name] of text.matchAll(/\bnpm run ([\w:-]+)/g))
      if (!Object.hasOwn(scripts, name)) missing.push(file + " → " + name);
    for (const [, script] of text.matchAll(/\bnode (scripts\/[\w./-]+\.mjs)\b/g))
      if (!existsSync(script)) missing.push(file + " → " + script);
    for (const [, test] of text.matchAll(/\b(tests\/[\w./-]+\.test\.ts)\b/g))
      if (!existsSync(test)) missing.push(file + " → " + test);
  }
  expect(missing).toEqual([]);
});

it("exposes one npm test entry and lists the modules used in the docs", () => {
  expect(Object.keys(scripts).filter(name => /^test(?::|$)/.test(name))).toEqual(["test"]);
  expect(scripts.test).toBe("node scripts/test.mjs");
  const list = spawnSync(process.execPath, ["scripts/test.mjs", "--list"], { encoding: "utf8" });
  expect(list.status, list.stderr).toBe(0);
  const modules = readdirSync("scripts/tests").filter(name => name.startsWith("test-") && name.endsWith(".mjs"))
    .map(name => name.slice(5, -4)).sort();
  expect(list.stdout.trim().split("\n").at(-1)?.split(/\s+/)).toEqual(modules);
  const valid = new Set(["unit", "watch", "types", "release", ...modules]);
  for (const [file, text] of docs) {
    // Check both inline examples and shell commands in fenced code blocks.
    for (const [, names] of text.matchAll(/\bnpm test -- ([a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*)*)(?=`|$)/gm))
      for (const name of names.split(" ")) expect(valid.has(name), file + " → " + name).toBe(true);
  }
});

it("rejects misspelled test modules before building or starting a suite", () => {
  const result = spawnSync(process.execPath, ["scripts/test.mjs", "localization", "typo"], { encoding: "utf8" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("typo");
  expect(result.stdout).toBe("");
});

const readmes = ["README.md", "README.en.md"];

it("uses only the Chinese default and English README at the repository root", () => {
  expect([...docs.keys()].filter(file => /^README(?:\..+)?\.md$/.test(file)).sort()).toEqual([...readmes].sort());
  expect(docs.get("README.md")).toContain("## 开始剪辑");
  expect(docs.get("README.en.md")).toContain("## Start editing");
});

it("documents the scoped npm package and the same three channels on every installation page", () => {
  for (const file of readmes) {
    const page = readFileSync(file, "utf8");
    const installs = [...page.matchAll(/npm install -g ([^\s`]+)/g)].map(match => match[1]);
    expect(installs.sort(), file).toEqual(["alpha", "beta", "latest"].map(tag => "@gamegeek-saikel/scenotion@" + tag));
    expect(page).toContain("scenotion start");
  }
});

const { packageReadme } = createRequire(import.meta.url)("../scripts/release/readme.mjs");

it("keeps the whole root README and resolves npm images, directories and sections at the release commit", () => {
  const root = docs.get("README.md")!;
  const ref = "a".repeat(64);
  const page: string = packageReadme(root, ref);
  const github = "https://github.com/GameGeek-Saikel/scenotion";
  const raw = "https://raw.githubusercontent.com/GameGeek-Saikel/scenotion/" + ref + "/";
  const blob = github + "/blob/" + ref + "/";
  const tree = github + "/tree/" + ref + "/";
  expect(page).toContain('src="' + raw + 'docs/assets/banner-scenotion.svg"');
  expect(page).toContain('href="' + blob + 'README.en.md"');
  expect(page).toContain('href="' + blob + 'README.md#开始剪辑"');
  expect(page).toContain("](" + blob + "docs/narration.md#时间轴工具栏)");
  expect(page).toContain("](" + tree + "src/narration)");
  expect(page.split(raw + "docs/assets/script-zh-CN.png")).toHaveLength(3);
  expect(page.replaceAll(blob + "README.md#", "#").replaceAll(blob, "./")
    .replaceAll(tree, "./").replaceAll(raw, "./")).toBe(root);
  marked.walkTokens(marked.lexer(page), token => {
    if (token.type === "image") expect(token.href.startsWith(raw)).toBe(true);
    if (token.type === "link") expect(token.href).toMatch(/^https:\/\//);
    if (token.type === "html") expect(token.text).not.toMatch(/(?:href|src)="(?!https:\/\/)/);
  });
});

it("links Chinese guides and their English translations in both directions", () => {
  const suffix = /\.en\.md$/;
  const translations = [...docs.keys()].filter(file => suffix.test(file));
  expect(translations).toContain("README.en.md");
  for (const translated of translations) {
    const main = translated.replace(suffix, ".md");
    expect(docs.get(main)).toContain("./" + path.basename(translated));
    expect(docs.get(translated)).toContain("./" + path.basename(main));
  }
});

it("lists the registered project entries in both README files", () => {
  const entries = readdirSync("src/projects").filter(name => name.endsWith(".ts")).map(name => "src/projects/" + name).sort();
  expect(entries.length).toBeGreaterThan(0);
  for (const file of readmes) {
    const listed = [...docs.get(file)!.matchAll(/`(src\/projects\/[^`]+\.ts)`/g)].map(m => m[1]).sort();
    expect(listed, file).toEqual(entries);
  }
});
