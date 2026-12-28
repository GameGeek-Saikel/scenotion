import { subtitles, type Cue } from "../src/narration/timeline.ts";
import type { Encoding } from "../src/narration/delivery";
import type { NarrationLocale } from "../src/narration/model";
import { parse } from "bcp-47";
import { iso6392 } from "iso-639-2";

export function languageCode(locale: NarrationLocale) {
  const tag = parse(locale);
  if (tag?.type !== "language") return "und";
  const primary = tag.extendedLanguageSubtags[0] ?? tag.language;
  const entry = iso6392.find(({ iso6391, iso6392B, iso6392T }) =>
    primary === iso6391 || primary === iso6392B || primary === iso6392T,
  );
  return entry?.iso6392B ?? (primary.length === 3 ? primary : "und");
}

function ass(cues: Cue[]) {
  const time = (cs: number) => {
    const pad = (value: number) => String(value).padStart(2, "0");
    return (
      Math.floor(cs / 360000) +
      ":" +
      pad(Math.floor(cs / 6000) % 60) +
      ":" +
      pad(Math.floor(cs / 100) % 60) +
      "." +
      pad(cs % 100)
    );
  };
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1920",
    "PlayResY: 1080",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Default,Microsoft YaHei,47,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,64,64,76,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...cues.map((c) => {
      const start = Math.round(c.start * 100),
        end = Math.max(start + 1, Math.round(c.end * 100));
      const text = c.text
        .trim()
        .replace(/\\/g, "\\\u200b")
        .replace(/[{}]/g, "\\$&")
        .replace(/\r?\n/g, "\\N");
      return "Dialogue: 0," + time(start) + "," + time(end) + ",Default,,0,0,0,," + text;
    }),
    "",
  ].join("\n");
}

export function subtitleFile(
  cues: Cue[],
  format: Exclude<Encoding["sidecar"], "off">,
  charset: Encoding["textEncoding"],
) {
  const text = format === "ass" ? ass(cues) : subtitles(cues, format);
  if (charset === "utf16le") return Buffer.from("\uFEFF" + text, "utf16le");
  return Buffer.from((charset === "utf8bom" ? "\uFEFF" : "") + text);
}
