import type { Studio } from "./timeline";
import { projectGpus } from "./encoding.ts";
import { sourceProfile } from "./colorSpaces.ts";
import { playbackFormat } from "./projectSettings.ts";
import { ids } from "../plugins/manifest.ts";

export type SourceProxyPlan = {
  token: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  matrix?: string;
  bitrate: number;
};

/** A browser cannot honor a named adapter or an explicitly selected software codec. */
export function browserProxyAllowed(state: Studio, file: string, height: number) {
  const settings = state.script.settings;
  const plugins = state.plugins?.enabled;
  const codecs = settings?.codecs;
  const asset = state.videos.find(v => v.file === file);
  if (!asset || asset.audioOnly || asset.offline || !settings) return false;
  const profile = sourceProfile(settings, asset);
  return profile.range === "sdr" && ["srgb", "rec709"].includes(profile.space) &&
    !!height && settings.proxy === height && !!plugins?.includes(ids.hardware) &&
    playbackFormat(settings.proxyFormat, plugins.includes(ids.formats)) === "h264" &&
    !projectGpus(codecs) && codecs?.proxyEncoder === "hardware" &&
    (!codecs?.proxyDecoder || codecs.proxyDecoder === "hardware") &&
    !settings.management?.overrides?.[file] && /^take-[a-f0-9-]{36}\.mp4$/.test(file);
}
