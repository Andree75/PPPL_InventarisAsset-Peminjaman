import { basename, dirname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay, clearTimeout } from 'node:timers';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { createAuditLog, nowIso } from './audit.js';
import { createRoleGuards, denyJson } from './auth/guard.js';
import { createAuthRouter } from './auth/routes.js';
import { ASSET_STATUSES, canTransition } from './transitions.js';

const defaultPagesDir = join(dirname(fileURLToPath(import.meta.url)), '../../frontend/dist/pages');

// Shared 404 body for undefined routes.
const notFound = (request, response) => response.status(404).type('text/plain').send('Not found');
export { notFound };

const ROLES = ['STAFF_LAPANGAN', 'UNIT_PEMINJAM', 'SUPERVISOR_SARPRAS', 'SUPER_ADMIN'];
const ENTITY_TYPES = ['ASSET', 'USER', 'ROOM', 'LOAN'];
// US-04: only the two operational roles may register assets or read the reference lists (SPEC §3).
// US-05 reuses the same two roles for status/location changes (SPEC-US-05 §4, DECISION D).
const ASSET_CREATORS = ['SUPERVISOR_SARPRAS', 'STAFF_LAPANGAN'];
// Query filters and role bodies are bounded so a crafted request cannot force large work per call.
const MAX_PARAM_LENGTH = 128;
const MAX_BODY_BYTES = 16 * 1024;
const INITIAL_ROLE = 'SUPER_ADMIN';

// Same envelope and message as the US-01/US-02 validation answers.
const invalid = (response) =>
  response.status(400).set('Cache-Control', 'no-store')
    .json({ error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' } });

// Public account summary shared with GET /api/admin/users (SPEC §4): no id, email or password hash.
const adminUserSummary = (row) => ({
  username: row.username,
  displayName: row.display_name,
  role: row.role,
  unitId: row.unit_id,
  isActive: row.is_active === 1,
});

// serve-static decodes the URL path and then normalises it as `normalize('.' + sep + decoded)` (send/index.js),
// and answers 400 for malformed or NUL paths and 403 for anything landing above its root. The guard must reach
// the same verdict or a spelling skips it, so it mirrors that exactly instead of matching on the literal path.
const ADMIN_SHELL = 'admin.html';

function staticTarget(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return { file: null }; // send answers 400; never treat as a public file.
  }
  if (decoded.includes('\0')) return { file: null };
  const normalized = normalize(`.${sep}${decoded}`);
  // Above the static root: send refuses it, so it can never be the shell.
  if (normalized === '..' || normalized.startsWith(`..${sep}`)) return { file: null };
  // A directory URL: static answers 404 for `/admin.html/` (`html` is not in the default extensions) or serves
  // index.html for any other directory, so it never opens the shell file.
  if (normalized.endsWith(sep)) return { file: null };
  // The file that would be opened (directory index or extension fallback aside, as serve-static defaults).
  return { file: basename(normalized) };
}

// True only when serve-static would actually open the admin shell for this path.
const isAdminShellPath = (urlPath) => staticTarget(urlPath).file?.toLowerCase() === ADMIN_SHELL;

// GET /api/admin/audit. Mount behind `requireRole(denyJson, 'SUPER_ADMIN')`; read-only, so no write method exists.
export function auditRoute(db) {
  const audit = createAuditLog(db);
  return function listAudit(request, response) {
    // Express 5 turns a repeated parameter into an array; that is not the documented single-valued filter, so it
    // is rejected rather than silently passed to SQL.
    const scalar = (value) => value === undefined || typeof value === 'string';
    const { entityType, entityId } = request.query;
    const valid = scalar(entityType) && scalar(entityId) &&
      (entityType === undefined || ENTITY_TYPES.includes(entityType)) &&
      (entityId === undefined || entityId.length <= MAX_PARAM_LENGTH) &&
      // entityId alone cannot be listed: the contract always names the entity type (SPEC §4).
      (entityId === undefined || entityType !== undefined);
    if (!valid) return invalid(response);
    response.set('Cache-Control', 'no-store');
    return response.json({ events: audit.list({ entityType, entityId }) });
  };
}

// GET /api/reference/units|rooms|users. Mount behind `requireRole(denyJson, ...ASSET_CREATORS)`; read-only,
// so no write method exists. Only public fields, deterministic order (SPEC §4).
export function referenceRoute(db, kind) {
  const queries = {
    units: {
      sql: 'SELECT id, code, name FROM units ORDER BY code',
      shape: (row) => ({ id: row.id, code: row.code, name: row.name }),
      key: 'units',
    },
    rooms: {
      sql: 'SELECT id, code, name, location FROM rooms WHERE is_active = 1 ORDER BY code',
      shape: (row) => ({ id: row.id, code: row.code, name: row.name, location: row.location }),
      key: 'rooms',
    },
    users: {
      sql: 'SELECT id, username, display_name, role, unit_id FROM users WHERE is_active = 1 ORDER BY username',
      shape: (row) => ({
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        unitId: row.unit_id,
      }),
      key: 'users',
    },
  };
  const query = queries[kind];
  if (!query) throw new TypeError(`unknown reference list ${kind}`);
  return function listReference(request, response) {
    response.set('Cache-Control', 'no-store');
    return response.json({ [query.key]: db.prepare(query.sql).all().map(query.shape) });
  };
}

// A client that trickles its body must not hold the request open until the socket times out.
const BODY_TIMEOUT_MS = 10_000;

// fetch() sends `Content-Length: 0` when there is no body, and chunked when there is one (same rule as auth).
const hasBody = (request) =>
  Number(request.get('content-length') ?? 0) > 0 ||
  /^(chunked|gzip|deflate|br)$/i.test(request.get('transfer-encoding') ?? '');

// SPEC §4: a body-carrying request must be JSON. JSON types are lowercase by convention, and a client sending
// anything else (e.g. `Application/JSON`) does not get its request read as JSON.
const unsupportedType = (request) =>
  hasBody(request) && !request.is('application/json') && !request.is('application/*+json');

// A parser that returns without consuming the body (non-JSON, or nothing to read) never calls back, so the
// caller waits for 'end' instead. The stream is always read to the end so the connection is never left open.
function answerAfterBody(request, response, answer) {
  let settled = false;
  function settle(fn) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    request.removeListener('end', onEnd);
    request.removeListener('error', onEnd);
    request.removeListener('aborted', onEnd);
    fn();
  }
  function onEnd() {
    settle(answer);
  }
  const timer = delay(onEnd, BODY_TIMEOUT_MS);
  timer.unref();
  request.once('end', onEnd);
  request.once('error', onEnd);
  request.once('aborted', onEnd);
  request.resume();
}

// PATCH /api/admin/users/:username/role. Mount behind `requireRole(denyJson, 'SUPER_ADMIN')`; the session checks
// are repeated here because the contract's order is 401 -> 403 -> 404 -> body checks.
export function patchRoleRoute(db) {
  const audit = createAuditLog(db);
  const roleBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function patchRole(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (request.user.role !== 'SUPER_ADMIN') return denyJson(response, 403, 'FORBIDDEN');

    // The username decides 404 before any body rule. Only existence is established here: the row is re-read after
    // the body is parsed, because a slow body leaves the whole window below open to other requests (SEC-30).
    if (!db.prepare('SELECT 1 AS found FROM users WHERE username = ?').get(request.params.username)) {
      return notFound(request, response);
    }

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      // Not parsed at all: wait until the bytes are consumed so nothing is left to send afterwards.
      return answerAfterBody(request, response, onBody);
    }
    // The strict parser throws synchronously for a null/primitive body, so the call itself is guarded.
    try {
      roleBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    // A parser that already answered (413 is answered while reading) wins; nothing is left to send.
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      // Called from the parser callback and from 'end', so it must never answer twice.
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const role = request.body?.role;
      const valid = request.body !== null && typeof request.body === 'object' && !Array.isArray(request.body) &&
        Object.keys(request.body).every((field) => field === 'role') &&
        typeof role === 'string' && ROLES.includes(role);
      if (!valid) return invalid(response);

      // Read the row now, not at lookup time: everything below runs synchronously, so the row, the active-admin
      // count and the audited write cannot be separated by another request (SEC-30).
      const current = db.prepare('SELECT * FROM users WHERE username = ?').get(request.params.username);
      if (!current) return notFound(request, response);

      // A no-op answers 200 and writes nothing: no event, no updated_at change (SPEC §4). It is decided before the
      // 409 so keeping the last Super Admin as Super Admin is never treated as removing them.
      if (current.role === role) {
        response.set('Cache-Control', 'no-store');
        return response.json({ user: adminUserSummary(current) });
      }

      const activeAdmins = db.prepare(
        "SELECT COUNT(*) AS total FROM users WHERE role = 'SUPER_ADMIN' AND is_active = 1",
      ).get().total;
      // Losing the last active Super Admin would lock out every future role change, with no way back.
      if (current.role === INITIAL_ROLE && current.is_active === 1 && activeAdmins <= 1) {
        return denyJson(response, 409, 'LAST_SUPER_ADMIN');
      }

      // One timestamp for the row and its event; the audit insert shares this transaction, so a failure undoes
      // the role change and answers 500. unit_id and every other column are deliberately left untouched.
      const createdAt = nowIso();
      try {
        audit.withAudit(() => {
          db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, createdAt, current.id);
          audit.append({
            action: 'USER_ROLE_UPDATE',
            actor: request.user,
            entityType: 'USER',
            entityId: current.id,
            changes: { role: { before: current.role, after: role } },
            createdAt,
          });
        });
      } catch {
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }

      response.set('Cache-Control', 'no-store');
      return response.json({ user: adminUserSummary({ ...current, role }) });
    }
  };
}

