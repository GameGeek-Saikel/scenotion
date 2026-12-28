import {
  videoChoices,
  videoLabel,
  type Container,
  type Encoding,
  type VideoCodec,
} from "./delivery.ts";
import type { CodecSettings } from "./codecs";

export const rateModes = ["auto", "cqp", "crf", "cbr", "vbr", "cqvbr", "lossless"] as const;
export const passes = ["disabled", "qres", "fullres", "legacy", "twopass"] as const;
export const outputFilters = [
  "native",
  "neighbor",
  "bilinear",
  "bicubic",
  "area",
  "lanczos",
] as const;
export const xPresets = [
  "ultrafast",
  "superfast",
  "veryfast",
  "faster",
  "fast",
  "medium",
  "slow",
  "slower",
  "veryslow",
];
export const nvPresets = ["p1", "p2", "p3", "p4", "p5", "p6", "p7"];
export const legacyPresets = ["hp", "hq", "fast", "medium", "slow", "llhq", "llhp"];

export type VideoTuning = {
  rateControl?: (typeof rateModes)[number];
  quality?: number;
  maxBitrate?: number;
  keySeconds?: number;
  speed?: string;
  tune?: string;
  profile?: string;
  multipass?: (typeof passes)[number];
  lookahead?: number;
  aq?: boolean;
  aqStrength?: number;
  temporalAQ?: boolean;
  bFrames?: number;
};

export const softwareNames: Record<VideoCodec, string> = {
  mpeg2video: "mpeg2video",
  mjpeg: "mjpeg",
  h264: "libx264",
  hevc: "libx265",
  av1: "libaom-av1",
  vp9: "libvpx-vp9",
  prores: "prores_ks",
  webp: "libwebp",
  gif: "gif",
};

export type Capabilities = {
  modern?: boolean;
  main10?: boolean;
  bFrames?: boolean;
  lookahead?: boolean;
  aq?: boolean;
  temporalAQ?: boolean;
  lossless?: boolean;
};
export type ExportDevice = {
  id: string;
  name: string;
  memoryMB?: number;
  displayActive?: boolean;
  codecs: Partial<Record<VideoCodec, Capabilities>>;
};

export const backends = ["cpu", "svt", "nvenc", "amf", "qsv", "vaapi", "videotoolbox"] as const;
export const hardwareId = /^(GPU-[a-f0-9-]{36}|(nvenc|amf|qsv|vaapi|videotoolbox):\d{1,4})$/i;
export function encoderBackend(id: string) {
  return id.startsWith("GPU-") ? "nvenc" : id.split(":")[0];
}
export const isSoftware = (id: string) => id === "cpu" || id === "svt";

// Earlier projects stored the NVIDIA UUID in the default encoder field.
export function projectGpus(settings?: CodecSettings) {
  const legacy = settings?.exportEncoder;
  return settings?.gpus ?? (legacy && hardwareId.test(legacy) ? [legacy] : undefined);
}

export function decodingMode(mode: "cpu" | "hardware"): CodecSettings {
  return { importDecoder: mode, proxyDecoder: mode, previewDecoder: mode, exportDecoder: mode };
}

export function withGpus(value: CodecSettings, gpus?: string[]): CodecSettings {
  const next = { ...value, gpus, exportEncoder: encoderBackend(value.exportEncoder ?? "cpu") };
  if (gpus?.length === 0) {
    return {
      ...next,
      ...decodingMode("cpu"),
      importEncoder: "cpu",
      proxyEncoder: "cpu",
      exportEncoder: isSoftware(next.exportEncoder) ? next.exportEncoder : "cpu",
    };
  }
  for (const key of [
    "importEncoder",
    "proxyEncoder",
    "importDecoder",
    "proxyDecoder",
    "previewDecoder",
    "exportDecoder",
  ] as const)
    if (value[key]?.startsWith("GPU-")) next[key] = "hardware";
  return next;
}

