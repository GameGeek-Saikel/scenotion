/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Grid3X3, Maximize, Minus, Plus, Ratio, Scan } from "lucide-preact";
import {
  bound, coverFor, coverPresets, isLocked, isVisible, localizedArt, round, sizeKey, type Artwork, type Box, type BrushStroke, type Layer, type Point, type Size,
} from "../../../../src/narration/cover";
import { t } from "../../../../editor/i18n/messages";
import { deferRefreshWhile, error, state } from "../../../../editor/narration/studio";
import { art, aspectGuides, brushSize, chosen, draft, guides, ink, language, marked, patchLayer, select, selectedId, thirds, tool } from "./draft";
import { CompareView } from "../../../../editor/workspace/Comparison";
import { independent } from "../../../../editor/narration/compare";
import { CoverRenderer, localPoint, parentMatrix, world } from "./render";
import { Header } from "./Panels";
import { Icon, toolLabel } from "./Controls";

type Gesture = {
  move(at: Point, event: PointerEvent): void;
  finish(cancel: boolean): void;
};
function hit(a: Artwork, p: Point) {
  const top = [...a.layers].reverse().filter(l => !l.parent);
  for (const l of top) {
    if (l.hidden || l.locked || l.opacity === 0) continue;
    const candidates = l.kind === "group" ? a.layers.filter(i => i.parent === l.id).reverse() : [l];
    for (const item of candidates) {
      if (item.locked || item.hidden || item.opacity === 0) continue;
      const { x, y } = localPoint(a, item, p);
      if (x < 0 || y < 0 || x > 1 || y > 1) continue;
      if (item.kind === "ellipse" && Math.hypot(x - .5, y - .5) > .5) continue;
      if (item.mask) {
        const m = item.mask;
        const inside = m.ellipse ? Math.hypot((x - m.x) / m.w - .5, (y - m.y) / m.h - .5) <= .5
          : x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h;
        if (inside === !!m.invert) continue;
      }
      return item;
    }
  }
}

function overlay(a: Artwork, l: Layer, scale: number, box?: Box) {
  const { x, y, w, h } = box ?? { x: 0, y: 0, w: 1, h: 1 };
  const m = world(a, l).translate(x * l.w, y * l.h);
  m.e *= scale;
  m.f *= scale;
  return { width: l.w * w * scale, height: l.h * h * scale, transform: m.toString() };
}

function AspectGuides({ w, h, scale }: Size & { scale: number }) {
  const labels = { top: [] as number[], left: [] as number[] };
  return <div class="cv-aspects" aria-hidden="true">
    {coverPresets.map(preset => {
      if (preset.w * h === preset.h * w) return null;
      const fit = Math.min(w / preset.w, h / preset.h);
      const width = preset.w * fit / w, height = preset.h * fit / h;
      const wide = preset.w * h > preset.h * w;
      const edge = wide ? "left" : "top";
      const length = (wide ? h : w) * scale;
      const inset = length * (1 - (wide ? height : width)) / 2;
      // Use the other end of the frame if two nearby ratios would overlap.
      const label = [inset, length - inset].find(at =>
        labels[edge].every(other => Math.abs(other - at) >= (wide ? 14 : 30)));
      if (label !== undefined) labels[edge].push(label);
      return <div class="cv-aspect" data-ratio={preset.ratio} data-edge={edge} key={preset.ratio}
        style={{ width: width * 100 + "%", height: height * 100 + "%" }}>
        {label !== undefined && <span data-end={label !== inset}>{preset.ratio}</span>}
      </div>;
    })}
  </div>;
}

