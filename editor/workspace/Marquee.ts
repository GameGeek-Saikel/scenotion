import { trackGesture } from "./TrackGesture";

/** Hit-test the full range, including rows that scrolled past the starting edge. */
function intersecting(group: HTMLElement, box: DOMRect) {
  const hits: HTMLElement[] = [];
  for (const clip of group.querySelectorAll<HTMLElement>(".lane:not([inert]) [data-clip-key]:not(:disabled)")) {
    const rect = clip.getBoundingClientRect();
    if (rect.right > box.left && rect.left < box.right && rect.bottom > box.top && rect.top < box.bottom)
      hits.push(clip);
  }
  return hits;
}

export function startMarquee(
  e: PointerEvent,
  commit: (clips: HTMLElement[], dragged: boolean) => void,
) {
  const strip = e.currentTarget as HTMLElement;
  const group = (e.target as Element).closest<HTMLElement>(".track-group");
  if (!group) return;
  const view = strip.parentElement!;
  const outline = strip.querySelector<HTMLElement>(".clip-marquee")!;
  const startX = e.clientX + view.scrollLeft;
  const startY = e.clientY - group.getBoundingClientRect().top + group.scrollTop;
  let hits = new Set<HTMLElement>();
  trackGesture(e, (pointer) => {
    const area = group.getBoundingClientRect();
    const bounds = view.getBoundingClientRect();
    const x = startX - view.scrollLeft;
    const y = area.top + startY - group.scrollTop;
    const endX = Math.max(bounds.left, Math.min(bounds.right, pointer.clientX));
    const endY = Math.max(area.top, Math.min(area.bottom, pointer.clientY));
    const box = new DOMRect(Math.min(x, endX), Math.min(y, endY),
      Math.max(1, Math.abs(x - endX)), Math.max(1, Math.abs(y - endY)));
    const next = new Set(intersecting(group, box));
    for (const clip of hits) if (!next.has(clip)) clip.removeAttribute("data-marquee-hit");
    for (const clip of next) if (!hits.has(clip)) clip.setAttribute("data-marquee-hit", "");
    hits = next;
    const top = Math.max(area.top, box.top);
    outline.hidden = false;
    outline.style.left = box.left - strip.getBoundingClientRect().left + "px";
    outline.style.top = top - bounds.top + "px";
    outline.style.width = box.width + "px";
    outline.style.height = Math.max(1, Math.min(area.bottom, box.bottom) - top) + "px";
  }, () => {
    outline.hidden = true;
    for (const clip of hits) clip.removeAttribute("data-marquee-hit");
  }, (_, dragged) => commit([...hits], dragged), { group, marquee: true });
}
