export default function activate(ctx) {
  ctx.onFrame(({ context }) => {
    context.fillStyle = "#f4bd72";
    context.fillRect(0, 0, context.canvas.width, ctx.settings.height);
  });
}
