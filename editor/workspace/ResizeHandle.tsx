/** @jsxImportSource preact */
type Props = {
  className: string;
  style?: import("preact").CSSProperties;
  label: string;
  vertical: boolean;
  physical?: boolean;
  value: number;
  min: number;
  max: number;
  resize: (value: number, save: boolean) => void;
  reset: () => void;
};

export function ResizeHandle({
  className,
  style,
  label,
  vertical,
  physical,
  value,
  min,
  max,
  resize,
  reset,
}: Props) {
  const sign = vertical && !physical && document.documentElement.dir === "rtl" ? -1 : 1;
  const bounded = (n: number) => Math.max(min, Math.min(max, n));
  return (
    <div
      class={className}
      style={style}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      onDblClick={reset}
      onKeyDown={(e) => {
        const step = sign * (e.shiftKey ? 32 : 8);
        if (e.key === "Home") resize(min, true);
        else if (e.key === "End") resize(max, true);
        else if (e.key === (vertical ? "ArrowLeft" : "ArrowUp"))
          resize(bounded(value - step), true);
        else if (e.key === (vertical ? "ArrowRight" : "ArrowDown"))
          resize(bounded(value + step), true);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        e.stopPropagation();
        const el = e.currentTarget;
        const axis = vertical ? "clientX" : "clientY";
        const start = e[axis];
        let latest = value;
        el.setPointerCapture(e.pointerId);
        el.onpointermove = (move) => {
          latest = bounded(value + sign * (move[axis] - start));
          resize(latest, false);
        };
        el.onpointercancel = () => {
          latest = value;
        };
        el.onlostpointercapture = () => {
          el.onpointermove = el.onpointercancel = el.onlostpointercapture = null;
          resize(latest, true);
        };
      }}
    />
  );
}
