/** @jsxImportSource preact */
import { ariaKeys, shortcutTitle } from "./keymap";
import { DockCard } from "./Dock";
import { FullscreenButton } from "./FullscreenButton";
import { runCommand, view as pluginView } from "../plugins/extensions";
import {
  PreviewStage,
  useApplication,
  useCurrentFrame,
  useDuration,
  usePlayerState,
  usePreviewSettings,
  useSharedSettings,
  useSubscribable,
} from "@scenotion/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { usePlayhead } from "./usePlayhead";
import {
  ArrowLeftRight,
  Camera,
  CirclePlay,
  Pause,
  Play,
  Repeat,
  Rewind,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
} from "lucide-preact";
import { runtime } from "../plugins/state";
import { languageName } from "../../src/narration/model";
import { Dropdown } from "./Controls";
import { t } from "../i18n/messages";
import { engine, running } from "../narration/audio";
import { current, locale, phase, seekAfterEdit, state } from "../narration/studio";
import { pictureLayers, thumbnailCanvas } from "../narration/sources";
import { editPoint, usePlaybackKeys } from "./usePlaybackKeys";
import { locked, needsVideo, poster, timecode } from "./shared";
import { sourceName, useSequence } from "./sequence";
import { ViewZoom } from "./ViewZoom";
import { FrameEditor, FrameMenu } from "./FrameEditor";
import { PaneHeader } from "./Layout";
import { align, CompareControls } from "./Comparison";
import { attachComparison } from "../narration/playback";
import { languageAssets } from "../narration/mediaLanguages";
import { timeline } from "../../src/narration/timeline";
import { ImportVideo } from "./Media";
import { attachPreviewTransport, PreviewFrameRate, type PreviewMode } from "./previewTransport";

const playbackModes = {
  once: { label: "previewPlayOnce", icon: CirclePlay, next: "loop" },
  loop: { label: "loop", icon: Repeat, next: "reverse" },
  reverse: { label: "previewPlayReverse", icon: Rewind, next: "pingPong" },
  pingPong: { label: "previewPlayPingPong", icon: ArrowLeftRight, next: "once" },
} as const;

type PlaybackModeProps = {
  mode: PreviewMode;
  setMode: (mode: PreviewMode) => void;
};

type PreviewItem = {
  start: number;
  end: number;
  clip: { source: string };
};

