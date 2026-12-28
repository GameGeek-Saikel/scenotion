import { Strip } from "../../../src/narration/mixer.ts";
import type { MixFactory } from "../../../src/plugins/sdk";

const create: MixFactory = (rate, channel, target) => {
  const strip = new Strip(rate, channel);
  strip.configure(channel, false, false, target);
  return strip;
};
export default create;
