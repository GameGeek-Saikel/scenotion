import { parse, resolveEntry, serialize, validate, validateDocument, isAdvisory } from "@cliff-format/core";
import { createI18n } from "@cliff-format/i18n";
import type { Cliff } from "../../../src/plugins/sdk";

export default function activate(): Cliff {
  return {
    parse, resolveEntry, serialize, validate, createI18n,
    read(input, clan) {
      const doc = parse(input, { maxBytes: 1024 * 1024, maxEntries: 10000 });
      const issue = validateDocument(doc).find(item => !isAdvisory(item));
      if (issue) throw Error("CLIFF · " + issue.line + " · " + issue.message);
      if (!["1.1", "1.2"].includes(doc.specVersion) || doc.header.namespace !== "scenotion" || doc.header.clan !== clan)
        throw Error("Expected CLIFF 1.2 or 1.1 · scenotion." + clan);
      return doc;
    },
  };
}
