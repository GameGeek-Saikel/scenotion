import { randomUUID } from "node:crypto";
import { open, statfs, unlink, type FileHandle } from "node:fs/promises";
import { freemem } from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";

const MiB = 1024 ** 2;
const GiB = 1024 * MiB;
type Packet = { frame: number; fps: number } & (
  { data: Buffer } | { length: number; checksum: number }
);

/** Only cache read failures can resume from the compositor. Encoder errors must propagate. */
export class PassCacheError extends Error {}
export type PassCache = NonNullable<Awaited<ReturnType<typeof createPassCache>>>;

/** Keep the original first-pass packets, including sparse deltas and image headers.
 * Hybrid renders may leave gaps in the frame numbers for native video segments.
 */
export async function createPassCache(
  file: string, estimatedFrames: number | undefined, estimatedBytesPerFrame: number, memoryMB = 256,
) {
  if (estimatedFrames === 0) return;
  const folder = path.dirname(file);
  const spool = path.join(folder, "pass-" + randomUUID() + ".bin");
  const estimate = (estimatedFrames ?? 0) * estimatedBytesPerFrame;
  const reserve = Math.max(GiB, Math.min(estimate, 4 * GiB));
  let memory = Math.min(memoryMB * MiB, freemem() / 32);
  const packets: Packet[] = [];
  let disk: FileHandle | undefined;
  let written = 0;
  let allowance = 0;
  let pending = Promise.resolve();
  let state: "recording" | "ready" | "reading" | "closed" = "recording";

  async function discard() {
    state = "closed";
    packets.length = 0;
    if (!disk) return;
    await disk.close().catch(() => {});
    disk = undefined;
    await unlink(spool).catch(() => {});
  }

  async function record(bytes: Buffer, fps: number, frame: number) {
    if (state !== "recording") return;
    // Bound the in-memory index even for long, nearly static sequences.
    if (packets.length >= 524288 || !bytes.length || frame <= (packets.at(-1)?.frame ?? -1))
      return discard();
    try {
      if (!disk && bytes.length <= memory) {
        // PixelUnpacker mutates the keyframe as it applies subsequent deltas.
        packets.push({ frame, fps, data: Buffer.from(bytes) });
        memory -= bytes.length;
        return;
      }
      if (allowance < bytes.length) {
        const { bavail, bsize } = await statfs(folder);
        // Leave room for the output, audio and other jobs. Recheck every 256 MiB.
        allowance = Math.min(16 * GiB - written, (bavail * bsize - reserve) / 2, Math.max(256 * MiB, bytes.length));
        if (allowance < bytes.length) return discard();
      }
      disk ??= await open(spool, "wx+", 0o600);
      const checksum = crc32(bytes);
      if ((await disk.write(bytes)).bytesWritten !== bytes.length) return discard();
      packets.push({ frame, fps, length: bytes.length, checksum });
      written += bytes.length;
      allowance -= bytes.length;
    } catch {
      // A cache miss must not invalidate a successful first pass.
      await discard();
    }
  }

  function add(bytes: Buffer, fps: number, frame: number) {
    pending = pending.then(() => record(bytes, fps, frame));
    return pending;
  }

  // Cancellation can close the page before the final frame upload finishes.
  async function close() {
    await pending;
    await discard();
  }

  async function finish() {
    await pending;
    if (state !== "recording" || !packets.length) return false;
    if (disk && (await disk.stat().catch(() => undefined))?.size !== written) {
      await discard();
      return false;
    }
    state = "ready";
    return true;
  }

  async function replay(write: (bytes: Buffer, fps: number, frame: number) => Promise<void>) {
    if (state !== "ready") throw new PassCacheError("No complete first pass");
    state = "reading";
    let offset = 0;
    for (const packet of packets) {
      let bytes: Buffer;
      if ("data" in packet) bytes = packet.data;
      else {
        bytes = Buffer.allocUnsafe(packet.length);
        const read = await disk!.read(bytes, 0, bytes.length, offset).catch(() => undefined);
        if (read?.bytesRead !== bytes.length || crc32(bytes) !== packet.checksum)
          throw new PassCacheError("Unreadable cached frame " + packet.frame);
        offset += bytes.length;
      }
      await write(bytes, packet.fps, packet.frame);
    }
  }

  return { add, finish, replay, close };
}
