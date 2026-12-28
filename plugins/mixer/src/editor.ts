import { lazy } from "preact/compat";
import type { Context, AudioHost } from "../../../src/plugins/sdk";

export function stripNode(context: AudioContext, count: number, inputChannels = count) {
  return new AudioWorkletNode(context, "scenotion-strip", {
    numberOfInputs: 2,
    outputChannelCount: [count],
    channelCountMode: "max",
    processorOptions: { inputChannels },
  });
}

export let host: AudioHost;
export default function activate(ctx: Context) {
  ctx.provide("audio", {
    install: context => context.audioWorklet.addModule(ctx.workletURL!), stripNode,
    inspector: lazy(async () => {
      host = await ctx.audioHost();
      return { default: (await import("./Mixer")).Mixer };
    }),
    meter: lazy(async () => {
      host = await ctx.audioHost();
      return { default: (await import("./MixerControls")).LoudnessIcon };
    }),
  });
  return { load: () => import("../../../src/narration/mixer") };
}
