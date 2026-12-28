// FFmpeg publishes one EBU R128 reading per 100 ms. Keep a bounded view even for a long mix.
const columns = 128;

export function readLevels(stderr: string) {
  const summary = stderr.slice(Math.max(0, stderr.lastIndexOf("Summary:")));
  const field = (pattern: RegExp) => {
    const value = Number(pattern.exec(summary)?.[1]);
    return Number.isFinite(value) ? value : null;
  };
  const truePeakDb = field(/Peak:\s+(-?[\d.]+) dBFS/);
  const integratedLUFS = field(/I:\s+(-?[\d.]+) LUFS/);
  return { integratedLUFS: truePeakDb === null && integratedLUFS === -70 ? null : integratedLUFS, truePeakDb };
}

export function loudnessTrace() {
  let stride = 1;
  let bins: (number | null)[] = [];
  let momentary: number | null = null;
  let loudestAt: number | null = null;
  let peak = -Infinity;
  let peakAt: number | null = null;
  let summary = "";
  const max = (a: number | null, b: number | null) => a === null ? b : b === null ? a : Math.max(a, b);
  function add(line: string) {
    if (/^\s*(?:I|Peak|LRA):/.test(line)) {
      summary = (summary + line + "\n").slice(-1024);
      return;
    }
    const sample = /\bt:\s*([\d.]+)\s+.*?\bM:\s*(-?[\d.]+)/.exec(line);
    if (!sample) return;
    const end = Math.round(Number(sample[1]) * 10);
    if (!Number.isSafeInteger(end) || end < 1) return;
    // FTPK is the maximum for this interval across channels. TPK is cumulative.
    const channels = /\bFTPK:\s*(.+?)\s+dBFS/.exec(line)?.[1];
    for (const level of channels?.split(/\s+/) ?? []) {
      const value = Number(level);
      if (Number.isFinite(value) && value > peak) {
        peak = value;
        peakAt = (end - 1) / 10;
      }
    }
    while (end > columns * stride) {
      bins = Array.from({ length: Math.ceil(bins.length / 2) },
        (_, i) => max(bins[i * 2], bins[i * 2 + 1] ?? null));
      stride *= 2;
    }
    const index = Math.floor((end - 1) / stride);
    while (bins.length <= index) bins.push(null);
    const level = Number(sample[2]);
    // A momentary measurement spans the previous 400 ms. Ignore FFmpeg's warm-up and silence floor.
    if (end < 4 || !Number.isFinite(level) || level <= -120) return;
    bins[index] = max(bins[index], level);
    if (momentary === null || level > momentary) {
      momentary = level;
      loudestAt = (end - 4) / 10;
    }
  }
  function finish() {
    const levels = readLevels(summary);
    const range = Number(/\bLRA:\s+([\d.]+) LU/.exec(summary)?.[1]);
    return {
      ...levels,
      loudnessRangeLU: levels.integratedLUFS !== null && Number.isFinite(range) ? range : null,
      peakAt: peak === levels.truePeakDb ? peakAt : null,
      loudestAt,
      momentaryMaxLUFS: momentary,
      history: momentary !== null ? { step: stride / 10, maxLUFS: bins } : undefined,
    };
  }
  return { add, finish };
}
