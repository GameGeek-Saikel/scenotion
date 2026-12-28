import { useApplication } from "@scenotion/ui";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import type { ColorNode, Look } from "../../../../src/narration/grading";
import { monitor, renderThumbnail } from "../grading";
import { state } from "../../../../editor/narration/studio";
import { floatContext } from "../../../../editor/narration/floatCanvas";
import { runtime } from "../../../../editor/plugins/state";
import { lookId } from "./Library";
import { observePlot } from "./plotSize";

// Render the same node operations on a small copy of the selected layer.
export function useThumbnails(target: string, nodes: ColorNode[], looks: (Look | undefined)[], index: number) {
  const { player } = useApplication();
  const root = useRef<HTMLDivElement>(null);
  const histogram = useMemo(() => signal<ImageData | undefined>(undefined), [target, index]);
  const latest = useRef({ nodes, looks });
  latest.current = { nodes, looks };
  useLayoutEffect(() => {
    const project = state.peek()!.script.project;
    const source = document.createElement("canvas");
    const copy = floatContext(source);
    const display = document.createElement("canvas");
    const output = display.getContext("2d")!;
    let timer: number | undefined, alive = true, next = 0, revision = 0;
    async function draw() {
      if (!next) return;
      const version = ++revision;
      const { nodes, looks } = latest.current;
      const work = document.createElement("canvas");
      work.width = source.width;
      work.height = source.height;
      const ctx = floatContext(work);
      const pipeline = runtime.grading?.pipeline(state.peek()?.script.settings);
      function put(selector: string) {
        const el = root.current?.querySelector<HTMLCanvasElement>(selector);
        if (!alive || version !== revision || !el) return;
        const density = Math.min(2, devicePixelRatio);
        const width = Math.min(640, Math.ceil(el.clientWidth * density));
        if (!width) return;
        if (el.width !== width) {
          el.width = width;
          el.height = Math.round(width * 9 / 16);
        }
        const out = el.getContext("2d")!;
        out.imageSmoothingQuality = "high";
        const scale = Math.min(el.width / work.width, el.height / work.height);
        const w = work.width * scale, h = work.height * scale;
        out.clearRect(0, 0, el.width, el.height);
        // Node inputs are in the working color space. Only convert the displayed copy.
        if (pipeline) {
          if (display.width !== work.width || display.height !== work.height) {
            display.width = work.width;
            display.height = work.height;
          }
          pipeline.display(work, output);
        }
        out.drawImage(pipeline ? display : work, (el.width - w) / 2, (el.height - h) / 2, w, h);
      }
      const library = root.current?.querySelector(".cg-library-grid");
      const bounds = library?.getBoundingClientRect();
      for (const look of looks) {
        if (!alive || version !== revision) return;
        const selector = '[data-look="' + lookId(look) + '"]';
        const rect = library?.querySelector(selector)?.getBoundingClientRect();
        if (!rect || !bounds || rect.top > bounds.bottom || rect.bottom < bounds.top) continue;
        ctx.clearRect(0, 0, work.width, work.height);
        ctx.drawImage(source, 0, 0);
        if (look) {
          try { await renderThumbnail(ctx, project, { look }, pipeline?.working.space); }
          catch { continue; }
        }
        put(selector);
      }
      ctx.clearRect(0, 0, work.width, work.height);
      ctx.drawImage(source, 0, 0);
      for (const [i, node] of nodes.entries()) {
        if (!alive || version !== revision) return;
        if (i === index) histogram.value = ctx.getImageData(0, 0, work.width, work.height);
        await renderThumbnail(ctx, project, node, pipeline?.working.space);
        put('[data-node="' + i + '"]');
      }
    }
    const refresh = () => {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        void draw().catch(() => { /* The main renderer reports missing LUTs. */ });
      }, player.onStateChanged.current.paused ? 50 : 0);
    };
    const library = root.current?.querySelector(".cg-library");
    let stillWidth = 320;
    monitor.source = { target, capture(canvas) {
      const paused = player.onStateChanged.current.paused;
      if (!paused && performance.now() < next) return;
      next = performance.now() + 350;
      const width = paused ? stillWidth : 256;
      const scale = Math.min(1, width / canvas.width, width * 9 / 16 / canvas.height);
      const w = Math.max(1, Math.round(canvas.width * scale)), h = Math.max(1, Math.round(canvas.height * scale));
      if (source.width !== w || source.height !== h) { source.width = w; source.height = h; }
      copy.clearRect(0, 0, w, h);
      copy.imageSmoothingQuality = paused ? "high" : "low";
      copy.drawImage(canvas, 0, 0, w, h);
      refresh();
    } };
    const observer = new MutationObserver(refresh);
    if (library) observer.observe(library, { childList: true, subtree: true });
    const disconnect = library && observePlot(library, ({ width, ratio }) => {
      stillWidth = Math.min(640, Math.max(320, Math.ceil(width * ratio / 2)));
      player.requestRender();
      refresh();
    });
    const unsubscribe = player.onStateChanged.subscribe(({ paused }) => {
      if (paused) player.requestRender();
    });
    library?.addEventListener("scroll", refresh, true);
    player.requestRender();
    return () => {
      alive = false;
      observer.disconnect();
      disconnect?.();
      unsubscribe();
      library?.removeEventListener("scroll", refresh, true);
      window.clearTimeout(timer);
      monitor.source = undefined;
    };
  }, [target, index]);
  return { root, histogram };
}
