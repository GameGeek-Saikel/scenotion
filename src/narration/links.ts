import type { CaptionLink, NarrationLocale, NarrationScript } from "./model";
import type { Timeline } from "./timeline";
import { followVideo, moveFromSound } from "./linkedMedia.ts";

export type Clip = Timeline["clips"][number];
export type Sound = Exclude<CaptionLink, { kind: "free" }>;

export function moveVoice(
  script: NarrationScript,
  locale: NarrationLocale,
  clip: Clip,
  delta: number,
) {
  const line = script.lines.find((l) => l.id === clip.id)!;
  (line.timing ??= {})[locale] = {
    ...line.timing?.[locale],
    offset: clip.offset + delta,
    scale: clip.scale,
  };
}

export function moveSound(script: NarrationScript, track: Timeline, sound: Sound, delta: number) {
  if (sound.kind === "original") {
    const audio = script.originals!.find((a) => a.id === sound.id)!;
    const start = Math.max(0, audio.start + delta);
    if (!audio.videoId || !script.video || !script.originals) {
      audio.start = start;
      return;
    }
    const moved = moveFromSound(script.video, audio, start, track.clocks);
    const sounds = moved && followVideo(script.video, moved, script.originals, track.clocks);
    if (!moved || !sounds) throw Error("Linked media would start before the timeline.");
    script.video = moved;
    script.originals = sounds;
  } else {
    const voice = track.clips.find((c) => c.id === sound.id)!;
    moveVoice(script, track.locale, voice, Math.max(-voice.start, delta));
  }
}

export function setCaption(
  script: NarrationScript,
  track: Timeline,
  clip: Clip,
  start: number,
  duration: number,
) {
  if (clip.link && clip.link.kind !== "free") {
    moveSound(script, track, clip.link, start - clip.captionStart);
    return;
  }
  const line = script.lines.find((l) => l.id === clip.id)!;
  // Keep a blank voice slot aligned until the user explicitly unlinks it.
  if (!line.binding?.[track.locale] && !clip.take) {
    moveVoice(script, track.locale, clip, start - clip.start);
    line.timing![track.locale]!.duration = duration;
    return;
  }
  (line.binding ??= {})[track.locale] = { kind: "free", start, end: start + duration };
}

export function bindCaption(
  script: NarrationScript,
  track: Timeline,
  clip: Clip,
  sound?: Sound,
  atCaption = false,
) {
  const line = script.lines.find((l) => l.id === clip.id)!;
  const binding = (line.binding ??= {});
  if (!sound) {
    binding[track.locale] = { kind: "free", start: clip.captionStart, end: clip.captionEnd };
    return;
  }
  const source =
    sound.kind === "original"
      ? track.originals.find((a) => a.id === sound.id)
      : track.clips.find((c) => c.id === sound.id && c.take);
  if (!source) throw Error("Missing audio");
  // Cross-line recordings need a stable output position even if this caption retimes an earlier scene.
  if (sound.kind === "voice" && sound.id !== clip.id) {
    const voice = track.clips.find((c) => c.id === sound.id)!;
    const owner = script.lines.find((l) => l.id === sound.id)!;
    const delta = (atCaption ? clip.captionStart : voice.start) - voice.start;
    moveVoice(
      script,
      track.locale,
      voice,
      delta + (voice.absolute ? 0 : voice.anchor - owner.start),
    );
  } else if (atCaption) moveSound(script, track, sound, clip.captionStart - source.start);
  binding[track.locale] = sound;
}
