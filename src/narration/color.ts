import type { ProjectSettings } from "./projectSettings";

export function parseCube(text: string) {
  let size = 0;
  const values: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const row = line.split("#")[0].trim();
    if (!row || row.startsWith("TITLE")) continue;
    const [name, n] = row.split(/\s+/);
    if (name === "LUT_3D_SIZE") {
      size = Number(n);
      if (!Number.isInteger(size) || size < 2 || size > 65) throw Error("LUT_3D_SIZE");
      continue;
    }
    const rgb = row.split(/\s+/).map(Number);
    if (name === "DOMAIN_MIN" || name === "DOMAIN_MAX") {
      if (rgb.length !== 4 || rgb.slice(1).some((x) => x !== (name === "DOMAIN_MIN" ? 0 : 1)))
        throw Error("LUT domain");
      continue;
    }
    if (!size || rgb.length !== 3 || rgb.some((x) => !Number.isFinite(x)))
      throw Error("Invalid LUT");
    for (const x of rgb) values.push(Math.min(1, Math.max(0, x)) * 255);
    if (values.length > size ** 3 * 3) throw Error("LUT size");
  }
  if (!size || values.length !== size ** 3 * 3) throw Error("Incomplete LUT");
  return { size, bytes: Uint8ClampedArray.from(values) };
}

// Build a look in working RGB. Input conversion happens before composition.
export function grade(settings: Pick<ProjectSettings, "lut" | "lutMix">, custom?: Uint8Array) {
  const size = custom ? Math.round(Math.cbrt(custom.length / 3)) : 33;
  const table = new Uint8ClampedArray(size ** 3 * 3);
  const mix = (settings.lutMix ?? 100) / 100;
  for (let i = 0; i < table.length; i += 3) {
    const index = i / 3;
    const rgb = [
      index % size,
      Math.floor(index / size) % size,
      Math.floor(index / size ** 2),
    ].map((x) => x / (size - 1));
    const y = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    for (let c = 0; c < 3; c++) {
      const x = rgb[c];
      const value = custom
        ? custom[i + c] / 255
        : settings.lut === "mono"
          ? y
          : settings.lut === "warm"
            ? x * [1.07, 1, 0.9][c]
            : settings.lut === "contrast"
              ? x * x * (3 - 2 * x)
              : x;
      table[i + c] = 255 * (x + (value - x) * mix);
    }
  }
  return {
    size,
    table,
  };
}
