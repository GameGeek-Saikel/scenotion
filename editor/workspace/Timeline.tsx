/** @jsxImportSource preact */
import { timeSign, timeX, timeScroll, scrollTime } from "./timeAxis";
import { DockCard } from "./Dock";
import { toFrame } from "../../src/narration/frames";
import { Fragment } from "preact";
import { curves, display, TimelineDisplay } from "./TimelineDisplay";
import { CurveHeader, CurveLane } from "./CurveLane";
import type { Signal } from "@preact/signals";
import { ClipboardTools } from "./ClipboardTools";
import { RangeBand, TimelineCommands } from "./TimelineCommands";
import type { Marks, Range } from "./timelineRange";
import { runCommand, view as pluginView } from "../plugins/extensions";
import { useTrackLabels, useTrackRows, type TrackRows } from "./TrackRows";
import { syncRows, trackWheel, useTrackHeights } from "./TrackWheel";
import { TrackDrag, toggleSpecialTrack } from "./TrackDrag";
import { TrackHead } from "./TrackHead";
import { startMarquee } from "./Marquee";
import { beginTrim, TrimMonitor } from "./TrimTool";
import { trackGesture } from "./TrackGesture";
import { useAssetDrop } from "./AssetDrop";
import { beginClipGesture, ClipDelete, commitMarquee } from "./BoxEdit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useApplication, useCurrentFrame, useDuration, usePreviewSettings, usePlayerState } from "@scenotion/ui";
import {
  Captions,
  AudioLines,
  Eye,
  EyeOff,
  Maximize2,
  ScanSearch,
  MemoryStick,
  Minus,
  Plus,
  Headphones,
  Mic,
  Volume2,
  VolumeX,
  ListVideo,
  TriangleAlert,
  Lock,
  LockOpen,
} from "lucide-preact";
import { engine } from "../narration/audio";
import { cachedPlayback, cacheProblem, cacheStatus, controlCache, watchCache } from "../narration/diskPreview";
import { proxyLabels } from "../../src/narration/projectSettings";
import { t } from "../i18n/messages";
import { RecordButton, RecordingStatus, Tracks } from "../narration/Tracks";
import {
  action,
  seekAfterEdit,
  edit,
  error,
  locale,
  phase,
  busy,
  armVoice,
  voiceArmed,
  arming,
  inputName,
  state,
  target,
  changeTrackLock,
  trackLocked,
} from "../narration/studio";
import { clipDuration } from "../../src/narration/video";
import { clipItems } from "../../src/narration/clipSelection";
import { languageName, markerTime, type TrackKind } from "../../src/narration/model";
import { align, comparison, focusLanguage } from "./Comparison";
import type { StoryMarker } from "../../src/narration/storyboard";
import { runtime } from "../plugins/state";
import { trackChannels, type AudioChannels, type AudioTrack } from "../../src/narration/audioModel";
import { Dropdown } from "./Controls";
import { MarkerTools, Monitor, RulerMarkers, RulerTicks } from "./TimelineTools";
import { PaneHeader } from "./Layout";
import { audioCode, audioTrackAt, freeLane, narrationRows, VOICE_LANE } from "../../src/narration/lanes";
import { useSequence } from "./sequence";
import {
  activeAudioLane,
  selectedTrack,
  mixerMute,
  selectedVideo,
  selectedAudio,
  activeVideoLane,
  boxSelection,
  blade,
  editTool,
  snapping,
  locked,
  needsVideo,
  openPanel,
  panel,
  time,
  timecode,
  parseTimecode,
} from "./shared";

import { usePlayhead } from "./usePlayhead";
import { PlayheadSplit } from "./PlayheadSplit";
import { BindingMenu, selection } from "./Binding";

import { BladeGuide, OriginalTrack, VideoTrack, VideoTools } from "./VideoTrack";

function Ruler({
  band,
  duration,
  width,
  viewport,
  references,
}: {
  band: import("preact").ComponentChildren;
  duration: number;
  width: number;
  viewport: number;
  references: StoryMarker[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const area = ref.current!.closest<HTMLElement>(".scroll")!;
    function sync() {
      area.style.setProperty("--view-offset", timeScroll(area) + "px");
      setLeft(Math.floor(timeScroll(area) / 512) * 512);
    }
    sync();
    area.addEventListener("scroll", sync);
    return () => area.removeEventListener("scroll", sync);
  }, []);
  return (
    <div class="ruler" ref={ref}>
      {band}
      <RulerTicks duration={duration} width={width} viewport={viewport} left={left} />
      <RulerMarkers duration={duration} width={width} references={references} />
      <CacheStrip duration={duration} width={width} />
    </div>
  );
}

