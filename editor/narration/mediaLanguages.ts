import { computed, signal } from "@preact/signals";
import { mediaOwners } from "../../src/narration/localizedMedia";
import { languageName } from "../../src/narration/model";
import { t } from "../i18n/messages";
import { availableLanguages, runtime } from "../plugins/state";
import { locale, state } from "./session";

export const localImport = signal(false);
export const mediaLanguages = computed(() => availableLanguages(state.value?.script.settings));
export const mediaLanguage = computed(() => localImport.value && mediaLanguages.value.length > 1
  ? locale.value : undefined);
export const owners = computed(() => {
  const data = state.value;
  return data && runtime.providers.video ? mediaOwners(data.script, data.videos) : new Map<string, string>();
});

export function visibleMedia(file: string, language = locale.value) {
  const scope = owners.value.get(file);
  return !scope || scope === "*" || scope === language;
}

export const languageAssets = computed(() => state.value?.videos.filter(asset => visibleMedia(asset.file)) ?? []);

export function mediaLabel(file: string) {
  if (mediaLanguages.value.length < 2) return "";
  const tag = owners.value.get(file);
  return " · " + (tag && tag !== "*" ? languageName(tag) : t("compareCommon"));
}
