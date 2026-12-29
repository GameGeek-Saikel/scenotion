import { Socket } from "node:net";
import { Writable } from "node:stream";
import { writeFrameBytes } from "../server/videoExport";
import { IncomingMessage } from "node:http";
import { expect, it, vi } from "vitest";
import { bindFrameTransport, receiveFrame } from "../server/frameTransport";
import { deltaSize } from "../server/renderFrames";

const frame = Buffer.from([0, 10, 255, 99, 0]);
const preview = "data:image/jpeg;base64,AQID";
const message = Buffer.concat([Buffer.from(JSON.stringify({ fps: 59.94, frame: 22, preview }) + "\n"), frame]);

async function session(receive = vi.fn(async (_buffer: Buffer, _fps: number, _frame: number, _preview?: string) => {})) {
  let key = "";
  const stop = await bindFrameTransport({
    async addInitScript(_fn, token) {
      key = String(token);
      return { async dispose() {}, async [Symbol.asyncDispose]() {} };
    },
  }, receive);
  const send = (body = message, extra: IncomingMessage["headers"] = {}) => {
    const request = Object.assign(new IncomingMessage(new Socket()), {
      method: "POST",
      headers: { "x-scenotion-frame": key, "content-length": String(body.length),
        "content-type": "application/octet-stream", "sec-fetch-site": "same-origin",
        host: "localhost:9000", origin: "http://localhost:9000", ...extra },
    });
    request.push(body.subarray(0, 7));
    request.push(body.subarray(7));
    request.push(null);
    return receiveFrame(request);
  };
  return { send, stop, receive };
}

it("passes exact frame bytes, propagates encoder backpressure and expires on close", async () => {
  let release!: () => void;
  const encoding = new Promise<void>(resolve => { release = resolve; });
  const { send, stop, receive } = await session(vi.fn(() => encoding));
  let finished = false;
  const sending = send().then(() => { finished = true; });
  await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(frame, 59.94, 22, preview, undefined));
  expect(finished).toBe(false);
  release();
  await sending;
  await stop();
  await expect(send()).rejects.toMatchObject({ status: 403 });
  expect(receive).toHaveBeenCalledTimes(1);
});

it("rejects unrelated origins, invalid byte counts and malformed metadata without touching the encoder", async () => {
  const { send, stop, receive } = await session();
  try {
    for (const headers of [
      { origin: "http://localhost:3000" }, { "sec-fetch-site": "same-site" },
      { "x-scenotion-frame": "expired" }, { "content-type": "text/plain" },
    ]) await expect(send(message, headers)).rejects.toMatchObject({ status: 403 });
    for (const length of ["0", "-1", "NaN", "1.5", String(401 * 1024 * 1024)])
      await expect(send(message, { "content-length": length })).rejects.toMatchObject({ status: 413 });
    for (const length of [message.length - 1, message.length + 1])
      await expect(send(message, { "content-length": String(length) })).rejects.toMatchObject({ status: 400 });
    for (const header of ["invalid", "null", "{}", '{"fps":60,"frame":-1}', '{"fps":121,"frame":0}',
      '{"fps":30,"frame":1,"preview":"wrong"}'])
      await expect(send(Buffer.from(header + "\nimage"))).rejects.toMatchObject({ status: 400 });
    await expect(send(Buffer.from("no delimiter"))).rejects.toMatchObject({ status: 400 });
    expect(receive).not.toHaveBeenCalled();
  } finally {
    await stop();
  }
});

it("rejects invalid timing metadata and preserves valid samples", async () => {
  const { send, stop, receive } = await session();
  const timed = (timing: unknown) => Buffer.concat([Buffer.from(JSON.stringify({ fps: 30, frame: 4, timing }) + "\n"), frame]);
  try {
    for (const bad of [null, {}, { drawMs: -1, packMs: 3 }, { packMs: "x" }])
      await expect(send(timed(bad))).rejects.toMatchObject({ status: 400 });
    const timing = { packMs: 4.5, drawMs: 20 };
    await send(timed(timing));
    expect(receive).toHaveBeenCalledWith(frame, 30, 4, undefined, timing);
  } finally {
    await stop();
  }
});

it("sends a large frame in bounded sequential chunks and preserves every byte", async () => {
  const frame = Buffer.alloc(5 * 1024 * 1024 + 17);
  for (let i = 0; i < frame.length; i++) frame[i] = i % 251;
  const received: Buffer[] = [];
  const sink = new Writable({
    highWaterMark: 4,
    write(chunk, _encoding, done) {
      received.push(chunk);
      setImmediate(done);
    },
  });
  await writeFrameBytes(sink, frame);
  expect(received.map(b => b.length)).toEqual([1048576, 1048576, 1048576, 1048576, 1048576, 17]);
  expect(Buffer.concat(received).equals(frame)).toBe(true);
  expect(sink.writableLength).toBe(0);
  sink.end();
});

it("stops at the first rejected pipe write without queuing later bytes", async () => {
  let calls = 0;
  const sink = new Writable({ write(_chunk, _encoding, done) {
    calls++;
    setImmediate(() => done(calls === 2 ? Error("broken input") : undefined));
  } });
  sink.on("error", () => {});
  await expect(writeFrameBytes(sink, Buffer.alloc(4 * 1024 * 1024))).rejects.toThrow("broken input");
  expect(calls).toBe(2);
});

it("keeps the retained pixel buffer within the high-resolution budget", () => {
  const settings = { width: 3840, height: 2160 };
  expect(deltaSize(settings, .25)).toBeUndefined();
  expect(deltaSize(settings, 2)).toEqual({ width: 7680, height: 4320 });
  expect(deltaSize(settings, 2, "0")).toBeUndefined();
  expect(deltaSize({ width: 8192, height: 8192 }, 1, "1")).toBeUndefined();
});
