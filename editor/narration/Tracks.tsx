/** @jsxImportSource preact */
import { dragTime } from "../workspace/timeAxis";
import { ariaKeys, shortcutTitle } from "../workspace/keymap";
import { VOICE_LANE } from "../../src/narration/lanes";
import { useApplication } from "@scenotion/ui";
import { ClipWaveform } from "../workspace/ClipWaveform";
import { trackGesture } from "../workspace/TrackGesture";
import { clipSnap, showSnap } from "../workspace/ClipSnap";
import { clipItems } from "../../src/narration/clipSelection";
import { ClipLabel, clipTime } from "../workspace/ClipLabel";
import { t } from "../i18n/messages";
import { boxSelection, openPanel } from "../workspace/shared";
import { isPicked, pick, selection } from "../workspace/Binding";
import { moveVoice, setCaption } from "../../src/narration/links";
import { Mic, Square, Link2 } from "lucide-preact";
import { type Timeline } from "../../src/narration/timeline";
import { audioUrl } from "./api";
import { editScope, independent, temporarySolo } from "./compare";
import {
  action,
  trackLocked,
  busy,
  arming,
  voiceArmed,
  countdown,
  edit,
  inputName,
  inputLevel,
  locale,
  phase,
  recorded,
  editTake,
  selectLine,
  state,
  toggleRecord,
} from "./studio";

type Clip = Timeline["clips"][number];

export function RecordButton() {
  const active = phase.value === "recording";
  return (
    <button
      class={"vo-rec icon" + (active ? " live" : "")}
      aria-keyshortcuts={ariaKeys("record")}
      aria-label={t(active ? "stop" : "record")}
      disabled={
        arming.value ||
        busy.value ||
        (!active && trackLocked("audio", VOICE_LANE)) ||
        (!active && phase.value !== "idle") ||
        !state.value
      }
      data-armed={voiceArmed.value && !arming.value && !active}
      data-tip={
        active
          ? inputName.value
          : voiceArmed.value
            ? shortcutTitle(t("recordHint"), "record") + " · " + inputName.value
            : shortcutTitle(t("recordHint"), "record")
      }
      onClick={() => {
        if (!active) openPanel("voice");
        void toggleRecord();
      }}
    >
      {active ? <Square fill="currentColor" /> : phase.value === "idle"
        ? <Mic /> : countdown.value || "…"}
    </button>
  );
}

export function RecordingStatus() {
  return (
    <span class="vo-status" role="status">
      {recorded.value.toFixed(1)}s
      <meter aria-label={t("level")} value={inputLevel.value} min={0} max={1} />
    </span>
  );
}

