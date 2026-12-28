/// <reference types="vite/client" />

import type { Cliff, Context } from "../../../src/plugins/sdk";

declare const __SCENOTION_PLUGIN_UI__: Record<string, Record<string, string>>;

export const interfaceLanguages = {
  "ja-JP": "日本語", "ko-KR": "한국어", "ar-SA": "العربية", "es-ES": "Español",
  "fr-FR": "Français", "pt-BR": "Português", "ru-RU": "Русский", "de-DE": "Deutsch",
};
const catalogs = import.meta.glob<string>("../../../locales/*/editor.cliff", { query: "?raw", import: "default", eager: true });

export default function activate(ctx: Context) {
  const core = ctx.service<Cliff>("scenotion.cliff")!;
  for (const [tag, name] of Object.entries({ "en-US": "English", ...interfaceLanguages })) {
    const doc = core.read(catalogs["../../../locales/" + tag + "/editor.cliff"], "editor");
    if (doc.header.targetLanguage !== tag) throw Error("Unexpected editor locale " + tag);
    const entries = doc.groups[0].entries.filter(e => e.target !== undefined);
    const i18n = core.createI18n({ locale: tag, resources: [doc], missing: "throw" });
    const scope = i18n.scope({ namespace: "scenotion", clan: "editor", group: "Workspace" });
    const messages = Object.fromEntries(entries.map(e => [e.id, scope.t(e.id).render()]));
    ctx.language(tag, name, { ...messages, ...__SCENOTION_PLUGIN_UI__[tag] });
  }
}
