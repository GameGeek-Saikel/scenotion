import { makeScene2D, Node } from "@motion-canvas/2d";
import { createSignal, linear } from "@motion-canvas/core";
import { getLocale } from "../i18n";

const ease = (x: number) => .5 - .5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));

// A transparent title negative. The second nine seconds form the closing shot.
export default makeScene2D(function* (view) {
  const clock = createSignal(0);
  class Titles extends Node {
    protected override draw(c: CanvasRenderingContext2D) {
      const zh = getLocale() === "zh-CN";
      const end = clock() >= 9;
      const t = clock() % 9;
      const rise = ease((t - .2) / 1.7);
      const alpha = rise * (1 - ease((t - 6.8) / 1.9));
      const { width, height } = c.canvas;
      c.save();
      c.setTransform(width / 1920, 0, 0, height / 1080, 0, 0);
      if (end) {
        c.fillStyle = "#060d13";
        c.fillRect(0, 0, 1920, 1080);
        c.translate(960, 460);
        c.rotate(-t * .032);
        for (let i = 1; i <= 987; i++) {
          const a = i * Math.PI * (3 - Math.sqrt(5));
          const r = Math.sqrt(320 * 320 + 490 * i) * (1 + .13 * ease(t / 9));
          c.globalAlpha = (1 - ease((t - 6) / 2.9)) * (.25 + .22 * Math.cos(a * 5 + t + r * .01));
          c.fillStyle = i % 5 ? "#faca7a" : "#bbe4df";
          c.beginPath();
          c.ellipse(r * Math.cos(a), r * Math.sin(a), 8, 3, a + .8, 0, 2 * Math.PI);
          c.fill();
        }
        c.rotate(t * .032);
        c.translate(-960, -460);
      } else {
        const shade = c.createLinearGradient(0, 0, 1320, 0);
        shade.addColorStop(0, "#020a11ed");
        shade.addColorStop(.58, "#020a1188");
        shade.addColorStop(1, "#020a1100");
        c.fillStyle = shade;
        c.globalAlpha = 1 - ease((t - 6.7) / 2.3);
        c.fillRect(0, 0, 1920, 1080);
      }
      c.globalAlpha = alpha;
      c.translate(end ? 960 : 147, (end ? 452 : 510) + (1 - rise) * 32);
      c.textAlign = end ? "center" : "left";
      c.fillStyle = "#f1bf70";
      c.font = "28px Georgia, serif";
      c.fillText(end ? "1 3 7 . 5 0 8 °" : "H E L I A N T H U S     /     0 1", 0, -93);
      c.fillStyle = "#fff7e9";
      c.font = (end ? 78 : 106) + 'px Georgia, "Songti SC", SimSun, serif';
      c.letterSpacing = (zh ? 8 : 3) + "px";
      c.fillText(zh ? "一粒种子的几何" : "Seed Geometry", 0, 45);
      c.fillStyle = "#f1bf70";
      const line = 168 * ease(t / 3);
      c.fillRect(end ? -line / 2 : 0, 112, line, 3);
      c.restore();
    }
  }
  view.add(new Titles({}));
  yield* clock(18, 18, linear);
});