export function encoderName(encoder: string, codec: VideoCodec) {
  const backend = encoderBackend(encoder);
  if (backend === "cpu") return softwareNames[codec];
  if (backend === "svt") return "libsvtav1";
  return (codec === "mpeg2video" ? "mpeg2" : codec) + "_" + backend;
}

const vendors: Record<string, string> = {
  nvenc: "NVIDIA NVENC",
  amf: "AMD AMF",
  qsv: "Intel QSV",
  vaapi: "VA-API",
  videotoolbox: "Apple VideoToolbox",
};
export function encoderLabel(encoder: string, codec: VideoCodec) {
  const backend = encoderBackend(encoder);
  if (backend === "svt") return "SVT-AV1";
  if (backend === "cpu") {
    const labels: Partial<Record<VideoCodec, string>> = {
      h264: "x264 (H.264)",
      hevc: "x265 (HEVC)",
      av1: "AOM AV1",
      vp9: "libvpx VP9",
    };
    return labels[codec] ?? videoLabel[codec];
  }
  return vendors[backend] + " " + (codec === "hevc" ? "HEVC" : videoLabel[codec]);
}

export function encoderChoices(devices: ExportDevice[], container: Container, gpus?: string[]) {
  const choices = new Map<
    string,
    {
      name: string;
      label: string;
      codec: VideoCodec;
      encoder: string;
      device: string;
      caps: Capabilities;
    }
  >();
  for (const device of devices) {
    if (!isSoftware(device.id) && gpus && !gpus.includes(device.id)) continue;
    const encoder = encoderBackend(device.id);
    for (const codec of videoChoices[container]) {
      const caps = device.codecs[codec];
      const name = encoderName(encoder, codec);
      if (!caps || choices.has(name)) continue;
      choices.set(name, {
        name,
        label: encoderLabel(encoder, codec),
        codec,
        encoder,
        device: device.id,
        caps,
      });
    }
  }
  return [...choices.values()];
}

export function videoControls(
  { codec, encoder }: Pick<Encoding, "codec" | "encoder">,
  caps?: Capabilities,
) {
  const modern = caps?.modern ?? true;
  const backend = encoderBackend(encoder);
  const svt = backend === "svt";
  const nv = backend === "nvenc";
  const amf = backend === "amf";
  const qsv = backend === "qsv";
  const cpu = isSoftware(encoder);
  const avc = codec === "h264";
  const x = avc || codec === "hevc";
  const inter = x || codec === "av1" || codec === "vp9";
  const modes: (typeof rateModes)[number][] = ["auto"];
  if (nv) {
    modes.push("cqp", "cbr", "vbr", "cqvbr");
    if (caps?.lossless !== false) modes.push("lossless");
  } else if (!cpu && inter) {
    if (amf || qsv) modes.push("cqp", "cbr");
    modes.push("vbr");
  } else if (svt) modes.push("crf", "cqp", "vbr");
  else if (x) modes.push("crf", "cqp", "cbr", "vbr", "lossless");
  else if (inter) modes.push("crf", "cbr", "vbr");
  const profiles =
    !cpu && !nv && !qsv && !amf
      ? []
      : avc
        ? ["baseline", "main", "high"]
        : codec === "hevc"
          ? caps?.main10 === false
            ? ["main"]
            : ["main", "main10"]
          : codec === "prores"
            ? ["proxy", "lt", "standard", "hq"]
            : [];
  const speeds = nv
    ? modern
      ? nvPresets
      : legacyPresets
    : amf
      ? ["speed", "balanced", "quality"]
      : qsv && inter
        ? xPresets.slice(2, 9)
        : !cpu
          ? []
          : x
            ? xPresets
            : inter
              ? Array.from({ length: svt ? 13 : codec === "vp9" ? 6 : 9 }, (_, i) => String(i))
              : [];
  const tunes = nv
    ? modern
      ? ["hq", "ll", "ull"]
      : []
    : !cpu
      ? []
      : avc
        ? ["film", "animation", "grain", "stillimage", "fastdecode", "zerolatency"]
        : x
          ? ["animation", "grain", "fastdecode", "zerolatency"]
          : [];
  const quality = !cpu ? 20 : avc ? 23 : x ? 24 : codec === "vp9" ? 31 : codec === "webp" ? 85 : 32;
  return {
    nv,
    x,
    inter,
    modes,
    profiles,
    speeds,
    tunes,
    quality,
    cpu,
    amf,
    qsv,
    maxQuality: codec === "webp" ? 100 : nv || x ? 51 : 63,
    maxLookahead: !cpu ? 32 : x ? 60 : 25,
    speed: nv
      ? modern
        ? "p5"
        : "hq"
      : amf
        ? "balanced"
        : qsv || x
          ? "medium"
          : codec === "vp9"
            ? "4"
            : "8",
  };
}

