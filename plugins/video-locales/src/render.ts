import { videoLanguages } from "../../../src/narration/model";
import type { Cliff, Context } from "../../../src/plugins/sdk";
import { zhCN, extraScenes } from "../../../src/i18n/scenes.generated";

export default async function activate(ctx: Context) {
  const core = ctx.service<Cliff>("scenotion.cliff")!;
  if (!core?.read) throw Error("CLIFF service unavailable");
  function register(locale: string, messages: Record<string, string>) {
    // Keep only supplied keys, so partial resource packs can be layered.
    ctx.sceneMessages(locale, messages);
  }
  register("zh-CN", zhCN);
  for (const [tag, messages] of Object.entries(extraScenes)) register(tag, messages);
  const settings = ctx.exporting ? undefined : (await import("./VideoSettings")).default;
  const service = { languages: videoLanguages, register, settings };
  ctx.provide("video", service);
  return service;
}
