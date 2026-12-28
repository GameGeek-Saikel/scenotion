import { createHash } from "node:crypto";
import { builtinModules } from "node:module";
import path from "node:path";
import { build } from "esbuild";
import { fromBufferPromise } from "yauzl";
import { valid, validRange } from "semver";
import { z } from "zod";
import { accepts, bundledMotions, paletteKeys, pluginApi, type Entry, type Manifest } from "../src/plugins/catalog.ts";
import { slots, shortcutPattern } from "../src/plugins/extensions.ts";
import { HttpError } from "./files.ts";

const id = z.string().max(100).regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/);
const label = z.string().trim().min(1).max(100);
const range = z.string().trim().min(1).max(128).refine(v => validRange(v) !== null);
const deps = z.record(id, range);
const locale = z.string().max(64).refine(tag => {
  try { return Intl.getCanonicalLocales(tag)[0] === tag; } catch { return false; }
});
const messages = z.record(z.string().min(1).max(128), z.string().max(8192));
const entry = z.string().max(240).regex(/\.(?:m?js|ts)$/);
const color = z.string().regex(/^#[a-f\d]{6}$/i);
const column = z.number().min(14).max(46);
const row = z.number().min(18).max(74);
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
const textValue = z.string().max(1024);
const common = { label, description: z.string().max(400).optional() };
const field = z.discriminatedUnion("type", [
  z.strictObject({ ...common, type: z.literal("boolean"), default: z.boolean() }),
  z.strictObject({ ...common, type: z.literal("number"), default: z.number(), min: z.number().optional(), max: z.number().optional() }),
  z.strictObject({ ...common, type: z.literal("string"), default: textValue }),
  z.strictObject({ ...common, type: z.literal("select"), default: label, options: z.array(label).min(1).max(64) }),
]).refine(f => accepts(f, f.default), "Invalid default setting");
const limited = (v: object) => Object.keys(v).length <= 64;
export const pluginSettingsSchema = z.record(id, z.record(key,
  z.union([textValue, z.boolean(), z.number()])).refine(limited)).refine(v => Object.keys(v).length <= 512);
const imageName = /\.(png|jpe?g|webp)$/i;
const packageImage = z.string().max(240).refine(value =>
  imageName.test(value) && !/[\\:\x00-\x1f]/.test(value)
    && value.split("/").every(part => part && part !== "." && part !== ".."));
const preview = z.union([packageImage, z.string().max(2048).regex(/^https:\/\//i).refine(value => URL.canParse(value))]);
const transitionField = z.strictObject({
  label, min: z.number(), max: z.number(), step: z.number().positive(), initial: z.number(),
  options: z.array(label).min(2).max(32).optional(),
}).refine(f => f.initial >= f.min && f.initial <= f.max && f.min < f.max &&
  (!f.options || (f.min === 0 && f.max === f.options.length - 1 && f.step === 1 && Number.isInteger(f.initial))));
const preset = { id: z.string().max(197), title: label, duration: z.number().min(0.01).max(60) };
const gains = z.array(z.number().min(0).max(1)).min(2).max(16);
const transition = z.discriminatedUnion("kind", [
  z.strictObject({ ...preset, kind: z.literal("video"),
    fields: z.record(key.refine(k => !(k in Object.prototype)), transitionField).refine(limited).optional() }),
  z.strictObject({ ...preset, kind: z.literal("audio"), curve: z.union([z.enum(["linear", "equalPower"]),
    z.strictObject({ incoming: gains, outgoing: gains }).refine(({ incoming: a, outgoing: b }) =>
      a[0] === 0 && a.at(-1) === 1 && b[0] === 1 && b.at(-1) === 0),
  ]) }),
]);
export const manifestSchema = z.strictObject({
  id: id.refine(v => !v.startsWith("scenotion.")),
  name: label,
  author: label.optional(),
  icon: packageImage.optional(),
  version: label.refine(v => valid(v) === v),
  api: range,
  description: z.string().max(400).optional(),
  details: z.string().max(32768).optional(),
  previews: z.array(preview).max(12).optional(),
  settings: z.record(key, field).refine(limited).optional(),
  category: label,
  group: label,
  requires: deps.optional(),
  optional: deps.optional(),
  conflicts: z.array(id).max(100).optional(),
  entries: z.strictObject({
    shared: entry.optional(), editor: entry.optional(), render: entry.optional(),
    server: entry.optional(), worklet: entry.optional(), mix: entry.optional(),
  }).optional(),
  replaces: z.array(z.enum(slots)).max(slots.length).optional(),
  shortcuts: z.array(z.string().regex(shortcutPattern)).max(100).optional(),
  provides: z.array(z.enum(["appearance", "audio", "video", "color"])).max(4).optional(),
  motions: z.array(z.string().max(197)).max(128).optional(),
  transitions: z.array(transition).min(1).max(128).optional(),
  resources: z.strictObject({
    appearance: z.strictObject({
      accent: color.optional(),
      colors: z.partialRecord(z.enum(paletteKeys), color).optional(),
      icons: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
        z.string().max(4096).regex(/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9., +\-]*$/)).optional(),
      radius: z.number().min(0).max(32).optional(),
      controlRadius: z.number().min(0).max(24).optional(),
      fontSize: z.number().min(11).max(18).optional(),
      iconSize: z.number().min(12).max(26).optional(),
      density: z.enum(["compact", "comfortable"]).optional(),
      cards: z.enum(["flat", "raised"]).optional(),
      inspectorSide: z.enum(["left", "right"]).optional(),
      controls: z.enum(["start", "end"]).optional(),
      maximize: z.enum(["doubleClick", "disabled"]).optional(),
      keys: z.enum(["resolve", "classic"]).optional(),
      font: z.string().max(100).regex(/^[\p{L}\p{N} _-]+$/u).optional(),
      materials: column.optional(), inspector: column.optional(),
      fxLibrary: row.optional(), timeline: row.optional(),
    }).optional(),
    ui: z.strictObject({ locale: locale.refine(v => v !== "zh-CN"), name: label, messages }).optional(),
    video: z.strictObject({ locale, messages }).optional(),
  }).optional(),
}).refine(p => Object.keys(p.entries ?? {}).length + Object.keys(p.resources ?? {}).length + (p.transitions?.length ?? 0) > 0,
  "Provide an entry or resources").refine(p => {
  const { editor, render, mix, worklet } = p.entries ?? {};
  if (p.transitions && (new Set(p.transitions.map(t => t.id)).size !== p.transitions.length ||
    p.transitions.some(t => (t.kind === "video" && !render) || !t.id.startsWith(p.id + "/") ||
      !/^[A-Za-z0-9_-]{1,96}$/.test(t.id.slice(p.id.length + 1))))) return false;
  if ((p.provides?.includes("appearance") || p.replaces?.length || p.shortcuts?.length) && !editor) return false;
  if ([p.provides, p.replaces, p.shortcuts].some(list => list && new Set<string>(list).size !== list.length)) return false;
  if (p.provides?.includes("audio") ? !(editor && mix && worklet) : !!(mix || worklet)) return false;
  if ((p.provides?.some(kind => kind === "video" || kind === "color") || p.motions?.length) && !render) return false;
  return new Set(p.motions).size === (p.motions?.length ?? 0) &&
    (p.motions ?? []).every(name => bundledMotions.includes(name) ||
      (name.startsWith(p.id + "/") && /^[A-Za-z0-9_-]{1,96}$/.test(name.slice(p.id.length + 1))));
}, "Check provider entries and use <plugin.id>/<name> for motions and transitions");
export const selectionSchema = z.record(id, z.boolean()).refine(v => Object.keys(v).length <= 512);
export const profilesSchema = z.array(z.strictObject({ name: label, plugins: selectionSchema })).max(100);
export type Package = { manifest: Manifest; code: Partial<Record<Entry, string>>; images?: Record<string, string> };
export const digestOf = (data: Package) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const maxSize = 8 * 1024 * 1024;
const maxFiles = 256;
type FileData = { name: string } & ({ text: string } | { base64: string });

export function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
}

async function readArchive(base64: string) {
  const zip = await fromBufferPromise(Buffer.from(base64, "base64"), {
    strictFileNames: true, validateEntrySizes: true, lazyEntries: true,
  });
  const files: FileData[] = [];
  try {
    if (zip.entryCount > maxFiles) throw Error("Too many ZIP entries");
    let size = 0;
    for await (const item of zip.eachEntry()) {
      if (item.isEncrypted() || ((item.externalFileAttributes >>> 16) & 0xf000) === 0xa000)
        throw Error("Encrypted files and symbolic links are unsupported");
      if (item.fileName.endsWith("/")) continue;
      size += item.uncompressedSize;
      if (size > maxSize) throw Error("Plugin exceeds 8 MiB");
      const stream = await zip.openReadStreamPromise(item);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);
      files.push({ name: item.fileName, ...(imageName.test(item.fileName)
        ? { base64: buffer.toString("base64") } : { text: buffer.toString("utf8") }) });
    }
  } finally {
    zip.close();
  }
  return files;
}

