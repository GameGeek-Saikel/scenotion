/** @jsxImportSource preact */
import { timeSign } from "../../../../editor/workspace/timeAxis";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useApplication, useDuration, usePreviewSettings } from "@scenotion/ui";
import { ArrowUpRight, Clapperboard, FileText, Pin, PinOff } from "lucide-preact";
import { scriptFields, storySpans, type StoryMarker } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { action, edit, state } from "../../../../editor/narration/studio";
import { movieUrl } from "../../../../editor/narration/sources";
import { locked, timecode } from "../../../../editor/workspace/shared";
import { Dropdown } from "../../../../editor/workspace/Controls";
import { numberOf, openReference } from "./navigation";
import { imageUrl } from "./images";
import type { RulerMarker } from "../../../../editor/workspace/TimelineTools";
import { markerGroups } from "./markerGroups";
import "./markers.css";

export function MarkerMenu() {
  return <Dropdown role="menu" name="sb-marker-menu" buttonClass="icon" trigger={<Pin />}
    disabled={locked()} label={t("sbReference")}>
    <MarkerOptions />
  </Dropdown>;
}

function MarkerOptions() {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const { storyboard: board } = state.value!.script;
  const [frame] = useState(() => player.onFrameChanged.current);
  useLayoutEffect(() => { player.togglePlayback(false); }, [player]);
  if (!board) return null;
  const fields = scriptFields.filter(field => board[field] || (field === "music" && board.soundtrack)
    || board.markers?.[field] !== undefined);
  function option(name: string, marker: StoryMarker, marked: boolean) {
    const at = Math.round(marker.time * fps);
    const here = marked && at === frame;
    return <button type="button" role="menuitemcheckbox" aria-checked={here} tabIndex={-1}
      key={"shot" in marker ? "shot-" + marker.shot : marker.field}
      title={t(here ? "sbUnpin" : "sbPinHint")}
      onClick={() => {
        player.togglePlayback(false);
        void action(() => edit(script => {
          const draft = script.storyboard;
          if (!draft) return;
          const time = frame / fps;
          if ("shot" in marker) {
            const shot = draft.shots.find(s => s.id === marker.shot);
            if (!shot) return;
            if (here) delete shot.marker;
            else shot.marker = time;
          } else if (here) delete draft.markers?.[marker.field];
          else (draft.markers ??= {})[marker.field] = time;
        }));
      }}>
      {here ? <PinOff /> : "field" in marker ? <FileText /> : <Clapperboard />}
      <span>{name}</span>
      {marked && <small>{timecode(at, fps)}</small>}
    </button>;
  }
  return <>
    <small>{t("sbAtPlayhead")} · {timecode(frame, fps)}</small>
    {fields.map(field => option(t("sb_" + field), { kind: "storyboard", field, time: board.markers?.[field] ?? 0 },
      board.markers?.[field] !== undefined))}
    {storySpans(board).map(({ shot, start, index }) => {
      const scene = shot.scene?.trim() || shot.visual?.trim() || shot.dialogue?.trim() || shot.sound?.trim() || t("sbBlank");
      return option(numberOf(index) + " · " + scene.slice(0, 100), {
        kind: "storyboard", time: typeof shot.marker === "number" ? shot.marker : start, shot: shot.id,
      }, shot.marker !== undefined);
    })}
  </>;
}

type Choice = RulerMarker | { reference: StoryMarker; frame: number };
type Hover = { frame: number; index: number; anchor: HTMLElement; keyboard?: boolean };
export type MarkerProps = {
  duration: number;
  width: number;
  references: StoryMarker[];
  pins: RulerMarker[];
  editing: boolean;
};

