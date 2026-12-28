/** @jsxImportSource preact */
import { timeSign, timeX, timeScroll, scrollTime } from "./timeAxis";
import { shortcutTitle } from "./keymap";
import { DockCard } from "./Dock";
import { toFrame } from "../../src/narration/frames";
import { chapterStarts } from "../../src/narration/chapters";
import { audioTrackAt, VOICE_LANE } from "../../src/narration/lanes";
import { trackChannels } from "../../src/narration/audioModel";
import { TrackHead } from "./TrackHead";
import { useTrackLabels, useTrackRows, type TrackRows } from "./TrackRows";
import { trackWheel, useTrackHeights } from "./TrackWheel";
import { useLayoutEffect, useMemo, useEffect, useRef, useState } from "preact/hooks";
import { toChildArray, type ComponentChildren } from "preact";
import {
  NarrationWaveform,
  PreviewStage,
  useApplication,
  useCurrentFrame,
  usePlayerState,
  usePreviewSettings,
} from "@scenotion/ui";
import {
  Eye,
  EyeOff,
  Layers,
  Minus,
  Plus,
  Pause,
  Play,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
  Repeat,
  Square,
  SkipBack,
  SkipForward,
  Scan,
  Headphones,
  ListVideo,
} from "lucide-preact";
import type { Delivery, RenderJob } from "../../src/narration/delivery";
import type { Timeline } from "../../src/narration/timeline";
import { clipDuration, type VideoClip } from "../../src/narration/video";
import { editPoint, usePlaybackKeys } from "./usePlaybackKeys";
import { changeMarks, effectiveRange, type MarkCommand } from "./timelineRange";
import { runCommand } from "../plugins/extensions";
import { DeliveryHeader } from "./DeliveryLayout";
import { createZoom, useViewSize, ViewZoom } from "./ViewZoom";
import { RulerMarkers, RulerTicks } from "./TimelineTools";
import { t } from "../i18n/messages";
import { audioUrl, waveformUrl } from "../narration/api";
import { CutStill } from "./CutStill";
import { ClipLabel, clipTime } from "./ClipLabel";
import { runtime } from "../plugins/state";
import { state } from "../narration/studio";
import { timecode } from "./shared";
import { sourceName } from "./sequence";
import { dl } from "./DeliverySettings";

type Span = { start: number; end: number };
type Clip = Span & { clip: VideoClip };
type Props = {
  coverPreview?: boolean;
  track: Timeline;
  clips: Clip[];
  options: Delivery;
  change: (patch: Partial<Delivery>) => void;
  live?: RenderJob;
  duration: number;
};
const toggle = (lanes: number[], lane: number) =>
  lanes.includes(lane) ? lanes.filter((i) => i !== lane) : [...lanes, lane];

