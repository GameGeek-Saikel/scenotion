/** @jsxImportSource preact */
import { timeSign, dragTime } from "./timeAxis";
import { toFrame } from "../../src/narration/frames";
import type { Signal } from "@preact/signals";
import { trackGesture } from "./TrackGesture";
import { useEffect, useRef } from "preact/hooks";
import { useApplication, usePreviewSettings } from "@scenotion/ui";
import { Brackets, ChevronDown, Ellipsis } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { t } from "../i18n/messages";
import { seekAfterEdit, state } from "../narration/studio";
import { runCommand } from "../plugins/extensions";
import { runtime } from "../plugins/state";
import { selectClips } from "./BoxEdit";
import { Dropdown } from "./Controls";
import { actionFor, keyLabel, type Action } from "./keymap";
import { locked, needsVideo, timecode } from "./shared";
import { changeMarks, clipAt, effectiveRange, markerDestination, moveEdge, type Marks, type Range, type TimedClip } from "./timelineRange";

type Props = {
  clipboard?: ComponentChildren;
  marks: Signal<Marks>;
  duration: number;
  selected?: Range;
  clips: readonly TimedClip[];
  root: { current: HTMLElement | null };
  fit(): void;
  zoom(delta: number): void;
  deliver(range: Range): void;
};

