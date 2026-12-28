/** @jsxImportSource preact */
import { timeX, dragTime } from "./timeAxis";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { computed } from "@preact/signals";
import { useApplication } from "@scenotion/ui";
import {
  BetweenHorizontalStart, Film, Group, Link2, Magnet, MousePointer2, Scissors, SplitSquareHorizontal, Trash2, Ungroup, Unlink, VolumeX,
} from "lucide-preact";
import {
  minLength, clipDuration, resizeVideo, type VideoClip, type Original,
} from "../../src/narration/video";
import { t } from "../i18n/messages";
import { groupClips } from "../../src/narration/clipSelection";
import { independent, temporarySolo } from "../narration/compare";
import { waveformUrl } from "../narration/api";
import { action, edit, error, locale, state, trackLocked } from "../narration/studio";
import { runCommand } from "../plugins/extensions";
import { runtime } from "../plugins/state";
import { streamName } from "./Audio";
import { isPicked, pick, selection } from "./Binding";
import { ClipLabel, clipTime } from "./ClipLabel";
import { ClipWaveform } from "./ClipWaveform";
import { clipClock } from "./curveEdit";
import { CutStill } from "./CutStill";
import { splitSound, toggleSnapping, useEditing } from "./editCommands";
import { ariaKeys, shortcutTitle } from "./keymap";
import { sourceName, useSequence } from "./sequence";
import {
  activeAudioLane, activeVideoLane, blade, boxSelection, editTool, locked, openPanel, panel,
  pictureSelection, selectedAudio, selectedVideo, snapping, time, timecode,
} from "./shared";
import { display } from "./TimelineDisplay";
import { trackGesture } from "./TrackGesture";

function bladePoint(
  event: Pick<PointerEvent, "clientX" | "altKey">,
  clip: HTMLElement,
  duration: number,
  fps: number,
  head: number,
) {
  const lane = clip.parentElement!.getBoundingClientRect();
  const secondsPerPixel = duration / lane.width;
  const at = (timeX(event.clientX, lane)) * secondsPerPixel;
  const start = Number(clip.dataset.start);
  const end = Number(clip.dataset.end);
  const inside = (s: number) => s - start >= minLength && end - s >= minLength;
  const snapped =
    snapping.value && !event.altKey && inside(head) && Math.abs(at - head) <= 8 * secondsPerPixel;
  const cut = snapped ? head : Math.round(at * fps) / fps;
  return { cut, snapped, valid: inside(cut) };
}

export function BladeGuide({ duration }: { duration: number }) {
  const { player } = useApplication();
  const guide = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = guide.current!;
    const strip = el.parentElement!;
    let clip: HTMLElement | null = null;
    let clientX = 0;
    let altKey = false;
    function draw() {
      if (!clip || !clip.isConnected || locked()) return hide();
      const { fps, time } = player.status;
      const point = bladePoint({ clientX, altKey }, clip, duration, fps, time);
      el.hidden = false;
      el.dataset.snapped = String(point.snapped);
      el.dataset.valid = String(point.valid);
      el.style.insetInlineStart = (100 * point.cut) / duration + "%";
      el.textContent = timecode(Math.round(point.cut * fps), fps);
    }
    function move(event: PointerEvent) {
      clip = (event.target as HTMLElement).closest<HTMLElement>(".film, .originals .segment");
      clientX = event.clientX;
      altKey = event.altKey;
      draw();
    }
    function modifier(event: KeyboardEvent) {
      altKey = event.altKey;
      if (clip) draw();
    }
    function hide() {
      clip = null;
      el.hidden = true;
    }
    const unsubscribe = player.onFrameChanged.subscribe(draw);
    window.addEventListener("keydown", modifier);
    window.addEventListener("keyup", modifier);
    window.addEventListener("blur", hide);
    strip.parentElement!.addEventListener("scroll", hide);
    strip.addEventListener("pointermove", move);
    strip.addEventListener("pointerleave", hide);
    strip.addEventListener("scroll", hide, true);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", modifier);
      window.removeEventListener("keyup", modifier);
      window.removeEventListener("blur", hide);
      strip.parentElement?.removeEventListener("scroll", hide);
      strip.removeEventListener("pointermove", move);
      strip.removeEventListener("pointerleave", hide);
      strip.removeEventListener("scroll", hide, true);
    };
  }, [player, duration]);
  return <div class="blade-guide" ref={guide} hidden aria-hidden="true" />;
}

