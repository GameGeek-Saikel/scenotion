/** @jsxImportSource preact */
import { useApplication } from "@scenotion/ui";
import { RotateCcw } from "lucide-preact";
import { useLayoutEffect } from "preact/hooks";
import { defaults, limits } from "../../../src/narration/video";
import {
  setVideoTransform, trackParameters, videoTransform, type VideoTransform,
} from "../../../src/narration/videoTracks";
import { t } from "../../../editor/i18n/messages";
import { action, current, deferRefreshWhile, edit, trackLocked } from "../../../editor/narration/studio";
import { Numeric } from "../../../editor/workspace/ClipEditor";
import { locked } from "../../../editor/workspace/shared";
import { draft } from "./render";

export default function VideoTrackInspector({ lane }: { lane: number }) {
  const { player } = useApplication();
  const track = current()!;
  const target = lane < 0 ? "master" : lane;
  const saved = videoTransform(track, target);
  const disabled = locked() || trackLocked("video", lane);
  const name = lane < 0 ? t("vtAll") : track.videoTracks?.[lane]?.name || t("videoTrack") + " " + (lane + 1);
  function preview(patch?: VideoTransform) {
    draft.value = patch ? { target, transform: { ...saved, ...patch } } : null;
    player.requestRender();
  }
  useLayoutEffect(() => {
    const release = deferRefreshWhile(() => !!draft.peek());
    return () => {
      release();
      if (draft.peek()?.target === target) preview();
    };
  }, [target]);
  function change(patch: VideoTransform | null) {
    if (disabled) return;
    player.togglePlayback(false);
    void action(() => edit(script => setVideoTransform(script, target, patch)));
  }
  return <div class="detail video-transform" data-lane={lane}>
    <div class="inspector vo-form">
      <div class="row">
        <strong class="grow" title={name}>{name}</strong>
        <button class="icon" aria-label={t("vtReset")} title={t("vtReset")} disabled={disabled || !saved}
          onClick={() => change(null)}><RotateCcw /></button>
      </div>
      <div>
        {trackParameters.map(key => {
          const [min, max] = limits(key);
          const value = saved?.[key] ?? defaults[key];
          const label = t(key === "zoom" ? "scaleAll" : key);
          const reset = t("vtResetField") + " · " + label;
          return <div class="parameter" key={key}>
            <span>{label}</span>
            <Numeric name={key} label={label} value={value} min={min} max={max} step={1} disabled={disabled}
              preview={n => preview(n === undefined ? undefined : { [key]: n })}
              change={n => change({ [key]: n })} />
            <button class="icon" aria-label={reset} title={reset} disabled={disabled || value === defaults[key]}
              onClick={() => change({ [key]: defaults[key] })}><RotateCcw /></button>
          </div>;
        })}
      </div>
      <small>{t("vtShared")}</small>
    </div>
  </div>;
}