// US-04 field labels for the missing-field message, in contract order (SPEC §4).
const ASSET_FIELDS = ['name', 'category', 'unitId', 'roomId', 'responsibleUserId'];
const ASSET_FIELD_LABELS = {
  name: 'Nama aset',
  category: 'Kategori',
  unitId: 'Unit',
  roomId: 'Lokasi',
  responsibleUserId: 'Penanggung jawab',
};

// Public asset summary (OpenAPI AssetSummary): the internal id is already exposed through audit entityId.
const assetSummary = (row) => ({
  id: row.id,
  assetNumber: row.asset_number,
  name: row.name,
  category: row.category,
  unitId: row.unit_id,
  roomId: row.room_id,
  responsibleUserId: row.responsible_user_id,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

// Next asset number: largest numeric suffix among AST-NNN numbers, +1. Seed rows (AST-DUMMY-NNN) do not
// match and are ignored, so the first created asset is AST-001 (SPEC §2.2).
const ASSET_NUMBER_PATTERN = /^AST-(\d+)$/;
function nextAssetNumber(db) {
  let max = 0;
  for (const { asset_number: assetNumber } of db.prepare('SELECT asset_number FROM assets').all()) {
    const match = ASSET_NUMBER_PATTERN.exec(assetNumber);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `AST-${String(max + 1).padStart(3, '0')}`;
}

// POST /api/assets. Mount behind `requireRole(denyJson, ...ASSET_CREATORS)`; the session checks are
// repeated here because the contract's order is 401 -> 403 -> body checks.
export function createAssetRoute(db) {
  const audit = createAuditLog(db);
  const assetBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function createAsset(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!ASSET_CREATORS.includes(request.user.role)) return denyJson(response, 403, 'FORBIDDEN');

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      // Not parsed at all: wait until the bytes are consumed so nothing is left to send afterwards.
      return answerAfterBody(request, response, onBody);
    }
    // The strict parser throws synchronously for a null/primitive body, so the call itself is guarded.
    try {
      assetBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    // A parser that already answered (413 is answered while reading) wins; nothing is left to send.
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      // Called from the parser callback and from 'end', so it must never answer twice.
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const body = request.body;
      // Exact keys only: a client-supplied assetNumber is rejected, the number is server-generated (SPEC §4).
      // Absent keys are missing fields, not a shape error, so they are named by the message below.
      const shapeOk = body !== null && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).every((field) => ASSET_FIELDS.includes(field)) &&
        Object.values(body).every((value) => typeof value === 'string');
      if (!shapeOk) return invalid(response);

      const text = (value) => (typeof value === 'string' ? value.trim() : '');
      const values = {
        name: text(body.name),
        category: text(body.category),
        unitId: text(body.unitId),
        roomId: text(body.roomId),
        responsibleUserId: text(body.responsibleUserId),
      };
      // Every required field is named at once, in contract order (SPEC §4).
      const missing = ASSET_FIELDS.filter((field) => values[field] === '');
      if (missing.length > 0) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Field wajib belum diisi: ${missing.map((field) => ASSET_FIELD_LABELS[field]).join(', ')}.`,
          },
        });
      }
      if (values.name.length > 128 || values.category.length > 64 ||
        values.unitId.length > 128 || values.roomId.length > 128 ||
        values.responsibleUserId.length > 128) {
        return invalid(response);
      }

      // Foreign keys are re-read now, inside the same synchronous block as the write below, so no other
      // request can separate the check from the insert (SEC-30).
      if (!db.prepare('SELECT 1 AS found FROM units WHERE id = ?').get(values.unitId)) {
        return missingReference('Unit tidak ditemukan.');
      }
      if (!db.prepare('SELECT 1 AS found FROM rooms WHERE id = ? AND is_active = 1').get(values.roomId)) {
        return missingReference('Lokasi tidak ditemukan.');
      }
      if (!db.prepare('SELECT 1 AS found FROM users WHERE id = ? AND is_active = 1').get(values.responsibleUserId)) {
        return missingReference('Penanggung jawab tidak ditemukan atau tidak aktif.');
      }

      // One timestamp for the row and its event; derivation, insert and audit share one transaction, so a
      // failure undoes the asset and answers 500. A UNIQUE collision re-derives once in a fresh transaction.
      const created = createAssetOnce(values);
      if (!created) {
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }
      response.set('Cache-Control', 'no-store');
      return response.status(201).json({ asset: created });
    }

    function missingReference(message) {
      return response.status(400).set('Cache-Control', 'no-store')
        .json({ error: { code: 'VALIDATION_ERROR', message } });
    }

    // Derives the number, inserts the asset and appends the ASSET_CREATE event in one synchronous
    // transaction. Returns the public summary, or null when the audit failed (rolled back) or the number
    // collided twice.
    function createAssetOnce(values) {
      const attempt = () => {
        const createdAt = nowIso();
        const assetId = randomUUID();
        return audit.withAudit(() => {
          const assetNumber = nextAssetNumber(db);
          db.prepare(
            `INSERT INTO assets
              (id, asset_number, name, category, unit_id, room_id, responsible_user_id, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            assetId, assetNumber, values.name, values.category, values.unitId, values.roomId,
            values.responsibleUserId, 'TERSEDIA', createdAt, createdAt,
          );
          audit.append({
            action: 'ASSET_CREATE',
            actor: request.user,
            entityType: 'ASSET',
            entityId: assetId,
            changes: {
              assetNumber: { before: null, after: assetNumber },
              name: { before: null, after: values.name },
              category: { before: null, after: values.category },
              unitId: { before: null, after: values.unitId },
              roomId: { before: null, after: values.roomId },
              responsibleUserId: { before: null, after: values.responsibleUserId },
              status: { before: null, after: 'TERSEDIA' },
            },
            createdAt,
          });
          return assetSummary(db.prepare('SELECT * FROM assets WHERE id = ?').get(assetId));
        });
      };
      try {
        return attempt();
      } catch (error) {
        // Only a number collision is retried: an audit failure must stay a 500, never a second attempt.
        if (error?.message?.includes('UNIQUE constraint failed: assets.asset_number')) {
          try {
            return attempt();
          } catch {
            return null;
          }
        }
        return null;
      }
    }
  };
}

