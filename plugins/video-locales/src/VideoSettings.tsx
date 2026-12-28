/** @jsxImportSource preact */
import ImportTranslations from "../../cliff/src/ImportTranslations";
import { useState } from "preact/hooks";
import { Languages, X } from "lucide-preact";
import { languageName, normalizeLanguageTag, videoLanguages, videoLocales, type NarrationLocale, type Workflow } from "../../../src/narration/model";
import type { VideoSettingsProps } from "../../../src/plugins/sdk";

export default function VideoSettings(props: VideoSettingsProps) {
  const { studio, draft, setDraft, captions, setCaptions, t } = props;
  const [languageInput, setLanguageInput] = useState("");
  const languages = videoLanguages(draft);
  const sourceLanguage = draft.sourceLanguage ?? languages[0];
  const languageToAdd = normalizeLanguageTag(languageInput);
  const alreadyAdded = languages.includes(languageToAdd ?? "");
  function addLanguage() {
    if (!languageToAdd || alreadyAdded) return;
    setDraft((previous) => {
      const current = videoLanguages(previous);
      if (current.includes(languageToAdd)) return previous;
      return {
        ...previous,
        languages: [...current, languageToAdd],
        workflows: {
          ...previous.workflows,
          [languageToAdd]: previous.workflows?.[languageToAdd] ?? "script",
        },
      };
    });
    setCaptions((previous) => ({ ...previous, [languageToAdd]: previous[languageToAdd] ?? true }));
    setLanguageInput("");
  }
  function language(key: NarrationLocale) {
    const data = studio;
    const takes = Object.values(data.takes[key] ?? {}).reduce((n, r) => n + r.takes.length, 0);
    const texts = data.script.lines.filter((l) => l.text[key]?.trim()).length;
    return (
      <div class="ps-language" key={key}>
        <div class="ps-language-name">
          <strong>{languageName(key)}</strong>
          <small>{key} · {texts} {t("ps_texts")} · {takes} {t("ps_takes")}</small>
        </div>
        <select
          name={"workflow-" + key}
          aria-label={languageName(key) + " · " + t("workflow")}
          data-tip={t(draft.workflows?.[key] === "picture" ? "picturePlan" : draft.workflows?.[key] === "voice" ? "voicePlan" : "scriptPlan")}
          value={draft.workflows?.[key] ?? "script"}
          onChange={(e) => {
            const workflow = e.currentTarget.value as Workflow;
            setDraft((previous) => ({
              ...previous,
              workflows: { ...previous.workflows, [key]: workflow },
            }));
          }}
        >
          <option value="script">{t("scriptFirst")}</option>
          <option value="voice">{t("voiceFirst")}</option>
          <option value="picture">{t("pictureFirst")}</option>
        </select>
        <label>
          <input
            type="checkbox"
            checked={captions[key] ?? key === "zh-CN"}
            onChange={(e) => setCaptions({ ...captions, [key]: e.currentTarget.checked })}
          />
          {t("ps_burn")}
        </label>
        {key === sourceLanguage ? (
          <small class="ps-source-badge">{t("ps_sourceLanguage")}</small>
        ) : (
          <button
            type="button"
            class="icon"
            title={t("ps_removeLanguage") + " · " + languageName(key)}
            onClick={() => setDraft((previous) => ({
              ...previous,
              languages: videoLanguages(previous).filter((tag) => tag !== key),
            }))}
          >
            <X />
          </button>
        )}
      </div>
    );
  }
  return (
    <section class="ps-languages">
      <h3>
        <Languages />
        {t("ps_local")}
      </h3>
      {!studio.script.settings?.sourceLanguage && (
        <label>
          {t("ps_sourceLanguage")}
          <select
            name="sourceLanguage"
            value={sourceLanguage}
            onChange={(e) => setDraft({ ...draft, sourceLanguage: e.currentTarget.value })}
          >
            {languages.map((tag) => <option key={tag} value={tag}>{languageName(tag)}</option>)}
          </select>
        </label>
      )}
      {languages.map(language)}
      <div class="ps-add-language">
        <input
          name="newLanguage"
          aria-label={t("ps_languageTag")}
          list="project-localization-languages"
          placeholder={t("ps_languageExample")}
          maxLength={255}
          value={languageInput}
          onInput={(e) => setLanguageInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.isComposing) return;
            e.preventDefault();
            addLanguage();
          }}
        />
        <datalist id="project-localization-languages">
          {videoLocales.filter((tag) => !languages.includes(tag)).map((tag) =>
            <option key={tag} value={tag}>{languageName(tag)}</option>
          )}
        </datalist>
        <button type="button" disabled={!languageToAdd || alreadyAdded} onClick={addLanguage}>
          {t("ps_addLanguage")}
        </button>
      </div>
      {languageInput.trim() && !languageToAdd && (
        <small role="status">{t("ps_invalidLanguageTag")}</small>
      )}
      {alreadyAdded && <small role="status">{t("ps_languageExists")}</small>}
      <ImportTranslations draft={draft} setDraft={setDraft} video={props} />
    </section>
  );
}