function LinkTool() {
  const { allVideo, originals } = useSequence();
  const keys = boxSelection.value;
  const pictures = allVideo.filter((c) => keys.has("video:" + c.id));
  const picked = originals.filter((c) => keys.has("original:" + c.id)).map((c) => c.id);
  const picture = pictures.length === 1 && keys.size === picked.length + 1 ? pictures[0] : undefined;
  const id = keys.size ? picture?.id : pictureSelection();
  const linked = !!id && originals.some((c) => c.videoId === id);
  const linking = picked.length > 0;
  const label = t(linking || !linked ? "linkAV" : "unlinkAV");
  return (
    <button
      class="icon link-av"
      data-tip={
        label +
        "\n" +
        t(linked && !linking ? "linkedAV" : "linkAVHint") +
        (linked ? "" : " " + t("independentAudio"))
      }
      aria-label={label}
      disabled={locked() || !id || (!linking && !linked)}
      aria-pressed={linked && !linking}
      onClick={() =>
        void action(async () => {
          await edit((script) => {
            script.video ??= allVideo;
            for (const sound of script.originals ?? []) {
              if (linking && picked.includes(sound.id)) sound.videoId = id;
              if (!linking && sound.videoId === id) delete sound.videoId;
            }
          });
          if (picture) {
            activeVideoLane.value = picture.lane ?? 0;
            selectedVideo.value = picture.id;
            openPanel("video");
          }
          selection.value = {};
        })
      }
    >
      {linked || linking ? <Link2 /> : <Unlink />}
    </button>
  );
}

function GroupTool() {
  const keys = boxSelection.value;
  const picked = keys.size ? keys : new Set(selectedAudio.value ? ["original:" + selectedAudio.value]
    : selectedVideo.value ? ["video:" + selectedVideo.value] : []);
  const group = state.value?.script.clipGroups?.find(row => row.some(key => picked.has(key)));
  const remove = !!group && [...picked].every(key => group.includes(key));
  const label = t(remove ? "compareUngroup" : "compareGroup");
  return <button class="icon group-clips" aria-pressed={remove} aria-label={label}
    data-tip={label + "\n" + t("compareGroupHint")}
    disabled={locked() || !remove && (picked.size < 2 || [...picked].some(k => !/^(video|original):/.test(k)))}
    onClick={() => void action(async () => {
      await edit(script => groupClips(script, picked, remove));
      boxSelection.value = new Set();
    })}>{remove ? <Ungroup /> : <Group />}</button>;
}

const groupState = computed(() => {
  const result = new Map<string, string>();
  for (const group of state.value?.script.clipGroups ?? []) {
    const on = !independent.value && group.some(id => boxSelection.value.has(id) ||
      id === "video:" + pictureSelection() || id === "original:" + selectedAudio.value);
    for (const key of group) result.set(key, on ? "selected" : "linked");
  }
  return result;
});

