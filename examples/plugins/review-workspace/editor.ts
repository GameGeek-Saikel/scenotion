import type { Context } from "../../../src/plugins/sdk";
import type { EditorHost } from "../../../src/plugins/extensions";

export default function activate(ctx: Context) {
  if (!ctx.project) return;
  const { h, hooks } = ctx;
  const play = async () => (await ctx.editorHost()).player.togglePlayback();
  const step = (delta: number) => async () => {
    const { player } = await ctx.editorHost();
    player.togglePlayback(false);
    player.requestSeek(player.clampRange(player.onFrameChanged.current + delta));
  };
  ctx.shortcut("Space", "播放或暂停", play);
  ctx.shortcut("ArrowLeft", "上一帧", step(-1));
  ctx.shortcut("ArrowRight", "下一帧", step(1));
  ctx.style(`
    .sn.review { position: fixed; inset: 0; box-sizing: border-box; display: grid; place-items: stretch; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; padding: 20px; gap: 16px; }
    .review .picture { position: relative; min-height: 0; }
    .review .picture > div { position: absolute; inset: 0; }
    .review canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
    .review footer { display: flex; justify-content: center; align-items: center; gap: 12px; }
  `);
  ctx.view("workspace", function Review() {
    const [host, setHost] = hooks.useState<EditorHost>();
    hooks.useEffect(() => { void ctx.editorHost().then(setHost); }, []);
    if (!host) return null;
    return h("main", { class: "sn review" },
      h("div", { class: "picture" }, h(host.PreviewStage, {})),
      h("footer", {},
        h("button", { onClick: step(-1) }, "上一帧"),
        h("button", { class: "primary", onClick: play }, "播放或暂停"),
        h("button", { onClick: step(1) }, "下一帧"),
        h(host.PluginButton, {})));
  });
}
