/** @jsxImportSource preact */
import { Download, Eye, Image as ImageIcon, Star } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import {
  copySize, coverFor, coverFormatName, coverPixels, coverResolutionName, coverResolutions, coverScale,
  coverSelection, coverShortEdge, fitsCover,
  followsSource, hasCoverArt, localizedArt, sizeKey, sourceLocale,
  type CoverFormat, type CoverOutput, type CoverResolution, type Size,
} from "../../../../src/narration/cover";
import { allDeliveryLanguages, type Delivery, type RenderJob } from "../../../../src/narration/delivery";
import { coverEncoders } from "../../../../src/narration/coverEncoding";
import { languageName } from "../../../../src/narration/model";
import { basicFormats, extendedImage } from "../../../../src/plugins/media";
import { t } from "../../../../editor/i18n/messages";
import { BASE } from "../../../../editor/narration/api";
import { error, locale, state } from "../../../../editor/narration/studio";
import { availableLanguages, runtime } from "../../../../editor/plugins/state";
import { CoverRenderer } from "./render";
import { sizeLabel, sizesOf } from "./Controls";
import { EncodingControls } from "./EncodingControls";
import "./cover.css";

export type CoverFocus = { tag?: string; size?: string };
type SettingsProps = {
  mode: "settings";
  advanced: boolean;
  options: Delivery;
  change: (patch: Partial<Delivery>) => void;
  focus: CoverFocus;
  setFocus: (next: CoverFocus) => void;
};
export type CoverDeliveryProps = SettingsProps
  | { mode: "preview"; options: Delivery; focus: CoverFocus }
  | { mode: "download"; job: RenderJob };

function customRatio({ w, h }: Size) {
  let a = w, b = h;
  while (b) [a, b] = [b, a % b];
  return (w / a) + ":" + (h / a) + " · " + t("cvCustomLayout");
}

function Preview({ tag, size, format, resolution }: {
  tag: string; size: Size; format: CoverFormat; resolution: CoverResolution;
}) {
  const script = state.value!.script;
  const pixels = coverPixels(size, resolution);
  const [url, show] = useState("");
  const [failure, report] = useState("");
  useEffect(() => {
    let active = true;
    report("");
    show("");
    const art = localizedArt(script, tag, size);
    const scale = Math.min(coverScale(size, resolution), 1920 / Math.max(size.w, size.h));
    void new CoverRenderer(script.project).render(art, tag, scale, format === "jpeg").then(canvas => {
      if (active) show(canvas.toDataURL());
    }).catch(e => { if (active) report(String(e)); });
    return () => { active = false; };
  }, [script, tag, size.w, size.h, resolution, format === "jpeg"]);
  return <>
    <div class="cv-proof">
      {url && <img alt={t("cvPreview")} src={url} />}
      {failure && <span role="alert">{t("cvRenderError")} · {failure}</span>}
    </div>
    <div class="cv-proof-caption">{languageName(tag)} · {coverResolutionName[resolution]} · {pixels.w} × {pixels.h} px · {coverFormatName(format)}</div>
  </>;
}