export default function Markers({ duration, width, references, pins, editing }: MarkerProps) {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const frames = useDuration();
  const [hover, show] = useState<Hover>();
  const popup = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const data = state.value!;
  const { storyboard: board, project } = data.script;
  const shots = useMemo(() => new Map(board?.shots.map((shot, i) =>
    [shot.id, { shot, number: numberOf(i) }])), [board]);
  const groups = useMemo(() => markerGroups<Choice>([
    ...pins, ...references.map(reference => ({ reference, frame: Math.round(reference.time * fps) })),
  ], width, duration, fps), [pins, references, width, duration, fps]);
  const current = !editing && hover ? groups.find(g => g.frame === hover.frame)?.items[hover.index] : undefined;
  const stay = () => window.clearTimeout(timer.current);
  const leave = () => {
    stay();
    timer.current = window.setTimeout(() => show(undefined), 150);
  };
  useLayoutEffect(() => {
    if (hover && !current) show(undefined);
    else if (hover?.keyboard) hover.anchor.querySelectorAll("button")[hover.index]?.focus();
  }, [!!current, hover]);
  // Keep the row transparent. Only hide adjacent icons covered by the open choices.
  useLayoutEffect(() => {
    const stack = hover?.anchor;
    if (!stack || stack.dataset.expanded !== "true") return;
    const bounds = stack.getBoundingClientRect();
    const covered: Element[] = [];
    for (const side of ["previousElementSibling", "nextElementSibling"] as const) {
      for (let pin = stack[side]; pin?.matches(".ruler-stack, .ruler-marker"); pin = pin[side]) {
        const rect = pin.getBoundingClientRect();
        if (rect.right <= bounds.left || rect.left >= bounds.right) break;
        covered.push(pin);
      }
    }
    for (const pin of covered) pin.setAttribute("data-covered", "");
    return () => { for (const pin of covered) pin.removeAttribute("data-covered"); };
  }, [hover?.anchor, groups, editing]);
  useLayoutEffect(() => {
    const node = popup.current;
    if (!node || !hover) return;
    if (!node.matches(":popover-open")) node.showPopover();
    const { anchor } = hover;
    const ruler = anchor.closest(".ruler")!;
    const position = () => {
      const box = anchor.getBoundingClientRect();
      const rail = ruler.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = node;
      node.style.left = Math.max(8, Math.min(innerWidth - w - 8, box.left + box.width / 2 - w / 2)) + "px";
      node.style.top = (rail.top >= h + 14 ? rail.top - h - 6 : Math.max(8, Math.min(innerHeight - h - 8, rail.bottom + 6))) + "px";
    };
    node.scrollTop = 0;
    position();
    const observer = new ResizeObserver(position);
    observer.observe(node);
    const close = () => show(undefined);
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const scroll = anchor.closest(".scroll");
    scroll?.addEventListener("scroll", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", escape);
    return () => {
      stay();
      observer.disconnect();
      scroll?.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", escape);
    };
  }, [hover, width, duration]);

  function label(pin: Choice) {
    if ("info" in pin) return pin.name;
    const marker = pin.reference;
    if ("field" in marker) return t("sb_" + marker.field);
    const item = shots.get(marker.shot)!;
    const scene = item.shot.scene?.trim();
    return t("sbShot") + " " + item.number + (scene ? " · " + scene : "");
  }
  function seek(frame: number) {
    player.togglePlayback(false);
    player.requestSeek(Math.min(frames, frame));
  }
  function preview(pin: Choice) {
    const clock = timecode(pin.frame, fps);
    if ("info" in pin) {
      const { notes, keywords, duration } = pin.info;
      return <article>
        <header><strong dir="auto">{pin.name}</strong><small>{clock}</small></header>
        {notes && <p dir="auto">{notes}</p>}
        {!!keywords?.length && <p dir="auto"><small>{keywords.join(" · ")}</small></p>}
        {!!duration && <small>{t("markerDuration")} · {timecode(Math.round(duration * fps), fps)}</small>}
      </article>;
    }
    const marker = pin.reference;
    const shot = "shot" in marker && shots.get(marker.shot)?.shot;
    const cover = shot && shot.images?.[0];
    const asset = shot && shot.picture && data.videos.find(v => v.file === shot.picture && !v.offline);
    const file = shot ? shot.audio : "field" in marker && marker.field === "music" && board?.soundtrack;
    const audio = file && data.videos.find(v => v.file === file);
    return <article>
      <header>
        <strong dir="auto">{label(pin)}</strong>
        <small>{clock}</small>
        <button type="button" class="icon" title={t("sbOpen")} onClick={() => {
          seek(pin.frame);
          openReference(marker);
        }}><ArrowUpRight /></button>
      </header>
      {cover ? <img src={imageUrl(cover.file)} alt={cover.name} /> :
        asset && <video muted playsInline preload="metadata" src={movieUrl(project, asset.file) + "#t=0.01"} />}
      {"field" in marker && <p dir="auto">{board?.[marker.field]}</p>}
      {shot && <>
        {shot.visual?.trim() && <p dir="auto">{shot.visual}</p>}
        {shot.dialogue?.trim() && <blockquote dir="auto">{shot.dialogue}</blockquote>}
        {shot.sound?.trim() && <p dir="auto"><small>{t("sb_sound")} · </small>{shot.sound}</p>}
        <small>{t("sbDuration")} · {shot.duration} s</small>
      </>}
      {audio && <small> ♪ {audio.name}</small>}
    </article>;
  }
  return <>
    {groups.map(({ frame, x, items }) => {
      const first = items[0];
      if (items.length === 1 && "info" in first) return first.button(false);
      const shared = items.length > 1;
      const expanded = shared && !!current && hover?.frame === frame;
      const other = shared && items.find(pin => ("info" in pin) !== ("info" in first));
      return <div class="ruler-stack" key={"stack-" + frame} role="group" data-frame={frame}
        data-shared={shared} data-expanded={expanded} data-mixed={!!other}
        aria-label={shared ? t("sbMarkerGroup") + " · " + items.length : undefined}
        style={{ "--pin-x": x + "px", "--pin-width": items.length * 27 + "px",
          "--secondary-pin": other && "info" in other ? other.color : "var(--violet)" }}
        onPointerDown={e => e.stopPropagation()} onPointerLeave={leave} onFocusOut={leave}
        onKeyDown={e => {
          if (!shared || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey ||
            (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          e.preventDefault();
          const at = Array.from(e.currentTarget.querySelectorAll("button")).indexOf(e.target as HTMLButtonElement);
          const index = (at + timeSign() * (e.key === "ArrowLeft" ? -1 : 1) + items.length) % items.length;
          stay();
          show({ frame, index, anchor: e.currentTarget, keyboard: true });
        }}
        onWheel={e => {
          const el = e.currentTarget;
          if (!expanded || el.scrollWidth <= el.clientWidth || e.ctrlKey) return;
          e.stopPropagation();
          e.preventDefault();
          el.scrollLeft += e.deltaX || timeSign() * e.deltaY;
        }}>
        {items.map((pin, index) => {
          const reveal = (element: HTMLElement) => {
            if (locked() || editing) return;
            stay();
            show({ frame, index, anchor: element.parentElement! });
          };
          return <div class="ruler-choice" key={index} data-active={pin === current}
            style={{ "--pin-offset": timeSign() * Math.sign(items.length - 1 - index * 2) * 10 + "px" }}
            onPointerEnter={e => reveal(e.currentTarget)} onFocusIn={e => reveal(e.currentTarget)}>
            {"info" in pin ? pin.button(true) : (
              <button class="sb-pin" type="button" disabled={locked()}
                aria-label={label(pin) + " · " + timecode(pin.frame, fps)}
                aria-describedby={pin === current ? "sb-reference" : undefined}
                onClick={() => seek(pin.frame)} onDblClick={() => openReference(pin.reference)}>
                {"shot" in pin.reference ? <Clapperboard /> : <FileText />}
              </button>
            )}
          </div>;
        })}
      </div>;
    })}
    {current && <div id="sb-reference" class="sb-reference" role="region"
      aria-label={t("info" in current ? "marker" : "sbReference")}
      style={{ "--pin-color": "info" in current ? current.color : "var(--violet)" }}
      popover="manual" ref={popup} onPointerEnter={stay} onPointerLeave={leave}
      onFocusIn={stay} onFocusOut={leave} onWheel={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
      {preview(current)}
    </div>}
  </>;
}
