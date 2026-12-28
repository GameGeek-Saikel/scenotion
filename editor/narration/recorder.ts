import { runtime } from "../plugins/state";
import { monitoring } from "./audio";
import { channel, trackChannels, targetFor, type AudioChannels } from "../../src/narration/audioModel";
import type { ProjectSettings } from "../../src/narration/projectSettings";
import { t } from "../i18n/messages";

export type RecordingResult = {
  blob: Blob;
  duration: number;
  mimeType: string;
};

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

export class VoiceRecorder {
  private cancelled = false;
  private rejectStop?: (error: Error) => void;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private startedAt = 0;
  private mimeType = "audio/webm";
  private meter?: AudioContext;
  private meterTimer?: number;
  private disconnectMonitor?: () => void;

  get inputName() {
    return this.stream?.getAudioTracks()[0]?.label || t("defaultMic");
  }

  async prepare(
    deviceId?: string,
    onFailure?: () => void,
    onLevel?: (peak: number) => void,
    settings?: ProjectSettings,
    mix = channel(),
    master = channel(),
    channels?: AudioChannels,
  ): Promise<void> {
    if (this.recorder) throw new Error(t("recordingActive"));
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(t("unavailable"));
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        channelCount: { ideal: channels ?? 1 },
        autoGainControl: false,
        echoCancellation: false,
        noiseSuppression: false,
        sampleRate: { ideal: settings?.sampleRate ?? 48000 },
      },
    });
    if (this.cancelled) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    try {
      const input = stream.getAudioTracks()[0];
      if (!input || input.readyState !== "live") throw Error(t("micLost"));
      input.addEventListener(
        "ended",
        () => {
          if (this.stream !== stream) return;
          this.cancel();
          onFailure?.();
        },
        { once: true },
      );
      const mimeType =
        settings?.capture === "pcm"
          ? "audio/webm;codecs=pcm"
          : settings?.capture === "opus"
            ? MIME_CANDIDATES[0]
            : (MIME_CANDIDATES.find((value) => MediaRecorder.isTypeSupported(value)) ?? "");
      if (mimeType && !MediaRecorder.isTypeSupported(mimeType)) throw Error(t("ps_unsupported"));
      const recorder = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: (settings?.bitrate ?? 128) * 1000,
      });
      this.recorder = recorder;
      if (onLevel) {
        this.meter = new AudioContext({
          sampleRate: settings?.sampleRate ?? 48000,
          latencyHint: "interactive",
        });
        void this.meter.resume();
        const analyzer = this.meter.createAnalyser();
        const source = this.meter.createMediaStreamSource(stream);
        source.connect(analyzer);
        if (this.meter.audioWorklet && runtime.audio) {
          const { install, stripNode } = runtime.audio;
          await install(this.meter);
          if (this.cancelled) return;
          const busChannels = trackChannels(undefined, settings?.channels);
          const inputChannels = channels ?? busChannels;
          const strip = stripNode(this.meter, Math.max(busChannels, inputChannels), inputChannels),
            bus = stripNode(this.meter, busChannels);
          strip.port.postMessage({ mix, active: false, goal: targetFor(settings) });
          bus.port.postMessage({ mix: master, active: false, goal: targetFor(settings) });
          const monitor = this.meter.createGain();
          monitor.gain.value = 0;
          this.disconnectMonitor = monitoring.subscribe((active) => {
            const now = monitor.context.currentTime;
            monitor.gain.setTargetAtTime(active ? 0.35 : 0, now, 0.003);
            strip.port.postMessage({ active });
            bus.port.postMessage({ active });
          });
          source.connect(strip).connect(bus).connect(monitor).connect(this.meter.destination);
        }
        const silent = this.meter.createGain();
        silent.gain.value = 0;
        analyzer.connect(silent).connect(this.meter.destination);
        const samples = new Float32Array(analyzer.fftSize);
        this.meterTimer = window.setInterval(() => {
          analyzer.getFloatTimeDomainData(samples);
          let peak = 0;
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
          onLevel(peak);
        }, 60);
      }
      this.mimeType = recorder.mimeType || mimeType || "audio/webm";
    } catch (error) {
      this.cleanup();
      throw error;
    }
  }
  start(onChunk: (blob: Blob) => void, onFailure: () => void) {
    const recorder = this.recorder;
    if (!recorder || this.cancelled) throw Error(t("micLost"));
    this.chunks = [];
    this.startedAt = performance.now();
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        this.chunks.push(event.data);
        onChunk(event.data);
      }
    };
    recorder.onerror = () => {
      this.cancel();
      onFailure?.();
    };
    recorder.onstop = () => {
      this.cleanup();
      onFailure?.();
    };
    recorder.start(250);
  }

  async stop(keepOpen = false): Promise<RecordingResult> {
    const recorder = this.recorder;
    if (!recorder) throw new Error(t("inactive"));
    if (recorder.state === "inactive") throw Error(t("interrupted"));
    const duration = Math.max(0.1, (performance.now() - this.startedAt) / 1000);
    return new Promise<RecordingResult>((resolve, reject) => {
      this.rejectStop = reject;
      recorder.onerror = () => {
        this.rejectStop = undefined;
        this.cleanup();
        reject(new Error(t("micFailed")));
      };
      recorder.onstop = () => {
        this.rejectStop = undefined;
        const blob = new Blob(this.chunks, {
          type: this.mimeType,
        });
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        this.chunks = [];
        if (!keepOpen) this.cleanup();
        resolve({ blob, duration, mimeType: this.mimeType });
      };
      recorder.stop();
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.rejectStop?.(new Error(t("interrupted")));
    this.rejectStop = undefined;
    const recorder = this.recorder;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    this.cleanup();
  }

  private cleanup(): void {
    this.disconnectMonitor?.();
    this.disconnectMonitor = undefined;
    window.clearInterval(this.meterTimer);
    void this.meter?.close();
    this.meter = undefined;
    this.recorder = null;
    this.chunks = [];
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
  }
}
