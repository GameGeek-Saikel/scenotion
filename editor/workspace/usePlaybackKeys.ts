import { toFrame } from "../../src/narration/frames";
import { runCommand } from "../plugins/extensions";
import { actionFor } from "./keymap";
import { type MarkCommand } from "./timelineRange";
import { useApplication } from "@scenotion/ui";
import { useEffect, useRef } from "preact/hooks";
import type { Timeline } from "../../src/narration/timeline";
import { clipDuration } from "../../src/narration/video";

export function editPoint(
  track: Timeline | null | undefined,
  video: readonly { start: number; end: number }[],
  position: number,
  duration: number,
  fps: number,
  forward: boolean,
) {
  const points = video.length
    ? video.flatMap(({ start, end }) => [start, end])
    : [
        ...(track?.originals.flatMap((c) => [c.start, c.start + clipDuration(c)]) ?? []),
        ...(track?.clips.flatMap((c) => (c.take ? [c.start, c.end] : [])) ?? []),
      ];
  let target = forward ? duration : 0;
  for (const point of points) {
    const at = toFrame(point, fps);
    if (forward ? at > position && at < target : at < position && at > target) target = at;
  }
  return target;
}

type Controls = {
  disabled: boolean;
  last: number;
  seek: (frame: number) => void;
  jump: (forward: boolean) => void;
  play?: () => void;
  shuttle?: (reverse: boolean) => void;
  stop?: () => void;
  toggleLoop?: () => void;
  rangeCommands?: Partial<Record<MarkCommand | "gotoIn" | "gotoOut" | "markClip", () => void>>;
};

export function usePlaybackKeys(controls: Controls) {
  const { player } = useApplication();
  const latest = useRef(controls);
  latest.current = controls;
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      const { disabled, last, seek, jump, play, stop, toggleLoop, rangeCommands } = latest.current;
      const target = e.target as HTMLElement;
      const command = actionFor(e);
      if (
        e.defaultPrevented ||
        document.querySelector("dialog[open], .dropdown:popover-open, .marker-editor:popover-open, .strip[data-selecting]") ||
        e.isComposing ||
        disabled ||
        target.closest(
          "input:not(.preview-seek),textarea,select,dialog:not(.mx-module),[contenteditable]",
        ) ||
        (target.closest(".mx-module") && (command !== "play" || target.closest("button")))
      )
        return;

      const { shuttle } = latest.current;
      const commands = {
        play: play ?? (() => player.togglePlayback()),
        first: () => seek(0), last: () => seek(last),
        previous: () => seek(player.onFrameChanged.current - 1),
        next: () => seek(player.onFrameChanged.current + 1),
        previousEdit: () => jump(false), nextEdit: () => jump(true),
        stop: stop ?? (() => player.togglePlayback(false)),
        mute: () => player.toggleAudio(),
        loop: toggleLoop ?? (() => player.toggleLoop()),
        reverse: shuttle && (() => shuttle(true)),
        forward: shuttle && (() => shuttle(false)),
        ...rangeCommands,
      };
      if (!command || !Object.hasOwn(commands, command)) return;
      const run = commands[command as keyof typeof commands];
      if (!run) return;
      e.preventDefault();
      if (!e.repeat || command === "previous" || command === "next") runCommand(command, run);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [player]);
}
