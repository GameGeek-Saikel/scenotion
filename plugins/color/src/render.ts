import { pipeline, ppmBytes } from "./managedColor";
import { outputPacker } from "./gpuPpm";
import type { Context } from "../../../src/plugins/sdk";
import { color } from "./color";
import { drafts, monitor, readGrade, releaseGradeSurfaces, renderGrade } from "./grading";

export default async function activate(ctx: Context) {
  const settings = ctx.exporting ? undefined : (await import("./ColorSettings")).default;
  const viewer = ctx.exporting ? undefined : await import("./ColorMonitor");
  const service = { apply: color, settings };
  const request = (window as Window & { __scenotionRequest?: import("../../../src/narration/delivery").FrameRequest }).__scenotionRequest;
  ctx.provide("color", service);
  return { ...service,
    stage: () => viewer?.wideDisplay() ? viewer.ColorMonitor : undefined,
    pipeline: (settings?: Parameters<typeof pipeline>[0]) => request?.nativeGraphics ? undefined : pipeline(settings),
    ppm: ppmBytes, rgb48: outputPacker(), readGrade, renderGrade, releaseGradeSurfaces, monitor,
    editing: () => !!(drafts.peek().size || monitor.bypass || monitor.inspect || monitor.source) };
}
