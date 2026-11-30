import { createHash, randomBytes } from 'node:crypto';

const TTL_MS = 8 * 60 * 60 * 1000;
const MAX_SESSIONS = 10_000;

const key = (token) => createHash('sha256').update(token).digest('hex');

// In-memory only: sessions are lost on restart and not shared between processes.
export function createSessionStore({ ttlMs = TTL_MS, maxSessions = MAX_SESSIONS, now = Date.now } = {}) {
  const sessions = new Map();

  function prune(current) {
    for (const [id, session] of sessions) {
      if (session.expiresAt <= current) sessions.delete(id);
    }
    while (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
  }

  return {
    ttlMs,
    create(userId) {
      const token = randomBytes(32).toString('hex');
      prune(now());
      sessions.set(key(token), { userId, expiresAt: now() + ttlMs });
      return token;
    },
    get(token) {
      if (typeof token !== 'string') return null;
      const id = key(token);
      const session = sessions.get(id);
      if (!session) return null;
      if (session.expiresAt <= now()) {
        sessions.delete(id);
        return null;
      }
      return { userId: session.userId };
    },
    destroy(token) {
      if (typeof token === 'string') sessions.delete(key(token));
    },
    get size() {
      return sessions.size;
    },
  };
}