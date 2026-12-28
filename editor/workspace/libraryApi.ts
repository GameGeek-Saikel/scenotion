import type { Catalog } from "../../src/narration/library";
import { BASE, readJson } from "../narration/api";
import { t } from "../i18n/messages";
import { getEditorLocale } from "../i18n";

export const lib = (key: string) => t("lib_" + key);
export const getCatalog = async () => readJson<Catalog>(await fetch(BASE + "/library"));
export async function post<T = unknown>(path: string, value: object) {
  return readJson<T>(
    await fetch(BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    }),
  );
}
export const command = <T = unknown>(action: string, args: object = {}) =>
  post<T>("/library", { action, ...args });
export const choose = async (folder = "") =>
  (await post<{ folder: string }>("/folder", { folder, uiLocale: getEditorLocale() })).folder;
