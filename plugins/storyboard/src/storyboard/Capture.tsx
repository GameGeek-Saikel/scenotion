/** @jsxImportSource preact */
import { useApplication, usePreviewSettings } from "@scenotion/ui";
import { createPortal } from "preact/compat";
import { Camera } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { storySpans } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { action, edit, error, progress, state } from "../../../../editor/narration/studio";
import { Modal } from "../../../../editor/workspace/LibraryTools";
import { locked, needsVideo, timecode } from "../../../../editor/workspace/shared";
import { saveFailed } from "./draft";
import { attachImages, uploadImage } from "./images";
import { numberOf, selectedShot } from "./navigation";
import "./images.css";

type Frame = { blob: Blob; url: string; clock: string; target: string };

function CaptureDialog({ frame, close }: { frame: Frame; close(): void }) {
  const [target, select] = useState(frame.target);
  const [primary, mark] = useState(false);
  const { storyboard } = state.value!.script;
  const shots = storyboard?.shots ?? [];
  const chosen = shots.find(shot => shot.id === target);
  useEffect(() => () => URL.revokeObjectURL(frame.url), [frame.url]);
  function save() {
    void action(async () => {
      const image = await uploadImage(frame.blob, t("sbFrame") + " " + frame.clock.replaceAll(":", "-") + ".png");
      let id = target;
      await edit(script => {
        id = attachImages(script.storyboard ??= { shots: [] }, target, [image], primary);
      });
      selectedShot.value = id;
      progress.value = t("sbCaptured") + " · " + t("sbShot") + " " +
        numberOf(state.peek()!.script.storyboard!.shots.findIndex(s => s.id === id));
      close();
    });
  }
  return <Modal title={t("sbCapture") + " · " + frame.clock} close={close}>
    <img class="sb-frame" alt={t("sbFrame")} src={frame.url} />
    <label>{t("sbDestination")}
      <select name="story-target" value={target} disabled={locked()} onChange={e => select(e.currentTarget.value)}>
        <option value="">＋ {t("sbAdd")}</option>
        {shots.map((shot, index) => {
          const text = [shot.scene, shot.visual, shot.dialogue, shot.sound]
            .map(field => field?.trim()).find(Boolean);
          return <option key={shot.id} value={shot.id}>{numberOf(index)} · {text?.slice(0, 80) || t("sbBlank")}</option>;
        })}
      </select>
    </label>
    {!!chosen?.images?.length && <label>{t("sbMakeCover")}
      <input type="checkbox" checked={primary} onChange={e => mark(e.currentTarget.checked)} />
    </label>}
    {error.value && <small role="alert">{error.value}</small>}
    <footer>
      <button disabled={locked()} onClick={close}>{t("cancel")}</button>
      <button class="primary sb-attach" disabled={locked() || !!target && !chosen} onClick={save}>
        {t("sbAttach")}
      </button>
    </footer>
  </Modal>;
}

export default function Capture() {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const [frame, setFrame] = useState<Frame>();
  function grab(button: HTMLButtonElement) {
    player.togglePlayback(false);
    const canvas = button.closest(".preview")?.querySelector<HTMLCanvasElement>(".screen canvas");
    if (!canvas?.width || !canvas.height) { error.value = t("sbFrameError"); return; }
    const at = player.onFrameChanged.current;
    const spans = storySpans(state.peek()?.script.storyboard);
    const current = spans.find(s => s.shot.id === selectedShot.peek())
      ?? spans.find(s => s.start <= at / fps && at / fps < s.end) ?? spans[0];
    const target = current?.shot.id ?? "";
    error.value = "";
    try {
      canvas.toBlob(blob => {
        if (!blob) { error.value = t("sbFrameError"); return; }
        if (button.isConnected) setFrame({ blob, url: URL.createObjectURL(blob), clock: timecode(at, fps), target });
      }, "image/png");
    } catch {
      error.value = t("sbFrameError");
    }
  }
  return <>
    <button class="icon sb-capture" type="button" title={t("sbCapture")} aria-label={t("sbCapture")}
      disabled={locked() || needsVideo() || saveFailed.value} onClick={e => grab(e.currentTarget)}><Camera /><span>{t("sbCapture")}</span></button>
    {frame && createPortal(<CaptureDialog frame={frame} close={() => setFrame(undefined)} />, document.querySelector(".sn.workspace")!)}
  </>;
}