// PATCH /api/assets/:id/status. Mount behind `requireRole(denyJson, ...ASSET_CREATORS)`; the session checks are
// repeated here because the contract's order is 401 -> 403 -> 404 -> body checks. Only the five manual
// transitions of SPEC-US-05 §3 (DECISION B) are allowed; flow-only and forbidden transitions answer 409.
export function patchAssetStatusRoute(db) {
  const audit = createAuditLog(db);
  const statusBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function patchAssetStatus(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!ASSET_CREATORS.includes(request.user.role)) return denyJson(response, 403, 'FORBIDDEN');

    // The id decides 404 before any body rule. Only existence is established here: the row is re-read after
    // the body is parsed, because a slow body leaves the whole window below open to other requests (SEC-30).
    if (!db.prepare('SELECT 1 AS found FROM assets WHERE id = ?').get(request.params.id)) {
      return notFound(request, response);
    }

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      // Not parsed at all: wait until the bytes are consumed so nothing is left to send afterwards.
      return answerAfterBody(request, response, onBody);
    }
    // The strict parser throws synchronously for a null/primitive body, so the call itself is guarded.
    try {
      statusBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    // A parser that already answered (413 is answered while reading) wins; nothing is left to send.
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      // Called from the parser callback and from 'end', so it must never answer twice.
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const body = request.body;
      // Exact keys only, and toStatus must be a string; the enum check below answers the same 400.
      const shapeOk = body !== null && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).every((field) => field === 'toStatus') &&
        typeof body.toStatus === 'string';
      if (!shapeOk || !ASSET_STATUSES.includes(body.toStatus)) return invalid(response);

      // Read the row now, not at lookup time: everything below runs synchronously, so the row, the
      // transition decision and the audited write cannot be separated by another request (SEC-30).
      const current = db.prepare('SELECT * FROM assets WHERE id = ?').get(request.params.id);
      if (!current) return notFound(request, response);

      // The manual endpoint never runs a flow transition, even for a caller with the right role
      // (SPEC-US-05 §3, DECISION B): a borrowed asset cannot become available without a return record.
      const decision = canTransition(current.status, body.toStatus);
      if (!decision.allowed) {
        return response.status(409).set('Cache-Control', 'no-store').json({
          error: {
            code: 'TRANSITION_NOT_ALLOWED',
            message: `Transisi ${current.status} → ${body.toStatus} tidak diizinkan: ${decision.reason}`,
          },
        });
      }

      // One timestamp for the row and its event; the audit insert shares this transaction, so a failure
      // undoes the status change and answers 500.
      const changedAt = nowIso();
      try {
        audit.withAudit(() => {
          db.prepare('UPDATE assets SET status = ?, updated_at = ? WHERE id = ?')
            .run(body.toStatus, changedAt, current.id);
          audit.append({
            action: 'ASSET_STATUS_CHANGE',
            actor: request.user,
            entityType: 'ASSET',
            entityId: current.id,
            changes: { status: { before: current.status, after: body.toStatus } },
            createdAt: changedAt,
          });
        });
      } catch {
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }

      response.set('Cache-Control', 'no-store');
      return response.json({ asset: assetSummary({ ...current, status: body.toStatus, updated_at: changedAt }) });
    }
  };
}

// PATCH /api/assets/:id/location. Mount behind `requireRole(denyJson, ...ASSET_CREATORS)`; the session checks are
// repeated here because the contract's order is 401 -> 403 -> 404 -> body checks. Only a TERSEDIA asset may
// move, and the move is always recorded as ASSET_LOCATION_CHANGE (SPEC-US-05 §5, DECISION C).
export function patchAssetLocationRoute(db) {
  const audit = createAuditLog(db);
  const locationBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function patchAssetLocation(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!ASSET_CREATORS.includes(request.user.role)) return denyJson(response, 403, 'FORBIDDEN');

    // The id decides 404 before any body rule (SEC-30, as in patchRoleRoute).
    if (!db.prepare('SELECT 1 AS found FROM assets WHERE id = ?').get(request.params.id)) {
      return notFound(request, response);
    }

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      // Not parsed at all: wait until the bytes are consumed so nothing is left to send afterwards.
      return answerAfterBody(request, response, onBody);
    }
    // The strict parser throws synchronously for a null/primitive body, so the call itself is guarded.
    try {
      locationBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    // A parser that already answered (413 is answered while reading) wins; nothing is left to send.
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      // Called from the parser callback and from 'end', so it must never answer twice.
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const body = request.body;
      // Exact keys only; a missing or non-string roomId is a shape error.
      const shapeOk = body !== null && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).every((field) => field === 'roomId') &&
        typeof body.roomId === 'string';
      if (!shapeOk) return invalid(response);
      const roomId = body.roomId.trim();
      if (roomId.length > 128) return invalid(response);

      // Read the row now, not at lookup time: everything below runs synchronously, so the row, the room
      // check and the audited write cannot be separated by another request (SEC-30).
      const current = db.prepare('SELECT * FROM assets WHERE id = ?').get(request.params.id);
      if (!current) return notFound(request, response);

      // The room must exist and be active; the name of the missing field is in the message (SPEC §4 pattern).
      if (!db.prepare('SELECT 1 AS found FROM rooms WHERE id = ? AND is_active = 1').get(roomId)) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: { code: 'VALIDATION_ERROR', message: 'Lokasi tidak ditemukan.' },
        });
      }

      // A no-op answers 200 and writes nothing: no event, no updated_at change (patchRole precedent).
      // It is decided before the 409 so moving an asset to the room it already occupies is never
      // treated as a move.
      if (current.room_id === roomId) {
        response.set('Cache-Control', 'no-store');
        return response.json({ asset: assetSummary(current) });
      }

      if (current.status !== 'TERSEDIA') {
        return response.status(409).set('Cache-Control', 'no-store').json({
          error: { code: 'TRANSITION_NOT_ALLOWED', message: 'Aset hanya bisa pindah lokasi saat tersedia.' },
        });
      }

      // One timestamp for the row and its event; the audit insert shares this transaction, so a failure
      // undoes the location change and answers 500.
      const changedAt = nowIso();
      try {
        audit.withAudit(() => {
          db.prepare('UPDATE assets SET room_id = ?, updated_at = ? WHERE id = ?')
            .run(roomId, changedAt, current.id);
          audit.append({
            action: 'ASSET_LOCATION_CHANGE',
            actor: request.user,
            entityType: 'ASSET',
            entityId: current.id,
            changes: { roomId: { before: current.room_id, after: roomId } },
            createdAt: changedAt,
          });
        });
      } catch {
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }

      response.set('Cache-Control', 'no-store');
      return response.json({ asset: assetSummary({ ...current, room_id: roomId, updated_at: changedAt }) });
    }
  };
}

// US-06 field labels for the missing-field message, in contract order (SPEC §4).
const ROOM_FIELDS = ['name', 'location', 'capacity', 'responsibleUserId'];
const ROOM_FIELD_LABELS = {
  name: 'Nama ruangan',
  location: 'Lokasi',
  capacity: 'Kapasitas',
  responsibleUserId: 'Penanggung jawab',
};
const ROOM_PATCH_FIELDS = [...ROOM_FIELDS, 'isActive'];

// Public room summary (OpenAPI RoomSummary, SPEC §4): only the master fields, no timestamps.
const roomSummary = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  location: row.location,
  capacity: row.capacity,
  responsibleUserId: row.responsible_user_id,
  isActive: row.is_active === 1,
});

