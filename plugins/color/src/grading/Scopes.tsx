/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { GradeHeader } from "./Panels";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Activity } from "lucide-preact";
import { useApplication } from "@scenotion/ui";
import { monitor } from "../grading";
import { t } from "../../../../editor/i18n/messages";
import { observePlot } from "./plotSize";

const modes = ["wave", "parade", "vector", "histogram"] as const;
type Scope = typeof modes[number];
const colors = ["#ff7277", "#66e391", "#72a8ff"];
const luma = (r: number, g: number, b: number) => .2126 * r + .7152 * g + .0722 * b;

function plot(ctx: CanvasRenderingContext2D, mode: Scope, frame: ImageData, ratio: number) {
  const { width: w, height: h } = ctx.canvas;
  const vector = mode === "vector", hist = mode === "histogram";
  ctx.fillStyle = "#101216";
  ctx.fillRect(0, 0, w, h);
  const field = ctx.getImageData(0, 0, w, h);
  const data = field.data;
  const bins = new Uint32Array(256 * 3);
  const left = vector || hist ? 0 : 32 * ratio, top = 14 * ratio;
  const width = w - left - 10 * ratio, height = h - 2 * top;
  const radius = Math.min(w, h) * .445;
  const toY = (v: number) => Math.round(top + height * (1 - v / 255));
  const toX = (v: number) => Math.round(left + v * (width - 1));
  const point = (r: number, b: number, y: number) => [
    Math.round(w / 2 + radius * (b - y) / (1 - .0722)),
    Math.round(h / 2 - radius * (r - y) / (1 - .2126)),
  ] as const;
  for (let i = 0; i < frame.data.length; i += 4) {
    const r = frame.data[i], g = frame.data[i + 1], b = frame.data[i + 2];
    const lum = luma(r, g, b);
    const col = (i / 4 % frame.width) / frame.width;
    if (hist) {
      bins[r]++; bins[256 + g]++; bins[512 + b]++;
    } else if (mode === "parade") {
      for (let c = 0; c < 3; c++) {
        const offset = 4 * (w * toY(frame.data[i + c]) + toX((col + c) / 3));
        data[offset + c] += 48;
        data[offset + (c + 1) % 3] = Math.min(90, data[offset + (c + 1) % 3] + 9);
        data[offset + (c + 2) % 3] = Math.min(90, data[offset + (c + 2) % 3] + 9);
      }
    } else {
      const [x, y] = vector ? point(r, b, lum) : [toX(col), toY(lum)];
      const offset = 4 * (w * y + x);
      for (let c = 0; c < 3; c++)
        data[offset + c] += vector ? 7 + frame.data[i + c] / 8 : 36;
    }
  }
  ctx.putImageData(field, 0, 0);
  ctx.lineWidth = ratio;
  ctx.font = 11 * ratio + "px system-ui";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#a8afbc";
  ctx.strokeStyle = "#b8c3d63d";
  ctx.beginPath();
  if (vector) {
    ctx.moveTo(w / 2 - radius, h / 2); ctx.lineTo(w / 2 + radius, h / 2);
    ctx.moveTo(w / 2, h / 2 - radius); ctx.lineTo(w / 2, h / 2 + radius);
    for (const r of [.25, .5, .75, 1]) {
      ctx.moveTo(w / 2 + r * radius, h / 2);
      ctx.arc(w / 2, h / 2, r * radius, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.textAlign = "center";
    for (const [i, label] of ["R", "Y", "G", "C", "B", "M"].entries()) {
      const r = [0, 1, 5].includes(i) ? 255 : 0, g = [1, 2, 3].includes(i) ? 255 : 0, b = i > 2 ? 255 : 0;
      const [x, y] = point(r, b, luma(r, g, b));
      ctx.fillStyle = ctx.strokeStyle = "hsl(" + i * 60 + " 90% 73%)";
      ctx.strokeRect(x - 4 * ratio, y - 4 * ratio, 8 * ratio, 8 * ratio);
      ctx.fillText(label, x + Math.sign(x - w / 2) * 11 * ratio, y);
    }
  } else {
    ctx.textAlign = "right";
    for (let i = 0; i <= 4; i++) {
      const y = top + height * i / 4;
      ctx.moveTo(left, y); ctx.lineTo(left + width, y);
      if (!hist) ctx.fillText(String(100 - i * 25), left - 6 * ratio, y);
    }
    const divisions = mode === "parade" ? 3 : 8;
    for (let i = 0; i <= divisions; i++) {
      const x = toX(i / divisions);
      ctx.moveTo(x, top); ctx.lineTo(x, h - top);
    }
    ctx.stroke();
    if (hist) {
      const peak = Math.sqrt(Math.max(1, ...bins));
      ctx.globalCompositeOperation = "screen";
      for (let c = 0; c < 3; c++) {
        ctx.beginPath();
        ctx.moveTo(0, top + height);
        for (let x = 0; x < 256; x++)
          ctx.lineTo(toX(x / 255), top + height * (1 - Math.sqrt(bins[c * 256 + x]) / peak));
        ctx.strokeStyle = colors[c];
        ctx.stroke();
        ctx.lineTo(toX(1), top + height);
        ctx.fillStyle = colors[c] + "65";
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
    }
  }
}

export function Scopes() {
  const { player } = useApplication();
  const [mode, set] = useState<Scope>("wave");
  const output = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const out = output.current!;
    const sample = document.createElement("canvas");
    const ctx = sample.getContext("2d", { willReadFrequently: true })!;
    const scope = out.getContext("2d", { willReadFrequently: true })!;
    let sampled = false, next = 0, timer: number | undefined, ratio = 1;
    const paint = () => {
      if (sampled && out.width > 60 && out.height > 50)
        plot(scope, mode, ctx.getImageData(0, 0, sample.width, sample.height), ratio);
      next = performance.now() + 66;
      timer = undefined;
    };
    const disconnect = observePlot(out, size => {
      // Bound the pixel buffer when a scope occupies an entire monitor.
      ratio = Math.min(size.ratio, Math.sqrt(2500000 / (size.width * size.height)));
      out.width = Math.round(size.width * ratio);
      out.height = Math.round(size.height * ratio);
      window.clearTimeout(timer);
      paint();
    });
    monitor.frame = canvas => {
      const columns = Math.min(1200, Math.max(480, out.width));
      const scale = Math.min(1, columns / canvas.width, 480 / canvas.height);
      const w = Math.max(1, Math.round(canvas.width * scale)), h = Math.max(1, Math.round(canvas.height * scale));
      if (sample.width !== w || sample.height !== h) { sample.width = w; sample.height = h; }
      ctx.drawImage(canvas, 0, 0, w, h);
      sampled = true;
      timer ??= window.setTimeout(paint, Math.max(0, next - performance.now()));
    };
    player.requestRender();
    return () => {
      disconnect();
      window.clearTimeout(timer);
      monitor.frame = undefined;
    };
  }, [mode]);
  return <DockCard name="scopes" class="card cg-scope">
    <GradeHeader name="scopes"><Activity /><strong>{t("cgScopes")}</strong><span class="grow" />
      <select name="scope" aria-label={t("cgScopes")} value={mode} onChange={e => set(e.currentTarget.value as Scope)}>
        {modes.map(m => <option value={m}>{t("cg_" + m)}</option>)}
      </select></GradeHeader>
    <canvas ref={output} aria-label={t("cg_" + mode)} />
  </DockCard>;
}
