/** @jsxImportSource preact */
import { signal } from "@preact/signals";
import { Fragment, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Clapperboard, FileText, ListOrdered } from "lucide-preact";
import { t } from "../../../../editor/i18n/messages";
import { createPaneLayout, PanelHeader } from "../../../../editor/workspace/Layout";
import { PanelMenu } from "../../../../editor/workspace/MenuBar";
import { ResizeHandle } from "../../../../editor/workspace/ResizeHandle";
import { createDock, DockSurface } from "../../../../editor/workspace/Dock";
import { split } from "../../../../editor/workspace/docking";
import { runtime } from "../../../../editor/plugins/state";

const prefix = "scenotion.storyboard.";
const labels = { writing: "sbWriting", shot: "sbShot", board: "sbBoard" };
const dock = createDock("storyboard", Object.keys(labels));
type Pane = keyof typeof labels;
const label = (id: Pane) => t(labels[id]);
const defaults = { writing: .36, board: .23 };
type Side = keyof typeof defaults;
function readWidth(key: Side) {
  const value = Number(localStorage.getItem(prefix + "size." + key));
  return value > 0 && value < 1 ? value : defaults[key];
}
const widths = signal({ writing: readWidth("writing"), board: readWidth("board") });
function setWidth(side: Side, value: number, save: boolean) {
  widths.value = { ...widths.peek(), [side]: value };
  if (save) localStorage.setItem(prefix + "size." + side, String(value));
}
const pane = (key: Pane) => signal(localStorage.getItem(prefix + key) !== "false");
export const panels = createPaneLayout<Pane>(prefix, {
  writing: pane("writing"), shot: pane("shot"), board: pane("board"),
}, "writing", label, () => {
  dock.reset();
  setWidth("writing", defaults.writing, true);
  setWidth("board", defaults.board, true);
});

export function StoryPanels() {
  return <PanelMenu view={panels.view()} icons={{ writing: FileText, shot: Clapperboard, board: ListOrdered }} />;
}

export function StoryHeader({ name, children }: { name: Pane; children: ComponentChildren }) {
  return <PanelHeader name={name} full={panels.maximized.value === name} maximize={() => panels.maximize(name)}>
    {children}
  </PanelHeader>;
}

const gap = 7;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function StoryGrid(cards: Record<Pane, ComponentChildren>) {
  const root = useRef<HTMLDivElement>(null);
  const [width, measure] = useState(window.innerWidth - 16);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const shown = panels.names.filter(panels.visible);
  const size = Math.max(1, width - gap * (shown.length - 1));
  const minLeft = panels.visible("writing") ? 236 : 0;
  const minCenter = panels.visible("shot") ? 338 : 0;
  const minRight = panels.visible("board") ? 190 : 0;
  const left = minLeft ? clamp(size * widths.value.writing, minLeft, size - minCenter - minRight) : 0;
  const right = minRight ? clamp(size * widths.value.board, minRight, size - left - minCenter) : 0;
  const flexible = panels.visible("shot") ? "shot" : shown.at(-1);
  const columns = shown.map(id => id === flexible ? "minmax(0,1fr)" : (id === "writing" ? left : right) + "px");

  function handle(side: Side) {
    const writing = side === "writing";
    const mirrored = runtime.providers.appearance?.profile?.inspectorSide === "left";
    const onRight = mirrored ? writing : !writing;
    const min = writing ? minLeft : minRight;
    // The board fills the remaining width when the shot editor is hidden.
    const other = writing ? (minCenter ? right : minRight) : left;
    const max = Math.max(min, size - minCenter - other);
    const position = (v: number) => onRight ? size - v : v;
    return <ResizeHandle className={"splitter sb-split-" + side} label={label(side)} vertical
      min={onRight ? size - max : min} max={onRight ? size - min : max} value={position(writing ? left : right)}
      resize={(v, save) => setWidth(side, position(v) / size, save)}
      reset={() => setWidth(side, defaults[side], true)} />;
  }

  const a = widths.value.writing;
  const b = Math.min(.8, widths.value.board / (1 - a));
  const initial = runtime.providers.appearance?.profile?.inspectorSide === "left"
    ? split("x", 1 - a, split("x", b, "board", "shot"), "writing")
    : split("x", a, "writing", split("x", 1 - b, "shot", "board"));
  return <DockSurface class="upper sb-layout" containerRef={root} onPointerDownCapture={panels.trackPane}
    model={dock} initial={initial} visible={shown} label={key => label(key as Pane)}
    minimums={{ writing: [236, 168], shot: [320, 190], board: [190, 132] }}
    onFocusIn={panels.trackPane} style={{ gridTemplateColumns: columns.join(" " + gap + "px ") }}>
    {shown.map((id, i) => <Fragment key={id}>
      {i > 0 && handle(shown[i - 1] === "writing" ? "writing" : "board")}
      {cards[id]}
    </Fragment>)}
  </DockSurface>;
}
