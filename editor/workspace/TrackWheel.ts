import { timeSign, timeX } from "./timeAxis";
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";

const sections = ["titles", "video", "audio"] as const;
type Section = typeof sections[number];
type SetHeight = (section: Section, height: number) => void;

export function useTrackHeights(root: RefObject<HTMLElement | null>, key: string): SetHeight {
  useLayoutEffect(() => {
    const style = root.current!.style;
    for (const section of sections) {
      const property = "--height-" + section;
      style.removeProperty(property);
      try {
        const height = Number(localStorage.getItem(key + "." + section));
        if (height >= 20 && height <= 160) style.setProperty(property, height + "px");
      } catch {
        // Use the responsive default if browser storage is unavailable.
      }
    }
  }, [root, key]);

  return (section, height) => {
    root.current!.style.setProperty("--height-" + section, height + "px");
    try {
      localStorage.setItem(key + "." + section, String(height));
    } catch {
      // Resizing still works for this session.
    }
  };
}

// The editor scrolls track headers and clips separately. Delivery uses one scroller per group.
function pairedGroup(group: HTMLElement) {
  const root = group.closest(".tracks");
  if (!root) return null;
  const column = group.closest(".strip") ? ".lanes" : ".strip";
  const section = group.matches(".subtitles") ? ".subtitles" : group.matches(".videos") ? ".videos" : ".audios";
  return root.querySelector<HTMLElement>(column + " " + section);
}

export function syncRows(e: Event) {
  const from = e.currentTarget as HTMLElement;
  const to = pairedGroup(from);
  if (to && to.scrollTop !== from.scrollTop) to.scrollTop = from.scrollTop;
}

function resizeTracks(target: Element, y: number, delta: number, setHeight: SetHeight) {
  const group = target.closest<HTMLElement>(".track-group, .dl-group");
  if (!group) return;
  const pair = pairedGroup(group);
  const headers = group.closest(".strip") ? pair : group;
  const first = headers?.querySelector<HTMLElement>(".track-label");
  if (!first) return;
  const height = first.getBoundingClientRect().height;
  const min = pair ? 26 : 22;
  const change = Math.min(160 - height, Math.max(min - height, -delta * 0.08));
  if (!change) return;

  // Keep the same point in the hovered row under the pointer as the rows grow.
  const row = target.closest<HTMLElement>(".dl-lane, .track-label, .lane");
  const before = row?.getBoundingClientRect();
  const section = group.matches(".videos, .dl-picture") ? "video"
    : group.matches(".audios, .dl-sounds") ? "audio" : "titles";
  // The title group is sized from its caption row, even when only narration is visible.
  const extra = first.matches(".narration") ? 6 : 0;
  setHeight(section, height + change - extra);
  if (row && before?.height) {
    const after = row.getBoundingClientRect();
    group.scrollTop += after.top + (y - before.top) * after.height / before.height - y;
  }
  if (pair) pair.scrollTop = group.scrollTop;
}

export function trackWheel(
  e: WheelEvent,
  view: HTMLElement,
  zoom: number,
  zoomTo: (zoom: number, x: number) => void,
  setHeight: SetHeight,
) {
  const target = e.target as Element;
  if (e.defaultPrevented || target.closest('[role="menu"]')) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.clientWidth : 1;
  // Some systems deliver Shift + wheel on the horizontal axis.
  const delta = (e.deltaY || e.deltaX) * unit;
  if (e.altKey || e.metaKey) {
    e.preventDefault();
    const anchor = Math.max(0, timeX(e.clientX, view.getBoundingClientRect()));
    zoomTo(zoom * Math.exp(-delta * 0.004), anchor);
  } else if (e.shiftKey) {
    e.preventDefault();
    resizeTracks(target, e.clientY, delta, setHeight);
  } else if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    e.preventDefault();
    view.scrollLeft += e.ctrlKey ? timeSign() * delta : e.deltaX * unit;
  }
  // Ordinary vertical scrolling stays native to the group under the pointer.
}
