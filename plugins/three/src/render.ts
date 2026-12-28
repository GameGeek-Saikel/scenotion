import type { Context, ThreeService } from "../../../src/plugins/sdk";

export default function activate(ctx: Context): ThreeService {
  let module: typeof import("./core") | undefined;
  ctx.onDispose(() => module?.releaseRenderer());
  return {
    load: async () => {
      module ??= await import("./core");
      await module.prepareRenderer();
      return module;
    },
    createScene: async scene => (await import("../../../editor/plugins/projectMotions")).createScene(scene),
  };
}
