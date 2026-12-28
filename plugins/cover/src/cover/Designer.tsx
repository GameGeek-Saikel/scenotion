/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  Brush, Circle, CodeXml, Eraser, Film, Hand, ImagePlus, Link2, Link2Off, MousePointer2,
  Paintbrush, PenTool, Pipette, Plus, RectangleHorizontal, SquareDashed,
  Type, Star, RotateCcw, Settings2, Clapperboard, CircleDashed,
} from "lucide-preact";
import { Dropdown } from "../../../../editor/workspace/Controls";
import { fitsCover, isLocked, sizeKey, type LayerKind, type Size } from "../../../../src/narration/cover";
import { t } from "../../../../editor/i18n/messages";
import { action, deferRefreshWhile, error, refresh, state } from "../../../../editor/narration/studio";
import { motionNames } from "../../../../editor/narration/sources";
import { Modal } from "../../../../editor/workspace/LibraryTools";
import { locked } from "../../../../editor/workspace/shared";
import { CompareControls } from "../../../../editor/workspace/Comparison";
import { actionFor } from "../../../../editor/workspace/keymap";
import { basicFormats } from "../../../../src/plugins/media";
import { runtime } from "../../../../editor/plugins/state";
import { activeEditorPage } from "../../../../editor/plugins/extensions";
import { Canvas } from "./Canvas";
import { Grid, panels } from "./Panels";
import { Properties } from "./Properties";
import { Layers } from "./Layers";
import { Icon, layerLabel, sizeLabel, sizesOf } from "./Controls";
import { exampleCSS, exampleHTML, exampleSVG } from "./code";
import {
  add, art, command, design, dirty, discard, draft, failed, ink, language, layerAction, linked, marked,
  patchLayer, resetCover, select, selected, setSize, size, source, split, toggleLink, tool,
} from "./draft";
import { importImages } from "./images";
import "./cover.css";

const tools = { move: MousePointer2, pan: Hand, select: SquareDashed, brush: Brush, erase: Eraser,
  mask: CircleDashed, reveal: Paintbrush, pick: Pipette };
const inserts = { image: ImagePlus, text: Type, rect: RectangleHorizontal, ellipse: Circle, html: CodeXml,
  svg: PenTool, motion: Film };

function Custom({ close }: { close(): void }) {
  const [w, width] = useState(size.value.w), [h, height] = useState(size.value.h);
  const valid = (n: number) => Number.isInteger(n) && n >= 16 && n <= 8192;
  return <Modal title={t("cvCustom")} close={close}>
    <label>{t("cvWidth")}<input name="cover-width" type="number" value={w} onInput={e => width(+e.currentTarget.value)} /></label>
    <label>{t("cvHeight")}<input name="cover-height" type="number" value={h} onInput={e => height(+e.currentTarget.value)} /></label>
    <small>{t("cvDimensions")}</small>
    <footer><button class="primary" disabled={!valid(w) || !valid(h) || !fitsCover({ w, h })}
      onClick={() => { setSize({ w, h }); close(); }}>{t("cvApply")}</button></footer>
  </Modal>;
}

function ToolRow({ customize }: { customize: () => void }) {
  const d = design.value;
  const outputs = sizesOf(d.outputs);
  function choose(s: Size) { setSize(s); }
  const primary = sizeKey(size.value) === sizeKey(d.outputs[0]);
  return <div class="cv-toolbar">
    <select name="cover-size" aria-label={t("cvRatio")} value={sizeKey(size.value)}
      onChange={e => choose(outputs[e.currentTarget.selectedIndex])}>
      {outputs.map(s => <option value={sizeKey(s)}>{sizeLabel(s, true)}</option>)}
    </select>
    <Dropdown name="canvas-options" buttonClass="icon" label={t("cvMode")} trigger={<Settings2 />}>
      <label>{t("cvMode")}
        <select name="cover-mode" aria-label={t("cvMode")} value={d.split ? "split" : "unified"}
          onChange={e => split(e.currentTarget.value === "split")}>
          <option value="unified">{t("cvUnified")}</option><option value="split">{t("cvSplit")}</option>
        </select>
      </label>
      <button onClick={customize}><Plus />{t("cvCustom")}</button>
      {d.split && <button disabled={primary} onClick={() => setSize(size.value, true)}>
        <Star fill={primary ? "currentColor" : "none"} />{t(primary ? "cvMain" : "cvSetMain")}</button>}
      {draft.value.covers?.[language.value] && <button onClick={() => {
        if (confirm(t("cvResetHint"))) resetCover();
      }}><RotateCcw />{t("cvReset")}</button>}
    </Dropdown>
    {runtime.providers.video && <>
      <span class="divider" />
      <CompareControls coverSource={source.value} />
      {language.value !== source.value && <button class="cv-linked" aria-pressed={linked.value} onClick={toggleLink}
        title={t(linked.value ? "cvDetachHint" : "cvLinkHint")}>{linked.value ? <Link2 /> : <Link2Off />}
        {t(linked.value ? "cvFollow" : "cvIndependent")}</button>}
    </>}
  </div>;
}

