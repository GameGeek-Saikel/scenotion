import type { CodecSettings } from "../narration/codecs";
import type { AudioCodec, Delivery, Encoding, deliveryPresets } from "../narration/delivery";
import { encoderBackend, isSoftware } from "../narration/encoding.ts";
import { ids } from "./catalog.ts";

export const basicFormats = {
  imageFormats: ["png", "jpeg", "webp"] as const,
  imageAccept: "image/png,image/jpeg,image/webp",
  videoAccept: ".mp4",
  audioAccept: ".mp3,.wav,.aac,.m4a",
  containers: ["mp4"] as const,
  audioCodecs: ["aac", "aac_adts", "mp3", "pcm_s16le", "pcm_s24le"] as readonly AudioCodec[],
  deliveryPresets: ["custom", "master", "share"] as readonly (typeof deliveryPresets)[number][],
};

export const extraImageFormats = ["avif", "jxl"] as const;
export const imageFormats = [...basicFormats.imageFormats, ...extraImageFormats] as const;
export type ImageFormat = typeof imageFormats[number];
export function extendedImage(format: ImageFormat): format is typeof extraImageFormats[number] {
  return format === "avif" || format === "jxl";
}

export const cpuCodecs: CodecSettings = {
  importDecoder: "cpu", importEncoder: "cpu", proxyDecoder: "cpu", proxyEncoder: "cpu",
  previewDecoder: "cpu", exportDecoder: "cpu", exportEncoder: "cpu", gpus: [],
};

export function exportDefaults(codecs: CodecSettings | undefined, hardware: boolean, formats: boolean) {
  const codec = formats ? codecs?.format ?? "h264" : "h264";
  const encoder = encoderBackend(codecs?.exportEncoder ?? "cpu");
  return { codec, encoder: (!hardware && !isSoftware(encoder)) || (encoder === "svt" && codec !== "av1") ? "cpu" : encoder };
}

export function missingMediaPlugin(o: Encoding, hardware: boolean, formats: boolean) {
  if (!formats && ((o.video && (o.container !== "mp4" || o.codec !== "h264"))
    || (o.audio && !basicFormats.audioCodecs.includes(o.audioCodec)))) return ids.formats;
  if (!hardware && o.video && (!isSoftware(o.encoder) || (o.decoder && o.decoder !== "cpu"))) return ids.hardware;
}

// Adapt a saved delivery for this session without overwriting the original preset.
export function availableDelivery(saved: Delivery, hardware: boolean, formats: boolean): Delivery {
  const o = { ...saved };
  if (!formats) {
    if (o.preset && !basicFormats.deliveryPresets.includes(o.preset)) o.preset = "custom";
    if (o.container !== "mp4" || o.codec !== "h264") {
      o.container = "mp4";
      o.codec = "h264";
      o.encoder = "cpu";
      o.tuning = undefined;
      o.bitrate = 0;
    }
    if (!basicFormats.audioCodecs.includes(o.audioCodec) ||
        (o.video && o.audioMode !== "files" && o.audioCodec !== "aac")) {
      o.audioCodec = "aac";
      o.audioQuality = undefined;
    }
  }
  if (!hardware) {
    o.decoder = undefined;
    if (!isSoftware(o.encoder)) {
      o.encoder = "cpu";
      o.tuning = undefined;
    }
  }
  return o;
}
