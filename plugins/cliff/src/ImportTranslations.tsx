/** @jsxImportSource preact */
import { useState } from "preact/hooks";
import { ids } from "../../../src/plugins/catalog";
import type { Cliff, VideoSettingsProps } from "../../../src/plugins/sdk";
import { languageName, normalizeLanguageTag, videoLanguages } from "../../../src/narration/model";
import { t } from "../../../editor/i18n/messages";
import { runtime } from "../../../editor/plugins/state";
import { mergeRegion, readUI, readVideo, uiTemplate, videoTemplate } from "../../../src/plugins/localization";
import { coverFiles } from "../../../src/narration/cover";

type Props = Pick<VideoSettingsProps, "draft" | "setDraft"> & { video?: VideoSettingsProps };

export default function ImportTranslations({ draft, setDraft, video }: Props) {
  const [status, report] = useState("");
  const [parameters, setParameters] = useState("");
  const [tag, setTag] = useState("ja-JP");
  const target = normalizeLanguageTag(tag);
  const source = draft.sourceLanguage ?? videoLanguages(draft)[0];
  const core = runtime.services.get(ids.cliff) as Cliff;
  async function load(file: File) {
    try {
      if (file.size > 1024 * 1024) throw Error("CLIFF · 1 MiB");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const values = parameters.trim() ? JSON.parse(parameters) : {};
      if (video) {
        const { locale, region, captions, statuses } = readVideo(core, bytes, video.studio, source, values);
        setDraft(old => mergeRegion(old, locale, region));
        video.importCaptions(locale, captions, statuses);
        video.setCaptions(old => ({ ...old, [locale]: old[locale] ?? true }));
        report(t("cliffReady") + " · " + languageName(locale) + " · " + Object.keys(captions).length + " " + t("ps_texts"));
      } else {
        const { locale, messages } = readUI(core, bytes, values);
        setDraft(old => ({ ...old, uiMessages: { ...old.uiMessages,
          [locale]: { ...old.uiMessages?.[locale], ...messages } } }));
        report(t("cliffReady") + " · " + languageName(locale));
      }
    } catch (error) { report(t("cliffInvalid") + " · " + String(error)); }
  }
  function download(locale: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = (video ? "video." : "editor.") + locale + ".cliff";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section class="cliff-import">
    <h3>{t(video ? "cliffVideo" : "ps_uiLanguages")}</h3>
    <p>{t(video ? "cliffVideoHint" : "cliffUIHint")}</p>
    <details class="cliff-params">
      <summary>{t("cliffParams")}</summary>
      <p>{t("cliffParamsHint")}</p>
      <textarea dir="ltr" aria-label={t("cliffParams")} rows={2} value={parameters} maxLength={8192}
        placeholder={'{"count": 2}'} onInput={e => setParameters(e.currentTarget.value)} />
    </details>
    <label class="ps-upload">{t("cliffImport")}
      <input type="file" accept=".cliff" onChange={e => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (file) void load(file);
      }} />
    </label>
    {!video && <div class="ps-add-language">
      <input aria-label={t("ps_languageTag")} value={tag} maxLength={255}
        list="cliff-ui-tags" onInput={e => setTag(e.currentTarget.value)} />
      <datalist id="cliff-ui-tags">
        {[...runtime.languages].map(([id, name]) => id !== "zh-CN" && <option key={id} value={id}>{name}</option>)}
      </datalist>
      <button type="button" disabled={!target || target === "zh-CN"} onClick={async () => {
        if (!target) return;
        try {
          const catalog = await import("../../../locales/zh-CN/editor.cliff?raw");
          download(target, uiTemplate(core, catalog.default, target, draft.uiMessages?.[target]));
        } catch (error) { report(t("cliffInvalid") + " · " + String(error)); }
      }}>{t("cliffTemplate")}</button>
    </div>}
    {video && (video.studio.videos.length > 0 || video.studio.script.covers) && <details>
      <summary>{t("cliffAssets")}</summary>
      {video.studio.videos.map(item => <p key={item.file}>
        {item.name || item.file} · <code>{item.file}</code>
      </p>)}
      {Array.from(coverFiles(video.studio.script), file => <p key={file}>{t("cvCover")} · <code>{file}</code></p>)}
    </details>}
    {video ? videoLanguages(draft).filter(tag => tag !== source).map(tag =>
      <button type="button" key={tag} onClick={() => download(tag, videoTemplate(video.studio, source, tag))}>{t("cliffTemplate")} · {tag}</button>
    ) : Object.keys(draft.uiMessages ?? {}).map(tag =>
      <label key={tag}>{languageName(tag)} · {tag}
        <button type="button" onClick={() => {
          const uiMessages = { ...draft.uiMessages };
          delete uiMessages[tag];
          setDraft({ ...draft, uiMessages });
        }}>{t("ps_removeLanguage")}</button>
      </label>)}
    {status && <p role="status">{status}</p>}
  </section>;
}
