/** @jsxImportSource preact */
import { RotateCcw } from "lucide-preact";
import { accepts, ids, settingsFor, type Plugin, type PluginSettings, type Setting, type Settings } from "../../src/plugins/catalog";
import { t } from "../i18n/messages";
import { enabled, runtime } from "./state";
import { label } from "./PluginDetails";

function Field({ field, value, set, name }: {
  name?: string; field: Setting; value: Settings[string]; set(value: Settings[string]): void;
}) {
  if (field.type === "boolean") return <input type="checkbox" checked={!!value} onChange={e => set(e.currentTarget.checked)} />;
  if (field.type === "select") return <select name={name} value={String(value)} onChange={e => set(e.currentTarget.value)}>
    {field.options.map(option => <option value={option}>{name === "mode" ? t("aiMode_" + option) : name === "tier" ? t("aiTier_" + option) : option}</option>)}
  </select>;
  if (field.type === "number") return <input name={name} type="number" min={field.min} max={field.max}
    value={String(value)} step="any" onChange={e => {
      const input = e.currentTarget;
      const n = input.valueAsNumber;
      if (accepts(field, n)) set(n);
      else input.value = String(value);
    }} />;
  return <input type="text" maxLength={1024} value={String(value)} onInput={e => set(e.currentTarget.value)} />;
}

export function PluginFields({ plugin, project, settings, global, update }: {
  plugin: Plugin; project: boolean; settings: PluginSettings; global?: PluginSettings;
  update(value: PluginSettings): void;
}) {
  const active = enabled(plugin.id);
  const ai = plugin.id === ids.ai;
  const Approvals = ai && active && runtime.ai?.Approvals;
  const fields = Object.entries(plugin.settings ?? {}).filter(([, field]) => !project || !field.globalOnly);
  const parent = project ? global : undefined;
  const values = project ? settingsFor(plugin, parent, settings) : settingsFor(plugin, settings);
  const defaults = settingsFor(plugin, parent);
  function change(key: string, value: Settings[string]) {
    const next = { ...settings };
    const overrides = { ...next[plugin.id] };
    if (value === defaults[key]) delete overrides[key];
    else overrides[key] = value;
    if (Object.keys(overrides).length) next[plugin.id] = overrides;
    else delete next[plugin.id];
    update(next);
  }
  return <>
    {!!fields.length && <>
      <h3>{label(project ? "Project" : "Global")}</h3>
      {fields.map(([key, field]) => <div class="pm-field" key={key}>
        <label><span>{plugin.digest ? field.label : t("plugin:" + plugin.id + ":setting_" + key, field.label)}{field.description && <small>{field.description}</small>}</span>
          <Field name={ai ? key : undefined} field={field} value={values[key]} set={v => change(key, v)} />
        </label>
        <button type="button" class="icon" title={label(project ? "Inherit" : "Reset")}
          disabled={!Object.hasOwn(settings[plugin.id] ?? {}, key)}
          onClick={() => change(key, defaults[key])}><RotateCcw /></button>
      </div>)}
      {project && <small>{label("FieldHint")}</small>}
    </>}
    {ai && <>
      <p class="ai-tier-hint">{t("aiHint_" + values.tier)} {t(project ? "aiGlobalTier" : "aiReconnect")}</p>
      <p>{t("aiModes")}</p>
    </>}
    {Approvals && <Approvals />}
  </>;
}
