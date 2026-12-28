import { stat } from "node:fs/promises";
import { streamDurations } from "./media.ts";

export function mediaProbe(probe = streamDurations, capacity = 512) {
  return fileProbe(probe, capacity);
}

/** Share concurrent probes, invalidate replaced files and retry transient failures. */
export function fileProbe<Metadata>(probe: (file: string) => Promise<Metadata>, capacity: number) {
  const cache = new Map<string, { version: string; result: Promise<Metadata> }>();
  return async (file: string) => {
    const attributes = await stat(file).catch(() => null);
    if (!attributes?.isFile()) {
      cache.delete(file);
      return null;
    }
    const version = [attributes.size, attributes.mtimeMs, attributes.ctimeMs].join(":");
    const previous = cache.get(file);
    cache.delete(file);
    const entry = previous?.version === version ? previous : { version, result: probe(file) };
    cache.set(file, entry);
    if (cache.size > capacity) cache.delete(cache.keys().next().value!);
    try {
      return await entry.result;
    } catch {
      if (cache.get(file) === entry) cache.delete(file);
      return null;
    }
  };
}

/** Limit concurrent FFprobe processes even for large imported libraries. */
export async function inspectAssets<T>(items: T[], inspect: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    while (next < items.length) await inspect(items[next++]);
  }));
}