export function VideoTools() {
  const { player } = useApplication();
  const { cut, discard } = useEditing();
  const clip = ((panel.value === "video" || panel.value === "effects") && selectedVideo.value) ||
    (panel.value === "original" && selectedAudio.value);
  return (
    <div class="tool-group edit-tools">
      <button
        class="icon"
        title={shortcutTitle(t("pointerTool"), "select")}
        aria-pressed={editTool.value === "select"}
        onClick={() => runCommand("select", () => { editTool.value = "select"; })}
      >
        <MousePointer2 />
      </button>
      <button
        class="icon trim-tool" aria-label={t("trimTool")}
        title={shortcutTitle(t("trimTool"), "trim") + " · " + t("trimToolHint")}
        aria-pressed={editTool.value === "trim"} disabled={locked()}
        onClick={() => runCommand("trim", () => {
          player.togglePlayback(false);
          editTool.value = editTool.value === "trim" ? "select" : "trim";
        })}
      >
        <BetweenHorizontalStart style={{ transform: "rotate(90deg)" }} />
      </button>
      <button
        class="icon"
        title={shortcutTitle(t("blade"), "blade") + " · " + t("bladeHint")}
        aria-label={t("blade")}
        aria-keyshortcuts={ariaKeys("blade")}
        aria-pressed={blade.value}
        disabled={locked()}
        onClick={() => runCommand("blade", () => {
          player.togglePlayback(false);
          editTool.value = blade.value ? "select" : "blade";
        })}
      >
        <Scissors />
      </button>
      <button
        class="icon"
        aria-label={t("snapping")}
        aria-keyshortcuts={ariaKeys("snap")}
        title={shortcutTitle(t("snapping"), "snap") + " · " + t("snapHint")}
        aria-pressed={snapping.value}
        onClick={() => runCommand("snap", toggleSnapping)}
      >
        <Magnet />
      </button>
      {clip && !boxSelection.value.size && <button class="icon split-clip" disabled={locked()}
        aria-label={t("split")} title={shortcutTitle(t("split"), "split")} onClick={() => runCommand("split", cut)}>
        <SplitSquareHorizontal />
      </button>}
      {(!!clip || panel.value === "transition" || !!boxSelection.value.size) && <button class="icon remove-clip"
        disabled={locked()} aria-label={t("removeSelected")} title={shortcutTitle(t("removeSelected"), "remove")}
        onClick={() => runCommand("remove", () => discard())}><Trash2 /></button>}
      <LinkTool />
      <GroupTool />
    </div>
  );
}

function pointerDrag(
  e: PointerEvent,
  draw: (dx: number) => void,
  finish: (dx: number, event: PointerEvent) => void,
) {
  e.preventDefault();
  e.stopPropagation();
  if (locked() || e.button !== 0) return;
  const handle = e.currentTarget as HTMLElement;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const area = handle.closest(".scroll")!;
  const startX = dragTime(e.clientX, area);
  const distance = (event: PointerEvent) => dragTime(event.clientX, area) - startX;
  trackGesture(e, event => draw(distance(event)), cancelled => {
    if (cancelled) finish(0, e);
  }, event => finish(distance(event), event));
}

