/** @jsxImportSource preact */
import { createContext, type ComponentChildren } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ResizeHandle } from "./ResizeHandle";
import { t } from "../i18n/messages";
import { PanelHeader } from "./Layout";
import { createDock, DockSurface } from "./Dock";
import { split } from "./docking";

type Pane = "settings" | "preview" | "queue" | "strip" | "timeline";
const labels = { settings: "dl_settings", preview: "preview", queue: "dl_queue", strip: "dl_clips", timeline: "timeline" };
const names = Object.keys(labels) as Pane[];
const deliveryDock = createDock("delivery", names);

export function useDeliveryLayout() {
  const [open, setOpen] = useState(() => {
    const visible = Object.fromEntries(names.map(key => [key, localStorage.getItem("scenotion.delivery." + key) !== "false"])) as Record<Pane, boolean>;
    if (!Object.values(visible).some(Boolean)) visible.preview = true;
    return visible;
  });
  const [size, setSize] = useState(readSizes);
  const [full, maximize] = useState<Pane | null>(null);
  function show(name: Pane, expanded: boolean) {
    maximize(null);
    setOpen((prev) => {
      const next = { ...prev, [name]: expanded };
      if (!Object.values(next).some(Boolean)) return prev;
      localStorage.setItem("scenotion.delivery." + name, String(expanded));
      return next;
    });
  }
  function reset() {
    deliveryDock.reset();
    setSize({});
    localStorage.removeItem(sizeKey);
    maximize(null);
    for (const name of names) show(name, true);
  }
  return { open, full, maximize, show, reset, size, setSize };
}

export const DeliveryLayout = createContext<ReturnType<typeof useDeliveryLayout> | null>(null);

export function DeliveryHeader({
  name,
  children,
}: {
  name: Pane;
  children: ComponentChildren;
}) {
  const { full, maximize } = useContext(DeliveryLayout)!;
  return (
    <PanelHeader
      name={name}
      full={full === name}
      maximize={() => maximize(full ? null : name)}
    >
      {children}
    </PanelHeader>
  );
}

