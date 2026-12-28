/** @jsxImportSource preact */
import { useState } from "preact/hooks";
import { getEditorLocale, setEditorLocale } from "../i18n";
import { t } from "../i18n/messages";
import { runtime } from "./state";

export function usePreferences() {
  const fields = runtime.providers.appearance?.preferences ?? [];
  const [initial] = useState(() => Object.fromEntries(fields.map(field =>
    [field.key, localStorage.getItem(field.key) ?? field.initial])));
  const [values, update] = useState(initial);
  const [lang, language] = useState(getEditorLocale());
  const changed = lang !== getEditorLocale() || fields.some(f => initial[f.key] !== values[f.key]);
  function save() {
    for (const { key } of fields) if (values[key] !== initial[key]) localStorage.setItem(key, values[key]);
    if (lang !== getEditorLocale()) setEditorLocale(lang);
    else location.reload();
  }
  function reset() {
    language(getEditorLocale());
    update(initial);
  }
  return { fields, values, update, lang, language, changed, save, reset };
}

export type Preferences = ReturnType<typeof usePreferences>;

export function InterfacePreferences({ preferences, appearance = true, languages = true }: {
  preferences: Preferences; appearance?: boolean; languages?: boolean;
}) {
  const { fields, values, update, lang, language } = preferences;
  const Sample = runtime.providers.appearance?.sample;
  return <>
    {languages && runtime.languages.size > 1 && <label>
      {t("lib_lang")}
      <select value={lang} onChange={e => language(e.currentTarget.value)}>
        {[...runtime.languages].map(([code, name]) => <option value={code}>{name}</option>)}
      </select>
    </label>}
    {appearance && Sample && <Sample values={values} t={t} />}
    {appearance && fields.map(({ key, label, options }) => (
      <label key={key}>{t(label)}
        {options.length ? <select name={key} value={values[key]}
          onChange={e => update({ ...values, [key]: e.currentTarget.value })}>
          {options.map(o => <option value={o.value}>{t(o.label)}</option>)}
        </select> : <input type="checkbox" name={key} checked={values[key] !== "off"}
          onChange={e => update({ ...values, [key]: e.currentTarget.checked ? "on" : "off" })} />}
      </label>
    ))}
  </>;
}
