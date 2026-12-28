import { createSignal } from "@motion-canvas/core";
import { enUS, zhCN, type MessageKey } from "./scenes.generated";
import { localeSignal, type Locale } from "./locale";

export type { MessageKey } from "./scenes.generated";
export type MessageParams = Record<string, string | number>;

const catalogs: Record<Locale, Record<MessageKey, string>> = {
  "en-US": enUS,
  "zh-CN": zhCN,
};

const extended = new Map<string, Record<string, string>>();
const videoLanguage = createSignal("");
export function setSceneMessages(language: string, messages: Record<string, string>) {
  extended.set(language, { ...extended.get(language), ...messages });
}
const projectMessages = createSignal<Record<string, string>>({});
export function selectSceneLanguage(language: string, overrides?: Record<string, string>) {
  projectMessages(overrides ?? {});
  videoLanguage(language);
}
export function formatMessage(
  template: string,
  params?: MessageParams,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export function translate(
  locale: Locale,
  key: MessageKey,
  params?: MessageParams,
): string {
  const template = catalogs[locale]?.[key] ?? enUS[key] ?? key;
  return formatMessage(template, params);
}

export function t(key: MessageKey, params?: MessageParams, source?: string): string {
  const locale = localeSignal();
  const value = projectMessages()[key] ?? extended.get(videoLanguage())?.[key];
  return formatMessage(value ?? catalogs[locale]?.[key] ?? enUS[key] ?? source ?? key, params);
}
