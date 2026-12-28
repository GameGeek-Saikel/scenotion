/** @jsxImportSource preact */
import { useState } from "preact/hooks";
import { ArrowUpRight } from "lucide-preact";
import { ids, type Plugin, type PluginSettings } from "../../src/plugins/catalog";
import { t } from "../i18n/messages";
import { InterfacePreferences, type Preferences } from "./InterfacePreferences";
import { PreferencesDialog } from "../workspace/LibraryTools";
import { state } from "../narration/studio";
import { ProjectDialog } from "../workspace/ProjectDialog";
import { enabled, runtime } from "./state";
import { PluginFields } from "./PluginFields";
import { label } from "./PluginDetails";

export function Configuration({ plugin, project, settings, global, update, preferences, changed }: {
  plugin: Plugin; project: boolean; settings: PluginSettings; global?: PluginSettings;
  update(value: PluginSettings): void; preferences: Preferences; changed: boolean;
}) {
  const [page, show] = useState<"ps_uiLanguages" | "ps_loudness" | "ps_local" | "ps_color" | "ps_codecs" | "resources">();
  const appearance = !!plugin.provides?.includes("appearance");
  const languages = plugin.id === ids.ui;
  const audio = plugin.provides?.includes("audio");
  const video = plugin.provides?.includes("video");
  const color = plugin.provides?.includes("color");
  const formats = plugin.id === ids.formats;
  const hardware = plugin.id === ids.hardware;
  const active = enabled(plugin.id);
  const fields = Object.entries(plugin.settings ?? {});
  return <><div class="pm-settings">
    <PluginFields plugin={plugin} project={project} settings={settings} global={global} update={update} />
    {(languages || appearance) && <>
      <h3>{label("Browser")}</h3>
      {active ? <InterfacePreferences preferences={preferences} appearance={appearance} languages={languages} /> :
        <p>{label("EnableFirst")}</p>}
    </>}
    {languages && active && runtime.project && <button disabled={changed} onClick={() => show("ps_uiLanguages")}>
      {t("ps_uiLanguages")}<ArrowUpRight />
    </button>}
    {formats && <p>{label("ExtendedSettings")}</p>}
    {hardware && <>
      <h3>{t("ps_codecs")}</h3>
      <p>{label("FormatSettings")}</p>
      {active ? <button disabled={changed} title={changed ? label("SaveFirst") : undefined}
        onClick={() => show(runtime.project && !state.value?.library ? "ps_codecs" : "resources")}>
        {t("ps_resources")}<ArrowUpRight />
      </button> : <p>{label("EnableFirst")}</p>}
    </>}
    {(audio || video || color) && <>
      <h3>{t("projectSettings")}</h3>
      {!runtime.project ? <p>{label("OpenProject")}</p> : !active ? <p>{label("EnableFirst")}</p> :
        <>{audio && <button onClick={() => show("ps_loudness")}>{t("ps_loudness")}<ArrowUpRight /></button>}
          {video && runtime.providers.video?.settings && <button onClick={() => show("ps_local")}>{t("ps_local")}<ArrowUpRight /></button>}
          {video && !runtime.providers.video?.settings && <p>{label("NoSettings")}</p>}
          {color && runtime.providers.color?.settings && <button onClick={() => show("ps_color")}>{t("ps_color")}<ArrowUpRight /></button>}
          {color && !runtime.providers.color?.settings && <p>{label("NoSettings")}</p>}
        </>}
    </>}
    {!fields.length && !appearance && !languages && !audio && !video && !color && !formats && !hardware &&
      <p>{label(plugin.id === ids.code ? "CodeSettings" : "NoSettings")}</p>}
  </div>
    {page === "resources" ? <PreferencesDialog initialResources close={() => show(undefined)} /> :
      page && <ProjectDialog initialPage={page} close={() => show(undefined)} />}
  </>;
}
