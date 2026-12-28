import type { ProjectSettings } from "./projectSettings";
import type { Cue } from "./timeline";

export function wrapCue(cue: Cue, settings?: ProjectSettings): Cue[] {
  if (!settings?.maxChars) return [cue];
  const { maxChars: max, minChars: min = 1, linesPerCue: limit = 2 } = settings;
  const rows: string[] = [];
  for (const paragraph of cue.text.split(/\r?\n/)) {
    const chars = Array.from(paragraph.trim());
    let start = 0;
    while (start < chars.length) {
      const remaining = chars.length - start;
      let end = start + Math.min(max, remaining);
      if (remaining > max) {
        // Reserve enough text for the last row when the two bounds permit it.
        if (remaining < max + min && remaining >= 2 * min) end = chars.length - min;
        for (let i = end; i >= start + Math.max(min, Math.ceil((end - start) * 0.55)); i--) {
          if (/[\s，。！？、,.!?]/u.test(chars[i - 1]) || /\s/u.test(chars[i])) {
            end = i;
            break;
          }
        }
      }
      const row = chars.slice(start, end).join("").trim();
      if (row) rows.push(row);
      start = end;
      while (start < chars.length && /\s/u.test(chars[start])) start++;
    }
  }
  const unbalanced: string[] = [];
  for (let i = 0; i < rows.length; i += limit) {
    const remaining = rows.length - i;
    // Keep a short final line with its neighbor instead of flashing it alone.
    if (limit > 1 && remaining === limit + 1 &&
        Array.from(rows.at(-1)!).length < max / 2) {
      unbalanced.push(rows.slice(i, i + limit - 1).join("\n"), rows.slice(i + limit - 1).join("\n"));
      break;
    }
    unbalanced.push(rows.slice(i, i + limit).join("\n"));
  }
  const pages = (limit === 2 && unbalanced.length ?
    balancedCue(cue.text, max, min, unbalanced.length, cue.end - cue.start) : undefined) ?? unbalanced;
  const length = pages.reduce((n, p) => n + Array.from(p).length, 0);
  let cursor = 0;
  const time = () => cue.start + (cursor / length) * (cue.end - cue.start);
  return pages.map((text, i) => {
    const start = time();
    cursor += Array.from(text).length;
    return { ...cue, start, end: i === pages.length - 1 ? cue.end : time(), text };
  });
}

/** Use sentence boundaries for two-line layouts when they fit the existing number of pages. */
function balancedCue(text: string, max: number, min: number, pages: number, duration: number) {
  if (pages > 2 || /[\r\n]/.test(text)) return;
  const chars = Array.from(text.trim());
  if (chars.length <= max || chars.length > max * 4 + 3) return;
  const breaks: { end: number; next: number; rank: number }[] = [];
  const whitespace = (c: string) => /\s/u.test(c);
  for (let i = 1; i < chars.length; i++) {
    const last = chars[i - 1];
    if (whitespace(last) || (!whitespace(chars[i]) && !/[。，！？、；：]/u.test(last))) continue;
    let next = i;
    while (next < chars.length && whitespace(chars[next])) next++;
    const rank = /[.!?。！？]/u.test(last) ? 2 : /[,;:，、；：]/u.test(last) ? 1 : 0;
    breaks.push({ end: i, next, rank });
  }
  const rows = (a: number, b: number) => {
    if (b - a <= max) return chars.slice(a, b).join("");
    let best, cost = Infinity;
    for (const cut of breaks) {
      const left = cut.end - a;
      const right = b - cut.next;
      if (left > max || right > max || left < min || right < min) continue;
      const score = Math.abs(left - right) - cut.rank * max * .2;
      if (score < cost) {
        best = cut;
        cost = score;
      }
    }
    if (best) return chars.slice(a, best.end).join("") + "\n" + chars.slice(best.next, b).join("");
  };
  if (pages === 1) {
    const balanced = rows(0, chars.length);
    if (balanced) return [balanced];
    return;
  }
  let best, cost = Infinity;
  for (const { end, next, rank } of breaks) {
    if (rank === 0 || end < min || chars.length - next < min) continue;
    const score = Math.abs(end - (chars.length - next)) - rank * max;
    if (score >= cost) continue;
    const first = rows(0, end);
    const second = rows(next, chars.length);
    if (!first || !second) continue;
    const a = Array.from(first).length;
    const b = Array.from(second).length;
    if (Math.min(a, b) * duration < .8 * (a + b)) continue;
    best = [first, second];
    cost = score;
  }
  return best;
}