export function VideoTrack({ duration, lane, language }: { duration: number; lane: number; language: string }) {
  const Transitions = runtime.effects?.Lane;
  const { player } = useApplication();
  const {
    video,
    items,
    sourceClock,
    outputClock,
    select,
    lengthOf,
    update,
    split,
  } = useSequence(lane, language);
  const track = state.value?.tracks[language];
  const end = track?.pictureEnd ?? 0;
  const linkedPictures = new Set(track?.originals.map((a) => a.videoId));
  const showSelection = language === locale.value || !independent.value;
  const [draft, setDraft] = useState<VideoClip | null>(null);
  const audioEnd = track?.audioEnd ?? 0;
  const pct = (seconds: number) => (100 * seconds) / duration + "%";
  function trim(e: PointerEvent, clip: VideoClip, edge: "in" | "out") {
    const el = (e.currentTarget as HTMLElement).closest(".video-track")!;
    const scale = duration / el.clientWidth;
    const resize = (dx: number) => {
      const item = items.find((i) => i.clip.id === clip.id)!;
      const at = edge === "in" ? item.start : item.end;
      const delta = sourceClock(at + dx * scale) - sourceClock(at);
      const changed = resizeVideo(
        clip,
        edge === "out" && e.shiftKey && !temporarySolo.peek() ? "stretch" : edge,
        edge === "in" ? Math.max(-(clip.gap ?? 0), delta) : delta,
        lengthOf(clip.source),
      );
      if (edge === "in")
        changed.gap = Math.max(0, (clip.gap ?? 0) + (changed.in - clip.in) / clip.speed);
      return changed;
    };
    player.togglePlayback(false);
    pointerDrag(
      e,
      (dx) => setDraft(resize(dx)),
      (dx, ev) => {
        setDraft(null);
        if (ev === e) return;
        if (Math.abs(dx) >= 2) update(resize(dx));
        else select(clip.id);
      },
    );
  }
  function cut(e: PointerEvent) {
    e.stopPropagation();
    if (!blade.value || e.button !== 0 || locked()) return;
    player.togglePlayback(false);
    const point = bladePoint(e, e.currentTarget as HTMLElement, duration, player.status.fps, player.status.time);
    if (point.valid) split(point.cut);
    else error.value = t("bladeEdge");
  }
  let cursor = 0;
  return (
    <div
      class="lane video video-track"
      data-video-lane={lane}
      data-track-locked={trackLocked("video", lane)}
      inert={trackLocked("video", lane)}
    >
      {!video.length && <span class="drop-hint">{t("dropVideo")}</span>}
      {video.map((original, index) => {
        const clip = draft?.id === original.id ? draft : original;
        cursor += clip.gap ?? 0;
        const item = items[index];
        const start = draft ? cursor : item.start;
        const width = draft ? clipDuration(clip) : item.end - item.start;
        cursor += width;
        const name = sourceName(item.clip, language);
        const length = clipTime(width, player.status.fps);
        const clock = clipClock(clip, start, start + width, player.status.fps, sourceClock, outputClock);
        const markers = new Set(
          Object.values(clip.keys ?? {}).flatMap((keys) => keys.map((k) => k.time)),
        );
        return (
          <div
            role="button"
            tabIndex={0}
            key={clip.id}
            class="film"
            data-start={start}
            data-end={start + width}
            data-clip-key={"video:" + clip.id}
            data-box-selected={showSelection && boxSelection.value.has("video:" + clip.id) || undefined}
            data-clip-group={groupState.value.get("video:" + clip.id)}
            aria-pressed={showSelection && (boxSelection.value.has("video:" + clip.id) || clip.id === pictureSelection())}
            style={{ insetInlineStart: pct(start), width: pct(width) }}
            title={
              name + " · " + length + " · " + clip.speed.toFixed(2) + "× · " + t(editTool.value === "trim" ? "trimToolHint" : "moveClip")
            }
            onPointerDown={cut}
            onKeyDown={(e) => {
              if (e.key === "Enter") select(clip.id);
            }}
          >
            {display.value.filmstrip && <CutStill clip={item.clip} language={language} filmstrip />}
            <ClipLabel name={clip.speed === 1 ? name : name + " · " + Number(clip.speed.toFixed(2)) + "×"} duration={length}>
              {linkedPictures.has(clip.id) ? <Link2 /> : <Film />}
            </ClipLabel>
            {[...markers]
              .filter((s) => s >= clip.in && s <= clip.out)
              .map((s) => (
                <b
                  key={s}
                  class="key-mark"
                  style={{
                    insetInlineStart: (100 * (clock.toOutput(s) - start)) / width + "%",
                  }}
                />
              ))}
            {(["in", "out"] as const).map((edge) => (
              <i
                key={edge}
                class={"edge " + edge}
                title={editTool.value === "trim" ? t("trim_roll") : t(edge === "in" ? "trimStart" : "stretchHint")}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => trim(e, clip, edge)}
              />
            ))}
          </div>
        );
      })}
      {Transitions && !draft && <Transitions language={language} kind="video" lane={lane} duration={duration} />}
      {lane === 0 && audioEnd > end + 0.001 && (
        <div
          class="tail"
          title={t(end ? "audioTail" : "audioOnly")}
          style={{ insetInlineStart: pct(end), width: pct(audioEnd - end) }}
        >
          {!!end && <span>{t("freeze")}</span>}
        </div>
      )}
    </div>
  );
}

