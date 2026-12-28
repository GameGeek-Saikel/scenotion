/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { useState } from "preact/hooks";
import {
  AlignCenter, AlignLeft, AlignRight, Bold, FlipHorizontal2, FlipVertical2, Italic,
  RotateCcw, SlidersHorizontal, Unlink, Maximize2, Scan, AlignCenterHorizontal, AlignCenterVertical, Plus, Trash2,
} from "lucide-preact";
import { imageCrop, isLocked, type Layer, type Artwork, type Box } from "../../../../src/narration/cover";
import { captionFonts } from "../../../../src/narration/model";
import { motionFields } from "../../../../src/narration/motionFields";
import { motionNames } from "../../../../editor/narration/sources";
import { error, state } from "../../../../editor/narration/studio";
import { projectMotion } from "../../../../src/motion/project";
import { t } from "../../../../editor/i18n/messages";
import { Modal } from "../../../../editor/workspace/LibraryTools";
import { art, brushSize, design, draft, size, ink, linked, marked, modify, patchLayer, select, selected, tool } from "./draft";
import { loadImage } from "./code";
import { imageUrl } from "./render";
import { Color, Field, Icon, Range, layerLabel } from "./Controls";
import { Header } from "./Panels";

type Patch = (values: Partial<Layer>) => void;
type Props = { l: Layer; patch: Patch };

function Transform({ l, patch, a }: Props & { a: Artwork }) {
  return <details open>
    <summary>{t("cvTransform")}</summary>
    <div class="cv-fields">
      {(["x", "y", "w", "h"] as const).map(k => <Field name={k} label={k.toUpperCase()}
        value={l[k]} min={k === "w" || k === "h" ? 1 : -65536} change={n => patch({ [k]: n })} />)}
    </div>
    <div class="row">
      <Field label="°" name="angle" value={l.angle ?? 0} min={-360} max={360} change={angle => patch({ angle })} />
      <Icon label={t("cvFlipX")} active={!!l.flipX} onClick={() => patch({ flipX: !l.flipX })}><FlipHorizontal2 /></Icon>
      <Icon label={t("cvFlipY")} active={!!l.flipY} onClick={() => patch({ flipY: !l.flipY })}><FlipVertical2 /></Icon>
      <Icon label={t("cvCenterX")} onClick={() => patch({ x: a.w / 2 })}><AlignCenterHorizontal /></Icon>
      <Icon label={t("cvCenterY")} onClick={() => patch({ y: a.h / 2 })}><AlignCenterVertical /></Icon>
      <Icon label={t("cvFillCanvas")} onClick={() => patch({ x: a.w / 2, y: a.h / 2, w: a.w, h: a.h, angle: 0 })}><Scan /></Icon>
    </div>
  </details>;
}

function TypeEditor({ l, patch }: Props) {
  return <>
    <textarea name="cover-text" aria-label={t("cvText")} maxLength={8192} rows={2} value={l.text ?? ""}
      onInput={e => patch({ text: e.currentTarget.value })} />
    <div class="row">
      <input list="cv-fonts" name="font" aria-label={t("cvFont")} value={l.font ?? "Microsoft YaHei"}
        maxLength={128} onChange={e => patch({ font: e.currentTarget.value })} />
      <datalist id="cv-fonts">{captionFonts.map(f => <option value={f} />)}</datalist>
      <Field name="fontSize" label="px" value={l.fontSize ?? 96} min={1} max={8192} change={fontSize => patch({ fontSize })} />
    </div>
    <div class="row">
      <Icon label={t("cvBold")} active={!!l.bold} onClick={() => patch({ bold: !l.bold })}><Bold /></Icon>
      <Icon label={t("cvItalic")} active={!!l.italic} onClick={() => patch({ italic: !l.italic })}><Italic /></Icon>
      <span class="divider" />
      {(["left", "center", "right"] as const).map((align, i) => {
        const Glyph = [AlignLeft, AlignCenter, AlignRight][i];
        return <Icon label={t("cvAlign" + i)} active={(l.align ?? "center") === align} onClick={() => patch({ align })}><Glyph /></Icon>;
      })}
    </div>
  </>;
}

