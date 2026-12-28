/** @jsxImportSource preact */
import { ariaKeys, keyLabel, shortcutTitle } from "./keymap";
import { FullscreenButton } from "./FullscreenButton";
import { ScenotionMark, useApplication } from "@scenotion/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  Clapperboard,
  FilePlus2,
  FolderInput,
  History,
  Info,
  Keyboard,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelsTopLeft,
  Sparkles,
  Pencil,
  Redo2,
  RotateCcw,
  Save,
  Settings,
  Settings2,
  Undo2,
  Monitor,
} from "lucide-preact";
import { version } from "../../package.json";
import { projectURL, type LibraryEntry } from "../../src/narration/library";
import { getEditorLocale } from "../i18n";
import { t } from "../i18n/messages";
import { runCommand } from "../plugins/extensions";
import { McpRequests, PluginButton, PluginManager } from "../plugins/Manager";
import { BASE } from "../narration/api";
import { action, error, historyAvailable, locale, progress, state } from "../narration/studio";
import { Dropdown } from "./Controls";
import type { useDeliveryLayout } from "./DeliveryLayout";
import { viewLayout } from "./Layout";
import {
  backup,
  HistoryDialog,
  importFolderEntry,
  Modal,
  NameDialog,
  PreferencesDialog,
} from "./LibraryTools";
import { command, getCatalog, lib } from "./libraryApi";
import { ProjectDialog } from "./ProjectDialog";
import { locked } from "./shared";
import { editHistory, saveCurrent } from "./editCommands";
import { ShortcutDialog } from "./Shortcuts";
import "./appbar.css";

declare const __SCENOTION_PROJECTS__: { name: string; url: string }[];
type Delivery = ReturnType<typeof useDeliveryLayout>;
type Dialog =
  | "new"
  | "rename"
  | "history"
  | "preferences"
  | "plugins"
  | "settings"
  | "shortcuts"
  | "guide"
  | "feedback"
  | "about";
const home = () => "/?ui=" + getEditorLocale();
const projectPath = (item: LibraryEntry) =>
  projectURL(item, getEditorLocale()) + "&locale=" + locale.value;

export function Wordmark() {
  return (
    <>
      <ScenotionMark />
      Scenotion
    </>
  );
}

