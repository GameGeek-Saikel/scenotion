export const videoAccept =
  "video/*,.mp4,.mov,.m4v,.mkv,.webm,.avi,.wmv,.asf,.flv,.f4v,.ts,.mts,.m2ts,.mpg,.mpeg,.vob,.mxf,.3gp,.3g2,.dv,.ogv,.ivf,.h264,.hevc,.gif";
export const audioAccept =
  "audio/*,.wav,.w64,.mp3,.mp2,.m4a,.flac,.ogg,.oga,.opus,.aac,.aif,.aiff,.alac,.wma,.amr,.ape,.ac3,.eac3,.dts,.au,.caf,.wv,.tta,.mka,.webm";
export const videoFormats = ["h264", "hevc", "av1"] as const;
export type VideoFormat = (typeof videoFormats)[number];
export const formatName = { h264: "H.264 (AVC)", hevc: "H.265 (HEVC)", av1: "AV1" };
export type CodecSettings = {
  importDecoder?: string;
  importEncoder?: string;
  proxyDecoder?: string;
  proxyEncoder?: string;
  previewDecoder?: string;
  exportDecoder?: string;
  gpus?: string[];
  exportEncoder?: string;
  format?: VideoFormat;
};
export type VideoDevice = {
  vulkanProres?: { index: number; profiles: ("prores-proxy" | "prores-lt")[] };
  id: string;
  name: string;
  memoryMB?: number;
  displayActive?: boolean;
  decode: VideoFormat[];
  encode: VideoFormat[];
};
export type HardwareInfo = {
  system: { processor: string; memoryMB: number };
  devices: VideoDevice[];
  outputs: import("./encoding").ExportDevice[];
};
