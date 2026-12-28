import { useEffect } from 'react';

export function usePolling(load: (signal: AbortSignal) => Promise<void>, interval: number, enabled = true, revision = 0) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    let current: AbortController | undefined;

    async function poll() {
      if (document.hidden) return;
      const request = new AbortController();
      current = request;
      try {
        await load(request.signal);
      } finally {
        if (!request.signal.aborted) timer = setTimeout(() => { void poll(); }, interval);
      }
    }

    function refresh() {
      clearTimeout(timer);
      current?.abort();
      void poll();
    }

    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      current?.abort();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, interval, load, revision]);
}
