import { Worker } from "node:worker_threads";
import type { Plugin } from "../src/plugins/catalog";
import type { MixFactory } from "../src/plugins/sdk";
import { mixers } from "./builtinEntries.generated.ts";
import { mixModule } from "./plugins.ts";

type Mixer = { create: MixFactory; close(): Promise<unknown> | void };
const dataURL = (source: string) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");

// A local processor keeps its per-channel state for one mix job. Blocks are processed sequentially.
export async function openMixer(plugin: Plugin): Promise<Mixer> {
  if (!plugin.digest) {
    const load = mixers.get(plugin.id + "/" + plugin.entries?.mix);
    if (!load) throw Error("Unknown mix entry · " + plugin.id);
    const { default: create } = await load();
    return { create, close() {} };
  }
  const module = dataURL(await mixModule(plugin));
  const source = `
    import create from "${module}";
    import { parentPort } from "node:worker_threads";
    const strips = new Map();
    parentPort.on("message", async ({ id, init, block }) => {
      try {
        if (!strips.has(id)) strips.set(id, create(...init));
        await strips.get(id).process(...block);
        parentPort.postMessage({ left: block[0], right: block[1] });
      } catch (e) {
        parentPort.postMessage({ error: String(e) });
      }
    });`;
  const worker = new Worker(new URL(dataURL(source)), { execArgv: [] });
  let next = 0;
  let failed: Error | undefined;
  let rejectPending: ((e: Error) => void) | undefined;
  function fail(e: Error) {
    failed = e;
    rejectPending?.(e);
  }
  worker.on("error", fail);
  worker.once("exit", () => fail(Error("Audio worker stopped")));
  return {
    create(...init) {
      const id = next++;
      let first = true;
      return {
        async process(...block) {
          if (failed) throw failed;
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const result = await new Promise<{ error?: string; left: Float32Array; right?: Float32Array }>((resolve, reject) => {
              rejectPending = reject;
              timer = setTimeout(() => reject(Error("Audio worker timed out")), 15000);
              worker.once("message", resolve);
              worker.postMessage({ id, block, init: first ? [...init.slice(0, 3), plugin.values ?? {}] : undefined });
              first = false;
            });
            if (result.error) throw Error(result.error);
            block[0].set(result.left);
            if (block[1] && result.right) block[1].set(result.right);
          } finally {
            clearTimeout(timer);
            rejectPending = undefined;
          }
        },
      };
    },
    close: () => worker.terminate(),
  };
}
