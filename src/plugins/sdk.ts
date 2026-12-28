import type { ComponentType, h } from "preact";
import type { FullSceneDescription, SceneDescription } from "@motion-canvas/core";
import type { CommandHandler, InputHandler, View, Slot, FramePhase, EditorHost } from "./extensions";
import type { BrowserEntry, Manifest, Settings, StyleProfile } from "./catalog";
import type { Localized, TranslationState } from "../narration/model";
import type { AudioTrack, Channel, Reading } from "../narration/audioModel";
import type { ProjectSettings } from "../narration/projectSettings";
import type { Studio, Timeline } from "../narration/timeline";
import type { MotionScene } from "../motion/schema";

/** Use in a render entry with ctx.service and ctx.motion. */
export type MotionService<T> = {
  load(): Promise<T>;
  createScene(definition: MotionScene): Promise<ReturnType<typeof import("@motion-canvas/2d").makeScene2D>>;
};
export type ThreeService = MotionService<typeof import("../../plugins/three/src/core")>;
export type MathService = MotionService<typeof import("../../plugins/math/src/core")>;
export type { MotionScene };

export type Cliff = {
  parse: typeof import("@cliff-format/core").parse;
  resolveEntry: typeof import("@cliff-format/core").resolveEntry;
  validate: typeof import("@cliff-format/core").validate;
  serialize: typeof import("@cliff-format/core").serialize;
  read(input: string | Uint8Array, clan: "editor" | "video"): import("@cliff-format/core").CliffDocument;
  createI18n: typeof import("@cliff-format/i18n").createI18n;
};
export type Frame = { context: CanvasRenderingContext2D; seconds: number; locale: string };
export type { TransitionPreset, TransitionSpec, AudioCurve } from "../narration/transitions";
export type TransitionRenderer = (frame: Frame & {
  workingSpace?: import("../narration/colorSpaces").Profile;
  outgoing: HTMLCanvasElement;
  incoming: HTMLCanvasElement;
  progress: number;
  params: Readonly<Record<string, number>>;
}) => void;
export type Appearance = {
  profile?: Readonly<StyleProfile>;
  configure?(style: StyleProfile): void;
  setAccent(color: string): void;
  setFont(family: string): void;
  animate(element: Element, frames: Keyframe[], duration?: number): Animation | undefined;
};
export type Preference = {
  key: string;
  label: string;
  initial: string;
  options: { value: string; label: string }[];
};
export type VideoSettingsProps = {
  studio: Studio;
  draft: ProjectSettings;
  setDraft(update: ProjectSettings | ((old: ProjectSettings) => ProjectSettings)): void;
  captions: Localized<boolean>;
  importCaptions(locale: string, messages: Record<string, string>, statuses?: Record<string, TranslationState>): void;
  setCaptions(update: Localized<boolean> | ((old: Localized<boolean>) => Localized<boolean>)): void;
  t(key: string): string;
};
export type Mix = { tracks: AudioTrack[]; voice: AudioTrack; master: Channel };
type Observable<T> = { readonly value: T; peek(): T };
export type AudioHost = {
  current(): Timeline | undefined;
  mixOf(track: Timeline): Mix;
  pendingMix: Observable<Partial<Mix> | null>;
  changeMix(update: Partial<Mix>): void;
  saveMix(): void;
  mixError: Observable<string>;
  trackLocked(kind: "audio", lane: number): boolean;
  engine: {
    reset(): void;
    configure(mix: Mix, listen?: number, keyListen?: number): void;
  };
  levels: Observable<Record<number, Reading & { heldLeft: number; heldRight: number }>>;
  running: Observable<boolean>;
  mixerMute: { value: { muted(lane: number): boolean; toggle(lane: number): void } | null };
  showInspector: Observable<boolean>;
  action(fn: () => Promise<void>): Promise<void>;
  busy: Observable<boolean>;
  phase: Observable<string>;
  error: { value: string };
  progress: { value: string };
  presetsUrl: string;
  readJson<T>(response: Response): Promise<T>;
  usePlayer(): { togglePlayback(): void };
  installTooltips(doc: Document): void;
  t(key: string): string;
};
export type MixerProps = {
  studio: Studio;
  lane: number;
  locale: string;
  channel: Channel;
  locked: boolean;
  change(channel: Channel): void;
};
export type Contributions = {
  color: {
    apply(ctx: CanvasRenderingContext2D, project: string, settings?: ProjectSettings): void | Promise<void>;
    settings?: ComponentType<ColorSettingsProps>;
  };
  appearance: Appearance & {
    layout: { materials: number; fxLibrary?: number; inspector: number; timeline: number };
    preferences: Preference[];
    sample?: ComponentType<{ values: Readonly<Record<string, string>>; t(key: string): string }>;
    theme: string;
    toggleTheme(): string;
  };
  audio: {
    install(context: AudioContext): Promise<void>;
    stripNode(context: AudioContext, count: number, inputChannels?: number): AudioWorkletNode;
    inspector: ComponentType<MixerProps>;
    meter?: ComponentType;
  };
  video: {
    languages(settings?: { languages?: string[]; sourceLanguage?: string }): string[];
    register(locale: string, messages: Record<string, string>): void;
    settings?: ComponentType<VideoSettingsProps>;
  };
};
export type SceneLoader = () => Promise<FullSceneDescription>;
export type ColorSettingsProps = {
  sources?: Studio["videos"];
  draft: ProjectSettings;
  patch(value: Partial<ProjectSettings>): void;
  select(key: keyof ProjectSettings, values: readonly (number | string)[], labels?: string[]): preact.ComponentChildren;
  numeric(key: keyof ProjectSettings, min: number, max: number, step?: number): preact.ComponentChildren;
  uploading: boolean;
  setUploading(value: boolean): void;
  report(message: string): void;
  t(key: string): string;
};
export type EditorPageIcon = "file" | "image" | "video" | "layout" | "palette";
export type EditorPageOptions = {
  position?: "beforeVideo" | "afterVideo";
  /** Inline controls next to View, and panel controls inside the View menu. */
  tools?: ComponentType;
  panels?: ComponentType;
};

