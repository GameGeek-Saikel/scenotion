import { normalizeLanguageTag, type NarrationLocale } from "../../src/narration/model";
import { runtime } from "../plugins/state";

export type EditorLocale = string;
export type VideoLocale = NarrationLocale;

const EDITOR_KEY = "scenotion.editor.locale";
const VIDEO_KEY = "scenotion.narration.locale";

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function normalizeLocale(value: string | null | undefined): EditorLocale | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  for (const code of runtime.languages.keys()) if (code.toLowerCase() === normalized) return code;
  if (normalized === "zh" || normalized.startsWith("zh-")) return "zh-CN";
  if (runtime.languages.has("en-US") && (normalized === "en" || normalized.startsWith("en-"))) return "en-US";
  if (!normalized.includes("-"))
    return [...runtime.languages.keys()].find(code => code.split("-")[0] === normalized) ?? null;
  return null;
}

export function getEditorLocale(): EditorLocale {
  if (typeof window !== "undefined") {
    const fromUrl = normalizeLocale(new URLSearchParams(window.location.search).get("ui"));
    if (fromUrl) return fromUrl;
  }
  return normalizeLocale(readStorage(EDITOR_KEY)) ?? "zh-CN";
}

export function applyEditorLocale(doc: Document = document): void {
  const tag = getEditorLocale();
  const root = doc.documentElement;
  root.lang = tag;
  const locale = new Intl.Locale(tag);
  const info = (locale as Intl.Locale & { getTextInfo?(): { direction: string } }).getTextInfo?.();
  root.dir = info?.direction ?? (/^(Arab|Hebr|Thaa|Nkoo|Adlm|Syrc|Rohg)$/.test(locale.maximize().script ?? "") ? "rtl" : "ltr");
}

export function getVideoLocale(): VideoLocale {
  if (typeof window !== "undefined") {
    const raw = new URLSearchParams(window.location.search).get("locale");
    const fromUrl = normalizeLanguageTag(raw);
    if (fromUrl) return fromUrl;
  }
  const stored = readStorage(VIDEO_KEY) ?? readStorage("scenotion.videoLocale");
  return normalizeLanguageTag(stored) ?? "en-US";
}

function setUrlParam(key: string, value: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set(key, value);
  window.location.href = url.toString();
}

export function setEditorLocale(locale: EditorLocale): void {
  try {
    localStorage.setItem(EDITOR_KEY, locale);
  } catch {
    // Ignore restricted storage.
  }
  setUrlParam("ui", locale);
}

export function setVideoLocale(locale: VideoLocale): void {
  if (!window.dispatchEvent(new Event("scenotion:before-locale", { cancelable: true }))) return;
  try {
    localStorage.setItem(VIDEO_KEY, locale);
  } catch {
    // Ignore restricted storage.
  }
  const url = new URL(window.location.href);
  url.searchParams.set("locale", locale);
  history.replaceState(null, "", url);
  window.dispatchEvent(new CustomEvent("scenotion:locale", { detail: locale }));
}
