/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { GradeHeader } from "./Panels";
import { RotateCcw, SlidersHorizontal, Aperture, ChartNoAxesColumn, Pipette } from "lucide-preact";
import { useState } from "preact/hooks";
import { channels, neutral, primaryRanges, wheels, type Balance, type Primary, type Wheel } from "../../../../src/narration/grading";
import { t } from "../../../../editor/i18n/messages";
import { whiteBalance } from "../../../../src/narration/autoColor";
import { error } from "../../../../editor/narration/studio";
import { clamp, drag, Icon, NumberBox, Range, Slider, type PickProps, type ToolProps } from "./controls";

const axes = [[0, -1], [-Math.sqrt(.75), .5], [Math.sqrt(.75), .5]];
const scale = .4;
function ColorWheel({ node, patch, wheel, bars }: ToolProps & { wheel: Wheel; bars: boolean }) {
  const values = node[wheel] ?? neutral;
  const label = t("cg_" + wheel);
  const [master, r, g, b] = values;
  let x = (b - g) / Math.sqrt(3) / scale, y = (g + b - 2 * r) / 3 / scale;
  const radius = Math.max(1, Math.hypot(x, y));
  x /= radius;
  y /= radius;
  function update(i: number, v: number, preview?: boolean) {
    const next: Balance = [...values];
    next[i] = v;
    patch({ [wheel]: next }, preview);
  }
  function move(dx: number, dy: number, preview = false) {
    const size = Math.max(1, Math.hypot(dx, dy));
    // Preserve the common gain from the three independent channel bars.
    const mean = (r + g + b) / 3;
    const rgb = axes.map(([a, b]) => +clamp(mean + (a * dx + b * dy) * scale / size, -1, 1).toFixed(4));
    patch({ [wheel]: [master, ...rgb] }, preview);
  }
  return <div class="cg-wheel" data-wheel={wheel}>
    <div><strong>{label}</strong><Icon label={t("cgReset") + " · " + label} onClick={() => patch({ [wheel]: undefined })}>
      <RotateCcw /></Icon></div>
    {bars ? <div class="cg-columns">{channels.map((key, i) => <label key={key} title={label + " " + key.toUpperCase()}>
      <Range name={wheel + "-" + key} label={label + " " + key.toUpperCase()} min={-1} max={1}
        step={.001} initial={0} value={values[i]} change={(v, preview) => update(i, v, preview)} />
      <span>{key.toUpperCase()}</span>
    </label>)}</div> : <button type="button" class="cg-pad" aria-label={label} title={t("cgWheelHint")}
      onDblClick={() => move(0, 0)}
      onKeyDown={e => {
        if (!e.key.startsWith("Arrow")) return;
        e.preventDefault();
        const d = e.shiftKey ? .003 : .02;
        move(x + (e.key === "ArrowRight" ? d : e.key === "ArrowLeft" ? -d : 0),
          y + (e.key === "ArrowDown" ? d : e.key === "ArrowUp" ? -d : 0));
      }}
      onPointerDown={e => {
        const box = e.currentTarget.getBoundingClientRect();
        const factor = 2 / box.width;
        drag(e, (p, preview) => {
          const fine = p.shiftKey ? .2 : 1;
          move(x + (p.clientX - e.clientX) * factor * fine, y + (p.clientY - e.clientY) * factor * fine, preview);
        });
      }}>
      <span style={{ left: (50 + x * 46) + "%", top: (50 + y * 46) + "%" }} />
    </button>}
    <div class="cg-rgb">{channels.map((key, i) =>
      <NumberBox key={key} name={wheel + "-" + key} label={label + " " + key.toUpperCase()}
        value={values[i]} min={-1} max={1} initial={0} step={.01}
        change={(n, preview) => update(i, n, preview)} />)}</div>
    <Range name={wheel} label={label + " Y"} min={-1} max={1} step={.001} initial={0} value={master}
      change={(v, preview) => update(0, v, preview)} />
  </div>;
}

const primaryKeys = Object.keys(primaryRanges) as Primary[];
export function Primaries({ node, patch, picking, pick, available }: ToolProps & PickProps & { available: boolean }) {
  const [mode, set] = useState<"wheels" | "bars" | "sliders">("wheels");
  function field(key: Primary) {
    const [min, max, initial, step] = primaryRanges[key];
    const label = t("cg_" + key);
    const props = { name: key, label, min, max, step, initial, value: node[key] ?? initial,
      change: (v: number, preview?: boolean) => patch({ [key]: v === initial ? undefined : v }, preview) };
    if (mode === "sliders") return <Slider key={key} {...props} />;
    return <label key={key}><span title={label}>{label}</span><NumberBox {...props} /></label>;
  }
  return <DockCard name="primary" class="card cg-primary">
    <GradeHeader name="primary">
      <strong>{t("cgPrimary")}</strong>
      <Icon name="autoColor" label={t("cgAuto")} active={picking?.mode === "auto"} disabled={!available}
        onClick={() => pick({ mode: "auto" })}><span class="cg-auto">A</span></Icon>
      <Icon name="whiteBalance" label={t("cgWhite")} active={picking?.mode === "white"} disabled={!available}
        onClick={() => pick(picking?.mode === "white" ? undefined : { mode: "white", accept(color) {
          const values = whiteBalance(color);
          if (values) patch(values);
          else error.value = t("cgNeutral");
        } })}><Pipette /></Icon>
      <span class="grow" />
      <Icon name="wheels" active={mode === "wheels"} label={t("cgWheels")} onClick={() => set("wheels")}><Aperture /></Icon>
      <Icon name="bars" active={mode === "bars"} label={t("cgBars")} onClick={() => set("bars")}><ChartNoAxesColumn /></Icon>
      <Icon name="sliders" active={mode === "sliders"} label={t("cgSliders")} onClick={() => set("sliders")}><SlidersHorizontal /></Icon>
      <Icon label={t("cgResetPrimary")} onClick={() =>
        patch(Object.fromEntries([...primaryKeys, ...wheels].map(k => [k, undefined])))}>
        <RotateCcw />
      </Icon>
    </GradeHeader>
    {mode === "sliders" ? <div class="cg-bars">{primaryKeys.map(field)}</div> : <div class="cg-wheel-body">
      <div class="cg-fields">{primaryKeys.slice(0, 5).map(field)}</div>
      <div class="cg-wheels">{wheels.map(wheel =>
        <ColorWheel key={wheel} wheel={wheel} node={node} patch={patch} bars={mode === "bars"} />)}</div>
      <div class="cg-fields">{primaryKeys.slice(5).map(field)}</div>
    </div>}
  </DockCard>;
}
