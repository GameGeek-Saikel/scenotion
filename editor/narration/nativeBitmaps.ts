type Request = {
  source: string;
  locale: string;
  seconds: number;
  fps: number;
  variables?: Record<string, string | number>;
  width: number;
  height: number;
  revision: string;
};
declare global {
  interface Window {
    __nativeOpen?: (id: number, request: Request) => Promise<void>;
    __nativeClose?: (id: number) => Promise<void>;
    __takeNativePort?: (id: number) => MessagePort;
  }
}

let serial = 0;
const active = new Map<string, { id: number; port: MessagePort; source: string }>();
let queue = Promise.resolve();
let pending = 0;
let disabled = false;

let decoder: VideoDecoder | undefined;
let current: ((frame?: VideoFrame) => void) | undefined;
let unsupported = false;
let busy = false;
let idle: ReturnType<typeof setTimeout> | undefined;
// Only uncached live SDR playback requests compressed pictures. Every frame is
// independently decodable, so seeking or skipping frames needs no preroll.
export async function nativePreview(url: string, body: string, width: number, height: number) {
  if (unsupported || busy || typeof VideoDecoder === "undefined") return;
  busy = true;
  clearTimeout(idle);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "video/h264, image/png" },
      body,
    });
    if (!response.ok) return;
    if (response.headers.get("Content-Type") !== "video/h264") return await createImageBitmap(await response.blob());
    if (!decoder) {
      decoder = new VideoDecoder({
        output: (frame) => {
          if (current) current(frame);
          else frame.close();
        },
        error: () => {
          unsupported = true;
          current?.();
        },
      });
      decoder.configure({ codec: "avc1.640033", hardwareAcceleration: "prefer-hardware", optimizeForLatency: true });
    }
    const data = await response.arrayBuffer();
    const picture = new Promise<VideoFrame | undefined>((resolve) => {
      current = resolve;
    });
    decoder.decode(new EncodedVideoChunk({ timestamp: Math.round(performance.now() * 1000), type: "key", data }));
    // Most realtime decoders emit immediately. Drain only if a driver retains the picture.
    const timer = setTimeout(() => {
      void decoder?.flush().catch(() => current?.());
    }, 45);
    const timeout = setTimeout(() => current?.(), 600);
    const ready = await picture;
    clearTimeout(timer);
    clearTimeout(timeout);
    if (!ready || ready.displayWidth !== width || ready.displayHeight !== height) {
      ready?.close();
      throw Error("Invalid preview picture");
    }
    return ready;
  } catch {
    unsupported = true;
  } finally {
    busy = false;
    current = undefined;
    idle = setTimeout(() => {
      if (decoder && decoder.state !== "closed") decoder.close();
      decoder = undefined;
    }, 5000);
  }
}
export function nativeBitmap(request: Request) {
  if (!window.__nativeOpen || disabled) return;
  pending++;
  const result = queue.then(() => receive(request));
  queue = result.then(settled, settled);
  return result;
}

function settled() {
  pending--;
}

// A queued frame can open a new page. Wait for it before releasing its GPU resources.
export function trimNativeBitmaps(sources: Set<string>, drain?: () => Promise<void>) {
  if (!pending) {
    let stale = false;
    for (const entry of active.values()) if (!sources.has(entry.source)) stale = true;
    if (!stale) return;
  }
  const visible = new Set(sources);
  queue = queue.then(async () => {
    // Finish consuming transferred bitmaps before closing their source windows.
    if (drain) await drain();
    for (const [key, entry] of active) if (!visible.has(entry.source)) await close(key);
  });
  return queue;
}

async function close(key: string) {
  const entry = active.get(key);
  if (!entry) return;
  active.delete(key);
  entry.port.close();
  await window.__nativeClose?.(entry.id).catch(() => {});
}

async function receive(request: Request): Promise<ImageBitmap | undefined> {
  if (disabled) return;
  const { seconds, ...settings } = request;
  const key = JSON.stringify(settings);
  try {
    let entry = active.get(key);
    if (!entry) {
      if (active.size >= 2) await close(active.keys().next().value!);
      const { port1, port2 } = new MessageChannel();
      const id = ++serial;
      entry = { id, port: port1, source: request.source };
      active.set(key, entry);
      window.__takeNativePort = (expected) => {
        if (expected !== id) throw Error("Invalid native session");
        return port2;
      };
      try {
        await window.__nativeOpen!(id, request);
      } finally {
        delete window.__takeNativePort;
      }
    }
    active.delete(key);
    active.set(key, entry);
    const { port } = entry;
    return await new Promise<ImageBitmap>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Native bitmap timed out")), 8000);
      port.onmessage = ({ data }) => {
        clearTimeout(timer);
        const image = data?.bitmap;
        if (!(image instanceof ImageBitmap) || image.width !== request.width || image.height !== request.height) {
          if (image instanceof ImageBitmap) image.close();
          reject(Error(data?.error ?? "Invalid native bitmap"));
        } else resolve(image);
      };
      port.postMessage(Math.max(0, Math.floor(seconds * request.fps + 1e-6)));
    });
  } catch (error) {
    disabled = true;
    console.warn("Falling back to isolated PNG frames", error);
    await Promise.all([...active.keys()].map(close));
  }
}