export default function Designer() {
  const [custom, setCustom] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const replace = useRef<string | undefined>(undefined);

  useEffect(() => deferRefreshWhile(() => dirty.peek()), []);
  useEffect(() => { marked.value = undefined; }, [language.value]);

  function files(id?: string) {
    replace.current = id;
    input.current!.multiple = !id;
    input.current!.click();
  }
  function insert(kind: LayerKind) {
    if (kind === "image") return files();
    const motion = motionNames()[0];
    if (kind === "motion" && !motion) { error.value = t("cvNoMotion"); return; }
    const props = kind === "html" ? { code: exampleHTML, css: exampleCSS, time: 1 }
      : kind === "svg" ? { code: exampleSVG } : kind === "motion" ? { code: motion, time: 0 }
      : kind === "text" ? { text: state.peek()?.library?.name ?? draft.peek().project ?? t("cvText") }
      : { fill: ink.peek() };
    add(kind, layerLabel(kind), props);
    if (!panels.visible("properties")) panels.reveal("properties");
  }
  function chooseTool(next: typeof tool.value) {
    if ((next === "brush" || next === "erase") && !selected.peek()) add("paint", t("cvPaint"));
    if (next !== "move" && !panels.visible("properties")) panels.reveal("properties");
    tool.value = next;
  }
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const batch = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith("image/"));
      if (batch.length) { e.preventDefault(); importImages(batch); }
    };
    function keys(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open],.dropdown:popover-open")) return;
      const cmd = actionFor(e, "cover");
      if (cmd === "save") {
        e.preventDefault();
        if (e.target instanceof HTMLInputElement) e.target.blur();
        if (!locked()) command(cmd);
        return;
      }
      if ((e.target as Element)?.closest("input,textarea,select,[contenteditable],.compare-handle")) return;
      const l = selected.peek();
      if (cmd === "undo" || cmd === "redo") {
        e.preventDefault();
        if (!locked()) command(cmd);
      } else if (e.key === "Escape") {
        if (!panels.restorePane()) { marked.value = undefined; tool.value = "move"; select(""); }
      } else if (cmd === "cvDuplicate") {
        e.preventDefault();
        if (marked.peek()) marked.value = undefined;
        else if (l) layerAction("duplicate");
      } else if (cmd === "cvDelete") {
        e.preventDefault();
        if (l) layerAction("delete");
      } else if (cmd?.startsWith("cvTool_")) {
        e.preventDefault();
        if (!e.repeat) chooseTool(cmd.slice(7) as typeof tool.value);
      } else if (cmd === "cvText") {
        e.preventDefault();
        if (!e.repeat) insert("text");
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && l && e.key.startsWith("Arrow") && !isLocked(art.peek(), l) && !(e.target as Element).closest("[role=tab],[role=separator]")) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        patchLayer(l.id, { x: l.x + (e.key === "ArrowRight" ? d : e.key === "ArrowLeft" ? -d : 0),
          y: l.y + (e.key === "ArrowDown" ? d : e.key === "ArrowUp" ? -d : 0) });
      }
    }
    window.addEventListener("keydown", keys, true);
    window.addEventListener("paste", paste);
    return () => { window.removeEventListener("keydown", keys, true); window.removeEventListener("paste", paste); };
  }, []);
  return <div class="cv-page" aria-busy={dirty.value} onDragOver={e => {
    if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }
  }} onDrop={e => {
    if (e.dataTransfer?.files.length) { e.preventDefault(); importImages(Array.from(e.dataTransfer.files)); }
  }}>
    <input ref={input} type="file" hidden multiple name="cover-file" accept={(runtime.formats ?? basicFormats).imageAccept}
      onChange={e => {
        const batch = Array.from(e.currentTarget.files ?? []);
        e.currentTarget.value = "";
        importImages(batch, replace.current);
      }} />
    {custom && <Custom close={() => setCustom(false)} />}
    {failed.value && <div class="row cv-error" role="alert">{t("sbUnsaved")}
      <button onClick={() => command("save")}>{t("sbRetry")}</button>
      <button onClick={() => { if (confirm(t("cvDiscard"))) { discard(); error.value = ""; void action(refresh); } }}>{t("sbDiscard")}</button>
    </div>}
    <div class="cv-editor">
      <div class="card cv-tools" role="toolbar" aria-label={t("cvTools")} aria-orientation="vertical">
        {Object.entries(tools).map(([k, Glyph]) => <Icon name={k} label={t("cvTool_" + k)} shortcut={`cvTool_${k as keyof typeof tools}`}
          active={tool.value === k} onClick={() => chooseTool(k as typeof tool.value)}><Glyph /></Icon>)}
        <input class="cv-ink" type="color" value={ink.value} aria-label={t("cvInk")}
          title={t("cvInk") + " · " + ink.value.toUpperCase()}
          onInput={e => ink.value = e.currentTarget.value} />
        <hr />
        {Object.entries(inserts).map(([k, Glyph]) => <Icon name={k} shortcut={k === "text" ? "cvText" : undefined} label={k === "image" ? t("cvImport") : layerLabel(k as LayerKind)}
          onClick={() => insert(k as LayerKind)}><Glyph /></Icon>)}
        <Icon label={t("cvVideo")} onClick={() => activeEditorPage.value = "video"}><Clapperboard /></Icon>
      </div>
      <Grid canvas={<Canvas tools={<ToolRow customize={() => setCustom(true)} />} />} layers={<Layers insert={insert} />} properties={<Properties replace={files} />} />
    </div>
  </div>;
}
