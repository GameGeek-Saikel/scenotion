import type { ImageFormat } from "../plugins/media";

export type CoverEncoders = {
  png: { compression: number; interlaced: boolean };
  jpeg: { quality: number; subsampling: "444" | "420"; progressive: boolean };
  webp: { quality: number; lossless: boolean; effort: number; alphaQuality: number };
  avif: { quality: number; lossless: boolean; speed: number; alphaQuality: number; subsampling: "444" | "422" | "420" };
  jxl: { quality: number; lossless: boolean; effort: number; progressive: boolean; decodingSpeed: number };
};

export type CoverEncoding = { [K in ImageFormat]?: Partial<CoverEncoders[K]> };

export const coverDefaults: CoverEncoders = {
  png: { compression: 6, interlaced: false },
  jpeg: { quality: 92, subsampling: "444", progressive: true },
  webp: { quality: 92, lossless: false, effort: 4, alphaQuality: 100 },
  avif: { quality: 92, lossless: false, speed: 7, alphaQuality: 100, subsampling: "420" },
  jxl: { quality: 92, lossless: false, effort: 5, progressive: false, decodingSpeed: 0 },
};

/** Apply the active quality from older projects without copying it to unrelated formats. */
export function coverEncoders({ format, quality, encoding }: {
  format: ImageFormat; quality: number; encoding?: CoverEncoding;
}): CoverEncoders {
  const settings = {
    png: { ...coverDefaults.png, ...encoding?.png },
    jpeg: { ...coverDefaults.jpeg, ...encoding?.jpeg },
    webp: { ...coverDefaults.webp, ...encoding?.webp },
    avif: { ...coverDefaults.avif, ...encoding?.avif },
    jxl: { ...coverDefaults.jxl, ...encoding?.jxl },
  };
  if (format !== "png") settings[format].quality = Math.round(quality);
  return settings;
}