function ProjectHub({ open }: { open: (dialog: Dialog) => void }) {
  const { project } = useApplication();
  const data = state.value;
  const [all, switchList] = useState(false);
  const [items, set] = useState<LibraryEntry[]>([]);
  const hub = useRef<HTMLDivElement>(null);
  const previous = useRef(all);
  useLayoutEffect(() => {
    if (previous.current === all) return;
    previous.current = all;
    const target = all ? ".hub-item" : ".switch-project";
    const root = hub.current!;
    (root.querySelector<HTMLElement>(target) ?? root.querySelector("button"))?.focus();
  }, [all]);
  useEffect(() => {
    void getCatalog()
      .then((c) =>
        set(
          c.items
            .filter((i) => i.kind === "project" && !i.problem)
            .sort((a, b) => (b.opened ?? 0) - (a.opened ?? 0)),
        ),
      )
      .catch((e) => (error.value = String(e)));
  }, []);
  const entries = items.map((i) => ({
    href: projectPath(i),
    name: i.name,
    current: i.id === data?.script.project,
    recent: !!i.opened,
    cover: i.cover ? BASE + "/cover?project=" + i.id + "&v=" + i.cover : "",
  }));
  if (!data?.library)
    for (const { name, url } of __SCENOTION_PROJECTS__) {
      entries.push({
        href: "/" + url + "?ui=" + getEditorLocale() + "&locale=" + locale.value,
        name,
        current: name === project.name,
        recent: false,
        cover: "",
      });
    }
  entries.sort((a, b) => Number(b.current) - Number(a.current));
  const shown = all ? entries : entries.filter((i) => i.current || i.recent).slice(0, 3);
  function navigate(event: MouseEvent) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = (event.currentTarget as HTMLAnchorElement).href;
    void action(async () => {
      location.href = url;
    });
  }
  return (
    <div
      ref={hub}
      class="project-hub"
      onKeyDown={(event) => {
        if (all && event.key === (document.dir === "rtl" ? "ArrowRight" : "ArrowLeft")) {
          event.preventDefault();
          switchList(false);
        }
      }}
    >
      <div class="hub-line">
        {all ? (
          <button role="menuitem" data-keep-open onClick={() => switchList(false)}>
            <ArrowLeft class="flow-icon" />
            {t("switchProject")}
          </button>
        ) : (
          <strong>{t("barProjects")}</strong>
        )}
        <a role="menuitem" class="back-to-projects" href={home()} onClick={navigate}>
          {t("barHome")}
          <ChevronRight class="flow-icon" />
        </a>
      </div>
      {!all && (
        <>
          <div class="hub-pair tiles">
            <button role="menuitem" onClick={() => open("new")}>
              <FilePlus2 />
              {lib("new")}
            </button>
            <button
              role="menuitem"
              onClick={() =>
                action(async () => {
                  const item = await importFolderEntry((message) => alert(message));
                  if (item)
                    location.href =
                      item.kind === "project"
                        ? projectPath(item)
                        : home() + "&group=" + encodeURIComponent(item.id);
                })
              }
            >
              <FolderInput />
              {t("barImport")}
            </button>
          </div>
          <div class="hub-line recent">
            {lib("recent")}
            <button
              role="menuitem"
              class="switch-project"
              data-keep-open
              onClick={() => switchList(true)}
              onKeyDown={(event) => {
                if (event.key === (document.dir === "rtl" ? "ArrowLeft" : "ArrowRight")) {
                  event.preventDefault();
                  switchList(true);
                }
              }}
            >
              <ArrowLeftRight />
              {t("switchProject")}
              <ChevronRight class="flow-icon" />
            </button>
          </div>
        </>
      )}
      {shown.map((item) => (
        <a
          role="menuitem"
          key={item.href}
          title={item.name}
          class="hub-item"
          href={item.href}
          aria-current={item.current ? "page" : undefined}
          onClick={item.current ? (e) => e.preventDefault() : navigate}
        >
          <span class="hub-cover">
            {item.cover ? <img src={item.cover} alt="" /> : <Clapperboard />}
          </span>
          <b>{item.name}</b>
          {item.current && <Check class="tick" />}
        </a>
      ))}
      {!all && (
        <>
          <hr />
          <div class="hub-pair">
            <button role="menuitem" title={lib("preferences")} onClick={() => open("preferences")}>
              <Settings />
              {lib("preferences")}
            </button>
            <PluginButton onOpen={() => open("plugins")} />
          </div>
        </>
      )}
    </div>
  );
}

type PluginPage = ReturnType<typeof import("../plugins/extensions").editorPages>[number];

export function PanelMenu<Key extends string>({ view, icons }: {
  view: Omit<ReturnType<typeof viewLayout>, "items" | "toggle"> & {
    items: { id: Key; label: string; checked: boolean }[];
    toggle(id: Key): void;
  };
  icons: Record<Key, typeof PanelsTopLeft>;
}) {
  return <PanelControls icons={icons} view={view} panels={view.items.map(item => ({
    ...item, toggle: () => runCommand("pane." + item.id, () => view.toggle(item.id)),
  }))} />;
}

function WorkspacePanels({ delivery }: { delivery?: Delivery }) {
  if (!delivery) return <PanelMenu view={viewLayout()} icons={{
    materials: PanelLeft, fxLibrary: Sparkles, preview: Monitor, inspector: PanelRight, timeline: PanelBottom,
  }} />;
  const panels = (["settings", "preview", "queue", "strip", "timeline"] as const).map(id => ({
    id,
    label: t(id === "settings" ? "dl_settings" : id === "queue" ? "dl_queue" : id === "strip" ? "dl_clips" : id),
    checked: delivery.full ? delivery.full === id : delivery.open[id],
    toggle: () => delivery.show(id, !!delivery.full || !delivery.open[id]),
  }));
  return <PanelControls delivery={delivery} panels={panels} icons={{
    settings: Settings2, preview: Monitor, queue: PanelRight, strip: Clapperboard, timeline: PanelBottom,
  }} />;
}

