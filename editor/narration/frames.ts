import { BASE } from "./api";
import { t } from "../i18n/messages";
import type { FrameRequest } from "../../src/narration/delivery";

declare global {
  interface Window {
    __scenotionRequest?: FrameRequest;
  }
}

// Keep one backpressured stream per active layer. Seek by restarting only on discontinuities.
export class NativeFrames {
  private abort?: AbortController;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private bytes = new Uint8ClampedArray(0);
  private remainder: Uint8Array = new Uint8Array(0);
  private next = 0;
  private width = 0;
  private height = 0;
  private idle = 0;
  private compact = false;
  close() {
    window.clearTimeout(this.idle);
    if (!this.abort) return;
    this.abort.abort();
    this.abort = undefined;
    this.reader = undefined;
    this.remainder = new Uint8Array(0);
    this.bytes = new Uint8ClampedArray(0);
  }
  async draw(
    canvas: HTMLCanvasElement,
    project: string,
    file: string,
    proxy: number,
    index: number,
    rate: number,
    decoder?: string,
    decode?: (bytes: Uint16Array) => void,
    matrix?: "bt709" | "smpte170m",
  ) {
    window.clearTimeout(this.idle);
    try {
      if (!this.reader || index < this.next || index > this.next + 3) {
        this.close();
        this.abort = new AbortController();
        const params = new URLSearchParams({
          project,
          file,
          proxy: String(proxy),
          render: document.body.dataset.render ? "1" : "0",
          start: String(Math.max(0, index - 0.1) / rate),
        });
        if (decode) params.set("wide", "1");
        if (window.__scenotionRequest?.previewCache) params.set("preview", "1");
        const transport = window.__scenotionRequest?.cacheTransport;
        if (matrix && transport && transport !== "rgba" && typeof VideoFrame !== "undefined")
          params.set("format", "I420");
        if (decoder && document.body.dataset.render) params.set("decoder", decoder);
        const response = await fetch(BASE + "/frames?" + params, { signal: this.abort.signal });
        this.width = Number(response.headers.get("X-Frame-Width"));
        this.height = Number(response.headers.get("X-Frame-Height"));
        if (!response.ok || !response.body || !this.width || !this.height) throw Error();
        this.compact = response.headers.get("X-Frame-Format") === "I420";
        if (decode && !this.compact && response.headers.get("X-Frame-Depth") !== "16") throw Error();
        this.reader = response.body.getReader();
        this.bytes = new Uint8ClampedArray(this.width * this.height * (this.compact ? 1.5 : decode ? 8 : 4));
        this.next = index;
      }
      while (this.next <= index) {
        let offset = 0;
        while (offset < this.bytes.length) {
          if (!this.remainder.length) {
            const chunk = await this.reader.read();
            if (chunk.done) throw Error();
            this.remainder = chunk.value;
          }
          const count = Math.min(this.bytes.length - offset, this.remainder.length);
          this.bytes.set(this.remainder.subarray(0, count), offset);
          offset += count;
          this.remainder = this.remainder.subarray(count);
        }
        this.next++;
      }
      if (canvas.width !== this.width || canvas.height !== this.height) {
        canvas.width = this.width;
        canvas.height = this.height;
      }
      if (this.compact) {
        const frame = new VideoFrame(this.bytes.buffer, {
          format: "I420", codedWidth: this.width, codedHeight: this.height, timestamp: Math.round(index * 1e6 / rate),
          colorSpace: { matrix, fullRange: false, primaries: "bt709", transfer: "iec61966-2-1" },
        });
        try { canvas.getContext("2d")!.drawImage(frame, 0, 0); }
        finally { frame.close(); }
      } else if (decode) decode(new Uint16Array(this.bytes.buffer));
      else canvas
        .getContext("2d")!
        .putImageData(new ImageData(this.bytes, this.width, this.height), 0, 0);
      this.idle = window.setTimeout(() => this.close(), 2000);
    } catch {
      this.close();
      throw Error(t("ps_decodeFailed"));
    }
  }
}
