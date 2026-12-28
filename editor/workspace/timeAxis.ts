/** Time increases from the inline start. RTL scrollLeft is negative. */
export function timeSign() {
  return typeof document !== "undefined" && document.documentElement.dir === "rtl" ? -1 : 1;
}

export function timeX(clientX: number, bounds: Pick<DOMRect, "left" | "right">) {
  return timeSign() < 0 ? bounds.right - clientX : clientX - bounds.left;
}

export function timeScroll(view: Element) {
  return timeSign() * view.scrollLeft;
}

export function scrollTime(view: Element, offset: number) {
  view.scrollLeft = timeSign() * offset;
}

export function dragTime(clientX: number, view: Element) {
  return timeSign() * (clientX + view.scrollLeft);
}
