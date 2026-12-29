/** @jsxImportSource preact */
import { runtime } from "../plugins/state";
import { ids, type Catalog as PluginCatalog, type PluginSettings } from "../../src/plugins/catalog";
import { PluginFields } from "../plugins/PluginFields";
import { nameOf } from "../plugins/PluginDetails";
import { BASE, footageUrl, readJson } from "../narration/api";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Archive, FolderOpen, History, Settings, X, Monitor, HardDrive } from "lucide-preact";
import type { Checkpoint, Preferences, LibraryEntry as Item } from "../../src/narration/library";
import type { VideoAsset } from "../../src/narration/timeline";
import { languageName, normalizeLanguageTag, videoLocales } from "../../src/narration/model";
import { refresh, state } from "../narration/studio";
import { mediaLanguage } from "../narration/mediaLanguages";
import { loadHardware } from "../narration/hardware";
import { InterfacePreferences, usePreferences } from "../plugins/InterfacePreferences";
import { getEditorLocale } from "../i18n";
import { t } from "../i18n/messages";
import { Suspense } from "preact/compat";
import { lib, choose, getCatalog, command, post } from "./libraryApi";

export function Modal({
  title,
  close,
  children,
  preferences = false,
}: {
  preferences?: boolean;
  title: string;
  close: () => void;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      class={preferences ? "sn-preferences" : "lib-modal"}
      aria-label={title}
      onCancel={event => {
        event.stopPropagation();
        close();
      }}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
        const dialog = event.currentTarget;
        const element = event.target as HTMLElement;
        if (element.closest("dialog") !== dialog || !dialog.parentElement?.closest("dialog")) return;
        // A nested preferences panel owns Escape, even while hardware discovery is pending.
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <header>
        <h2>
          {preferences && <Settings />}
          {title}
        </h2>
        <button type="button" class="icon" title={t("close")} onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function PreferencesButton({ text = false }: { text?: boolean }) {
  const [open, set] = useState(false);
  return (
    <>
      <button
        class={text ? "lib-nav" : "icon"}
        title={lib("preferences")}
        onClick={() => set(true)}
      >
        <Settings />
        {text && lib("preferences")}
      </button>
      {open && <PreferencesDialog close={() => set(false)} />}
    </>
  );
}

export function PreferencesDialog({ close, initialResources = false }: { close: () => void; initialResources?: boolean }) {
  const [draft, set] = useState<Preferences>();
  const [initial, setInitial] = useState<Preferences>();
  const [catalog, setCatalog] = useState<PluginCatalog>();
  const [settings, setSettings] = useState<PluginSettings>({});
  const [saving, setSaving] = useState(false);
  const ai = catalog?.plugins.find(plugin => plugin.id === ids.ai);
  const [problem, fail] = useState("");
  const [tab, show] = useState(initialResources ? "resources" : "general");
  const CodecPanel = runtime.hardware?.CodecPanel;
  const preferences = usePreferences();
  const patch = (p: Partial<Preferences>) => set((d) => d && { ...d, ...p });
  useEffect(() => {
    // The global catalog has its own revision, even when preferences open inside a project.
    void Promise.all([getCatalog(), fetch(BASE + "/plugins").then(readJson<PluginCatalog>)])
      .then(([c, plugins]) => {
        setCatalog(plugins);
        setSettings(plugins.globalSettings ?? {});
        setInitial(c.preferences);
        set(c.preferences);
        if (CodecPanel) void loadHardware();
      })
      .catch((e) => {
        alert(String(e));
        close();
      });
  }, []);
  return (
    draft && (
      <Modal title={lib("preferences")} close={close} preferences>
        <nav class="pref-tabs" aria-label={lib("preferences")}>
          <button aria-pressed={tab === "general"} onClick={() => show("general")}>
            {lib("general")}
          </button>
          {preferences.fields.length > 0 && (
            <button class="pref-style" aria-pressed={tab === "style"} onClick={() => show("style")}>
              {lib("style")}
            </button>
          )}
          {ai && <button class="pref-ai" aria-pressed={tab === "ai"} onClick={() => show("ai")}>
            {nameOf(ai)}
          </button>}
          <button aria-pressed={tab === "resources"} onClick={() => show("resources")}>
            {lib("resources")}
          </button>
        </nav>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (saving || !catalog) return;
            setSaving(true);
            try {
              if (draft !== initial) {
                await command("preferences", { preferences: draft });
                setInitial(draft);
              }
              if (JSON.stringify(settings) !== JSON.stringify(catalog.globalSettings ?? {})) {
                await post("/plugins", { action: "save", scope: "global", revision: catalog.revision,
                  selection: catalog.global, profiles: catalog.profiles, settings });
              }
              preferences.save();
            } catch (e) {
              fail(String(e));
              setSaving(false);
            }
          }}
        >
          <div class="pref-body" key={tab}>
            {tab === "ai" && ai ? (
              <section class="pm-settings pref-ai-settings">
                {catalog?.global[ids.ai]
                  ? <PluginFields plugin={ai} project={false} settings={settings} update={setSettings} />
                  : <p>{t("pluginEnableFirst")}</p>}
              </section>
            ) : tab === "style" ? (
              <section class="pref-fields pref-appearance">
                <InterfacePreferences preferences={preferences} languages={false} />
              </section>
            ) : tab === "resources" ? (
              CodecPanel ? <Suspense fallback={null}><CodecPanel
                value={draft.codecs}
                onChange={(codecs) => patch({ codecs })}
                cacheMB={draft.cacheMB}
                onCache={(cacheMB) => patch({ cacheMB })}
              /></Suspense> : <section class="pref-fields">
                <p>{t("pluginHardwareOff")}</p>
              </section>
            ) : (
              <section class="pref-fields">
                {runtime.languages.size > 1 && <h3>
                  <Monitor />
                  {lib("interface")}
                </h3>}
                <InterfacePreferences preferences={preferences} appearance={false} />
                <h3>
                  <HardDrive />
                  {lib("storage")}
                </h3>
                <label>
                  {lib("root")}
                  <button
                    type="button"
                    class="pref-folder"
                    data-tip={draft.root}
                    onClick={async () => {
                      try {
                        const root = await choose(draft.root);
                        if (root) patch({ root });
                      } catch (e) {
                        fail(String(e));
                      }
                    }}
                  >
                    <FolderOpen />
                    <span>{draft.root}</span>
                  </button>
                </label>
                <h3>
                  <History />
                  {lib("auto")}
                </h3>
                <label data-tip={lib("saveHint")}>
                  {lib("minutes")}
                  <input
                    name="autoMinutes"
                    type="number"
                    min="0"
                    max="1440"
                    required
                    value={draft.autoMinutes}
                    onInput={(e) => patch({ autoMinutes: e.currentTarget.valueAsNumber })}
                  />
                </label>
                <label data-tip={lib("keepHint")}>
                  {lib("keep")}
                  <input
                    name="keep"
                    type="number"
                    min="1"
                    max="200"
                    required
                    value={draft.keep}
                    onInput={(e) => patch({ keep: e.currentTarget.valueAsNumber })}
                  />
                </label>
              </section>
            )}
            {problem && <p role="alert">{problem}</p>}
          </div>
          <footer>
            <button type="button" onClick={close}>
              {t("cancel")}
            </button>
            <button class="primary" disabled={saving}>{t("save")}</button>
          </footer>
        </form>
      </Modal>
    )
  );
}

