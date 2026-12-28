/** Group overlapping hit targets without changing any item's frame. */
export function markerGroups<T extends { frame: number }>(pins: T[], width: number, duration: number, fps: number) {
  const groups: { frame: number; x: number; items: T[] }[] = [];
  const scale = width / duration / fps;
  for (const pin of [...pins].sort((a, b) => a.frame - b.frame)) {
    // Leave room for the complete icon at each end of the ruler.
    const x = Math.max(9, Math.min(width - 9, pin.frame * scale));
    const last = groups.at(-1);
    if (last && x - last.x < 18) last.items.push(pin);
    else groups.push({ frame: pin.frame, x, items: [pin] });
  }
  return groups;
}
