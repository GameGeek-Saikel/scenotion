/** @jsxImportSource preact */
import type { RefObject } from "preact";
import { ResizeHandle } from "./ResizeHandle";
import { useState, useLayoutEffect } from "preact/hooks";
import { t } from "../i18n/messages";

export type TrackRows = [number, number, number];
const trackRowMinimums = [32, 44, 40];

function loadTrackRows(key: string): TrackRows | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      Array.isArray(saved) &&
      saved.length === 3 &&
      saved.every((value) => typeof value === "number" && Number.isFinite(value) && value > 0)
    ) {
      const total = saved[0] + saved[1] + saved[2];
      return [saved[0] / total, saved[1] / total, saved[2] / total];
    }
  } catch {
    /* Ignore unreadable saved sizes. */
  }
  return null;
}

export function useTrackRows(key: string, rowSizes: () => TrackRows | null) {
  const [trackRows, setTrackRows] = useState<TrackRows | null>(() => loadTrackRows(key));
  function storeRows(rows: TrackRows | null) {
    setTrackRows(rows);
    if (rows) localStorage.setItem(key, JSON.stringify(rows));
    else localStorage.removeItem(key);
  }
  function changeRows(start: TrackRows, boundary: 0 | 1, delta: number): TrackRows {
    const next: TrackRows = [start[0], start[1], start[2]];
    const first = boundary;
    const second = boundary + 1;
    const span = start[first] + start[second];
    if (span <= trackRowMinimums[first] + trackRowMinimums[second]) return next;
    const size = Math.max(
      trackRowMinimums[first],
      Math.min(start[first] + delta, span - trackRowMinimums[second]),
    );
    next[first] = size;
    next[second] = span - size;
    return next;
  }
  function dragRows(boundary: 0 | 1, event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = rowSizes();
    if (!start) return;
    const total = start[0] + start[1] + start[2];
    const handle = event.currentTarget as HTMLElement;
    let latest = start;
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = (move) => {
      latest = changeRows(start, boundary, move.clientY - event.clientY);
      setTrackRows([latest[0] / total, latest[1] / total, latest[2] / total]);
    };
    const finish = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      storeRows([latest[0] / total, latest[1] / total, latest[2] / total]);
    };
    handle.onpointerup = finish;
    handle.onpointercancel = finish;
  }
  function keyRows(boundary: 0 | 1, event: KeyboardEvent) {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const start = rowSizes();
    if (!start) return;
    const total = start[0] + start[1] + start[2];
    const next = changeRows(start, boundary, step * (event.shiftKey ? 32 : 8));
    storeRows([next[0] / total, next[1] / total, next[2] / total]);
  }

  function splitter(boundary: 0 | 1, top?: number) {
    const label = t(boundary === 0 ? "resizeCaptionTracks" : "resizeVideoTracks");
    return (
      <div
        class="track-splitter"
        style={top === undefined ? { gridRow: boundary + 3, top: 0 } : { top: top + "px" }}
        role="separator"
        aria-orientation="horizontal"
        aria-label={label}
        title={label}
        tabIndex={0}
        onPointerDown={(e) => dragRows(boundary, e)}
        onKeyDown={(e) => keyRows(boundary, e)}
        onDblClick={() => storeRows(null)}
      />
    );
  }
  return { trackRows, splitter };
}

export function useTrackLabels(root: RefObject<HTMLDivElement | null>, key: string, initial = 236) {
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem(key));
    return Number.isFinite(stored) && stored > 0 ? stored : null;
  });
  const [max, setMax] = useState(480);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width)
        setMax(Math.floor(Math.min(480, entry.contentRect.width * 0.48)));
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const min = Math.min(164, initial, max);
  const preferred = Math.min(initial, max / 2);
  const labelWidth = Math.round(Math.max(min, Math.min(max, width ?? preferred)));
  const labelSplitter = (
    <ResizeHandle
      className="track-label-splitter"
      vertical
      label={t("resizeTrackLabels")}
      min={min}
      max={max}
      value={labelWidth}
      reset={() => {
        setWidth(null);
        localStorage.removeItem(key);
      }}
      resize={(value, save) => {
        setWidth(Math.round(value));
        if (save) localStorage.setItem(key, String(Math.round(value)));
      }}
    />
  );
  return { labelWidth, labelSplitter };
}