export async function importFolderEntry(fail: (problem: string) => void) {
  const folder = await choose();
  if (!folder) return;
  const result = await command<Item>("import", { folder });
  if (result.kind === "group") {
    const { items } = await getCatalog();
    const info = items.find((i) => i.id === result.id);
    const refs = info?.members?.filter((ref) => !items.some((p) => p.id === ref.id)) ?? [];
    if (refs.length && confirm(lib("resolve") + "\n" + refs.map((ref) => ref.folder).join("\n"))) {
      const { failures } = await command<{ failures: string[] }>("resolve", { id: result.id });
      if (failures.length) fail(lib("missing") + " · " + failures.join(", "));
    }
  }
  return result;
}

export function NameDialog({
  modal,
  initialName,
  root,
  close,
  submit,
}: {
  modal: string;
  initialName?: string;
  root: string;
  close: () => void;
  submit: (name: string, folder: string, sourceLanguage?: string) => Promise<void>;
}) {
  const [name, rename] = useState(initialName ?? "");
  const [folder, where] = useState(root);
  const [language, setLanguage] = useState("");
  const sourceLanguage = normalizeLanguageTag(language);
  const [pending, busy] = useState(false);
  const [problem, fail] = useState("");
  async function run(job: () => Promise<void>) {
    if (pending) return;
    fail("");
    busy(true);
    try {
      await job();
    } catch (e) {
      fail(String(e));
    } finally {
      busy(false);
    }
  }
  return (
    <Modal title={lib(modal)} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (modal === "new" && !sourceLanguage) return;
          void run(() => submit(name.trim(), folder, sourceLanguage));
        }}
      >
        <label>
          {lib("name")}
          <input
            autoFocus
            name="name"
            maxLength={120}
            required
            value={name}
            onInput={(e) => rename(e.currentTarget.value)}
          />
        </label>
        {modal === "new" && (
          <label>
            {t("ps_sourceLanguage")}
            <input
              name="sourceLanguage"
              list="project-source-languages"
              placeholder={t("ps_languageExample")}
              maxLength={255}
              required
              value={language}
              onInput={(e) => setLanguage(e.currentTarget.value)}
            />
            <datalist id="project-source-languages">
              {videoLocales.map((tag) => <option key={tag} value={tag}>{languageName(tag)}</option>)}
            </datalist>
          </label>
        )}
        {modal !== "rename" && (
          <label>
            {lib("path")}
            <button
              type="button"
              title={folder}
              onClick={() =>
                run(async () => {
                  const path = await choose(folder);
                  if (path) where(path);
                })
              }
            >
              <FolderOpen />
              <span>{folder}</span>
            </button>
          </label>
        )}
        {modal === "new" && language.trim() && !sourceLanguage && (
          <p role="status">{t("ps_invalidLanguageTag")}</p>
        )}
        {problem && <p role="alert">{problem}</p>}
        <footer>
          <button type="button" onClick={close}>
            {t("cancel")}
          </button>
          <button
            class="primary"
            data-tip={modal === "group" ? lib("references") : undefined}
            disabled={pending || !name.trim() || (modal === "new" && !sourceLanguage)}
          >
            {lib(modal === "rename" ? "save" : modal)}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export async function backup(id: string) {
  const folder = await choose();
  if (folder) {
    const result = await command<{ folder: string }>("backup", { id, folder });
    alert(lib("backed") + "\n" + result.folder);
  }
}