// Resolve imports only against the submitted snapshot. Never load the user's esbuild config or npm scripts.
async function compile(files: Map<string, string>, name: string, target: Entry) {
  if (!files.has(name)) throw Error("Missing entry: " + name);
  const bundle = await build({
    entryPoints: [name], bundle: true, write: false, format: "esm",
    platform: target === "server" || target === "mix" ? "node" : "browser", target: "es2022",
    logLevel: "silent",
    plugins: [{
      name: "snapshot",
      setup(build) {
        build.onResolve({ filter: /.*/ }, args => {
          if ((target === "server" || target === "mix") && args.path.startsWith("node:") && builtinModules.includes(args.path.slice(5)))
            return { path: args.path, external: true };
          if (args.importer && !args.path.startsWith(".")) throw Error("Use relative imports or node: modules");
          const base = path.posix.join(path.posix.dirname(args.importer), args.path);
          const found = [base, base + ".ts", base + ".js", base + "/index.ts", base + "/index.js"]
            .find(file => files.has(file));
          if (!found) throw Error("Missing module: " + base);
          return { path: found, namespace: "snapshot" };
        });
        build.onLoad({ filter: /.*/, namespace: "snapshot" }, args => ({
          contents: files.get(args.path),
          loader: args.path.endsWith(".ts") ? "ts" : args.path.endsWith(".json") ? "json" : "js",
        }));
      },
    }],
  });
  return bundle.outputFiles[0].text;
}

