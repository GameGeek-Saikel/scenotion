/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { useState } from "preact/hooks";
import { ImagePlus, ChevronDown, ChevronRight, Eye, EyeOff, Lock, LockOpen, Trash2, Copy, ChevronUp, FolderPlus,
  Folder, Layers as LayersIcon, FolderMinus, Type, Brush, Film, CodeXml } from "lucide-preact";
import { blendModes, groupOf, isLocked, type Layer } from "../../../../src/narration/cover";
import { t } from "../../../../editor/i18n/messages";
import { art, draft, layerAction, moveTo, patchLayer, select, selected, selectedId, add } from "./draft";
import { Header } from "./Panels";
import { Icon, layerLabel } from "./Controls";
import { imageUrl } from "./render";

function Miniature({ l }: { l: Layer }) {
  if (l.kind === "image" && l.file) return <img src={imageUrl(draft.value.project, l.file, true)} alt="" draggable={false} />;
  if (l.kind === "group") return <Folder />;
  if (l.kind === "text") return <Type />;
  if (l.kind === "paint") return <Brush />;
  if (l.kind === "motion") return <Film />;
  if (l.kind === "svg" || l.kind === "html") return <CodeXml />;
  return <i style={{ background: l.gradient ? `linear-gradient(${(l.direction ?? 0) + 90}deg,${l.fill},${l.gradient})` : l.fill,
    borderRadius: l.kind === "ellipse" ? "50%" : "2px" }} />;
}
export function Layers({ insert }: { insert: (type: "image" | "text") => void }) {
  const [closed, collapse] = useState<string[]>([]);
  const a = art.value, current = selected.value;
  const disabled = !current || isLocked(a, current);
  const grouped = current?.kind === "group" || current?.parent;
  function row(l: Layer) {
    const hidden = closed.includes(l.id);
    const isGroup = l.kind === "group";
    const active = l.id === selectedId.value;
    const locked = !!groupOf(a, l)?.locked;
    return <div key={l.id}>
      <div class="cv-layer" data-layer={l.id} data-kind={l.kind} data-child={!!l.parent} aria-current={active}
        draggable={!locked && !l.locked} onDragStart={e => e.dataTransfer!.setData("application/x-scenotion-layer", l.id)}
        onDragOver={e => {
          if (!e.dataTransfer?.types.includes("application/x-scenotion-layer")) return;
          e.preventDefault();
          e.currentTarget.dataset.over = "true";
        }}
        onDragLeave={e => delete e.currentTarget.dataset.over}
        onDrop={e => {
          delete e.currentTarget.dataset.over;
          const id = e.dataTransfer?.getData("application/x-scenotion-layer");
          if (id) { e.preventDefault(); moveTo(id, l.id); }
        }}>
        <Icon label={t(l.hidden ? "cvShow" : "cvHide")} disabled={locked || l.locked}
          onClick={() => patchLayer(l.id, { hidden: !l.hidden })}>{l.hidden ? <EyeOff /> : <Eye />}</Icon>
        {isGroup && <Icon label={t("cvFold")} onClick={() => collapse(hidden ? closed.filter(id => id !== l.id) : [...closed, l.id])}>
          {hidden ? <ChevronRight /> : <ChevronDown />}</Icon>}
        <button class="cv-select" onClick={() => select(l.id)} title={l.name}>
          <span class="cv-mini"><Miniature l={l} /></span>
          <span>{l.name || layerLabel(l.kind)}</span>
          {(l.mask || l.strokes?.some(s => s.mode === "hide")) && <i class="cv-mask" title={t("cvMask")} />}
        </button>
        <Icon label={t(l.locked ? "cvUnlock" : "cvLock")} disabled={locked} active={l.locked}
          onClick={() => patchLayer(l.id, { locked: !l.locked })}>{l.locked || locked ? <Lock /> : <LockOpen />}</Icon>
      </div>
      {isGroup && !hidden && a.layers.filter(item => item.parent === l.id).reverse().map(row)}
    </div>;
  }
  return <DockCard name="layers" class="card cv-layers">
    <Header name="layers">
      <h2><LayersIcon />{t("cvLayers")}</h2>{!!a.layers.length && <small>{a.layers.length}</small>}
      <span class="grow" />
      <Icon label={t("cvPaint")} onClick={() => add("paint", t("cvPaint"))}><Brush /></Icon>
      <Icon label={t("cvNewGroup")} onClick={() => add("group", t("cvGroup"))}><FolderPlus /></Icon>
    </Header>
    {current && <div class="cv-blend">
      <select name="blend" aria-label={t("cvBlend")} disabled={disabled} value={current?.blend ?? "source-over"}
        onChange={e => patchLayer(current!.id, { blend: e.currentTarget.value as Layer["blend"] })}>
        {blendModes.map((m, i) => <option value={m}>{t("cvBlend" + i)}</option>)}
      </select>
      <input name="opacity" aria-label={t("opacity")} title={t("opacity")} type="range" min="0" max="100"
        disabled={disabled} value={current?.opacity ?? 100}
        onInput={e => patchLayer(current!.id, { opacity: +e.currentTarget.value })} />
      <small>{current?.opacity ?? 100}%</small>
    </div>}
    <div class="cv-scroll">{a.layers.filter(l => !l.parent).reverse().map(row)}
      {!a.layers.length && <div class="cv-empty">
        <div class="row">
          <button onClick={() => insert("image")}><ImagePlus />{t("cvImage")}</button>
          <button onClick={() => insert("text")}><Type />{t("cvText")}</button>
        </div>
        <small>{t("cvEmpty")}</small>
      </div>}
    </div>
    {current && <footer>
      <Icon label={t("cvUp")} disabled={disabled} onClick={() => layerAction("up")}><ChevronUp /></Icon>
      <Icon label={t("cvDown")} disabled={disabled} onClick={() => layerAction("down")}><ChevronDown /></Icon>
      <Icon label={t(grouped ? "cvUngroup" : "cvGroup")} disabled={disabled}
        onClick={() => layerAction(grouped ? "ungroup" : "group")}>{grouped ? <FolderMinus /> : <Folder />}</Icon>
      <Icon label={t("cvDuplicate")} shortcut="cvDuplicate" disabled={disabled} onClick={() => layerAction("duplicate")}><Copy /></Icon>
      <span class="grow" />
      <Icon label={t("cvDelete")} shortcut="cvDelete" disabled={disabled} onClick={() => layerAction("delete")}><Trash2 /></Icon>
    </footer>}
  </DockCard>;
}