function Tracks({
  track,
  clips,
  options: o,
  change,
  live,
  duration,
  at,
  fps,
  seek,
  focus,
}: Props & { at: number; fps: number; seek: (time: number) => void; focus?: Clip }) {
  const script = state.value!.script;
  const project = script.project;
  const [selected, select] = useState("");
  const [zoom, setZoom] = useState(1);
  const [viewport, setViewport] = useState(0);
  const [left, setLeft] = useState(0);
  const heightKey = "scenotion.delivery.trackHeights." + project;
  const [compact, setCompact] = useState(() => localStorage.getItem(heightKey + ".compact") === "true");
  const rows = useRef<HTMLDivElement>(null);
  const setHeight = useTrackHeights(rows, heightKey + (compact ? ".compact" : ".normal"));
  const { labelWidth, labelSplitter } = useTrackLabels(
    rows,
    "scenotion.delivery.trackLabelWidth",
    Math.min(330, window.innerWidth * 0.127),
  );
  const pan = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const { trackRows, splitter } = useTrackRows("scenotion.delivery.trackRows", () => {
    const groups = rows.current?.querySelectorAll<HTMLElement>(".dl-group");
    if (groups?.length !== 3) return null;
    return Array.from(groups, (group) => group.getBoundingClientRect().height) as TrackRows;
  });
  const pct = (time: number) => Math.min(100, Math.max(0, (time / (duration || 1)) * 100)) + "%";
  const start = o.range?.start ?? 0;
  const end = o.range?.end ?? duration;
  const pendingOffset = useRef<number | null>(null);
  // Keep labels fixed while all three vertical scrollers share the ruler’s horizontal offset.
  function syncPan() {
    const offset = timeScroll(pan.current!);
    rows.current!.style.setProperty("--pan", -offset + "px");
    setLeft(Math.floor(offset / 512) * 512);
  }
  function zoomTo(value: number, mouse?: number) {
    const next = Math.min(20, Math.max(1, value));
    if (next === zoom) return;
    const view = pan.current!;
    const width = view.clientWidth;
    const cursor = (width * zoom * at) / (duration || 1) - timeScroll(view);
    const anchor = mouse ?? (cursor >= 0 && cursor <= width ? cursor : width / 2);
    pendingOffset.current = ((timeScroll(view) + anchor) * next) / zoom - anchor;
    setZoom(next);
  }
  useLayoutEffect(() => {
    const view = pan.current!;
    if (pendingOffset.current !== null) {
      scrollTime(view, pendingOffset.current);
      pendingOffset.current = null;
    }
    syncPan();
  }, [zoom]);
  const position = at / (duration || 1);
  const playhead = useRef(position);
  function follow() {
    const view = pan.current!;
    const x = view.scrollWidth * playhead.current;
    if (x < timeScroll(view) || x > timeScroll(view) + view.clientWidth)
      scrollTime(view, x - view.clientWidth / 2);
    syncPan();
  }
  useLayoutEffect(() => {
    playhead.current = position;
    follow();
  }, [position]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      setViewport(pan.current!.clientWidth);
      follow();
    });
    observer.observe(pan.current!);
    return () => observer.disconnect();
  }, []);
  function scrub(e: PointerEvent) {
    if (live || !ruler.current) return;
    const rect = ruler.current.getBoundingClientRect();
    seek(Math.round(((timeX(e.clientX, rect)) / rect.width) * duration * fps) / fps);
  }
  function segment(item: Span, name: string, wave?: ComponentChildren, active = false) {
    const length = clipTime(item.end - item.start, fps);
    return (
      <div
        class={"dl-segment" + (wave ? " has-preview" : "")}
        title={wave ? name + " · " + length : name}
        data-focus={active}
        style={{
          insetInlineStart: pct(item.start),
          insetInlineEnd: pct(duration - item.end),
          "--clip-start": pct(item.start).replace("%", "cqw"),
        }}
      >
        {wave}
        {wave ? <ClipLabel name={name} duration={length} /> : <span>{name}</span>}
      </div>
    );
  }
  function row(
    kind: string,
    code: string,
    name: string,
    off: boolean,
    flip: () => void,
    content: ComponentChildren,
    lane = 0,
  ) {
    const audio = kind === "audio";
    const channels = audio && trackChannels(audioTrackAt(script, lane), script.settings?.channels);
    const solo = o.solo === lane;
    const title = t(audio ? (off ? "unmuteTrack" : "muteTrack") : off ? "showTrack" : "hideTrack");
    const Icon = audio ? (off ? VolumeX : Volume2) : off ? EyeOff : Eye;
    return (
      <div class={"dl-lane dl-" + kind} data-off={off || (audio && o.solo !== undefined && !solo)}>
        <TrackHead class="dl-head track-label" code={code} clips={toChildArray(content).length}
          data-active={selected === code} selectTrack={() => select(code)}
          trackName={<button class="track-name" title={name}><span>{name}</span></button>}
          format={channels && <small class="dl-channels">{channels}.0</small>}>
          {audio && (
            <button
              class="icon dl-solo"
              aria-label={dl("solo") + " · " + name} data-tip={dl("solo") + " · " + name + "\n" + dl("local")}
              aria-pressed={solo}
              disabled={!!live}
              onClick={() =>
                change({
                  solo: solo ? undefined : lane,
                  muted: !solo && off ? toggle(o.muted, lane) : o.muted,
                })
              }
            >
              <Headphones />
            </button>
          )}
          <button
            class={audio ? "icon dl-mute" : "icon"}
            aria-label={title + " · " + name} data-tip={title + " · " + name + "\n" + dl("local")}
            aria-pressed={off}
            disabled={!!live}
            onClick={flip}
          >
            <Icon />
          </button>
        </TrackHead>
        <div class="dl-window">
          <div class="dl-bed">{content}</div>
        </div>
      </div>
    );
  }
  return (
    <DockCard name="timeline" class="card dl-tracks" aria-label={dl("tracks")}>
      <DeliveryHeader name="timeline">
        <div class="row">
          <h2>
            <ListVideo />
            {t("timeline")}
          </h2>
          <span class="divider" />
          <button
            class="icon"
            title={dl("compact")}
            aria-pressed={compact}
            onClick={() => {
              setCompact(!compact);
              localStorage.setItem(heightKey + ".compact", String(!compact));
            }}
          >
            <Layers />
          </button>
        </div>
        <div class="dl-range">
          <label>
            {dl("render")}
            <select
              disabled={!!live || !duration}
              name="range"
              value={o.range ? "range" : "whole"}
              onChange={(e) =>
                change({
                  range:
                    e.currentTarget.value === "whole"
                      ? undefined
                      : focus
                        ? { start: focus.start, end: focus.end }
                        : { start: 0, end: duration },
                })
              }
            >
              <option value="whole">{dl("whole")}</option>
              <option value="range">{dl("range")}</option>
            </select>
          </label>
          <button class="icon" title={dl("fit")} onClick={() => zoomTo(1)}>
            <Scan />
          </button>
          <button
            class="icon"
            title={dl("outZoom")}
            disabled={zoom === 1}
            onClick={() => zoomTo(zoom / 2)}
          >
            <Minus />
          </button>
          <input
            type="range"
            min="1"
            max="20"
            step="any"
            value={zoom}
            aria-label={dl("zoom")}
            title={t("zoomHint")}
            onInput={(e) => zoomTo(e.currentTarget.valueAsNumber)}
          />
          <button
            class="icon"
            title={dl("inZoom")}
            disabled={zoom === 20}
            onClick={() => zoomTo(zoom * 2)}
          >
            <Plus />
          </button>
        </div>
      </DeliveryHeader>
      <div class="dl-scroll" onWheel={(e) => trackWheel(e, pan.current!, zoom, zoomTo, setHeight)}>
        <div
          class="dl-rows"
          ref={rows}
          data-compact={compact}
          data-narration={track.narration}
          style={{
            "--zoom": zoom,
            "--clip-viewport": viewport + "px",
            "--label": labelWidth + "px",
            "--title-size": trackRows && trackRows[0] + "fr",
            "--picture-size": trackRows && trackRows[1] + "fr",
            "--sound-size": trackRows && trackRows[2] + "fr",
          }}
        >
          {labelSplitter}
          <div class="dl-lane dl-scale">
            <b>{timecode(Math.round(at * fps), fps)}</b>
            <div class="dl-window">
              <div
                class="dl-bed ruler"
                ref={ruler}
                onPointerDown={(e) => {
                  if (e.button === 0 && !live) {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    scrub(e);
                  }
                }}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e);
                }}
              >
                <RulerTicks
                  duration={duration}
                  width={viewport * zoom}
                  viewport={viewport}
                  left={left}
                />
                <RulerMarkers duration={duration} onSeek={seek} disabled={!!live} />
                {o.range && (
                  <div class="dl-bounds" style={{ insetInlineStart: pct(start), insetInlineEnd: pct(duration - end) }} />
                )}
              </div>
            </div>
          </div>
          <div class="dl-group dl-titles">
            {row(
              "captions",
              "C1",
              t("caption"),
              !o.captions,
              () => change({ captions: !o.captions }),
              track.cues.map((c) => segment(c, c.text)),
            )}
            {track.narration && row(
              "audio",
              "VO",
              track.voiceTrack?.name || t("narrationTrack"),
              o.muted.includes(VOICE_LANE),
              () => change({
                muted: toggle(o.muted, VOICE_LANE),
                solo: o.solo === VOICE_LANE ? undefined : o.solo,
              }),
              track.clips.map((c) => c.take && segment(
                c,
                c.text || c.take.file.split("/").pop() || c.id,
                <NarrationWaveform
                  url={audioUrl({ project, locale: track.locale, lineId: c.id, takeId: c.take.id })}
                  start={c.take.trimStart}
                  end={c.take.trimEnd}
                  gain={c.take.gainDb}
                />,
              )),
              VOICE_LANE,
            )}
          </div>
          {splitter(0)}
          <div class="dl-group dl-picture">
            {Array.from({ length: track.videoCount }, (_, i) => track.videoCount - 1 - i).map(
              (lane) =>
                row(
                  "video",
                  "V" + (lane + 1),
                  script.videoTracks?.[lane]?.name || t("video") + " " + (lane + 1),
                  o.hidden.includes(lane),
                  () => change({ hidden: toggle(o.hidden, lane) }),
                  clips
                    .filter((i) => (i.clip.lane ?? 0) === lane)
                    .map((i) => {
                      return segment(
                        i,
                        sourceName(i.clip, track.locale),
                        <CutStill key={i.clip.id} clip={i.clip} language={track.locale} filmstrip />,
                        focus === i,
                      );
                    }),
                ),
            )}
          </div>
          {splitter(1)}
          <div class="dl-group dl-sounds">
            {Array.from({ length: track.audioCount }, (_, lane) =>
              row(
                "audio",
                "A" + (lane + 1),
                track.audioTracks?.[lane]?.name || t("audio") + " " + (lane + 1),
                o.muted.includes(lane),
                () =>
                  change({
                    muted: toggle(o.muted, lane),
                    solo: o.solo === lane ? undefined : o.solo,
                  }),
                track.originals
                    .filter((c) => (c.lane ?? 0) === lane)
                    .map((c) =>
                      segment(
                        { start: c.start, end: c.start + clipDuration(c) },
                        sourceName(c.source),
                        <NarrationWaveform
                          url={waveformUrl(project, c.source, c.stream ?? 0)}
                          format="peaks"
                          start={c.in}
                          end={c.out}
                          gain={c.gainDb}
                        />,
                      ),
                    ),
                lane,
              ),
            )}
          </div>
          <div class="dl-pan" ref={pan} onScroll={syncPan}>
            <div />
          </div>
          <div class="dl-cursor">
            <div>
              <i style={{ insetInlineStart: pct(at) }} />
            </div>
          </div>
        </div>
      </div>
    </DockCard>
  );
}