function RulerClock({ frames, tag }: { frames: number; tag: string }) {
  const { player } = useApplication();
  const position = useCurrentFrame();
  const { fps } = usePreviewSettings();
  const frame = Math.round(localFrame(tag, position, fps));
  const [draft, setDraft] = useState<string | null>(null);
  const label = t("timelineTimecode");
  return (
    <div class="ruler-space">
      {comparison.value && <button class="clock-language" aria-pressed={tag === locale.value}
        title={languageName(tag) + " · " + t("compareListen")} onClick={() => focusLanguage(tag)}>
        {tag === locale.value && <Volume2 />}{languageName(tag)} · {tag}
      </button>}
      <input
        class="ruler-timecode"
        type="text"
        aria-label={label}
        title={label}
        spellcheck={false}
        disabled={phase.value !== "idle"}
        value={draft ?? timecode(frame, fps)}
        onFocus={(e) => {
          setDraft(e.currentTarget.value);
          e.currentTarget.select();
        }}
        onInput={(e) => {
          e.currentTarget.setCustomValidity("");
          setDraft(e.currentTarget.value);
        }}
        onBlur={(e) => {
          e.currentTarget.setCustomValidity("");
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          const input = e.currentTarget;
          if (e.key === "Enter") {
            const next = parseTimecode(input.value, fps);
            if (next === undefined) {
              input.setCustomValidity(t("invalidTimelineTimecode"));
              input.reportValidity();
              return;
            }
            player.togglePlayback(false);
            seekAfterEdit(Math.min(frames, next) / fps);
          }
          input.blur();
        }}
      />
    </div>
  );
}

function localFrame(tag: string, frame: number, fps: number) {
  const sync = align.value;
  return sync && tag !== locale.value ? sync(locale.value, frame / fps) * fps : frame;
}

function Playhead({ zoom, tag, sequence }: { zoom: number; tag: string; sequence: ReturnType<typeof useSequence> }) {
  const { fps } = usePreviewSettings();
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(-1);
  usePlayhead((frame) => {
    const cursor = ref.current!;
    const x = (localFrame(tag, frame, fps) * zoom) / fps;
    if (x === last.current) return;
    last.current = x;
    const area = cursor.closest(".scroll")!;
    const pos = Math.min(x, cursor.parentElement!.clientWidth - cursor.offsetWidth);
    cursor.style.transform = "translate3d(" + timeSign() * pos + "px,0,0)";
    if (pos < timeScroll(area) || pos >= timeScroll(area) + area.clientWidth)
      scrollTime(area, pos - area.clientWidth / 3);
  });
  return <div class="playhead" ref={ref}>
    {tag === locale.value && <PlayheadSplit sequence={sequence} />}
  </div>;
}

type Kind = "audio" | "video";
const audioChannelOptions = [1, 2] as const;
const channelLabel = (channels: AudioChannels) => t(channels === 1 ? "ps_mono" : "ps_stereo");

function TrackLockButton({ kind, lane = 0 }: { kind: TrackKind; lane?: number }) {
  const on = trackLocked(kind, lane);
  const title = t(on ? "unlockTrack" : "lockTrack");
  return (
    <button class="icon track-lock" type="button" title={title} aria-label={title}
      aria-pressed={on} disabled={locked()} onClick={() => void action(async () => {
        await changeTrackLock(kind, lane, !on);
        if (!on) {
          selection.value = {};
          openPanel("inspector");
        }
      })}>
      {on ? <Lock /> : <LockOpen />}
    </button>
  );
}

function selectTrack(code: string, kind: TrackKind, lane = -1) {
  if (locked()) return;
  selection.value = {};
  openPanel(kind === "audio" ? "mixer" : kind === "video" ? "videoTrack" : "inspector", lane);
  selectedTrack.value = code;
}

