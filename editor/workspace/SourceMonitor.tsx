/** @jsxImportSource preact */
import { toFrame } from "../../src/narration/frames";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { NarrationWaveform, useApplication, usePreviewSettings } from "@scenotion/ui";
import { Pause, Play, StepBack, StepForward, Volume2, VolumeX, X } from "lucide-preact";
import { replacePicture, sourceRange } from "../../src/narration/sourceEdit";
import type { VideoAsset } from "../../src/narration/timeline";
import { t } from "../i18n/messages";
import { sourceAudioUrl, waveformUrl } from "../narration/api";
import { VOICE_LANE } from "../../src/narration/lanes";
import { movieUrl } from "../narration/sources";
import { action, current, edit, state, trackLocked } from "../narration/studio";
import { runCommand } from "../plugins/extensions";
import { selectClips } from "./BoxEdit";
import { dismissBackdrop } from "./Controls";
import { actionFor, shortcutTitle } from "./keymap";
import type { VideoClip } from "../../src/narration/video";
import { activeAudioLane, activeVideoLane, locked, selectedVideo, timecode } from "./shared";
import { changeMarks, effectiveRange, type MarkCommand, type Marks } from "./timelineRange";
import "./source-monitor.css";

type Mode = "insert" | "overwrite" | "replace";
export function SourceMonitor({ asset, allVideo, stream: initialStream, close }: {
  asset: VideoAsset;
  allVideo: VideoClip[];
  stream?: number;
  close(): void;
}) {
  const sound = initialStream !== undefined || !!asset.audioOnly;
  const [stream, setStream] = useState(initialStream ?? 0);
  const streams = asset.streams?.length ? asset.streams : [{ duration: asset.audioDuration ?? asset.duration }];
  const duration = sound ? streams[stream].duration : asset.duration;
  const { player } = useApplication();
  const { fps: projectRate } = usePreviewSettings();
  const fps = !sound && asset.fps && asset.fps > 0 ? asset.fps : projectRate;
  const data = state.value!;
  const track = current()!;
  const dialog = useRef<HTMLDialogElement>(null);
  const movie = useRef<HTMLMediaElement | null>(null);
  const [position, setPosition] = useState(0);
  const [destination] = useState(() => player.onFrameChanged.current);
  const [revision] = useState(data.revision);
  const [marks, setMarks] = useState<Marks>({});
  const [videoLane, setVideo] = useState(Math.min(track.videoCount - 1, activeVideoLane.value));
  const [audioLane, setAudio] = useState(asset.audio ? Math.min(track.audioCount - 1, activeAudioLane.value) : -1);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(!sound);
  const [message, setMessage] = useState("");
  const range = effectiveRange(marks, duration) ?? { start: 0, end: duration };
  const first = toFrame(range.start, fps), last = toFrame(range.end, fps) - 1;
  const total = Math.max(1, toFrame(duration, fps));
  const selected = allVideo.find(c => c.id === selectedVideo.value && c.source.endsWith(".mp4"));
  // Chromium truncates media seeks to microseconds. Preserve the requested frame at rates such as 30 and 59.94.
  const frame = () => Math.min(total - 1, Math.floor(((movie.current?.currentTime ?? 0) + 1e-6) * fps));
  const seek = (at: number) => {
    movie.current!.pause();
    const next = Math.min(total - 1, Math.max(0, at));
    movie.current!.currentTime = next / fps;
    setPosition(next);
  };
  const mark = (command: MarkCommand) => runCommand("source." + command, () => {
    setMarks(changeMarks(marks, command, frame(), fps, duration));
    setMessage("");
  });
  const toggle = () => {
    const element = movie.current!;
    if (!element.paused) return element.pause();
    if (frame() < first || frame() >= last) seek(first);
    void element.play().catch(() => setMessage(t("videoError")));
  };
  useLayoutEffect(() => {
    if (!dialog.current!.open) {
      player.togglePlayback(false);
      dialog.current!.showModal();
    }
    const element = movie.current!;
    let request = 0;
    function tick() {
      const at = frame();
      if (element.currentTime >= range.end) seek(last);
      else {
        setPosition(at);
        request = requestAnimationFrame(tick);
      }
    }
    const start = () => { cancelAnimationFrame(request); request = requestAnimationFrame(tick); };
    const stop = () => cancelAnimationFrame(request);
    element.addEventListener("play", start);
    element.addEventListener("pause", stop);
    if (!element.paused) start();
    return () => {
      stop();
      element.removeEventListener("play", start);
      element.removeEventListener("pause", stop);
    };
  }, [range.end, fps, stream]);
  useLayoutEffect(() => {
    const element = movie.current!;
    return () => element.pause();
  }, []);

  function submit(mode: Mode) {
    if (locked()) return;
    runCommand("source." + mode, () => {
      movie.current!.pause();
      setMessage("");
      void action(async () => {
        try {
          let keys: Set<string> | undefined;
          const snapshot = state.peek()!;
          if (snapshot.revision !== revision) throw Error(t("sourceStale"));
          await edit(script => {
            const video = script.video ?? allVideo;
            if (mode === "replace") {
              const reason = replacePicture(script, video, selected?.id ?? "", asset, range);
              if (reason) throw Error(t(reason));
              return;
            }
            const result = sourceRange(script, snapshot.tracks, track, video, asset, range, {
              at: destination / projectRate, videoLane, stream: sound ? stream : undefined,
              audioLane: audioLane < 0 ? undefined : audioLane, insert: mode === "insert",
            });
            if (typeof result === "string") throw Error(t(result));
            keys = result;
          }, snapshot);
          if (keys) {
            if (!sound) activeVideoLane.value = videoLane;
            if (audioLane >= 0) activeAudioLane.value = audioLane;
            selectClips(keys);
          }
          dialog.current?.close();
        } catch (error) {
          setMessage(error instanceof Error ? error.message : String(error));
        }
      });
    });
  }
  const enabled = !locked() && (sound ? !!asset.audio && audioLane >= 0 && !trackLocked("audio", audioLane)
    : !trackLocked("video", videoLane) && (audioLane < 0 || !trackLocked("audio", audioLane)));
  const playback = {
    muted, ref: (el: HTMLMediaElement | null) => { movie.current = el; },
    onError: () => setMessage(t("videoError")), onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false), onSeeked: () => setPosition(frame()),
  };
  return <dialog ref={dialog} class="source-monitor" aria-label={t("sourceMonitor")} onClose={close}
    onClick={dismissBackdrop} onKeyDown={e => {
      if (e.isComposing || e.defaultPrevented || (e.target as Element).closest("select")) return;
      const name = actionFor(e);
      const commands = {
        markIn: () => mark("markIn"), markOut: () => mark("markOut"),
        clearRange: () => mark("clearRange"), clearIn: () => mark("clearIn"), clearOut: () => mark("clearOut"),
        gotoIn: () => seek(first), gotoOut: () => seek(last), play: toggle, stop: () => movie.current!.pause(),
        next: () => seek(frame() + 1), previous: () => seek(frame() - 1),
        first: () => seek(0), last: () => seek(total - 1),
      };
      if (!name || !Object.hasOwn(commands, name)) return;
      e.preventDefault();
      if (!e.repeat || name === "next" || name === "previous") commands[name as keyof typeof commands]();
    }}>
    <header><strong>{t("sourceMonitor")}</strong><span>{asset.name}</span>
      <button class="icon" title={t("close")} onClick={() => dialog.current?.close()}><X /></button>
    </header>
    {sound ? <>
      <audio {...playback} src={sourceAudioUrl(data.script.project, asset.file, stream)} />
      <div class="source-wave">
        <NarrationWaveform format="peaks" url={waveformUrl(data.script.project, asset.file, stream)} end={duration} />
        <span style={{ insetInlineStart: first / total * 100 + "%", width: (last - first + 1) / total * 100 + "%" }} />
        <i style={{ insetInlineStart: position / total * 100 + "%" }} />
        <input type="range" min={0} max={total - 1} step={1} value={position}
          aria-label={t("seekPreview")} onInput={e => seek(e.currentTarget.valueAsNumber)} />
      </div>
    </> : <video {...playback} src={movieUrl(data.script.project, asset.file)} playsInline onClick={toggle} />}
    <div class="source-scrub">
      <div style={{ insetInlineStart: first / total * 100 + "%", width: (last - first + 1) / total * 100 + "%" }} />
      <input type="range" min={0} max={total - 1} step={1} value={position}
        aria-label={t("seekPreview")} onInput={e => seek(e.currentTarget.valueAsNumber)} />
    </div>
    <div class="source-controls">
      <b>{timecode(position, fps)}</b>
      <button class="icon" title={t("previous")} onClick={() => seek(frame() - 1)}><StepBack class="flow-icon" /></button>
      <button class="icon" title={t(playing ? "pause" : "play")} onClick={toggle}>{playing ? <Pause /> : <Play class="flow-icon" />}</button>
      <button class="icon" title={t("next")} onClick={() => seek(frame() + 1)}><StepForward class="flow-icon" /></button>
      {asset.audio && <button class="icon" title={t(muted ? "audioOn" : "audioOff")}
        onClick={() => setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</button>}
      <span>{t("rangeLength")} <b>{timecode(last - first + 1, fps)}</b></span>
    </div>
    <div class="source-marks">
      <button onClick={() => mark("markIn")}>{shortcutTitle(t("dl_in"), "markIn")} <b>{timecode(first, fps)}</b></button>
      <button onClick={() => mark("markOut")}>{shortcutTitle(t("dl_out"), "markOut")} <b>{timecode(last, fps)}</b></button>
      <button onClick={() => mark("clearRange")}>{t("clearRange")}</button>
    </div>
    <div class="source-target">
      <span>{t("timeline")} <b>{timecode(destination, projectRate)}</b></span>
      {sound ? <label>{t("sourceStream")}<select name="stream" value={stream} onChange={e => {
        movie.current!.pause();
        setStream(Number(e.currentTarget.value));
        setPosition(0);
        setMarks({});
        setMessage("");
      }}>
        {streams.map((entry, i) => <option key={i} value={i}>
          {[i + 1, entry.title, entry.language !== "und" && entry.language].filter(Boolean).join(" · ")}
        </option>)}
      </select></label> : <label>{t("videoTrack")}<select name="video" value={videoLane} onChange={e => setVideo(Number(e.currentTarget.value))}>
        {Array.from({ length: track.videoCount }, (_, i) =>
          <option key={i} value={i} disabled={trackLocked("video", i)}>V{i + 1}</option>)}
      </select></label>}
      {asset.audio && <label>{t("audioTrack")}<select name="audio" value={audioLane} onChange={e => setAudio(Number(e.currentTarget.value))}>
        {!sound && <option value="-1">{t("pictureOnly")}</option>}
        {Array.from({ length: track.audioCount }, (_, i) =>
          <option key={i} value={i} disabled={trackLocked("audio", i)}>A{i + 1}</option>)}
        {sound && track.audioCount < VOICE_LANE && <option value={track.audioCount}>{t("addAudioTrack")}</option>}
      </select></label>}
    </div>
    {message && <p role="alert">{message}</p>}
    <footer>
      {!sound && <button class="replace-picture" title={t("replaceHint")} disabled={!selected || locked() || trackLocked("video", selected.lane)}
        onClick={() => submit("replace")}>{t("replacePicture")}</button>}
      <button disabled={!enabled} onClick={() => submit("overwrite")}>{t("overwriteEdit")}</button>
      <button class="primary" disabled={!enabled} onClick={() => submit("insert")}>{t("insertEdit")}</button>
    </footer>
  </dialog>;
}