export function RangeBand({ marks, duration, scale }: Pick<Props, "marks" | "duration"> & { scale: number }) {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const range = effectiveRange(marks.value, duration);
  if (!range) return null;
  const { start, end } = range;
  const first = toFrame(start, fps);
  const last = toFrame(end, fps) - 1;
  function handle(edge: "start" | "end") {
    if (marks.value[edge] === undefined) return null;
    const left = edge === "start";
    const at = left ? first : last;
    const label = t(left ? "dl_in" : "dl_out");
    const command = left ? "markIn" : "markOut";
    return <i role="slider" tabIndex={locked() ? -1 : 0} class={left ? "in-point" : "out-point"}
      title={label + " · " + timecode(at, fps)} aria-label={label}
      aria-valuemin={left ? 0 : first} aria-valuemax={left ? last : toFrame(duration, fps) - 1}
      aria-valuenow={at} aria-valuetext={timecode(at, fps)}
      onKeyDown={e => {
        if (locked() || e.defaultPrevented || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return;
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const next = at + timeSign() * (e.key === "ArrowRight" ? 1 : -1);
        runCommand(command, () => { marks.value = moveEdge(marks.peek(), edge, next, fps, duration); });
      }}
      onPointerDown={e => {
        e.stopPropagation();
        if (e.button !== 0 || locked()) return;
        e.preventDefault();
        const scroll = e.currentTarget.closest<HTMLElement>(".scroll")!;
        const initial = marks.peek();
        const origin = dragTime(e.clientX, scroll);
        runCommand(command, () => {
          player.togglePlayback(false);
          trackGesture(e, event => {
            const delta = Math.round((dragTime(event.clientX, scroll) - origin) * fps / scale);
            marks.value = delta ? moveEdge(initial, edge, at + delta, fps, duration) : initial;
          }, cancelled => { if (cancelled) marks.value = initial; }, () => {});
        });
      }} />;
  }
  return <div class="edit-range" data-in={first} data-out={last}
    style={{ insetInlineStart: start * scale + "px", width: (end - start) * scale + "px" }}>
    {handle("start")}
    {handle("end")}
  </div>;
}

export function TimelineCommands({ marks, duration, selected, clips, root, fit, zoom, deliver, clipboard }: Props) {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const range = effectiveRange(marks.value, duration);
  const last = Math.max(0, toFrame(duration, fps) - 1);
  const frame = () => Math.min(last, player.onFrameChanged.current);
  const seek = (at: number) => {
    player.togglePlayback(false);
    seekAfterEdit(Math.min(last, Math.max(0, at)) / fps);
  };
  const script = state.value?.script;
  const markers = [...(script?.markers ?? []), ...(runtime.storyboard?.markers(script?.storyboard) ?? [])];
  const jump = (forward: boolean) => {
    const at = markerDestination(markers, frame(), fps, last, forward);
    if (at !== undefined) seek(at);
  };
  const select = (all: boolean) => {
    const nodes = root.current?.querySelectorAll<HTMLElement>(".lane:not([inert]) [data-clip-key]:not(:disabled)");
    selectClips(new Set(all && nodes ? Array.from(nodes, el => el.dataset.clipKey!) : []));
  };
  const actions: Partial<Record<Action, () => void>> = {
    selectAll: () => select(true), deselect: () => select(false),
    previousMarker: () => jump(false), nextMarker: () => jump(true),
    gotoTimecode: () => root.current?.querySelector<HTMLInputElement>(".ruler-timecode")?.focus(),
    fitTimeline: fit, zoomIn: () => zoom(2), zoomOut: () => zoom(0.5),
    markClip: () => {
      const clip = clipAt(clips, frame(), fps);
      if (clip) marks.value = clip;
    },
    markSelection: () => {
      if (selected) marks.value = { start: selected.start, end: selected.end };
    },
    gotoIn: () => { if (range) seek(toFrame(range.start, fps)); },
    gotoOut: () => { if (range) seek(toFrame(range.end, fps) - 1); },
  };
  for (const command of ["markIn", "markOut", "clearIn", "clearOut", "clearRange"] as const) {
    actions[command] = () => {
      if (duration || command.startsWith("clear"))
        marks.value = changeMarks(marks.peek(), command, frame(), fps, duration);
    };
  }
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || locked()) return;
      const name = actionFor(event);
      const run = name && latest.current[name];
      if (!name || !run || (event.target as Element).closest?.("input:not(.preview-seek), textarea, select, dialog, [contenteditable]") ||
          document.querySelector("dialog[open], .dropdown:popover-open, .marker-editor:popover-open, .strip[data-selecting], .tracks[data-dragging-track]")) return;
      event.preventDefault();
      if (!event.repeat || name === "zoomIn" || name === "zoomOut") runCommand(name, run);
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, []);

  const item = (name: Action, label: string, disabled = false) =>
    <button role="menuitem" data-command={name} disabled={disabled}
      onClick={() => runCommand(name, actions[name]!)}>
      {t(label)}<kbd>{keyLabel(name)}</kbd>
    </button>;
  const first = range && toFrame(range.start, fps);
  const end = range && toFrame(range.end, fps);
  return <Dropdown role="menu" label={clipboard ? t("clipClipboard") + " · " + t("editRange") : t("editRange")}
    name="range-menu" disabled={locked()} buttonClass={range ? "has-range" : ""}
    trigger={clipboard ? <Ellipsis /> : <><Brackets /><ChevronDown /></>}>
    {clipboard && <>{clipboard}<hr /></>}
    {first !== undefined && end !== undefined && <div class="range-summary">
      <strong>{timecode(first, fps)} – {timecode(end - 1, fps)}</strong>
      <span>{t("rangeLength")} · {timecode(end - first, fps)}</span>
    </div>}
    {item("markIn", "dl_in", !duration)}
    {item("markOut", "dl_out", !duration)}
    {item("markClip", "markClip", !clips.length)}
    {item("markSelection", "markSelection", !selected)}
    <hr />
    {item("gotoIn", "gotoIn", !range)}
    {item("gotoOut", "gotoOut", !range)}
    {item("clearIn", "clearIn", marks.value.start === undefined)}
    {item("clearOut", "clearOut", marks.value.end === undefined)}
    {item("clearRange", "clearRange", marks.value.start === undefined && marks.value.end === undefined)}
    <hr />
    <button role="menuitem" class="range-deliver" disabled={!range || needsVideo() || !!runtime.issues.length}
      onClick={() => range && runCommand("delivery.range", () => deliver(range))}>{t("deliverRange")}</button>
  </Dropdown>;
}
