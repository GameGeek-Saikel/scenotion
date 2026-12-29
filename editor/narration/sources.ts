import { floatContext, isFloat } from "./floatCanvas";
import { nativeBitmap, nativePreview, trimNativeBitmaps } from "./nativeBitmaps";
import { toFrame } from "../../src/narration/frames";
import { projectGpus } from "../../src/narration/encoding";
import { ids, motionOwner } from "../../src/plugins/catalog";
import type { ThreeService } from "../../src/plugins/sdk";
import { enabled, runtime, unavailableMotion } from "../plugins/state";
import { cpuCodecs } from "../../src/plugins/media";
import {
  PlaybackManager,
  PlaybackStatus,
  PlaybackState,
  SharedWebGLContext,
  Vector2,
  type Project,
  type FullSceneDescription,
} from "@motion-canvas/core";
import { ReadOnlyTimeEvents } from "@motion-canvas/core/lib/scenes/timeEvents";
import { signal } from "@preact/signals";
import { slugify } from "../../src/narration/model";
import { motionFields } from "../../src/narration/motionFields";
import { motionSample } from "../../src/narration/sample";
import { motionRequirements, projectMotion, projectMotionNames } from "../../src/motion/project";
import type { MotionScene } from "../../src/motion/schema";
import { layersAt } from "../../src/narration/layers";
import type { Timeline } from "../../src/narration/timeline";
import { transitionParams, transitionProgress } from "../../src/narration/transitions";
import type { VideoClip, TitleGraphic } from "../../src/narration/video";
import { FlowSamples } from "./flowSamples";
import { supportsGraphics, type DeferredGraphics, type GpuGraphics } from "./gpuGraphics";
import { locale, state } from "./studio";
import { linkedPreview } from "../../src/narration/languageCuts";
import { independent, peer } from "./compare";
import { localeSignal } from "../../src/i18n/locale";
import { selectSceneLanguage } from "../../src/i18n/catalog";
import { composite, hasCornerPin, releaseProjectors, type Interpolation } from "./compositor";
import { NativeFrames } from "./frames";
import { BASE } from "./api";
import { t } from "../i18n/messages";

const modules = import.meta.glob<FullSceneDescription>(
  ["../../src/scenes/*.tsx", "!../../src/scenes/Footage.tsx", "../../src/motions/*/*.tsx"],
  { query: "?scene", import: "default" },
);
const sources = new Map<string, () => Promise<FullSceneDescription>>();
export const previewDraft = signal<VideoClip | null>(null);
export const editingPicture = () => !!(previewDraft.peek() || runtime.videoTracks?.draft.peek() || runtime.grading?.editing());
export const lengths = signal<Record<string, number>>({});
const stills = signal<Record<string, string>>({});
export const thumbnail = (source: string, language: string) =>
  stills.value[language + "/" + source];

