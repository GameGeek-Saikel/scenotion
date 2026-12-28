import type { Context } from "../../../src/plugins/sdk";

export default function activate(ctx: Context) {
  ctx.transition("example.iris/circle", ({ context, outgoing, incoming, progress, params }) => {
    const { width, height } = context.canvas;
    const x = width * params.center / 100;
    const radius = Math.hypot(Math.max(x, width - x), height / 2);
    context.drawImage(outgoing, 0, 0);
    context.beginPath();
    context.arc(x, height / 2, progress * radius, 0, 2 * Math.PI);
    context.clip();
    context.clearRect(0, 0, width, height);
    context.drawImage(incoming, 0, 0);
  });
}
