import { parse, serialize, uniqueIdentifier, validate } from "@cliff-format/core";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { extract, plugins, routing } from "./extract.mjs";

const sourceLocale = "en-US";
const coreGroups = { editor: "Workspace", native: "MotionCanvas", scenes: "Scenes" };
const header = (clan, locale) => `CLIFF 1.2
namespace: scenotion
clan: ${clan}
source-language: en-US
target-language: ${locale}
format: mf2
`;
export const catalogPath = (clan, locale) => (Object.hasOwn(coreGroups, clan) ? "" : "plugins/" + clan + "/")
  + "locales/" + locale + "/" + clan + ".cliff";

function check(raw, file) {
  const issues = validate(raw);
  if (issues.length) throw Error(file + ": " + JSON.stringify(issues.slice(0, 3)));
}

function load(clan, locale) {
  const file = catalogPath(clan, locale);
  if (!existsSync(file)) return { file, doc: parse(header(clan, locale)) };
  const raw = readFileSync(file, "utf8");
  check(raw, file);
  const doc = parse(raw);
  const h = doc.header;
  if (doc.specVersion !== "1.2" || h.namespace !== "scenotion" || h.clan !== clan ||
      h.sourceLanguage !== sourceLocale || h.targetLanguage !== locale || h.format !== "mf2")
    throw Error(file + ": unexpected CLIFF header");
  return { file, raw, doc };
}

function groupOf(doc, path) {
  let group = doc.groups.find(g => g.path === path);
  if (!group) {
    group = parse(header("editor", sourceLocale) + "\n[" + path + "]\ntype: label\n").groups[0];
    doc.groups.push(group);
  }
  return group;
}

function newEntry(id, source) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(id)) throw Error("Invalid CLIFF ID: " + id);
  return parse(header("editor", sourceLocale) + "\n[Workspace]\ntype: label\n\n<" + id +
    ">\nsource: " + JSON.stringify(source) + "\nstatus: initial\n").groups[0].entries[0];
}

function updateSource(entry, source, english) {
  if (entry.source === source) return;
  if (english && entry.target === entry.source) entry.target = source;
  else if (entry.target !== undefined) entry.status = "translated";
  entry.source = source;
}

export function writeChanged(file, value) {
  if (existsSync(file) && readFileSync(file, "utf8").replaceAll("\r\n", "\n") === value) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, value);
}

// Index the entire language before moving entries so a change of ownership keeps translations.
function index(docs, route) {
  const rows = new Map();
  for (const [clan, { file, doc }] of docs) {
    for (const group of doc.groups) {
      if (Object.hasOwn(coreGroups, clan) ? group.path !== coreGroups[clan] :
        !["Workspace", "Scenes", "Manifest"].includes(group.path)) throw Error(file + ": " + group.path);
      for (const entry of group.entries) {
        const key = [group.path === "Manifest" ? clan : "", group.path, entry.id].join("/");
        if (rows.has(key)) throw Error(key + " in both " + file + " and " + rows.get(key).file);
        const owner = group.path === "Workspace" || group.path === "Scenes" ? route(group.path, entry.id) : undefined;
        rows.set(key, { file, entry, group: group.path, clan: owner ?? clan });
      }
    }
  }
  return rows;
}

export function catalogs({ sync = false, report = false } = {}) {
  const list = plugins();
  const route = routing(list);
  const languages = readdirSync("locales", { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
  for (const locale of [sourceLocale, "zh-CN"])
    if (!languages.includes(locale)) throw Error("Missing locales/" + locale);
  const clans = [...Object.keys(coreGroups), ...list.map(p => p.slug)];
  const files = new Map();
  const references = extract(list);
  let master;
  for (const lang of [sourceLocale, ...languages.filter(l => l !== sourceLocale)]) {
    const docs = new Map(clans.map(c => [c, load(c, lang)]));
    const rows = index(docs, route);
    if (lang === sourceLocale) {
      master = rows;
      for (const [clan, group] of Object.entries(coreGroups)) {
        if (!docs.get(clan).doc.groups.some(g => g.path === group))
          throw Error(catalogPath(clan, lang) + ": missing " + group);
      }
      for (const { slug, labels } of list) {
        for (const id of labels) {
          const key = slug + "/Manifest/" + id;
          if (!rows.has(key)) throw Error(catalogPath(slug, sourceLocale) + ": missing " + key);
        }
      }
      const declared = new Map();
      const native = new Map([...rows.values()].filter(r => r.group === "MotionCanvas")
        .map(r => [r.entry.source, r.entry.id]));
      const used = new Set(native.values());
      for (const ref of references) {
        if (ref.group === "MotionCanvas") {
          if (!native.has(ref.text))
            native.set(ref.text, uniqueIdentifier("native_" + ref.text.replace(/[^A-Za-z0-9]+/g, "_"), used));
          ref.id = native.get(ref.text);
        }
        if (!ref.id || ref.text === undefined) continue;
        const { id, text, group, owner, file, line } = ref;
        const key = "/" + group + "/" + id;
        if (declared.has(key) && declared.get(key) !== text) throw Error(file + ":" + line + " conflicting source " + key);
        declared.set(key, text);
        if (rows.has(key)) updateSource(rows.get(key).entry, text, true);
        else {
          const entry = newEntry(id, text);
          entry.target = text;
          entry.status = "final";
          rows.set(key, { clan: route(group, id) ?? owner ?? (group === "Scenes" ? "scenes" : "editor"), group, entry });
        }
      }
      for (const ref of references) {
        if (!ref.id) continue;
        const row = rows.get("/" + ref.group + "/" + ref.id);
        if (!row && report) { ref.missingSource = true; continue; }
        if (!row) throw Error(ref.file + ":" + ref.line + " missing English source for " + ref.id);
        ref.clan = row.clan;
        ref.source = row.entry.source;
      }
    }
    for (const [key, row] of rows) {
      if (!master.has(key)) throw Error(row.file + ": missing en-US entry " + key + ". Restore the source before syncing.");
    }
    for (const { doc } of docs.values()) for (const group of doc.groups) group.entries = [];
    for (const [key, { clan, group, entry: base }] of master) {
      const { doc } = docs.get(clan);
      const old = rows.get(key)?.entry;
      const entry = old ?? newEntry(base.id, base.source);
      updateSource(entry, base.source, false);
      groupOf(doc, group).entries.push(entry);
    }
    for (const { file, doc, raw } of docs.values()) {
      doc.groups = doc.groups.filter(g => g.entries.length);
      const text = serialize(doc);
      if (raw?.replaceAll("\r\n", "\n") !== text) {
        check(text, file);
        if (!sync) throw Error(file + ": run npm run catalogs:sync");
      }
      files.set(file, { doc, text });
    }
  }
  // No disk writes until every document and reference has passed validation.
  return { files, references, languages, list };
}
