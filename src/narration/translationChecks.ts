import type { Timeline } from "./timeline";

// Keep numbers as strings so long IDs and decimals survive the comparison.
export function captionNumbers(locale: string, order: "sorted" | "source" = "sorted") {
  let format: Intl.NumberFormat;
  try {
    format = new Intl.NumberFormat(locale);
  } catch {
    format = new Intl.NumberFormat("en");
  }
  const parts = format.formatToParts(12345678.9);
  const symbol = (key: string) => parts.find(p => p.type === key)?.value.normalize("NFKC");
  const decimal = symbol("decimal") ?? ".";
  const group = symbol("group");
  const escape = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  const secondary = parts.filter(p => p.type === "integer").at(-2)?.value.length ?? 3;
  const grouped = group ? "(?:(?:" + escape(group) + "\\d{" + secondary + "})*" +
    escape(group) + "\\d{3})?" : "";
  const pattern = new RegExp("(?:(?<!\\d)-)?\\d+" + grouped + "(?:" + escape(decimal) + "\\d+)?", "g");
  return (text: string) => {
    const value = text.normalize("NFKC").replace(/−/g, "-")
      .replace(/[٠-٩۰-۹०-९]/g, c => String(c.charCodeAt(0) - (c <= "٩" ? 0x660 : c <= "۹" ? 0x6f0 : 0x966)));
    const tokens = (value.match(pattern) ?? []).map(raw => {
      const clean = group ? raw.split(group).join("") : raw;
      const [whole, digits] = clean.replace(/^-/, "").split(decimal);
      const integer = whole.replace(/^0+(?=\d)/, "");
      const fraction = digits?.replace(/0+$/, "");
      const negative = raw.startsWith("-") && (integer !== "0" || fraction);
      return (negative ? "-" : "") + integer + (fraction ? "." + fraction : "");
    });
    return order === "sorted" ? tokens.sort() : tokens;
  };
}

/** Compare the complete line once, even when the renderer wraps it across pages. */
export function numberedCaptions(track?: Timeline) {
  const lines = new Map<string, string[]>();
  if (!track?.captions || !track.captionTrackVisible) return lines;
  const read = captionNumbers(track.locale);
  for (const { id, text } of track.clips) {
    const numbers = read(text);
    if (numbers.length) lines.set(id, numbers);
  }
  return lines;
}

export function numberMismatches(original: Map<string, string[]>, track?: Timeline) {
  const first: { id: string; start: number; source: string[]; target: string[] }[] = [];
  let count = 0;
  if (original.size && track?.captions && track.captionTrackVisible) {
    const read = captionNumbers(track.locale);
    for (const { id, captionStart, text } of track.clips) {
      const source = original.get(id);
      if (!source) continue;
      const target = read(text);
      // Spelling a number out in the other language is common in narration.
      if (!target.length || source.join("|") === target.join("|")) continue;
      count++;
      if (first.length < 8) first.push({ id, start: captionStart, source: source.slice(0, 5), target: target.slice(0, 5) });
    }
  }
  return { count, first };
}
