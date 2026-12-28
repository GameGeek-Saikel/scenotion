// Browser-only entry, bundled independently of the editor. No project state or host APIs.
import * as core from "@motion-canvas/core";
import * as two from "@motion-canvas/2d";
import * as jsx from "@motion-canvas/2d/lib/jsx-runtime";
import { ReadOnlyTimeEvents } from "@motion-canvas/core/lib/scenes/timeEvents";
import * as three from "three/webgpu";
import * as standard from "three";
import * as spatial from "../plugins/three/src/core";
import * as math from "../plugins/math/src/core";
import { liveEncoder } from "./nativeLive.mjs";

export function stage({ width, height, fps, locale, variables, requires, duration }) {
  const modules = {
    "@motion-canvas/core": core,
    "@motion-canvas/2d": two,
    "@motion-canvas/2d/lib/jsx-runtime": jsx,
    "@scenotion/scene": Object.freeze({ locale, duration, fps, variables: Object.freeze(variables) }),
  };
  if (requires.includes("scenotion.three"))
    Object.assign(modules, {
      "three/webgpu": three,
      three: standard,
      "@scenotion/three": spatial,
    });
  if (requires.includes("scenotion.math")) modules["@scenotion/math"] = math;
  const load = (name) => {
    if (!Object.hasOwn(modules, name)) throw Error("Module is not enabled: " + String(name));
    return modules[name];
  };
  const module = { exports: {} };
  return async function install(factory) {
    delete globalThis.prepareNative;
    factory(module, module.exports, load);
    const spec = module.exports.default;
    if (!spec || spec.klass !== two.Scene2D || typeof spec.config !== "function")
      throw Error("Export a Motion Canvas makeScene2D scene");
    const logger = new core.Logger();
    let fault;
    logger.onLogged.subscribe((event) => {
      if (event.level === "error") fault = Error(String(event.message) + "\n" + (event.stack ?? ""));
      if (event.level === "warn") console.warn(event.message);
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const playback = new core.PlaybackManager();
    playback.fps = fps;
    playback.state = core.PlaybackState.Rendering;
    const scene = new spec.klass({
      ...spec,
      name: "NativeMotion",
      experimentalFeatures: true,
      meta: spec.meta.clone(),
      onReplaced: new core.ValueDispatcher(spec),
      logger,
      size: new core.Vector2(1920, (1920 * height) / width),
      resolutionScale: width / 1920,
      playback: new core.PlaybackStatus(playback),
      timeEventsClass: ReadOnlyTimeEvents,
      sharedWebGLContext: new core.SharedWebGLContext(logger),
    });
    scene.variables.updateSignals(variables);
    playback.setup([scene]);
    await playback.recalculate();
    await playback.reset();
    if (fault) throw fault;
    if (!Number.isFinite(playback.duration) || playback.duration < 1)
      throw Error("Empty scene. Yield an animation or waitFor(duration).");
    const encodeLive = liveEncoder(width, height, fps);
    globalThis.drawNative = async (frame, transfer = false, live = false) => {
      const selected = Math.min(playback.duration - 1, frame);
      if (playback.frame !== selected) await playback.seek(selected);
      ctx.reset();
      await scene.render(ctx);
      if (fault) throw fault;
      if (ctx.isContextLost()) throw Error("Canvas context lost");
      const avc = live && (await encodeLive(canvas, spatial.rendererDevice()));
      return {
        frame: selected,
        frames: playback.duration,
        backend: spatial.rendererBackend() ?? "Canvas2D",
        adapter: spatial.rendererAdapter(),
        ...(transfer
          ? { bitmap: await createImageBitmap(canvas) }
          : avc
            ? { avc }
            : { png: canvas.toDataURL("image/png").slice(22) }),
      };
    };
    return playback.duration;
  };
}