// Next room code: largest numeric suffix among R-NN codes, +1. Seed rows are R-01..R-03, so the first
// created room is R-04 (SPEC §3, DECISION A).
const ROOM_CODE_PATTERN = /^R-(\d+)$/;
function nextRoomCode(db) {
  let max = 0;
  for (const { code } of db.prepare('SELECT code FROM rooms').all()) {
    const match = ROOM_CODE_PATTERN.exec(code);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `R-${String(max + 1).padStart(2, '0')}`;
}

// Room id from the name: lowercase, runs of non-alphanumerics become one dash, edge dashes stripped
// (SPEC §3, DECISION A — seed ids room-lab-1, room-lab-2, room-aula).
const slugifyRoomName = (name) =>
  name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'ruangan';

// Escape for a LIKE pattern: a search term must match literally, never as a wildcard (SPEC §4).
const escapeLike = (value) => value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

// POST /api/rooms. Mount behind `requireRole(denyJson, ...ASSET_CREATORS)`; the session checks are
// repeated here because the contract's order is 401 -> 403 -> body checks. The id (room-<slug>) and
// code (R-NN) are server-generated; a UNIQUE collision re-derives once in a fresh transaction
// (SPEC §3, DECISION A — same defense-in-depth as the AST-NNN retry, SEC-40).
export function createRoomRoute(db) {
  const audit = createAuditLog(db);
  const roomBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function createRoom(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!ASSET_CREATORS.includes(request.user.role)) return denyJson(response, 403, 'FORBIDDEN');

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      // Not parsed at all: wait until the bytes are consumed so nothing is left to send afterwards.
      return answerAfterBody(request, response, onBody);
    }
    // The strict parser throws synchronously for a null/primitive body, so the call itself is guarded.
    try {
      roomBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    // A parser that already answered (413 is answered while reading) wins; nothing is left to send.
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      // Called from the parser callback and from 'end', so it must never answer twice.
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const body = request.body;
      // Exact keys only; capacity is the one numeric field, the rest are strings (SPEC §4).
      const shapeOk = body !== null && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).every((field) => ROOM_FIELDS.includes(field)) &&
        Object.values(body).every((value) => typeof value === 'string' || typeof value === 'number');
      if (!shapeOk) return invalid(response);

      const text = (value) => (typeof value === 'string' ? value.trim() : '');
      const values = {
        name: text(body.name),
        location: text(body.location),
        capacity: body.capacity,
        responsibleUserId: text(body.responsibleUserId),
      };
      // Every required field is named at once, in contract order (SPEC §4).
      const missing = ROOM_FIELDS.filter((field) =>
        field === 'capacity' ? values.capacity === undefined : values[field] === '');
      if (missing.length > 0) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Field wajib belum diisi: ${missing.map((field) => ROOM_FIELD_LABELS[field]).join(', ')}.`,
          },
        });
      }
      if (values.name.length > 128 || values.location.length > 128 ||
        values.responsibleUserId.length > 128 ||
        !Number.isInteger(values.capacity) || values.capacity < 1) {
        return invalid(response);
      }

      // The responsible user is re-read now, inside the same synchronous block as the write below, so no
      // other request can separate the check from the insert (SEC-30).
      if (!db.prepare('SELECT 1 AS found FROM users WHERE id = ? AND is_active = 1').get(values.responsibleUserId)) {
        return missingReference('Penanggung jawab tidak ditemukan atau tidak aktif.');
      }

      // One timestamp for the row and its event; derivation, insert and audit share one transaction, so a
      // failure undoes the room and answers 500. An id/code collision re-derives once in a fresh transaction.
      const created = createRoomOnce(values);
      if (!created) {
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }
      response.set('Cache-Control', 'no-store');
      return response.status(201).json({ room: created });
    }

    function missingReference(message) {
      return response.status(400).set('Cache-Control', 'no-store')
        .json({ error: { code: 'VALIDATION_ERROR', message } });
    }

    // Derives the id and code, inserts the room and appends the ROOM_CREATE event in one synchronous
    // transaction. Returns the public summary, or null when the audit failed (rolled back) or the id/code
    // collided twice.
    function createRoomOnce(values) {
      let suffix = 0;
      const attempt = () => {
        const createdAt = nowIso();
        const slug = slugifyRoomName(values.name);
        const roomId = suffix === 0 ? `room-${slug}` : `room-${slug}-${suffix + 1}`;
        return audit.withAudit(() => {
          const code = nextRoomCode(db);
          db.prepare(
            `INSERT INTO rooms
              (id, code, name, location, capacity, responsible_user_id, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          ).run(roomId, code, values.name, values.location, values.capacity, values.responsibleUserId, createdAt, createdAt);
          audit.append({
            action: 'ROOM_CREATE',
            actor: request.user,
            entityType: 'ROOM',
            entityId: roomId,
            changes: {
              code: { before: null, after: code },
              name: { before: null, after: values.name },
              location: { before: null, after: values.location },
              capacity: { before: null, after: values.capacity },
              responsibleUserId: { before: null, after: values.responsibleUserId },
              isActive: { before: null, after: true },
            },
            createdAt,
          });
          return roomSummary(db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId));
        });
      };
      try {
        return attempt();
      } catch (error) {
        // Only an id/code collision is retried: an audit failure must stay a 500, never a second attempt.
        if (error?.message?.includes('UNIQUE constraint failed: rooms.')) {
          suffix += 1;
          try {
            return attempt();
          } catch {
            return null;
          }
        }
        return null;
      }
    }
  };
}

// PATCH /api/rooms/:id. Mount behind `requireRole(denyJson, ...ASSET_CREATORS)`; the session checks are
// repeated here because the contract's order is 401 -> 403 -> 404 -> body checks. A partial update: any
// subset of the five fields, at least one. An isActive change is its own event (ROOM_DEACTIVATE /
// ROOM_REACTIVATE) and cannot ride along with other changes (SPEC §4, DECISION B/E).
export function patchRoomRoute(db) {
  const audit = createAuditLog(db);
  const roomBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function patchRoom(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!ASSET_CREATORS.includes(request.user.role)) return denyJson(response, 403, 'FORBIDDEN');

    // The id decides 404 before any body rule (SEC-30, as in patchRoleRoute).
    if (!db.prepare('SELECT 1 AS found FROM rooms WHERE id = ?').get(request.params.id)) {
      return notFound(request, response);
    }

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      // Not parsed at all: wait until the bytes are consumed so nothing is left to send afterwards.
      return answerAfterBody(request, response, onBody);
    }
    // The strict parser throws synchronously for a null/primitive body, so the call itself is guarded.
    try {
      roomBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    // A parser that already answered (413 is answered while reading) wins; nothing is left to send.
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      // Called from the parser callback and from 'end', so it must never answer twice.
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const body = request.body;
      // A subset of the five fields, at least one; strings, one integer, one boolean (SPEC §4).
      const shapeOk = body !== null && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).length > 0 &&
        Object.keys(body).every((field) => ROOM_PATCH_FIELDS.includes(field)) &&
        Object.values(body).every((value) =>
          typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean');
      if (!shapeOk) return invalid(response);
      // A wrong type for a present field is a shape error, not a missing field.
      if ((body.name !== undefined && typeof body.name !== 'string') ||
        (body.location !== undefined && typeof body.location !== 'string') ||
        (body.responsibleUserId !== undefined && typeof body.responsibleUserId !== 'string') ||
        (body.capacity !== undefined && typeof body.capacity !== 'number') ||
        (body.isActive !== undefined && typeof body.isActive !== 'boolean')) {
        return invalid(response);
      }

      const text = (value) => (typeof value === 'string' ? value.trim() : '');
      const provided = {};
      if (body.name !== undefined) provided.name = text(body.name);
      if (body.location !== undefined) provided.location = text(body.location);
      if (body.capacity !== undefined) provided.capacity = body.capacity;
      if (body.responsibleUserId !== undefined) provided.responsibleUserId = text(body.responsibleUserId);
      if (body.isActive !== undefined) provided.isActive = body.isActive;
      if ((provided.name !== undefined && (provided.name === '' || provided.name.length > 128)) ||
        (provided.location !== undefined && (provided.location === '' || provided.location.length > 128)) ||
        (provided.responsibleUserId !== undefined &&
          (provided.responsibleUserId === '' || provided.responsibleUserId.length > 128)) ||
        (provided.capacity !== undefined && (!Number.isInteger(provided.capacity) || provided.capacity < 1))) {
        return invalid(response);
      }

      // Read the row now, not at lookup time: everything below runs synchronously, so the row, the
      // change decision and the audited write cannot be separated by another request (SEC-30).
      const current = db.prepare('SELECT * FROM rooms WHERE id = ?').get(request.params.id);
      if (!current) return notFound(request, response);

      // Only fields that actually differ are changes; a request that changes nothing is a no-op
      // (patchRole precedent): 200, no event, no updated_at change.
      const changes = {};
      if (provided.name !== undefined && provided.name !== current.name) {
        changes.name = { before: current.name, after: provided.name };
      }
      if (provided.location !== undefined && provided.location !== current.location) {
        changes.location = { before: current.location, after: provided.location };
      }
      if (provided.capacity !== undefined && provided.capacity !== current.capacity) {
        changes.capacity = { before: current.capacity, after: provided.capacity };
      }
      if (provided.responsibleUserId !== undefined && provided.responsibleUserId !== current.responsible_user_id) {
        changes.responsibleUserId = { before: current.responsible_user_id, after: provided.responsibleUserId };
      }
      const isActiveChanged = provided.isActive !== undefined && provided.isActive !== (current.is_active === 1);
      if (isActiveChanged) changes.isActive = { before: current.is_active === 1, after: provided.isActive };
      if (Object.keys(changes).length === 0) {
        response.set('Cache-Control', 'no-store');
        return response.json({ room: roomSummary(current) });
      }
      // One event = one kind of change (SPEC §4): an isActive change cannot ride along with other changes.
      if (isActiveChanged && Object.keys(changes).length > 1) return invalid(response);

      if (changes.responsibleUserId !== undefined &&
        !db.prepare('SELECT 1 AS found FROM users WHERE id = ? AND is_active = 1').get(provided.responsibleUserId)) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: { code: 'VALIDATION_ERROR', message: 'Penanggung jawab tidak ditemukan atau tidak aktif.' },
        });
      }

      const action = isActiveChanged
        ? (provided.isActive ? 'ROOM_REACTIVATE' : 'ROOM_DEACTIVATE')
        : 'ROOM_UPDATE';

      // One timestamp for the row and its event; the audit insert shares this transaction, so a failure
      // undoes the change and answers 500.
      const changedAt = nowIso();
      try {
        audit.withAudit(() => {
          const sets = [];
          const params = [];
          if (changes.name !== undefined) { sets.push('name = ?'); params.push(provided.name); }
          if (changes.location !== undefined) { sets.push('location = ?'); params.push(provided.location); }
          if (changes.capacity !== undefined) { sets.push('capacity = ?'); params.push(provided.capacity); }
          if (changes.responsibleUserId !== undefined) {
            sets.push('responsible_user_id = ?');
            params.push(provided.responsibleUserId);
          }
          if (isActiveChanged) { sets.push('is_active = ?'); params.push(provided.isActive ? 1 : 0); }
          sets.push('updated_at = ?');
          params.push(changedAt, current.id);
          db.prepare(`UPDATE rooms SET ${sets.join(', ')} WHERE id = ?`).run(...params);
          audit.append({
            action,
            actor: request.user,
            entityType: 'ROOM',
            entityId: current.id,
            changes,
            createdAt: changedAt,
          });
        });
      } catch {
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }

      response.set('Cache-Control', 'no-store');
      return response.json({ room: roomSummary(db.prepare('SELECT * FROM rooms WHERE id = ?').get(current.id)) });
    }
  };
}