function PanelControls({ delivery, view, panels, icons }: {
  delivery?: Delivery;
  view?: Pick<ReturnType<typeof viewLayout>, "active" | "full" | "count" | "maximize" | "reset">;
  panels: { id: string; label: string; checked: boolean; toggle(): void }[];
  icons: Record<string, typeof PanelsTopLeft>;
}) {
  const count = panels.filter((p) => p.checked).length;
  return (
    <>
      <div class="hub-line panel-caption">
        {t("barPanels")}
        <span>
          {count} / {panels.length}
        </span>
      </div>
      {panels.map(({ id, label, checked, toggle }) => {
        const Icon = icons[id] ?? PanelsTopLeft;
        const last = checked && count === 1;
        return (
          <button
            role="menuitemcheckbox"
            data-pane={id}
            data-keep-open
            key={id}
            aria-checked={checked}
            disabled={last}
            title={last ? t("barLast") : undefined}
            onClick={toggle}
          >
            <Icon />
            {label}
            {checked && <Check class="tick" />}
          </button>
        );
      })}
      <hr />
      {delivery?.full && (
        <button role="menuitem" class="maximize-panel" onClick={() => delivery.maximize(null)}>
          <Minimize2 />
          {t("barRestore")}
          <kbd>Esc</kbd>
        </button>
      )}
      {delivery && <button role="menuitem" class="reset-layout" onClick={delivery.reset}>
        <RotateCcw />{t("resetLayout")}
      </button>}
      {view && (
        <>
          <button role="menuitem" class="maximize-panel" onClick={view.maximize}>
            {view.full ? <Minimize2 /> : <Maximize2 />}
            {view.full
              ? t("barRestore")
              : view.count === 1
                ? t("barShow")
                : t("barMax") + " " + view.active}
            {view.full && <kbd>Esc</kbd>}
          </button>
          <button role="menuitem" class="reset-layout" onClick={view.reset}>
            <RotateCcw />
            {t("resetLayout")}
          </button>
          <hr />
        </>
      )}
    </>
  );
}

function ViewMenu({ delivery, pluginPage }: { delivery?: Delivery; pluginPage?: PluginPage }) {
  return (
    <>
      {pluginPage ? pluginPage.panels?.() : <WorkspacePanels delivery={delivery} />}
      <FullscreenButton workspace />
    </>
  );
}

function HelpDialog({ kind, close }: { kind: "guide" | "feedback" | "about"; close: () => void }) {
  const [feedback, set] = useState("");
  const [status, report] = useState("");
  return (
    <Modal
      title={t(kind === "guide" ? "barGuide" : kind === "feedback" ? "barFeedback" : "barAbout")}
      close={close}
    >
      {kind === "guide" ? (
        <ol class="quick-guide">
          {["barIntro", "barLayout", "barFinish"].map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ol>
      ) : kind === "about" ? (
        <p class="brand">
          <Wordmark /> <small>v{version}</small>
        </p>
      ) : (
        <>
          <textarea
            class="feedback"
            aria-label={t("barFeedback")}
            rows={5}
            placeholder={t("barHint")}
            value={feedback}
            onInput={(e) => {
              set(e.currentTarget.value);
              report("");
            }}
          />
          <footer>
            <span role="status">{status}</span>
            <button
              class="primary"
              disabled={!feedback.trim()}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    "Scenotion " + version + "\n" + feedback.trim(),
                  );
                  report(t("barCopied"));
                } catch (e) {
                  report(String(e));
                }
              }}
            >
              {t("barCopy")}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}

