import { randomUUID } from 'node:crypto';

// Append-only audit log (SPEC §2–§3). Callers run `withAudit` so the data change and its audit row share one
// transaction: either both commit or neither does, and a failed audit insert rolls the data change back.

export const ACTIONS = ['ASSET_UPDATE', 'ASSET_CREATE', 'ASSET_STATUS_CHANGE', 'ASSET_LOCATION_CHANGE', 'USER_ROLE_UPDATE', 'ROOM_CREATE', 'ROOM_UPDATE', 'ROOM_DEACTIVATE', 'ROOM_REACTIVATE', 'LOAN_CREATE', 'LOAN_APPROVE', 'LOAN_REJECT'];
export const ENTITY_TYPES = ['ASSET', 'USER', 'ROOM', 'LOAN'];

// One timestamp per request, used for both `created_at` and the `updated_at` the caller writes.
export const nowIso = () => new Date().toISOString();

// Thrown instead of the raw insert error so the route can answer the standard 500.
export class AuditFailedError extends Error {
  constructor(cause) {
    super('Audit write failed');
    this.name = 'AuditFailedError';
    this.cause = cause;
  }
}

// `changes` is built by the server, never echoed from client input: an object of {field: {before, after}}.
// `null` stays JSON `null` (an asset with no room is a real value, not a missing one).
function serializeChanges(changes) {
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new TypeError('changes must be an object');
  }
  for (const value of Object.values(changes)) {
    const shaped = value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.hasOwn(value, 'before') && Object.hasOwn(value, 'after');
    if (!shaped) throw new TypeError('each change needs before and after');
  }
  return JSON.stringify(changes);
}

// actor_user_id keeps the relational link but is never returned; username/role are snapshots so history stays
// true after the account is renamed or its role changes.
function insert(db, { action, actor, entityType, entityId, changes, createdAt }) {
  if (!ACTIONS.includes(action)) throw new TypeError(`unknown action ${action}`);
  if (!ENTITY_TYPES.includes(entityType)) throw new TypeError(`unknown entity type ${entityType}`);
  db.prepare(
    `INSERT INTO audit_events
      (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    action,
    // resolveSession exposes the row in snake_case; it always carries the id (see auth/routes.js findUserById).
    actor.id,
    actor.username,
    actor.role,
    entityType,
    entityId,
    serializeChanges(changes),
    createdAt ?? nowIso(),
  );
}

export function createAuditLog(db) {
  // Marked so withAudit knows the data change must not survive without its log.
  function append(entry) {
    try {
      insert(db, entry);
    } catch (error) {
      error.auditFailure = true;
      throw error;
    }
  }

  /**
   * Runs `work` (data change + append) in one transaction. Any throw rolls back. A failed audit insert becomes
   * `AuditFailedError` so the route answers 500: there is no commit of data without its log.
   */
  // `exclusive` takes the write lock up front (BEGIN IMMEDIATE) for check-then-insert work such as
  // the US-08 conflict check, so a parallel writer reads the committed state instead of racing it.
  function withAudit(work, { exclusive = false } = {}) {
    db.exec(exclusive ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error?.auditFailure === true ? new AuditFailedError(error) : error;
    }
  }

  // Newest first; `id` breaks ties so equal timestamps still order deterministically (SPEC §4).
  function list({ entityType, entityId } = {}) {
    const where = [];
    const params = [];
    if (entityType !== undefined) {
      where.push('entity_type = ?');
      params.push(entityType);
    }
    if (entityId !== undefined) {
      where.push('entity_id = ?');
      params.push(entityId);
    }
    return db.prepare(
      `SELECT id, action, actor_username, actor_role, entity_type, entity_id, changes, created_at
       FROM audit_events
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY created_at DESC, id DESC`,
    ).all(...params).map(toEvent);
  }

  return { append, withAudit, list };
}

// Public event shape (OpenAPI AuditEvent): no actor_user_id, no email, no token.
function toEvent(row) {
  return {
    id: row.id,
    action: row.action,
    actor: { username: row.actor_username, role: row.actor_role },
    entityType: row.entity_type,
    entityId: row.entity_id,
    changes: JSON.parse(row.changes),
    createdAt: row.created_at,
  };
}
