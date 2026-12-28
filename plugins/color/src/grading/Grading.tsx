/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useApplication, useCurrentFrame, usePlayerState, usePreviewSettings } from "@scenotion/ui";
import { Film, GripVertical, LockKeyhole, Palette, Settings2, Video } from "lucide-preact";
import { DockCard } from "../../../../editor/workspace/Dock";
import { GradeGrid, GradeHeader, panels } from "./Panels";
import { orderedVideo } from "../../../../src/narration/delivery";
import { toFrame } from "../../../../src/narration/frames";
import type { ColorNode, GradeStill } from "../../../../src/narration/grading";
import { t } from "../../../../editor/i18n/messages";
import { action, current, locale, state, trackLocked } from "../../../../editor/narration/studio";
import { CutStill } from "../../../../editor/workspace/CutStill";
import { actionFor } from "../../../../editor/workspace/keymap";
import { editHistory, saveCurrent } from "../../../../editor/workspace/editCommands";
import { ProjectDialog } from "../../../../editor/workspace/ProjectDialog";
import { activeVideoLane, locked, openPanel, selectedVideo, timecode } from "../../../../editor/workspace/shared";
import { sourceName, useSequence } from "../../../../editor/workspace/sequence";
import { activeEditorPage, runCommand } from "../../../../editor/plugins/extensions";
import { drafts } from "../grading";
import { type PickRequest } from "./controls";
import { useGrade } from "./edits";
import { useThumbnails } from "./thumbnails";
import { Library, looksFor } from "./Library";
import { Nodes } from "./Nodes";
import { Primaries } from "./Primary";
import { Secondary, type PaletteTool } from "./Secondary";
import { Scopes } from "./Scopes";
import { Viewer } from "./Viewer";
import "./grading.css";

const number = (i: number) => String(i + 1).padStart(2, "0");

