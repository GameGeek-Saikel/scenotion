/** @jsxImportSource preact */
import { useCurrentFrame, usePlayerState, usePreviewSettings } from "@scenotion/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { clipDuration, minLength, videoAtCut } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { reversePreview } from "../narration/audio";
import { trackLocked } from "../narration/studio";
import { runCommand } from "../plugins/extensions";
import { splitSound } from "./editCommands";
import { ariaKeys, shortcutTitle } from "./keymap";
import type { useSequence } from "./sequence";
import { boxSelection, editTool, locked, panel, selectedAudio } from "./shared";
import { display } from "./TimelineDisplay";

type Sequence = ReturnType<typeof useSequence>;

// The same edit as Split at playhead. Never fall through to video if the selected sound cannot be cut.
function targetAt(sequence: Sequence, time: number) {
  const { originals, allVideo, lane } = sequence;
  if (panel.value === "original") {
    const audio = originals.find(c => c.id === selectedAudio.value);
    if (!audio || trackLocked("audio", audio.lane) || time - audio.start < minLength ||
      audio.start + clipDuration(audio) - time < minLength) return;
    const picture = audio.videoId && allVideo.find(c => c.id === audio.videoId);
    if (picture && trackLocked("video", picture.lane)) return;
    return {
      selector: '[data-audio-lane="' + (audio.lane ?? 0) + '"]',
      run: () => splitSound(originals, sequence.changeAudio, audio.id, time),
    };
  }
  if (trackLocked("video", lane)) return;
  const point = videoAtCut(sequence.video, sequence.sourceClock(time));
  if (!point || originals.some(c => c.videoId === point.clip.id && trackLocked("audio", c.lane))) return;
  return { selector: '[data-video-lane="' + lane + '"]', run: () => sequence.split(time) };
}

export function PlayheadSplit({ sequence }: { sequence: Sequence }) {
  const { paused } = usePlayerState();
  const [selecting, setSelecting] = useState(false);
  useEffect(() => {
    const modifiers = (e: KeyboardEvent) => setSelecting(e.ctrlKey || e.metaKey || e.shiftKey);
    const clear = () => setSelecting(false);
    window.addEventListener("keydown", modifiers, true);
    window.addEventListener("keyup", modifiers, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", modifiers, true);
      window.removeEventListener("keyup", modifiers, true);
      window.removeEventListener("blur", clear);
    };
  }, []);
  if (selecting || !paused || reversePreview.value || !display.value.scissors || locked() ||
    editTool.value !== "select" || boxSelection.value.size ||
    !["inspector", "video", "videoTrack", "effects", "original"].includes(panel.value)) return null;
  return <SplitButton sequence={sequence} />;
}

function SplitButton({ sequence }: { sequence: Sequence }) {
  const { fps } = usePreviewSettings();
  const frame = useCurrentFrame();
  const target = targetAt(sequence, frame / fps);
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current;
    if (!button || !target) return;
    const strip = button.closest(".strip")!;
    const row = strip.querySelector<HTMLElement>(".lane" + target.selector);
    if (!row) { button.hidden = true; return; }
    const group = row.parentElement!;
    // The playhead tracks horizontal motion. Only row layout and vertical scrolling change this offset.
    const place = () => {
      const lane = row.getBoundingClientRect(), area = group.getBoundingClientRect();
      // Leave the clip label available for selecting and moving both picture and sound.
      const label = Math.min(22, lane.height / 2);
      const size = Math.min(34, Math.max(16, lane.height - label - 2));
      const y = lane.top + Math.max(size / 2 + 1, (lane.height - label) / 2);
      button.hidden = y - size / 2 < area.top || y + size / 2 > area.bottom;
      button.style.top = (y - strip.getBoundingClientRect().top) + "px";
      button.style.height = size + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(strip);
    observer.observe(group);
    for (const sibling of group.children) observer.observe(sibling);
    group.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      group.removeEventListener("scroll", place);
    };
  }, [target?.selector, sequence]);
  if (!target) return null;
  return <button type="button" ref={ref} class="playhead-split"
    aria-label={t("split")} aria-keyshortcuts={ariaKeys("split")}
    title={shortcutTitle(t("playheadSplitHint"), "split")}
    onClick={event => {
      event.stopPropagation();
      if (!locked()) runCommand("split", target.run);
    }}>
    <svg aria-hidden="true" viewBox="0 0 14 20" fill="none" stroke="currentColor"
      stroke-width="1.65" stroke-linecap="round">
      <path d="M2.3 2 9.2 13.55M11.7 2 4.8 13.55" />
      <circle cx="3.65" cy="15.8" r="2.45" />
      <circle cx="10.35" cy="15.8" r="2.45" />
    </svg>
  </button>;
}