export async function preparePackage(input: unknown): Promise<Package> {
  try {
    const upload = z.union([
      z.strictObject({ zip: z.string().min(1).max(12 * 1024 * 1024) }),
      z.strictObject({ files: z.array(z.union([
        z.strictObject({ name: z.string(), text: z.string() }),
        z.strictObject({ name: z.string(), base64: z.base64() }),
      ])).max(maxFiles) }),
    ]).parse(input);
    const raw = "zip" in upload ? await readArchive(upload.zip) : upload.files;
    const files = new Map<string, string>();
    const images: Record<string, string> = {};
    const names = new Set<string>();
    let bytes = 0;
    const root = raw.find(f => /^(?:[^/]+\/)?plugin\.json$/.test(f.name))?.name;
    if (!root) throw Error("Missing plugin.json");
    const prefix = root.slice(0, -"plugin.json".length);
    for (const file of raw) {
      bytes += "text" in file ? Buffer.byteLength(file.text) : Buffer.byteLength(file.base64, "base64");
      if (bytes > maxSize) throw Error("Plugin exceeds 8 MiB");
      const { name } = file;
      if (name.length > 240 || !name.startsWith(prefix) || /[\\:\x00-\x1f]/.test(name) ||
          name.split("/").some(part => !part || part === "." || part === "..") || names.has(name.toLowerCase()))
        throw Error("Invalid or duplicate path: " + name);
      const relative = name.slice(prefix.length);
      if ("text" in file) files.set(relative, file.text);
      else {
        if (!imageName.test(relative) || !imageType(Buffer.from(file.base64, "base64")))
          throw Error("Invalid preview image: " + relative);
        images[relative] = file.base64;
      }
      names.add(name.toLowerCase());
    }
    const manifest = manifestSchema.parse(JSON.parse(files.get("plugin.json")!.replace(/^\uFEFF/, "")));
    const code: Package["code"] = {};
    if (manifest.icon && !Object.hasOwn(images, manifest.icon)) throw Error("Missing icon: " + manifest.icon);
    for (const src of manifest.previews ?? []) {
      if (!/^https:\/\//i.test(src) && !Object.hasOwn(images, src)) throw Error("Missing preview: " + src);
    }
    for (const [target, name] of Object.entries(manifest.entries ?? {})) {
      code[target as Entry] = await compile(files, name, target as Entry);
    }
    return { manifest, code, ...(Object.keys(images).length && { images }) };
  } catch (e) {
    throw new HttpError(400, "Invalid plugin (API " + pluginApi + ") · " + String(e).slice(0, 500));
  }
}
