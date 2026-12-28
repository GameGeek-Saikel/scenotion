import { timeX } from "./timeAxis";
import { snapping } from "./shared";

type Span = { start: number; end: number };

/** Snap in screen pixels so the capture distance stays constant at every zoom. */
export function clipSnap(
  fixed: Span[], moving: Span[], head: number, zoom: number, fps: number,
) {
  const edges = [...new Set([0, head, ...fixed.flatMap(c => [c.start, c.end])])].sort((a, b) => a - b);
  const points = [...new Set(moving.flatMap(c => [c.start, c.end]))];
  const first = Math.min(...points);
  return (dx: number, alt: boolean, across = false) => {
    const raw = Math.max(-first, dx / zoom);
    if (!dx && !across) return { delta: 0, guide: undefined };
    if (!alt && snapping.peek()) {
      if (across && Math.abs(dx) <= 12) return { delta: 0, guide: moving[0].start };
      let distance = 7 / zoom;
      let guide: number | undefined;
      let delta = raw;
      for (const point of points) {
        const at = point + raw;
        let lo = 0, hi = edges.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (edges[mid] < at) lo = mid + 1;
          else hi = mid;
        }
        for (const edge of edges.slice(Math.max(0, lo - 1), lo + 1)) {
          const diff = Math.abs(edge - at);
          if (diff > distance || edge - point < -first) continue;
          distance = diff;
          guide = edge;
          delta = edge - point;
        }
      }
      if (guide !== undefined) return { delta, guide };
    }
    const start = moving[0].start;
    const aligned = fps && dx ? Math.round((start + raw) * fps) / fps - start : raw;
    return { delta: Math.max(-first, aligned), guide: undefined };
  };
}

export function showEdit(strip: HTMLElement, event: MouseEvent, label: string, bounds = strip.getBoundingClientRect()) {
  strip.dataset.editMode = label;
  strip.style.setProperty("--edit-x", timeX(event.clientX, bounds) + "px");
  strip.style.setProperty("--edit-y", Math.max(0, event.clientY - bounds.top - 38) + "px");
}

export function showSnap(strip: HTMLElement, time: number | undefined, zoom: number) {
  const line = strip.querySelector<HTMLElement>(".snap-guide")!;
  line.hidden = time === undefined;
  if (time !== undefined) line.style.insetInlineStart = time * zoom + "px";
}
