import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { encoderBinary, ffmpeg } from "./media.ts";
import { cacheArguments, type PreviewBackend } from "./previewAcceleration.ts";
import { intermediateArgs, previewThreads } from "./previewCodec.ts";
import type { PreviewPlan } from "./previewPlan";
import { intraMov, unpackIntra } from "./intraMov.ts";

type Segment = PreviewPlan["segments"][number];
type Extension = "mp4" | "mov";

// FFmpeg sees a dense stream, even when the playhead wraps or only dirty ranges need rebuilding.
export function segmentCuts(segments: Pick<Segment, "first" | "last">[]) {
  let frames = 0;
  return segments.slice(0, -1).map((s) => (frames += s.last - s.first));
}

function encoder(
  binary: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv | undefined,
  completed: (name: string) => void,
) {
  const child = spawn(binary, ["-nostdin", "-v", "error", "-xerror", ...args], {
    cwd,
    windowsHide: true,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let message = "";
  let pending = "";
  child.stdout.on("data", (chunk) => {
    const lines = (pending + chunk).split(/\r?\n/);
    pending = lines.pop()!;
    for (const name of lines) completed(name);
  });
  child.stderr.on("data", (chunk) => {
    message = (message + chunk).slice(-800);
  });
  child.stdin.on("error", () => {});
  const done = new Promise<boolean>((resolve) => {
    child.on("error", (e) => {
      message = e.message;
      resolve(false);
    });
    child.on("close", (code) => resolve(code === 0));
  });
  return {
    write: (packet: Buffer) =>
      new Promise<void>((resolve, reject) => {
        child.stdin.write(packet, (e) => (e ? reject(Error(message || e.message)) : resolve()));
      }),
    async finish() {
      child.stdin.end();
      if (!(await done)) throw Error(message || "Preview encoding failed");
    },
    async abort() {
      child.kill();
      await done;
    },
  };
}

export function segmentWriter(
  root: string,
  plan: PreviewPlan,
  segments: Segment[],
  backend: PreviewBackend,
  manual: boolean,
  ready: (key: string) => void,
) {
  const prefix = randomUUID() + ".tmp-";
  const cuts = segmentCuts(segments);
  const dual = plan.format !== "h264";
  const software = Number(dual && backend.vulkan === undefined) + Number(backend.encoder === "libx264");
  const threads = previewThreads(manual, backend.workers, software);
  const args = cacheArguments(
    backend.split ? { ...backend, vulkan: undefined } : backend,
    plan.width,
    plan.height,
    plan.fps,
    threads,
  );
  const color = backend.transport === "yuyv422" ? ["-colorspace", "bt709", "-color_range", "tv"] : [];
  function output(ext: Extension) {
    if (!cuts.length) return [...(ext === "mp4" ? ["-movflags", "+faststart"] : []), prefix + "0." + ext];
    const force = ext === "mp4" && backend.transport !== "avc";
    return [
      ...(force ? ["-force_key_frames", cuts.map((n) => (n / plan.fps).toFixed(6)).join(",")] : []),
      ...(force && backend.encoder === "h264_nvenc" ? ["-forced-idr", "1"] : []),
      "-f",
      "segment",
      "-segment_frames",
      cuts.join(","),
      "-reset_timestamps",
      "1",
      "-segment_list_type",
      "flat",
      "-segment_list",
      "pipe:1",
      ...(ext === "mp4" ? ["-segment_format_options", "movflags=+faststart"] : []),
      prefix + "%d." + ext,
    ];
  }

  const professional = backend.intra ? [] : intermediateArgs(plan.format, "", plan, backend.vulkan, threads);
  if (professional.length) professional.splice(-1, 1, ...color, ...output("mov"));
  const playback = ["-map", "0:v:0", "-an", ...args.output, ...color, ...output("mp4")];
  const closed = new Set<string>();
  let publish = Promise.resolve();
  let failure: unknown;
  let published = 0;
  let queued = 0;
  let submitted = 0;
  let stopped = false;
  const name = (i: number, ext: Extension) => prefix + i + "." + ext;
  const has = (i: number) => closed.has(name(i, "mp4")) && (!dual || closed.has(name(i, "mov")));
  function commit(i: number) {
    const target = path.join(root, segments[i].key);
    publish = publish
      .then(async () => {
        if (failure || stopped) return;
        if (i < cuts.length) {
          // The next file confirms a real cut, even if the encoder dies during its final flush.
          const opened = async (ext: Extension) => {
            const next = path.join(root, name(i + 1, ext));
            for (let attempt = 0; attempt < 20; attempt++) {
              if (
                await fs.stat(next).then(
                  () => true,
                  () => false,
                )
              )
                return;
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
            throw Error("Missing segment boundary");
          };
          await opened("mp4");
          if (dual && !backend.intra) await opened("mov");
        }
        if (dual) await fs.rename(path.join(root, name(i, "mov")), target + ".mov");
        await fs.rename(path.join(root, name(i, "mp4")), target + ".mp4");
        published++;
        ready(segments[i].key);
      })
      .catch((e) => {
        failure = e;
      });
  }
  function completed(file: string) {
    if (!file.startsWith(prefix)) return;
    closed.add(file);
    // A dying muxer can announce a truncated final file. Publish only sealed pairs.
    while (queued < cuts.length && submitted > cuts[queued] && has(queued)) commit(queued++);
  }

  const pictures: Buffer[] = [];
  let pictureSegment = 0;
  const children = [
    encoder(
      encoderBinary(args.output),
      [...args.input, ...(backend.split ? [] : professional), ...playback],
      root,
      backend.native?.env,
      completed,
    ),
  ];
  if (backend.split) {
    const gpu = cacheArguments({ ...backend, native: undefined }, plan.width, plan.height, plan.fps);
    children.push(encoder(ffmpeg, [...gpu.input, ...professional], root, undefined, completed));
  }
  return {
    async write(packet: Buffer) {
      if (failure) throw failure;
      submitted++;
      if (backend.intra) {
        const { coded, avc } = unpackIntra(packet, backend.intra);
        pictures.push(coded);
        const segment = segments[pictureSegment];
        if (pictures.length === segment.last - segment.first) {
          const file = name(pictureSegment++, "mov");
          await fs.writeFile(path.join(root, file), intraMov(backend.intra, plan.fps, pictures), { flag: "wx" });
          pictures.length = 0;
          completed(file);
        }
        packet = avc;
      }
      await Promise.all(children.map((child) => child.write(packet)));
    },
    async finish() {
      await Promise.all(children.map((child) => child.finish()));
      if (backend.intra && pictureSegment !== segments.length) throw Error("Incomplete professional stream");
      if (cuts.length && (!has(cuts.length) || queued !== cuts.length)) throw Error("Incomplete preview segment list");
      commit(cuts.length);
      await publish;
      if (failure) throw failure;
      if (published !== segments.length) throw Error("Incomplete preview");
    },
    async abort() {
      stopped = true;
      await Promise.all(children.map((child) => child.abort()));
      await publish;
      const files = await fs.readdir(root);
      await Promise.all(
        files.filter((f) => f.startsWith(prefix)).map((f) => fs.rm(path.join(root, f), { force: true })),
      );
    },
  };
}