function Bundle({ job }: { job: RenderJob }) {
  const [busy, setBusy] = useState(false);
  const files = job.files.map((file, index) => ({ file, index }))
    .filter(({ file }) => /-cover-\d+x\d+(?:-\d+)?\.(png|jpg|webp|avif|jxl)$/i.test(file));
  if (files.length < 2) return null;
  async function download() {
    setBusy(true);
    try {
      const { zipSync } = await import("fflate");
      const entries: Record<string, Uint8Array> = {};
      for (const { file, index } of files) {
        const response = await fetch(BASE + "/result?id=" + job.id + "&index=" + index);
        if (!response.ok) throw Error(await response.text());
        entries[file.split("/").pop()!] = new Uint8Array(await response.arrayBuffer());
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([new Uint8Array(zipSync(entries, { level: 0 }))], { type: "application/zip" }));
      link.download = job.options!.name + "-covers.zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (e) { error.value = String(e); }
    finally { setBusy(false); }
  }
  return <button class="cv-bundle" disabled={busy} onClick={download}><Download />{t("cvZip")}</button>;
}

export default function CoverDelivery(props: CoverDeliveryProps) {
  if (props.mode === "download") return <Bundle job={props.job} />;
  const { options, focus } = props;
  const script = state.value!.script;
  const languages = options.language === allDeliveryLanguages ? availableLanguages(script.settings) : [options.language];
  const tags = languages.filter(tag => coverSelection(script, tag, options.coverOptions));
  const requested = focus.tag ?? locale.value;
  const tag = tags.includes(requested) ? requested : tags[0];
  const design = tag && coverFor(script, tag);
  const output = tag && coverSelection(script, tag, options.coverOptions);
  if (!design || !output) return props.mode === "preview"
    ? <div class="cv-proof"><ImageIcon />{t("cvNoDesign")}</div>
    : <><label class="dl-check"><input type="checkbox" name="covers" disabled />{t("cvExport")}</label>
      <small>{t("cvNoDesign")}</small></>;

  const key = followsSource(script, tag) ? sourceLocale(script) : tag;
  const fallback = extendedImage(output.format) && !runtime.formats;
  const format = fallback ? "png" : output.format;
  const sizes = sizesOf(design.outputs);
  for (const s of output.outputs) if (!sizes.some(size => sizeKey(size) === sizeKey(s))) sizes.push(s);
  const active = sizes.find(s => sizeKey(s) === focus.size && hasCoverArt(design, s))
    ?? output.outputs[0] ?? sizes.find(s => hasCoverArt(design, s))!;
  const { resolution } = output;
  if (props.mode === "preview") return <Preview tag={tag} size={active} format={format} resolution={resolution} />;

  const { change, setFocus } = props;
  const enabled = options.covers ?? options.video;
  const formats = (runtime.formats ?? basicFormats).imageFormats;
  const encoders = coverEncoders(output);
  // Preserve the requested format and its quality even if the formats plugin is temporarily disabled.
  const remembered = { ...output.encoding, [output.format]: encoders[output.format] };
  function update(patch: Partial<CoverOutput>) {
    change({ coverOptions: { ...options.coverOptions, [key]: { ...options.coverOptions?.[key], ...patch } } });
  }
  const selected = output.outputs;
  return <>
    <div class="cv-deliver">
      <label class="dl-check">
        <input name="covers" type="checkbox" checked={enabled}
          onChange={e => change({ covers: e.currentTarget.checked })} />{t("cvExport")}
      </label>
      <button class="cv-only" aria-pressed={enabled && !options.video && !options.audio && !options.captions}
        onClick={() => change({ video: false, audio: false, captions: false, embed: false, covers: true,
          preset: "custom", individual: false })}>{t("cvCoverOnly")}</button>
    </div>
    {tags.length > 1 && <label>{t("cvPreviewLocale")}
      <select name="cover-preview-language" value={tag} onChange={e => setFocus({ tag: e.currentTarget.value })}>
        {tags.map(s => <option key={s} value={s}>{languageName(s)}</option>)}
      </select>
    </label>}
    {enabled && <>
      <label>{t("cvResolution")}
        <select name="cover-resolution" value={resolution}
          onChange={e => update({ resolution: e.currentTarget.value as CoverResolution })}>
          {coverResolutions.map(r => <option key={r} value={r}>
            {coverResolutionName[r]} · {t("cvShortEdge")} {coverShortEdge[r]} px
          </option>)}
        </select>
      </label>
      <label>{t("cvFormat")}
        <select name="cover-format" value={format} onChange={e => update({
          format: e.currentTarget.value as CoverFormat, quality: undefined, encoding: remembered,
        })}>
          {formats.map(k => <option key={k} value={k}>{coverFormatName(k)}</option>)}
        </select>
      </label>
      {fallback && <small>{t("cvNeedFormats")}</small>}
      {format === "jpeg" && <small>{t("cvWhite")}</small>}
      <EncodingControls advanced={props.advanced} format={format} encoders={encoders}
        change={value => update({ quality: undefined, encoding: { ...remembered, [format]: value } })} />
      <h3>{t("cvOutputSizes")} · {selected.length}</h3>
      <div class="cv-sizes">
        {sizes.map(s => {
          const id = sizeKey(s);
          const checked = selected.some(size => sizeKey(size) === id);
          const preview = () => setFocus({ tag, size: id });
          const blank = !hasCoverArt(design, s);
          const pixels = coverPixels(s, resolution);
          const tooLarge = !fitsCover(pixels);
          return <div key={id} aria-current={id === sizeKey(active)}
            title={blank ? t("cvNoDesign") : tooLarge ? t("cvPixelLimit") : t("cvPreviewSize") + " · " + id}>
            <label class="dl-check">
              <input type="checkbox" name={id} checked={checked}
                disabled={blank || (checked ? selected.length === 1 : tooLarge || selected.length >= 16)}
                onChange={() => {
                  const outputs = checked ? selected.filter(size => sizeKey(size) !== id) : [...selected, copySize(s)];
                  update({ outputs });
                  setFocus({ tag, size: checked ? sizeKey(outputs[0]) : id });
                }} />
              {"ratio" in s ? sizeLabel(s) : customRatio(s)}
              {id === sizeKey(design.outputs[0]) && <Star aria-label={t("cvMain")} />}
            </label>
            <button disabled={blank} title={t("cvPreview") + " · " + sizeKey(pixels)} onClick={preview}>
              <span class={tooLarge ? "danger" : ""}>{pixels.w} × {pixels.h}</span><Eye />
            </button>
          </div>;
        })}
      </div>
      <small>{t(design.split ? "cvSplitHint" : "cvUnifiedHint")}</small>
      {tags.length > 1 && <small>{t("cvSharedOutputs")}</small>}
    </>}
  </>;
}