// GET /api/rooms. Mount behind `requireAuthentication()` — every logged-in role may list and search
// rooms (SPEC §3, DECISION C: the borrower needs the list for US-13). Read-only, so no write method exists.
export function listRoomsRoute(db) {
  return function listRooms(request, response) {
    // Express 5 turns a repeated parameter into an array; that is not the documented single-valued filter, so it
    // is rejected rather than silently passed to SQL.
    const scalar = (value) => value === undefined || typeof value === 'string';
    const { q, isActive } = request.query;
    const valid = scalar(q) && scalar(isActive) &&
      (q === undefined || q.length <= MAX_PARAM_LENGTH) &&
      (isActive === undefined || ['1', '0', 'all'].includes(isActive));
    if (!valid) return invalid(response);
    const where = [];
    const params = [];
    if ((isActive ?? '1') !== 'all') {
      where.push('is_active = ?');
      params.push(Number(isActive ?? '1'));
    }
    if (q !== undefined) {
      const pattern = `%${escapeLike(q.toLowerCase())}%`;
      where.push("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(location) LIKE ? ESCAPE '\\' OR LOWER(code) LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern, pattern);
    }
    const rows = db.prepare(
      `SELECT * FROM rooms ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY code`,
    ).all(...params);
    response.set('Cache-Control', 'no-store');
    return response.json({ rooms: rows.map(roomSummary) });
  };
}

// GET /api/rooms/:id. Mount behind `requireAuthentication()`; read-only.
export function getRoomRoute(db) {
  return function getRoom(request, response) {
    const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(request.params.id);
    if (!row) return notFound(request, response);
    response.set('Cache-Control', 'no-store');
    return response.json({ room: roomSummary(row) });
  };
}

// US-07: loan statuses that still bind the schedule (SPEC-US-07 decision A). The same definition binds
// the US-08 conflict check, so search results and submission answers cannot disagree.
const BLOCKING_LOAN_STATUSES = ['MENUNGGU', 'DISETUJUI', 'DISERAHKAN'];

// ISO 8601 date-time with an explicit zone (Z or ±HH:MM). A zone-less value would be read in
// server-local time by Date.parse, silently shifting the searched range, so it is rejected instead
// of guessed; a date alone is not a date-time either.
const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

function parseDateTimeParam(value) {
  if (typeof value !== 'string' || value.length > MAX_PARAM_LENGTH) return null;
  const match = DATE_TIME_PATTERN.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, zone] = match;
  const monthNumber = Number(month);
  const leapYear = Number(year) % 4 === 0 && (Number(year) % 100 !== 0 || Number(year) % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][monthNumber - 1];
  // Date.parse alone would roll an impossible date (30 February) into the next month, so the
  // components are range-checked first; only then is the value normalised to UTC.
  if (monthNumber < 1 || monthNumber > 12 || Number(day) < 1 || Number(day) > daysInMonth ||
      Number(hour) > 23 || Number(minute) > 59 || (second !== undefined && Number(second) > 59) ||
      (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59))) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// Public availability summary (OpenAPI AvailableAsset): flat, with readable unit/room names and no
// responsible user or timestamps (SPEC-US-07 decision D). Room fields are null for an unplaced asset.
const availableAssetSummary = (row) => ({
  id: row.id,
  assetNumber: row.asset_number,
  name: row.name,
  category: row.category,
  unitId: row.unit_id,
  unitName: row.unit_name,
  roomId: row.room_id,
  roomName: row.room_name,
  roomLocation: row.room_location,
});

// GET /api/assets/available. Mount behind `requireAuthentication()` — every logged-in role may search
// (SPEC-US-07 decision C). Read-only: no audit event, no data change. An asset is available when its
// status is TERSEDIA and no blocking loan overlaps the range; overlap is half-open, so a loan ending
// exactly when the range starts (or starting exactly when it ends) does not block.
export function availableAssetsRoute(db) {
  return function listAvailableAssets(request, response) {
    // Express 5 turns a repeated parameter into an array; that is not the documented single-valued
    // range, so it is rejected with the parameter named rather than silently passed to SQL.
    const { startAt, endAt } = request.query;
    const missing = [];
    const invalidParams = [];
    const parse = (name, value) => {
      if (value === undefined) {
        missing.push(name);
        return null;
      }
      const parsed = parseDateTimeParam(value);
      if (!parsed) invalidParams.push(name);
      return parsed;
    };
    const start = parse('startAt', startAt);
    const end = parse('endAt', endAt);
    if (missing.length > 0 || invalidParams.length > 0) {
      const parts = [];
      if (missing.length > 0) parts.push(`Parameter ${missing.join(' dan ')} wajib diisi.`);
      if (invalidParams.length > 0) parts.push(`Parameter ${invalidParams.join(' dan ')} tidak valid.`);
      return response.status(400).set('Cache-Control', 'no-store')
        .json({ error: { code: 'VALIDATION_ERROR', message: parts.join(' ') } });
    }
    if (end <= start) {
      return response.status(400).set('Cache-Control', 'no-store')
        .json({ error: { code: 'VALIDATION_ERROR', message: 'Parameter endAt harus setelah startAt.' } });
    }
    // Normalised to UTC ISO text, the same form loans.start_at/end_at are stored in, so the text
    // comparison below is chronological.
    const rows = db.prepare(
      `SELECT a.id, a.asset_number, a.name, a.category, a.unit_id, u.name AS unit_name,
              a.room_id, r.name AS room_name, r.location AS room_location
         FROM assets a
         JOIN units u ON u.id = a.unit_id
         LEFT JOIN rooms r ON r.id = a.room_id
        WHERE a.status = 'TERSEDIA'
          AND NOT EXISTS (
            SELECT 1 FROM loan_items li
              JOIN loans l ON l.id = li.loan_id
             WHERE li.asset_id = a.id
               AND l.status IN (${BLOCKING_LOAN_STATUSES.map(() => '?').join(', ')})
               AND l.start_at < ?
               AND ? < l.end_at
          )
        ORDER BY a.asset_number`,
    ).all(...BLOCKING_LOAN_STATUSES, end.toISOString(), start.toISOString());
    response.set('Cache-Control', 'no-store');
    return response.json({ assets: rows.map(availableAssetSummary) });
  };
}

// US-08. Only UNIT_PEMINJAM submits a borrowing request or lists their own submissions (SPEC-US-08
// decision B); the requester and unit always come from the server session, never from the body.
const LOAN_FIELDS = ['assetId', 'purpose', 'startAt', 'endAt'];
const LOAN_FIELD_LABELS = {
  assetId: 'Aset',
  purpose: 'Tujuan',
  startAt: 'Waktu mulai',
  endAt: 'Waktu selesai',
};
const MAX_PURPOSE_LENGTH = 256;

// Public loan summary (OpenAPI LoanSummary): exactly the fields of SPEC-US-08 decision E, so a
// submission answer and the mine list never carry another requester's identity.
const loanSummary = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  purpose: row.purpose,
  startAt: row.start_at,
  endAt: row.end_at,
  status: row.status,
  createdAt: row.created_at,
});