function Paint({ l, patch }: Props) {
  return <>
    <Color label={t("cvFill")} value={l.fill ?? "#162339"} change={fill => patch({ fill })} />
    <label class="cv-check"><input type="checkbox" checked={!!l.gradient}
      onChange={e => patch({ gradient: e.currentTarget.checked ? "#c6a1ff" : undefined })} />{t("cvGradient")}</label>
    {l.gradient && <>
      <Color label={t("cvEndColor")} value={l.gradient} change={gradient => patch({ gradient })} />
      <Range label={t("cvDirection")} name="direction" value={l.direction ?? 0} max={360} change={direction => patch({ direction })} />
    </>}
    {l.kind === "rect" && <Range label={t("cvRadius")} name="radius" value={l.radius ?? 0} max={Math.ceil(Math.min(l.w,l.h)/2)}
      change={radius => patch({ radius })} />}
    <Range label={t("cvStroke")} name="lineWidth" value={l.lineWidth ?? 0} max={100} change={lineWidth => patch({ lineWidth })} />
    {!!l.lineWidth && <Color label={t("cvStroke")} value={l.border ?? "#000000"} change={border => patch({ border })} />}
  </>;
}

function Effects({ l, patch }: Props) {
  return <>
    <details>
      <summary>{t("cvEffects")}</summary>
      {(["brightness", "contrast", "saturation", "hue", "blur"] as const).map(k =>
        <Range label={t("cvFx_" + k)} name={k} value={l[k] ?? (k === "blur" || k === "hue" ? 0 : 100)}
          min={k === "hue" ? -180 : 0} max={k === "hue" ? 180 : k === "blur" ? 100 : 400} change={v => patch({ [k]: v })} />)}
      <button onClick={() => patch({ brightness: undefined, contrast: undefined, saturation: undefined, hue: undefined, blur: undefined })}>
        <RotateCcw />{t("cvResetFx")}</button>
    </details>
    <label class="cv-check"><input type="checkbox" checked={!!l.shadow}
      onChange={e => patch({ shadow: e.currentTarget.checked ? "#000000" : undefined })} />{t("cvShadow")}</label>
    {l.shadow && <>
      <Color label={t("cvShadow")} value={l.shadow} change={shadow => patch({ shadow })} />
      <Range name="shadowBlur" label={t("cvFx_blur")} max={200} value={l.shadowBlur ?? 16} change={shadowBlur => patch({ shadowBlur })} />
      <div class="cv-fields">
        <Field name="shadowX" label="X" value={l.shadowX ?? 0} change={shadowX => patch({ shadowX })} />
        <Field name="shadowY" label="Y" value={l.shadowY ?? 8} change={shadowY => patch({ shadowY })} />
      </div>
    </>}
  </>;
}

function MotionInputs({ l, patch }: Props) {
  const [key, setKey] = useState("");
  const [numeric, setNumeric] = useState(false);
  const fields = motionFields(l.code ?? "", state.value?.script) ?? {};
  const variables = l.variables ?? {};
  const allowed = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) && !(key in variables) && !(key in fields);
  function change(name: string, value?: string | number) {
    const next = { ...variables };
    if (value === undefined) delete next[name];
    else next[name] = value;
    patch({ variables: next });
  }
  return <details>
    <summary>{t("cvVariables")}</summary>
    <small>{t("cvVariableHint")}</small>
    {Object.entries(variables).filter(([name]) => !(name in fields)).map(([name, value]) =>
      <div class="row" key={name}>
        {typeof value === "number"
          ? <Field name={"var-" + name} label={name} value={value} step={.1} change={v => change(name, v)} />
          : <label class="cv-num">{name}<input name={"var-" + name} value={value} maxLength={256}
            onInput={e => change(name, e.currentTarget.value)} /></label>}
        <Icon label={t("cvDeleteVar")} onClick={() => change(name)}><Trash2 /></Icon>
      </div>)}
    <div class="row">
      <input name="variable-name" aria-label={t("cvVariableName")} placeholder={t("cvVariableName")}
        value={key} maxLength={64} onInput={e => setKey(e.currentTarget.value)} />
      <select name="variable-type" aria-label={t("cvVariableType")} value={numeric ? "number" : "text"}
        onChange={e => setNumeric(e.currentTarget.value === "number")}>
        <option value="text">{t("cvText")}</option>
        <option value="number">{t("cvNumber")}</option>
      </select>
      <Icon label={t("cvAddVar")} disabled={!allowed} onClick={() => {
        change(key, numeric ? 0 : "");
        setKey("");
      }}><Plus /></Icon>
    </div>
  </details>;
}

