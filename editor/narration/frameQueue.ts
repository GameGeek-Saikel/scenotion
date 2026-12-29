// Preserve frame order while overlapping GPU work, readback and the previous POST.
export function ordered() {
  let tail = Promise.resolve();
  let failure: unknown;
  const pending = new Set<Promise<void>>();
  return {
    add(task: () => Promise<void>) {
      const next = tail.then(() => {
        if (!failure) return task();
      });
      tail = next
        .catch((error) => {
          failure = error;
        })
        .finally(() => pending.delete(done));
      const done = tail;
      pending.add(done);
    },
    async untilBelow(limit: number) {
      while (pending.size >= limit && !failure) await Promise.race(pending);
      if (failure) throw failure;
    },
  };
}
