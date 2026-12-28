/// <reference types="vite/client" />
import type { FullSceneDescription } from "@motion-canvas/core";

import type { Context } from "../../../src/plugins/sdk";

export default function activate(ctx: Context) {
  const scenes = import.meta.glob<FullSceneDescription>("./scenes/Code*.tsx",
    { query: "?scene", import: "default" });
  for (const name of ctx.manifest.motions ?? []) {
    ctx.motion(name, scenes["./scenes/" + name + ".tsx"]);
  }
  return { load: () => import("./core") };
}
