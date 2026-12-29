import { toFrame } from "../../src/narration/frames";
import { ids } from "../../src/plugins/catalog";
import { runtime, unavailableMotion } from "../plugins/state";
import {
  Renderer,
  ObjectMetaField,
  PlaybackState,
  RendererResult,
  type Project,
  type FullSceneDescription,
} from "@motion-canvas/core";
import { sourceTime } from "../../src/narration/timeline";
import { draftScale } from "../../src/narration/projectSettings";
import { current, state, error, projectDefaults, resolveBaseScenes } from "./studio";
import { signal } from "@preact/signals";
import { pictureTrack, type FrameTiming } from "../../src/narration/delivery";
import type { Timeline } from "../../src/narration/timeline";

import { finishFrame, sized } from "./composite";
import { outputFrames, sequenceFrames } from "./sequenceExport";
import { editingPicture, measure, sceneSource, registerSources, SequenceRenderer, withSceneLanguage } from "./sources";
import { reversePreview } from "./audio";
import { cachedFrame, cachedPlayback, stopCachedPlayback } from "./diskPreview";
export const deliveryPreview = signal<{ track: Timeline; hideScene: boolean } | null>(null);
let encodedFrame: CanvasRenderingContext2D | undefined;

type PeerFrame = (size: HTMLCanvasElement, time: number, fps: number, playing: boolean) => Promise<void>;
let peerFrame: PeerFrame | undefined;

/** Render the other language before the main stage presents the frame. Only the main player owns audio. */
export function attachComparison(canvas: HTMLCanvasElement, track: Timeline, mapTime: (t: number) => number) {
  const renderer = new SequenceRenderer();
  const buffer = document.createElement("canvas");
  const draw: PeerFrame = async ({ width, height }, time, fps, playing) => {
    const seconds = Math.round(mapTime(time) * fps) / fps;
    if (buffer.width !== width) buffer.width = width;
    if (buffer.height !== height) buffer.height = height;
    const pipeline = runtime.grading?.pipeline(track.settings);
    const context = pipeline?.context(buffer) ?? buffer.getContext("2d")!;
    context.reset();
    try {
      await withSceneLanguage(track.locale, async () => {
        if (peerFrame !== draw) return;
        await renderer.draw(context, track, seconds, fps, playing, false);
        await finishFrame(context, track, seconds, false);
      });
      if (peerFrame !== draw) return;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const visible = canvas.getContext("2d")!;
      visible.clearRect(0, 0, width, height);
      if (pipeline && !runtime.grading?.monitor.inspect?.matte) pipeline.display(buffer,visible);
      else visible.drawImage(buffer, 0, 0);
    } catch (reason) {
      if (peerFrame === draw) error.value = String(reason);
    } finally {
      if (peerFrame !== draw) renderer.dispose();
    }
  };
  peerFrame = draw;
  return () => {
    if (peerFrame === draw) peerFrame = undefined;
    renderer.dispose();
  };
}

