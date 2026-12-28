import { ids, motionOwner, type Catalog } from "../../src/plugins/catalog";
import type { FramePhase } from "../../src/plugins/extensions";
import type { Frame, Contributions, SceneLoader, TransitionPreset, TransitionRenderer } from "../../src/plugins/sdk";
import { videoLanguages, type NarrationScript } from "../../src/narration/model";
import { motionRequirements, projectMotion } from "../../src/motion/project";

export const runtime = {
  catalog: undefined as Catalog | undefined,
  project: undefined as string | undefined,
  services: new Map<string, unknown>(),
  get ai() {
    return this.services.get(ids.ai) as ReturnType<typeof import("../../plugins/ai/src/editor").default> | undefined;
  },
  get hardware() {
    return this.services.get(ids.hardware) as ReturnType<typeof import("../../plugins/hardware/src/editor").default> | undefined;
  },
  get formats() {
    return this.services.get(ids.formats) as ReturnType<typeof import("../../plugins/formats/src/shared").default> | undefined;
  },
  get storyboard() {
    return this.services.get(ids.storyboard) as ReturnType<typeof import("../../plugins/storyboard/src/editor").default>;
  },
  get cover() {
    return this.services.get(ids.cover) as ReturnType<typeof import("../../plugins/cover/src/editor").default>;
  },
  get effects() {
    return this.services.get(ids.effects) as ReturnType<typeof import("../../plugins/effects/src/editor").default> | undefined;
  },
  get videoTracks() {
    return this.services.get(ids.videoTracks) as ReturnType<typeof import("../../plugins/video-tracks/src/render").default> | undefined;
  },
  get grading() {
    return this.services.get(ids.color) as Awaited<ReturnType<typeof import("../../plugins/color/src/render").default>> | undefined;
  },
  transitions: new Map<string, TransitionPreset>(),
  transitionRenderers: new Map<string, TransitionRenderer>(),
  commands: [] as { id: string; title: string; run: () => void | Promise<void> }[],
  frames: [] as { id: string; phase: FramePhase; targetSpace?: "overlay" | "working"; draw: (frame: Frame) => void }[],
  issues: [] as string[],
  signature: "",
  providers: {} as Partial<Contributions>,
  motions: new Map<string, SceneLoader>(),
  get audio() { return this.providers.audio; },
  get mixer() { return this.providers.audio?.inspector; },
  get loudness() { return this.providers.audio?.meter; },
  languages: new Map([["zh-CN", "简体中文"]]),
  translations: new Map<string, Record<string, string>>(),
  get layout() { return this.providers.appearance?.layout ?? { materials: 22, inspector: 24, timeline: 40 }; },
};
export const enabled = (id: string) => runtime.services.has(id);
export function availableLanguages(settings?: { sourceLanguage?: string; languages?: string[] }) {
  const service = runtime.providers.video;
  return service ? service.languages(settings) : [settings?.sourceLanguage ?? videoLanguages(settings)[0]];
}

export function unavailableMotion(name: string, script?: NarrationScript) {
  const definition = projectMotion(name, script);
  return definition ? !motionRequirements(definition).every(enabled) : !!motionOwner(name) && !runtime.motions.has(name);
}

export function renderExtensions(context: CanvasRenderingContext2D, seconds: number, locale: string, phase: FramePhase = "afterColor",
  overlay?: (draw: (layer: CanvasRenderingContext2D) => void) => void) {
  if (!runtime.frames.length) return;
  let failed: Set<string> | undefined;
  for (const item of runtime.frames) {
    if (item.phase !== phase || failed?.has(item.id)) continue;
    context.save();
    try {
      context.resetTransform();
      if (overlay && item.targetSpace !== "working") overlay(layer => item.draw({context:layer,seconds,locale}));
      else item.draw({ context, seconds, locale });
    } catch (e) {
      const message = item.id + " · " + String(e);
      if (document.body.dataset.render) throw Error(message);
      runtime.issues.push(message);
      runtime.frames = runtime.frames.filter(frame => frame.id !== item.id);
      window.dispatchEvent(new CustomEvent("scenotion:plugin-error", { detail: message }));
      (failed ??= new Set()).add(item.id);
    } finally {
      context.restore();
    }
  }
}
