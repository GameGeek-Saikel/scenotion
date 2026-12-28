/** @jsxImportSource preact */
import { RotateCcw } from "lucide-preact";
import { coverDefaults, type CoverEncoders } from "../../../../src/narration/coverEncoding";
import type { CoverFormat } from "../../../../src/narration/cover";
import { t } from "../../../../editor/i18n/messages";
import { Range } from "./Controls";

const names = { png: "DEFLATE", jpeg: "MozJPEG", webp: "libwebp", avif: "AV1", jxl: "libjxl" };

export function EncodingControls({ format, advanced, encoders, change }: {
  format: CoverFormat;
  advanced: boolean;
  encoders: CoverEncoders;
  change: (value: CoverEncoders[CoverFormat]) => void;
}) {
  const current = encoders[format];
  const lossless = "lossless" in current && current.lossless;
  const quality = !lossless && "quality" in current &&
    <Range name="cover-quality" min={1} label={t("cvQuality")} value={current.quality}
      change={quality => change({ ...current, quality })} />;
  if (!advanced) return lossless ? <small class="dl-pixels">{t("dl_lossless")}</small> : quality;

  const { png, webp, avif, jxl } = encoders;
  return <>
    <div class="cv-encoder">
      <strong>{t("dl_encoder")} · {names[format]}</strong>
      <button type="button" name="cover-reset-encoding" onClick={() => change(coverDefaults[format])}>
        <RotateCcw />{t("pluginReset")}
      </button>
    </div>
    {"lossless" in current && <label class="dl-check dl-indent">
      <input type="checkbox" name="cover-lossless" checked={lossless}
        onChange={e => change({ ...current, lossless: e.currentTarget.checked })} />
      {t("dl_lossless")}
    </label>}
    {quality}
    {format === "png" && <>
      <Range name="cover-compression" label={t("dl_compression")} max={9} value={png.compression}
        change={compression => change({ ...png, compression })} />
      <label class="dl-check dl-indent">
        <input type="checkbox" name="cover-interlaced" checked={png.interlaced}
          onChange={e => change({ ...png, interlaced: e.currentTarget.checked })} />
        {t("cvInterlaced")}
      </label>
      <small>{t("cvCompressionHint")}</small>
    </>}
    {!lossless && "subsampling" in current && <label>{t("cvSubsampling")}
      <select name="cover-subsampling" value={current.subsampling}
        onChange={e => {
          const subsampling = e.currentTarget.value as typeof avif.subsampling;
          if (format === "avif") change({ ...avif, subsampling });
          else if (subsampling !== "422") change({ ...encoders.jpeg, subsampling });
        }}>
        <option value="444">4:4:4</option>
        {format === "avif" && <option value="422">4:2:2</option>}
        <option value="420">4:2:0</option>
      </select>
    </label>}
    {!lossless && "progressive" in current && <label class="dl-check dl-indent">
      <input type="checkbox" name="cover-progressive" checked={current.progressive}
        onChange={e => change({ ...current, progressive: e.currentTarget.checked })} />
      {t("cvProgressive")}
    </label>}
    {!lossless && "alphaQuality" in current &&
      <Range name="cover-alpha-quality" min={1} label={t("cvAlphaQuality")} value={current.alphaQuality}
        change={alphaQuality => change({ ...current, alphaQuality })} />}
    {format === "webp" && <Range name="cover-effort" label={t("cvEffort")} max={6} value={webp.effort}
      change={effort => change({ ...webp, effort })} />}
    {format === "avif" && <Range name="cover-speed" label={t("cvEncodeSpeed")} max={10} value={avif.speed}
      change={speed => change({ ...avif, speed })} />}
    {format === "jxl" && <>
      <Range name="cover-effort" label={t("cvEffort")} min={1} max={9} value={jxl.effort}
        change={effort => change({ ...jxl, effort })} />
      {!lossless && <Range name="cover-decoding-speed" label={t("cvDecodeSpeed")} max={4} value={jxl.decodingSpeed}
        change={decodingSpeed => change({ ...jxl, decodingSpeed })} />}
    </>}
    {format !== "png" && <small>{t(format === "avif" ? "cvSpeedHint" :
      format === "jpeg" ? "cvChromaHint" : "cvEffortHint")}</small>}
  </>;
}