export async function adaptScenes(project: Project) {
  registerSources(project);
  const missingMotion = project.scenes.some(s => unavailableMotion(s.name));
  if (!missingMotion && state.peek()?.script.implicitScenes) {
    const scenes = [];
    for (const scene of project.scenes) {
      if (scene.name === "Footage") continue;
      const source = sceneSource(scene.name);
      const out = await measure(source, current()!.locale);
      if (out > 0) scenes.push({ id: "scene-" + scenes.length, source, in: 0, out, speed: 1 });
    }
    resolveBaseScenes(scenes);
  }
  project.scenes = project.scenes.map((description, index) => {
    const last = index === project.scenes.length - 1;
    const Base = description.klass;
    class LocalizedScene extends Base {
      private working = document.createElement("canvas");
      private sequence = new SequenceRenderer();
      private endFrame = 0;
      constructor(config: FullSceneDescription) {
        const clock = config.playback;
        // Only animation threads use source time. Seeking and captions stay in output seconds.
        const playback = Object.create(clock, {
          deltaTime: {
            get() {
              const warps = current()?.warps ?? [];
              return (
                sourceTime(warps, clock.time + clock.deltaTime) - sourceTime(warps, clock.time)
              );
            },
          },
        });
        super({ ...config, playback });
      }
      private awaitingNarration() {
        const track = current();
        return (
          last &&
          track &&
          (track.audioEnd > this.playback.time ||
            track.clips.some((c) => c.mode === "speech" && c.end > this.playback.time))
        );
      }
      async recalculate(setFrame: (frame: number) => void) {
        const track = current();
        if (track?.video) {
          this.endFrame = Math.ceil(
            Math.max(track.pictureEnd, track.audioEnd) * this.playback.fps - 1e-6,
          );
        }
        return super.recalculate(setFrame);
      }
      async next() {
        // In sequence mode the outer scene only keeps output time. A source
        // animation gets its own playback clock when it is actually visible.
        if (!current()?.video) await super.next();
      }
      canTransitionOut() {
        if (current()?.video) return index > 0 || this.playback.frame >= this.endFrame;
        return super.canTransitionOut() && !this.awaitingNarration();
      }
      isFinished() {
        if (current()?.video) return this.playback.frame >= this.endFrame;
        return super.isFinished() && !this.awaitingNarration();
      }
      async render(context: CanvasRenderingContext2D) {
        const preview = deliveryPreview.peek();
        const track = preview?.track ?? current();
        const visible = context;
        const monitor = runtime.grading?.monitor;
        const wasCached = cachedPlayback.peek();
        if (track?.video && track.settings?.proxy && track.settings.cacheMode !== "off" &&
            !preview && !peerFrame && !document.body.dataset.render &&
            !matchMedia("(color-gamut: p3), (dynamic-range: high)").matches &&
            !editingPicture() && !monitor?.grab && !monitor?.frame && !monitor?.inspect && !reversePreview.peek()) {
          if (await cachedFrame(visible, state.peek()!.revision, track.locale, this.playback.time,
                          this.playback.fps, this.playback.state === PlaybackState.Playing)) {
            if (!wasCached) this.sequence.pause();
            return;
          }
          cachedPlayback.value = false;
        } else if (wasCached) stopCachedPlayback();
        const pipeline = track && runtime.grading?.pipeline(track.settings);
        if (pipeline) {
          context = pipeline.context(sized(this.working,visible.canvas));
          context.reset();
        }
        if (track?.video) {
          try {
            await this.sequence.draw(
              context,
              track,
              this.playback.time,
              this.playback.fps,
              this.playback.state === PlaybackState.Playing && !reversePreview.peek(),
            );
          } catch (e) {
            if (document.body.dataset.render) throw e;
            error.value = String(e);
          }
        } else if (missingMotion || preview?.hideScene) {
          context.resetTransform();
          context.fillStyle = track?.settings?.background ?? "#000";
          context.fillRect(0, 0, context.canvas.width, context.canvas.height);
        } else if (track) await this.sequence.drawScene(context, track, async ctx => {
          await super.render(ctx);
          pipeline?.graphics(ctx);
          // The first clip edit materializes a legacy scene sequence on save.
          const grading = runtime.grading;
          const target = "scene-" + index;
          const nodes = grading?.readGrade(target);
          if (grading && nodes) await grading.renderGrade(ctx, state.peek()!.script.project, target, nodes, pipeline?.working.space);
        });
        else await super.render(context);
        if (!track) return;
        if (!track.video && (missingMotion || preview?.hideScene)) pipeline?.graphics(context);
        await finishFrame(context, track, this.playback.time, true);
        if (pipeline) {
          const request = window.__scenotionRequest;
          const output = request?.managedOutput;
          if (output) {
            encodedFrame = pipeline.context(sized(encodedFrame?.canvas ?? document.createElement("canvas"),context.canvas));
            pipeline.output(context.canvas,encodedFrame,output);
          }
          if (request?.webCodecs && !pipeline.direct) pipeline.output(context.canvas, visible, { space: "srgb", range: "sdr" });
          else if (runtime.grading?.monitor.inspect?.matte) visible.drawImage(context.canvas,0,0);
          else pipeline.display(context.canvas,visible);
        }
        if (peerFrame && !preview && track === current())
          await peerFrame(context.canvas, this.playback.time, this.playback.fps,
            this.playback.state === PlaybackState.Playing && !reversePreview.peek());
      }
    }
    return { ...description, klass: LocalizedScene };
  });
}

declare global {
  interface Window {
    __scenotionFrame?: (image: Blob, fps: number, frame: number, preview?: string, timing?: FrameTiming) => Promise<void>;
  }
}