function TrackLabel({ kind, lane, count, clips }: { kind: Kind; lane: number; count: number; clips: number }) {
  const audio = kind === "audio",
    key = audio ? "audioTracks" : "videoTracks";
  const active = audio ? activeAudioLane : activeVideoLane;
  const sealed = trackLocked(kind, lane);
  const data = state.value;
  const voice = audio && lane === VOICE_LANE;
  const code = audio ? audioCode(lane) : "V" + (lane + 1);
  const recording = voice && phase.value === "recording";
  const settings = voice ? data?.script.voiceTrack : data?.script[key]?.[lane];
  const channels = audio
    ? trackChannels(data ? audioTrackAt(data.script, lane) : undefined, data?.script.settings?.channels)
    : undefined;
  const label = settings?.name || t(voice ? "narrationTrack" : audio ? "audioTrack" : "videoTrack");
  const mute = audio ? mixerMute.value : null;
  const off = mute?.muted(lane) ?? !!settings?.disabled;
  const solo = audio && engine.solo.value === lane;
  const toggleLabel = t(
    audio ? (off ? "unmuteTrack" : "muteTrack") : off ? "showTrack" : "hideTrack",
  );
  const ToggleIcon = audio ? (off ? VolumeX : Volume2) : off ? EyeOff : Eye;
  const { allVideo } = useSequence();
  const [renaming, setRenaming] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (renaming) {
      nameInput.current?.focus();
      nameInput.current?.select();
    }
  }, [renaming]);
  function update(change: Pick<AudioTrack, "disabled" | "name" | "channels">) {
    if (locked() || sealed) return;
    void action(async () => {
      await edit((s) => {
        if (voice) {
          s.voiceTrack = { ...s.voiceTrack, ...change };
          return;
        }
        const rows = (s[key] ??= []);
        while (rows.length < count) rows.push({});
        rows[lane] = { ...rows[lane], ...change };
        if (!audio && lane === 0 && !s.video && change.disabled !== undefined) s.video = allVideo;
      });
    });
  }
  return (
    <TrackHead
      class={"track-label " + (voice ? "voice narration" : audio ? "voice" : "video")}
      data-active={selectedTrack.value === code}
      data-lane={lane}
      data-track-kind={voice ? "narration" : kind}
      data-channels={channels}
      data-track-locked={sealed}
      code={code}
      clips={clips}
      selectTrack={() => {
        if (locked() || sealed || renaming) return;
        if (!voice) active.value = lane;
        selectTrack(code, kind, lane);
      }}
      trackName={recording ? <RecordingStatus /> : renaming ? (
        <input
          ref={nameInput}
          class="track-rename"
          aria-label={t("trackName")}
          defaultValue={label}
          maxLength={60}
          onKeyDown={(e) => {
            if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Escape") e.currentTarget.value = label;
            e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim();
            setRenaming(false);
            if (name && name !== label) update({ name });
          }}
        />
      ) : (
        <button
          class="track-name"
          title={[label, t("renameTrackHint"), t(voice ? "dragCloseTrack" : "dragMediaTrack")].join(" · ")}
          disabled={locked() || sealed}
          onDblClick={() => setRenaming(true)}
        >
          <span>{label}</span>
        </button>
      )}
      format={channels && (
        <Dropdown
          name={"track-format-lane-" + lane}
          buttonClass="track-format"
          role="menu"
          label={t("audioTrackFormat") + " · " + channels + ".0"}
          disabled={locked() || sealed}
          trigger={<>{channels}.0</>}
        >
          {audioChannelOptions.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={option === channels}
              tabIndex={-1}
              onClick={() => {
                if (option !== channels) update({ channels: option });
              }}
            >
              {channelLabel(option)}
            </button>
          ))}
        </Dropdown>
      )}
    >
      <TrackLockButton kind={kind} lane={lane} />
      {voice && <RecordButton />}
      {audio && runtime.mixer && (
        <button
          class="icon track-solo"
          title={t("mx_solo")}
          aria-label={t("mx_solo")}
          aria-pressed={solo}
          disabled={sealed || phase.value !== "idle"}
          onClick={() => engine.toggleSolo(lane)}
        >
          <Headphones />
        </button>
      )}
      <button
        class={audio ? "icon track-mute" : "icon track-eye"}
        disabled={locked() || sealed}
        aria-pressed={off}
        aria-label={toggleLabel}
        title={toggleLabel}
        onClick={() => (mute ? mute.toggle(lane) : update({ disabled: !off }))}
      >
        <ToggleIcon />
      </button>
    </TrackHead>
  );
}

function AddTrack({
  kind,
  addTrack,
  placement = "labels",
}: {
  kind: Kind;
  addTrack: (kind: Kind, channels?: AudioChannels) => void;
  placement?: "labels" | "strip";
}) {
  const audio = kind === "audio";
  const label = t(audio ? "addAudioTrack" : "addVideoTrack");
  const trigger = <><Plus /><span>{label}</span></>;
  if (audio) {
    return (
      <Dropdown
        name={"track-format-" + placement}
        label={label}
        role="menu"
        disabled={locked()}
        buttonClass="add-track-row voice"
        trigger={trigger}
      >
        {audioChannelOptions.map((channels) => (
          <button
            key={channels}
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-channels={channels}
            title={channelLabel(channels)}
            onClick={() => addTrack("audio", channels)}
          >
            {channels}.0
          </button>
        ))}
      </Dropdown>
    );
  }
  return (
    <button
      class={"add-track-row " + (audio ? "voice" : "video")}
      type="button"
      disabled={locked()}
      title={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => addTrack(kind)}
    >
      {trigger}
    </button>
  );
}

function CacheStrip({duration, width}: {duration: number; width: number}) {
  const status = cacheStatus.value;
  const {fps} = usePreviewSettings();
  if (!status || comparison.value || !duration) return null;
  const unit = width * status.step / (fps * duration);
  const runs = [];
  for (let i = 0; i < status.keys.length; i++) {
    if (!status.keys[i]) continue;
    const first = i;
    while (status.keys[i+1]) i++;
    runs.push(<i key={first} style={{position:"absolute", insetInlineStart:first*unit, bottom:0, height:2,
      width:Math.min(width, (i+1)*unit) - first*unit, background:"#53bc92", pointerEvents:"none"}} />);
  }
  return <>{runs}</>;
}

function DiskCacheButton({tag, auto}: {tag: string; auto: boolean}) {
  const {player} = useApplication();
  const {revision, script:{project}} = state.value!;
  useLayoutEffect(() => watchCache(project, revision, tag, auto, player), [project, revision, tag, auto, player]);
  const status = cacheStatus.value;
  const ready = status?.keys.filter(Boolean).length ?? 0;
  const total = status?.keys.length ?? 0;
  const cancel = status?.running && !status.paused;
  const estimate = status?.remainingSeconds ?? (cancel && status.speed > 0
    ? Math.ceil((total - ready) * status.step / status.speed) : undefined);
  const stats = cancel && status.speed > 0
    ? [status.speed.toFixed(1) + " fps", estimate && t("cacheRemaining") + " " +
      Math.floor(estimate / 60) + ":" + String(estimate % 60).padStart(2,"0")] : [];
  const title = [t(cancel ? "cacheCancel" : "cacheDisk"), status && proxyLabels[status.format],
    status && ready + "/" + total, status?.professionalEncoder, status?.encoder, ...stats, cacheProblem.value].filter(Boolean).join(" · ");
  return <button class="icon preview-cache" style={{width:"auto", minWidth:32, padding:"0 5px"}}
    title={title} aria-pressed={!!status?.running} data-cached={cachedPlayback.value}
    disabled={!cacheProblem.value && ready === total} onClick={() => controlCache(cancel ? "stop" : "start")}>
    {cacheProblem.value ? <TriangleAlert /> : <MemoryStick />}
    {!!total && <small>{Math.floor(100 * ready / total)}%</small>}
  </button>;
}

