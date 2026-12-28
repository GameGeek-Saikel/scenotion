import { pipeline, ppmBytes } from "./managedColor";
import type { Context } from "../../../src/plugins/sdk";
import { color } from "./color";
import { drafts, monitor, readGrade, renderGrade } from "./grading";

export default async function activate(ctx: Context) {
  const settings = ctx.exporting ? undefined : (await import("./ColorSettings")).default;
  const viewer = ctx.exporting ? undefined : await import("./ColorMonitor");
  const service = { apply: color, settings };
  ctx.provide("color", service);
  return { ...service,
    stage: () => viewer?.wideDisplay() ? viewer.ColorMonitor : undefined,
    pipeline: (settings?: Parameters<typeof pipeline>[0]) => (window as Window & { __scenotionRequest?: import("../../../src/narration/delivery").FrameRequest }).__scenotionRequest?.nativeGraphics ? undefined : pipeline(settings),
    ppm: ppmBytes, readGrade, renderGrade, monitor,
    editing: () => !!(drafts.peek().size || monitor.bypass || monitor.inspect || monitor.source) };
}