export function HistoryDialog({ id, close }: { id: string; close: () => void }) {
  const [entries, list] = useState<Checkpoint[]>([]);
  const [name, rename] = useState("");
  const [pending, busy] = useState(false);
  const [problem, fail] = useState("");
  async function run(job?: () => Promise<unknown>) {
    busy(true);
    fail("");
    try {
      await job?.();
      list(await command<Checkpoint[]>("history", { id }));
    } catch (e) {
      fail(String(e));
    } finally {
      busy(false);
    }
  }
  useEffect(() => {
    void run();
  }, [id]);
  return (
    <Modal title={lib("history")} close={close}>
      <form
        class="row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await command("snapshot", { id, name });
            rename("");
          });
        }}
      >
        <input
          placeholder={lib("name")}
          required
          maxLength={120}
          value={name}
          onInput={(e) => rename(e.currentTarget.value)}
        />
        <button class="primary" disabled={pending || !name.trim()}>
          {lib("snapshot")}
        </button>
      </form>
      <div class="lib-rows">
        {entries.map((entry) => (
          <div class="row" key={entry.file}>
            <div class="grow">
              <strong>{entry.name || lib(entry.kind === "restore" ? "before" : entry.kind)}</strong>
              <small>{new Date(entry.time).toLocaleString(getEditorLocale())}</small>
            </div>
            <button
              disabled={pending}
              onClick={() => {
                if (confirm(lib("restoreHint")))
                  void run(async () => {
                    await command("restore", { id, file: entry.file });
                    location.reload();
                  });
              }}
            >
              {lib("restore")}
            </button>
          </div>
        ))}
        {!entries.length && <small>{lib("noHistory")}</small>}
      </div>
      {problem && <p role="alert">{problem}</p>}
      <footer>
        <button
          data-tip={lib("backupHint")}
          disabled={pending}
          onClick={() => run(() => backup(id))}
        >
          <Archive />
          {lib("backup")}
        </button>
      </footer>
    </Modal>
  );
}

export async function linkSource(audio: boolean, replace?: string) {
  const q = new URLSearchParams({ project: state.value!.script.project, link: "1" });
  if (audio) q.set("audio", "1");
  if (replace) q.set("replace", replace);
  else if (mediaLanguage.peek()) q.set("mediaLocale", mediaLanguage.peek()!);
  const result = await post<VideoAsset | null>(footageUrl(q), { uiLocale: getEditorLocale() });
  if (result) await refresh();
  return result;
}
