import { Strip, channel, toDb } from "../../../src/narration/mixer";
import { Meter } from "../../../src/narration/loudness";
import { PeakHold } from "../../../src/narration/metering";

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  port: MessagePort;
  constructor(options?: unknown);
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class Processor extends AudioWorkletProcessor {
  private strip = new Strip(sampleRate, channel());
  private meter = new Meter(sampleRate);
  private leftHold = new PeakHold();
  private rightHold = new PeakHold();
  private gated = true;
  private peak = false;
  private keyListen = false;
  private active = false;
  private readonly monoInput: boolean;
  constructor(options?: { processorOptions?: { inputChannels?: number } }) {
    super();
    this.monoInput = options?.processorOptions?.inputChannels === 1;
    this.port.onmessage = ({ data }) => {
      if (data.mix) this.keyListen = !!data.keyListen;
      if (data.mix) this.strip.configure(data.mix, data.muted, data.listen, data.goal);
      if (data.active !== undefined) this.active = data.active;
      if (
        data.reset ||
        (data.peak !== undefined && data.peak !== this.peak) ||
        (data.gated !== undefined && data.gated !== this.gated)
      ) {
        this.peak = data.peak ?? this.peak;
        this.gated = data.gated ?? this.gated;
        this.meter = new Meter(sampleRate, this.gated, this.peak);
      }
      if (data.reset || data.active === false) {
        this.leftHold = new PeakHold();
        this.rightHold = new PeakHold();
      }
    };
  }
  private copyInput(
    l: Float32Array,
    r: Float32Array | undefined,
    input: Float32Array[] = [],
    mono: boolean,
  ) {
    const [left, right] = input;
    if (!left) return;
    if (mono && right) {
      for (let i = 0; i < l.length; i++) l[i] = (left[i] + right[i]) / 2;
    } else {
      l.set(left);
    }
    if (!mono) r?.set(right ?? left);
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const [l, r] = outputs[0],
      input = inputs[0];
    if (!this.active) return true;
    this.copyInput(l, r, input, this.monoInput);
    const key = inputs[1];
    this.strip.process(l, r, l.length, key?.[0], key?.[1], this.monoInput);
    if (this.keyListen) {
      l.fill(0);
      r?.fill(0);
      this.copyInput(l, r, key, !r);
    }
    const reading = this.meter.push(l, r);
    if (reading) {
      this.port.postMessage({
        ...reading,
        heldLeft: this.leftHold.push(reading.left, currentTime),
        heldRight: this.rightHold.push(reading.right, currentTime),
        keyDb: toDb(this.strip.keyPeak),
        inputDb: toDb(this.strip.inputPeak),
        gateGr: this.strip.gateGr,
        limitGr: this.strip.limitGr,
        gr: this.strip.gr,
        ess: this.strip.ess,
      });
      this.strip.keyPeak = this.strip.inputPeak = 0;
    }
    return true;
  }
}

registerProcessor("scenotion-strip", Processor);
