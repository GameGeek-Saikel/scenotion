import { audioTrackAt, VOICE_LANE } from "../../src/narration/lanes";
import { signal } from "@preact/signals";
import type { Player } from "@motion-canvas/core";
import { channel, trackChannels, targetFor, type Reading } from "../../src/narration/audioModel";
import type { Mix } from "../../src/plugins/sdk";
export type { Mix } from "../../src/plugins/sdk";
import type { Timeline } from "../../src/narration/timeline";
import { runtime } from "../plugins/state";
import { Stem } from "./stem";
import { BASE } from "./api";

type LiveReading = Reading & { heldLeft: number; heldRight: number };
export const levels = signal<Record<number, LiveReading>>({});
export const monitoring = signal(false);
export const ready = signal(false);
export const running = signal(false);
export const reversePreview = signal(false);
export const mixOf = (track: Timeline): Mix => ({
  tracks: Array.from({ length: track.audioCount }, (_, i) => track.audioTracks?.[i] ?? {}),
  voice: track.voiceTrack ?? {},
  master: track.master ?? channel(),
});
// Motion Canvas delegates transport and timekeeping to its AudioManager. Use one
// context clock so all lanes start on the same sample, including after a seek.
class AudioEngine {
  private context?: AudioContext;
  private destination?: GainNode;
  private nodes = new Map<number, AudioWorkletNode>();
  private taps = new Map<number, GainNode>();
  private routes = new Map<number, GainNode>();
  private keyListen = -2;
  private buffers = new Map<number, Stem>();
  private from = 0;
  private started = 0;
  private duration = 0;
  private muted = true;
  private volume = 1;
  private abort?: AbortController;
  private track?: Timeline;
  private mix?: Mix;
  readonly solo = signal(-1);
  toggleSolo(lane: number) {
    this.solo.value = this.solo.peek() === lane ? -1 : lane;
    if (this.mix) this.configure(this.mix, this.listen, this.keyListen);
  }
  private listen = -2;
  private loaded?: Promise<void>;
  private playing = false;
  private direction: 1 | -1 = 1;