function CoverStage({ lang, editing, zoom, setZoom, pan, setPan, setFit }: {
  lang: string; editing: boolean; zoom: number; setZoom(value: number): void;
  pan: Point; setPan(at: Point): void; setFit(value: number): void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Gesture | undefined>(undefined);
  const [viewport, measure] = useState({ w: 640, h: 360 });
  const [preview, setPreview] = useState<Layer>();
  const [problem, setProblem] = useState("");
  const renderer = useRef(new CoverRenderer(state.value!.script.project));
  const painting = useRef(Promise.resolve());
  const script = draft.value, key = chosen.value;
  const base = useMemo(() => {
    const design = coverFor(script, lang);
    const size = design?.split && design.outputs.find(s => sizeKey(s) === key) || design?.outputs[0];
    return localizedArt(script, lang, size ?? { w: 1080, h: 1080 });
  }, [script, lang, key]);
  const a = preview ? { ...base, layers: base.layers.map(l => l.id === preview.id ? preview : l) } : base;
  const active = a.layers.find(l => l.id === selectedId.value && isVisible(a, l));
  const fit = Math.max(.01, Math.min((viewport.w - 68) / a.w, (viewport.h - 68) / a.h));
  const scale = fit * zoom;
  const quality = Math.min(1, Math.max(.1, scale * devicePixelRatio), 2560 / Math.max(a.w, a.h));
  useEffect(() => deferRefreshWhile(() => !!gesture.current), []);
  useLayoutEffect(() => {
    const watcher = new ResizeObserver(([entry]) => measure({ w: entry.contentRect.width, h: entry.contentRect.height }));
    watcher.observe(stage.current!);
    return () => watcher.disconnect();
  }, []);
  useLayoutEffect(() => { if (editing) setFit(fit); }, [fit, editing]);
  useEffect(() => {
    let stale = false;
    const id = requestAnimationFrame(() => {
      painting.current = painting.current.then(async () => {
        if (stale) return;
        const image = await renderer.current.render(a, lang, quality);
        if (stale || !canvas.current) return;
        canvas.current.width = image.width;
        canvas.current.height = image.height;
        canvas.current.getContext("2d")!.drawImage(image, 0, 0);
        setProblem("");
      }).catch(reason => { if (!stale) setProblem(t("cvRenderError") + " · " + String(reason)); });
    });
    return () => { stale = true; cancelAnimationFrame(id); };
  }, [base, preview, quality, lang]);

  function point(e: PointerEvent) {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
  }
  function down(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1 || gesture.current) return;
    e.preventDefault();
    const el = stage.current!;
    el.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
    const start = point(e);
    const mode = tool.peek();
    const handle = (e.target as HTMLElement).dataset.handle;
    if (mode === "pan" || e.button === 1) {
      gesture.current = {
        move: (_, m) => setPan({ x: pan.x + m.clientX - e.clientX, y: pan.y + m.clientY - e.clientY }),
        finish: cancel => { if (cancel) setPan(pan); },
      };
      return;
    }
    if (mode === "pick") {
      const image = canvas.current!;
      const [r, g, b, alpha] = image.getContext("2d")!.getImageData(
        Math.floor(start.x * image.width / a.w), Math.floor(start.y * image.height / a.h), 1, 1).data;
      if (alpha) {
        ink.value = "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("");
        if (active && !isLocked(a, active) && ["rect", "text", "ellipse"].includes(active.kind))
          patchLayer(active.id, { fill: ink.peek() });
      }
      return;
    }
    const target = mode === "move" && !handle ? hit(a, start) : active;
    if (!target) {
      if (mode === "move") select("");
      else error.value = t("cvChooseLayer");
      return;
    }
    if (isLocked(a, target)) return;
    select(target.id);
    const normalized = (p: Point) => {
      const at = localPoint(a, target, p);
      return { x: bound(at.x, 0, 1), y: bound(at.y, 0, 1) };
    };
    const first = normalized(start);
    if (mode === "select") {
      marked.value = undefined;
      gesture.current = {
        move(at) {
          const { x, y } = normalized(at);
          const w = Math.abs(first.x - x), h = Math.abs(first.y - y);
          marked.value = w && h ? { x: Math.min(first.x, x), y: Math.min(first.y, y), w, h } : undefined;
        },
        finish: cancel => { if (cancel) marked.value = undefined; },
      };
      return;
    }
    let update: Partial<Layer> | undefined;
    function apply(next: Partial<Layer>) {
      update = next;
      setPreview({ ...target!, ...next });
    }
    function finish(cancel: boolean) {
      if (update && !cancel && language.peek() === lang) patchLayer(target!.id, update);
      setPreview(undefined);
    }
    if (mode !== "move") {
      const stroke: BrushStroke = {
        mode: mode === "brush" ? "paint" : mode === "mask" ? "hide" : mode,
        color: ink.peek(), width: Math.min(128, brushSize.peek() / target.w), points: [], clip: marked.peek(),
      };
      const line = (p: Point) => {
        if (stroke.points.length >= 10000) return;
        const { x, y } = localPoint(a, target, p);
        stroke.points.push([Number(x.toFixed(5)), Number(y.toFixed(5))]);
        apply({ strokes: [...target.strokes ?? [], stroke] });
      };
      line(start);
      gesture.current = { move: line, finish };
      return;
    }
    const parent = parentMatrix(a, target).inverse();
    const initial = parent.transformPoint(start);
    const origin = localPoint(a, target, start);
    gesture.current = {
      move(at, event) {
        const p = parent.transformPoint(at);
        if (handle === "rotate") {
          const delta = Math.atan2(p.y - target.y, p.x - target.x) - Math.atan2(initial.y - target.y, initial.x - target.x);
          const angle = (target.angle ?? 0) + delta * 180 / Math.PI;
          apply({ angle: (event.shiftKey ? Math.round(angle / 15) * 15 : round(angle)) % 360 });
        } else if (handle && handle !== "move") {
          const local = localPoint(a, target, at);
          const sx = handle.includes("e") ? 1 : -1, sy = handle.includes("s") ? 1 : -1;
          let w = Math.max(1, target.w * (1 + (local.x - origin.x) * sx));
          let h = Math.max(1, target.h * (1 + (local.y - origin.y) * sy));
          if (event.shiftKey || target.kind === "group" || target.kind === "image" && !event.altKey) {
            const factor = Math.max(w / target.w, h / target.h);
            w = target.w * factor;
            h = target.h * factor;
          }
          w = bound(w, 1, 65536); h = bound(h, 1, 65536);
          const dx = (w - target.w) * sx * (target.flipX ? -1 : 1) / 2;
          const dy = (h - target.h) * sy * (target.flipY ? -1 : 1) / 2;
          const angle = (target.angle ?? 0) * Math.PI / 180;
          apply({ w: round(w), h: round(h),
            x: round(target.x + dx * Math.cos(angle) - dy * Math.sin(angle)),
            y: round(target.y + dy * Math.cos(angle) + dx * Math.sin(angle)),
            ...(target.fontSize && { fontSize: bound(round(target.fontSize * h / target.h), 1, 65536) }) });
        } else {
          let x = target.x + p.x - initial.x, y = target.y + p.y - initial.y;
          if (!event.altKey) {
            if (Math.abs(x - a.w / 2) * scale < 5) x = a.w / 2;
            if (Math.abs(y - a.h / 2) * scale < 5) y = a.h / 2;
          }
          apply({ x: round(bound(x, -100000, 100000)), y: round(bound(y, -100000, 100000)) });
        }
      }, finish,
    };
  }
  function end(cancel: boolean) {
    gesture.current?.finish(cancel);
    gesture.current = undefined;
  }
  return <div ref={stage} class="cv-stage" data-tool={tool.value} tabIndex={0}
      onPointerDown={down} onPointerMove={e => gesture.current?.move(point(e), e)}
      onPointerUp={() => end(false)} onPointerCancel={() => end(true)} onLostPointerCapture={() => end(true)}
      onWheel={e => {
        e.preventDefault();
        const z = bound(zoom * Math.exp(-e.deltaY / 600), .16, 12);
        const box = stage.current!.getBoundingClientRect();
        const dx = e.clientX - box.left - box.width / 2, dy = e.clientY - box.top - box.height / 2;
        setPan({ x: dx - (dx - pan.x) * z / zoom, y: dy - (dy - pan.y) * z / zoom });
        setZoom(z);
      }}>
      <div class="cv-paper" data-empty={!a.layers.length && !a.background} style={{ width: a.w * scale, height: a.h * scale,
        marginLeft: pan.x - a.w * scale / 2, marginTop: pan.y - a.h * scale / 2 }}>
        <canvas ref={canvas} aria-label={t("cvCanvas")} />
        {aspectGuides.value && <AspectGuides w={a.w} h={a.h} scale={scale} />}
        {guides.value && <i class="cv-safe" />}
        {thirds.value && <i class="cv-thirds" />}
        {active && (editing || !independent.value) && tool.value === "move" && !isLocked(a, active) &&
          <div class="cv-box" style={overlay(a, active, scale)}>
            {["nw", "ne", "se", "sw", "rotate"].map(h => <i data-handle={h} key={h} />)}
            <i data-handle="move" title={t("cvMove")} />
          </div>}
        {editing && marked.value && active && <div class="cv-mark" style={overlay(a, active, scale, marked.value)} />}
      </div>
      {problem && <p role="alert">{problem}</p>}
    </div>;
}

