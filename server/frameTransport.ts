import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Page } from "playwright-core";
import type { FrameTiming } from "../src/narration/delivery";
import { HttpError } from "./files.ts";

type Receiver = (frame: Buffer, fps: number, index: number, preview?: string, timing?: FrameTiming) => Promise<void>;
const receivers = new Map<string, Receiver>();

/** Bind one render page to one encoder. The next POST waits for FFmpeg's write callback. */
export async function bindFrameTransport(page: Pick<Page, "addInitScript">, receive: Receiver) {
  const key = randomUUID();
  const registration = await page.addInitScript(token => {
    if (window !== window.top) return;
    const send = async (image: Blob, fps: number, frame: number, preview?: string, timing?: FrameTiming) => {
      const metadata = JSON.stringify({ fps, frame, preview, timing }) + "\n";
      const response = await fetch("/__scenotion/narration/frame", {
        method: "POST", headers: { "x-scenotion-frame": token },
        body: new Blob([metadata, image], { type: "application/octet-stream" }),
      });
      if (!response.ok) throw Error(await response.text());
    };
    Object.assign(window, { __scenotionFrame: send });
  }, key);
  receivers.set(key, receive);
  return async () => {
    receivers.delete(key);
    // A failed render may already have closed the page.
    await registration.dispose().catch(() => {});
  };
}

export async function receiveFrame(request: IncomingMessage) {
  const key = request.headers["x-scenotion-frame"];
  const receiver = typeof key === "string" && receivers.get(key);
  if (!receiver || request.method !== "POST" || request.headers["content-type"] !== "application/octet-stream" ||
      request.headers.origin !== "http://" + request.headers.host || request.headers["sec-fetch-site"] !== "same-origin")
    throw new HttpError(403, "Unknown frame session");
  const length = Number(request.headers["content-length"]);
  if (!Number.isSafeInteger(length) || length < 1 || length > 400 * 1024 * 1024)
    throw new HttpError(413, "Invalid frame length");
  const bytes = Buffer.allocUnsafe(length);
  let offset = 0;
  for await (const chunk of request) {
    if (offset + chunk.length > length) throw new HttpError(400, "Invalid frame length");
    offset += chunk.copy(bytes, offset);
  }
  if (offset !== length) throw new HttpError(400, "Incomplete frame");
  const end = bytes.subarray(0, 2 ** 20 + 1).indexOf(10);
  if (end < 1 || end + 1 >= length)
    throw new HttpError(400, "Invalid frame envelope");
  let metadata;
  try {
    metadata = JSON.parse(bytes.toString("utf8", 0, end));
  } catch {
    throw new HttpError(400, "Invalid frame metadata");
  }
  const { fps, frame, preview, timing } = metadata ?? {};
  const duration = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 3_600_000;
  if (timing !== undefined && (!duration(timing?.packMs) ||
      (timing.drawMs !== undefined && !duration(timing.drawMs)) ||
      (timing.sourceMs !== undefined && !duration(timing.sourceMs)) ||
      [timing.sourceBytes, timing.textureUploadBytes, timing.readbackBytes].some(n => n !== undefined &&
        (!Number.isSafeInteger(n) || n < 0 || n > 2 ** 32)))) throw new HttpError(400, "Invalid frame timing");
  if (!Number.isFinite(fps) || fps < 1 || fps > 120 || !Number.isSafeInteger(frame) || frame < 0 ||
      (preview !== undefined && (typeof preview !== "string" || !preview.startsWith("data:image/jpeg;base64,"))))
    throw new HttpError(400, "Invalid frame metadata");
  if (receivers.get(key) !== receiver) throw new HttpError(409, "Frame session closed");
  await receiver(bytes.subarray(end + 1), fps, frame, preview, timing);
}
