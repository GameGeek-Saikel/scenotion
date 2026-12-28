import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "@cliff-format/core";
import { createI18n } from "@cliff-format/i18n";
import { builtins } from "../src/plugins/manifest.ts";

export const uiCatalogPaths: string[] = [];
function read(path: string, clan: string, tag: string) {
  const file = fileURLToPath(new URL("../" + path, import.meta.url));
  uiCatalogPaths.push(file);
  const doc = parse(readFileSync(file, "utf8"));
  if (doc.header.clan !== clan || doc.header.targetLanguage !== tag || doc.header.format !== "mf2")
    throw Error("Invalid UI catalog: " + path);
  return doc;
}

// Management screens still need labels for disabled plugins. Only load bundled data, never plugin code.
export const pluginUi: Record<string, Record<string, string>> = {};
for (const dir of readdirSync(new URL("../locales/", import.meta.url), { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const tag = dir.name;
  const messages: Record<string, string> = Object.create(null);
  const formatter = createI18n({ locale: tag, missing: "throw" });
  for (const plugin of builtins) {
    const clan = plugin.id.slice("scenotion.".length);
    const doc = read(`plugins/${clan}/locales/${tag}/${clan}.cliff`, clan, tag);
    for (const group of doc.groups) {
      if (group.path !== "Workspace" && group.path !== "Manifest") continue;
      for (const entry of group.entries) {
        const text = entry.target ?? (tag === "zh-CN" ? entry.source : undefined);
        if (text === undefined) continue;
        const id = group.path === "Manifest" ? "plugin:" + plugin.id + ":" + entry.id : entry.id;
        if (Object.hasOwn(messages, id)) throw Error("Duplicate plugin label: " + id);
        messages[id] = formatter.format(text, {}, { dialect: "mf2" });
      }
    }
  }
  pluginUi[tag] = messages;
}

// The recovery dictionary must also work with the language and CLIFF plugins disabled.
const catalog = read("locales/zh-CN/editor.cliff", "editor", "zh-CN");
const workspace = catalog.groups.find(group => group.path === "Workspace");
if (!workspace) throw Error("Missing CLIFF workspace catalog");
export const baseUi = {
  ...Object.fromEntries(workspace.entries.map(entry => [entry.id, entry.target ?? entry.source])),
  ...pluginUi["zh-CN"],
};
delete pluginUi["zh-CN"];
