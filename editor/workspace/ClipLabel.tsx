/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { timecode } from "./shared";

export function clipTime(seconds: number, fps: number) {
  return timecode(Math.round(seconds * fps), fps).replace(/^00:/, "");
}

export function ClipLabel({ name, duration, children, audio }: {
  name: string;
  duration: string;
  children?: ComponentChildren;
  audio?: boolean;
}) {
  return (
    <span class={audio ? "clip-name audio-clip-label" : "clip-name"}>
      {children}
      <span class="clip-title">{name}</span>
      <span class="clip-duration" data-hours={duration.length > 9 || undefined}>{duration}</span>
    </span>
  );
}
