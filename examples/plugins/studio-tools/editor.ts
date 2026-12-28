import type { Context, Appearance } from "../../../src/plugins/sdk";

export default function activate(ctx: Context) {
  const appearance = ctx.service<Appearance>("scenotion.appearance")!;
  ctx.command("Amber accent", () => appearance.setAccent("#f4bd72"));
}
