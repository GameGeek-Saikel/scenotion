/** @jsxImportSource preact */
import { signal } from "@preact/signals";
import { runCommand } from "../plugins/extensions";
import { shortcutTitle } from "./keymap";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  useApplication,
  useCurrentFrame,
  useDuration,
  usePlayerState,
  usePreviewSettings,
} from "@scenotion/ui";
import { Volume2, VolumeX } from "lucide-preact";
import { markerTime, type TimelineMarker } from "../../src/narration/model";
import type { StoryMarker } from "../../src/narration/storyboard";
import { t } from "../i18n/messages";
import { action, edit, phase, seekAfterEdit, state } from "../narration/studio";
import { locked, parseTimecode, time, timecode } from "./shared";
import { Suspense } from "preact/compat";
import { runtime } from "../plugins/state";
import { Dropdown } from "./Controls";

const markerColors = {
  Blue: "#49aaff", Cyan: "#23cbd6", Green: "#45cb64", Yellow: "#f1b936",
  Red: "#fc625a", Pink: "#ff68d2", Purple: "#a46bff", Magenta: "#d04f87",
  Rose: "#ffa4b5", Lavender: "#b7a4e5", Sky: "#93def4", Mint: "#94dc54",
  Lemon: "#e5ef70", Sand: "#d5a471", Cocoa: "#9a6e59", Cream: "#f2e6cf",
} as const;
const defaultMarkerColor = markerColors.Blue;
const details = (marker: TimelineMarker | number): TimelineMarker =>
  typeof marker === "number" ? { time: marker } : marker;

function MarkerIcon({ color, filled = true }: { color?: string; filled?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" fill={filled ? "currentColor" : "none"} style={{ color }} aria-hidden="true">
      <path d="M4 1.5h8l1.5 1.5v7.5L8 15l-5.5-4.5V3Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
    </svg>
  );
}

export function Monitor() {
  const { player, project } = useApplication();
  const { volume, muted } = usePlayerState();
  const dimKey = "scenotion.dim." + project.name;
  const [dim, setDim] = useState(() => localStorage.getItem(dimKey) === "true");
  const level = Math.min(1, dim ? volume * 10 : volume);
  const disabled = phase.value !== "idle";
  return (
    <div class="tool-group monitor" role="group" aria-label={t("monitorVolume")}>
      <button
        class="icon"
        disabled={disabled}
        title={shortcutTitle(t(muted ? "audioOn" : "audioOff"), "mute")}
        onClick={() => player.toggleAudio()}
      >
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(level * 100)}
        style={{ "--level": level * 100 + "%" }}
        disabled={disabled}
        title={t("monitorVolume") + " · " + Math.round(level * 100) + "%"}
        aria-label={t("monitorVolume")}
        onInput={(e) => player.setAudioVolume(e.currentTarget.valueAsNumber / (dim ? 1000 : 100))}
      />
      <button
        class="dim"
        aria-pressed={dim}
        title={t("dim")}
        disabled={disabled}
        onClick={() => {
          player.setAudioVolume(dim ? level : level / 10);
          localStorage.setItem(dimKey, String(!dim));
          setDim(!dim);
        }}
      >
        DIM
      </button>
      {runtime.loudness && <Suspense fallback={null}><runtime.loudness /></Suspense>}
    </div>
  );
}

const markerColor = signal<string>(defaultMarkerColor);
const requestedMarker = signal<number | undefined>(undefined);