export function OriginalTrack({
  language,
  duration,
  lane,
  clips,
}: {
  language: string;
  duration: number;
  lane: number;
  clips: Original[];
}) {
  const { player } = useApplication();
  const { originals, changeAudio, lengthOf } = useSequence(undefined, language);
  const project = state.value?.script.project;
  const [waveTrim, setWaveTrim] = useState<Original | null>(null);
  const showSelection = language === locale.value || !independent.value;
  const Transitions = runtime.effects?.Lane;
  const pct = (n: number) => (100 * n) / duration + "%";
  function selectSound(c: Original) {
    const part = { kind: "original" as const, id: c.id };
    player.togglePlayback(false);
    activeAudioLane.value = lane;
    selectedAudio.value = c.id;
    pick(part);
    openPanel("original");
    player.requestSeek(Math.round(c.start * player.status.fps));
  }
  function drag(e: PointerEvent, c: Original, edge?: "in" | "out") {
    e.stopPropagation();
    if (e.button !== 0 || locked()) return;
    const node = (e.currentTarget as HTMLElement).closest<HTMLElement>(".segment")!;
    const ratio = duration / node.parentElement!.clientWidth;
    const part = { kind: "original" as const, id: c.id };
    player.togglePlayback(false);
    if (!edge) {
      if (!blade.value) return;
      const point = bladePoint(e, node, duration, player.status.fps, player.status.time);
      if (point.valid) splitSound(originals, changeAudio, c.id, point.cut);
      else error.value = t("bladeEdge");
      return;
    }
    const next = (dx: number) => {
      const changed = resizeVideo(
        c,
        edge,
        edge === "in" ? Math.max(-c.start, dx * ratio) : dx * ratio,
        lengthOf(c.source, true, c.stream),
      );
      return { ...c, ...changed, start: Math.max(0, c.start + (changed.in - c.in) / c.speed) };
    };
    const draw = (dx: number) => {
      const clip = next(dx);
      node.style.insetInlineStart = pct(clip.start);
      node.style.width = pct(clipDuration(clip));
      setWaveTrim(dx ? clip : null);
    };
    pointerDrag(e, draw, (dx, ev) => {
      draw(0);
      if (e === ev) return;
      if (Math.abs(dx) < 3) return selectSound(c);
      activeAudioLane.value = lane;
      selectedAudio.value = c.id;
      pick(part);
      openPanel("original");
      changeAudio(originals.map((a) => (a.id === c.id ? next(dx) : a)));
    });
  }
  return (
    <div
      class="lane voice originals"
      data-audio-lane={lane}
      data-track-locked={trackLocked("audio", lane)}
      inert={trackLocked("audio", lane)}
    >
      {Transitions && !waveTrim && <Transitions language={language} kind="audio" lane={lane} duration={duration} />}
      {clips.map((c) => {
        const part = { kind: "original" as const, id: c.id };
        const name = streamName(c) || sourceName(c.source);
        const trim = waveTrim?.id === c.id ? waveTrim : c;
        const length = clipTime(clipDuration(trim), player.status.fps);
        return (
          <button
            key={c.id}
            class={"segment" + (c.muted ? " muted" : "")}
            data-start={c.start}
            data-end={c.start + clipDuration(c)}
            disabled={locked()}
            title={name + " · " + length + " · " + time(c.start, 2) + " · " + t("linkHint")}
            data-clip-key={"original:" + c.id}
            data-box-selected={showSelection && boxSelection.value.has("original:" + c.id) || undefined}
            data-clip-group={groupState.value.get("original:" + c.id)}
            aria-pressed={showSelection && (
              boxSelection.value.has("original:" + c.id) ||
              (!!c.videoId && c.videoId === pictureSelection()) ||
              (!selectedVideo.value && isPicked(part)) ||
              selectedAudio.value === c.id
            )}
            style={{ insetInlineStart: pct(c.start), width: pct(clipDuration(c)) }}
            onPointerDown={(e) =>
              drag(
                e,
                originals.find((a) => a.id === c.id)!,
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                pick(part);
                selectedAudio.value = c.id;
                openPanel("original");
              }
            }}
          >
            {project && /\.(m4a|mp4)$/.test(c.source) && (
              <ClipWaveform
                url={waveformUrl(project, c.source, c.stream ?? 0)}
                format="peaks"
                start={trim.in}
                end={trim.out}
                gain={c.gainDb ?? 0}
                onPick={() => selectSound(c)}
                change={(gainDb) =>
                  changeAudio(originals.map((a) => (a.id === c.id ? { ...a, gainDb } : a)))
                }
              />
            )}
            <ClipLabel audio name={name} duration={length}>
              {c.videoId && <Link2 aria-hidden="true" />}
              {c.muted && <VolumeX aria-hidden="true" />}
            </ClipLabel>
            {(["in", "out"] as const).map((edge) => (
              <i
                key={edge}
                class={"edge " + edge}
                onPointerDown={(e) =>
                  drag(
                    e,
                    originals.find((a) => a.id === c.id)!,
                    edge,
                  )
                }
              />
            ))}
          </button>
        );
      })}
    </div>
  );
}