function CodeEditor({ l, patch }: Props) {
  const [expanded, expand] = useState(false);
  const motion = l.kind === "motion";
  const fields = motionFields(l.code ?? "", state.value?.script);
  function input(k: "code" | "css", rows: number) {
    return <textarea class="cv-code" name={"cv-" + k} aria-label={k === "css" ? "CSS" : layerLabel(l.kind)} rows={rows}
      value={l[k] ?? ""} spellcheck={false} maxLength={k === "code" ? 100000 : 50000}
      onInput={e => patch({ [k]: e.currentTarget.value })} />;
  }
  return <>
    {motion ? <>
      <select name="motion" aria-label="Motion Canvas" value={l.code}
        onChange={e => patch({ code: e.currentTarget.value, variables: undefined, time: 0 })}>
        {motionNames().map(s => <option value={s}>{projectMotion(s, state.value?.script)?.name ?? s}</option>)}
      </select>
      {Object.entries(fields ?? {}).map(([key, spec]) => {
        const v = l.variables?.[key] ?? spec.initial;
        const change = (value: string | number) => patch({ variables: { ...l.variables, [key]: value } });
        if (spec.type === "number") return <Range name={key} label={key} min={spec.min} max={spec.max} step={spec.step} value={Number(v)} change={change} />;
        if (spec.type === "color") return <Color label={key} value={String(v)} change={change} />;
        return <label>{key}<input name={key} maxLength={spec.maxLength ?? 48} value={v} onInput={e => change(e.currentTarget.value)} /></label>;
      })}
      {!projectMotion(l.code ?? "", state.value?.script) && <MotionInputs key={l.code} l={l} patch={patch} />}
    </> : <>
      <button onClick={() => expand(true)}><Maximize2 />{t("cvCode")}</button>
      {!expanded && <>{input("code", 4)}{l.kind === "html" && input("css", 4)}</>}
      {expanded && <Modal title={t("cvCode")} close={() => expand(false)}>
        <div class="cv-code-big">{input("code", 12)}{l.kind === "html" && input("css", 12)}</div>
        <footer><button class="primary" onClick={() => expand(false)}>{t("close")}</button></footer>
      </Modal>}
      <small>{t("cvSandbox")}</small>
    </>}
    <Field name="time" label={t("cvTime")} min={0} max={86400} step={.04} value={l.time ?? 0} change={time => patch({ time })} />
    <input type="range" aria-label={t("cvTime")} min={0} max={Math.max(10, l.time ?? 0)} step={.04} value={l.time ?? 0}
      onInput={e => patch({ time: +e.currentTarget.value })} />
  </>;
}

function Selection({ l, patch }: Props) {
  const box = marked.value;
  function applyMask(ellipse: boolean) {
    patch({ mask: { ...box!, ellipse } });
    marked.value = undefined;
    tool.value = "move";
  }
  async function crop(box: Box) {
    try {
      const image = await loadImage(imageUrl(draft.peek().project, l.file!));
      if (marked.peek() !== box || selected.peek()?.file !== l.file) return;
      const crop = imageCrop(l, { w: image.width, h: image.height }, box);
      if (!crop) throw Error(t("cvEmptyCrop"));
      patch({ crop });
      marked.value = undefined;
      tool.value = "move";
    } catch (e) { error.value = String(e); }
  }
  return <>
    {box && <div class="cv-selection">
      <button onClick={() => applyMask(false)}>{t("cvMaskRect")}</button>
      <button onClick={() => applyMask(true)}>{t("cvMaskEllipse")}</button>
      {l.kind === "image" && <button onClick={() => crop(box)}>{t("crop")}</button>}
      <button onClick={() => marked.value = undefined}>{t("cvDeselect")}</button>
    </div>}
    {l.mask && <button onClick={() => patch({ mask: { ...l.mask!, invert: !l.mask!.invert } })}>{t("cvInvert")}</button>}
    {(l.mask || l.strokes?.some(s => s.mode === "hide" || s.mode === "reveal")) &&
      <button onClick={() => patch({ mask: undefined, strokes: l.strokes?.filter(s => s.mode === "paint" || s.mode === "erase") })}>
        {t("cvClearMask")}</button>}
    {l.crop && <button onClick={() => patch({ crop: undefined })}>{t("cvClearCrop")}</button>}
  </>;
}