/** Preserve portrait and square frames as well as landscape media. */
export function thumbnailCanvas(image: HTMLCanvasElement | HTMLVideoElement, limit = 512) {
  const width = image instanceof HTMLVideoElement ? image.videoWidth : image.width;
  const height = image instanceof HTMLVideoElement ? image.videoHeight : image.height;
  if (!width || !height) return;
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function capture(
  source: string,
  language: string,
  image: HTMLCanvasElement | HTMLVideoElement,
) {
  const key = language + "/" + source;
  if (stills.peek()[key] || document.body.dataset.render) return;
  try {
    const canvas = thumbnailCanvas(image);
    if (canvas) stills.value = { ...stills.peek(), [key]: canvas.toDataURL("image/jpeg", 0.9) };
  } catch {
    // Cross-origin content can still be previewed without a thumbnail.
  }
}
export const sceneSource = (name: string) => sources.has("local/" + name) ? "local/" + name : name;
export function motionNames() {
  const script = state.value?.script;
  return [...(script ? projectMotionNames(script, enabled) : []), ...sources.keys()];
}
export const movieUrl = (project: string, file: string) =>
  BASE + "/movie?" + new URLSearchParams({ project, file });
let project: Project;
let shared: SharedWebGLContext;
const programs = new Map<string, Promise<PlaybackManager>>();
const definitions = new Map<string, { source: string; scene: MotionScene }>();
let stopWatching: (() => void) | undefined;

function disposeMotion(key: string) {
  const playback = programs.get(key);
  programs.delete(key);
  definitions.delete(key);
  void playback?.then(p => {
    const scene = p.currentScene as import("@motion-canvas/2d").Scene2D;
    // View2D detaches its children before disposal. Release each subtree, including ThreeStage.
    scene.getView().dispose();
    for (const root of scene.getDetachedNodes()) root.dispose();
  }, () => {});
}

export function registerSources(input: Project) {
  project = input;
  stopWatching?.();
  stopWatching = state.subscribe(data => {
    for (const [key, { source }] of definitions) {
      if (source !== "draft" && !projectMotion(source, data?.script)) disposeMotion(key);
    }
  });
  shared = new SharedWebGLContext(project.logger);
  const directory = "/motions/" + (state.peek()?.library?.entry ?? slugify(input.name)) + "/";
  sources.clear();
  for (const [path, load] of Object.entries(modules)) {
    const name = path.split("/").pop()!.slice(0, -4);
    if (path.includes(directory)) sources.set("local/" + name, load);
    if (path.includes("/scenes/") && !motionOwner(name)) sources.set(name, load);
  }
  for (const [name, load] of runtime.motions) sources.set(name, load);
  for (const scene of input.scenes) {
    if (scene.name !== "Footage" && sceneSource(scene.name) === scene.name && !unavailableMotion(scene.name))
      sources.set(scene.name, async () => scene);
  }
}

function program(source: string, fps: number, width: number, height: number, language: string, owner = "video",
                 draft?: MotionScene) {
  const size = project.meta.getFullPreviewSettings().size;
  const key = [owner, source, fps, width, height, size.x, size.y, language].join(":");
  const script = state.peek()?.script;
  const definition = draft ?? projectMotion(source, script);
  if (definition && "kind" in definition) throw Error("Use isolated native motion renderer");
  if (unavailableMotion(source, script)) throw Error(t("missingMotion") + " " + source);
  let cached = programs.get(key);
  const previous = definitions.get(key)?.scene;
  if (cached && previous !== definition) {
    if (JSON.stringify(previous) !== JSON.stringify(definition)) {
      disposeMotion(key);
      cached = undefined;
      const next = { ...stills.peek() };
      delete next[language + "/" + source];
      stills.value = next;
    }
    if (cached && definition) definitions.set(key, { source, scene: definition });
  }
  if (!cached) {
    if (owner === "thumbnail") {
      const active = [...programs.keys()].filter(id => id.startsWith("thumbnail:"));
      if (active.length >= 3) disposeMotion(active[0]);
    }
    if (definition) definitions.set(key, { source, scene: definition });
    cached = (async () => {
      const description = definition
        ? await (await import("../plugins/projectMotions")).loadProjectMotion(source, definition)
        : await sources.get(source)?.();
      if (!description) throw Error(t("missingMotion") + " " + source);
      const playback = new PlaybackManager();
      playback.fps = fps;
      playback.state = PlaybackState.Rendering;
      const scene = new description.klass({
        ...description,
        meta: description.meta.clone(),
        logger: project.logger,
        size: new Vector2(size.x, size.y),
        resolutionScale: width / size.x,
        playback: new PlaybackStatus(playback),
        timeEventsClass: ReadOnlyTimeEvents,
        sharedWebGLContext: shared,
        experimentalFeatures: project.experimentalFeatures,
      });
      scene.variables.updateSignals(project.variables ?? {});
      playback.setup([scene]);
      await playback.recalculate();
      await playback.reset();
      return playback;
    })();
    programs.set(key, cached);
    cached.catch(() => {
      if (programs.get(key) === cached) {
        programs.delete(key);
        definitions.delete(key);
      }
    });
  }
  return cached;
}

export async function measure(source: string, language: string) {
  const scene = projectMotion(source, state.peek()?.script);
  if (scene) return scene.duration;
  const { fps, size, resolutionScale } = project.meta.getFullPreviewSettings();
  const clock = await program(
    source,
    fps,
    size.x * resolutionScale,
    size.y * resolutionScale,
    language,
  );
  const length = clock.duration / fps;
  lengths.value = { ...lengths.peek(), [source]: length };
  return length;
}

// All output previews can request different frames of the same playback manager.
let coverQueue = Promise.resolve();
export function releaseMotionPreview() {
  coverQueue = coverQueue.then(() => {
    for (const [key, { source }] of definitions) if (source === "draft") disposeMotion(key);
  });
}
export function previewMotion(draft: MotionScene, seconds: number, canvas: HTMLCanvasElement, active: Project) {
  const task = coverQueue.then(async () => {
    // A lazy editor can receive a fresh module instance after a Vite update.
    if (project !== active) registerSources(active);
    const { fps, size } = project.meta.getFullPreviewSettings();
    const width = Math.min(960, Math.round(540 * size.x / size.y));
    const height = Math.round(width * size.y / size.x);
    const player = await program("draft", fps, width, height, locale.peek(), "draft", draft);
    await player.seek(Math.min(player.duration - 1, Math.floor(seconds * fps)));
    canvas.width = width;
    canvas.height = height;
    await player.currentScene.render(canvas.getContext("2d")!);
    if (motionRequirements(draft).includes(ids.three))
      return (await import("../../plugins/three/src/core")).rendererBackend();
  });
  coverQueue = task.then(() => {}, () => {});
  return task;
}
type StillTarget = { width: number; height: number; contain: boolean; thumbnail?: boolean };
// Grading and overlay edits can redraw the same isolated source frame many times.
const lastNative = new WeakMap<HTMLCanvasElement, { key: string; image: Blob }>();
async function nativePicture(canvas: HTMLCanvasElement, source: string, locale: string, seconds: number, fps: number,
                          variables: VideoClip["variables"], width: number, height: number, live = false) {
  const { script: { project }, revision } = state.peek()!;
  const request = { source, locale, seconds, fps, variables, width, height, revision };
  const body=JSON.stringify(request);
  return await nativeBitmap(request) ??
    (live ? await nativePreview(BASE + "/native-frame?" + new URLSearchParams({project}),body,width,height) : undefined) ??
    await nativePng(canvas, project, body);
}
function drawBitmap(canvas: HTMLCanvasElement, bitmap: ImageBitmap | VideoFrame, width: number, height: number) {
  try {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const layer = canvas.getContext("2d")!;
    layer.reset();
    layer.drawImage(bitmap, 0, 0);
    return canvas;
  } finally { bitmap.close(); }
}
async function nativePng(canvas: HTMLCanvasElement, project: string, body: string) {
  const key = project + "/" + body;
  let cached = lastNative.get(canvas);
  if (cached?.key !== key) {
    const response = await fetch(BASE + "/native-frame?" + new URLSearchParams({ project }), {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
    if (!response.ok) throw Error((await response.text()).slice(0, 1024));
    cached = { key, image: await response.blob() };
    lastNative.set(canvas, cached);
  }
  return createImageBitmap(cached.image);
}
export function motionStill(source: string, language: string, seconds: number,
                            variables: VideoClip["variables"] = {}, target?: StillTarget) {
  const sample = motionSample(source, seconds, variables);
  return withSceneLanguage(language, () => renderStill(source, language, sample.seconds, sample.variables, target));
}

/** Serialize secondary views that temporarily borrow Motion Canvas's scene dictionary. */
export function withSceneLanguage<T>(language: string, render: () => Promise<T>) {
  const frame = coverQueue.then(async () => {
    const setLanguage = (tag: string) => {
      const text = runtime.providers.video ? state.peek()?.script.settings?.regions?.[tag]?.scenes : undefined;
      selectSceneLanguage(tag, text);
      localeSignal(tag.split("-")[0] === "zh" ? "zh-CN" : "en-US");
    };
    if (language === locale.peek()) return render();
    setLanguage(language);
    try { return await render(); }
    finally { setLanguage(locale.peek()); }
  });
  coverQueue = frame.then(() => {}, () => {});
  return frame;
}

async function renderStill(source: string, language: string, seconds: number,
                           variables: NonNullable<VideoClip["variables"]>, target?: StillTarget) {
  const { size, fps } = project.meta.getFullPreviewSettings();
  const fit = target?.contain ? Math.min : Math.max;
  const requested = target ? fit(target.width / size.x, target.height / size.y) : 1;
  const scale = target?.thumbnail ? Math.min(1, requested) :
    Math.min(Math.max(1, requested), 8192 / Math.max(size.x, size.y), Math.sqrt(33_554_432 / (size.x * size.y)));
  const width = Math.max(1, Math.round(size.x * scale)), height = Math.max(1, Math.round(size.y * scale));
  const definition = projectMotion(source, state.peek()?.script);
  if (definition && "kind" in definition) {
    const canvas = document.createElement("canvas");
    return drawBitmap(canvas, await nativePicture(canvas, source, language, seconds, fps, variables, width, height), width, height);
  }
  const playback = await program(source, fps, width, height, language, target?.thumbnail ? "thumbnail" : "cover");
  const values = { ...project.variables, ...variables };
  for (const [key, field] of Object.entries(motionFields(source, state.peek()?.script) ?? {})) {
    const value = variables[key];
    values[key] = field.type === "number" && typeof value === "number"
      ? Math.max(field.min, Math.min(field.max, value))
      : field.type !== "number" && typeof value === "string" ? value : field.initial;
  }
  playback.currentScene.variables.updateSignals(values);
  const frame = Math.max(0, Math.min(playback.duration - 1, Math.floor(seconds * fps + 1e-6)));
  if (playback.frame !== frame) await playback.seek(frame);
  playback.currentScene.variables.updateSignals(values);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  await playback.currentScene.render(canvas.getContext("2d")!);
  return canvas;
}

function ready(video: HTMLVideoElement, event: string) {
  return new Promise<void>((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener(event, done);
      video.removeEventListener("error", fail);
      video.removeEventListener("emptied", fail);
      if (event === "loadeddata") video.removeEventListener("canplay", done);
      resolve();
    };
    const fail = () => {
      reject(new Error(t("videoError")));
      done();
    };
    const timer = setTimeout(fail, 15000);
    video.addEventListener(event, done);
    video.addEventListener("error", fail);
    video.addEventListener("emptied", fail);
    if (event === "loadeddata") video.addEventListener("canplay", done);
  });
}

export function pictureLayers(track: Timeline, time: number, fps: number, mix = false) {
  const draft = previewDraft.peek();
  return layersAt(track, time, fps,
    mix ? preset => runtime.transitionRenderers.has(preset) : undefined,
    source => state.peek()?.videos.find(a => a.file === source)?.duration,
    draft ? clip => {
      if (draft.id !== clip.id) return clip;
      if (track.locale === locale.peek()) return draft;
      if (peer.peek() === track.locale && !independent.peek()) {
        const from = state.peek()?.tracks[locale.peek()].video?.find(i => i.clip.id === draft.id);
        if (from) return linkedPreview(from.clip, draft, clip);
      }
      return clip;
    } : undefined,
  );
}

type SharedSamples = {
  native: Map<string, HTMLCanvasElement>;
  live: Map<string, HTMLVideoElement | HTMLCanvasElement>;
};

function unload(video?: HTMLVideoElement) {
  if (!video) return;
  video.pause();
  video.removeAttribute("src");
  video.load();
}

// Keep adjacent frames for retiming. Native playback can decode continuously between seeks.
class LayerDecoder {
  private sequential?: Awaited<ReturnType<typeof import("./intra/decode").openDecoder>>;
  private sequentialFailed = false;
  private decoder?: string;
  private managed?: { pipeline: NonNullable<ReturnType<NonNullable<typeof runtime.grading>["pipeline"]>>; profile: import("../../src/narration/colorSpaces").Profile };
  private video?: HTMLVideoElement;
  private browserFailed = false;
  private native = new NativeFrames();
  private variant = "";
  private proxy = 0;
  private playbackProxy?: HTMLVideoElement;
  private preparing?: AbortController;
  private buffer = document.createElement("canvas");
  private graphics = document.createElement("canvas");
  private pair = new Map<number, HTMLCanvasElement>();
  private flow = new FlowSamples();
  private motion?: Interpolation["flow"];
  stop() {
    this.sequential?.close();
    this.sequential = undefined;
    this.video?.pause();
    this.playbackProxy?.pause();
    this.native.close();
  }
  dispose() {
    this.stop();
    this.preparing?.abort();
    this.preparing = undefined;
    unload(this.video);
    unload(this.playbackProxy);
    this.video = this.playbackProxy = undefined;
    this.variant = "";
    this.pair.clear();
    this.motion = undefined;
  }
  private warmProxy(source: string, height: number) {
    if (!height || this.playbackProxy) return;
    const project = state.peek()!.script.project;
    const proxy = document.createElement("video");
    proxy.muted = true;
    proxy.playsInline = true;
    proxy.preload = "auto";
    this.playbackProxy = proxy;
    this.preparing = new AbortController();
    const { signal } = this.preparing;
    // Opening the URL first would immediately launch a competing native transcode.
    // Keep drawing the original while the browser prepares the playback copy.
    void import("./prepareProxy").then(({ prepareProxy }) =>
      prepareProxy(project, source, height, signal),
    ).catch(() => undefined).then(() => {
      if (signal.aborted || state.peek()?.script.project !== project) return;
      proxy.src = movieUrl(project, source) + "&proxy=" + height;
    });
  }
  private loadVideo(source: string, metadataOnly = false) {
    if (!this.video) {
      const proxy = this.proxy;
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = metadataOnly ? "metadata" : "auto";
      video.src = movieUrl(state.peek()!.script.project, source) + (proxy ? "&proxy=" + proxy : "");
      this.video = video;
    } else if (!metadataOnly && this.video.preload !== "auto") this.video.preload = "auto";
    return this.video;
  }
  private readyProxy() {
    const proxy = this.playbackProxy;
    return proxy && !proxy.error && proxy.readyState >= 2 && !proxy.seeking ? proxy : undefined;
  }
  private async frame(source: string, seconds: number, rate = 0) {
    const continuous = rate >= 0.25 && rate <= 4;
    const proxy = continuous && this.readyProxy();
    // Seek the newly available copy in the background. Keep the original moving until
    // the copy can take over without a synchronous seek on the presentation path.
    const active = this.video && !this.video.paused;
    const switching = proxy && active && proxy.paused &&
      Math.abs(proxy.currentTime - seconds) > .085;
    if (switching) proxy.currentTime = Math.min(seconds, Math.max(0, proxy.duration - .001));
    const video = proxy && !switching ? proxy : this.loadVideo(source);
    if (video === proxy) this.video?.pause();
    else if (!continuous) this.playbackProxy?.pause();
    if (video.error) throw Error(t("videoError"));
    if (video.readyState < video.HAVE_CURRENT_DATA) await ready(video, "loadeddata");
    seconds = Math.max(0, Math.min(seconds, video.duration - 0.001));
    if (!continuous) video.pause();
    const advancing = continuous && (!video.paused || (video === proxy && active));
    if (Math.abs(seconds - video.currentTime) > (advancing ? 0.085 : 0.00001)) {
      const wait = ready(video, "seeked");
      video.currentTime = seconds;
      await wait;
    }
    if (continuous) {
      if (video.playbackRate !== rate) video.playbackRate = rate;
      if (video.paused && !video.ended)
        void video.play().catch(() => {
          /* A seek may interrupt playback. */
        });
    }
    return video;
  }
  private async sample(source: string, index: number, rate: number, native: boolean) {
    const cached = this.pair.get(index);
    if (cached) {
      this.pair.delete(index);
      this.pair.set(index, cached);
      return cached;
    }
    const video = native ? undefined : await this.frame(source, (index + 0.1) / rate);
    let canvas: HTMLCanvasElement;
    if (this.pair.size >= 2) {
      const [key, oldest] = this.pair.entries().next().value!;
      this.pair.delete(key);
      canvas = oldest;
    } else canvas = document.createElement("canvas");
    this.flow.invalidate(canvas);
    if (video) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")!.drawImage(video, 0, 0);
    } else {
      const asset = state.peek()?.videos.find(v => v.file === source);
      const compact = this.managed?.pipeline.direct && this.managed.pipeline.isSrgbSdr(this.managed.profile) &&
        (asset?.colorMatrix === "bt470bg" || asset?.colorMatrix === "smpte170m" || asset?.colorMatrix === "bt709");
      await this.native.draw(canvas, state.peek()!.script.project, source, this.proxy, index, rate, this.decoder,
        this.managed ? bytes => this.managed!.pipeline.decode(floatContext(canvas),bytes,this.managed!.profile) : undefined,
        compact ? (asset.colorMatrix === "bt709" ? "bt709" : "smpte170m") : undefined);
    }
    this.motion = undefined;
    this.pair.set(index, canvas);
    return canvas;
  }
  async draw(
    ctx: CanvasRenderingContext2D,
    track: Timeline,
    { clip, seconds, transform, transition }: ReturnType<typeof pictureLayers>[number],
    fps: number,
    playing: boolean,
    samples?: SharedSamples,
    graphics?: GpuGraphics,
  ) {
    const { width, height } = ctx.canvas;
    let image: HTMLVideoElement | HTMLCanvasElement | VideoFrame;
    if (unavailableMotion(clip.source, state.peek()?.script) || transform.opacity <= 0 ||
        transform.cropLeft + transform.cropRight >= 100 || transform.cropTop + transform.cropBottom >= 100) return;
    const pipeline = runtime.grading?.pipeline(track.settings);
    const movie = clip.source.endsWith(".mp4");
    let tween: Interpolation | undefined;
    if (clip.graphic) {
      if (this.variant) this.dispose();
      drawGraphic(this.buffer, width, height, clip.graphic, track.locale);
      image = this.buffer;
    } else if (movie) {
      const mode = track.settings?.retime ?? "sample";
      const asset = state.peek()?.videos.find((v) => v.file === clip.source);
      const codecs = enabled(ids.hardware) ? track.settings?.codecs : cpuCodecs;
      const exporting = !!document.body.dataset.render;
      const request = exporting ? window.__scenotionRequest : undefined;
      const preferred = (request?.previewCache ? request.options?.decoder :
        exporting ? codecs?.exportDecoder : codecs?.previewDecoder) ?? "browser";
      this.managed = pipeline && { pipeline, profile: pipeline.source(asset) };
      const intra = request?.cacheIntra;
      const browserSource = this.managed && this.managed.pipeline.isSrgbSdr(this.managed.profile) &&
        !track.settings?.management?.overrides?.[clip.source] &&
        (!asset?.colorMatrix || ["bt709", "smpte170m", "bt470bg", "unknown", "unspecified"].includes(asset.colorMatrix));
      const browserColor = !this.managed || ((this.managed.pipeline.direct || request?.webCodecs) && browserSource);
      if (intra && mode==="flow") throw Error("Optical flow requires a native frame path");
      if (intra && !browserColor) throw Error("Native color transform required");
      // Cache requests can already contain the GPU chosen by the server for automatic decoding.
      const preference = request?.previewCache ? codecs?.previewDecoder : preferred;
      const sequential = (request?.webCodecs || request?.cacheTransport === "avc") && typeof VideoDecoder !== "undefined" &&
        mode === "sample" && browserColor && !projectGpus(codecs) &&
        (!preference || preference === "hardware" || preference === "browser");
      const decoder = sequential ? "browser" : pipeline && !intra && preferred === "browser" ? "cpu" : preferred;
      this.decoder = decoder;
      const proxy = exporting ? 0 : (track.settings?.proxy ?? 0);
      const variant = [
        state.peek()!.script.project,
        clip.source,
        pipeline && JSON.stringify([track.settings?.management?.gamut, track.settings?.management?.hdr, this.managed?.profile]),
        decoder,
        preferred,
        codecs?.gpus,
        proxy,
        proxy && track.settings?.proxyFormat,
        proxy && codecs?.proxyEncoder,
        proxy && codecs?.proxyDecoder,
      ].join("/");
      if (this.variant !== variant) {
        this.dispose();
        this.browserFailed = false;
        this.sequentialFailed = false;
        this.proxy = decoder !== "browser" && !pipeline ? proxy : 0;
        this.variant = variant;
      }
      const native = decoder !== "browser";
      const rate = asset?.fps ?? (native ? fps : 0);
      // During reduced-resolution playback the browser can supply sRGB directly.
      // Seeking, grading tools and exports still use the exact managed samples.
      const monitor = runtime.grading?.monitor;
      const readyProxy = this.readyProxy();
      const realtime = !exporting && preferred === "browser" && mode === "sample" &&
          (proxy || (track.settings?.quality ?? 1) < 1) && browserSource && (proxy || pipeline?.direct) &&
          (!this.browserFailed || readyProxy) &&
          !editingPicture() && !monitor?.grab && !monitor?.frame && !monitor?.inspect &&
          clip.speed >= 0.25 && clip.speed <= 4 && (transition || seconds < clip.out);
      const liveKey = samples && playing && (realtime || (!native && !exporting && mode === "sample" &&
        clip.speed >= .25 && clip.speed <= 4)) &&
        (transition || seconds < clip.out) ? [variant, seconds, clip.speed].join(":") : undefined;
      const live = liveKey ? samples!.live.get(liveKey) : undefined;
      if (live) {
        if (this.video || this.playbackProxy || this.pair.size) this.dispose();
        composite(ctx, live, transform, track.settings, undefined, true);
        return;
      }
      const position = rate && Math.max(0,
        Math.min(seconds * rate, toFrame(asset?.duration ?? clip.out, rate) - 1));
      const index = Math.floor(position + 1e-6);
      const key = samples && native && mode === "sample" ? variant + ":" + index : undefined;
      const shared = key && samples?.native.get(key);
      // Warm the browser decoder while the paused frame is being prepared.
      if (!shared && (realtime || !native)) this.warmProxy(clip.source, proxy);
      if (!shared && realtime && !playing && !readyProxy) this.loadVideo(clip.source, !!proxy);
      if (realtime && playing) {
        this.native.close();
        let video: HTMLVideoElement | undefined;
        try {
          video = await this.frame(clip.source, seconds, clip.speed);
        } catch {
          if (this.variant !== variant) return;
          // A browser-incompatible original can still switch to a later H.264 proxy.
          if (readyProxy) unload(readyProxy);
          this.video?.pause();
          this.browserFailed = true;
        }
        if (video) {
          let picture: HTMLCanvasElement | HTMLVideoElement = video;
          if (pipeline && !pipeline.direct) {
            // A playback copy is sRGB. Convert at source size before compositing into
            // a wide working space, just as the managed decoder does on an exact seek.
            const graphics = this.graphics;
            if (graphics.width !== video.videoWidth) graphics.width = video.videoWidth;
            if (graphics.height !== video.videoHeight) graphics.height = video.videoHeight;
            const ctx = floatContext(graphics);
            ctx.drawImage(video, 0, 0);
            pipeline.graphics(ctx);
            picture = graphics;
          }
          if (liveKey) samples!.live.set(liveKey, picture);
          composite(ctx, picture, transform, track.settings, undefined, true);
          return;
        }
      }
      if (!native && (!rate || mode === "sample")) {
        const sampleTime = sequential && rate
          ? (Math.min(Math.floor(seconds * rate + 1e-6), toFrame(asset?.duration ?? clip.out, rate) - 1) + 0.1) / rate
          : seconds;
        let frame: VideoFrame | undefined;
        if (sequential && !this.sequentialFailed) {
          try {
            this.sequential ??= await (await import("./intra/decode")).openDecoder(
              movieUrl(state.peek()!.script.project, clip.source), asset?.colorMatrix);
            frame = await this.sequential.frame(sampleTime);
          } catch (error) {
            this.stop();
            this.sequentialFailed = true;
            if (request?.webCodecs) throw Error("WebCodecs source decode failed: " + String(error));
            console.warn("[render] Retrying with browser seeks", String(error));
          }
        }
        image = frame ?? await this.frame(
          clip.source,
          sampleTime,
          playing && (transition || seconds < clip.out) ? clip.speed : 0,
        );
        if (liveKey && image instanceof HTMLVideoElement) samples!.live.set(liveKey, image);
      } else {
        this.video?.pause();
        this.playbackProxy?.pause();
        const duration = asset?.duration ?? clip.out;
        // Each layer still composites and grades independently. Identical source
        // samples only need one native read and color conversion per output frame.
        const first = shared || await this.sample(clip.source, index, rate, native);
        if (key && !shared) samples!.native.set(key, first);
        image = first;
        if (
          mode !== "sample" &&
          position - index > 1e-6 &&
          (index + 1) / rate < (transition ? duration : Math.min(clip.out, duration)) - 1e-6
        ) {
          const next = await this.sample(clip.source, index + 1, rate, native);
          tween = { next, weight: position - index };
          if (mode === "flow") tween.flow = this.motion ??= this.flow.estimate(first, next);
        }
      }
    } else {
      if (this.variant) this.dispose();
      const sample = motionSample(clip.source, seconds, clip.variables, clip.in);
      const definition = projectMotion(clip.source, state.peek()?.script);
      if (definition && "kind" in definition) {
        const bitmap = await nativePicture(this.buffer, clip.source, track.locale, sample.seconds, fps, sample.variables, width, height,
          playing && !document.body.dataset.render && !isFloat(ctx.canvas) && enabled(ids.hardware) &&
          track.settings?.codecs?.previewDecoder !== "cpu" &&
          motionRequirements(definition).includes(ids.three));
        if (window.__scenotionRequest?.srgbComposition && pipeline?.isSrgbSdr(pipeline.working) &&
            !hasCornerPin(transform) && bitmap instanceof ImageBitmap) {
          try {
            if (graphics) graphics.add(bitmap, transform.opacity, clip.grade);
            else composite(ctx, bitmap, transform);
          }
          finally { bitmap.close(); }
          return;
        }
        drawBitmap(this.buffer, bitmap, width, height);
      } else {
        const playback = await program(clip.source, fps, width, height, track.locale);
        const frame = Math.max(
          0,
          Math.min(playback.duration - 1, Math.floor(sample.seconds * fps + 1e-6)),
        );
        if (playback.frame !== frame) await playback.seek(frame);
        // A cached scene can be drawn by different clips, even within one frame.
        const fields = motionFields(clip.source, state.peek()?.script);
        if (fields) {
          const variables = { ...project.variables };
          for (const [key, field] of Object.entries(fields))
            variables[key] = sample.variables[key] ?? field.initial;
          playback.currentScene.variables.updateSignals(variables);
        }
        if (this.buffer.width !== width || this.buffer.height !== height) {
          this.buffer.width = width;
          this.buffer.height = height;
        }
        const layer = this.buffer.getContext("2d")!;
        layer.resetTransform();
        layer.clearRect(0, 0, width, height);
        await playback.currentScene.render(layer);
      }
      capture(clip.source, track.locale, this.buffer);
      image = this.buffer;
    }
    if (graphics && image instanceof HTMLCanvasElement)
      return graphics.add(image, transform.opacity, clip.grade);
    // A browser-decoded SDR sample enters the working space at its source size,
    // before clip transforms and grading. Native samples are already converted.
    const decoded = typeof VideoFrame !== "undefined" && image instanceof VideoFrame ? image : undefined;
    const sameSpace = window.__scenotionRequest?.srgbComposition && pipeline?.isSrgbSdr(pipeline.working);
    // Projective sampling chooses its precision from the input texture.
    if (pipeline && !pipeline.direct && (!movie || decoded) && (!sameSpace || hasCornerPin(transform))) {
      const w = decoded?.displayWidth ?? width;
      const h = decoded?.displayHeight ?? height;
      if (this.graphics.width !== w) this.graphics.width = w;
      if (this.graphics.height !== h) this.graphics.height = h;
      const graphics = floatContext(this.graphics);
      graphics.clearRect(0,0,w,h);
      graphics.drawImage(image,0,0);
      pipeline.graphics(graphics);
      image = this.graphics;
    }
    composite(ctx, image, transform, movie ? track.settings : undefined, tween);
  }
}

export function drawGraphic(
  canvas: HTMLCanvasElement, width: number, height: number, graphic: TitleGraphic, locale: string,
) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.resetTransform();
  ctx.clearRect(0, 0, width, height);
  const text = graphic.text[locale];
  if (!text) return;
  const size = height / 25;
  ctx.save();
  ctx.font = "600 " + size + 'px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const w = Math.min(width * 0.82, ctx.measureText(text).width + size * 1.5);
  const x =
    graphic.position === "center"
      ? (width - w) / 2
      : graphic.position === "left"
        ? width * 0.05
        : width * 0.95 - w;
  const y = height * 0.07;
  ctx.fillStyle = "rgba(14, 17, 23, 0.92)";
  ctx.fillRect(x, y, w, 1.9 * size);
  ctx.fillStyle = "#62e5bf";
  ctx.fillRect(x, y, size * 0.12, 1.9 * size);
  ctx.fillStyle = "#fff";
  ctx.fillText(text, x + w / 2, y + size, w - size);
  ctx.restore();
}

