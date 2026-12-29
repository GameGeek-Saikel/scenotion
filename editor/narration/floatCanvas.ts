const floating = new WeakSet<HTMLCanvasElement>();
export function isFloat(canvas: HTMLCanvasElement) { return floating.has(canvas); }

export function floatContext(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { colorType: "float16" } as CanvasRenderingContext2DSettings)!;
  if (!floating.has(canvas)) {
    const attrs = ctx.getContextAttributes() as { colorType?: string };
    if (attrs.colorType !== "float16") throw Error("Managed color requires a float16 Canvas 2D context");
    floating.add(canvas);
  }
  return ctx;
}

// The shell reports this after the upload queue drains. Closing a page in
// the middle of a frame POST can leave the host unable to resume safely.
export class RenderContextLost extends Error {}

const modes = new WeakMap<WebGL2RenderingContext, string>();
export function floatBuffer(gl: WebGL2RenderingContext, wide: boolean) {
  function unavailable(message: string): never {
    const yuv = window.__scenotionRequest?.yuv420;
    if (gl.isContextLost() || (yuv && !yuv.reducedQueue)) throw new RenderContextLost(message);
    throw Error(message);
  }
  if (gl.isContextLost()) unavailable("WebGL context lost");
  const key = [wide,gl.canvas.width,gl.canvas.height].join("/");
  if (modes.get(gl) === key || (!wide && !modes.has(gl))) return;
  const target = gl as WebGL2RenderingContext & {
    drawingBufferStorage(format: number, width: number, height: number): void;
  };
  if (wide && (!target.drawingBufferStorage || !gl.getExtension("EXT_color_buffer_float")))
    unavailable("Managed color requires RGBA16F WebGL 2 support");
  target.drawingBufferStorage(wide ? gl.RGBA16F : gl.RGBA8,gl.canvas.width,gl.canvas.height);
  if (wide && gl.getParameter(gl.RED_BITS) < 16) unavailable("Float16 drawing buffer unavailable");
  if (wide) modes.set(gl,key);
  else modes.delete(gl);
}
