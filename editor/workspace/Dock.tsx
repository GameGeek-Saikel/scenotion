/** @jsxImportSource preact */
import { signal } from "@preact/signals";
import { createContext, type ComponentChildren, type JSX, type HTMLAttributes, type CSSProperties, type Ref, type RefObject } from "preact";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ArrowLeftRight, GripVertical } from "lucide-preact";
import { t } from "../i18n/messages";
import { runtime } from "../plugins/state";
import { arrange, dock, dropAt, leaves, mirrorDock, readDock, resizeDock, type DockTree, type Minimums, type Rect } from "./docking";
import { ResizeHandle } from "./ResizeHandle";
import "./dock.css";

export function createDock(page: string, names: string[]) {
  const key = "scenotion.dock." + page;
  const saved = signal(readDock(localStorage.getItem(key), names));
  function update(tree: DockTree | null, persist = true) {
    saved.value = tree;
    if (!persist) return;
    if (tree) localStorage.setItem(key, JSON.stringify(tree));
    else localStorage.removeItem(key);
  }
  return { page, saved, update, reset: () => update(null) };
}

const Placement = createContext<Map<string, Rect> | null>(null);
const position = ({ x, y, width, height }: Rect) => ({ left: x, top: y, width, height });

/** Moving a pane changes only its geometry. Players, forms and canvas nodes stay mounted. */
export function DockCard({ name, elementRef, as: Tag = "section", ...props }: JSX.IntrinsicElements["section"] & JSX.IntrinsicElements["aside"] & {
  name: string; elementRef?: Ref<HTMLElement>; as?: "section" | "aside";
}) {
  const cards = useContext(Placement);
  const box = cards?.get(name);
  const style = cards ? box ? { ...position(box), ...props.style as CSSProperties } : { display: "none" } : props.style;
  return <Tag {...props} ref={elementRef} data-dock-pane={name} style={style} />;
}

type Preview = { source: string; label: string; swap: boolean; rect?: Rect; x: number; y: number };
type Props = HTMLAttributes<HTMLDivElement> & {
  model: ReturnType<typeof createDock>;
  initial: DockTree;
  visible: string[];
  minimums: Minimums;
  label: (name: string) => string;
  containerRef?: RefObject<HTMLDivElement | null>;
  managed?: boolean;
  children: ComponentChildren;
};

function measureCards(root: HTMLElement) {
  const cards = new Map<string, Rect>();
  const origin = root.getBoundingClientRect();
  for (const el of root.querySelectorAll<HTMLElement>("[data-dock-pane]")) {
    if (!el.offsetWidth || !el.offsetHeight) continue;
    const box = el.getBoundingClientRect();
    cards.set(el.dataset.dockPane!, { x: box.left - origin.left, y: box.top - origin.top, width: box.width, height: box.height });
  }
  return cards;
}