export class SequenceRenderer {
  constructor(private readonly drain?: () => Promise<void>) {}

  private layers = new Map<number, LayerDecoder>();
  private lookahead = -1;

  // Load the shared 3D backend before a cut without advancing another scene's clock.
  private prepareThree(track: Timeline, time: number) {
    const second = Math.floor(time);
    if (second === this.lookahead) return;
    this.lookahead = second;
    const three = runtime.services.get(ids.three) as ThreeService | undefined;
    if (!three) return;
    const script = state.peek()?.script;
    for (const item of track.video ?? []) {
      if (item.hidden || item.start <= time || item.start > time + 3) continue;
      const scene = projectMotion(item.clip.source, script);
      if (scene && !("kind" in scene) && motionRequirements(scene).includes(ids.three)) {
        // The foreground loader retries and reports errors at the actual cut.
        void three.load().catch(() => {});
        break;
      }
    }
  }
  private wide = false;
  private mode(ctx: CanvasRenderingContext2D) {
    if (this.wide === isFloat(ctx.canvas)) return;
    this.wide = isFloat(ctx.canvas);
    this.surfaces = [];
    this.frames.clear();
  }
  private surfaces: HTMLCanvasElement[] = [];
  private surface(index: number, width: number, height: number) {
    const canvas = this.surfaces[index] ??= document.createElement("canvas");
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = this.wide ? floatContext(canvas) : canvas.getContext("2d")!;
    context.reset();
    return context;
  }
  private frames = new Map<number, HTMLCanvasElement>();
  private version = "";
  private renderedTrack?: Timeline;
  pause() {
    this.layers.forEach(layer => layer.stop());
  }
  dispose() {
    this.layers.forEach(layer => layer.dispose());
    this.layers.clear();
    this.frames.clear();
    this.surfaces = [];
  }
  // Projects with an implicit Motion Canvas scene still have a V1 track.
  async drawScene(ctx: CanvasRenderingContext2D, track: Timeline, render: (ctx: CanvasRenderingContext2D) => Promise<void>) {
    this.mode(ctx);
    const plugin = runtime.videoTracks;
    const lane = plugin?.read(track, 0);
    const master = plugin?.read(track, "master");
    if (!plugin || (!lane && !master)) return render(ctx);
    const { width, height } = ctx.canvas;
    const scene = this.surface(3, width, height);
    await render(scene);
    ctx.resetTransform();
    ctx.fillStyle = track.settings?.background ?? "#000";
    ctx.fillRect(0, 0, width, height);
    runtime.grading?.pipeline(track.settings)?.graphics(ctx);
    const output = master ? this.surface(4, width, height) : ctx;
    plugin.draw(output, scene.canvas, lane);
    if (master) plugin.draw(ctx, output.canvas, master);
  }
  async draw(
    ctx: CanvasRenderingContext2D,
    track: Timeline,
    time: number,
    fps: number,
    playing = false,
    useCache = true,
    graphics?: DeferredGraphics,
  ) {
    this.mode(ctx);
    const hardware = runtime.hardware;
    const cache = hardware?.cache;
    const { width, height } = ctx.canvas;
    const limit = !useCache || !hardware || document.body.dataset.render || editingPicture()
      ? 0 : hardware.capacity(track.settings?.cacheMB ?? 0, width, height * (this.wide ? 2 : 1));
    if (cache && useCache) {
      cache.offer(undefined);
      await cache.cancel();
    }
    await this.paint(ctx, track, time, fps, playing, limit, graphics);
    if (playing && useCache && !document.body.dataset.render) this.prepareThree(track, time);
    if (!limit || !cache || playing) return;
    const start = Math.round(time * fps);
    const count = Math.min(limit, Math.ceil(track.pictureEnd * fps) - start);
    if (count <= 0) return;
    const revision = state.peek()?.revision;
    cache.offer(async (valid, report) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const scratch = this.wide ? floatContext(canvas) : canvas.getContext("2d")!;
      for (let i = 0; i < count; i++) {
        if (!valid() || state.peek()?.revision !== revision || editingPicture()) break;
        await this.paint(scratch, track, (start + i) / fps, fps, false, limit);
        report((i + 1) / count);
        if (i % 4 === 3) await new Promise(resolve => setTimeout(resolve, 0));
      }
    });
  }

  private async paint(ctx: CanvasRenderingContext2D, track: Timeline, time: number, fps: number,
                      playing: boolean, limit: number, deferred?: DeferredGraphics) {
    ctx.resetTransform();
    const { width, height } = ctx.canvas;
    const key = [state.peek()?.revision, track.locale, width, height, fps].join("/");
    if (this.version !== key || this.renderedTrack !== track) {
      this.renderedTrack = track;
      this.version = key;
      this.frames.clear();
    }
    const index = Math.round(time * fps);
    const cached = limit && this.frames.get(index);
    if (cached) {
      this.layers.forEach((l) => l.stop());
      this.frames.delete(index);
      this.frames.set(index, cached);
      ctx.drawImage(cached, 0, 0);
      return;
    }
    const pipeline = runtime.grading?.pipeline(track.settings);
    const layers = pictureLayers(track, time, fps, true);
    const exporting = window.__scenotionRequest?.compositeSequence;
    if (exporting) {
      const retiring = trimNativeBitmaps(new Set(layers.map(item => item.clip.source)), this.drain);
      if (retiring) await retiring;
      if (!layers.some(item => item.clip.source.endsWith(".mp4") || hasCornerPin(item.transform)))
        releaseProjectors();
    }
    // Keep the background outside the bus. Apply bus opacity once to the combined picture.
    const plugin = runtime.videoTracks;
    const master = plugin?.read(track, "master");
    let graphics: GpuGraphics | undefined;
    if (deferred) {
      if (!master && supportsGraphics(track, layers) && !runtime.grading?.editing() &&
          layers.every(item => !plugin?.read(track, item.lane) && !unavailableMotion(item.clip.source, state.peek()?.script)))
        graphics = deferred.current ?? await deferred.open();
      if (graphics) {
        runtime.grading?.releaseGradeSurfaces();
        graphics.begin(track.settings!.background);
      } else {
        deferred.current?.release();
        ctx.reset();
      }
    }
    const output = master ? this.surface(4, width, height) : ctx;
    const used = new Set<number>();
    // An isolated first grade can run directly on the clear output. Paint the
    // background behind it before drawing any subsequent layers.
    const base = layers[0];
    const gradeFirst = exporting && window.__scenotionRequest?.srgbComposition &&
      pipeline?.isSrgbSdr(pipeline.working) && !master && base && !base.transition &&
      !plugin?.read(track, base.lane) && runtime.grading?.readGrade(base.clip.id, base.clip.grade);
    const background = () => {
      ctx.fillStyle = track.settings?.background ?? "#000";
      ctx.fillRect(0, 0, width, height);
    };
    if (!gradeFirst && !graphics) {
      background();
      pipeline?.graphics(ctx);
    }
    const samples: SharedSamples | undefined = layers.length > 1 &&
      (!document.body.dataset.render || window.__scenotionRequest?.compositeSequence)
      ? { native: new Map(), live: new Map() } : undefined;
    for (const item of layers) {
      const t = item.transition;
      const incoming = t?.right === item.clip.id;
      const lane = incoming ? -item.lane - 1 : item.lane;
      used.add(lane);
      const decoder = this.layers.get(lane) ?? new LayerDecoder();
      this.layers.set(lane, decoder);
      if (graphics) {
        await decoder.draw(ctx, track, item, fps, false, undefined, graphics);
        continue;
      }
      const transform = plugin?.read(track, item.lane);
      const grading = runtime.grading;
      const first = item === base && gradeFirst;
      const nodes = first || grading?.readGrade(item.clip.id, item.clip.grade);
      const target = first ? ctx : t ? this.surface(incoming ? 1 : 0, width, height)
        : transform || nodes ? this.surface(3, width, height) : output;
      await decoder.draw(target, track, item, fps, playing && !item.held && time < track.pictureEnd, samples);
      if (grading && nodes) await grading.renderGrade(target, state.peek()!.script.project, item.clip.id, nodes, pipeline?.working.space);
      if (first) {
        ctx.save();
        ctx.globalCompositeOperation = "destination-over";
        background();
        ctx.restore();
        continue;
      }
      if (!t) {
        if (plugin && transform) plugin.draw(output, target.canvas, transform);
        else if (nodes) output.drawImage(target.canvas, 0, 0);
        continue;
      }
      if (!incoming) continue;
      const context = this.surface(2, width, height);
      const id = t.spec.preset;
      let result = context.canvas;
      try {
        const progress = transitionProgress((time - t.start) / (t.end - t.start), t.spec.ease);
        runtime.transitionRenderers.get(id)!({
          workingSpace: pipeline?.working,
          context, outgoing: this.surfaces[0], incoming: this.surfaces[1], progress, seconds: time,
          locale: track.locale, params: transitionParams(runtime.transitions.get(id)!, t.spec),
        });
      } catch (e) {
        const message = id + " · " + String(e);
        if (document.body.dataset.render) throw Error(message);
        runtime.transitionRenderers.delete(id);
        runtime.issues.push(message);
        window.dispatchEvent(new CustomEvent("scenotion:plugin-error", { detail: message }));
        result = this.surfaces[time < t.cut ? 0 : 1];
      }
      if (plugin && transform) plugin.draw(output, result, transform);
      else output.drawImage(result, 0, 0);
    }
    if (plugin && master) plugin.draw(ctx, output.canvas, master);
    // Playback consumes prepared frames. Only seeks and explicit pre-renders populate
    // the cache, so a live video sample never replaces an exact paused frame.
    if (limit && !playing && !editingPicture() && this.version === key && this.renderedTrack === track) {
      const oldest = this.frames.size >= limit ? this.frames.keys().next().value : undefined;
      const frame =
        oldest === undefined ? document.createElement("canvas") : this.frames.get(oldest)!;
      if (oldest !== undefined) this.frames.delete(oldest);
      if (frame.width !== width || frame.height !== height) {
        frame.width = width;
        frame.height = height;
      }
      (this.wide ? floatContext(frame) : frame.getContext("2d")!).drawImage(ctx.canvas, 0, 0);
      this.frames.set(index, frame);
    }
    for (const lane of this.layers.keys())
      if (!used.has(lane)) {
        this.layers.get(lane)?.dispose();
        this.layers.delete(lane);
      }
  }
}
