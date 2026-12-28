import type { MathService } from "../../../src/plugins/sdk";

export default function activate(): MathService {
  return {
    load: () => import("./core"),
    createScene: async scene => (await import("../../../editor/plugins/projectMotions")).createScene(scene),
  };
}