// Thrown inside the exclusive transaction so a rejected submission (unknown asset, unavailable
// asset, schedule conflict) rolls back and the route answers the carried status/code/message.
class LoanRejectedError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'LoanRejectedError';
    this.status = status;
    this.code = code;
  }
}

// POST /api/loans. Mount behind `requireRole(denyJson, 'UNIT_PEMINJAM')`; the session checks are
// repeated here because the contract's order is 401 -> 403 -> validation -> 404/409. One submission
// carries exactly one asset (decision A); the conflict definition is the US-07 lock (decision C), so
// search results and submission answers can never disagree.
export function createLoanRoute(db) {
  const audit = createAuditLog(db);
  const loanBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function createLoan(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (request.user.role !== 'UNIT_PEMINJAM') return denyJson(response, 403, 'FORBIDDEN');

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      // Not parsed at all: wait until the bytes are consumed so nothing is left to send afterwards.
      return answerAfterBody(request, response, onBody);
    }
    // The strict parser throws synchronously for a null/primitive body, so the call itself is guarded.
    try {
      loanBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    // A parser that already answered (413 is answered while reading) wins; nothing is left to send.
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      // Called from the parser callback and from 'end', so it must never answer twice.
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const body = request.body;
      // Exact keys only: a client-supplied requester or unit is rejected, both are server-derived
      // (decision B). Absent keys are missing fields, not a shape error, so they are named below.
      const shapeOk = body !== null && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).every((field) => LOAN_FIELDS.includes(field)) &&
        Object.values(body).every((value) => typeof value === 'string');
      if (!shapeOk) return invalid(response);

      const text = (value) => (typeof value === 'string' ? value.trim() : '');
      const values = {
        assetId: text(body.assetId),
        purpose: text(body.purpose),
        startAt: text(body.startAt),
        endAt: text(body.endAt),
      };
      // Every required field is named at once, in contract order, following the US-04 pattern.
      const missing = LOAN_FIELDS.filter((field) => values[field] === '');
      if (missing.length > 0) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Field wajib belum diisi: ${missing.map((field) => LOAN_FIELD_LABELS[field]).join(', ')}.`,
          },
        });
      }
      if (values.assetId.length > MAX_PARAM_LENGTH || values.purpose.length > MAX_PURPOSE_LENGTH) {
        return invalid(response);
      }

      // Same date-time rule as the US-07 search: explicit zone required, offset normalised to UTC.
      const start = parseDateTimeParam(values.startAt);
      const end = parseDateTimeParam(values.endAt);
      const invalidFields = [
        ...(start ? [] : ['startAt']),
        ...(end ? [] : ['endAt']),
      ];
      if (invalidFields.length > 0) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Field ${invalidFields.map((field) => LOAN_FIELD_LABELS[field]).join(' dan ')} tidak valid.`,
          },
        });
      }
      if (end <= start) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Field Waktu selesai harus setelah Waktu mulai.',
          },
        });
      }
      // Unlike the US-07 search, a submission is a future commitment: a past start is rejected.
      if (start < new Date()) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Field Waktu mulai tidak boleh di masa lampau.',
          },
        });
      }
      // loans.unit_id is NOT NULL and comes from the account; an unbound borrower account cannot
      // submit until an admin binds it to a unit, which is a conflict, not a body error.
      if (!request.user.unit_id) {
        return response.status(409).set('Cache-Control', 'no-store').json({
          error: {
            code: 'CONFLICT',
            message: 'Akun Anda belum terikat pada unit, sehingga pengajuan peminjaman belum dapat dibuat.',
          },
        });
      }

      let created;
      try {
        created = submit(values, start.toISOString(), end.toISOString());
      } catch (error) {
        if (error instanceof LoanRejectedError) {
          return response.status(error.status).set('Cache-Control', 'no-store')
            .json({ error: { code: error.code, message: error.message } });
        }
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }
      response.set('Cache-Control', 'no-store');
      return response.status(201).json({ loan: created });
    }

    // Conflict check, loan + item insert and the LOAN_CREATE audit event share one exclusive
    // transaction (decision D): a parallel identical submission reads the committed state and is
    // rejected 409, so exactly one of them succeeds (AC3). The asset status itself never changes
    // here; approval moves it to DIPINJAM (US-09).
    function submit(values, startIso, endIso) {
      const createdAt = nowIso();
      const loanId = randomUUID();
      return audit.withAudit(() => {
        const asset = db.prepare('SELECT id, asset_number, status FROM assets WHERE id = ?').get(values.assetId);
        if (!asset) throw new LoanRejectedError(404, 'NOT_FOUND', 'Aset tidak ditemukan.');
        if (asset.status !== 'TERSEDIA') {
          throw new LoanRejectedError(
            409,
            'CONFLICT',
            `Aset ${asset.asset_number} tidak tersedia untuk dipinjam karena statusnya ${asset.status}.`,
          );
        }
        // Half-open overlap, exactly the US-07 definition: touching at an endpoint is no conflict,
        // and only MENUNGGU/DISETUJUI/DISERAHKAN loans block. The message names the asset and the
        // requested range, never the other requester.
        const conflict = db.prepare(
          `SELECT 1 AS found FROM loan_items li
             JOIN loans l ON l.id = li.loan_id
            WHERE li.asset_id = ?
              AND l.status IN (${BLOCKING_LOAN_STATUSES.map(() => '?').join(', ')})
              AND l.start_at < ?
              AND ? < l.end_at
            LIMIT 1`,
        ).get(asset.id, ...BLOCKING_LOAN_STATUSES, endIso, startIso);
        if (conflict) {
          throw new LoanRejectedError(
            409,
            'CONFLICT',
            `Aset ${asset.asset_number} sudah terikat peminjaman lain pada rentang ${startIso} sampai ${endIso}.`,
          );
        }
        db.prepare(
          `INSERT INTO loans
             (id, requester_user_id, unit_id, approver_user_id, purpose, start_at, end_at, status,
              rejection_reason, handed_over_at, handed_over_by_user_id, returned_at, returned_by_user_id,
              return_condition, is_late, created_at, updated_at)
           VALUES (?, ?, ?, NULL, ?, ?, ?, 'MENUNGGU', NULL, NULL, NULL, NULL, NULL, NULL, 0, ?, ?)`,
        ).run(
          loanId, request.user.id, request.user.unit_id, values.purpose,
          startIso, endIso, createdAt, createdAt,
        );
        db.prepare('INSERT INTO loan_items (loan_id, asset_id) VALUES (?, ?)').run(loanId, asset.id);
        audit.append({
          action: 'LOAN_CREATE',
          actor: request.user,
          entityType: 'LOAN',
          entityId: loanId,
          changes: {
            assetId: { before: null, after: asset.id },
            purpose: { before: null, after: values.purpose },
            startAt: { before: null, after: startIso },
            endAt: { before: null, after: endIso },
            status: { before: null, after: 'MENUNGGU' },
          },
          createdAt,
        });
        return loanSummary({
          id: loanId,
          asset_id: asset.id,
          purpose: values.purpose,
          start_at: startIso,
          end_at: endIso,
          status: 'MENUNGGU',
          created_at: createdAt,
        });
      }, { exclusive: true });
    }
  };
}

// GET /api/loans/mine. Mount behind `requireRole(denyJson, 'UNIT_PEMINJAM')`; the session checks are
// repeated here so the route answers 401/403 in the contract order on its own. Newest first, own
// submissions only; a legacy multi-asset loan appears once per asset item, US-08 loans carry one.
export function listMyLoansRoute(db) {
  return function listMyLoans(request, response) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (request.user.role !== 'UNIT_PEMINJAM') return denyJson(response, 403, 'FORBIDDEN');
    const rows = db.prepare(
      `SELECT l.id, li.asset_id, l.purpose, l.start_at, l.end_at, l.status, l.created_at
         FROM loans l
         JOIN loan_items li ON li.loan_id = l.id
        WHERE l.requester_user_id = ?
        ORDER BY l.created_at DESC, l.id DESC, li.asset_id`,
    ).all(request.user.id);
    response.set('Cache-Control', 'no-store');
    return response.json({ loans: rows.map(loanSummary) });
  };
}

