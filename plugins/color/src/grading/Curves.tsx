/** @jsxImportSource preact */
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ReadonlySignal } from "@preact/signals";
import { ChartColumn, Pipette, RotateCcw, Trash2 } from "lucide-preact";
import {
  bandHues, channels, curvePosition, flatCurve, huePosition, identityCurve, isolateRange, maxPoints,
  rgbToHsl, sampleCurve, secondaryCurves, type Channel, type CurveMode, type Point,
} from "../../../../src/narration/grading";
import { t } from "../../../../editor/i18n/messages";
import { clamp, drag, Icon, NumberBox, type PickProps, type ToolProps } from "./controls";
import { observePlot, type PlotSize } from "./plotSize";

export type CurveSource = { histogram: ReadonlySignal<ImageData | undefined> };
function Histogram({ histogram, mode, channel, size }: CurveSource & {
  mode: CurveMode; channel: Channel; size: PlotSize;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const frame = histogram.value;
  const bins = useMemo(() => {
    if (!frame) return [];
    const bins = Array.from({ length: mode === "custom" ? 3 : 1 }, () => new Uint32Array(256));
    const d = frame.data;
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      if (mode === "custom") {
        for (let k = 0; k < 3; k++) bins[k][d[i + k]]++;
      } else {
        const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
        const [h, s] = rgbToHsl([r, g, b]);
        const hue = mode.startsWith("hue");
        if (hue && s <= .02) continue;
        const x = hue ? huePosition(h) : mode === "lumSat" ? .2126 * r + .7152 * g + .0722 * b : s;
        bins[0][Math.round(x * 255)]++;
      }
    }
    return bins;
  }, [frame, mode]);
  const width = Math.round(size.width * size.ratio), height = Math.round(size.height * size.ratio);
  useLayoutEffect(() => {
    const ctx = ref.current!.getContext("2d")!;
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = size.ratio;
    const peak = Math.log1p(Math.max(1, ...bins.map(b => Math.max(...b))));
    bins.forEach((values, c) => {
      ctx.strokeStyle = ctx.fillStyle = mode === "custom" ? ["#ff605e", "#49d577", "#6399ff"][c] : "#edeeff";
      const strong = mode !== "custom" || channel === "y" || channels[c + 1] === channel;
      ctx.beginPath();
      ctx.moveTo(0, height);
      values.forEach((n, x) => ctx.lineTo(x / 255 * width, height * (1 - Math.log1p(n) / peak * .94)));
      ctx.lineTo(width, height);
      ctx.globalAlpha = strong ? .18 : .035;
      ctx.fill();
      ctx.globalAlpha = strong ? .62 : .12;
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }, [bins, mode, channel, width, height, size.ratio]);
  return <canvas class="cg-distribution" width={width} height={height} ref={ref} aria-hidden="true" />;
}

const swatches = ["red", "yellow", "green", "cyan", "blue", "magenta"] as const;
export function Curves({ node, patch, pick, picking, histogram }: ToolProps & PickProps & CurveSource) {
  const [mode, setMode] = useState<CurveMode>("custom");
  const [channel, choose] = useState<Channel>("y");
  const [selected, select] = useState(-1);
  const [visible, show] = useState(true);
  const plot = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 320, height: 200, ratio: 1 });
  useLayoutEffect(() => observePlot(plot.current!, setSize), []);
  const { width, height } = size;
  const custom = mode === "custom", cyclic = mode.startsWith("hue");
  const points = mode === "custom" ? node.curves?.[channel] ?? identityCurve : node.secondary?.[mode] ?? flatCurve;
  const active = selected > 0 && selected < points.length - 1;
  const selectedPoint = points[selected];
  function change(values?: Point[], preview = false) {
    if (mode === "custom") {
      const curves = { ...node.curves };
      if (values) curves[channel] = values;
      else delete curves[channel];
      patch({ curves: Object.keys(curves).length ? curves : undefined }, preview);
    } else {
      const secondary = { ...node.secondary };
      if (values) secondary[mode] = values;
      else delete secondary[mode];
      patch({ secondary: Object.keys(secondary).length ? secondary : undefined }, preview);
    }
  }
  function remove(index: number) {
    if (index > 0 && index < points.length - 1) change(points.filter((_, i) => i !== index));
    select(-1);
  }
  function move(base: Point[], i: number, x: number, y: number, preview = false) {
    const next = base.slice();
    const last = next.length - 1;
    const px = i === 0 ? 0 : i === last ? 1 : clamp(x, next[i - 1][0] + .003, next[i + 1][0] - .003);
    next[i] = [px, clamp(y)];
    if (cyclic && (i === 0 || i === last)) next[last - i] = [1 - px, clamp(y)];
    change(next, preview);
  }
  function isolate(x: number) {
    const next = isolateRange(points, x, cyclic);
    select(next.index);
    if (next.points.length !== points.length) change(next.points);
  }
  const hueOut = mode === "hueHue";
  const unit = hueOut ? 360 : 2;
  const input = selectedPoint && (cyclic ? (selectedPoint[0] * 360 + 330) % 360 : selectedPoint[0] * 100);
  const output = selectedPoint && (selectedPoint[1] - (hueOut ? .5 : 0)) * unit;
  return <div class="cg-curves" data-channel={custom ? channel : "y"} data-axis={cyclic ? "hue" : custom ? "rgb" :
    mode === "lumSat" ? "lum" : "sat"}>
    <div class="cg-row">
      <select name="curve" aria-label={t("cgCurveType")} value={mode}
        onChange={e => { pick(); setMode(e.currentTarget.value as CurveMode); select(-1); }}>
        {["custom", ...secondaryCurves].map(m => <option value={m}>{t("cg_" + m)}</option>)}
      </select>
      {custom ? channels.map(c => <button data-channel={c} aria-pressed={c === channel}
        onClick={() => { choose(c); select(-1); }}>{c.toUpperCase()}</button>) :
        <Icon label={t("cgCurvePick")} name="curvePick" active={picking?.mode === "curve"}
          disabled={points.length >= maxPoints} onClick={() => pick(picking?.mode === "curve" ? undefined :
            { mode: "curve", accept: color => isolate(curvePosition(mode, color)) })}><Pipette /></Icon>}
      <span class="grow" />
      <Icon name="curveHistogram" label={t("cg_histogram")} active={visible} onClick={() => show(!visible)}><ChartColumn /></Icon>
      <Icon label={t("cgRemovePoint")} disabled={!active} onClick={() => remove(selected)}><Trash2 /></Icon>
      <Icon name="resetCurve" label={t("cgResetCurve")} onClick={() => { select(-1); change(); }}><RotateCcw /></Icon>
    </div>
    <div class="cg-plot" ref={plot}>
      {visible && <Histogram mode={mode} channel={channel} histogram={histogram} size={size} />}
      <svg tabIndex={0}
        title={t("cgCurveHint")}
        aria-label={t("cg_" + mode) + (custom ? " " + channel.toUpperCase() : "")}
        onKeyDown={e => {
          if (e.currentTarget.closest("fieldset:disabled")) return;
          if (active && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); remove(selected); }
          if (selectedPoint && e.key.startsWith("Arrow")) {
            e.preventDefault();
            const delta = e.shiftKey ? .001 : .01;
            move(points, selected, selectedPoint[0] + (e.key === "ArrowRight" ? delta : e.key === "ArrowLeft" ? -delta : 0),
              selectedPoint[1] + (e.key === "ArrowUp" ? delta : e.key === "ArrowDown" ? -delta : 0));
          }
        }}
        onPointerDown={e => {
          if (e.button || e.currentTarget.closest("fieldset:disabled")) return;
          const box = e.currentTarget.getBoundingClientRect();
          const x = clamp((e.clientX - box.left) / box.width);
          const hit = (e.target as Element).getAttribute("data-index");
          const next = points.slice();
          let i = hit === null ? points.findIndex(p => Math.abs(p[0] - x) < .008) : +hit;
          if (i < 0) {
            if (next.length >= maxPoints) return;
            i = points.findIndex(p => p[0] > x);
            next.splice(i, 0, [x, 0]);
          }
          select(i);
          e.currentTarget.focus();
          drag(e, (p, preview) => {
            const dx = p.clientX - e.clientX, dy = p.clientY - e.clientY;
            const fine = p.shiftKey ? .2 : 1;
            const baseX = hit === null ? x : next[i][0];
            const baseY = hit === null ? 1 - (e.clientY - box.top) / box.height : next[i][1];
            move(next, i, baseX + dx * fine / box.width, baseY - dy * fine / box.height, preview);
          }, hit === null);
        }}>
        <path class="cg-baseline" d={custom ? `M0 ${height}L${width} 0` : `M0 ${height / 2}H${width}`} />
        {(custom ? channels : ["y"] as const).map(c => {
          const curve = custom ? node.curves?.[c] : points;
          if (!curve && channel !== c) return null;
          const line = Array.from({ length: 321 }, (_, i) =>
            i / 320 * width + "," + height * (1 - sampleCurve(curve ?? identityCurve, i / 320))).join(" ");
          return <polyline data-channel={c} stroke="currentColor" points={line}
            opacity={!custom || c === channel ? 1 : .45} />;
        })}
        {points.map(([x, y], i) => <circle data-index={i} cx={x * width} cy={(1 - y) * height} r={i === selected ? 5 : 4}
          fill={i === selected ? "var(--accent)" : "currentColor"} />)}
      </svg>
    </div>
    {!custom && <div class="cg-row cg-curve-values">
      {cyclic && swatches.map(b => <button name={"isolate-" + b} title={t("cg_" + b)}
        disabled={points.length >= maxPoints}
        aria-label={t("cg_" + b)} style={{ "--swatch": "hsl(" + bandHues[b] + " 86% 61%)" }}
        onClick={() => isolate(huePosition(bandHues[b]))} />)}
      <span class="grow" />
      {selectedPoint ? <>
        <span>{t("cgInput")}</span>
        <fieldset disabled={!active}><NumberBox name="pointX" label={t("cgInput")} value={input} min={0}
          max={cyclic ? 359 : 100} step={cyclic ? 1 : .1} change={(x, p) =>
            move(points, selected, cyclic ? huePosition(x) : x / 100, selectedPoint[1], p)} /></fieldset>
        <span>{t("cgOutput")}</span>
        <NumberBox name="pointY" label={t("cgOutput")} value={output} min={hueOut ? -180 : 0}
          max={hueOut ? 180 : 2} step={hueOut ? 1 : .01} change={(y, p) =>
            move(points, selected, selectedPoint[0], y / unit + (hueOut ? .5 : 0), p)} />
      </> : <small>{t("cgPickRange")}</small>}
    </div>}
  </div>;
}