export function keyFrames(o: Encoding, fps: number) {
  const seconds = o.tuning?.keySeconds;
  if (seconds === undefined) return o.keyInterval ?? 0;
  return seconds ? Math.max(1, Math.round(seconds * fps)) : 0;
}

export function tuningError(o: Encoding, caps?: Capabilities) {
  const t = o.tuning ?? {};
  if (o.encoder === "svt" && o.codec !== "av1") return "encoder";
  const c = videoControls(o, caps);
  const mode = t.rateControl ?? "auto";
  if (!c.modes.includes(mode)) return "rateControl";
  if ((mode === "cbr" || mode === "vbr") && !o.bitrate) return "bitrate";
  if (
    (mode === "vbr" && t.maxBitrate && t.maxBitrate < o.bitrate) ||
    (mode === "cqvbr" && !t.maxBitrate)
  )
    return "maxBitrate";
  if (
    t.quality !== undefined &&
    (t.quality > c.maxQuality || (t.quality === 0 && (mode === "cqvbr" || (c.x && c.cpu))))
  )
    return "quality";
  if (t.profile && !c.profiles.includes(t.profile)) return "profile";
  if (t.speed && !c.speeds.includes(t.speed) && !(!caps && c.nv && legacyPresets.includes(t.speed)))
    return "speed";
  if (t.tune && !c.tunes.includes(t.tune)) return "tune";
  if (t.multipass === "twopass") {
    if (!c.cpu || (!c.x && o.codec !== "vp9") || mode !== "vbr") return "multipass";
  } else if (
    t.multipass &&
    t.multipass !== "disabled" &&
    (!c.nv || mode === "lossless" || (caps && (t.multipass === "legacy") === !!caps.modern))
  )
    return "multipass";
  if (
    t.bFrames !== undefined &&
    (caps?.bFrames === false || !c.x || (t.profile === "baseline" && t.bFrames > 0))
  )
    return "bFrames";
  if (t.lookahead !== undefined && (caps?.lookahead === false || t.lookahead > c.maxLookahead))
    return "lookahead";
  if (c.qsv && mode !== "vbr" && (t.lookahead || t.aq)) return t.aq ? "aq" : "lookahead";
  if (c.cpu && o.codec === "hevc" && t.lookahead !== undefined && t.lookahead <= (t.bFrames ?? 4))
    return "lookahead";
  if (mode === "lossless" && (t.aq || t.temporalAQ)) return "aq";
  if (t.aq && (caps?.aq === false || (c.cpu && mode === "cqp"))) return "aq";
  if (
    t.aqStrength !== undefined &&
    (c.nv ? !Number.isInteger(t.aqStrength) || t.aqStrength < 1 : t.aqStrength > 3)
  )
    return "aqStrength";
  if (t.temporalAQ && (!c.nv || caps?.temporalAQ === false)) return "temporalAQ";
  if (c.cpu && o.codec === "h264" && mode === "lossless" && t.profile) return "profile";
}
