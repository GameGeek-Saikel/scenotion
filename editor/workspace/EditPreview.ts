import { timeSign } from "./timeAxis";
import type { Item } from "../../src/narration/clipSelection";
import { planMedia } from "../../src/narration/mediaEdit";
import type { NarrationScript } from "../../src/narration/model";
import type { Timeline } from "../../src/narration/timeline";

/** A splice previews intact clips at their new positions until the pointer is released. */
export function editPreview(strip: HTMLElement, script: NarrationScript, track: Timeline, zoom: number) {
  const nodes = new Map(Array.from(strip.querySelectorAll<HTMLElement>("[data-clip-key]"),
    node => [node.dataset.clipKey!, node] as const));
  const rows = new Map<string, { group: HTMLElement; top: number; height: number }>();
  for (const lane of strip.querySelectorAll<HTMLElement>("[data-video-lane],[data-audio-lane]")) {
    const id = lane.dataset.videoLane !== undefined ? "v" + lane.dataset.videoLane : "a" + lane.dataset.audioLane;
    rows.set(id, { group: lane.parentElement!, top: lane.offsetTop, height: lane.offsetHeight });
  }
  const changed = new Set<HTMLElement>();
  const marks: HTMLElement[] = [];
  let used = 0;
  function mark(item: Item, start: number, end: number, mode: "overwrite" | "insert" | "asset") {
    if (end <= start + 1e-6) return;
    const row = rows.get((item.key.startsWith("original:") ? "a" : "v") + item.lane);
    if (!row) return;
    const el = marks[used] ??= document.createElement("div");
    used++;
    el.dataset.editRange = mode;
    el.style.insetInlineStart = start * zoom + "px";
    el.style.width = (end - start) * zoom + "px";
    el.style.top = row.top + "px";
    el.style.height = row.height + "px";
    if (el.parentElement !== row.group) row.group.appendChild(el);
  }

  function restore(node: HTMLElement) {
    delete node.dataset.editShift;
    node.style.removeProperty("translate");
    changed.delete(node);
  }
  function clear() {
    changed.forEach(restore);
    for (const mark of marks) mark.remove();
    marks.length = 0;
    delete strip.dataset.editBlocked;
  }

  function draw(items: Item[], moving: ReadonlySet<string>, insert: boolean, asset = false) {
    const plan = planMedia(script, track, items, moving, insert);
    if (!plan || typeof plan === "string") {
      clear();
      if (plan) strip.dataset.editBlocked = "";
      return plan;
    }
    delete strip.dataset.editBlocked;
    used = 0;
    const shifted = new Set<HTMLElement>();
    const audioShifts = new Map<string, number>();
    function translate(key: string, shift: number) {
      const node = nodes.get(key);
      if (!node) return;
      shifted.add(node);
      changed.add(node);
      node.dataset.editShift = "";
      node.style.translate = timeSign() * shift * zoom + "px";
    }
    if (asset || plan.insert) {
      for (const c of plan.placed) mark(c, c.start, c.end, asset ? "asset" : "insert");
    }
    for (const [item, pieces] of plan.changes) {
      if (!plan.insert) {
        // Mark the complement of the retained pieces, including linked streams.
        let start = item.start;
        for (const p of pieces) {
          mark(item, start, p.start, "overwrite");
          start = p.end;
        }
        mark(item, start, item.end, "overwrite");
        continue;
      }
      translate(item.key, pieces[0].shift);
      if (item.key.startsWith("original:")) audioShifts.set(item.key, pieces[0].shift);
    }
    if (audioShifts.size) {
      for (const c of items) {
        if (!c.link || !c.key.startsWith("caption:")) continue;
        const shift = audioShifts.get(c.link);
        if (shift !== undefined) translate(c.key, shift);
      }
    }
    for (const node of changed) if (!shifted.has(node)) restore(node);
    while (marks.length > used) marks.pop()!.remove();
  }
  return { draw, clear };
}
