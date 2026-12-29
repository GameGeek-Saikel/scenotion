import { defaultManagement, outputProfile } from "./colorSpaces.ts";
import type { Encoding, FrameRequest } from "./delivery";
import { projectGpus } from "./encoding.ts";
import type { ProjectSettings } from "./projectSettings";

/** Leave device selection, explicit tuning and high-precision outputs to the native encoder. */
export function fastExportPlan(
  o: Encoding, settings: ProjectSettings | undefined, hardware: boolean,
): FrameRequest["webCodecs"] {
  if (!hardware || !o.video || o.exportMode !== "simple" || o.manualEncoder ||
      projectGpus(settings?.codecs) || o.encoder !== "cpu" ||
      (o.outputFilter && o.outputFilter !== "native") ||
      (o.tuning && Object.values(o.tuning).some(value => value !== undefined))) return;
  const { codec, container } = o;
  if (codec !== "h264" && codec !== "hevc" && codec !== "av1") return;
  if (container !== "mp4" && !(codec === "av1" && container === "mkv")) return;
  const profile = o.managedOutput ?? outputProfile(settings?.management ?? defaultManagement, settings?.outputSpace);
  if (profile.space !== "srgb" || profile.range !== "sdr") return;
  const width = Math.floor((settings?.width ?? 1920) * o.scale);
  const height = Math.floor((settings?.height ?? 1080) * o.scale);
  if (!width || !height || width % 2 || height % 2) return;
  // WebCodecs takes bits/s. Match the simple panel's estimate when no target was set.
  const estimate = Math.round(width * height * o.fps * (codec === "h264" ? 0.14 : 0.09));
  const bitrate = o.bitrate ? o.bitrate * 1000 : Math.max(500_000, estimate);
  return { codec, width, height, bitrate, keyInterval: o.keyInterval || Math.round(o.fps * 2) };
}
