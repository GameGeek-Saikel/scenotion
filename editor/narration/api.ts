import type { NarrationLocale, VoiceTake, VoiceTakePatch } from "../../src/narration/model";
import { t } from "../i18n/messages";

import { BASE } from "./endpoint";
export { BASE };

/** The media bin and source monitor play the published MP4 directly. */
export function footageUrl(query: URLSearchParams) {
  if (!query.has("audio") && document.createElement("video")
      .canPlayType('video/mp4; codecs="av01.0.13M.08, mp4a.40.2"') === "probably")
    query.set("av1", "1");
  return "/footage?" + query;
}

export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    let message = text;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      message = parsed.error ?? text;
    } catch {
      // Keep the raw text.
    }
    if (response.status === 409 && message.includes("scenotion.formats")) message = t("pluginFormatsOff");
    if (response.status === 415 && response.url.includes("/footage?"))
      message = t("ps_transcodeFailed");
    if (response.status === 422 && response.url.includes("/recognize?"))
      message = t("noSpeech");
    if (response.status === 422 && response.url.includes("/take?")) message = t("badAudio");
    if (response.status === 422 && response.url.includes("/footage?"))
      message = t(response.url.includes("audio=1") ? "badAudio" : "videoError");
    if (response.status === 409 && response.url.includes("/studio?")) message = t("changed");
    if (response.status === 413 && response.url.includes("/footage?")) message = t("largeFile");
    throw new RequestError(message || t("requestError"), response.status);
  }
  return (await response.json()) as T;
}

function params(project: string, locale: NarrationLocale): URLSearchParams {
  return new URLSearchParams({ project, locale });
}

export async function uploadTake({
  project,
  locale,
  lineId,
  duration,
  blob,
}: {
  project: string;
  locale: NarrationLocale;
  lineId: string;
  duration: number;
  blob: Blob;
}): Promise<VoiceTake> {
  const query = params(project, locale);
  query.set("line", lineId);
  query.set("duration", String(duration));
  const response = await fetch(BASE + "/take?" + query, {
    method: "POST",
    headers: { "Content-Type": blob.type || "audio/webm" },
    body: blob,
  });
  const result = await readJson<{ take: VoiceTake }>(response);
  return result.take;
}

export async function updateTake({
  project,
  locale,
  lineId,
  takeId,
  revision,
  patch,
}: {
  project: string;
  locale: NarrationLocale;
  lineId: string;
  takeId: string;
  revision?: string;
  patch: VoiceTakePatch;
}): Promise<VoiceTake> {
  const response = await fetch(BASE + "/take", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project, locale, lineId, takeId, revision, ...patch }),
  });
  const result = await readJson<{ take: VoiceTake }>(response);
  return result.take;
}

export async function removeTake({
  project,
  locale,
  lineId,
  takeId,
}: {
  project: string;
  locale: NarrationLocale;
  lineId: string;
  takeId: string;
}): Promise<void> {
  const query = params(project, locale);
  query.set("line", lineId);
  query.set("take", takeId);
  const response = await fetch(BASE + "/take?" + query, { method: "DELETE" });
  await readJson<{ deleted: string }>(response);
}

export function audioUrl({
  project,
  locale,
  lineId,
  takeId,
}: {
  project: string;
  locale: NarrationLocale;
  lineId: string;
  takeId: string;
}): string {
  const query = params(project, locale);
  query.set("line", lineId);
  query.set("take", takeId);
  return BASE + "/audio?" + query;
}

export function sourceAudioUrl(project: string, file: string, stream: number): string {
  return BASE + "/source-audio?" + new URLSearchParams({ project, file, stream: String(stream) });
}

export function waveformUrl(project: string, file: string, stream: number): string {
  return BASE + "/waveform?" + new URLSearchParams({ project, file, stream: String(stream) });
}
