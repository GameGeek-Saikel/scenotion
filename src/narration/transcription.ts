/// <reference lib="es2022.intl" />
import { captionNumbers } from "./translationChecks.ts";

type Change = { original: string; candidate: string };

export interface TranscriptPreview {
  project: string;
  revision: string;
  locale: string;
  line: string;
  takeId: string;
  original: string;
  candidate: string;
  comparison: ReturnType<typeof compareTranscript>;
}

/** Highlight changed spoken words. Leave casing and punctuation in the editable text. */
export function compareTranscript(original: string, candidate: string, locale: string) {
  const numbers = captionNumbers(locale, "source");
  const numbersChanged = numbers(original).join("|") !== numbers(candidate).join("|");
  const changes: Change[] = [];
  const segmenter = new Intl.Segmenter(locale, { granularity: "word" });
  const words = (text: string) => {
    const parts = [];
    for (const { segment, index, isWordLike } of segmenter.segment(text)) {
      if (!isWordLike && !/\p{S}/u.test(segment)) continue;
      parts.push({ index, end: index + segment.length, token: segment.normalize("NFKC").toLocaleLowerCase(locale) });
    }
    return parts;
  };
  const from = words(original);
  const to = words(candidate);
  let i = 0, j = 0, a = from.length, b = to.length;
  while (i < a && j < b && from[i].token === to[j].token) { i++; j++; }
  while (i < a && j < b && from[a - 1].token === to[b - 1].token) { a--; b--; }
  if (i === a && j === b) return { numbersChanged, changes, truncated: false };
  let truncated = false;
  const span = (text: string, parts: typeof from, first: number, end: number) => {
    if (first === end) return "";
    const value = Array.from(text.slice(parts[first].index, parts[end - 1].end));
    if (value.length <= 120) return value.join("");
    truncated = true;
    return value.slice(0, 119).join("") + "…";
  };
  const record = (left: number, right: number) => {
    if (changes.length === 8) { truncated = true; return; }
    changes.push({ original: span(original, from, left, i), candidate: span(candidate, to, right, j) });
  };
  // Limit the alignment table to 256 KiB even on imported multi-page transcripts.
  const width = b - j + 1;
  const cells = (a - i + 1) * width;
  if (cells > 131072 || i === a || j === b) {
    const left = i, right = j;
    i = a; j = b;
    record(left, right);
    return { numbersChanged, changes, truncated: truncated || cells > 131072 };
  }
  const table = new Uint16Array(cells);
  const start = i * width + j;
  for (let x = a - 1; x >= i; x--) {
    for (let y = b - 1; y >= j; y--) {
      const k = x * width + y - start;
      table[k] = from[x].token === to[y].token
        ? 1 + table[k + width + 1] : Math.max(table[k + width], table[k + 1]);
    }
  }
  while (i < a || j < b) {
    if (i < a && j < b && from[i].token === to[j].token) { i++; j++; continue; }
    const left = i, right = j;
    while (i < a || j < b) {
      if (i < a && j < b && from[i].token === to[j].token) break;
      const k = i * width + j - start;
      if (j === b || (i < a && table[k + width] >= table[k + 1])) i++;
      else j++;
    }
    record(left, right);
    if (truncated && changes.length === 8) break;
  }
  return { numbersChanged, changes, truncated };
}