  attach(player: Player) {
    const audio = player.audio;
    audio.getTime = () =>
      this.playing
        ? this.from + (this.context!.currentTime - this.started) * this.direction
        : this.from;
    audio.isReady = () => ready.peek();
    audio.isInRange = (t) => t >= 0 && t < this.duration;
    audio.setMuted = (v) => {
      this.muted = v;
      this.output();
    };
    audio.setVolume = (v) => {
      this.volume = v;
      this.output();
    };
    audio.setTime = (t) => {
      // Repeated backwards frame seeks must not restart the audio clock.
      if (this.direction === -1) {
        if (!this.playing) this.from = player.status.time;
        return;
      }
      this.from = Math.max(0, t);
      if (this.playing) this.start();
    };
    audio.setPaused = async (paused) => {
      if (paused) {
        if (this.playing) {
          this.from = audio.getTime();
          this.stop();
        }
        return false;
      }
      if (!this.context) return false;
      if (this.playing) {
        const time = audio.getTime();
        this.buffers.forEach((b) => b.advance(time));
        return false;
      }
      if (this.context.state === "suspended") void this.context.resume();
      if (!ready.peek() || this.context.state !== "running") return false;
      this.playing = running.value = true;
      this.nodes.forEach((n) => n.port.postMessage({ active: true }));
      if (this.direction === -1) {
        this.from = Math.min(this.from, this.duration);
        this.start();
        return false;
      }
      return true;
    };
  }
  setPreviewDirection(direction: 1 | -1, time: number, paused: boolean) {
    this.direction = direction;
    this.from = time;
    reversePreview.value = direction === -1;
    if (paused) this.stop();
    else if (this.playing) this.start();
  }
  private output() {
    if (this.destination) this.destination.gain.value = this.muted ? 0 : this.volume;
  }
  private start() {
    this.started = this.context!.currentTime;
    for (const [lane, buffer] of this.buffers)
      buffer.play(this.taps.get(lane)!, this.started, this.from, this.direction);
  }
  private stop() {
    this.playing = running.value = false;
    this.buffers.forEach((s) => s.stop());
    this.nodes.forEach((n) => n.port.postMessage({ active: false }));
  }
  reset() {
    levels.value = {};
    this.nodes.forEach((n) => n.port.postMessage({ reset: true }));
  }
  configure(mix: Mix, listen = -2, keyListen = -2) {
    this.mix = mix;
    if (!runtime.audio) {
      this.taps.forEach((tap, lane) => {
        const row = lane === VOICE_LANE ? mix.voice : mix.tracks[lane];
        tap.gain.value = row?.disabled ? 0 : 1;
      });
      return;
    }
    if (this.solo.peek() !== VOICE_LANE && this.solo.peek() >= mix.tracks.length) this.solo.value = -1;
    const solo = this.solo.peek();
    this.listen = listen;
    this.keyListen = keyListen;
    this.nodes.forEach((node, lane) => {
      const row = lane === VOICE_LANE ? mix.voice : mix.tracks[lane];
      const settings = lane < 0 ? mix.master : (row?.mix ?? channel());
      const source =
        settings.sidechain === undefined ? undefined : this.taps.get(settings.sidechain);
      const previous = this.routes.get(lane);
      if (previous !== source) {
        previous?.disconnect(node, 0, 1);
        this.routes.delete(lane);
        if (source) {
          source.connect(node, 0, 1);
          this.routes.set(lane, source);
        }
      }
      node.port.postMessage({
        mix: settings,
        keyListen: lane === keyListen,
        muted: lane >= 0 && (row?.disabled || (solo >= 0 && lane !== solo)),
        peak: lane === -1,
        goal: targetFor(this.track?.settings),
        gated: this.track?.settings?.standard !== "BS.1770-1",
        listen: lane === listen,
      });
    });
  }
  update(track: Timeline) {
    this.track = track;
    this.configure(mixOf(track));
  }
  async load(track: Timeline, project: string, revision: string, fail: (e: unknown) => void) {
    this.stop();
    this.abort?.abort();
    const controller = (this.abort = new AbortController());
    const { signal } = controller;
    ready.value = false;
    this.nodes.forEach((n) => {
      n.port.close();
      n.disconnect();
    });
    this.taps.forEach((t) => t.disconnect());
    this.taps.clear();
    this.routes.clear();
    this.nodes.clear();
    this.buffers.clear();
    this.duration = 0;
    levels.value = {};
    this.update(track);
    const lanes = new Set(
      [
        ...track.clips.filter((c) => track.narration && c.take),
        ...track.originals.filter((c) => !c.muted || track.audioTracks?.[c.lane ?? 0]?.disabled),
      ].map((c) => c.lane ?? 0),
    );
    if (!lanes.size) return;
    const rate = track.settings?.sampleRate ?? 48000,
      count = track.settings?.channels ?? 2;
    if (this.context?.sampleRate !== rate) {
      void this.context?.close();
      this.context = new AudioContext({ sampleRate: rate });
      this.destination = this.context.createGain();
      this.destination.connect(this.context.destination);
      this.loaded = runtime.audio?.install(this.context);
    }
    const context = this.context;
    const processor = runtime.audio;
    this.output();
    await this.loaded;
    if (signal.aborted) return;
    const make = (lane: number, inputChannels = count) => {
      const node = processor!.stripNode(context, Math.max(count, inputChannels), inputChannels);
      node.port.onmessage = ({ data }) => {
        if (!signal.aborted && this.playing) levels.value = { ...levels.peek(), [lane]: data };
      };
      this.nodes.set(lane, node);
      return node;
    };
    const bus = processor ? make(-1) : this.destination!;
    if (processor) bus.connect(this.destination!);
    const queue = [...lanes];
    const fetchLane = async () => {
      while (queue.length && !signal.aborted) {
        const lane = queue.shift()!;
        const q = new URLSearchParams({
          project,
          locale: track.locale,
          lane: String(lane),
          v: revision,
        });
        const channels = trackChannels(audioTrackAt(track, lane), count);
        const buffer = new Stem(context, channels, BASE + "/stem?" + q, signal, fail);
        await buffer.load();
        if (signal.aborted || !buffer.duration) continue;
        this.buffers.set(lane, buffer);
        const tap = context.createGain();
        this.taps.set(lane, tap);
        if (processor) tap.connect(make(lane, channels)).connect(bus);
        else tap.connect(bus);
        this.duration = Math.max(this.duration, buffer.duration);
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, fetchLane));
      if (signal.aborted) return;
      this.configure(this.mix!, this.listen, this.keyListen);
      ready.value = !!this.buffers.size;
    } catch (e) {
      if (!signal.aborted) throw e;
    }
  }
}
export const engine = new AudioEngine();
