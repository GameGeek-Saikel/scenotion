import { transform, type Message } from "esbuild";
import { createHash } from "node:crypto";
import { SourceMap } from "node:module";
import ts from "@typescript/typescript6";
import type { NativeMotion } from "../src/motion/schema";

export type Diagnostic = {
  stage: "compile" | "runtime";
  message: string;
  line?: number;
  column?: number;
  excerpt?: string;
  seconds?: number;
};

export const libraries = {
  "@motion-canvas/core": "",
  "@motion-canvas/2d": "",
  "@scenotion/scene": "",
  "@scenotion/math": "scenotion.math",
  "@scenotion/three": "scenotion.three",
  three: "scenotion.three",
  "three/webgpu": "scenotion.three",
} as const;

export function fingerprint(scene: NativeMotion) {
  return createHash("sha256").update(JSON.stringify(scene)).digest("hex");
}

export type Compiled = { script: string; map: SourceMap; imports: string[] };
const cache = new Map<string, Compiled>();

// Transform one virtual source. Never pass author-controlled paths to the filesystem or module resolver.
export async function compileNative(scene: NativeMotion): Promise<Compiled | Diagnostic[]> {
  const hash = fingerprint(scene);
  const hit = cache.get(hash);
  if (hit) return hit;
  const file = ts.createSourceFile("scene.tsx", scene.code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = new Set<string>();
  const issues: Diagnostic[] = [];
  const error = (node: ts.Node, message: string) => {
    if (issues.length >= 12) return;
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
    issues.push({
      stage: "compile",
      line: line + 1,
      column: character + 1,
      message,
      excerpt: scene.code.split("\n")[line].slice(0, 240),
    });
  };
  let hasDefault = false;
  function visit(node: ts.Node) {
    if (ts.isExportAssignment(node) && !node.isExportEquals) hasDefault = true;
    if (
      ts.isExportDeclaration(node) &&
      node.exportClause &&
      ts.isNamedExports(node.exportClause) &&
      node.exportClause.elements.some((e) => e.name.text === "default")
    )
      hasDefault = true;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const spec = node.moduleSpecifier;
      if (spec && ts.isStringLiteral(spec)) {
        if (!Object.hasOwn(libraries, spec.text))
          error(spec, "Unsupported module. Use " + Object.keys(libraries).join(", "));
        else {
          const dependency = libraries[spec.text as keyof typeof libraries];
          if (dependency && !scene.requires?.includes(dependency)) error(spec, "Add " + dependency + " to requires");
          imports.add(spec.text);
        }
      }
    }
    if (
      ts.isImportEqualsDeclaration(node) ||
      (ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require")))
    )
      error(node, "Use static imports from the scene libraries");
    ts.forEachChild(node, visit);
  }
  try {
    const output = await transform(scene.code, {
      loader: "tsx",
      sourcefile: "scene.tsx",
      format: "cjs",
      jsx: "automatic",
      jsxImportSource: "@motion-canvas/2d/lib",
      target: "es2022",
      sourcemap: "external",
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } },
    });
    visit(file);
    if (!hasDefault) error(file, "Expected export default makeScene2D(function* (view) { ... })");
    if (issues.length) return issues;
    const result = { script: output.code, map: new SourceMap(JSON.parse(output.map)), imports: [...imports] };
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    cache.set(hash, result);
    return result;
  } catch (e) {
    const messages = (e as { errors?: Message[] }).errors;
    if (!messages?.length) return [{ stage: "compile", message: String(e).slice(0, 500) }];
    return messages
      .slice(0, 12)
      .map(({ text, location: l }) => ({
        stage: "compile",
        message: text,
        ...(l && { line: l.line, column: l.column + 1, excerpt: l.lineText.slice(0, 240) }),
      }));
  }
}

export function runtimeDiagnostic(
  value: unknown,
  compiled: Compiled,
  scene: NativeMotion,
  seconds: number,
): Diagnostic {
  const stack = value instanceof Error ? (value.stack ?? value.message) : String(value);
  const message = (value instanceof Error ? value.message : String(value)).split("\n")[0].slice(0, 500);
  const result: Diagnostic = { stage: "runtime", seconds, message };
  const match = /native-motion\.js:(\d+):(\d+)/.exec(stack);
  if (match) {
    const pos = compiled.map.findEntry(Number(match[1]) - 2, Number(match[2]) - 1);
    if ("originalLine" in pos) {
      result.line = pos.originalLine + 1;
      result.column = pos.originalColumn + 1;
      result.excerpt = scene.code.split("\n")[pos.originalLine]?.slice(0, 240);
    }
  }
  return result;
}