export default function Grading() {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const frame = useCurrentFrame();
  const { paused } = usePlayerState();
  const { allVideo, items } = useSequence(0);
  const track = current()!;
  const clips = useMemo(() => track.video ? orderedVideo(track).filter(i => !i.hidden) : items, [track, items.length]);
  const [chosen, choose] = useState(selectedVideo.peek());
  const [timeline, setTimeline] = useState(false);
  const [settings, showSettings] = useState(false);
  const [tool, setTool] = useState<PaletteTool>("curves");
  const [selection, selectNode] = useState({ target: "", index: 0 });
  const [picking, pick] = useState<PickRequest>(), [matte, showMatte] = useState(false);
  const [bypass, compare] = useState(false);
  const [still, setStill] = useState<GradeStill>();
  const [clipboard, copy] = useState<ColorNode[]>();
  const strip = useRef<HTMLDivElement>(null);
  const time = frame / fps;
  const live = clips.filter(i => i.start <= time + 1e-8 && i.end > time + 1e-8);
  const focus = live.find(i => i.clip.id === chosen) ?? live.reduce<typeof clips[number] | undefined>(
    (top, i) => !top || (top.clip.lane ?? 0) < (i.clip.lane ?? 0) ? i : top, undefined) ??
    clips.find(i => i.clip.id === chosen) ?? clips[0];
  const target = timeline ? "" : focus?.clip.id ?? "";
  const name = focus ? sourceName(focus.clip) : t("cgClip");
  const lane = focus?.clip.lane ?? 0;
  const readOnly = !timeline && trackLocked("video", lane);
  const { nodes, update } = useGrade(target, timeline ? track.timelineGrade : focus?.clip.grade, allVideo);
  const index = selection.target === target ? Math.min(selection.index, nodes.length - 1) : 0;
  const node = nodes[index];
  const blocked = readOnly || !!node.locked;
  const editing = useRef({ target, index, nodes, blocked });
  editing.current = { target, index, nodes, blocked };
  const protectGroup = nodes.some(n => n.locked);
  const looks = useMemo(() => looksFor(nodes), [nodes, state.value]);
  const { root, histogram } = useThumbnails(target, nodes, looks, index);
  const reference = state.value?.script.gradeStills?.find(s => s.name === still?.name && s.file === still?.file);

  function clear() {
    compare(false);
    setStill(undefined);
    showMatte(false);
    pick(undefined);
  }
  function startPick(request?: PickRequest) {
    if (!request) {
      pick(undefined);
      return;
    }
    clear();
    if (matte && ["key", "add", "subtract"].includes(request.mode)) showMatte(true);
    if (!paused) player.togglePlayback(false);
    if (!blocked) pick(request);
  }
  function changeTarget(timeline: boolean) {
    clear();
    setTimeline(timeline);
  }
  function select(index: number) {
    selectNode({ target, index });
    showMatte(false);
    pick(undefined);
  }
  function replace(next: ColorNode[], index: number) {
    if (readOnly) return;
    select(index);
    update(next);
  }
  function patch(values: ColorNode, transient = false) {
    // Delayed samples and LUT imports must respect changes made while they ran.
    const latest = editing.current;
    if (blocked || latest.blocked || target !== latest.target || index !== latest.index || !root.current) return;
    if (picking) pick(undefined);
    const item = { ...latest.nodes[index], ...values };
    for (const k of Object.keys(item) as (keyof ColorNode)[]) if (item[k] === undefined) delete item[k];
    if (!item.window && !item.qualifier) showMatte(false);
    update(latest.nodes.map((n, i) => i === index ? item : n), transient);
  }
  function bypassAll(value: boolean) {
    clear();
    compare(value);
  }
  function history(forward: boolean) {
    clear();
    runCommand(forward ? "redo" : "undo", () => editHistory(forward));
  }
  useLayoutEffect(() => {
    pick(undefined);
    showMatte(false);
    strip.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [focus?.clip.id]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented || document.querySelector("dialog[open], [popover]:popover-open")) return;
      const command = actionFor(e, "grading");
      if (command === "save") {
        e.preventDefault();
        (document.activeElement as HTMLElement)?.blur();
        runCommand(command, saveCurrent);
        return;
      }
      if ((e.target as HTMLElement).closest("input:not([type=range]),textarea,select,[contenteditable]")) return;
      if (e.code === "Escape" && !panels.restorePane()) clear();
      if (command === "cgBypass") {
        e.preventDefault();
        if (!e.repeat) bypassAll(!bypass);
      }
      if (command === "undo" || command === "redo") {
        e.preventDefault();
        if (!e.repeat && !locked()) history(command === "redo");
      }
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [bypass]);

  if (!focus) return <div class="cg-empty cg-no-video"><Film />
    <p>{t("cgEmpty")}</p><button onClick={() => activeEditorPage.value = "video"}><Video />{t("video")}</button>
  </div>;
  return <><div ref={root} class="cg-page"
    aria-busy={drafts.value.size > 0 || locked()}>
    <GradeGrid>
      <Library node={node} patch={patch} disabled={blocked} protectGroup={protectGroup} looks={looks}
        nodes={nodes} apply={next => !protectGroup && replace(next, 0)} canGrab={!bypass && !matte && !picking}
        name={timecode(frame, fps) + " · " + name} reference={reference}
        compare={s => { clear(); setStill(s); }} />
      <Viewer node={node} patch={patch} name={name} target={target} index={index} lane={lane}
        start={focus.start} bypass={bypass} compare={bypassAll} still={reference} clear={clear}
        picking={blocked ? undefined : picking} stop={() => pick(undefined)} windowEdit={tool === "window" && !blocked}
        matte={!picking && matte && !!(node.window || node.qualifier)}>
        <div class="cg-row cg-tools">
          {(readOnly || node.locked || node.disabled || !live.length) && <span class="cg-status">
            {t(readOnly ? "cgLocked" : node.locked ? "cgNodeLocked" : node.disabled ? "cgDisabled" : "cgGap")}
          </span>}
          <button class="icon" title={t("ps_color")} aria-label={t("ps_color")} disabled={locked()}
            onClick={() => void action(async () => { player.togglePlayback(false); showSettings(true); })}>
            <Settings2 /></button>
        </div>
      </Viewer>
      <Nodes key={target} node={node} patch={patch} nodes={nodes} index={index} select={select} replace={replace}
        copy={() => copy(structuredClone(nodes))} paste={() => !protectGroup && clipboard && replace(structuredClone(clipboard), 0)}
        copied={!!clipboard} timeline={timeline} setTimeline={changeTarget} disabled={readOnly} />
    <DockCard name="strip" class="card cg-clips">
    <GradeHeader name="strip"><GripVertical />{t("dl_clips")}</GradeHeader>
    <div class="cg-strip" ref={strip} onWheel={e => {
      if (!e.deltaX && e.deltaY) e.currentTarget.scrollLeft += e.deltaY;
    }}>
      {clips.map(({ clip, start, end }, i) => {
        const title = sourceName(clip);
        const lane = clip.lane ?? 0;
        const graded = (drafts.value.get(clip.id) ?? clip.grade)?.some(n => Object.keys(n).length);
        return <button key={clip.id} data-clip={clip.id} title={title} aria-pressed={focus.clip.id === clip.id}
          onClick={() => {
            player.togglePlayback(false);
            choose(clip.id);
            activeVideoLane.value = lane;
            selectedVideo.value = clip.id;
            openPanel("video");
            if (time < start || time >= end)
              player.requestSeek(Math.min(toFrame(end, fps) - 1, Math.ceil(start * fps - 1e-6)));
          }}>
          <span><b>{number(i)}</b>{timecode(toFrame(start, fps), fps)}<em>V{lane + 1}</em></span>
          <CutStill clip={clip} language={locale.value} />
          <span>{trackLocked("video", lane) && <LockKeyhole />}{graded && <Palette />}<span>{title}</span></span>
        </button>;
      })}
    </div>
    </DockCard>
    <fieldset disabled={blocked}><Primaries node={node} patch={patch} available={timeline || !!live.length}
      picking={picking} pick={startPick} /></fieldset>
    <fieldset disabled={blocked}><Secondary node={node} patch={patch} tool={tool} histogram={histogram}
      setTool={tool => { pick(undefined); showMatte(false); setTool(tool); }}
      picking={picking} pick={startPick} matte={matte} showMatte={active => { clear(); showMatte(active); }} /></fieldset>
    <Scopes />
    </GradeGrid>
  </div>
  {settings && <ProjectDialog close={() => showSettings(false)} initialPage="ps_color" />}</>;
}
