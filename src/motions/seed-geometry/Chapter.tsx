import { Circle, makeScene2D, Txt } from "@motion-canvas/2d";
import { createSignal, easeOutCubic, useScene } from "@motion-canvas/core";
import { chapterFields } from "../../narration/motionFields";

export default makeScene2D(function* (view) {
  const vars = useScene().variables;
  const radius = vars.get("seedRadius", chapterFields.seedRadius.initial);
  const growth = createSignal(0);
  view.fill(vars.get("canvasColor", chapterFields.canvasColor.initial));
  view.add(new Circle({ size: () => radius() * 1.8, fill: "#ffe3af" }));
  for (let i = 0; i < 144; i++) {
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const distance = () => radius() * Math.sqrt(i / 144) * growth();
    view.add(new Circle({
      x: () => Math.cos(angle) * distance(), y: () => Math.sin(angle) * distance() - 60,
      size: () => radius() / 9 * growth(), fill: i % 13 ? "#ecba50" : "#c1de91",
    }));
  }
  view.add(new Txt({ text: vars.get("chapterText", chapterFields.chapterText.initial),
    fill: "#fcf4de", fontSize: 54, y: 325, letterSpacing: 8 }));
  yield* growth(1, 2, easeOutCubic);
});