export function useMarkerCommand() {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const duration = useDuration();
  return (nextColor?: string, mode: "toggle" | "add" | "edit" | "addEdit" | "remove" = "toggle") => {
    if (locked() || !duration) return;
    player.togglePlayback(false);
    const frame = player.onFrameChanged.current;
    const atFrame = (m: TimelineMarker | number) => Math.round(markerTime(m) * fps) === frame;
    const exists = state.peek()?.script.markers?.some(atFrame);
    if (exists && (mode === "edit" || mode === "addEdit" || mode === "add")) {
      requestedMarker.value = frame;
      return;
    }
    if (!exists && (mode === "edit" || mode === "remove")) return;
    if (nextColor) markerColor.value = nextColor;
    void action(async () => {
      await edit((script) => {
        const markers = script.markers ?? [];
        const here = markers.find(atFrame);
        if (here !== undefined) {
          script.markers = nextColor
            ? markers.map((m) => markerTime(m) === markerTime(here) ? { ...details(m), color: nextColor } : m)
            : markers.filter((m) => !atFrame(m));
        } else {
          script.markers = [...markers, { time: frame / fps, color: markerColor.peek() }]
            .sort((a, b) => markerTime(a) - markerTime(b));
        }
      });
      if (mode === "addEdit") requestedMarker.value = frame;
    });
  };
}

export function MarkerTools() {
  const change = useMarkerCommand();
  const { fps } = usePreviewSettings();
  const frame = useCurrentFrame();
  const duration = useDuration();
  const here = state.value?.script.markers?.find(m => Math.round(markerTime(m) * fps) === frame);
  const marked = here !== undefined;
  const ReferenceMenu = runtime.storyboard?.MarkerMenu;
  const active = marked ? details(here).color ?? defaultMarkerColor : markerColor.value;
  return (
    <div class="tool-group marker-tools">
      <button
        class="icon marker-toggle"
        aria-pressed={marked}
        title={t(marked ? "removeMarker" : "addMarker")}
        disabled={locked() || !duration}
        onClick={() => runCommand("marker", change)}
      >
        <MarkerIcon color={active} filled={marked} />
      </button>
      <Dropdown
        name="marker-colors"
        buttonClass="icon"
        label={t("markerColor")}
        role="menu"
        disabled={locked() || !duration}
      >
        {Object.entries(markerColors).map(([name, value]) => (
          <button type="button" key={name} role="menuitemradio" tabIndex={-1}
            aria-checked={active === value}
            onClick={() => runCommand("marker", () => change(value))}
          >
            {t("markerColor" + name)}
            <MarkerIcon color={value} />
          </button>
        ))}
      </Dropdown>
      {ReferenceMenu && state.value?.script.storyboard && <ReferenceMenu />}
    </div>
  );
}

export function RulerTicks({
  duration, width, viewport, left,
}: {
  duration: number;
  width: number;
  viewport: number;
  left: number;
}) {
  if (duration <= 0 || width <= 0) return null;
  const step =
    [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200].find(
      (s) => (s * width) / duration >= 82,
    ) ?? 14400;
  const interval = (step * width) / duration;
  const first = Math.max(0, Math.floor(left / interval) - 1);
  const count = Math.max(
    0,
    Math.min(Math.ceil(duration / step) - first, Math.ceil((viewport + 1024) / interval) + 2),
  );
  return (
    <>
      {Array.from({ length: count }, (_, j) => j + first).map((i) => (
        <span
          key={i}
          style={{
            insetInlineStart: ((i * step) / duration) * 100 + "%",
            width: (step / duration) * 100 + "%",
          }}
        >
          {time(i * step, step < 0.1 ? 2 : step < 1 ? 1 : 0)}
        </span>
      ))}
    </>
  );
}

export type RulerMarker = {
  frame: number;
  info: TimelineMarker;
  name: string;
  color: string;
  button: (shared: boolean) => preact.ComponentChildren;
};

