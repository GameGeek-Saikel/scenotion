export type PlotSize = { width: number; height: number; ratio: number };

/** Keep pointer coordinates in CSS pixels and draw into a high-DPI backing store. */
export function observePlot(element: Element, draw: (size: PlotSize) => void) {
  const observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (width && height) draw({ width, height, ratio: Math.min(2, devicePixelRatio) });
  });
  // Also observe changes to the screen's pixel density when moving between monitors.
  observer.observe(element, { box: "devicePixelContentBoxSize" in ResizeObserverEntry.prototype
    ? "device-pixel-content-box" : "content-box" });
  return () => observer.disconnect();
}
