/** Coalesce realtime updates and polling without overlapping dashboard loads. */
export function createRefreshScheduler(refresh: () => Promise<void>, onError: () => void, intervalMs = 10_000) {
  let active = true;
  let running = false;
  let pending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The dashboard is loaded before the scheduler is created.
  let lastStarted = Date.now();

  const schedule = () => {
    if (!active) return;
    pending = true;
    if (running || timer !== undefined) return;
    const delay = Math.max(0, lastStarted + intervalMs - Date.now());
    timer = setTimeout(() => {
      timer = undefined;
      if (!active || !pending) return;
      pending = false;
      running = true;
      lastStarted = Date.now();
      void Promise.resolve().then(refresh).catch(() => { if (active) onError(); }).finally(() => {
        running = false;
        if (active && pending) schedule();
      });
    }, delay);
  };

  const stop = () => {
    active = false;
    pending = false;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  return { schedule, stop };
}
