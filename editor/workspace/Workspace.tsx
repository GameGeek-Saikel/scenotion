/** @jsxImportSource preact */
import { signal, type Signal } from "@preact/signals";
import type { Marks, Range } from "./timelineRange";
import { useEffect, useState } from "preact/hooks";
import { MotionCanvasEditor, ProjectSelection, useApplication, type ProjectData } from "@scenotion/ui";
import {
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  Palette,
  Video,
  ArrowLeft,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  Languages,
  Moon,
  Sun,
  X,
  TriangleAlert,
} from "lucide-preact";
import { activeEditorPage, editorPages, view, runCommand } from "../plugins/extensions";
import { runtime } from "../plugins/state";
import { McpRequests, PluginButton } from "../plugins/Manager";
import { getEditorLocale, setEditorLocale } from "../i18n";
import { t } from "../i18n/messages";
import { useDeliveryLayout } from "./DeliveryLayout";
import { DeliveryPage } from "./DeliveryPage";
import { Home } from "./Home";
import { Dropdown } from "./Controls";
import { MenuBar, Wordmark } from "./MenuBar";
import { locale, state, action, busy, error, phase, progress, recovery } from "../narration/studio";
import { layout, paneLabel, Splitter, trackPane, videoDock } from "./Layout";
import { DockSurface } from "./Dock";
import { Inspector, Media } from "./Media";
import { Preview } from "./Preview";
import type { PreviewMode } from "./previewTransport";
import { Shortcuts } from "./Shortcuts";
import { Timeline } from "./Timeline";
import { comparison } from "../narration/compare";
import { locked, needsVideo, openPanel } from "./shared";

function useTheme() {
  const appearance = runtime.providers.appearance;
  const [theme, setTheme] = useState(appearance?.theme ?? "dark");
  const light = theme === "light";
  const current = getEditorLocale();
  return {
    theme,
    buttons: (
      <>
        <McpRequests />
        <PluginButton />
        {runtime.languages.size > 1 && <Dropdown
          name="lib-language"
          label={t("language")}
          buttonClass="icon"
          role="menu"
          align="end"
          trigger={<><Languages /><ChevronDown /></>}
          disabled={busy.value || phase.value !== "idle"}
        >
          {[...runtime.languages].map(([code, name]) => (
            <button key={code} type="button" role="menuitemradio"
              aria-checked={code === current}
              onClick={() => { if (code !== current) setEditorLocale(code); }}>
              <span lang={code} dir="auto">{name}</span>
              {code === current && <Check aria-hidden="true" />}
            </button>
          ))}
        </Dropdown>}
        {appearance && <button
          class="icon"
          title={t(light ? "dark" : "light")}
          onClick={() => setTheme(appearance.toggleTheme())}
        >
          {light ? <Moon /> : <Sun />}
        </button>}
      </>
    ),
  };
}

function Brand() {
  return (
    <a class="brand" href={"/?ui=" + getEditorLocale()} title={t("openProjects")}>
      <Wordmark />
    </a>
  );
}

function Notice() {
  const missing = state.value?.plugins?.missing ?? [];
  const [dismissed, dismiss] = useState(false);
  const message = error.value || progress.value || (!dismissed && (runtime.issues[0] ||
    (missing.length ? t("pluginMissing") + " " + missing.join(", ") : "")));
  useEffect(() => {
    if (!progress.value || busy.value || error.value) return;
    const id = setTimeout(() => {
      progress.value = "";
    }, 3200);
    return () => clearTimeout(id);
  }, [message, busy.value]);
  if (!message && recovery.value.length === 0) return null;
  return (
    <div class="notice" role={error.value ? "alert" : "status"}>
      {error.value || missing.length || runtime.issues.length ? <TriangleAlert class="danger" /> : <Check />}
      {message || <button onClick={() => openPanel("voice")}>{t("recover")}</button>}
      {message && (
        <button
          class="icon"
          title={t("close")}
          onClick={() => {
            if (!error.value && !progress.value) dismiss(true);
            error.value = progress.value = "";
          }}
        >
          <X />
        </button>
      )}
    </div>
  );
}

const pageIcons = { video: Video, file: FileText, image: ImageIcon, layout: LayoutGrid, palette: Palette };

function EditorTabs({ pages, current, selectPage }: {
  pages: ReturnType<typeof editorPages>;
  current: string;
  selectPage(id: string): void;
}) {
  const tabs = [
    ...pages.filter(page => page.beforeVideo),
    { id: "video", title: "video", icon: "video" as const },
    ...pages.filter(page => !page.beforeVideo),
  ];
  return (
    <div class="editor-tabs" role="tablist" aria-label={t("editorPages")}>
      {tabs.map(({ id, title, icon }, index) => {
        const Icon = pageIcons[icon];
        const selected = id === current;
        return <button key={id} type="button" role="tab" aria-selected={selected}
          tabIndex={selected ? 0 : -1} disabled={locked()} title={t(title)}
          onClick={() => {
            if (selected) return;
            selectPage(id);
          }}
          onKeyDown={event => {
            const rtl = document.documentElement.dir === "rtl";
            const next = event.key === (rtl ? "ArrowLeft" : "ArrowRight") ? (index + 1) % tabs.length
              : event.key === (rtl ? "ArrowRight" : "ArrowLeft") ? (index + tabs.length - 1) % tabs.length
              : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
            if (next < 0) return;
            event.preventDefault();
            const button = event.currentTarget.parentElement!.children[next] as HTMLButtonElement;
            button.focus();
            button.click();
          }}>
          <Icon aria-hidden="true" strokeWidth={1.7} />
          {t(title)}
        </button>;
      })}
    </div>
  );
}

