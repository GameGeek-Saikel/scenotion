import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { videoLanguages } from "../src/narration/model.ts";
import type { Studio } from "../src/narration/timeline";
import { targetFor } from "../src/narration/audioModel.ts";
import { ids } from "../src/plugins/catalog.ts";
import { loudnessTrace } from "./loudnessTrace.ts";
import { ffmpeg } from "./media.ts";
import { fileProbe } from "./mediaProbe.ts";
import { HttpError, mix } from "./storage.ts";

export { readLevels } from "./loudnessTrace.ts";

// Mix files are keyed by signal processing settings. Cache measurements against the actual file as well.
const probe = fileProbe(async file => {
  const child = spawn(ffmpeg, [
    "-nostdin", "-hide_banner", "-nostats", "-loglevel", "info", "-protocol_whitelist", "file,pipe",
    "-f", "wav", "-i", file, "-af", "ebur128=peak=true:framelog=info", "-f", "null", "-",
  ], { windowsHide: true, timeout: 120000, stdio: ["ignore", "ignore", "pipe"] });
  const trace = loudnessTrace();
  const lines = createInterface({ input: child.stderr, crlfDelay: Infinity });
  lines.on("line", trace.add);
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
      lines.once("error", reject);
    });
    if (code !== 0) throw Error("Loudness measurement failed");
    return trace.finish();
  } finally {
    lines.close();
    if (child.exitCode === null && !child.signalCode) child.kill();
  }
}, 64);

type Row = { locale: string; integratedLUFS: number | null; truePeakDb: number | null };

export function compareLevels<T extends Row>(rows: T[], target: number) {
  const levels = rows.flatMap(row => row.integratedLUFS === null ? [] : [row.integratedLUFS]);
  return {
    targetLUFS: target,
    spreadLU: levels.length < 2 ? null : +(Math.max(...levels) - Math.min(...levels)).toFixed(1),
    languages: rows.map(row => ({
      ...row,
      deltaLU: row.integratedLUFS === null ? null : +(row.integratedLUFS - target).toFixed(1),
      headroomDb: row.truePeakDb === null ? null : -row.truePeakDb,
    })),
  };
}

/** Compare unencoded full-length mixes. Do not apply delivery normalization or trim to a range. */
export async function measureMixes(state: Studio, selected?: string[], history = true) {
  if (state.plugins?.missing.includes(ids.audio)) throw new HttpError(409, "Restore the mixer first");
  const languages = videoLanguages(state.script.settings);
  const locales = selected ? [...new Set(selected)] : languages;
  if (!locales.length || locales.some(l => !languages.includes(l))) throw new HttpError(400, "Unknown mix language");
  const rows = [];
  for (const locale of locales) {
    const file = await mix(state, locale);
    const levels = file ? await probe(file) : loudnessTrace().finish();
    if (!levels) throw new HttpError(422, "Could not measure the mix for " + locale);
    rows.push({ locale, ...levels, history: history ? levels.history : undefined });
  }
  return { revision: state.revision, ...compareLevels(rows, targetFor(state.script.settings)) };
}
