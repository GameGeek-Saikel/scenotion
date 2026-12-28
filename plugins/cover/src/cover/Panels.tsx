/** @jsxImportSource preact */
import { signal } from "@preact/signals";
import { Frame, Layers, SlidersHorizontal } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { t } from "../../../../editor/i18n/messages";
import { createPaneLayout, PanelHeader } from "../../../../editor/workspace/Layout";
import { PanelMenu } from "../../../../editor/workspace/MenuBar";
import { ResizeHandle } from "../../../../editor/workspace/ResizeHandle";
import { createDock, DockSurface } from "../../../../editor/workspace/Dock";
import { split } from "../../../../editor/workspace/docking";

const prefix = "scenotion.cover.";
const pane = (key: string) => signal(localStorage.getItem(prefix + key) !== "false");
const labels = { canvas: "cvCanvas", properties: "cvProperties", layers: "cvLayers" };
const dock = createDock("cover", Object.keys(labels));
type Pane = keyof typeof labels;
const sidebar = signal(Number(localStorage.getItem(prefix + "width")) || 308);
const stack = signal(Number(localStorage.getItem(prefix + "height")) || 270);
function resize(key: "width" | "height", n: number, save: boolean) {
  (key === "width" ? sidebar : stack).value = n;
  if (save) localStorage.setItem(prefix + key, String(n));
}
export const panels = createPaneLayout<Pane>(prefix, {
  canvas: pane("canvas"), properties: pane("properties"), layers: pane("layers"),
}, "canvas", key => t(labels[key]), () => {
  dock.reset();
  resize("width", 308, true);
  resize("height", 270, true);
});
export function CoverPanels() {
  return <PanelMenu view={panels.view()} icons={{ canvas: Frame, properties: SlidersHorizontal, layers: Layers }} />;
}

export function Header({ name, children }: { name: Pane; children: ComponentChildren }) {
  return <PanelHeader name={name} full={panels.maximized.value === name} maximize={() => panels.maximize(name)}>
    {children}
  </PanelHeader>;
}

export function Grid({ canvas, layers, properties }: Record<Pane, ComponentChildren>) {
  const c = panels.visible("canvas"), l = panels.visible("layers"), p = panels.visible("properties");
  const side = Math.min(520, Math.max(238, sidebar.value));
  const height = Math.min(720, Math.max(146, stack.value));
  const initial = split("x", 1 - Math.min(.44, side / Math.max(1, window.innerWidth - 80)), "canvas",
    split("y", 1 - Math.min(.56, height / Math.max(1, window.innerHeight - 110)), "properties", "layers"));
  return <DockSurface class="cv-body" onPointerDownCapture={panels.trackPane} onFocusIn={panels.trackPane}
    model={dock} initial={initial} visible={panels.names.filter(panels.visible)} label={key => t(labels[key as Pane])}
    minimums={{ canvas: [294, 180], properties: [238, 155], layers: [200, 140] }}
    style={{ gridTemplateColumns: c && (l || p) ? "minmax(0,1fr) 7px min(" + side + "px,44%)" : "1fr" }}>
    {c && canvas}
    {c && (l || p) && <ResizeHandle className="splitter cv-side" label={t("cvProperties")} vertical
      min={0} max={282} value={520 - side} resize={(v, save) => resize("width", 520 - v, save)}
      reset={() => resize("width", 308, true)} />}
    {(l || p) && <aside style={{ gridTemplateRows: p && l ? "minmax(0,1fr) 7px min(" + height + "px,56%)" : "1fr" }}>
      {p && properties}
      {p && l && <ResizeHandle className="splitter cv-stack" label={t("cvLayers")} vertical={false}
        min={0} max={574} value={720 - height} resize={(v, save) => resize("height", 720 - v, save)}
        reset={() => resize("height", 270, true)} />}
      {l && layers}
    </aside>}
  </DockSurface>;
}
