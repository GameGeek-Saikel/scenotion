import { projectPreflight } from "../../../../src/narration/preflight.ts";
import type { Studio } from "../../../../src/narration/timeline";

export function preflight(state: Studio) {
  return {
    ...projectPreflight(state),
    next: ["project_context: warnings by locale", "review_media: timeline frames and mixes", "render_video: short draft"],
  };
}
