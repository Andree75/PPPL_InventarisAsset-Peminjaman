// Queue one fresh read when a refresh arrives during a request, so its result cannot hide newer data.
export function createAuditLoader(load: () => Promise<void>) {
  let running = false;
  let pending = false;

  return async function refresh() {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      do {
        pending = false;
        await load();
      } while (pending);
    } finally {
      running = false;
    }
  };
}