export type Context = {
  api: string;
  id: string;
  project?: string;
  manifest: Readonly<Manifest>;
  settings: Readonly<Settings>;
  target: BrowserEntry;
  exporting: boolean;
  h: typeof h;
  hooks: typeof import("preact/hooks");
  audioHost(): Promise<AudioHost>;
  workletURL?: string;
  has(id: string): boolean;
  service<T>(id: string): T | undefined;
  provide<K extends keyof Contributions>(kind: K, value: Contributions[K]): void;
  language(locale: string, name: string, messages: Record<string, string>): void;
  motion<T>(name: string, load: () => Promise<SceneDescription<T>>): void;
  /** Register a declared video preset in the render entry. The destination starts transparent. */
  transition(id: string, render: TransitionRenderer): void;
  style(css: string): void;
  motionCanvas(): Promise<{ core: typeof import("@motion-canvas/core"); two: typeof import("@motion-canvas/2d") }>;
  sceneMessages(locale: string, messages: Record<string, string>): void;
  command(title: string, run: () => void | Promise<void>): void;
  /** Register a wrapper, or claim an exclusive replacement in the manifest. */
  view(slot: Slot, component: View): void;
  /** Register a project editor with a local ID and a translatable title. */
  editorPage(id: string, title: string, component: ComponentType, icon?: EditorPageIcon,
    options?: EditorPageOptions | EditorPageOptions["position"]): void;
  onInput(handler: InputHandler): void;
  intercept(handler: CommandHandler): void;
  shortcut(chord: string, title: string, run: () => void | Promise<void>): void;
  editorHost(): Promise<EditorHost>;
  /** Managed projects composite sRGB overlays by default. Choose working for direct pixel access. */
  onFrame(draw: (frame: Frame) => void, phase?: FramePhase, target?: "overlay" | "working"): void;
  onDispose(dispose: () => void): void;
};
export type Activate = (ctx: Context) => unknown | Promise<unknown>;
export type MixFactory = (sampleRate: number, channel: Channel, target: number, settings?: Readonly<Settings>) => {
  process(left: Float32Array, right: Float32Array | undefined, frames: number,
          key?: Float32Array, keyRight?: Float32Array, mono?: boolean): void | Promise<void>;
};
export type BeforeExport = (job: {
  api: string;
  project: string;
  revision: string;
  languages: string[];
  plugins: string[];
  settings: Readonly<Settings>;
}) => void | Promise<void>;
