/** @jsxImportSource preact */
import { useLayoutEffect, useRef } from "preact/hooks";
import { transitionParams, type TransitionPreset } from "../../../../src/narration/transitions";
import { runtime } from "../../../../editor/plugins/state";

function scene(day: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 90;
  const ctx = canvas.getContext("2d")!;
  const sky = ctx.createLinearGradient(0, 0, 0, 90);
  sky.addColorStop(0, day ? "#ee795a" : "#153366");
  sky.addColorStop(1, day ? "#ffeab0" : "#85ebda");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 160, 90);
  ctx.fillStyle = day ? "#fff5ce" : "#e7ffff";
  ctx.beginPath();
  ctx.arc(day ? 116 : 39, day ? 33 : 27, day ? 17 : 11, 0, 2 * Math.PI);
  ctx.fill();
  if (!day) for (const [x, y] of [[12, 12], [70, 29], [87, 9], [116, 20], [138, 11], [48, 5]])
    ctx.fillRect(x, y, 2, 2);
  if (day) { ctx.translate(160, 0); ctx.scale(-1, 1); }
  ctx.fillStyle = day ? "#ce5d44" : "#257a89";
  ctx.fill(new Path2D("M0 64L28 48L62 65L110 31L160 60V90H0Z"));
  ctx.fillStyle = day ? "#793841" : "#132e50";
  ctx.fill(new Path2D("M0 54L56 75L111 57L160 73V90H0Z"));
  return canvas;
}

let pair: HTMLCanvasElement[];
export function Thumbnail({ preset }: { preset: TransitionPreset }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = ref.current!.getContext("2d")!;
    if (preset.kind === "audio") {
      const curve = preset.curve;
      context.fillStyle = "#142433";
      context.fillRect(0, 0, 160, 90);
      for (const incoming of [false, true]) {
        context.strokeStyle = incoming ? "#68f3c5" : "#91b7ff";
        context.lineWidth = 5;
        context.beginPath();
        const samples = typeof curve === "string" ? undefined : incoming ? curve.incoming : curve.outgoing;
        for (let i = 0; i <= 128; i++) {
          const p = i / 128;
          const x = incoming ? p : 1 - p;
          let gain = curve === "equalPower" ? Math.sin(x * Math.PI / 2) : x;
          if (samples) {
            const index = p * (samples.length - 1);
            const first = Math.floor(index);
            gain = samples[first] + (index - first) * ((samples[first + 1] ?? samples[first]) - samples[first]);
          }
          context.lineTo(10 + 140 * p, 76 - 62 * gain);
        }
        context.stroke();
      }
      return;
    }
    const render = runtime.transitionRenderers.get(preset.id);
    if (!render) return;
    pair ??= [scene(false), scene(true)];
    const params = transitionParams(preset, { preset: preset.id, duration: preset.duration });
    const button = ref.current!.closest("button")!;
    let frame = 0;
    function draw(progress: number) {
      context.reset();
      try {
        render!({ context, progress, seconds: progress * preset.duration, locale: document.documentElement.lang,
          params, outgoing: pair[0], incoming: pair[1] });
      } catch {
        context.reset();
        context.drawImage(pair[0], 0, 0);
      }
    }
    function stop() {
      cancelAnimationFrame(frame);
      draw(/\/(black|white)$/.test(preset.id) ? 0.28 : 0.5);
    }
    function play() {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const start = performance.now();
      const update = (now: number) => {
        draw(Math.max(0, Math.min(1, ((now - start) % 1700 - 240) / 1220)));
        frame = requestAnimationFrame(update);
      };
      frame = requestAnimationFrame(update);
    }
    stop();
    button.addEventListener("pointerenter", play);
    button.addEventListener("pointerleave", stop);
    button.addEventListener("dragstart", stop);
    return () => {
      cancelAnimationFrame(frame);
      button.removeEventListener("pointerenter", play);
      button.removeEventListener("pointerleave", stop);
      button.removeEventListener("dragstart", stop);
    };
  }, [preset]);
  return <canvas ref={ref} width={160} height={90} aria-hidden="true" />;
}
