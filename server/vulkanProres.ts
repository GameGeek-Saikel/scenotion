import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CodecSettings, VideoDevice } from "../src/narration/codecs";
import { projectGpus } from "../src/narration/encoding.ts";
import type { ProxyFormat } from "../src/narration/projectSettings";
import { ffmpeg } from "./media.ts";
import { intermediateArgs, vulkanArgs } from "./previewCodec.ts";

const run = promisify(execFile);
const options = { windowsHide: true, timeout: 15000 };
const sample = ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30"];
type Capability = NonNullable<VideoDevice["vulkanProres"]>;

export function selectVulkan(devices: VideoDevice[], settings: CodecSettings | undefined, format: ProxyFormat) {
  if (format !== "prores-proxy" && format !== "prores-lt") return;
  const requested = settings?.proxyEncoder ?? "hardware";
  const allowed = projectGpus(settings);
  return devices.find(
    (d) =>
      d.id !== "cpu" &&
      (requested === "hardware" || requested === d.id) &&
      (!allowed || allowed.includes(d.id)) &&
      d.vulkanProres?.profiles.includes(format),
  )?.vulkanProres?.index;
}

// Vulkan indices need not match CUDA or DXGI. Never guess between identically named adapters.
export function matchVulkan(devices: VideoDevice[], log: string) {
  const rows = Array.from(log.matchAll(/\[Vulkan [^\]]*\]\s+(\d+): (.+?) \((?:discrete|integrated|virtual)\)/gi));
  const matches = new Map<VideoDevice, number>();
  for (const [, index, name] of rows) {
    if (rows.filter((row) => row[2] === name).length !== 1) continue;
    const candidates = devices.filter((d) => d.id !== "cpu" && d.name.replace(/^GPU \d+ · /, "") === name);
    if (candidates.length === 1) matches.set(candidates[0], Number(index));
  }
  return matches;
}

export async function probeVulkanProres(devices: VideoDevice[]) {
  if (!devices.some((d) => d.id !== "cpu")) return;
  const log = await run(
    ffmpeg,
    ["-hide_banner", "-v", "verbose", ...vulkanArgs(0), ...sample, "-frames:v", "1", "-f", "null", "-"],
    options,
  ).then(
    (r) => r.stderr,
    (e) => String(e.stderr ?? ""),
  );
  for (const [device, index] of matchVulkan(devices, log)) {
    const profiles: Capability["profiles"] = [];
    for (const format of ["prores-proxy", "prores-lt"] as const) {
      const args = intermediateArgs(format, "pipe:1", { width: 640, height: 360 }, index);
      const data = await run(
        ffmpeg,
        ["-v", "error", "-xerror", ...vulkanArgs(index), ...sample, "-frames:v", "2", "-f", "rawvideo", ...args],
        { ...options, encoding: "buffer" },
      ).then(
        (r) => r.stdout,
        () => undefined,
      );
      if (!data || data.length < 16) continue;
      const second = data.readUInt32BE(0);
      if (
        second >= 8 &&
        second + 8 <= data.length &&
        data.toString("ascii", 4, 8) === "icpf" &&
        data.toString("ascii", second + 4, second + 8) === "icpf" &&
        second + data.readUInt32BE(second) === data.length
      )
        profiles.push(format);
    }
    if (profiles.length) device.vulkanProres = { index, profiles };
  }
}
