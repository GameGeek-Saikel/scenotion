/** @jsxImportSource preact */
import { shortcutTitle } from "../../../../editor/workspace/keymap";
import { DockCard } from "../../../../editor/workspace/Dock";
import { FullscreenButton } from "../../../../editor/workspace/FullscreenButton";
import { GradeHeader } from "./Panels";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { PreviewStage, useApplication, useCurrentFrame, useDuration, usePlayerState, usePreviewSettings } from "@scenotion/ui";
import { Columns2, Pause, Play, SkipBack, SkipForward, StepBack, StepForward, Volume2, VolumeX, X } from "lucide-preact";
import type { GradeStill, Triple } from "../../../../src/narration/grading";
import { autoColor } from "../../../../src/narration/autoColor";
import { toFrame } from "../../../../src/narration/frames";
import { t } from "../../../../editor/i18n/messages";
import { current, error } from "../../../../editor/narration/studio";
import { monitor } from "../grading";
import { timecode } from "../../../../editor/workspace/shared";
import { editPoint, usePlaybackKeys } from "../../../../editor/workspace/usePlaybackKeys";
import { createZoom, useViewSize, ViewZoom } from "../../../../editor/workspace/ViewZoom";
import { runtime } from "../../../../editor/plugins/state";
import { clamp, drag, Icon, type PickRequest, type ToolProps } from "./controls";
import { stillURL } from "./Library";

function Transport() {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const frame = useCurrentFrame(), duration = useDuration();
  const { paused, muted } = usePlayerState();
  const last = Math.max(0, duration - 1);
  function seek(at: number) {
    player.togglePlayback(false);
    player.requestSeek(clamp(Math.round(at), 0, last));
  }
  function jump(forward: boolean) {
    const track = current();
    seek(editPoint(track, track?.video ?? [], frame, duration, fps, forward));
  }
  usePlaybackKeys({ disabled: false, last, seek, jump });
  return <div class="cg-transport">
    <input class="preview-seek" type="range" min="0" max={last} value={frame}
      aria-label={t("seekPreview")} onInput={e => seek(+e.currentTarget.value)} />
    <div class="cg-row">
      <Icon label={t(muted ? "audioOn" : "audioOff")} onClick={() => player.toggleAudio()}>{muted ? <VolumeX /> : <Volume2 />}</Icon>
      <span class="grow" />
      <Icon label={t("previousEdit")} onClick={() => jump(false)}><SkipBack class="flow-icon" /></Icon>
      <Icon label={t("previous")} onClick={() => seek(frame - 1)}><StepBack class="flow-icon" /></Icon>
      <Icon label={t(paused ? "play" : "pause")} onClick={() => player.togglePlayback()}>{paused ? <Play class="flow-icon" fill="currentColor" /> : <Pause />}</Icon>
      <Icon label={t("next")} onClick={() => seek(frame + 1)}><StepForward class="flow-icon" /></Icon>
      <Icon label={t("nextEdit")} onClick={() => jump(true)}><SkipForward class="flow-icon" /></Icon>
      <span class="grow" />
      <FullscreenButton />
    </div>
  </div>;
}

type ViewerProps = ToolProps & {
  children?: import("preact").ComponentChildren;
  name: string; target: string; index: number; lane: number; start: number;
  windowEdit: boolean; picking?: PickRequest; stop(): void;
  bypass: boolean; matte: boolean; compare(active: boolean): void;
  still?: GradeStill; clear(): void;
};