export function DockSurface({ model, initial, visible, minimums, label, containerRef, managed, children, ...props }: Props) {
  const fallback = useRef<HTMLDivElement>(null);
  const ref = containerRef ?? fallback;
  const [frame, setFrame] = useState<Rect>({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
  const [preview, show] = useState<Preview>();
  const cleanup = useRef<(() => void) | undefined>(undefined);
  const before = useRef<Map<string, Rect> | undefined>(undefined);
  // Persist layouts in logical order. Hit testing and dragging use screen coordinates.
  const logical = model.saved.value ?? initial;
  const rtl = document.documentElement.dir === "rtl";
  const tree = useMemo(() => rtl ? mirrorDock(logical) : logical, [logical, rtl]);
  const update = (next: DockTree, save = true) => model.update(rtl ? mirrorDock(next) : next, save);
  const custom = !!model.saved.value || managed;
  const layout = useMemo(() => custom && arrange(tree, visible, frame, minimums),
    [custom, tree, visible, frame, minimums]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setFrame({ x: 0, y: 0, width, height });
    });
    observer.observe(ref.current!);
    return () => { observer.disconnect(); cleanup.current?.(); };
  }, []);

  useLayoutEffect(() => {
    const root = ref.current!;
    const previous = before.current;
    before.current = undefined;
    if (!previous || document.documentElement.dataset.appearance !== "motion") return;
    for (const el of root.querySelectorAll<HTMLElement>("[data-dock-pane]")) {
      const from = previous.get(el.dataset.dockPane!);
      if (!from || !el.offsetWidth || !el.offsetHeight) continue;
      const dx = from.x - el.offsetLeft, dy = from.y - el.offsetTop;
      const sx = from.width / el.offsetWidth, sy = from.height / el.offsetHeight;
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(sx - 1) + Math.abs(sy - 1) < 0.01) continue;
      runtime.providers.appearance?.animate(el, [
        { transformOrigin: "0 0", transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})`, opacity: .7 },
        { transformOrigin: "0 0", transform: "none", opacity: 1 },
      ], 215);
    }
  }, [model.saved.value]);

  function start(event: PointerEvent) {
    if (event.button || !event.isPrimary || visible.length < 2 || cleanup.current) return;
    const target = event.target as HTMLElement;
    const header = target.closest<HTMLElement>(".pane-title[data-pane]");
    const source = header?.dataset.pane;
    if (!header || !source || !visible.includes(source) ||
      target.closest("button,input,select,textarea,label,a,summary,[contenteditable],[role=slider],[popover]")) return;
    const root = ref.current!;
    const origin = root.getBoundingClientRect();
    const cards = measureCards(root);
    let next: DockTree | undefined;
    let moving = false;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      if (!moving && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 5) return;
      moving = true;
      const x = e.clientX - origin.x, y = e.clientY - origin.y;
      const drop = dropAt(x, y, frame, cards, source);
      next = drop && dock(tree, source, drop);
      const rect = next ? arrange(next, visible, frame, minimums).cards.get(source) : undefined;
      show({ source, x, y, rect, swap: drop?.edge === "center", label: label(source) });
    };
    const stop = () => {
      header.removeEventListener("pointermove", move);
      header.removeEventListener("pointerup", finish);
      header.removeEventListener("lostpointercapture", cancel);
      header.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
      if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId);
      cleanup.current = undefined;
    };
    const cancel = () => { stop(); show(undefined); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cancel(); }
    };
    const finish = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      if (moving) move(e);
      cancel();
      if (next) {
        before.current = cards;
        update(next);
      }
    };
    cleanup.current = stop;
    header.setPointerCapture(event.pointerId);
    header.addEventListener("pointermove", move);
    header.addEventListener("pointerup", finish);
    header.addEventListener("lostpointercapture", cancel);
    header.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
  }

  return <div {...props} ref={ref} class={"dock-surface " + props.class} data-workspace={model.page}
    data-docked={custom || undefined} data-moving={preview?.source} onPointerDown={start}>
    <Placement.Provider value={layout ? layout.cards : null}>{children}</Placement.Provider>
    {layout && layout.dividers.map(({ branch, rect, size, value, min, max }, i) => (
      <ResizeHandle physical key={i} className="splitter dock-divider" style={position(rect)} vertical={branch.axis === "x"}
        label={leaves(branch).filter(id => visible.includes(id)).map(label).join(" / ")}
        value={value} min={min} max={max} reset={() => update(resizeDock(tree, branch, .5))}
        resize={(n, save) => update(resizeDock(tree, branch, n / size), save)} />
    ))}
    {preview && <>
      <div class="dock-edges" />
      {preview.rect && <div class="dock-target" style={position(preview.rect)}>
        {preview.swap && <ArrowLeftRight />}{t(preview.swap ? "dockSwap" : "dockPlace")}
      </div>}
      <div class="dock-ghost" style={{ left: preview.x, top: preview.y }}><GripVertical />{preview.label}</div>
    </>}
  </div>;
}
