import { capacity, PreviewCache } from "./previewCache";
import type { Context } from "../../../src/plugins/sdk";
import { lazy } from "preact/compat";

export default function activate(ctx: Context) {
  const cache = new PreviewCache();
  ctx.onDispose(() => { cache.offer(undefined); void cache.cancel(); });
  return {
    cache, capacity,
    CodecPanel: lazy(async () => ({ default: (await import("../../formats/src/CodecPanel")).CodecPanel })),
  };
}
