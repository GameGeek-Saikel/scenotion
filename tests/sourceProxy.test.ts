import { afterEach, expect, it, vi } from "vitest";
import { prepareProxy } from "../editor/narration/prepareProxy";
import { browserProxyAllowed } from "../src/narration/sourceProxy";
import type { Studio } from "../src/narration/timeline";
import { ids } from "../src/plugins/manifest";

const file = "take-12345678-1234-1234-1234-123456789abc.mp4";
const state = (codecs = {}, proxyFormat = "h264", enabled = [ids.hardware, ids.formats]) => ({
  revision: "r1", script: { project: "test", settings: { proxy: 540, codecs, proxyFormat } },
  videos: [{ file }], plugins: { enabled },
} as unknown as Studio);

vi.mock("../editor/narration/session", () => ({
  state: { peek: () => state({ proxyEncoder: "hardware" }) },
}));
afterEach(() => { vi.unstubAllGlobals(); });

function probe() {
  for (const name of ["VideoDecoder", "VideoEncoder", "VideoFrame"]) vi.stubGlobal(name, class {});
  let reply!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { reply = resolve; });
  const fetch = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(new Response());
  vi.stubGlobal("fetch", fetch);
  return { fetch, reply };
}

it("releases a detached layer before the shared proxy probe completes", async () => {
  const { fetch, reply } = probe();
  const layer = new AbortController();
  const detached = prepareProxy("test", file, 540, layer.signal);
  const active = prepareProxy("test", file, 540);
  layer.abort();
  await expect(detached).resolves.toBeUndefined();
  reply(Response.json({ cached: true }));
  await expect(active).resolves.toBe("cached");
  expect(fetch).toHaveBeenCalledOnce();
});

it("cancels a late upload token only after the last layer leaves", async () => {
  const { fetch, reply } = probe();
  const layers = [new AbortController(), new AbortController()];
  const jobs = layers.map(layer => prepareProxy("test", file, 540, layer.signal));
  for (const layer of layers) layer.abort();
  await expect(Promise.all(jobs)).resolves.toEqual([undefined, undefined]);
  reply(Response.json({ plan: { token: "late" } }));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining("&cancel=1"), expect.objectContaining({
    headers: expect.objectContaining({ "x-scenotion-proxy": "late" }),
  }));
});

it("limits browser proxy generation to hardware H.264 preview copies with automatic GPU selection", () => {
  expect(browserProxyAllowed(state(), file, 540)).toBe(false);
  const hardware = { proxyEncoder: "hardware" };
  expect(browserProxyAllowed(state(hardware), file, 540)).toBe(true);
  expect(browserProxyAllowed(state({ proxyEncoder: "hardware", proxyDecoder: "hardware" }), file, 540)).toBe(true);
  for (const codecs of [{ proxyEncoder: "cpu" }, { proxyDecoder: "cpu" }, { proxyEncoder: "nvenc:1" },
    { gpus: [] }, { gpus: ["qsv:0"] }]) expect(browserProxyAllowed(state({ ...hardware, ...codecs }), file, 540)).toBe(false);
  expect(browserProxyAllowed(state(hardware, "dnxhr-lb"), file, 540)).toBe(false);
  expect(browserProxyAllowed(state(hardware, "h264", [ids.formats]), file, 540)).toBe(false);
  expect(browserProxyAllowed(state(hardware), file, 720)).toBe(false);
  expect(browserProxyAllowed(state(hardware), "../" + file, 540)).toBe(false);
  const offline = state(hardware);
  offline.videos[0].offline = true;
  expect(browserProxyAllowed(offline, file, 540)).toBe(false);
});
