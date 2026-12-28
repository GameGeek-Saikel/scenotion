import { audioAccept, videoAccept } from "../../../src/narration/codecs";
import type { CoverEncoders } from "../../../src/narration/coverEncoding";
import { audioCodecs, containers, deliveryPresets } from "../../../src/narration/delivery";
import { basicFormats, imageFormats, type extraImageFormats } from "../../../src/plugins/media";

type Extended = typeof extraImageFormats[number];

async function encodeImage(data: ImageData, format: Extended, settings: Pick<CoverEncoders, Extended>) {
  let bytes: ArrayBuffer;
  if (format === "jxl") {
    const { quality, effort, progressive, decodingSpeed, lossless } = settings.jxl;
    const { default: encode } = await import("@jsquash/jxl/encode.js");
    bytes = await encode(data, lossless ? { lossless, effort } :
      { quality, effort, progressive, decodingSpeedTier: decodingSpeed });
  } else {
    const { quality, alphaQuality, speed, subsampling, lossless } = settings.avif;
    const { default: encode } = await import("@jsquash/avif/encode.js");
    const subsample = { "420": 1, "422": 2, "444": 3 }[subsampling];
    bytes = await encode(data, lossless ? { lossless, speed } :
      { quality, qualityAlpha: alphaQuality, speed, subsample });
  }
  return new Blob([bytes], { type: "image/" + format });
}

async function decodeImage(blob: Blob, format: Extended) {
  const data = await blob.arrayBuffer();
  return format === "jxl"
    ? (await import("@jsquash/jxl/decode.js")).default(data)
    : (await import("@jsquash/avif/decode.js")).default(data);
}

export default function activate() {
  return { audioAccept, videoAccept, audioCodecs, containers, deliveryPresets,
    imageFormats, imageAccept: basicFormats.imageAccept + ",image/avif,image/jxl,.avif,.jxl", encodeImage, decodeImage };
}