function StudioWorkspace() {
  const grid = layout();
  const Effects = runtime.effects?.Library;
  const deliveryLayout = useDeliveryLayout();
  const { player } = useApplication();
  const [delivery, setDelivery] = useState(false);
  const pageId = activeEditorPage.value;
  const pages = editorPages();
  const active = pages.find(page => page.id === pageId);
  const fromCover = !!runtime.cover && active?.id === runtime.cover.page;
  const canExportCover = !!runtime.cover && (fromCover || !!state.value?.script.covers);
  const [deliveryRange, setDeliveryRange] = useState<Range>();
  const [ranges] = useState(() => new Map<string, Signal<Marks>>());
  const language = locale.value;
  const pair = comparison.value;
  for (const tag of pair ?? [language]) if (!ranges.has(tag)) ranges.set(tag, signal<Marks>({}));
  const [previewMode, setPreviewMode] = useState<PreviewMode>("once");
  const { theme } = useTheme();
  const back = () => setDelivery(false);
  const openDelivery = (range?: Range) =>
    void action(async () => {
      player.togglePlayback(false);
      setDeliveryRange(range);
      setDelivery(true);
    });
  return (
    <div
      onPointerDownCapture={delivery || active ? undefined : trackPane}
      class={"sn workspace " + (delivery ? "delivery" : active ? "plugin-page" : grid.hidden)}
      style={delivery ? undefined : { gridTemplateRows: "auto minmax(0, 1fr)" }}
      data-theme={theme}
    >
      {view("appbar", <header class="appbar">
        <MenuBar delivery={delivery ? deliveryLayout : undefined} pluginPage={delivery ? undefined : active}
          tabs={delivery ? undefined : (
            <EditorTabs pages={pages} current={active?.id ?? "video"} selectPage={id => {
              player.togglePlayback(false);
              activeEditorPage.value = id;
            }} />
          )} />
        <span class="divider" />
        <button
          class={delivery ? "primary dl-back" : "primary export"}
          disabled={!delivery && (locked() || (needsVideo() && !canExportCover) || !!runtime.issues.length)}
          onClick={() => runCommand(delivery ? "delivery.close" : "delivery.open", delivery ? back : openDelivery)}
        >
          {delivery ? <ArrowLeft /> : <ArrowUpFromLine />}
          {t(delivery ? "dl_back" : "export")}
        </button>
      </header>)}
      {delivery ? (
        view("delivery", <DeliveryPage layout={deliveryLayout} back={back} initialRange={deliveryRange} fromCover={fromCover} />)
      ) : active ? (
        <div class="editor-page" role="tabpanel" aria-label={t(active.title)}>{active.render()}</div>
      ) : (
        <>
          <DockSurface class="video-layout" style={{ gridTemplateColumns: grid.columns }}
            model={videoDock} initial={grid.initial} visible={grid.visible} label={paneLabel}
            minimums={{ materials: [206, 160], preview: [320, 192], inspector: [220, 144], timeline: [384, 185] }}>
            <div class="media-stack" style={{ gridTemplateRows: grid.mediaRows }}>
              {view("materials", <Media />)}
              {grid.splitMedia && <Splitter side="fxLibrary" />}
              {Effects && view("effects", <Effects />)}
            </div>
            {grid.splitColumns && <Splitter side="materials" />}
            <div class="edit-stack" style={{ gridTemplateRows: grid.editRows }}>
              <div class="upper" style={{ gridTemplateColumns: grid.viewerColumns }}>
                {view("preview", <Preview mode={previewMode} setMode={setPreviewMode} />)}
                {grid.splitViewer && <Splitter side="inspector" />}
                {view("inspector", <Inspector />)}
              </div>
              {grid.splitTimeline && <Splitter side="timeline" />}
              {view("timeline", <Timeline ranges={ranges} deliver={openDelivery} />)}
            </div>
          </DockSurface>
          <Shortcuts />
        </>
      )}
      <Notice />
    </div>
  );
}

function NativePluginButton() {
  return (
    <div class="sn native-plugins">
      <McpRequests />
      <PluginButton />
    </div>
  );
}

export function Workspace() {
  const editor = runtime.providers.appearance
    ? <StudioWorkspace />
    : <MotionCanvasEditor navigationActions={<NativePluginButton />} />;
  return <>{view("workspace", editor)}</>;
}

export function Projects({ projects }: { projects: ProjectData[] }) {
  const home = runtime.providers.appearance
    ? <StudioHome projects={projects} />
    : <ProjectSelection projects={projects} headerActions={<NativePluginButton />} />;
  return <>{view("home", home)}</>;
}

function StudioHome({ projects }: { projects: ProjectData[] }) {
  const { theme, buttons } = useTheme();
  return <Home theme={theme} buttons={buttons} brand={<Brand />} projects={projects} />;
}