function PreviewFps({ target }: { target: number }) {
  const { player } = useApplication();
  const { paused } = usePlayerState();
  const [rate, setRate] = useState<number | null>(null);
  useLayoutEffect(() => {
    setRate(null);
    if (paused) return;
    const meter = new PreviewFrameRate(player.onFrameChanged.current, performance.now());
    const unsubscribe = player.onFrameChanged.subscribe(frame => meter.record(frame, performance.now()), false);
    // Keep sampling even if the renderer stops delivering frames.
    const timer = window.setInterval(() => setRate(meter.read(performance.now(), target)), 250);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [player, paused, target]);
  const current = paused ? target : rate;
  const timeline = t("ps_fps") + " " + target + " fps";
  return (
    <span class="preview-fps" data-low={current !== null && current < target}
      title={paused ? timeline : t("previewFps") + " · " + timeline}>
      {current ?? "—"} fps
    </span>
  );
}

function ViewerTitle({ items }: { items: PreviewItem[] }) {
  const { project } = useApplication();
  const frame = useCurrentFrame();
  const { fps } = usePreviewSettings();
  const track = current();
  const clock = frame / fps;
  const top = track?.video
    ? pictureLayers(track, clock, fps).at(-1)
    : items.find((i) => i.start <= clock + 1e-8 && i.end > clock + 1e-8);
  const name = top ? sourceName(top.clip) : state.value?.library?.name ?? project.name;
  return (
    <h2 class="viewer-title" title={name}>
      {t("preview")} · {name}
    </h2>
  );
}

function Controls({ items, mode, setMode }: { items: PreviewItem[] } & PlaybackModeProps) {
  const { player } = useApplication();
  const frame = useCurrentFrame();
  const duration = useDuration();
  const { fps } = usePreviewSettings();
  const { muted, paused } = usePlayerState();
  const transport = useRef<ReturnType<typeof attachPreviewTransport> | undefined>(undefined);
  useLayoutEffect(() => {
    let reverseStarted = 0;
    let reverseFrame = 0;
    const controller = attachPreviewTransport(
      player,
      () => phase.peek() === "idle",
      (direction, frame) => {
        if (direction === -1) {
          reverseStarted = performance.now();
          reverseFrame = frame;
        }
        engine.setPreviewDirection(
          direction,
          frame / player.status.fps,
          player.onStateChanged.current.paused,
        );
      },
      () => {
        const rate = player.status.fps;
        return running.peek()
          ? Math.round(player.audio.getTime() * rate)
          : reverseFrame - Math.floor(((performance.now() - reverseStarted) * rate) / 1000);
      },
    );
    transport.current = controller;
    return () => controller.dispose();
  }, [player]);
  useLayoutEffect(() => transport.current?.select(mode), [player, mode]);
  const seekBar = useRef<HTMLInputElement>(null);
  usePlayhead((position) => {
    const bar = seekBar.current!;
    bar.value = String(position);
    bar.style.setProperty(
      "--progress",
      (100 * bar.valueAsNumber) / Math.max(1, duration) + "%",
    );
  });
  const recording = phase.value !== "idle";
  function seek(to: number) {
    player.togglePlayback(false);
    seekAfterEdit(Math.max(0, Math.min(duration, to)) / fps);
  }
  function jump(forward: boolean) {
    const track = current();
    const video = track?.video ?? items;
    const position = player.onFrameChanged.current;
    seek(editPoint(track, video, position, duration, fps, forward));
  }
  usePlaybackKeys({
    disabled: recording,
    last: duration,
    seek,
    jump,
    shuttle(reverse) {
      const next = reverse ? "reverse" : "once";
      setMode(next);
      transport.current?.select(next);
      player.togglePlayback(true);
    },
    toggleLoop: () => setMode(mode === "loop" ? "once" : "loop"),
  });
  const { label, icon: ModeIcon, next } = playbackModes[mode];
  const modeLabel = t("previewPlaybackMode") + " · " + t(label);
  return (
    <>
      <input
        type="range"
        class="preview-seek"
        ref={seekBar}
        min={0}
        max={duration}
        step={paused ? 1 : "any"}
        aria-label={t("seekPreview")}
        aria-valuetext={timecode(frame, fps)}
        disabled={recording || !duration}
        onPointerDown={() => player.togglePlayback(false)}
        onInput={(e) => seek(Math.round(e.currentTarget.valueAsNumber))}
      />
      <div class="transport">
        <div class="row viewer-left">
          <FrameMenu />
          <span class="clock">
            <b>{timecode(frame, fps)}</b>
            <span> / {timecode(duration, fps)}</span>
          </span>
        </div>
        <div class="row">
          <button
            class="icon"
            disabled={recording}
            title={shortcutTitle(t("previousEdit"), "previousEdit")}
            onClick={() => jump(false)}
          >
            <SkipBack class="flow-icon" />
          </button>
          <button
            class="icon"
            disabled={recording}
            title={shortcutTitle(t("previous"), "previous")}
            onClick={() => seek(frame - 1)}
          >
            <StepBack class="flow-icon" />
          </button>
          <button
            class="icon play"
            aria-label={t(paused ? "play" : "pause")}
            aria-keyshortcuts={ariaKeys("play")}
            data-playing={!paused}
            disabled={recording}
            title={shortcutTitle(t(paused ? "play" : "pause"), "play")}
            onClick={() => runCommand("play", () => player.togglePlayback())}
          >
            {paused ? <Play class="flow-icon" fill="currentColor" /> : <Pause fill="currentColor" />}
          </button>
          <button
            class="icon"
            disabled={recording}
            title={shortcutTitle(t("next"), "next")}
            onClick={() => seek(frame + 1)}
          >
            <StepForward class="flow-icon" />
          </button>
          <button
            class="icon"
            disabled={recording}
            title={shortcutTitle(t("nextEdit"), "nextEdit")}
            onClick={() => jump(true)}
          >
            <SkipForward class="flow-icon" />
          </button>
        </div>
        <div class="row">
          <button
            type="button"
            class={"icon preview-playback-mode" + (mode === "once" ? "" : " playback-mode-active")}
            title={modeLabel}
            aria-label={modeLabel}
            disabled={recording}
            onClick={() => setMode(next)}
          >
            <ModeIcon class="flow-icon" />
          </button>
          <button
            class="icon"
            disabled={recording}
            title={t(muted ? "audioOn" : "audioOff")}
            onClick={() => runCommand("mute", () => player.toggleAudio())}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <FullscreenButton />
        </div>
      </div>
    </>
  );
}

function PeerStage({ tag }: { tag: string }) {
  const { player } = useApplication();
  const { allVideo } = useSequence(undefined, tag);
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = state.value!, language = locale.value, sync = align.value!;
  const duration = useDuration();
  useLayoutEffect(() => {
    const track = data.tracks[tag];
    const view = track.video ? track : timeline({ ...data.script, video: allVideo },
      { project: data.script.project, locale: tag, version: 1, lines: data.takes[tag] }, undefined,
      data.videos, [...runtime.transitions.values()]);
    const stop = attachComparison(canvas.current!, view, time => sync(language, time));
    player.requestRender();
    return stop;
  }, [player, data, tag, language, sync, duration]);
  return <div class="screen"><canvas ref={canvas} aria-label={languageName(tag)} /></div>;
}

export function Preview({ mode, setMode }: PlaybackModeProps) {
  const { player } = useApplication();
  const { items } = useSequence(0);
  const { size } = useSharedSettings();
  const { fps } = usePreviewSettings();
  const container = useRef<HTMLElement>(null);
  const StageView = runtime.grading?.stage() ?? PreviewStage;
  const Capture = runtime.storyboard?.Capture;
  const CoverCapture = runtime.cover?.Capture;
  const language = locale.value;
  const file = state.value?.footage?.file;
  useEffect(() => {
    poster.value = "";
    player.requestRender();
  }, [language, file]);
  // Capture a small real frame after the preview stage has finished drawing.
  useSubscribable(
    player.onRender,
    async () => {
      if (poster.peek() || needsVideo()) return;
      requestAnimationFrame(() => {
        const canvas = container.current?.querySelector("canvas");
        if (!canvas?.width || poster.peek()) return;
        try {
          const image = thumbnailCanvas(canvas);
          if (!image) return;
          const ctx = image.getContext("2d")!;
          // A newly imported video renders transparent frames until the decoder is ready.
          if (file && !ctx.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data[3])
            return;
          poster.value = image.toDataURL("image/jpeg", 0.9);
        } catch {
          /* Cross-origin frames cannot be used as thumbnails. */
        }
      });
    },
    [file, language],
  );
  return (
    <DockCard name="preview" class="card preview" elementRef={container}>
      <PaneHeader name="preview">
        <div class="row viewer-scale">
          <ViewZoom />
          <span class="viewer-stats">
            <span class="viewer-size">{size.width} × {size.height} · </span>
            <PreviewFps target={fps} />
          </span>
        </div>
        <ViewerTitle items={items} />
        <div class="viewer-locales">
          {runtime.providers.video && <CompareControls />}
          {Capture && CoverCapture
            ? <Dropdown name="capture-frame" buttonClass="icon" label={t("captureFrame")} align="end"
              trigger={<Camera />} disabled={locked() || needsVideo()}>
              <Capture /><CoverCapture />
            </Dropdown>
            : Capture ? <Capture /> : CoverCapture && <CoverCapture />}
        </div>
      </PaneHeader>
      <FrameEditor peer={tag => <PeerStage tag={tag} />}>
        <StageView className="screen" />
        {needsVideo() && (
          <div class="import-prompt">
            {languageAssets.value.length ? (
              <small>{t("assetHint")}</small>
            ) : (
              <ImportVideo />
            )}
          </div>
        )}
      </FrameEditor>
      {pluginView("transport", <Controls items={items} mode={mode} setMode={setMode} />)}
    </DockCard>
  );
}
