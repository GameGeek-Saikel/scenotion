import { makeProject } from "@motion-canvas/core";
import { sampleProject } from "../narration/sample";
import chapter from "../motions/seed-geometry/Chapter?scene";

export default makeProject({
  name: sampleProject.name,
  scenes: [chapter],
  experimentalFeatures: true,
});