export function MenuBar({ delivery, tabs, pluginPage }: { delivery?: Delivery; tabs?: import("preact").ComponentChildren; pluginPage?: PluginPage }) {
  const { project } = useApplication();
  const [dialog, show] = useState<Dialog>();
  const [root, setRoot] = useState("");
  const close = () => show(undefined);
  const data = state.value;
  const id = data?.script.project;
  const name = data?.library?.name ?? project.name;
  useEffect(() => {
    if (data?.library && id) void command("opened", { id }).catch((e) => (error.value = String(e)));
  }, [id]);
  function open(kind: Dialog) {
    void action(async () => {
      if (kind === "new") setRoot((await getCatalog()).preferences.root);
      show(kind);
    });
  }
  return (
    <>
      <Dropdown
        role="menu"
        name="app-menu"
        buttonClass="brand"
        label={t("barLogo")}
        trigger={<Wordmark />}
        disabled={locked()}
      >
        <ProjectHub open={open} />
      </Dropdown>
      <span class="divider" />
      <Dropdown
        role="menu"
        name="project-name"
        label={name + " · " + t("barProjectMenu")}
        trigger={<span>{name}</span>}
        disabled={locked()}
      >
        {data?.library && (
          <>
            <button role="menuitem" onClick={() => open("rename")}>
              <Pencil />
              {t("barRename")}
            </button>
            <hr />
          </>
        )}
        {!delivery && (
          <>
            <button role="menuitem" aria-keyshortcuts={ariaKeys("undo")} onClick={() => runCommand("undo", () => editHistory())}>
              <Undo2 />
              {t("undo")}
              <kbd>{keyLabel("undo")}</kbd>
            </button>
            <button
              role="menuitem"
              aria-keyshortcuts={ariaKeys("redo")}
              onClick={() => runCommand("redo", () => editHistory(true))}
            >
              <Redo2 />
              {t("redo")}
              <kbd>{keyLabel("redo")}</kbd>
            </button>
          </>
        )}
        <button role="menuitem" aria-keyshortcuts={ariaKeys("save")} onClick={() => runCommand("save", saveCurrent)}>
          <Save />
          {t("saveProject")}
          <kbd>{keyLabel("save")}</kbd>
        </button>
        {data?.library && (
          <>
            <button role="menuitem" onClick={() => open("history")}>
              <History />
              {lib("history")}
            </button>
            <button
              role="menuitem"
              data-tip={lib("backupHint")}
              onClick={() => action(() => backup(data.script.project))}
            >
              <Archive />
              {lib("backup")}
            </button>
          </>
        )}
        <hr />
        <button role="menuitem" class="project-settings" onClick={() => open("settings")}>
          <Settings2 />
          {t("projectSettings")}
        </button>
      </Dropdown>
      {!delivery && <div class="history-tools" role="group" aria-label={t("historyTools")}>
        <button class="icon save-project" aria-label={t("saveProject")} title={shortcutTitle(t("saveProject"), "save")}
          aria-keyshortcuts={ariaKeys("save")} disabled={locked() || !data}
          onClick={() => runCommand("save", saveCurrent)}>
          {progress.value === t("projectSaved") ? <Check /> : <Save />}
        </button>
        <button class="icon" aria-keyshortcuts={ariaKeys("undo")} aria-label={t("undo")} title={shortcutTitle(t("undo"), "undo")}
          disabled={locked() || !historyAvailable(false)} onClick={() => runCommand("undo", () => editHistory())}><Undo2 /></button>
        <button class="icon" aria-keyshortcuts={ariaKeys("redo")} aria-label={t("redo")} title={shortcutTitle(t("redo"), "redo")}
          disabled={locked() || !historyAvailable(true)} onClick={() => runCommand("redo", () => editHistory(true))}><Redo2 /></button>
      </div>}
      <div class="grow">{tabs}</div>
      {pluginPage?.tools?.()}
      <McpRequests />
      {(!pluginPage || pluginPage.panels) && <Dropdown
        role="menu"
        name="view-menu"
        buttonClass="icon"
        label={t("barView")}
        align="end"
        trigger={<PanelsTopLeft />}
      >
        <ViewMenu delivery={delivery} pluginPage={pluginPage} />
      </Dropdown>}
      <Dropdown
        role="menu"
        name="help-menu"
        buttonClass="icon"
        label={t("barHelp")}
        align="end"
        trigger={<CircleHelp />}
      >
        <button role="menuitem" onClick={() => show("guide")}>
          <BookOpen />
          {t("barGuide")}
        </button>
        <button role="menuitem" onClick={() => show("shortcuts")}>
          <Keyboard />
          {t("shortcuts")}
        </button>
        <button role="menuitem" onClick={() => show("feedback")}>
          <MessageSquare />
          {t("barFeedback")}
        </button>
        <hr />
        <button role="menuitem" onClick={() => show("about")}>
          <Info />
          {t("barAbout")}
        </button>
      </Dropdown>
      {dialog === "shortcuts" && <ShortcutDialog close={close} />}
      {dialog === "plugins" && <PluginManager close={close} />}
      {dialog === "preferences" && <PreferencesDialog close={close} />}
      {dialog === "settings" && <ProjectDialog close={close} />}
      {dialog === "history" && id && <HistoryDialog id={id} close={close} />}
      {(dialog === "guide" || dialog === "feedback" || dialog === "about") && (
        <HelpDialog kind={dialog} close={close} />
      )}
      {(dialog === "new" || dialog === "rename") && (
        <NameDialog
          modal={dialog}
          initialName={dialog === "rename" ? name : ""}
          root={root}
          close={close}
          submit={async (name, folder, sourceLanguage) => {
            if (dialog === "new")
              location.href = projectPath(await command<LibraryEntry>("new", { name, folder, sourceLanguage }));
            else {
              await command("rename", { id, name });
              const current = state.value;
              if (current?.library && current.script.project === id)
                state.value = { ...current, library: { ...current.library, name } };
              document.title = name + " | Scenotion";
              close();
            }
          }}
        />
      )}
    </>
  );
}
