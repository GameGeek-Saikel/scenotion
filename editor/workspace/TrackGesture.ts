import { timeSign, timeScroll, scrollTime } from "./timeAxis";
function edgeSpeed(point: number, start: number, size: number, margin: number) {
  const edge = Math.min(margin, size / 4);
  if (!edge) return 0;
  const distance = point - Math.max(start + edge, Math.min(start + size - edge, point));
  return Math.max(-1, Math.min(1, distance / edge));
}

/** Keep scrolling and recomputing the drag even when the pointer stays still. */
export function edgeScroll<T extends MouseEvent>(
  view: HTMLElement, draw: (event: T) => void, group?: HTMLElement, origin?: PointerEvent,
) {
  let pointer: T;
  let frame = 0;
  let previous = 0;
  let remainderX = 0;
  let remainderY = 0;

  function scroll(now: number) {
    frame = 0;
    if (!view.isConnected || group?.isConnected === false) return;
    const bounds = view.getBoundingClientRect();
    // A horizontal edit on a partially visible row should stay on that row.
    const area = !origin || Math.abs(pointer.clientY - origin.clientY) >= 4
      ? group?.getBoundingClientRect() : undefined;
    const vertical = area && origin && Math.abs(pointer.clientX - origin.clientX) <= 12;
    const vx = vertical ? 0 : timeSign() * edgeSpeed(pointer.clientX, bounds.left, bounds.width, 56) * 1080;
    const vy = area ? edgeSpeed(pointer.clientY, area.top, area.height, 32) * 520 : 0;
    const x = timeScroll(view);
    const y = group?.scrollTop ?? 0;
    const pan = vx < 0 ? x > 0 : vx > 0 && x < view.scrollWidth - view.clientWidth - 0.5;
    const rows = group && (vy < 0 ? y > 0 : vy > 0 && y < group.scrollHeight - group.clientHeight - 0.5);
    if (!pan && !rows) return;

    const dt = Math.min(0.04, Math.max(0, now - previous) / 1000);
    previous = now;
    const dx = pan ? remainderX + vx * dt : 0;
    const dy = rows ? remainderY + vy * dt : 0;
    if (pan) scrollTime(view, x + dx);
    if (rows) group.scrollTop = y + dy;
    // Browsers can round scroll offsets to whole pixels.
    const movedX = timeScroll(view) - x;
    const movedY = (group?.scrollTop ?? 0) - y;
    remainderX = dx - movedX;
    remainderY = dy - movedY;
    frame = requestAnimationFrame(scroll);
    if (movedX || movedY) draw(pointer);
  }

  return {
    update(event: T) {
      pointer = event;
      if (frame) return;
      previous = performance.now();
      remainderX = remainderY = 0;
      frame = requestAnimationFrame(scroll);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

/** Resolve the closest row, including the gutters and the add-track strip at either end. */
export function laneAt(group: HTMLElement, y: number) {
  const bounds = group.getBoundingClientRect();
  const point = Math.max(bounds.top, Math.min(bounds.bottom, y));
  let closest: HTMLElement | undefined;
  let distance = Infinity;
  for (const row of group.querySelectorAll<HTMLElement>("[data-video-lane],[data-audio-lane]")) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
    const gap = Math.max(rect.top - point, point - rect.bottom, 0);
    if (gap < distance) {
      closest = row;
      distance = gap;
      if (!gap) break;
    }
  }
  return closest;
}

export function trackGesture(
  e: PointerEvent, draw: (event: PointerEvent) => void, reset: (cancelled: boolean) => void,
  commit: (event: PointerEvent, dragged: boolean) => void,
  { group, marquee, waitForDrag = !!group }: { group?: HTMLElement; marquee?: boolean; waitForDrag?: boolean } = {},
) {
  const handle = e.currentTarget as HTMLElement;
  const strip = handle.closest<HTMLElement>(".strip")!;
  const scroller = edgeScroll(strip.parentElement!, draw, group, marquee ? undefined : e);
  let dragging = false;
  let latest = e;
  function move(event: PointerEvent) {
    if (event.pointerId !== e.pointerId) return;
    latest = event;
    if (!dragging && Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) >= 4) dragging = true;
    if (dragging) scroller.update(event);
    if (dragging || !waitForDrag) draw(event);
  }
  function clear(cancelled: boolean) {
    scroller.stop();
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", finish);
    handle.removeEventListener("lostpointercapture", cancel);
    handle.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", escape, true);
    window.removeEventListener("keydown", modifier);
    window.removeEventListener("keyup", modifier);
    window.removeEventListener("blur", blur);
    if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
    delete strip.dataset.selecting;
    reset(cancelled);
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    clear(true);
  }
  function modifier(event: KeyboardEvent) {
    if (!dragging || (event.key !== "Alt" && event.key !== "Shift")) return;
    move(new PointerEvent("pointermove", {
      pointerId: e.pointerId, clientX: latest.clientX, clientY: latest.clientY,
      altKey: event.altKey, shiftKey: event.shiftKey,
    }));
  }
  function blur() {
    clear(true);
  }
  function cancel(event: PointerEvent) {
    if (event.pointerId === e.pointerId) clear(true);
  }
  function finish(event: PointerEvent) {
    if (event.pointerId !== e.pointerId) return;
    move(event);
    clear(false);
    commit(event, dragging);
  }
  strip.dataset.selecting = "";
  handle.setPointerCapture(e.pointerId);
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("lostpointercapture", cancel);
  handle.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", escape, true);
  window.addEventListener("keydown", modifier);
  window.addEventListener("keyup", modifier);
  window.addEventListener("blur", blur);
}