function CacheButton() {
  const cache = runtime.hardware!.cache;
  const { paused } = usePlayerState();
  const progress = cache.progress.value;
  return <button class="icon preview-cache" disabled={!paused || locked() || (progress === null && !cache.available.value)}
    title={t(progress === null ? "cachePrepare" : "cacheCancel")}
    aria-pressed={progress !== null}
    onClick={() => {
      if (progress === null) void cache.start().catch(e => { error.value = String(e); });
      else void cache.cancel();
    }}>
    {progress === null ? <MemoryStick /> : <small>{progress}%</small>}
  </button>;
}

type TimelineProps = { ranges: Map<string, Signal<Marks>>; deliver(range: Range): void };

export function Timeline({ ranges, deliver }: TimelineProps) {
  const pair = comparison.value;
  const [manualZoom, setZoom] = useState<number | null>(null);
  const languages = pair ?? [locale.value];
  useEffect(() => { setZoom(null); }, [!!pair]);
  useEffect(() => { boxSelection.value = new Set(); }, [pair ?? locale.value, state.value?.script.project]);
  return <DockCard name="timeline" class="card timeline" data-blade={blade.value} data-tool={editTool.value} data-compare={!!pair}>
    <TrimMonitor />
    {languages.map(tag => <TimelineSide key={pair ? tag : "single"} tag={tag} marks={ranges.get(tag)!}
      deliver={deliver} manualZoom={manualZoom} setZoom={setZoom} />)}
  </DockCard>;
}

