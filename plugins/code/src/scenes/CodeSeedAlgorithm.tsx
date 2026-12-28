import { type Code, lines, makeScene2D, Node, Txt } from "@motion-canvas/2d";
import { createRef, waitFor } from "@motion-canvas/core";
import { CodeStage, createCodeTransition } from "../core";
import { getLocale } from "../../../../src/i18n";
import { presetTitle } from "../core/presetTitle";

const loop = `const turn = Math.PI * (3 - Math.sqrt(5));
for (let n = 0; n < 610; n++) {
  const angle = n * turn;
  const radius = 16 * Math.sqrt(n);`;

export default makeScene2D(function* (view) {
  view.fill("#08131c");
  const stage = new Node({ scale: () => view.size().x / 2060 });
  view.add(stage);
  stage.add(new Txt({ text: presetTitle(() => getLocale() === "zh-CN" ? "从极坐标到画面" : "From polar coordinates to pixels"),
    y: -365, fontSize: 64, fill: "#f2c27e" }));
  const code = createRef<Code>();
  const transition = createCodeTransition("smooth");
  stage.add(
    <CodeStage codeRef={code} code={loop + "\n}"} nextCode={loop + `
  const x = radius * Math.cos(angle);
  const y = radius * Math.sin(angle);
  dot(x, y);
}`} transition={transition} filename="sunflower.ts" language="ts"
      height={530} width={1450} fontSize={40} focus={lines(4, 6)} lineCountHint={8} />,
  );
  yield* code().selection(lines(0), .35);
  yield* waitFor(.75);
  yield* code().selection(lines(1, 2), .4);
  yield* waitFor(.8);
  yield* code().selection(lines(3), .4);
  yield* waitFor(.8);
  yield* transition.play(1.1);
  yield* code().selection(lines(4, 5), .55);
  yield* waitFor(1.2);
  yield* code().selection(lines(6), .5);
  yield* waitFor(1);
  yield* code().selection(lines(0, 7), .5);
  yield* waitFor(1);
});