const sizeKey = "scenotion.delivery.layout";
const gap = 8;
type Sizes = { settings?: number; queue?: number; strip?: number; top?: number };
function readSizes(): Sizes {
  try {
    const saved = JSON.parse(localStorage.getItem(sizeKey) ?? "{}");
    if (
      saved &&
      typeof saved === "object" &&
      Object.values(saved).every((n) => typeof n === "number" && n > 0 && n < 1)
    )
      return saved;
  } catch {
    // Fall back to the default layout.
  }
  return {};
}
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function DeliveryGrid({ children }: { children: ComponentChildren }) {
  const { open, full, size, setSize } = useContext(DeliveryLayout)!;
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: window.innerWidth, height: window.innerHeight });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBox(entry.contentRect));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  function update(patch: Sizes, save: boolean) {
    const next = { ...size, ...patch };
    setSize(next);
    if (save) localStorage.setItem(sizeKey, JSON.stringify(next));
  }

  const upper = open.preview || open.queue;
  const rightSide = upper || open.strip || open.timeline;
  const settingsGap = open.settings && rightSide ? gap : 0;
  const queueGap = open.preview && open.queue ? gap : 0;
  const upperGap = upper && (open.strip || open.timeline) ? gap : 0;
  const stripGap = open.strip && open.timeline ? gap : 0;
  const width = box.width - settingsGap - queueGap;
  const height = box.height - upperGap - stripGap;
  const minLeft = open.settings ? 270 : 0;
  const minCenter = open.preview ? 360 : 0;
  const minRight = open.queue ? 236 : 0;
  const maxLeft = Math.min(width * 0.46, width - minCenter - minRight);
  const left = open.settings
    ? rightSide
      ? clamp(size.settings ? size.settings * width : clamp(width * 0.22, 295, 590), minLeft, maxLeft)
      : width
    : 0;
  const maxRight = Math.min(width * 0.46, width - left - minCenter);
  const right = !open.queue
    ? 0
    : !open.preview
      ? width - left
      : clamp(size.queue ? size.queue * width : clamp(width * 0.205, 252, 550), minRight, maxRight);

  const minTop = upper ? 220 : 0;
  const minStrip = open.strip ? 108 : 0;
  const minBottom = open.timeline ? 168 : 0;
  const strip = !open.strip
    ? 0
    : !upper && !open.timeline
      ? height
      : clamp(
          size.strip ? size.strip * height : clamp(window.innerHeight * 0.13, 112, 184),
          minStrip,
          height - minTop - minBottom,
        );
  const rest = height - strip;
  const top = !rightSide
    ? height
    : !upper
      ? 0
      : !open.timeline
        ? rest
        : clamp(rest * (size.top ?? 1.08 / 2.08), minTop, rest - minBottom);
  const bottom = rest - top;
  // Move the adjacent edge first, then push the opposite edge once the strip is at minimum height.
  function resizeRows(nextTop: number, nextBottom: number, save: boolean) {
    const available = nextTop + nextBottom;
    update(
      {
        strip: open.strip ? (height - available) / height : size.strip,
        top: upper && open.timeline ? nextTop / available : size.top,
      },
      save,
    );
  }
  const resetRows = () => update({ top: undefined, strip: undefined }, true);
  const visible = (name: Pane) => (full ? full === name : open[name]);
  const initial = split("x", size.settings ?? .22, "settings",
    split("y", (1 - (size.strip ?? .14)) * (size.top ?? .52),
      split("x", 1 - Math.min(.7, (size.queue ?? .205) / (1 - (size.settings ?? .22))), "preview", "queue"),
      split("y", Math.min(.8, (size.strip ?? .14) / (1 - (size.top ?? .52) * (1 - (size.strip ?? .14)))), "strip", "timeline")));

  return (
    <DockSurface
      class="dl-grid"
      containerRef={ref}
      model={deliveryDock} initial={initial} visible={names.filter(visible)} label={key => t(labels[key as Pane])}
      minimums={{ settings: [270, 200], preview: [320, 210], queue: [220, 150], strip: [200, 105], timeline: [340, 160] }}
      data-full={full}
      data-settings={visible("settings")}
      data-preview={visible("preview")}
      data-queue={visible("queue")}
      data-strip={visible("strip")}
      data-timeline={visible("timeline")}
      style={{
        gridTemplateColumns: `${left}px ${settingsGap}px minmax(0,1fr) ${queueGap}px ${right}px`,
        gridTemplateRows: `${top}px ${upperGap}px ${strip}px ${stripGap}px ${bottom}px`,
      }}
    >
      {children}
      {!full && settingsGap > 0 && (
        <ResizeHandle
          className="splitter dl-split-settings"
          label={t("dl_settings")}
          vertical
          min={minLeft}
          max={open.preview ? Math.min(maxLeft, width - minCenter - right) : maxLeft}
          value={left}
          resize={(n, save) => update({ settings: n / width }, save)}
          reset={() => update({ settings: undefined }, true)}
        />
      )}
      {!full && open.preview && open.queue && (
        <ResizeHandle
          className="splitter dl-split-queue"
          label={t("dl_queue")}
          vertical
          min={width - maxRight}
          max={width - minRight}
          value={width - right}
          resize={(n, save) => update({ queue: (width - n) / width }, save)}
          reset={() => update({ queue: undefined }, true)}
        />
      )}
      {!full && upper && open.strip && (
        <ResizeHandle
          className="splitter dl-split-strip"
          label={t("dl_strip")}
          vertical={false}
          min={minTop}
          max={height - minStrip - minBottom}
          value={top}
          resize={(n, save) => resizeRows(n, Math.min(bottom, height - n - minStrip), save)}
          reset={resetRows}
        />
      )}
      {!full && open.timeline && (upper || open.strip) && (
        <ResizeHandle
          className="splitter dl-split-timeline"
          label={t("timeline")}
          vertical={false}
          min={minTop + minStrip}
          max={height - minBottom}
          value={height - bottom}
          resize={(n, save) =>
            resizeRows(open.strip ? Math.min(top, n - minStrip) : n, height - n, save)
          }
          reset={resetRows}
        />
      )}
    </DockSurface>
  );
}
