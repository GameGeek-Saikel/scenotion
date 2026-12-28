/** @jsxImportSource preact */
import { dragTime } from "../../../../editor/workspace/timeAxis";
import { useApplication } from "@scenotion/ui";
import { useState } from "preact/hooks";
import { Languages } from "lucide-preact";
import { mediaKind, type Junction } from "../../../../src/narration/transitions";
import { runtime } from "../../../../editor/plugins/state";
import { t } from "../../../../editor/i18n/messages";
import { trackGesture } from "../../../../editor/workspace/TrackGesture";
import { applyPreset, blocked, change, cuts, cutsFor, dragging, focused, select, type Point } from "./actions";
import { locale } from "../../../../editor/narration/studio";

export const dragType = "application/x-scenotion-transition";

function Block({ point, duration }: { point: Point; duration: number }) {
  const { player } = useApplication();
  const [draft, setDraft] = useState<number>();
  const { active, spec, cut } = point;
  const preset = spec && runtime.transitions.get(spec.preset);
  const name = preset ? t(preset.title) : spec?.preset ?? t("fxHardCut");
  const width = draft ?? (active ? active.end - active.start : 0);
  const title = name + (width ? " · " + Number(width.toFixed(3)) + " s" : "");
  function resize(e: PointerEvent, sign: number) {
    e.stopPropagation();
    if (e.button !== 0 || !spec || blocked(point)) return;
    e.preventDefault();
    player.togglePlayback(false);
    select(point);
    const lane = (e.currentTarget as HTMLElement).closest<HTMLElement>(".lane")!;
    const view = lane.closest(".scroll")!;
    const start = dragTime(e.clientX, view);
    const fps = player.status.fps;
    const size = (event: PointerEvent) => {
      const delta = (dragTime(event.clientX, view) - start) * duration / lane.clientWidth;
      const frames = Math.round((width + sign * 2 * delta) * fps);
      return Math.max(0.01, Math.min(60, 2 * point.before, 2 * point.after, Math.max(1, frames) / fps));
    };
    trackGesture(e, event => setDraft(size(event)), () => setDraft(undefined), event => {
      if (Math.abs(dragTime(event.clientX, view) - start) > 1)
        change(point, { ...spec, duration: size(event) });
    });
  }
  return <button class="fx-block" data-transition={spec?.preset ?? "cut"} title={title}
    aria-label={title} aria-pressed={focused.value?.key === point.key}
    data-local={point.localized || undefined} data-hard={!spec || undefined}
    style={{ insetInlineStart: 100 * cut / duration + "%", width: 100 * width / duration + "%" }}
    onPointerDown={e => e.stopPropagation()}
    onClick={() => {
      if (blocked(point)) return;
      player.togglePlayback(false);
      select(point);
    }}>
    {spec && <i class="fx-edge fx-start" onPointerDown={e => resize(e, -1)} />}
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 0L100 30M0 30L100 0" vector-effect="non-scaling-stroke" />
    </svg>
    <span>{point.localized && <Languages />}{draft === undefined ? name : title}</span>
    {spec && <i class="fx-edge fx-end" onPointerDown={e => resize(e, 1)} />}
  </button>;
}

export function Lane({ kind, lane, duration, ids, language }: {
  language?: string;
  kind: Junction["kind"]; lane: number; duration: number; ids?: string[];
}) {
  const { player } = useApplication();
  const preset = dragging.value;
  if (!duration) return null;
  const all = language && language !== locale.value ? cutsFor(language) : cuts.value;
  const points = all.filter(c => c.kind === kind && c.lane === lane && (!ids || ids.includes(c.left)));
  const targets = preset && points.filter(c => !blocked(c) && preset.kind === mediaKind(c));
  return <>
    {points.filter(c => c.spec || c.localized).map(point => <Block key={point.key} point={point} duration={duration} />)}
    {targets?.map(point => (
      <div class="fx-target" key={point.key} data-cut={point.key} style={{ insetInlineStart: 100 * point.cut / duration + "%" }}
        onDragOver={e => {
          if (!e.dataTransfer?.types.includes(dragType)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          e.currentTarget.dataset.over = "";
        }}
        onDragLeave={e => { delete e.currentTarget.dataset.over; }}
        onDrop={e => {
          e.preventDefault();
          if (!preset || e.dataTransfer?.getData(dragType) !== preset.id) return;
          dragging.value = null;
          player.togglePlayback(false);
          applyPreset(point, preset);
          player.requestSeek(Math.round(point.cut * player.status.fps));
        }} />
    ))}
  </>;
}
