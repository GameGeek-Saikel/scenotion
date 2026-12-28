import { createRequire } from "node:module";
import { parse } from "bcp-47";
import { z } from "zod";
import { normalizeLanguageTag } from "../src/narration/model.ts";

const require = createRequire(import.meta.url);
type SubtagType = "language" | "extlang" | "script" | "region" | "variant";
type Subtag = { Prefix?: string[] };
const index: Record<string, Partial<Record<SubtagType, number>>> =
  require("language-subtag-registry/data/json/index.json");
const records: Subtag[] = require("language-subtag-registry/data/json/registry.json");
const ranges = Object.keys(index)
  .filter((key) => key.includes(".."))
  .map((key) => ({ bounds: key.split(".."), types: index[key] }));

function registered(tag: string, kind: SubtagType) {
  const lower = tag.toLowerCase();
  const range = ranges.find(({ bounds: [min, max], types }) =>
    types[kind] !== undefined && lower.length === min.length && lower >= min && lower <= max,
  );
  const id = index[lower]?.[kind] ?? range?.types[kind];
  return id === undefined ? undefined : records[id];
}

export function videoLanguage(value: unknown) {
  const tag = normalizeLanguageTag(value);
  if (!tag) return;
  const parts = parse(tag, { normalize: false });
  if (!parts) return;
  if (parts.type !== "language") return tag;
  if (!registered(parts.language, "language")) return;
  let prefix = parts.language;
  for (const extlang of parts.extendedLanguageSubtags) {
    if (!registered(extlang, "extlang")?.Prefix?.includes(prefix)) return;
    prefix += "-" + extlang;
  }
  if (parts.script && !registered(parts.script, "script")) return;
  if (parts.region && !registered(parts.region, "region")) return;
  if (parts.variants.some((variant) => !registered(variant, "variant"))) return;
  if (parts.extensions.some(({ singleton }) => singleton !== "t" && singleton !== "u")) return;
  return tag;
}

export const videoLanguageSchema = z.string().refine((tag) => videoLanguage(tag) === tag, {
  message: "Use a valid BCP 47 language tag",
});