export function RulerMarkers({
  duration, onSeek, disabled = false, width = 0, references = [],
}: {
  duration: number;
  width?: number;
  references?: StoryMarker[];
  onSeek?: (seconds: number) => void;
  disabled?: boolean;
}) {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const frames = useDuration();
  const [selected, setSelected] = useState<{ marker: TimelineMarker | number; anchor: HTMLButtonElement }>();
  const [color, setColor] = useState<string>(defaultMarkerColor);
  const anchors = useRef(new Map<number, HTMLButtonElement>());
  const request = requestedMarker.value;
  useLayoutEffect(() => {
    if (request === undefined || onSeek) return;
    requestedMarker.value = undefined;
    const anchor = anchors.current.get(request);
    const marker = state.peek()?.script.markers?.find(m => Math.round(markerTime(m) * fps) === request);
    if (anchor && marker !== undefined) {
      setColor(details(marker).color ?? defaultMarkerColor);
      setSelected({ marker, anchor });
    }
  }, [request]);
  const bubble = useRef<HTMLDivElement>(null);
  const draft = selected && details(selected.marker);
  useLayoutEffect(() => {
    const popup = bubble.current;
    if (!selected || !popup) return;
    const { anchor } = selected;
    const ruler = anchor.closest(".ruler")!;
    if (!popup.matches(":popover-open")) popup.showPopover();
    popup.querySelector<HTMLInputElement>('input[name="name"]')?.select();
    function position() {
      const rect = (anchor.closest(".ruler-stack") ?? anchor).getBoundingClientRect();
      const rulerRect = ruler.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      const width = popup!.offsetWidth;
      const above = rulerRect.top >= popup!.offsetHeight + 18 || rulerRect.top > innerHeight - rulerRect.bottom;
      const left = Math.min(Math.max(8, center - width / 2), innerWidth - width - 8);
      popup!.style.left = left + "px";
      popup!.style.top = (above ? Math.max(8, rulerRect.top - popup!.offsetHeight - 10) : rulerRect.bottom + 10) + "px";
      popup!.style.setProperty("--marker-arrow", Math.min(width - 14, Math.max(14, center - left)) + "px");
      popup!.dataset.side = above ? "above" : "below";
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(popup);
    observer.observe(ruler);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [selected]);
  function commit(marker?: TimelineMarker) {
    if (locked() || selected === undefined) return;
    void action(async () => {
      await edit((script) => {
        script.markers = script.markers?.flatMap((m) =>
          markerTime(m) === markerTime(selected.marker) ? (marker ? [marker] : []) : [m])
          .sort((a, b) => markerTime(a) - markerTime(b));
      });
      bubble.current?.hidePopover();
    });
  }
  const pins: RulerMarker[] = [];
  const ranges = [];
  const limit = onSeek ? Math.round(duration * fps) : frames;
  const References = runtime.storyboard?.Markers;
  for (const [index, marker] of (state.value?.script.markers ?? []).entries()) {
    const info = details(marker);
    const frame = Math.round(info.time * fps);
    if (duration <= 0 || frame > limit) continue;
    const name = info.name || `${t("marker")} ${index + 1}`;
    const label = [name, timecode(frame, fps), info.notes, info.keywords?.join(", ")].filter(Boolean).join("\n");
    const length = Math.max(1, Math.round((info.duration ?? 0) * fps));
    const left = (100 * frame) / fps / duration + "%";
    const color = info.color ?? defaultMarkerColor;
    const key = `${info.time}-${index}`;
    if (length > 1) ranges.push(<div key={"range-" + key} class="ruler-marker-range" aria-hidden="true" style={{
      insetInlineStart: left, width: (100 * Math.min(length, frames - frame + 1)) / fps / duration + "%", color,
    }} />);
    pins.push({
      frame, info, name, color,
      button: shared => (
        <button
          key={key}
          class="ruler-marker"
          ref={node => { if (node) anchors.current.set(frame, node); else anchors.current.delete(frame); }}
          disabled={disabled || locked()}
          style={{ insetInlineStart: shared ? undefined : left, color }}
          aria-label={label}
          title={shared ? undefined : label}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            if (onSeek) return onSeek(frame / fps);
            player.togglePlayback(false);
            seekAfterEdit(frame / fps);
            setColor(color);
            setSelected({ marker, anchor: e.currentTarget });
          }}
        >
          <MarkerIcon />
        </button>
      ),
    });
  }
  return (
    <>
      {ranges}
      {References && references.length > 0 && width > 0 && duration > 0 && !onSeek
        ? <References duration={duration} width={width} references={references} pins={pins} editing={!!selected} />
        : pins.map(pin => pin.button(false))}
      {draft && (
        <div ref={bubble} popover="auto" class="marker-editor" role="dialog" aria-label={t("marker")}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={e => {
            if (e.key !== "Escape" || e.isComposing) return;
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.hidePopover();
            const anchor = selected?.anchor;
            (anchor?.closest(".ruler-stack")?.querySelector("button") ?? anchor)?.focus({ preventScroll: true });
          }}
          onToggle={(e) => { if (!e.currentTarget.matches(":popover-open")) setSelected(undefined); }}>
          <form key={draft.time} onInput={(e) => {
            if (!(e.target instanceof HTMLInputElement) || !["time", "duration"].includes(e.target.name)) return;
            for (const name of ["time", "duration"]) {
              (e.currentTarget.elements.namedItem(name) as HTMLInputElement).setCustomValidity("");
            }
          }} onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const timeInput = form.elements.namedItem("time") as HTMLInputElement;
            const lengthInput = form.elements.namedItem("duration") as HTMLInputElement;
            const start = parseTimecode(timeInput.value, fps);
            const length = parseTimecode(lengthInput.value, fps);
            const duplicate = start !== undefined && state.value?.script.markers?.some((marker) =>
              markerTime(marker) !== draft.time && Math.round(markerTime(marker) * fps) === start);
            if (start === undefined || start > frames || duplicate) {
              timeInput.setCustomValidity(t(duplicate ? "markerDuplicateTime" : "markerInvalidTime"));
              timeInput.reportValidity();
              return;
            }
            if (!length || start + length > frames + 1) {
              lengthInput.setCustomValidity(t("markerInvalidDuration"));
              lengthInput.reportValidity();
              return;
            }
            const fields = new FormData(form);
            const keywords = [...new Set(String(fields.get("keywords")).split(/[,，、]/)
              .map((word) => word.trim().slice(0, 80)).filter(Boolean))].slice(0, 40);
            commit({ time: start / fps, duration: length / fps, color, name: String(fields.get("name")).trim(),
              notes: String(fields.get("notes")).trim(), keywords });
          }}>
            <header><h2>{t("marker")}</h2></header>
            <div class="marker-timing">
              <label>{t("markerTime")}<input name="time" defaultValue={timecode(Math.round(draft.time * fps), fps)} /></label>
              <label>{t("markerDuration")}<input name="duration" defaultValue={timecode(Math.max(1, Math.round((draft.duration ?? 0) * fps)), fps)} /></label>
            </div>
            <label>{t("markerName")}<input name="name" maxLength={120} defaultValue={draft.name ?? ""} autoFocus /></label>
            <label>{t("markerNotes")}<textarea name="notes" maxLength={4000} rows={4} defaultValue={draft.notes ?? ""} /></label>
            <label>{t("markerKeywords")}<input name="keywords" maxLength={3278} defaultValue={draft.keywords?.join(", ") ?? ""} /></label>
            <div class="marker-palette" role="group" aria-label={t("markerColor")}>
              {Object.entries(markerColors).map(([name, value]) => (
                <button type="button" key={name} title={t("markerColor" + name)}
                  aria-label={t("markerColor" + name)} aria-pressed={color === value}
                  onClick={() => setColor(value)}>
                  <MarkerIcon color={value} />
                </button>
              ))}
            </div>
            <footer>
              <button type="button" disabled={locked()} onClick={() => commit()}>{t("removeMarker")}</button>
              <button type="submit" class="primary" disabled={locked()}>{t("markerDone")}</button>
            </footer>
          </form>
        </div>
      )}
    </>
  );
}
