import { readFileSync, readdirSync } from "node:fs";
import { posix as path } from "node:path";
import * as ts from "@typescript/typescript6";
import { expect, it } from "vitest";

type Dependency = ts.ImportDeclaration | ts.ExportDeclaration;

function typeOnly(node: Dependency) {
  if (ts.isExportDeclaration(node)) {
    const spec = node.exportClause;
    return node.isTypeOnly || (spec && ts.isNamedExports(spec) && spec.elements.every(e => e.isTypeOnly));
  }
  const clause = node.importClause;
  const spec = clause?.namedBindings;
  return clause?.isTypeOnly || (!clause?.name && spec && ts.isNamedImports(spec) && spec.elements.every(e => e.isTypeOnly));
}

// Use the TypeScript parser so that comments, snippets, and type references never
// become runtime edges. Lazy plugin entry points are loaded by the host at runtime.
function staticImports(file: string) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const imports: string[] = [];
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
    const spec = node.moduleSpecifier;
    if (spec && ts.isStringLiteral(spec) && !typeOnly(node)) imports.push(spec.text);
  }
  return imports;
}

it("keeps shared code independent of both hosts and static imports acyclic", () => {
  const graph = new Map<string, string[]>();
  for (const root of ["src", "editor", "server", "plugins"]) {
    for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (/\.tsx?$/.test(entry) && !entry.endsWith(".d.ts"))
        graph.set(root + "/" + entry.replaceAll("\\", "/"), []);
    }
  }
  function layerOf(file: string) {
    if (!file.startsWith("plugins/")) return file.split("/")[0];
    if (/\/src\/(server\/|mix\.ts)/.test(file)) return "server";
    if (/\/src\/(core[/.]|scenes\/|shared\.ts)/.test(file)) return "src";
    return "editor";
  }
  const violations: string[] = [];
  for (const [file, deps] of graph) {
    const layer = layerOf(file);
    for (const spec of staticImports(file)) {
      if (layer !== "server" && spec.startsWith("node:")) violations.push(file + " → " + spec);
      if (!spec.startsWith(".")) continue;
      const base = path.join(path.dirname(file), spec.split("?")[0]);
      const target = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map(s => base + s).find(f => graph.has(f));
      if (!target) continue;
      if (layerOf(target) !== "src" && layerOf(target) !== layer)
        violations.push(file + " → " + target);
      deps.push(target);
    }
  }
  const done = new Set<string>();
  const stack: string[] = [];
  function visit(file: string) {
    if (done.has(file)) return;
    const index = stack.indexOf(file);
    if (index >= 0) {
      violations.push([...stack.slice(index), file].join(" → "));
      return;
    }
    stack.push(file);
    for (const dependency of graph.get(file)!) visit(dependency);
    stack.pop();
    done.add(file);
  }
  for (const file of graph.keys()) visit(file);
  expect(violations).toEqual([]);
});