function LayerProps({ l, replace }: { l: Layer; replace(id: string): void }) {
  const a = art.value;
  const patch = (next: Partial<Layer>) => patchLayer(l.id, next);
  return <fieldset disabled={isLocked(a, l)}>
    <label class="cv-name">{layerLabel(l.kind)}
      <input name="layer-name" aria-label={t("cvName")} value={l.name} maxLength={255} onInput={e => patch({ name: e.currentTarget.value })} />
    </label>
    <Selection l={l} patch={patch} />
    {l.kind === "text" && <TypeEditor l={l} patch={patch} />}
    {l.kind === "image" && <>
      <button onClick={() => replace(l.id)}>{t(linked.value ? "cvLocalImage" : "cvReplace")}</button>
      <select name="fit" value={l.fit ?? "cover"} aria-label={t("cvImageFit")}
        onChange={e => patch({ fit: e.currentTarget.value as Layer["fit"] })}>
        <option value="cover">{t("cvCropFit")}</option>
        <option value="contain">{t("cvContain")}</option>
      </select>
    </>}
    {linked.value && (l.kind === "image" || l.kind === "text") && <button onClick={() => patch(l.kind === "text" ? { text: undefined } : { file: undefined })}>
      <Unlink />{t("cvRevertLocale")}</button>}
    {["motion", "html", "svg"].includes(l.kind) && <CodeEditor l={l} patch={patch} />}
    <Transform a={a} l={l} patch={patch} />
    {["rect", "ellipse", "text"].includes(l.kind) && <Paint l={l} patch={patch} />}
    <Effects l={l} patch={patch} />
    {l.kind !== "group" && <label>{t("cvGroup")}
      <select value={l.parent ?? ""} name="parent" onChange={e => patch({ parent: e.currentTarget.value || undefined })}>
        <option value="">{t("cvNoGroup")}</option>
        {a.layers.filter(i => i.kind === "group").map(group => <option value={group.id} disabled={group.locked}>{group.name}</option>)}
      </select></label>}
  </fieldset>;
}

export function Properties({ replace }: { replace(id: string): void }) {
  const l = selected.value;
  return <DockCard name="properties" class="card cv-props">
    <Header name="properties"><h2><SlidersHorizontal />{t("cvProperties")}</h2><span class="grow" />
      {l ? <button onClick={() => select("")}>{t("cvCanvas")}</button> : <small>{t("cvCanvas")}</small>}
    </Header>
    <div class="cv-scroll" key={l?.id ?? "canvas"}>
      {["brush", "erase", "mask", "reveal", "pick"].includes(tool.value) && <div class="cv-brush">
        <Color label={t("cvInk")} value={ink.value} change={v => ink.value = v} />
        <Range name="brushSize" label={t("cvBrushSize")} min={1} max={300} value={brushSize.value} change={v => brushSize.value = v} />
        <small>{t("cvHint_" + tool.value)}</small>
      </div>}
      {tool.value === "select" && <small>{t("cvSelectHint")}</small>}
      {l ? <LayerProps l={l} replace={replace} /> : <fieldset>
        <div class="cv-spec"><small>{t("cvSize")}</small>{size.value.w} × {size.value.h} px</div>
        <div class="cv-spec"><small>{t("cvMode")}</small>{t(design.value.split ? "cvSplit" : "cvUnified")}</div>
        <label class="cv-check"><input type="checkbox" checked={!art.value.background}
          onChange={e => { const transparent = e.currentTarget.checked; modify(a => a.background = transparent ? undefined : "#ffffff"); }} />
          {t("cvTransparent")}</label>
        {art.value.background && <Color label={t("cvBackground")} value={art.value.background}
          change={v => modify(a => a.background = v)} />}

      </fieldset>}
    </div>
  </DockCard>;
}
