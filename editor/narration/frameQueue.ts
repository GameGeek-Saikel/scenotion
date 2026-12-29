// Preserve frame order while overlapping GPU work, readback and the previous POST.
export function ordered() {
  let tail = Promise.resolve();
  let failure: { reason: unknown } | undefined;
  const pending: Promise<void>[] = [];
  return {
    add(task: () => Promise<void>) {
      tail = tail
        .then(() => {
          if (!failure) return task();
        })
        .catch(reason => { failure = { reason }; })
        .finally(() => { pending.shift(); });
      pending.push(tail);
    },
    async untilBelow(limit: number) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw RangeError("Invalid frame queue limit");
      // Tasks run serially, so only the head can release the next slot.
      while (pending.length >= limit && !failure) await pending[0];
      if (failure) throw failure.reason;
    },
  };
}
