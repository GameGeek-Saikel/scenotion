import { ids } from "../../src/plugins/catalog";
import { languageName } from "../../src/narration/model";
import { getEditorLocale } from "./locale";
import { runtime } from "../plugins/state";

declare const __SCENOTION_BASE_UI__: Record<string, string>;
const chinese = __SCENOTION_BASE_UI__;

export function messages(locale = getEditorLocale()) {
  return (id: string, source?: string) => runtime.translations.get(locale)?.[id] ?? chinese[id] ?? source ?? id;
}

let base: Map<string, string> | undefined;
let dictionaries: typeof runtime.translations | undefined;
export let t = messages();

export function setProjectMessages(custom?: Record<string, Record<string, string>>) {
  if (!runtime.services.has(ids.ui) || (!custom && !base)) return;
  base ??= new Map(runtime.languages);
  dictionaries ??= new Map(runtime.translations);
  runtime.languages = new Map(base);
  runtime.translations = new Map(dictionaries);
  for (const [tag, data] of Object.entries(custom ?? {})) {
    if (tag === "zh-CN") continue;
    runtime.languages.set(tag, languageName(tag));
    runtime.translations.set(tag, { ...dictionaries.get(tag), ...data });
  }
  t = messages();
}
