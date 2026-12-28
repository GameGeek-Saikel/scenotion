/** @jsxImportSource preact */
import { signal, type Signal } from "@preact/signals";
import { Activity, Clapperboard, Library, Monitor, Palette, SlidersHorizontal, Workflow } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { t } from "../../../../editor/i18n/messages";
import { createDock, DockSurface } from "../../../../editor/workspace/Dock";
import { split } from "../../../../editor/workspace/docking";
import { createPaneLayout, PanelHeader } from "../../../../editor/workspace/Layout";
import { PanelMenu } from "../../../../editor/workspace/MenuBar";

const prefix = "scenotion.grading.";
const labels = {
  library: "cgLibrary", preview: "preview", nodes: "cgNodes", strip: "dl_clips",
  primary: "cgPrimary", secondary: "cgSecondary", scopes: "cgScopes",
};
type Pane = keyof typeof labels;
const ids = Object.keys(labels) as Pane[];
const dock = createDock("grading", ids);
const label = (key: string) => t(labels[key as Pane]);
const shown = Object.fromEntries(ids.map(id => [id, signal(localStorage.getItem(prefix + id) !== "false")])) as Record<Pane, Signal<boolean>>;
export const panels = createPaneLayout<Pane>(prefix, shown, "preview", label, dock.reset);
const initial = split("y", .445,
  split("x", .23, "library", split("x", .64, "preview", "nodes")),
  split("y", .265, "strip", split("x", .43, "primary", split("x", .54, "secondary", "scopes"))));

export function GradePanels() {
  return <PanelMenu view={panels.view()} icons={{ library: Library, preview: Monitor, nodes: Workflow,
    strip: Clapperboard, primary: Palette, secondary: SlidersHorizontal, scopes: Activity }} />;
}
export function GradeHeader({ name, children }: { name: Pane; children: ComponentChildren }) {
  return <PanelHeader name={name} full={panels.maximized.value === name} maximize={() => panels.maximize(name)}>
    {children}
  </PanelHeader>;
}
export function GradeGrid({ children }: { children: ComponentChildren }) {
  return <DockSurface class="cg-grid" model={dock} initial={initial} managed label={label}
    onPointerDownCapture={panels.trackPane} onFocusIn={panels.trackPane}
    visible={ids.filter(panels.visible)}
    minimums={{ library: [184, 150], preview: [275, 190], nodes: [245, 210], strip: [178, 99],
      primary: [330, 235], secondary: [285, 231], scopes: [185, 160] }}>
    {children}
  </DockSurface>;
}
