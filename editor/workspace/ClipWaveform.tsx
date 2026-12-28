/** @jsxImportSource preact */
import { NarrationWaveform } from "@scenotion/ui";
import { useState } from "preact/hooks";
import { t } from "../i18n/messages";
import { locked } from "./shared";

export function ClipWaveform({
  gain, change, onPick, ...wave
}: Parameters<typeof NarrationWaveform>[0] & {
  gain: number;
  change: (gain: number) => void;
  onPick?: (additive: boolean) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const db = draft ?? gain;
  const position = db < 0 ? 50 - db * 0.65 : 50 - db * 1.6;
  const label = `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
  return (
    <>
      <span class="vo-wave"><NarrationWaveform {...wave} gain={db} /></span>
      <span
        class="clip-gain"
        aria-hidden="true"
        title={`${t("clipGainDrag")} · ${label}`}
        style={{ top: `calc((100% - var(--clip-label-height, 0px)) * ${position / 100})` }}
        data-adjusting={draft !== null}
        onPointerDown={(event) => {
          if (locked() || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          const line = event.currentTarget;
          const y = event.clientY;
          const at = (next: PointerEvent) =>
            Math.max(-60, Math.min(24, Math.round((gain + (y - next.clientY) * 0.35) * 10) / 10));
          line.setPointerCapture(event.pointerId);
          setDraft(gain);
          line.onpointermove = (next) => setDraft(at(next));
          line.onpointerup = (next) => {
            const value = at(next);
            if (locked()) return;
            if (Math.abs(y - next.clientY) < 2) onPick?.(next.ctrlKey || next.metaKey);
            else if (value !== gain) change(value);
          };
          line.onlostpointercapture = () => {
            line.onpointermove = line.onpointerup = null;
            setDraft(null);
          };
        }}
      >
        {draft !== null && <output>{label}</output>}
      </span>
    </>
  );
}