export function Canvas({ tools }: { tools: import("preact").ComponentChildren }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [fit, setFit] = useState(1);
  const a = art.value;
  const scale = zoom * fit;
  const reset = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  useEffect(reset, [a.w, a.h]);
  return <DockCard name="canvas" class="card cv-canvas">
    <Header name="canvas">
      <h2>{t("cvCanvas")}</h2>{tools}
      <span class="grow" />
      <Icon label={t("cvAspectGuides")} active={aspectGuides.value}
        onClick={() => aspectGuides.value = !aspectGuides.value}><Ratio /></Icon>
      <Icon label={t("cvGrid")} active={thirds.value} onClick={() => thirds.value = !thirds.value}><Grid3X3 /></Icon>
      <Icon label={t("cvSafe")} active={guides.value} onClick={() => guides.value = !guides.value}><Scan /></Icon>
    </Header>
    <CompareView cover>{(lang, editing) => <CoverStage {...{ lang, editing, zoom, setZoom, pan, setPan, setFit }} />}</CompareView>
    <footer>
      <small>{toolLabel(tool.value)}</small>
      <div class="grow" />
      <Icon label={t("cvMinus")} onClick={() => setZoom(Math.max(.16, zoom / 1.2))}><Minus /></Icon>
      <input type="range" min={.16} max={12} step={.01} aria-label={t("cvZoom")} value={zoom}
        onInput={e => setZoom(+e.currentTarget.value)} />
      <Icon label={t("cvPlus")} onClick={() => setZoom(Math.min(12, zoom * 1.2))}><Plus /></Icon>
      <button class="cv-percent" onClick={() => setZoom(1 / fit)}>{Math.round(scale * 100)}%</button>
      <Icon label={t("cvFit")} onClick={reset}><Maximize /></Icon>
    </footer>
  </DockCard>;
}
