import { describe, expect, it, vi } from "vitest";
import { createHardwareCache } from "../server/codecs";
import type { HardwareInfo } from "../src/narration/codecs";

const first: HardwareInfo = {
  system: { memoryMB: 32768, processor: "CPU" },
  devices: [],
  outputs: [{ id: "cpu", name: "CPU", codecs: { h264: {} } }],
};

describe("hardware discovery", () => {
  it("shares the startup scan and keeps it for the server session", async () => {
    const scan = vi.fn(async () => first);
    const read = createHardwareCache(scan);
    const startup = read();
    expect(read()).toBe(startup);
    expect(read(true)).toBe(startup);
    expect(await startup).toBe(first);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 24 * 3600_000);
    try {
      expect(await read()).toBe(first);
      expect(scan).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it("publishes one complete replacement after concurrent refreshes", async () => {
    const updated = {
      ...first,
      outputs: [...first.outputs, { id: "svt", name: "SVT", codecs: { av1: {} } }],
    };
    const scan = vi
      .fn(async () => first)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(updated);
    const read = createHardwareCache(scan);
    await read();
    const refresh = read(true);
    expect(read(true)).toBe(refresh);
    expect(await read()).toBe(first);
    expect(await refresh).toBe(updated);
    expect(await read()).toBe(updated);
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it("retries failed startup and preserves a good snapshot after a failed refresh", async () => {
    const scan = vi
      .fn(async () => first)
      .mockRejectedValueOnce(new Error("startup"))
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new Error("refresh"));
    const read = createHardwareCache(scan);
    await expect(read()).rejects.toThrow("startup");
    expect(await read()).toBe(first);
    await expect(read(true)).rejects.toThrow("refresh");
    expect(await read()).toBe(first);
    expect(scan).toHaveBeenCalledTimes(3);
  });
});