function TimelineSide({ tag, marks, deliver, manualZoom, setZoom }: {
  tag: string; marks: Signal<Marks>; deliver(range: Range): void;
  manualZoom: number | null; setZoom(value: number | null): void;
}) {
  const { player } = useApplication();
  const sequence = useSequence(undefined, tag);
  const { items, allVideo, lengthOf } = sequence;

  const { fps } = usePreviewSettings();
  const total = useDuration();
  const active = tag === locale.value;
  const pair = comparison.value;
  const track = state.value?.tracks[tag];
  const frames = active || !track?.video ? total : Math.ceil(Math.max(track.pictureEnd, track.audioEnd) * fps);
  const videoLength = frames / fps;
  const tail =
    track?.video && track.audioEnd > track.pictureEnd + 0.001
      ? track.audioEnd - track.pictureEnd
      : 0;
  const videoCount = track?.videoCount ?? 1,
    audioCount = track?.audioCount ?? 1;
  const videos = Array.from({ length: videoCount }, (_, i) => videoCount - i - 1);
  const audios = Array.from({ length: audioCount }, (_, i) => i);
  const pictureCounts = videos.map(() => 0);
  for (const clip of allVideo) pictureCounts[clip.lane ?? 0]++;
  const soundCounts = audios.map(() => 0);
  for (const clip of track?.originals ?? []) soundCounts[clip.lane ?? 0]++;
  const captions: string[][] = [[]];
  const narration = !!track?.narration;
  const voices = track?.narration ? narrationRows(track.clips) : [];
  const Transitions = runtime.effects?.Lane;
  const armed = voiceArmed.value;
  const micTitle = armed
    ? arming.value
      ? t("micOpening")
      : t("disarmTrack") + " · " + inputName.value
    : t("armTrack");
  const occupied: { start: number; end: number }[][] = [];
  for (const c of track?.clips ?? []) {
    if (c.captionRemoved) continue;
    const index = freeLane(occupied, { start: c.captionStart, end: c.captionEnd });
    (captions[index] ??= []).push(c.id);
  }
  const captionsVisible = !!track?.captions;
  const captionsLocked = trackLocked("caption");
  const voiceLocked = trackLocked("audio", VOICE_LANE);
  const captionRow = captionsVisible || captionsLocked;
  const hasTopRows = captionRow || narration;
  const captionsShown = track?.captionTrackVisible ?? true;
  function captionEye() {
    const title = t(captionsShown ? "hideCaptions" : "showCaptions");
    return (
      <button
        type="button"
        class="icon track-eye"
        title={title}
        aria-label={title}
        aria-pressed={captionsShown}
        disabled={locked() || captionsLocked}
        onClick={() =>
          void action(() => edit((script) => {
            (script.captionTrackVisible ??= {})[locale.value] = !captionsShown;
          }))
        }
      >
        {captionsShown ? <Eye /> : <EyeOff />}
      </button>
    );
  }
  function addTrack(kind: Kind, channels?: AudioChannels) {
    if (locked()) return;
    const audio = kind === "audio";
    const count = audio ? audioCount : videoCount;
    if (count >= 2000) {
      error.value = t("trackLimit");
      return;
    }
    void action(async () => {
      await edit((s) => {
        if (audio) {
          const rows = (s.audioTracks ??= []);
          while (rows.length < count) rows.push({});
          rows[count] = { channels };
        } else {
          const rows = (s.videoTracks ??= []);
          while (rows.length <= count) rows.push({});
        }
      });
      (audio ? activeAudioLane : activeVideoLane).value = count;
      selection.value = {};
      openPanel(audio ? "mixer" : "videoTrack", count);
      selectedTrack.value = audio ? audioCode(count) : "V" + (count + 1);
      requestAnimationFrame(() =>
        scroll.current
          ?.querySelector("[data-" + kind + "-lane='" + count + "']")
          ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
      );
    });
  }
  const references = runtime.storyboard?.markers(state.value?.script.storyboard) ?? [];
  const contentLength = Math.max(
    0,
    track?.video ? 0 : videoLength,
    track?.audioEnd ?? 0,
    track?.pictureEnd ?? 0,
    ...(track?.clips.map((c) => Math.max(narration && c.take ? c.end : 0, captionRow ? c.captionEnd : 0)) ?? []),
    ...(track?.originals.map((c) => c.start + (c.out - c.in) / c.speed) ?? []),
  );
  const [viewport, setViewport] = useState(0);
  const { trackRows, splitter } = useTrackRows("scenotion.trackRows", rowSizes);
  const [splitTops, setSplitTops] = useState<[number, number] | null>(null);
  const tracksRef = useRef<HTMLDivElement>(null);
  const setHeight = useTrackHeights(tracksRef, "scenotion.trackHeights." + state.value?.script.project);
  const scroll = useRef<HTMLDivElement>(null);
  const { labelWidth, labelSplitter } = useTrackLabels(tracksRef,
    pair ? "scenotion.compareLabelWidth" : "scenotion.trackLabelWidth", pair ? 146 : 236);
  const compactTools = viewport + labelWidth < 980;
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setViewport(entry.contentRect.width);
      const el = scroll.current!;
      el.parentElement?.style.setProperty(
        "--scroll-height",
        el.offsetHeight - el.clientHeight + "px",
      );
      measureSplitters();
    });
    observer.observe(scroll.current!);
    return () => observer.disconnect();
  }, []);
  // Capture pixels per second once. Resizing a clip must not change its drag scale.
  const other = pair && state.value?.tracks[pair[0] === tag ? pair[1] : pair[0]];
  const length = Math.max(contentLength, other?.pictureEnd ?? 0, other?.audioEnd ?? 0,
    ...(other?.clips.map(c => Math.max(other.narration && c.take ? c.end : 0, other.captions ? c.captionEnd : 0)) ?? []),
    ...(other?.originals.map(c => c.start + clipDuration(c)) ?? []));
  const fitDuration = Math.max(length || 10, ...references.map(marker => marker.time + 1 / fps));
  const playable = track?.video ? Math.max(track.audioEnd, track.pictureEnd) : videoLength;
  const fitZoom = (viewport || 1000) / fitDuration;
  const lastViewport = useRef(viewport);
  // Keep a fitted edit visible as the effects panel changes width. Preserve manual zoom.
  useLayoutEffect(() => {
    const previous = lastViewport.current;
    lastViewport.current = viewport;
    if (active && previous && previous !== viewport && manualZoom !== null &&
        Math.abs(manualZoom - previous / fitDuration) < 1e-6) setZoom(fitZoom);
  }, [viewport, fitDuration, manualZoom, fitZoom]);
  useEffect(() => {
    if (
      active && manualZoom === null &&
      viewport &&
      contentLength &&
      !needsVideo() &&
      (track?.video || frames > 0)
    )
      setZoom(fitZoom);
  }, [manualZoom, viewport, contentLength, frames, fitZoom, track?.video]);
  const zoom = manualZoom ?? fitZoom;
  // Only the side being scrolled drives the other viewport. Playback follows each playhead separately.
  function syncViewport() {
    const source = scroll.current, sync = align.peek();
    if (!source || !sync || !source.matches(":hover") || !zoom) return;
    const root = tracksRef.current!.parentElement!;
    const target = [...root.querySelectorAll<HTMLElement>(".tracks > .scroll")].find(el => el !== source);
    if (!target) return;
    const center = (timeScroll(source) + source.clientWidth / 2) / zoom;
    scrollTime(target, sync(tag, center) * zoom - target.clientWidth / 2);
  }
  useAssetDrop(zoom, tracksRef, tag);
  const maxZoom = Math.max(2048, fitZoom, zoom);
  const width = Math.max(viewport || 1000, fitDuration * zoom);
  const duration = width / zoom;
  function selectionRange() {
    if (boxSelection.value.size && track) {
      const selected = clipItems(track, allVideo).filter((item) => boxSelection.value.has(item.key));
      if (selected.length) return {
        start: Math.min(...selected.map((item) => item.start)),
        end: Math.max(...selected.map((item) => item.end)),
      };
    }
    const active = panel.value;
    if (active === "transition") return runtime.effects?.focused.value?.active;
    if (active === "video" || active === "effects")
      return items.find((i) => i.clip.id === selectedVideo.value);
    if (active === "original") {
      const clip = track?.originals.find((i) => i.id === selectedAudio.value);
      if (clip) return { start: clip.start, end: clip.start + clipDuration(clip) };
    }
    const line = target();
    if (active === "script" && line) return { start: line.captionStart, end: line.captionEnd };
    if (active === "voice" && line?.take) return line;
  }
  const range = selectionRange();
  const curveClip = curves.value && allVideo.find(clip => clip.id === selectedVideo.value);
  const previousView = useRef<{ zoom: number; offset: number } | undefined>(undefined);
  function fit() {
    const area = scroll.current!;
    if (Math.abs(zoom - fitZoom) < 1e-6 && previousView.current) {
      const { zoom, offset } = previousView.current;
      previousView.current = undefined;
      setZoom(zoom);
      requestAnimationFrame(() => { scrollTime(area, offset); });
    } else {
      if (Math.abs(zoom - fitZoom) >= 1e-6) previousView.current = { zoom, offset: timeScroll(area) };
      setZoom(fitZoom);
      scrollTime(area, 0);
    }
  }
  const zoomTo = (value: number, mouse?: number, center?: number) => {
    const container = scroll.current!;
    const next = Math.max(0.001, Math.min(maxZoom, value));
    const w = container.clientWidth;
    const cursor = localFrame(tag, player.status.time * fps, fps) / fps * zoom - timeScroll(container);
    const x = mouse ?? (cursor >= 0 && cursor <= w ? cursor : w / 2);
    const offset =
      center === undefined
        ? ((timeScroll(container) + x) * next) / zoom - x
        : center * next - w / 2;
    setZoom(next);
    requestAnimationFrame(() => {
      scrollTime(container, offset);
    });
  };
  function rowSizes(): TrackRows | null {
    const root = tracksRef.current;
    if (!root) return null;
    const groups = ["subtitles", "videos", "audios"].map((name) =>
      root.querySelector<HTMLElement>(".lanes .track-group." + name),
    );
    if (groups.some((group) => !group)) return null;
    const sizes = groups.map((group) => group!.getBoundingClientRect().height) as TrackRows;
    if (!hasTopRows) {
      // Resizing video and audio while both top tracks are closed must not save a zero height.
      const share = trackRows?.[0] ?? 0.25;
      sizes[0] = (sizes[1] + sizes[2]) * share / (1 - share);
    }
    return sizes;
  }
  function measureSplitters() {
    const root = tracksRef.current;
    if (!root) return;
    const subtitle = root.querySelector<HTMLElement>(".lanes .track-group.subtitles");
    const video = root.querySelector<HTMLElement>(".lanes .track-group.videos");
    if (!subtitle || !video) return;
    const top = root.getBoundingClientRect().top;
    const values: [number, number] = [
      subtitle.getBoundingClientRect().bottom - top,
      video.getBoundingClientRect().bottom - top,
    ];
    setSplitTops((previous) =>
      previous &&
      Math.abs(previous[0] - values[0]) < 0.5 &&
      Math.abs(previous[1] - values[1]) < 0.5
        ? previous
        : values,
    );
  }
  useLayoutEffect(measureSplitters);
  const rowTemplate = trackRows
    ? "var(--ruler) " +
      (hasTopRows ? trackRows[0] + "fr " : "0px ") +
      trackRows[1] +
      "fr " +
      trackRows[2] +
      "fr"
    : undefined;
  return (
    <>
      {active && <PaneHeader name="timeline">
        <h2>
          <ListVideo />
          {t("timeline")}
        </h2>
        <div class="timeline-actions">
          {pluginView("editTools", <VideoTools />)}
          <BindingMenu />
          {!compactTools && <ClipboardTools video={allVideo} />}
          <MarkerTools />
          <TimelineCommands marks={marks} duration={playable} selected={range} root={tracksRef}
            clipboard={compactTools && <ClipboardTools video={allVideo} inline />}
            clips={track?.video ?? items}
            fit={fit} zoom={factor => zoomTo(zoom * factor)} deliver={deliver} />
          <div class="grow" />
          <div class="tool-group insert-tools">
            <TimelineDisplay />
            <button
              class="icon"
              title={t(track?.captions ? "hideCaptionTrack" : "showCaptionTrack")}
              aria-label={t("captionTrack")}
              aria-pressed={!!track?.captions}
              disabled={locked() || captionsLocked}
              onClick={() => toggleSpecialTrack("captions")}
            >
              <Captions />
            </button>
            <button
              class="icon toggle-narration"
              title={t(narration ? "hideNarrationTrack" : "showNarrationTrack")}
              aria-label={t(narration ? "hideNarrationTrack" : "showNarrationTrack")}
              aria-pressed={narration}
              disabled={locked() || voiceLocked}
              onClick={() => toggleSpecialTrack("narration")}
            >
              <AudioLines />
            </button>
            <button
              class="icon track-arm" hidden={!narration}
              aria-pressed={armed}
              aria-busy={armed && arming.value}
              disabled={!narration || voiceLocked || busy.value || phase.value !== "idle"}
              title={micTitle}
              aria-label={micTitle}
              onClick={() => void armVoice()}
            >
              <Mic />
            </button>
            {!narration && voiceLocked && <TrackLockButton kind="audio" lane={VOICE_LANE} />}
          </div>
          {active && !!track?.video?.length && !!track.settings?.proxy && track.settings.cacheMode !== "off"
            ? <DiskCacheButton tag={tag} auto={track.settings.cacheMode === "auto"} />
            : runtime.hardware && !!track?.video?.length && !!track.settings?.cacheMB && <CacheButton />}
          {tail > 0 && (
            <span
              role="status"
              class="tail-warning"
              title={t(track?.pictureEnd ? "audioTail" : "audioOnly") + " +" + time(tail, 2)}
            >
              <TriangleAlert />
              <span>{t(track?.pictureEnd ? "audioTail" : "audioOnly")}</span>+{time(tail, 2)}
            </span>
          )}
          <div class="tool-group zoom-tools">
            <button
              class="icon"
              title={t("fit")}
              aria-pressed={Math.abs(zoom - fitZoom) < 1e-6}
              onClick={() => runCommand("fitTimeline", fit)}
            >
              <Maximize2 />
            </button>
            <button
              class="icon zoom-selection"
              title={t("zoomSelection")}
              disabled={!range || range.end <= range.start}
              onClick={() =>
                range &&
                zoomTo(
                  (viewport * 0.82) / (range.end - range.start),
                  0,
                  (range.start + range.end) / 2,
                )
              }
            >
              <ScanSearch />
            </button>
            <button
              class="icon"
              data-zoom-step
              title={t("zoomOut")}
              disabled={zoom <= 0.001}
              onClick={() => runCommand("zoomOut", () => zoomTo(zoom / 2))}
            >
              <Minus />
            </button>
            <input
              type="range"
              min={-10}
              max={Math.log2(maxZoom)}
              title={t("zoomHint")}
              step="0.05"
              aria-label={t("zoom")}
              value={Math.log2(zoom)}
              style={{ "--level": 100 * (Math.log2(zoom) + 10) / (Math.log2(maxZoom) + 10) + "%" }}
              onInput={(e) => zoomTo(2 ** Number(e.currentTarget.value))}
            />
            <button
              class="icon"
              data-zoom-step
              title={t("zoomIn")}
              disabled={zoom >= maxZoom}
              onClick={() => runCommand("zoomIn", () => zoomTo(zoom * 2))}
            >
              <Plus />
            </button>
          </div>
        </div>
        <Monitor />
      </PaneHeader>}
      <div
        class="tracks"
        data-language={tag}
        data-active={active}
        inert={!active && locked()}
        onPointerDownCapture={e => { if (!focusLanguage(tag)) e.stopPropagation(); }}
        onFocusIn={e => { if (!focusLanguage(tag)) (e.target as HTMLElement).blur(); }}
        onDropCapture={e => { if (!focusLanguage(tag)) { e.preventDefault(); e.stopPropagation(); } }}
        data-layered={videoCount > 1}
        ref={tracksRef}
        onWheel={(e) => trackWheel(e, scroll.current!, zoom, zoomTo, setHeight)}
        style={{
          "--captions": captionRow ? captions.length : 0,
          "--voices": voices.length,
          "--audio-count": Math.max(1, audioCount),
          "--video-count": Math.max(1, videoCount),
          "--picture-share": videoCount > 1 && audioCount === 1 ? "2fr" : "1fr",
          "--label": labelWidth + "px",
          "--wave-scale": display.value.wave / 100,
          ...(rowTemplate ? { "--row-template": rowTemplate } : {}),
        }}
      >
        <div class="lanes">
          <RulerClock frames={frames} tag={tag} />
          <div class="track-group subtitles" onScroll={syncRows}>
            {captionRow &&
              captions.map((ids, i) => (
                <TrackHead class="track-label caption" data-track-hidden={!captionsShown} key={i}
                  data-track-kind="captions" data-track-locked={captionsLocked} title={t("dragCloseTrack")}
                  code={"C" + (i + 1)} data-active={selectedTrack.value === "C" + (i + 1)}
                  clips={track?.cues.filter((cue) => ids.includes(cue.lineId)).length ?? 0}
                  selectTrack={() => !captionsLocked && selectTrack("C" + (i + 1), "caption")}
                  trackName={<button class="track-name" disabled={captionsLocked}><span>{t("caption")}</span></button>}>
                  {i === 0 && <TrackLockButton kind="caption" />}
                  {i === 0 && captionEye()}
                </TrackHead>
              ))}
            {narration && <TrackLabel kind="audio" lane={VOICE_LANE} count={audioCount} clips={voices[0].length} />}
            {voices.slice(1).map((ids, i) => (
              <TrackHead class="track-label voice narration" key={"vo" + i} code="VO" clips={ids.length}
                data-active={selectedTrack.value === "VO"} selectTrack={() => !voiceLocked && selectTrack("VO", "audio", VOICE_LANE)}
                trackName={track?.voiceTrack?.name || t("narrationTrack")}
                data-track-kind="narration" data-track-locked={voiceLocked} title={t("dragCloseTrack")} />
            ))}
          </div>
          <div class="track-group videos" onScroll={syncRows}>
            <AddTrack kind="video" addTrack={addTrack} />
            {videos.map((i) => <Fragment key={i}>
              <TrackLabel kind="video" count={videoCount} lane={i} clips={pictureCounts[i]} />
              {curveClip && (curveClip.lane ?? 0) === i && <CurveHeader clip={curveClip} />}
            </Fragment>)}
          </div>
          <div class="track-group audios" onScroll={syncRows}>
            {audios.map((i) => (
              <TrackLabel kind="audio" key={i} count={audioCount} lane={i} clips={soundCounts[i]} />
            ))}
            <AddTrack kind="audio" addTrack={addTrack} />
          </div>
        </div>
        {labelSplitter}
        <TrackDrag />
        {active && <ClipDelete video={allVideo} />}
        <div class="scroll" ref={scroll} onScroll={pair ? syncViewport : undefined}>
          <div
            class="strip"
            style={{ width: width + "px", "--clip-viewport": viewport + "px" }}
            onPointerDownCapture={e => {
              if (!beginTrim(e, allVideo, zoom, player, lengthOf)) beginClipGesture(e, allVideo, zoom, player);
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || phase.value !== "idle") return;
              if ((e.target as Element).closest(".add-track-row, .track-format-strip-list")) return;
              const scissors = (e.target as Element).closest<HTMLButtonElement>(".playhead-split");
              if (!scissors && !(e.target as Element).closest(".ruler")) {
                if (!locked()) startMarquee(e, (hits, dragged) => commitMarquee(e, hits, dragged));
                return;
              }
              const el = e.currentTarget;
              const offset = scissors ? timeX(e.clientX, scissors.parentElement!.getBoundingClientRect()) : 0;
              player.togglePlayback(false);
              const edges = [
                ...[...(state.value?.script.markers ?? []), ...references]
                  .flatMap((marker) => {
                    const start = Math.round(markerTime(marker) * fps);
                    const length = typeof marker === "number" ? 1 : Math.round((marker.duration ?? 0) * fps);
                    return length > 1 ? [start, start + length] : [start];
                  })
                  .filter((frame) => frame <= frames)
                  .map((frame) => frame / fps),
                ...(track?.video ?? items).flatMap((clip) => [clip.start, clip.end]),
                ...(track?.originals ?? []).flatMap((clip) => [clip.start, clip.start + clipDuration(clip)]),
                ...(track?.clips ?? []).flatMap((clip) => [
                  ...(narration && clip.take ? [clip.start, clip.end] : []),
                  ...(captionsVisible ? [clip.captionStart, clip.captionEnd] : []),
                ]),
                ...(captionsVisible ? (track?.cues ?? []).flatMap((cue) => [cue.start, cue.end]) : []),
              ];
              const seek = (event: PointerEvent) => {
                const rect = el.getBoundingClientRect();
                const secondsPerPixel = duration / rect.width;
                const at = (timeX(event.clientX, rect) - offset) * secondsPerPixel;
                let frame = Math.round(at * fps);
                if (snapping.peek() && !event.altKey) {
                  let distance = 7 * secondsPerPixel;
                  for (const edge of edges) {
                    const delta = Math.abs(edge - at);
                    if (delta >= distance) continue;
                    frame = toFrame(edge, fps);
                    distance = delta;
                  }
                }
                seekAfterEdit(Math.min(frames, Math.max(0, frame)) / fps);
              };
              if (scissors) {
                // Keep capture on the strip even if the scissors disappear over a gap or cut.
                trackGesture(e, seek, () => {}, (_, dragged) => {
                  if (!dragged && scissors.isConnected) scissors.click();
                }, { waitForDrag: true });
              } else {
                seek(e);
                trackGesture(e, seek, () => {}, () => {});
              }
            }}
          >
            <Ruler duration={duration} viewport={viewport} width={width} references={references}
              band={<RangeBand marks={marks} duration={playable} scale={zoom} />} />
            <div class="track-group subtitles" onScroll={syncRows}>
              {captionRow &&
                captions.map((ids, i) => (
                  <div class="lane caption" data-track-hidden={!captionsShown} data-track-locked={captionsLocked} inert={captionsLocked} key={i}>
                    {captionsVisible && <Tracks
                      language={tag}
                      duration={duration}
                      ids={ids}
                      open={() => openPanel("script")}
                    />}
                  </div>
                ))}
              {voices.map((ids, i) => (
                <div key={"vo" + i} class="lane voice narration" data-track-locked={voiceLocked} inert={voiceLocked}>
                  <Tracks duration={duration} voice language={tag} ids={ids} open={() => openPanel("voice")} />
                  {Transitions && <Transitions language={tag} kind="voice" lane={VOICE_LANE} duration={duration} ids={ids} />}
                </div>
              ))}
            </div>
            <div class="track-group videos" onScroll={syncRows}>
              <AddTrack kind="video" addTrack={addTrack} />
              {videos.map((lane) => <Fragment key={lane}>
                <VideoTrack lane={lane} duration={duration} language={tag} />
                {curveClip && (curveClip.lane ?? 0) === lane && <CurveLane clip={curveClip} zoom={zoom} language={tag} />}
              </Fragment>)}
            </div>
            <div class="track-group audios" onScroll={syncRows}>
              {audios.map((lane) => (
                <OriginalTrack
                  language={tag}
                  key={lane}
                  lane={lane}
                  duration={duration}
                  clips={track?.originals.filter((c) => c.lane === lane) ?? []}
                />
              ))}
              <AddTrack kind="audio" addTrack={addTrack} placement="strip" />
            </div>
            <Playhead zoom={zoom} tag={tag} sequence={sequence} />
            <div class="snap-guide" hidden aria-hidden="true" />
            <div class="clip-marquee" hidden aria-hidden="true" />
            {blade.value && !locked() && <BladeGuide duration={duration} />}
          </div>
        </div>
        {splitTops && (
          <div class="track-splitter-layer">
            {hasTopRows && splitter(0, splitTops[0])}
            {splitter(1, splitTops[1])}
          </div>
        )}
      </div>
    </>
  );
}
