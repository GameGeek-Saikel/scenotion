/** @jsxImportSource preact */
import { dragTime } from "./timeAxis";
import { cutFor } from "../../src/narration/languageCuts";
import { editScope, temporarySolo } from "../narration/compare";
import { signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { useApplication } from "@scenotion/ui";
import { AudioLines } from "lucide-preact";
import { markerTime } from "../../src/narration/model";
import { prepareTrim, applyTrim, type TrimMode, type TrimPart, type TrimPreview } from "../../src/narration/trimEdit";
import type { LengthOf, VideoClip } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { action, current, edit, error, locale, state } from "../narration/studio";
import { TrimRenderer } from "../narration/TrimRenderer";
import { runCommand } from "../plugins/extensions";
import { showSnap } from "./ClipSnap";
import { editTool, locked, snapping, timecode } from "./shared";
import { trackGesture } from "./TrackGesture";

type Draft = TrimPreview & { mode: TrimMode; fps: number; bottom: number };
const draft = signal<Draft | undefined>(undefined);

function TrimFrame({ part, side, preview }: { part: TrimPart; side: "in" | "out"; preview: Draft }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<TrimRenderer | null>(null);
  const { fps } = preview;
  const { clip, input, output } = part;
  const first = side === "in";
  const revision = state.value?.revision;
  const language = locale.value;
  const at = first ? input : Math.max(input, output - clip.speed / fps);
  useLayoutEffect(() => {
    if (!ref.current) return;
    renderer.current ??= new TrimRenderer();
    return renderer.current.show(ref.current, part, at, fps);
  }, [at, part, fps, revision, language]);
  useLayoutEffect(() => () => {
    renderer.current?.dispose();
    renderer.current = null;
  }, []);
  return <figure>
    {"start" in clip ? <AudioLines /> : <canvas ref={ref} data-requested={at} />}
    <figcaption>{t(first ? "dl_in" : "dl_out")} <b>{timecode(Math.round(at * fps), fps)}</b></figcaption>
  </figure>;
}

export function TrimMonitor() {
  const preview = draft.value;
  if (!preview) return null;
  const { mode, limited, frames, parts } = preview;
  const slip = mode === "slip";
  const left = parts.find(p => p.role === (slip ? "slip" : "before"))!;
  const right = slip ? left : parts.find(p => p.role === "after")!;
  return <div class="trim-monitor" data-mode={mode} data-frames={frames} data-limited={limited}
    style={{ bottom: preview.bottom + "px" }}>
    <TrimFrame part={left} side={slip ? "in" : "out"} preview={preview} />
    <TrimFrame part={right} side={slip ? "out" : "in"} preview={preview} />
    <div><strong>{t("trim_" + mode)}</strong>
      <b>{frames > 0 ? "+" : ""}{frames} {t("trimFrames")}</b>
      <span>{limited ? t("trimLimit") : t("trimCancel")}</span>
    </div>
  </div>;
}

export function beginTrim(
  e: PointerEvent, video: VideoClip[], zoom: number, player: ReturnType<typeof useApplication>["player"],
  lengthOf: LengthOf,
) {
  const solo = temporarySolo.peek();
  if (editTool.peek() !== "trim" || e.button !== 0 || (!solo && (e.ctrlKey || e.metaKey)) || locked()) return false;
  const scope = editScope();
  const target = e.target as Element;
  const clip = target.closest<HTMLElement>(".film, .originals .segment");
  if (!clip || clip.closest("[inert]")) return false;
  e.preventDefault();
  e.stopPropagation();
  const edge = target.closest(".edge");
  const mode = edge ? "roll" : e.shiftKey && !solo ? "slide" : "slip";
  const key = clip.dataset.clipKey!;
  const strip = e.currentTarget as HTMLElement;
  const view = strip.parentElement!;
  const data = state.peek()!;
  const track = current()!;
  const fps = player.status.fps;
  const origin = dragTime(e.clientX, view);
  const bottom = Math.min(innerHeight - 180, innerHeight - strip.closest(".timeline")!.getBoundingClientRect().top + 6);
  runCommand("trim." + mode, () => {
    player.togglePlayback(false);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const plan = prepareTrim(cutFor(data.script, track.locale), track, video, key, mode,
      edge?.classList.contains("in") ? "in" : "out", fps, lengthOf);
    if (typeof plan === "string") { error.value = t(plan); return; }
    const points = [player.status.time, ...(data.script.markers ?? []).map(markerTime)];
    const nodes = new Map<string, HTMLElement>();
    for (const node of strip.querySelectorAll<HTMLElement>("[data-clip-key]")) {
      const id = node.dataset.clipKey!;
      if (plan.keys.has(id)) nodes.set(id, node);
      else if (mode !== "slip" && !node.closest("[inert]")) {
        points.push(Number(node.dataset.start), Number(node.dataset.end));
      }
    }
    const styles = [...nodes.values()].map(node => ({ node, left: node.style.insetInlineStart, width: node.style.width }));
    let previous: number | undefined;
    let preview: TrimPreview;
    const draw = (event: PointerEvent) => {
      let dx = dragTime(event.clientX, view) - origin;
      let guide: number | undefined;
      if (dx && mode !== "slip" && snapping.peek() && !event.altKey) {
        let nearest = 7;
        for (const time of points) {
          const distance = Math.abs((time - plan.pivot) * zoom - dx);
          if (distance < nearest) { nearest = distance; guide = time; }
        }
        if (guide !== undefined) dx = (guide - plan.pivot) * zoom;
      }
      const requested = Math.round(dx * fps / zoom);
      if (requested === previous) return;
      previous = requested;
      preview = plan.preview(requested);
      showSnap(strip, preview.limited ? undefined : guide, zoom);
      draft.value = { ...preview, mode, fps, bottom };
      for (const part of preview.parts) {
        const node = nodes.get(part.item.key);
        if (!node) continue;
        node.dataset.trimRole = part.role;
        node.style.insetInlineStart = part.start * zoom + "px";
        node.style.width = (part.end - part.start) * zoom + "px";
      }
    };
    draw(e);
    trackGesture(e, draw, () => {
      draft.value = undefined;
      showSnap(strip, undefined, zoom);
      for (const { node, left, width } of styles) {
        delete node.dataset.trimRole;
        node.style.insetInlineStart = left;
        node.style.width = width;
      }
    }, () => {
      if (!preview.frames) return;
      void action(async () => {
        if (data.revision !== state.peek()?.revision || track.locale !== locale.peek()) throw Error(t("trackChanged"));
        await edit(script => applyTrim(script, video, preview), data, [], scope);
      });
    });
  });
  return true;
}