export async function renderCover(project: Project) {
  const data = state.peek()!;
  const params = new URLSearchParams(location.search);
  if (data.script.covers && data.plugins?.enabled.includes(ids.cover)) {
    const { sourceLocale, hasCoverArt } = await import("../../src/narration/cover");
    const main = data.script.covers[sourceLocale(data.script)];
    if (params.get("cover") === "export" || (main && hasCoverArt(main))) {
      const { deliverCovers } = await import("../../plugins/cover/src/cover/delivery");
      return deliverCovers(data, params);
    }
  }
  if (params.get("cover") === "export") throw Error("Cover designer unavailable");
  const id = crypto.randomUUID();
  let image = "";
  window.__scenotionRequest = { start: 0, end: 0.001 };
  window.__scenotionFrame = async (_png, _fps, frame, preview) => {
    if (frame === 0 && preview) image = preview;
  };
  // The library uses the first frame as a fallback when no cover is designed.
  const monitor = runtime.grading?.monitor;
  const bypass = monitor?.bypass ?? false;
  if (monitor) monitor.bypass = true;
  try {
    await exportProject(project, new URLSearchParams({ exportId: id, revision: data.revision, draft: "true" }));
  } finally {
    if (monitor) monitor.bypass = bypass;
  }
  parent.postMessage({ type: "cover", image, revision: data.revision }, location.origin);
}

export async function exportProject(project: Project, params: URLSearchParams) {
  const id = params.get("exportId")!;
  const data = state.value!;
  if (!/^[a-f0-9-]{36}$/.test(id) || params.get("revision") !== data.revision) {
    throw new Error("Invalid render request or stale revision.");
  }
  encodedFrame = undefined;
  const request = window.__scenotionRequest ?? { start: 0 };
  const { options, start } = request;
  const track = current()!;
  if (options)
    deliveryPreview.value = {
      track: pictureTrack(track, request, projectDefaults),
      hideScene: options.hidden.includes(0),
    };
  const settings = project.meta.getFullRenderingSettings();
  const draft = params.get("draft") === "true";
  const fps = options?.fps ?? (draft && !data.script.settings ? 24 : settings.fps);
  const end = request.end ?? (track.video ? Math.max(track.pictureEnd, track.audioEnd) : undefined);
  const first = Math.max(0, toFrame(start, fps));
  const last = end ? Math.max(first, toFrame(end, fps) - 1) : Infinity;
  const scale = options?.scale ?? (draft ? data.script.settings ? draftScale(data.script.settings) : 2 / 3 : settings.resolutionScale);
  const output = deliveryPreview.peek()?.track ?? track;
  await document.fonts.ready;
  const sequence = request.nativeGraphics || request.webCodecs || request.compositeSequence;
  if (output.video && (request.review || (sequence && !request.useStage && Number.isFinite(last)))) {
    const width = request.review?.width ?? Math.floor(settings.size.x * scale);
    const height = request.review?.height ?? Math.floor(settings.size.y * scale);
    const sink = await outputFrames(request, fps, last);
    let success = false;
    try {
      await sequenceFrames(output, fps, width, height, first, last, request.review?.frames, sink.push);
      success = true;
    } finally {
      await sink.finish(success);
    }
    document.body.dataset.render = "done";
    return;
  }
  if (request.review) throw Error("Save a timeline before requesting review frames");
  project.meta.rendering.exporter.exporters.push({
    id: "scenotion/frames",
    displayName: "Scenotion",
    meta: () => new ObjectMetaField("Scenotion", {}),
    async create() {
      const sink = await outputFrames(request, fps, last);
      return {
        handleFrame: (canvas, frame) => sink.push(canvas, frame, encodedFrame),
        stop: result => sink.finish(result === RendererResult.Success),
      };
    },
  });
  const renderer = new Renderer(project);
  let reason = "";
  project.logger.onLogged.subscribe((log) => {
    if (log.level === "error") reason = log.message;
  });
  renderer.onFinished.subscribe((result) => {
    if (document.body.dataset.render === "context-lost") return;
    document.body.dataset.render =
      result === RendererResult.Success ? "done" : reason || "Frame rendering failed";
  });
  // Motion Canvas rounds both ends up and includes the last frame.
  const seconds = (frame: number) => Math.max(0, frame - 1e-6) / fps;
  await renderer.render({
    ...settings,
    ...(request.webCodecs && { colorSpace: "srgb" as const }),
    name: [data.script.project, track.locale, id].join("-"),
    range: [seconds(first), seconds(last)],
    fps,
    resolutionScale: scale,
    exporter: { name: "scenotion/frames", options: {} },
  });
}