export function Tracks({
  language,
  duration,
  open,
  voice = false,
  ids,
}: {
  language?: string;
  duration: number;
  open: () => void;
  voice?: boolean;
  ids: string[];
}) {
  const { player } = useApplication();
  const lang = language ?? locale.value;
  const data = state.value;
  if (!data) return null;
  const project = data.script.project;
  const pct = (s: number) => (s / duration) * 100 + "%";
  const position = (start: number, end: number) => ({
    insetInlineStart: pct(start),
    width: pct(end - start),
  });
  const track = data.tracks[lang];
  const showSelection = lang === locale.value || !independent.value;
  const linkedVoices = new Set(
    track.clips.flatMap((c) =>
      c.link?.kind === "voice" && c.link.id !== c.id ? [c.link.id] : [],
    ),
  );
  const { caption, sound } = selection.value;
  const selectedLink = caption && track.clips.find((c) => c.id === caption)?.link;
  function part(clip: Clip, voice: boolean) {
    return { id: clip.id, kind: voice && clip.take ? ("voice" as const) : ("caption" as const) };
  }
  function select(clip: Clip, voice: boolean, additive = false) {
    pick(part(clip, voice), additive);
    if (!additive) {
      selectLine(clip.id, lang, voice);
      open();
    }
  }
  function drag(
    event: PointerEvent,
    clip: Clip,
    voice: boolean,
    edge: "move" | "end" | "in" | "out" = "move",
  ) {
    event.stopPropagation();
    if (event.button !== 0 || busy.value || phase.value !== "idle") return;
    event.preventDefault();
    player.togglePlayback(false);
    const additive = (event.ctrlKey || event.metaKey) && !temporarySolo.peek();
    const scope = editScope();
    if (additive) return select(clip, voice, true);
    const node = (event.currentTarget as HTMLElement).closest<HTMLElement>(".vo-clip")!;
    const row = node.closest(".vo-pair")!;
    const area = node.closest(".scroll")!;
    const startX = dragTime(event.clientX, area);
    const distance = (e: PointerEvent) => dragTime(e.clientX, area) - startX;
    const ratio = duration / row.clientWidth;
    const take = clip.take;
    const start = voice ? clip.start : clip.captionStart;
    const end = voice ? clip.end : clip.captionEnd;
    const strip = node.closest<HTMLElement>(".strip")!;
    const key = (voice ? "voice:" : "caption:") + clip.id;
    const snap = clipSnap(clipItems(track, []).filter(c => c.key !== key),
      [{ start, end }], player.status.time, 1 / ratio, 0);
    const before = node.style.cssText;
    // Keep Preact's text node attached so subsequent trims and undo can update it.
    const durationText = voice && edge !== "move" ? node.querySelector(".clip-duration")?.firstChild : null;
    let delta = 0;
    const move = (e: PointerEvent) => {
      delta = distance(e) * ratio;
      if (edge === "move") {
        const position = snap(distance(e), e.altKey);
        delta = position.delta;
        showSnap(strip, position.guide, 1 / ratio);
      }
      if (edge === "end") delta = Math.max(0.05 - (end - start), delta);
      if (edge === "in" && take)
        delta = Math.max(
          -start,
          -take.trimStart,
          Math.min(delta, take.trimEnd - take.trimStart - 0.02),
        );
      if (edge === "out" && take)
        delta = Math.min(
          (take.duration - take.trimEnd) * clip.scale,
          Math.max(delta, 0.02 - (end - start)),
        );
      if (Math.abs(distance(e)) < 3) {
        node.style.cssText = before;
        return;
      }
      node.style.insetInlineStart = pct(start + (edge === "move" || edge === "in" ? delta : 0));
      const length = end - start + (edge === "move" ? 0 : edge === "in" ? -delta * clip.scale : delta);
      node.style.width = pct(length);
      if (durationText) durationText.nodeValue = clipTime(length, player.status.fps);
    };
    trackGesture(event, move, () => {
      showSnap(strip, undefined, 1 / ratio);
      node.style.cssText = before;
      if (durationText) durationText.nodeValue = clipTime(end - start, player.status.fps);
    }, (e) => {
      if (Math.abs(distance(e)) < 3) delta = 0;
      if (!delta) {
        select(clip, voice);
        return;
      }
      pick(part(clip, voice));
      void action(async () => {
        if ((edge === "in" || edge === "out") && take) {
          await editTake({
            project,
            locale: lang,
            lineId: clip.id,
            takeId: take.id,
            patch:
              edge === "in"
                ? { trimStart: take.trimStart + delta }
                : { trimEnd: take.trimEnd + delta / clip.scale },
          });
        } else {
          await edit((script) => {
            if (voice && take) {
              moveVoice(script, lang, clip, delta);
            } else
              setCaption(
                script,
                track,
                clip,
                start + (edge === "move" ? delta : 0),
                end - start + (edge === "end" ? delta : 0),
              );
          }, data!, [], scope);
        }
      });
    }, { group: edge === "move" ? node.closest<HTMLElement>(".track-group")! : undefined });
  }
  return (
    <div class={"vo-pair " + lang}>
      {track.clips
        .filter((c) => ids.includes(c.id))
        .map((clip) => {
          const take = clip.take;
          const name = clip.text || take?.file.split("/").pop() || clip.id;
          const length = clipTime(clip.end - clip.start, player.status.fps);
          const cues = voice ? [] : track.cues.filter((c) => c.lineId === clip.id);
          const linked = voice
            ? linkedVoices.has(clip.id) || (clip.link?.kind === "voice" && clip.link.id === clip.id)
            : !!clip.link;
          const paired = voice
            ? selectedLink && selectedLink.kind === "voice" && selectedLink.id === clip.id
            : sound?.kind === "voice" && clip.link?.kind === "voice" && clip.link.id === sound.id;
          const common = (voice: boolean) => ({
            "data-line": clip.id,
            "data-clip-key": (voice ? "voice:" : "caption:") + clip.id,
            "data-box-selected": showSelection && boxSelection.value.has((voice ? "voice:" : "caption:") + clip.id) || undefined,
            "data-paired": showSelection && !!paired,
            class:
              "vo-clip " +
              (voice ? "voice" : "caption") +
              (showSelection && isPicked(part(clip, voice)) ? " selected" : "") +
              (voice && clip.muted ? " muted" : ""),
            title:
              clip.text + " · " + t(linked ? "linked" : "independent") + " · " + t("linkHint"),
            onPointerDown: (e: PointerEvent) => drag(e, clip, voice),
            onKeyDown: (e: KeyboardEvent) => {
              if (e.key === "Enter") select(clip, voice, e.ctrlKey || e.metaKey);
            },
          });
          return (
            <div key={clip.id}>
              {!voice &&
                (clip.text || !linkedVoices.has(clip.id)) &&
                clip.captionEnd > clip.captionStart &&
                (cues.length
                  ? cues
                  : [{ start: clip.captionStart, end: clip.captionEnd, text: clip.text }]
                ).map((cue) => (
                  <button {...common(false)} key={cue.start} style={position(cue.start, cue.end)}>
                    {clip.link && <Link2 size={12} />} {cue.text || "…"}
                    {!clip.link && (
                      <i class="end" onPointerDown={(e) => drag(e, clip, false, "end")} />
                    )}
                  </button>
                ))}
              {voice && take && (
                <button
                  {...common(true)}
                  style={position(clip.start, clip.end)}
                  title={[name, length, t(linked ? "linked" : "independent"), t("linkHint")].join(" · ")}
                >
                  <ClipWaveform
                    url={audioUrl({ project, locale: lang, lineId: clip.id, takeId: take.id })}
                    start={take.trimStart}
                    end={take.trimEnd}
                    gain={take.gainDb}
                    onPick={(additive) => select(clip, true, additive)}
                    change={(gainDb) => void action(() => editTake({
                      project, locale: lang, lineId: clip.id, takeId: take.id, patch: { gainDb },
                    }))}
                  />
                  <ClipLabel name={name} duration={length}>
                    {linked && <Link2 aria-hidden="true" />}
                  </ClipLabel>
                  <i onPointerDown={(e) => drag(e, clip, true, "in")} />
                  <i class="end" onPointerDown={(e) => drag(e, clip, true, "out")} />
                </button>
              )}
            </div>
          );
        })}
    </div>
  );
}