// US-09. Only the asset's responsible officer (SUPERVISOR_SARPRAS or STAFF_LAPANGAN who is
// assets.responsible_user_id for every asset on the loan) may decide it (decision A); the role
// guard alone is not enough, ownership is checked against the loan's assets in the transaction.
const DECISION_FIELDS = ['decision', 'reason'];
const DECISIONS = ['DISETUJUI', 'DITOLAK'];
const MAX_REASON_LENGTH = 256;
const DECIDERS = ['SUPERVISOR_SARPRAS', 'STAFF_LAPANGAN'];

// Decision answer (OpenAPI LoanDecisionSummary): the loan summary plus the stored rejection
// reason, so the decider sees exactly what was recorded; no requester identity is echoed back.
const loanDecisionSummary = (row) => ({
  ...loanSummary(row),
  rejectionReason: row.rejection_reason ?? null,
});

// POST /api/loans/:loanId/decision. Mount behind requireRole(denyJson, ...DECIDERS); the session
// checks are repeated here so the route answers 401/403 in the contract order on its own. A loan
// that exists but belongs to another officer's asset answers 403 (decision A names that refusal);
// an unknown loanId answers the JSON 404, so the two are distinguishable only to staff/supervisor.
export function decideLoanRoute(db) {
  const audit = createAuditLog(db);
  const decisionBody = express.json({ limit: MAX_BODY_BYTES, strict: true });

  return function decideLoan(request, response, next) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!DECIDERS.includes(request.user.role)) return denyJson(response, 403, 'FORBIDDEN');

    let bodySettled = false;
    let bodyError = null;
    if (unsupportedType(request)) {
      return answerAfterBody(request, response, onBody);
    }
    try {
      decisionBody(request, response, (error) => {
        bodyError = error;
        bodySettled = true;
        onBody();
      });
    } catch (error) {
      bodyError = error;
      bodySettled = true;
      onBody();
    }
    if (!bodySettled && !response.headersSent && !response.writableEnded) answerAfterBody(request, response, onBody);
    return undefined;

    function onBody() {
      if (response.headersSent || response.writableEnded) return undefined;
      if (bodyError) return next(bodyError);
      if (unsupportedType(request)) return denyJson(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
      return apply();
    }

    function apply() {
      if (response.headersSent || response.writableEnded) return undefined;
      const body = request.body;
      // Exact keys only, string values only: a client-supplied approver or status is rejected,
      // both are server-derived from the session and the decision.
      const shapeOk = body !== null && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).every((field) => DECISION_FIELDS.includes(field)) &&
        Object.values(body).every((value) => typeof value === 'string');
      if (!shapeOk) return invalid(response);

      const decision = body.decision?.trim() ?? '';
      const reason = body.reason?.trim() ?? '';
      if (decision === '') {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Keputusan.' },
        });
      }
      if (!DECISIONS.includes(decision)) {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: { code: 'VALIDATION_ERROR', message: 'Field Keputusan tidak valid.' },
        });
      }
      // AC2: a rejection without a reason cannot be saved; an approval carries no reason, so a
      // reason sent with DISETUJUI is a body error instead of being silently stored or dropped.
      if (decision === 'DITOLAK' && reason === '') {
        return response.status(400).set('Cache-Control', 'no-store').json({
          error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Alasan penolakan.' },
        });
      }
      if (decision === 'DISETUJUI' && reason !== '') return invalid(response);
      if (reason.length > MAX_REASON_LENGTH) return invalid(response);

      const loanId = request.params.loanId;
      if (typeof loanId !== 'string' || loanId.length > MAX_PARAM_LENGTH) {
        return response.status(404).set('Cache-Control', 'no-store')
          .json({ error: { code: 'NOT_FOUND', message: 'Pengajuan peminjaman tidak ditemukan.' } });
      }

      let decided;
      try {
        decided = decide(loanId, decision, reason);
      } catch (error) {
        if (error instanceof LoanRejectedError) {
          return response.status(error.status).set('Cache-Control', 'no-store')
            .json({ error: { code: error.code, message: error.message } });
        }
        response.set('Cache-Control', 'no-store');
        return response.status(500).type('text/plain').send('Internal server error');
      }
      response.set('Cache-Control', 'no-store');
      return response.status(200).json({ loan: decided });
    }

    // Ownership, state checks, the loan + asset status change and the audit event share one
    // exclusive transaction (decisions B/E): a parallel decision reads the committed state and
    // is refused 409, and a failed audit insert rolls both status changes back.
    function decide(loanId, decision, reason) {
      const decidedAt = nowIso();
      return audit.withAudit(() => {
        const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
        if (!loan) throw new LoanRejectedError(404, 'NOT_FOUND', 'Pengajuan peminjaman tidak ditemukan.');
        const assets = db.prepare(
          `SELECT a.id, a.asset_number, a.status, a.responsible_user_id
             FROM loan_items li JOIN assets a ON a.id = li.asset_id
            WHERE li.loan_id = ? ORDER BY a.asset_number`,
        ).all(loanId);
        // AC3: another officer's asset is never decided here, whatever the loan state is.
        if (assets.length === 0 || assets.some((asset) => asset.responsible_user_id !== request.user.id)) {
          throw new LoanRejectedError(403, 'FORBIDDEN', 'Anda bukan penanggung jawab aset pada pengajuan ini.');
        }
        if (loan.status !== 'MENUNGGU') {
          throw new LoanRejectedError(
            409, 'CONFLICT',
            `Pengajuan ini sudah diputuskan dengan status ${loan.status} dan tidak dapat diputuskan ulang.`,
          );
        }
        if (decision === 'DISETUJUI') {
          // AC1 moves the asset to DIPINJAM at approval; an asset that left TERSEDIA meanwhile
          // (repair, damage, another approval) refuses the decision without changing anything.
          const unavailable = assets.find((asset) => asset.status !== 'TERSEDIA');
          if (unavailable) {
            throw new LoanRejectedError(
              409, 'CONFLICT',
              `Aset ${unavailable.asset_number} tidak dapat disetujui karena statusnya ${unavailable.status}.`,
            );
          }
        }
        db.prepare(
          `UPDATE loans
              SET status = ?, approver_user_id = ?, rejection_reason = ?, updated_at = ?
            WHERE id = ?`,
        ).run(decision, request.user.id, decision === 'DITOLAK' ? reason : null, decidedAt, loanId);
        if (decision === 'DISETUJUI') {
          const moveAsset = db.prepare(
            "UPDATE assets SET status = 'DIPINJAM', updated_at = ? WHERE id = ?",
          );
          for (const asset of assets) moveAsset.run(decidedAt, asset.id);
        }
        audit.append({
          action: decision === 'DISETUJUI' ? 'LOAN_APPROVE' : 'LOAN_REJECT',
          actor: request.user,
          entityType: 'LOAN',
          entityId: loanId,
          changes: {
            status: { before: loan.status, after: decision },
            approverUserId: { before: loan.approver_user_id, after: request.user.id },
            ...(decision === 'DISETUJUI'
              ? { assetStatus: { before: 'TERSEDIA', after: 'DIPINJAM' } }
              : { rejectionReason: { before: loan.rejection_reason, after: reason } }),
          },
          createdAt: decidedAt,
        });
        const row = db.prepare(
          `SELECT l.id, li.asset_id, l.purpose, l.start_at, l.end_at, l.status, l.created_at,
                  l.rejection_reason
             FROM loans l JOIN loan_items li ON li.loan_id = l.id
            WHERE l.id = ? ORDER BY li.asset_id LIMIT 1`,
        ).get(loanId);
        return loanDecisionSummary(row);
      }, { exclusive: true });
    }
  };
}

