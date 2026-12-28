/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { GradeHeader } from "./Panels";
import { useState } from "preact/hooks";
import { Circle, Pipette, RectangleHorizontal, RotateCcw, Scan, Spline, Palette, Contrast } from "lucide-preact";
import { bands, bandHues, type Band, type Triple, type WindowMask } from "../../../../src/narration/grading";
import { t } from "../../../../editor/i18n/messages";
import { Icon, Slider, type PickProps, type ToolProps } from "./controls";
import { Curves, type CurveSource } from "./Curves";
import { QualifierControls } from "./Qualifier";

function Hsl({ node, patch }: ToolProps) {
  const [band, select] = useState<Band>("red");
  const values = node.bands?.[band] ?? [0, 0, 0];
  function set(next: Triple, preview?: boolean) {
    const updated = { ...node.bands };
    if (next.some(Boolean)) updated[band] = next;
    else delete updated[band];
    patch({ bands: Object.keys(updated).length ? updated : undefined }, preview);
  }
  return <div class="cg-tool">
    <div class="cg-swatches">{bands.map(b => <button name={b} title={t("cg_" + b)}
      aria-label={t("cg_" + b)} aria-pressed={band === b} onClick={() => select(b)}
      style={{ "--swatch": "hsl(" + bandHues[b] + " 86% 61%)" }} />)}</div>
    {["hue", "saturation", "lightness"].map((field, index) =>
      <Slider name={"band-" + field} label={t("cg_" + field)} min={index ? -100 : -60} max={index ? 100 : 60}
        initial={0} value={values[index]} change={(n, preview) => {
          const result: Triple = [...values];
          result[index] = n;
          set(result, preview);
        }} />)}
    <button onClick={() => patch({ bands: undefined })}><RotateCcw />{t("cgResetBands")}</button>
  </div>;
}

export type PaletteTool = "curves" | "hsl" | "key" | "window";
export type LocalProps = ToolProps & PickProps & {
  matte: boolean; showMatte(active: boolean): void;
};
type Props = LocalProps & CurveSource & {
  tool: PaletteTool; setTool(value: PaletteTool): void;
};

function WindowEditor({ node, patch, matte, showMatte }: LocalProps) {
  const w = node.window;
  function shape(shape: WindowMask["shape"]) {
    patch({ window: { x: 50, y: 50, width: 50, height: 60, feather: 20, ...w, shape } });
  }
  return <div class="cg-tool cg-local">
    <div class="cg-row">
      <Icon label={t("cgEllipse")} active={w?.shape === "ellipse"} onClick={() => shape("ellipse")}><Circle /></Icon>
      <Icon label={t("cgRectangle")} active={w?.shape === "rectangle"} onClick={() => shape("rectangle")}><RectangleHorizontal /></Icon>
      <span class="grow" />
      <Icon label={t("cgInvert")} disabled={!w} active={!!w?.invert} onClick={() =>
        w && patch({ window: { ...w, invert: !w.invert } })}><Contrast /></Icon>
      <Icon label={t("cgMatte")} disabled={!w && !node.qualifier} active={matte} onClick={() => showMatte(!matte)}><Scan /></Icon>
      <Icon label={t("cgReset")} disabled={!w} onClick={() => patch({ window: undefined })}><RotateCcw /></Icon>
    </div>
    {!w && <p>{t("cgWindowHint")}</p>}
    {w && (["x", "y", "width", "height", "feather"] as const).map(k => {
      const size = k === "width" || k === "height";
      return <Slider name={"window-" + k} label={t("cg_" + k)} value={w[k]}
        min={size ? 1 : 0} max={size ? 200 : 100} step={.1}
        change={(v, preview) => patch({ window: { ...w, [k]: v } }, preview)} />;
    })}
  </div>;
}

const tools = { curves: Spline, hsl: Palette, key: Pipette, window: Scan };
export function Secondary(props: Props) {
  const { tool, setTool } = props;
  return <DockCard name="secondary" class="card cg-secondary">
    <GradeHeader name="secondary">{(Object.keys(tools) as PaletteTool[]).map(key => {
      const Glyph = tools[key];
      return <button name={key} title={t("cg_" + key)} aria-pressed={tool === key}
        onClick={() => setTool(key)}><Glyph />{t("cg_" + key)}</button>;
    })}</GradeHeader>
    {tool === "curves" ? <Curves {...props} /> : tool === "hsl" ? <Hsl {...props} /> :
      tool === "key" ? <QualifierControls {...props} /> : <WindowEditor {...props} />}
  </DockCard>;
}
