/** @jsxImportSource preact */
import { view as pluginView } from "../plugins/extensions";
import { batch, effect, signal, type Signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { t } from "../i18n/messages";
import { runtime } from "../plugins/state";
import { inspectorLane, panel, showInspector } from "./shared";
import { createDock } from "./Dock";
import { split } from "./docking";

const panes = {
  materials: signal(localStorage.getItem("scenotion.materials") !== "false"),
  fxLibrary: signal(localStorage.getItem("scenotion.fxLibrary") !== "false"),
  preview: signal(localStorage.getItem("scenotion.preview") !== "false"),
  inspector: showInspector,
  timeline: signal(localStorage.getItem("scenotion.timeline") !== "false"),
};
type Pane = keyof typeof panes;
const defaults = { fxLibrary: 45, ...runtime.layout };
type Split = keyof typeof defaults;
const isColumn = (key: Split) => key === "materials" || key === "inspector";
const sizes = signal({ ...defaults });
for (const key of Object.keys(defaults) as Split[]) {
  const value = Number(localStorage.getItem("scenotion.size." + key));
  const valid = isColumn(key) ? value >= 14 && value <= 46 : value >= 18 && value <= 74;
  if (runtime.providers.appearance && valid) sizes.value[key] = value;
}
/** Share panel visibility, focus and maximize behavior across editor pages. */
export function createPaneLayout<Key extends string>(
  prefix: string, panes: Record<Key, Signal<boolean>>, primary: Key,
  label: (id: Key) => string, resetSizes: () => void,
  available: (id: Key) => boolean = () => true,
) {
  const names = (Object.keys(panes) as Key[]).filter(available);
  const maximized = signal<Key | null>(null);
  const activePane = signal<Key>(primary);
  const visible = (key: Key) => maximized.value ? maximized.value === key : names.includes(key) && panes[key].value;
  if (!names.some(key => panes[key].value)) panes[primary].value = true;
  effect(() => {
    for (const key of names) localStorage.setItem(prefix + key, String(panes[key].value));
  });

  function trackPane(event: Event) {
    const name = (event.target as Element).closest(".card")
      ?.querySelector<HTMLElement>(":scope > header[data-pane]")?.dataset.pane;
    if (name && names.includes(name as Key)) activePane.value = name as Key;
  }
  function restorePane() {
    if (!maximized.value) return false;
    maximized.value = null;
    return true;
  }
  function reveal(id: Key) {
    batch(() => {
      if (maximized.value !== id) restorePane();
      panes[id].value = true;
      activePane.value = id;
    });
  }
  function maximize(id?: Key) {
    if (restorePane()) return;
    if (id) activePane.value = id;
    const shown = names.filter(visible);
    if (shown.length === 1) batch(() => names.forEach(key => { panes[key].value = true; }));
    else maximized.value = active();
  }
  const active = () => visible(activePane.value) ? activePane.value
    : visible(primary) ? primary : names.find(visible)!;
  function view() {
    const shown = names.filter(visible);
    return {
      items: names.map(id => ({ id, label: label(id), checked: visible(id) })),
      count: shown.length,
      active: label(active()),
      full: !!maximized.value,
      toggle(id: Key) {
        if (visible(id) && shown.length === 1) return;
        batch(() => {
          restorePane();
          for (const key of names) panes[key].value = key === id ? !shown.includes(key) : shown.includes(key);
          if (panes[id].value) activePane.value = id;
        });
      },
      maximize: () => maximize(),
      reset() {
        batch(() => {
          restorePane();
          for (const key of names) panes[key].value = true;
          resetSizes();
          activePane.value = primary;
        });
      },
    };
  }
  return { names, visible, maximized, maximize, trackPane, restorePane, reveal, view };
}

export function paneLabel(key: string) {
  if (key === "inspector" && runtime.audio && panel.value === "mixer") return t("mx_mixer");
  if (key === "inspector" && runtime.videoTracks && panel.value === "videoTrack")
    return t(inspectorLane.value < 0 ? "vtBus" : "videoTrack");
  return t(key);
}

export const videoDock = createDock("video", Object.keys(panes));
const videoLayout = createPaneLayout<Pane>("scenotion.", panes, "preview",
  paneLabel,
  () => {
    videoDock.reset();
    sizes.value = { ...defaults };
    if (runtime.providers.appearance) for (const key of Object.keys(defaults) as Split[])
      localStorage.setItem("scenotion.size." + key, String(defaults[key]));
  }, key => key !== "fxLibrary" || !!runtime.effects);
const { visible, maximized } = videoLayout;
export const { trackPane, restorePane, view: viewLayout } = videoLayout;

export function PaneHeader({ name, children }: { name: Pane; children: ComponentChildren }) {
  return (
    <PanelHeader
      name={name}
      full={!!maximized.value}
      maximize={() => videoLayout.maximize(name)}
    >
      {children}
    </PanelHeader>
  );
}

export function PanelHeader({
  name,
  full,
  maximize,
  children,
}: {
  name: string;
  full: boolean;
  maximize: () => void;
  children?: ComponentChildren;
}) {
  return (
    <header
      class="pane-title"
      data-pane={name}
      title={full ? t("restorePane") : t("dockMove") + (runtime.providers.appearance?.profile?.maximize === "disabled"
        ? "" : " · " + t("maximizePane"))}
      onDblClick={(e) => {
        if (runtime.providers.appearance?.profile?.maximize === "disabled") return;
        if ((e.target as HTMLElement).closest("button,input,label,select,a")) return;
        maximize();
      }}
    >
      {pluginView("paneHeader", children)}
    </header>
  );
}

export function layout() {
  const media = visible("materials"), effects = visible("fxLibrary");
  const preview = visible("preview"), properties = visible("inspector"), tracks = visible("timeline");
  const splitColumns = (media || effects) && (preview || properties || tracks);
  const splitMedia = media && effects;
  const splitViewer = preview && properties;
  const splitTimeline = (preview || properties) && tracks;
  const { materials, inspector, fxLibrary, timeline } = sizes.value;
  const factor = splitColumns && splitViewer ? Math.min(1, 70 / (materials + inspector)) : 1;
  const fill = "minmax(0,1fr)";
  const mirrored = runtime.providers.appearance?.profile?.inspectorSide === "left";
  const leftWidth = materials * factor / 100;
  const rightWidth = inspector * factor / (100 - (splitColumns ? materials * factor : 0));
  const mediaStack = split("y", 1 - fxLibrary / 100, "materials", "fxLibrary");
  const viewer = mirrored ? split("x", rightWidth, "inspector", "preview") : split("x", 1 - rightWidth, "preview", "inspector");
  const editStack = split("y", 1 - timeline / 100, viewer, "timeline");
  return {
    initial: mirrored ? split("x", 1 - leftWidth, editStack, mediaStack) : split("x", leftWidth, mediaStack, editStack),
    visible: videoLayout.names.filter(visible),
    splitColumns, splitMedia, splitViewer, splitTimeline,
    columns: splitColumns ? `max(min(164px, 42%), ${materials * factor}%) 7px ${fill}` : fill,
    mediaRows: splitMedia ? `${fill} 7px minmax(125px,${fxLibrary}%)` : fill,
    editRows: splitTimeline ? `minmax(200px,1fr) 7px minmax(145px,${timeline}%)` : fill,
    // Inspector preferences are relative to the full workspace, like the media column.
    viewerColumns: splitViewer ? `${fill} 7px ${inspector * factor}cqw` : fill,
    hidden: (Object.keys(panes) as Pane[])
      .filter((k) => !visible(k))
      .map((k) => "hide-" + k)
      .join(" "),
  };
}

function mirrorColumns() {
  return (document.documentElement.dir === "rtl") !== (runtime.providers.appearance?.profile?.inspectorSide === "left");
}

export function Splitter({ side }: { side: Split }) {
  const vertical = isColumn(side);
  const direction = vertical && mirrorColumns() ? -1 : 1;
  function set(value: number, save: boolean) {
    const n = Math.min(vertical ? 46 : 74, Math.max(vertical ? 14 : 18, value));
    sizes.value = { ...sizes.value, [side]: n };
    if (save && runtime.providers.appearance) localStorage.setItem("scenotion.size." + side, String(n));
  }
  return (
    <div
      class={"splitter split-" + side}
      role="separator"
      tabIndex={0}
      aria-label={paneLabel(side)}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(sizes.value[side])}
      onDblClick={() => set(defaults[side], true)}
      onKeyDown={(e) => {
        const d = (vertical ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]).indexOf(
          e.key,
        );
        if (d < 0) return;
        e.preventDefault();
        set(sizes.value[side] + (d ? 2 : -2) * direction * (side === "materials" ? 1 : -1), true);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        const box = (vertical ? el.closest(".video-layout")! : el.parentElement!).getBoundingClientRect();
        const original = sizes.value[side];
        el.setPointerCapture(e.pointerId);
        el.onpointermove = (event) =>
          set(
            original +
              100 *
                (vertical
                  ? ((event.clientX - e.clientX) / box.width) * direction * (side === "materials" ? 1 : -1)
                  : (e.clientY - event.clientY) / box.height),
            false,
          );
        el.onpointercancel = () => set(original, false);
        el.onlostpointercapture = () => {
          set(sizes.value[side], true);
          el.onpointermove = el.onpointercancel = null;
        };
      }}
    />
  );
}
