/** @jsxImportSource preact */
import { actionFor, ariaKeys, keyLabel } from "./keymap";
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useState, useRef } from "preact/hooks";
import { useSharedSettings } from "@scenotion/ui";
import { Check } from "lucide-preact";
import { Dropdown } from "./Controls";
import { t } from "../i18n/messages";

export function createZoom() {
  return { viewScale: signal<"fit" | number>("fit"), fitScale: signal(0) };
}
const editorZoom = createZoom();
const viewPresets = [0.0625, 0.125, 0.25, 0.5, 0.75, 1, 2, 3];

export function useViewSize({ viewScale, fitScale } = editorZoom) {
  const ref = useRef<HTMLDivElement>(null);
  const { size } = useSharedSettings();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [pixelRatio, setPixelRatio] = useState(window.devicePixelRatio);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([e]) => setBox(e.contentRect));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const query = matchMedia(`(resolution: ${pixelRatio}dppx)`);
    const update = () => setPixelRatio(window.devicePixelRatio);
    query.addEventListener("change", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      query.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, [pixelRatio]);
  // Viewer magnification is relative to the timeline, independent of preview quality.
  const { width, height } = size;
  const fit = Math.min(box.width / width, box.height / height) * pixelRatio;
  useLayoutEffect(() => {
    fitScale.value = fit;
  }, [fit]);
  const selected = viewScale.value;
  const scale = (selected === "fit" ? fit : selected) / pixelRatio;
  const w = width * scale,
    h = height * scale;
  return {
    ref,
    box,
    w,
    h,
    selected,
    style: { "--view-width": w + "px", "--view-height": h + "px" },
  };
}

export function ViewZoom({ zoom = editorZoom }: { zoom?: ReturnType<typeof createZoom> }) {
  const { viewScale, fitScale } = zoom;
  const selected = viewScale.value;
  const percentage = (selected === "fit" ? Math.round(fitScale.value * 100) : selected * 100) + "%";
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      const action = actionFor(e);
      if (
        (action !== "fitView" && action !== "actualViewSize") ||
        e.defaultPrevented ||
        e.isComposing ||
        (e.target instanceof Element &&
          e.target.closest("input, textarea, select, [contenteditable]")) ||
        document.querySelector("dialog[open], .dropdown:popover-open")
      )
        return;
      e.preventDefault();
      viewScale.value = action === "actualViewSize" ? 1 : "fit";
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, []);
  return (
    <Dropdown
      name="view-zoom"
      role="menu"
      label={t("viewZoom") + " · " + percentage}
      anchor={percentage}
    >
      {(["fit", ...viewPresets] as const).map((scale) => {
        const label = scale === "fit" ? t("fitView") : scale * 100 + "%";
        const command = scale === "fit" ? "fitView" : scale === 1 ? "actualViewSize" : undefined;
        const keys = command && keyLabel(command);
        return (
          <button
            key={scale}
            type="button"
            role="menuitemradio"
            tabIndex={-1}
            data-scale={scale}
            aria-checked={selected === scale}
            aria-keyshortcuts={command && ariaKeys(command)}
            onClick={() => (viewScale.value = scale)}
          >
            <Check aria-hidden="true" />
            <span>
              {label}
              {scale === 1 && ` (${t("actualViewSize")})`}
            </span>
            {keys && <kbd aria-hidden="true">{keys}</kbd>}
          </button>
        );
      })}
    </Dropdown>
  );
}