// GET /api/loans/pending. Mount behind requireRole(denyJson, ...DECIDERS); the queue holds only
// MENUNGGU loans whose every asset is the caller's responsibility, oldest first so the longest
// waiting request is decided first. Requester and unit are shown because the decider needs them;
// no email or credential ever leaves the server.
export function listPendingLoansRoute(db) {
  return function listPendingLoans(request, response) {
    if (!request.user) return denyJson(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!DECIDERS.includes(request.user.role)) return denyJson(response, 403, 'FORBIDDEN');
    const rows = db.prepare(
      `SELECT l.id, li.asset_id, a.asset_number, a.name AS asset_name,
              u.username AS requester_username, u.display_name AS requester_display_name,
              l.unit_id, un.name AS unit_name, l.purpose, l.start_at, l.end_at, l.status, l.created_at
         FROM loans l
         JOIN loan_items li ON li.loan_id = l.id
         JOIN assets a ON a.id = li.asset_id
         JOIN users u ON u.id = l.requester_user_id
         JOIN units un ON un.id = l.unit_id
        WHERE l.status = 'MENUNGGU'
          AND NOT EXISTS (
            SELECT 1 FROM loan_items li2 JOIN assets a2 ON a2.id = li2.asset_id
             WHERE li2.loan_id = l.id AND a2.responsible_user_id <> ?
          )
        ORDER BY l.created_at ASC, l.id ASC, a.asset_number`,
    ).all(request.user.id);
    response.set('Cache-Control', 'no-store');
    return response.json({
      loans: rows.map((row) => ({
        id: row.id,
        assetId: row.asset_id,
        assetNumber: row.asset_number,
        assetName: row.asset_name,
        requester: { username: row.requester_username, displayName: row.requester_display_name },
        unitId: row.unit_id,
        unitName: row.unit_name,
        purpose: row.purpose,
        startAt: row.start_at,
        endAt: row.end_at,
        status: row.status,
        createdAt: row.created_at,
      })),
    });
  };
}

// Body errors from the bounded JSON parser: oversize 413, malformed 400. Answers before the generic 500 so a bad
// body is never reported as a server fault. A function, not an arrow: Express only treats 4-argument ones as
// error handlers.
export function bodyErrors(error, request, response, next) {
  if (!error) return next();
  if (error.status === 413) {
    return response.status(413).set('Cache-Control', 'no-store')
      .json({ error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' } });
  }
  if (error.status >= 400 && error.status < 500) return invalid(response);
  return next(error);
}

export function createApp(db, { pagesDir = defaultPagesDir, nodeEnv = process.env.NODE_ENV } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // The private shell sits beside the public pages directory; resolve() keeps a relative pagesDir off the CWD.
  const adminShellPath = join(resolve(pagesDir), '..', 'private', ADMIN_SHELL);

  app.get('/api/health', (request, response) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      response.json({ status: 'ok', database: 'ok' });
    } catch {
      response.status(503).json({ status: 'error', database: 'error' });
    }
  });

  const auth = createAuthRouter(db, { secureCookie: nodeEnv === 'production' });
  app.use('/api/auth', auth.router);

  const { requireRole, requireAuthentication, MESSAGES } = createRoleGuards({ resolveSession: auth.resolveSession });

  // Session-dependent entry points stay uncacheable and precede the static placeholder.
  app.get(['/', '/index.html'], (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.redirect(302, auth.resolveSession(request) ? '/dashboard.html' : '/login.html');
  });

  // Read-only account summary; public fields only, deterministic order (SPEC §4).
  // Mounted on GET only: other methods fall through to the standard 404 and leak nothing.
  app.get('/api/admin/users', requireRole(denyJson, 'SUPER_ADMIN'), (request, response) => {
    const users = db.prepare(
      'SELECT username, display_name, role, unit_id, is_active FROM users ORDER BY username',
    ).all();
    response.set('Cache-Control', 'no-store');
    response.json({
      users: users.map((user) => ({
        username: user.username,
        displayName: user.display_name,
        role: user.role,
        unitId: user.unit_id,
        isActive: user.is_active === 1,
      })),
    });
  });

  // US-03. Only GET is mounted on the audit log, so every write method falls through to the standard 404.
  app.patch('/api/admin/users/:username/role', requireRole(denyJson, 'SUPER_ADMIN'), patchRoleRoute(db));
  app.get('/api/admin/audit', requireRole(denyJson, 'SUPER_ADMIN'), auditRoute(db));

  // US-04. POST creates the asset; only GET is mounted on the reference lists, so every write method
  // falls through to the standard 404.
  app.post('/api/assets', requireRole(denyJson, ...ASSET_CREATORS), createAssetRoute(db));
  app.get('/api/reference/units', requireRole(denyJson, ...ASSET_CREATORS), referenceRoute(db, 'units'));
  app.get('/api/reference/rooms', requireRole(denyJson, ...ASSET_CREATORS), referenceRoute(db, 'rooms'));
  app.get('/api/reference/users', requireRole(denyJson, ...ASSET_CREATORS), referenceRoute(db, 'users'));

  // US-05. PATCH changes an asset's status or location; only PATCH is mounted on these paths, so every
  // other method falls through to the standard 404.
  app.patch('/api/assets/:id/status', requireRole(denyJson, ...ASSET_CREATORS), patchAssetStatusRoute(db));
  app.patch('/api/assets/:id/location', requireRole(denyJson, ...ASSET_CREATORS), patchAssetLocationRoute(db));

  // US-06. POST/PATCH are staff/supervisor only; GET is any logged-in role (SPEC-US-06 §3, DECISION C).
  // Only the mounted methods exist on these paths, so every other method falls through to the standard 404.
  app.post('/api/rooms', requireRole(denyJson, ...ASSET_CREATORS), createRoomRoute(db));
  app.patch('/api/rooms/:id', requireRole(denyJson, ...ASSET_CREATORS), patchRoomRoute(db));
  app.get('/api/rooms', requireAuthentication(), listRoomsRoute(db));
  app.get('/api/rooms/:id', requireAuthentication(), getRoomRoute(db));

  // US-07. GET search is any logged-in role (SPEC-US-07 decision C); only GET is mounted on this
  // path, so every other method falls through to the standard 404.
  app.get('/api/assets/available', requireAuthentication(), availableAssetsRoute(db));

  // US-08. POST submits one borrowing request and GET lists the borrower's own submissions; both are
  // UNIT_PEMINJAM only (SPEC-US-08 decision B). Only the mounted methods exist on these paths, so
  // every other method falls through to the standard 404.
  app.post('/api/loans', requireRole(denyJson, 'UNIT_PEMINJAM'), createLoanRoute(db));
  app.get('/api/loans/mine', requireRole(denyJson, 'UNIT_PEMINJAM'), listMyLoansRoute(db));

  // US-09. The pending queue and the decision are for the asset's responsible officer only
  // (SPEC-US-09 decision A): the role guard admits STAFF_LAPANGAN/SUPERVISOR_SARPRAS, ownership
  // of every asset on the loan is checked in the handler.
  app.get('/api/loans/pending', requireRole(denyJson, ...DECIDERS), listPendingLoansRoute(db));
  app.post('/api/loans/:loanId/decision', requireRole(denyJson, ...DECIDERS), decideLoanRoute(db));

  // Must stay before express.static so the admin shell is never served to a non-admin.
  const adminPage = requireRole((response, status, code) => {
    response.set('Cache-Control', 'no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    if (status === 401) return response.redirect(302, '/login.html');
    // A simple Indonesian page linking back; no admin shell, no data, no inline script.
    return response.status(403).type('text/html')
      .send('<!doctype html><html lang="id"><head><meta charset="utf-8">'
        + '<meta name="viewport" content="width=device-width, initial-scale=1">'
        + '<title>Akses ditolak — CampusAsset</title>'
        + '<link rel="stylesheet" href="/styles.css"></head><body>'
        + '<main class="app-main"><p class="brand">CampusAsset</p><h1>Akses ditolak</h1>'
        + `<p>${MESSAGES[code]}</p>`
        + '<p><a href="/dashboard.html">Kembali ke dashboard</a></p>'
        + '</main></body></html>');
  }, 'SUPER_ADMIN');
  // The shell lives outside pagesDir (../private), so express.static can never reach it through a short name,
  // alternate data stream, trailing suffix or other filesystem alias. Only this guarded route serves it.
  app.use((request, response, next) => {
    // Only GET/HEAD are page requests; other methods fall through to the standard 404.
    const pageMethod = request.method === 'GET' || request.method === 'HEAD';
    if (!pageMethod || !isAdminShellPath(request.path)) return next();
    return adminPage(request, response, (error) => {
      if (error) return next(error);
      response.set('Cache-Control', 'no-store');
      response.set('X-Content-Type-Options', 'nosniff');
      // A fixed path, never derived from the URL; sendFile's callback form never also emits an error.
      return response.sendFile(adminShellPath, { dotfiles: 'deny' }, (sendError) => {
        if (sendError) next(sendError);
      });
    });
  });

  app.use(express.static(pagesDir));

  // A malformed or oversize body stays a 4xx answer, never the generic 500 below.
  app.use(bodyErrors);

  app.use(notFound);

  // No stack traces or database details in the response or normal logs.
  app.use((error, request, response, next) => {
    console.error(`Request failed: ${error.name}`);
    response.status(500).type('text/plain').send('Internal server error');
  });

  return app;
}
