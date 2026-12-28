import { useApplication } from "@scenotion/ui";
import { useLayoutEffect } from "preact/hooks";
import { maxRecentLuts, type ColorNode } from "../../../../src/narration/grading";
import type { VideoClip } from "../../../../src/narration/video";
import { drafts } from "../grading";
import { deferRefreshWhile, edit, queueInspectorEdit, trackLocked } from "../../../../editor/narration/studio";
import { t } from "../../../../editor/i18n/messages";

function preview(target: string, nodes?: ColorNode[]) {
  const next = new Map(drafts.peek());
  if (nodes) next.set(target, nodes);
  else next.delete(target);
  drafts.value = next;
}

const pending = new Map<string, ColorNode[]>();
const initial: ColorNode[] = [{}];
export function useGrade(target: string, saved: ColorNode[] | undefined, originals: VideoClip[]) {
  const { player } = useApplication();
  const nodes = drafts.value.get(target) ?? saved ?? initial;
  useLayoutEffect(() => {
    const release = deferRefreshWhile(() => drafts.peek().size > 0);
    return () => {
      release();
      if (drafts.peek().get(target) !== pending.get(target)) {
        preview(target, pending.get(target));
        player.requestRender();
      }
    };
  }, [target]);

  function update(next: ColorNode[], transient = false) {
    const clip = target && originals.find(c => c.id === target);
    if (target && (!clip || trackLocked("video", clip.lane ?? 0))) return;
    player.togglePlayback(false);
    preview(target, next);
    player.requestRender();
    if (transient) return;
    pending.set(target, next);
    // A gesture produces one history item. The host flushes these writes before undo and delivery.
    queueInspectorEdit(Symbol("grade"), async () => {
      const value = next.length === 1 && !Object.keys(next[0]).length ? undefined : next;
      try {
        await edit(script => {
          for (const { look } of next) {
            if (look?.preset !== "custom" || script.recentLuts?.some(l => l.cube === look.cube)) continue;
            script.recentLuts = [look, ...(script.recentLuts ?? [])].slice(0, maxRecentLuts);
          }
          if (target) {
            script.video ??= structuredClone(originals);
            const item = script.video.find(c => c.id === target);
            if (!item) throw Error(t("cgMissing"));
            if (value) item.grade = value;
            else delete item.grade;
          } else if (value) script.timelineGrade = value;
          else delete script.timelineGrade;
        });
      } finally {
        if (pending.get(target) === next) pending.delete(target);
        if (drafts.peek().get(target) === next) preview(target);
        player.requestRender();
      }
    });
  }
  return { nodes, update };
}