export function Viewer({ children, name, target, index, lane, start, windowEdit, picking, stop, bypass,
  matte, compare, still, clear, node, patch }: ViewerProps) {
  const { player } = useApplication();
  const frame = useCurrentFrame(), { fps } = usePreviewSettings();
  const [zoom] = useState(createZoom);
  const view = useViewSize(zoom);
  const [wipe, setWipe] = useState(50);
  const screen = useRef<HTMLDivElement>(null);
  const sample = useRef<HTMLCanvasElement | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const mask = windowEdit && !still && !bypass && node.window;
  const track = current()!;
  const StageView = runtime.grading?.stage() ?? PreviewStage;
  const transforms = runtime.videoTracks;
  const parent = new DOMMatrix();
  if (target && transforms) for (const which of ["master", lane] as const) {
    const transform = transforms.read(track, which);
    if (transform) parent.multiplySelf(transforms.matrix(transform, view.w, view.h));
  }
  function point(e: MouseEvent) {
    const box = screen.current!.getBoundingClientRect();
    return parent.inverse().transformPoint(new DOMPoint(e.clientX - box.left, e.clientY - box.top));
  }
  useLayoutEffect(() => {
    monitor.bypass = bypass;
    sample.current = undefined;
    setReady(false);
    let active = true;
    let timer: number | undefined;
    if (picking || matte) {
      if (picking) timer = window.setTimeout(() => {
        error.value = t("cgNoSample");
        stop();
      }, 6000);
      monitor.inspect = { target, index, matte,
        sample: picking ? canvas => {
          if (!active) return;
          window.clearTimeout(timer);
          const copy = sample.current ??= document.createElement("canvas");
          const scale = picking.mode === "auto" ? Math.min(1, 480 / canvas.width, 300 / canvas.height) : 1;
          copy.width = Math.max(1, Math.round(canvas.width * scale));
          copy.height = Math.max(1, Math.round(canvas.height * scale));
          const ctx = copy.getContext("2d", { willReadFrequently: true })!;
          ctx.drawImage(canvas, 0, 0, copy.width, copy.height);
          if (picking.mode === "auto") {
            const result = autoColor(ctx.getImageData(0, 0, copy.width, copy.height).data);
            requestAnimationFrame(() => {
              if (!active) return;
              active = false;
              if (result) patch(result);
              else error.value = t("cgNoSample");
              stop();
            });
          } else setReady(true);
        } : undefined };
    }
    player.requestRender();
    return () => {
      active = false;
      window.clearTimeout(timer);
      monitor.inspect = undefined;
      monitor.bypass = false;
      player.requestRender();
    };
  }, [target, index, bypass, picking, matte]);
  return <DockCard name="preview" class="card cg-viewer">
    <GradeHeader name="preview">
      <ViewZoom zoom={zoom} />
      <strong title={name}>{name}</strong>
      <span class="grow" />
      <span class="cg-clock" title={timecode(Math.max(0, frame - toFrame(start, fps)), fps)}>{timecode(frame, fps)}</span>
      <Icon name="bypass" active={bypass} label={shortcutTitle(t("cgBypass"), "cgBypass")} onClick={() => compare(!bypass)}><Columns2 /></Icon>
      {children}
    </GradeHeader>
    <div class="cg-stage" ref={view.ref} style={view.style}>
      <div class="cg-screen" ref={screen}>
        <StageView className="screen" />
        {still && <div class="cg-reference">
          <img src={stillURL(still.file)} alt={still.name} style={{ clipPath: "inset(0 " + (100 - wipe) + "% 0 0)" }} />
          <button aria-label={t("cgWipe")} style={{ left: wipe + "%" }} onPointerDown={e => {
            const box = screen.current!.getBoundingClientRect();
            drag(e, p => setWipe(clamp((p.clientX - box.left) * 100 / box.width, 0, 100)));
          }} onKeyDown={e => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              setWipe(clamp(wipe + (e.key === "ArrowRight" ? 1 : -1), 0, 100));
            }
          }}><Columns2 /></button>
        </div>}
        {mask && <div class="cg-overlay" style={{ transform: parent.toString() }}>
          <div class="cg-window" data-shape={mask.shape}
            style={{ top: mask.y + "%", left: mask.x + "%", width: mask.width + "%", height: mask.height + "%" }}
            onPointerDown={e => {
              const corner = e.target !== e.currentTarget;
              const origin = point(e);
              drag(e, (p, preview) => {
                const pos = point(p);
                const values = corner ? {
                  width: clamp(Math.abs(pos.x * 100 / view.w - mask.x) * 2, 1, 200),
                  height: clamp(Math.abs(pos.y * 100 / view.h - mask.y) * 2, 1, 200),
                } : {
                  x: clamp(mask.x + (pos.x - origin.x) * 100 / view.w, 0, 100),
                  y: clamp(mask.y + (pos.y - origin.y) * 100 / view.h, 0, 100),
                };
                patch({ window: { ...mask, ...values } }, preview);
              });
            }}>
            <span style={{ inset: mask.feather / 2 + "%" }} />
            <i /><i /><i /><i />
          </div>
        </div>}
        {picking && picking.mode !== "auto" && <button class="cg-picker" disabled={!ready} aria-label={t("cgPick")} onClick={e => {
          const canvas = sample.current;
          if (!canvas) return;
          const pos = point(e);
          const x = Math.floor(pos.x / view.w * canvas.width), y = Math.floor(pos.y / view.h * canvas.height);
          const r = picking.mode === "white" ? 2 : 0;
          const pixels = canvas.getContext("2d")!.getImageData(x - r, y - r, 2 * r + 1, 2 * r + 1).data;
          const color: Triple = [0, 0, 0];
          let count = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (!pixels[i + 3]) continue;
            for (let c = 0; c < 3; c++) color[c] += pixels[i + c];
            count++;
          }
          if (!count) return;
          picking.accept(color.map(v => v / (count * 255)) as Triple, e);
          stop();
        }} />}
      </div>
      {(bypass || still || matte || picking) && <button class="cg-badge" onClick={clear}>
        {t(bypass ? "cgBefore" : still ? "cgCompareStill" : matte ? "cgMatte" :
          picking?.mode === "white" ? "cgWhiteHint" : picking?.mode === "auto" ? "cgAuto" :
          picking?.mode === "add" ? "cgAddSample" : picking?.mode === "subtract" ? "cgSubtractSample" : "cgPickHint")}<X />
      </button>}
    </div>
    <Transport />
  </DockCard>;
}
