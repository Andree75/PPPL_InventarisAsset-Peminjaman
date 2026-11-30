const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 5;
const MAX_ENTRIES = 10_000;

// One key function for check/fail/reset, so case and padding variants cannot open a second budget.
// Username lookup is exact-match, so normalising here does not hide real attempts.
const key = (ip, username) => `${ip}\n${username.trim().toLowerCase()}`;

// Per IP + username: an attacker cannot lock a victim out from other addresses, nor burn a whole IP.
export function createLoginLimiter({ windowMs = WINDOW_MS, maxFailures = MAX_FAILURES, maxEntries = MAX_ENTRIES, now = Date.now } = {}) {
  const entries = new Map();

  function sweep(current) {
    for (const [id, entry] of entries) {
      if (entry.resetAt <= current) entries.delete(id);
    }
    while (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
  }

  return {
    /** Returns remaining seconds when blocked, otherwise 0. */
    check(ip, username) {
      const id = key(ip, username);
      const entry = entries.get(id);
      if (!entry) return 0;
      const current = now();
      if (entry.resetAt <= current) {
        entries.delete(id);
        return 0;
      }
      return entry.failures >= maxFailures ? Math.ceil((entry.resetAt - current) / 1000) : 0;
    },
    fail(ip, username) {
      const id = key(ip, username);
      const current = now();
      const entry = entries.get(id);
      if (!entry || entry.resetAt <= current) {
        sweep(current);
        entries.set(id, { failures: 1, resetAt: current + windowMs });
        return;
      }
      entry.failures += 1;
    },
    reset(ip, username) {
      entries.delete(key(ip, username));
    },
    get size() {
      return entries.size;
    },
  };
}