import { createHash } from "node:crypto";
import type { Studio } from "../src/narration/timeline.ts";
import { sourceTime } from "../src/narration/timeline.ts";
import { toFrame } from "../src/narration/frames.ts";
import { projectMotion } from "../src/motion/project.ts";
import { codeMotions, ids } from "../src/plugins/catalog.ts";
import { playbackFormat } from "../src/narration/projectSettings.ts";
import { previewSize } from "./previewCodec.ts";

export function previewPlan(state: Studio, locale: string, versions: Record<string, string> = {}) {
  const track = state.tracks[locale];
  const s = track.settings!;
  const fps = s.fps;
  const format = playbackFormat(s.proxyFormat, !!state.plugins?.enabled.includes(ids.formats));
  const size = previewSize(s.width, s.height, s.proxy!);
  const count = toFrame(track.pictureEnd, fps);
  const step = Math.max(1, Math.round(2 * fps));
  const captions = track.captions && track.captionTrackVisible;
  const lines = new Map(state.script.lines.map((line) => [line.id, line]));
  const movies = new Map(state.videos.map((movie) => [movie.file, movie]));
  const region = s.regions?.[locale];
  // Exclude revision, selection, audio gain, cache limits and export settings.
  const global = JSON.stringify([
    1,
    state.plugins?.signature,
    locale,
    format,
    fps,
    size,
    s.width,
    s.height,
    s.fit,
    s.filter,
    s.zoom,
    s.background,
    s.retime,
    s.space,
    s.lut,
    s.lutMix,
    s.cube,
    s.management && { ...s.management, overrides: undefined },
    s.linesPerCue,
    track.timelineGrade,
    track.videoMaster,
  ]);
  const segments = [];
  for (let first = 0; first < count; first += step) {
    const last = Math.min(first + step, count);
    const overlaps = (value: { start: number; end: number }) => value.start * fps < last && value.end * fps > first;
    const transitions = track.transitions.filter((t) => t.kind === "video" && overlaps(t));
    const handles = new Set(transitions.flatMap((t) => [t.left, t.right]));
    const layers = track.video
      ?.filter((v) => !v.hidden && (overlaps(v) || handles.has(v.clip.id)))
      .map((v) => {
        const clip = v.clip;
        const motion = projectMotion(clip.source, state.script);
        const lane = clip.lane ?? 0;
        const clock = track.clocks[lane] ?? [];
        const at = (time: number) => sourceTime(clock, time) - sourceTime(clock, v.start);
        return [
          v,
          track.videoTracks?.[lane],
          // Invalidate pre-hook frames without evicting unrelated media segments.
          motion && "kind" in motion ? ["native-v3", motion]
            : codeMotions.includes(clip.source) ? "code-hooks-v1" : motion,
          // Retire only movie segments sampled before the untagged YUV matrix fix.
          clip.source.endsWith(".mp4") ? ["mp4-v2", movies.get(clip.source)] : movies.get(clip.source),
          versions[clip.source],
          s.management?.overrides?.[clip.source],
          region?.scenes,
          at(first / fps),
          at(last / fps),
          clock.filter(overlaps),
        ];
      });
    const cues = captions
      ? track.cues.filter(overlaps).map((cue) => {
          const line = lines.get(cue.lineId);
          return [cue, line?.styles?.[locale] ?? line?.style];
        })
      : [];
    const key = createHash("sha256")
      .update(global)
      .update(JSON.stringify([first, last, layers, transitions, cues]))
      .digest("hex");
    segments.push({ key, first, last });
  }
  return { ...size, format, fps, count, step, segments };
}

export type PreviewPlan = ReturnType<typeof previewPlan>;
