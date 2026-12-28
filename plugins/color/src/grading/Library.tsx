/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { GradeHeader } from "./Panels";
import { Camera, Check, Columns2, FileUp, Images, PanelsTopLeft, Trash2 } from "lucide-preact";
import { useRef, useState } from "preact/hooks";
import { useApplication } from "@scenotion/ui";
import { maxStills, type ColorNode, type GradeStill, type Look } from "../../../../src/narration/grading";
import { BASE, readJson } from "../../../../editor/narration/api";
import { monitor } from "../grading";
import { action, edit, error, state } from "../../../../editor/narration/studio";
import { t } from "../../../../editor/i18n/messages";
import { locked } from "../../../../editor/workspace/shared";
import { uploadCube } from "../ColorSettings";
import { Icon, Slider, type ToolProps } from "./controls";

export const stillURL = (file: string) => BASE + "/grade-image?" + new URLSearchParams({
  project: state.value!.script.project, file,
});
export const lookId = (look?: Look) => look?.preset === "custom" ? look.cube : look?.preset ?? "none";

export function looksFor(nodes: ColorNode[]) {
  const { settings, recentLuts } = state.value!.script;
  const custom = new Map<string, Look>();
  if (settings?.cube) custom.set(settings.cube,
    { preset: "custom", cube: settings.cube, name: settings.cubeName || "3D LUT" });
  for (const look of recentLuts ?? []) custom.set(look.cube, look);
  for (const { look } of nodes) if (look?.preset === "custom") custom.set(look.cube, look);
  return [undefined, { preset: "contrast" }, { preset: "warm" }, { preset: "mono" }, ...custom.values()] satisfies (Look | undefined)[];
}

export function Library({ node, patch, nodes, apply, canGrab, name, reference, compare, disabled, protectGroup, looks }: ToolProps & {
  protectGroup: boolean;
  nodes: ColorNode[]; apply(value: ColorNode[]): void;
  canGrab: boolean; name: string; reference?: GradeStill;
  compare(still?: GradeStill): void; disabled: boolean; looks: (Look | undefined)[];
}) {
  const [gallery, show] = useState(false);
  const [uploading, upload] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { gradeStills: stills = [], project } = state.value!.script;
  const { player } = useApplication();
  async function grab() {
    player.togglePlayback(false);
    const sample = document.createElement("canvas");
    // Capture the composed image before the subtitle pass, even when the player is paused.
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        monitor.grab = undefined;
        reject(Error(t("sbFrameError")));
      }, 8000);
      monitor.grab = canvas => {
        monitor.grab = undefined;
        window.clearTimeout(timer);
        const scale = Math.min(1, 1280 / canvas.width, 960 / canvas.height);
        sample.width = Math.round(canvas.width * scale);
        sample.height = Math.round(canvas.height * scale);
        sample.getContext("2d")!.drawImage(canvas, 0, 0, sample.width, sample.height);
        resolve();
      };
      player.requestRender();
    });
    const blob = await new Promise<Blob | null>(resolve => sample.toBlob(resolve, "image/jpeg", .92));
    if (!blob) throw Error(t("sbFrameError"));
    const params = new URLSearchParams({ project, name: "Still.jpg" });
    const { file } = await readJson<{ file: string }>(
      await fetch(BASE + "/grade-image?" + params, { method: "POST", body: blob }));
    await edit(s => { (s.gradeStills ??= []).unshift({ file, nodes, name: name.slice(0, 255) }); });
  }
  function applyLook(look?: Look) {
    patch({ look, lutMix: undefined });
  }
  return <DockCard name="library" class="card cg-library">
    <GradeHeader name="library">
      <button aria-pressed={gallery} name="gallery" onClick={() => show(true)}><Images />{t("cgGallery")}</button>
      <button aria-pressed={!gallery} name="luts" onClick={() => show(false)}><PanelsTopLeft />{t("cgLuts")}</button>
      <span class="grow" />
      {gallery ? <Icon name="grab" label={t("cgGrab")} disabled={locked() || !canGrab || stills.length >= maxStills}
        onClick={() => void action(grab)}><Camera /></Icon> :
        <Icon name="importLut" label={t("ps_importLut")} disabled={disabled || uploading}
          onClick={() => input.current?.click()}><FileUp /></Icon>}
      <input ref={input} name="cube" hidden type="file" accept=".cube" onChange={async e => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (!file) return;
        upload(true);
        try { applyLook({ preset: "custom", ...await uploadCube(file) }); }
        catch { error.value = t("ps_badLut"); }
        finally { upload(false); }
      }} />
    </GradeHeader>
    {gallery ? <>
      {!stills.length && <div class="cg-empty"><Images /><p>{t("cgNoStills")}</p>
        <button onClick={() => void action(grab)} disabled={locked() || !canGrab}><Camera />{t("cgGrab")}</button></div>}
      <div class="cg-library-grid">
        {stills.map((still, i) => <div key={i} class="cg-still">
          <button class="cg-thumb" title={t("cgCompareStill") + " · " + still.name}
            aria-pressed={reference === still} onClick={() => compare(still === reference ? undefined : still)}>
            <img loading="lazy" src={stillURL(still.file)} alt={still.name} /><span>{still.name}</span>
          </button>
          <div class="cg-row">
            <Icon label={t("cgCompareStill")} active={reference === still}
              onClick={() => compare(still === reference ? undefined : still)}><Columns2 /></Icon>
            <Icon name={"applyStill-" + i} label={t("cgApplyStill")} disabled={disabled || protectGroup}
              onClick={() => { compare(); apply(structuredClone(still.nodes)); }}><Check /></Icon>
            <Icon label={t("cgRemoveStill")} disabled={locked()} onClick={() => {
              if (reference === still) compare();
              void action(() => edit(s => { s.gradeStills!.splice(i, 1); }));
            }}><Trash2 /></Icon>
          </div>
        </div>)}
      </div>
    </> : <>
      <div class="cg-library-grid">{looks.map(look => {
        const label = look?.preset === "custom" ? look.name : t(look?.preset === "mono" ? "ps_bw" :
          look?.preset === "contrast" ? "ps_contrast" : look?.preset === "warm" ? "ps_warm" : "cgNoLut");
        const id = lookId(look);
        return <button class="cg-thumb" key={id} name={"lut-" + id} title={label}
          disabled={disabled || uploading} onClick={() => applyLook(look)} aria-pressed={id === lookId(node.look)}>
          <canvas width={192} height={108} data-look={id} />
          <span>{label}</span>
        </button>;
      })}</div>
      <fieldset disabled={!node.look || disabled}><Slider name="lutMix" label={t("cgLutMix")}
        value={node.lutMix ?? 100} min={0} max={100} change={(lutMix, preview) => patch({ lutMix }, preview)} />
      </fieldset>
    </>}
  </DockCard>;
}
