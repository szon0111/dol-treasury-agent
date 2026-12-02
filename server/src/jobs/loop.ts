/** Runs fn every everyMs, never two at once. stop() waits for a run in progress. */
export function startLoop(fn: () => Promise<void>, everyMs: number, onError: (e: unknown) => void = console.error): () => Promise<void> {
  let current: Promise<void> | null = null;
  let stopped = false;
  const timer = setInterval(() => {
    if (current || stopped) return;
    current = fn()
      .catch(onError)
      .finally(() => {
        current = null;
      });
  }, everyMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    if (current) await current;
  };
}
