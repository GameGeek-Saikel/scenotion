/** @jsxImportSource preact */
import { AudioLines } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { captionSource, setCaptionText } from "../../src/narration/model";
import type { TranscriptPreview } from "../../src/narration/transcription";
import { t } from "../i18n/messages";
import { action, edit, matchesTranscript, previewTranscript, target, transcribe } from "./studio";

/** Review a recorded line without changing its take or replacing its timing. */
export function TranscriptReview({ disabled }: { disabled: boolean }) {
  const [review, setReview] = useState<TranscriptPreview>();
  const [text, setText] = useState("");
  const current = review && matchesTranscript(review) ? review : undefined;
  useEffect(() => {
    if (review && !current) setReview(undefined);
  }, [review, current]);

  async function listen() {
    if (!target()?.text) return transcribe();
    const result = await previewTranscript();
    setText(result.candidate);
    setReview(result);
  }

  async function apply() {
    if (!current || !matchesTranscript(current)) throw Error(t("conflict"));
    await edit(script => {
      const line = script.lines.find(item => item.id === current.line);
      if (!line || line.text[current.locale] !== current.original) throw Error(t("conflict"));
      setCaptionText(line, current.locale, text.trim(), captionSource(script));
    });
    setReview(undefined);
  }

  if (!current) return (
    <button type="button" disabled={disabled} onClick={() => void action(listen)}>
      <AudioLines />{t("transcribe")}
    </button>
  );
  const { changes, numbersChanged, truncated } = current.comparison;
  return (
    <div class="transcript-review" role="group" aria-label={t("speechReview")}>
      <strong>{t("speechReview")}</strong>
      <div class="transcript-original" dir="auto">{current.original}</div>
      {numbersChanged && <div class="vo-warning" role="status">{t("speechNumbers")}</div>}
      {!!changes.length && <ul aria-label={t("speechChanges")}>
        {changes.map(({ original, candidate }, index) => (
          <li key={index}><del dir="auto">{original || "∅"}</del><span>→</span><ins dir="auto">{candidate || "∅"}</ins></li>
        ))}
      </ul>}
      {truncated && <small>{t("speechTruncated")}</small>}
      <label>{t("speechCandidate")}
        <textarea dir="auto" rows={3} maxLength={50000} disabled={disabled} value={text}
          onInput={event => setText(event.currentTarget.value)} />
      </label>
      <div class="narration-actions">
        <button type="button" disabled={disabled} onClick={() => setReview(undefined)}>{t("speechKeep")}</button>
        <button type="button" disabled={disabled || !text.trim() || text.trim() === current.original || text.length > 50000}
          onClick={() => void action(apply)}>{t("speechApply")}</button>
      </div>
    </div>
  );
}