export function DeliveryViewer(props: Props) {
  const StageView = runtime.grading?.stage() ?? PreviewStage;
  const { track, clips, duration, live, options: o, change } = props;
  const { player, project } = useApplication();
  const { paused, muted, volume, loop } = usePlayerState();
  const { fps } = usePreviewSettings();
  const frame = useCurrentFrame();
  const at = live ? live.time : frame / fps;
  const rate = live ? o.fps : fps;
  const clock = (time: number) => timecode(Math.round(time * rate), rate);
  const script = state.value!.script;
  const titles = useMemo(() => {
    const starts = runtime.storyboard ? chapterStarts(script, "storyboard") : [];
    return new Map(starts.map(({ time, title }) => [Math.round(time * 1000), title]));
  }, [script.storyboard, runtime.storyboard]);
  const strip = useRef<HTMLDivElement>(null);
  const [selected, select] = useState("");
  const [reverse, setReverse] = useState(false);
  const [zoom] = useState(createZoom);
  const view = useViewSize(zoom);
  const start = o.range?.start ?? 0;
  const end = o.range?.end ?? duration;
  const last = Math.max(0, toFrame(duration, fps) - 1);
  const focus = live?.clipId
    ? clips.find((i) => i.clip.id === live.clipId)
    : clips
        .filter(
          (i) => at >= i.start - 1e-6 && at < i.end - 1e-6 && !o.hidden.includes(i.clip.lane ?? 0),
        )
        .sort(
          (a, b) =>
            Number(b.clip.id === selected) - Number(a.clip.id === selected) ||
            (b.clip.lane ?? 0) - (a.clip.lane ?? 0),
        )[0];
  const initialLoop = useRef(loop);
  useEffect(() => () => player.toggleLoop(initialLoop.current), []);
  function seek(seconds: number, id = "") {
    if (live) return;
    select(id);
    setReverse(false);
    player.togglePlayback(false);
    player.requestSeek(Math.max(0, Math.min(last, toFrame(seconds, fps))));
  }
  function mark(command: MarkCommand) {
    if (!duration || live) return;
    const marks = changeMarks(o.range ?? {}, command, player.onFrameChanged.current, fps, duration);
    change({ range: effectiveRange(marks, duration) });
  }
  function play() {
    setReverse(false);
    player.togglePlayback();
    if (paused && (at >= end - 1e-6 || at < start)) player.requestSeek(Math.round(start * fps));
  }
  function jump(forward: boolean) {
    const visible = clips.filter((i) => !o.hidden.includes(i.clip.lane ?? 0));
    seek(editPoint(track, visible, player.onFrameChanged.current, last, fps, forward) / fps);
  }
  useEffect(() => {
    if (live || props.coverPreview) {
      setReverse(false);
      return;
    }
    if (!reverse) return;
    const timer = window.setInterval(() => {
      const previous = player.onFrameChanged.current - 1;
      if (previous >= Math.round(start * fps)) player.requestSeek(previous);
      else if (loop) player.requestSeek(Math.max(0, Math.ceil(end * fps) - 1));
      else setReverse(false);
    }, 1000 / fps);
    return () => clearInterval(timer);
  }, [reverse, !!live, props.coverPreview, fps, start, end, loop]);
  useEffect(() => {
    if (!live && !paused && o.range && at >= end - 1e-6) {
      if (loop) player.requestSeek(Math.round(start * fps));
      else seek(end - 1 / fps);
    }
  }, [frame, paused, loop, !!live, start, end]);
  usePlaybackKeys({
    disabled: !!live || !!props.coverPreview,
    last,
    jump,
    play,
    rangeCommands: {
      markIn: () => mark("markIn"), markOut: () => mark("markOut"),
      clearIn: () => mark("clearIn"), clearOut: () => mark("clearOut"), clearRange: () => mark("clearRange"),
      gotoIn: () => seek(start), gotoOut: () => seek((toFrame(end, fps) - 1) / fps),
      markClip: () => { if (focus) change({ range: { start: focus.start, end: focus.end } }); },
    },
    seek: (frame) => seek(frame / fps),
    shuttle(back) {
      setReverse(back);
      player.togglePlayback(!back);
      if (back && at <= start) player.requestSeek(Math.max(0, Math.ceil(end * fps) - 1));
      if (!back && at >= end) player.requestSeek(Math.round(start * fps));
    },
    stop() {
      setReverse(false);
      player.togglePlayback(false);
    },
  });
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [focus?.clip.id]);
  return (
    <>
      <DockCard name="preview" class="card preview dl-monitor" style={props.coverPreview ? { display: "none" } : undefined}>
        <DeliveryHeader name="preview">
          <div class="row viewer-scale">
            <ViewZoom zoom={zoom} />
          </div>
          <strong class="viewer-title" title={state.value?.library?.name ?? project.name}>
            {state.value?.library?.name ?? project.name}
          </strong>
          <span>{live ? Math.floor(live.progress * 100) + "%" : rate + " fps"}</span>
        </DeliveryHeader>
        <div class="dl-time">
          <button class="dl-in" disabled={!!live} title={shortcutTitle(dl("in"), "markIn")}
            onClick={() => runCommand("markIn", () => mark("markIn"))}>
            {dl("in")} <b>{timecode(toFrame(start, rate), rate)}</b>
          </button>
          <button class="dl-out" disabled={!!live} title={shortcutTitle(dl("out"), "markOut")}
            onClick={() => runCommand("markOut", () => mark("markOut"))}>
            {dl("out")} <b>{timecode(Math.max(0, toFrame(end, rate) - 1), rate)}</b>
          </button>
          <span>
            {dl("duration")} <b>{timecode(toFrame(end, rate) - toFrame(start, rate), rate)}</b>
          </span>
        </div>
        <div class="stage" ref={view.ref} data-view-scale={view.selected} style={view.style}>
          <StageView className="screen" />
          {live?.preview && <img class="screen dl-live" alt={dl("live")} src={live.preview} />}
        </div>
        <input
          class="preview-seek"
          style={{ "--progress": Math.min(100, (100 * at) / (duration || 1)) + "%" }}
          type="range"
          min={0}
          max={duration}
          step="any"
          value={at}
          aria-label={t("seekPreview")}
          disabled={!!live}
          onInput={(e) => seek(e.currentTarget.valueAsNumber)}
        />
        <div class="dl-transport">
          <div class="row">
            <span class="clock">{clock(at)}</span>
            <button
              class="icon"
              title={t(muted ? "audioOn" : "audioOff")}
              onClick={() => player.toggleAudio()}
            >
              {muted || !volume ? <VolumeX /> : <Volume2 />}
            </button>
            <input
              type="range"
              aria-label={t("monitorVolume")}
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onInput={(e) => {
                player.toggleAudio(true);
                player.setAudioVolume(e.currentTarget.valueAsNumber);
              }}
            />
          </div>
          <fieldset disabled={!!live}>
            <button class="icon" title={dl("previousCut")} onClick={() => jump(false)}>
              <SkipBack class="flow-icon" />
            </button>
            <button
              class="icon"
              title={dl("reverse")}
              aria-pressed={reverse}
              onClick={() => {
                player.togglePlayback(false);
                setReverse(!reverse);
              }}
            >
              <Play class="dl-reverse flow-icon" fill="currentColor" />
            </button>
            <button class="icon" title={dl("stop")} onClick={() => seek(at)}>
              <Square fill="currentColor" />
            </button>
            <button
              class="icon play"
              title={t(paused ? "play" : "pause")}
              aria-pressed={!paused}
              onClick={play}
            >
              {paused ? <Play class="flow-icon" fill="currentColor" /> : <Pause fill="currentColor" />}
            </button>
            <button class="icon" title={dl("nextCut")} onClick={() => jump(true)}>
              <SkipForward class="flow-icon" />
            </button>
            <button
              class="icon"
              title={dl("loop")}
              aria-pressed={loop}
              onClick={() => player.toggleLoop()}
            >
              <Repeat />
            </button>
          </fieldset>
          <fieldset disabled={!!live}>
            <button
              class="icon dl-step"
              title={t("previous")}
              onClick={() => seek((frame - 1) / fps)}
            >
              <StepBack class="flow-icon" />
            </button>
            <button class="icon dl-step" title={t("next")} onClick={() => seek((frame + 1) / fps)}>
              <StepForward class="flow-icon" />
            </button>
          </fieldset>
        </div>
      </DockCard>
      <DockCard name="strip" class="card dl-strip" aria-label={dl("strip")}>
        <DeliveryHeader name="strip">
          <h2>{dl("clips")}</h2>
        </DeliveryHeader>
        <div
          class="dl-film"
          ref={strip}
          onWheel={(e) => {
            if (!e.deltaX) e.currentTarget.scrollLeft += timeSign() * e.deltaY;
          }}
        >
          {clips.map((i, n) => {
            const source = sourceName(i.clip, track.locale);
            const lane = i.clip.lane ?? 0;
            const name = !lane && !i.clip.graphic ? titles.get(Math.round(i.start * 1000)) ?? source : source;
            return (
              <button
                key={i.clip.id}
                aria-current={i === focus}
                data-off={o.hidden.includes(lane)}
                title={(name === source ? name : name + " · " + source) + " · " + clock(i.start) + " – " + clock(i.end)}
                disabled={!!live}
                onClick={() => seek(i.start, i.clip.id)}
              >
                <small>
                  <b>{String(n + 1).padStart(2, "0")}</b>
                  {clock(i.start)}
                  <span>V{lane + 1}</span>
                </small>
                <CutStill clip={i.clip} language={track.locale} />
                <span>{name}</span>
              </button>
            );
          })}
          {!clips.length && <small>{dl("noClips")}</small>}
        </div>
      </DockCard>
      <Tracks {...props} at={at} fps={rate} seek={seek} focus={focus} />
    </>
  );
}
