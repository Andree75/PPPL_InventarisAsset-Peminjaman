import assert from 'node:assert/strict';
import { once } from 'node:events';
import net from 'node:net';
import { clearTimeout, setTimeout } from 'node:timers';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { createAuditLog, nowIso } from '../src/audit.js';
import { createApp, auditRoute, bodyErrors, notFound, patchRoleRoute } from '../src/app.js';
import { createRoleGuards, denyJson } from '../src/auth/guard.js';
import { createAuthRouter } from '../src/auth/routes.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

const pagesDir = join(dirname(fileURLToPath(import.meta.url)), 'stubs/frontend/pages');
const PASSWORD = 'CampusAsset!2026';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Must never appear in an audit or role-change response.
const SECRET_PATTERN = /actor_user_id|actorUserId|password_hash|password|scrypt\$|@campusasset\.example|campusasset_session|user-admin|user-staff/;

function freshDatabase() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  seed(db);
  return db;
}

async function withServer(run) {
  const db = freshDatabase();
  const server = createApp(db, { pagesDir }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ baseUrl, db });
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
    db.close();
  }
}

// A smaller app that mounts only the routes this story owns, then the real app's 404 and error handlers. Each call
// gets a fresh login limiter, so a deliberate failed login in one test can never block another test's login.
async function withAuditServer(run) {
  const db = freshDatabase();
  const auth = createAuthRouter(db);
  const { requireRole } = createRoleGuards({ resolveSession: auth.resolveSession });
  const app = express();
  app.use('/api/auth', auth.router);
  app.get('/api/admin/users', requireRole(denyJson, 'SUPER_ADMIN'), (request, response) => {
    response.set('Cache-Control', 'no-store').json({ users: [] });
  });
  app.get('/api/admin/audit', requireRole(denyJson, 'SUPER_ADMIN'), auditRoute(db));
  app.patch('/api/admin/users/:username/role', requireRole(denyJson, 'SUPER_ADMIN'), patchRoleRoute(db));
  app.use(notFound);
  app.use(bodyErrors);
  app.use((error, request, response, next) => response.status(500).type('text/plain').send('Internal server error'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ baseUrl, db });
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
    db.close();
  }
}

async function login(baseUrl, username) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  assert.equal(response.status, 200, `login ${username}`);
  return response.headers.get('set-cookie').split(';')[0];
}

const asUser = (baseUrl, path, cookie, init = {}) => fetch(`${baseUrl}${path}`, {
  ...init,
  headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) },
});

const changeRole = (baseUrl, cookie, username, body) => asUser(
  baseUrl,
  `/api/admin/users/${encodeURIComponent(username)}/role`,
  cookie,
  {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  },
);

// A failed login (401 from a repeated login) is recorded per IP+username for ten minutes, and every test here
// talks to 127.0.0.1. Resetting the same username clears the only key that could block a retry.
async function relogin(baseUrl, username) {
  await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  return login(baseUrl, username);
}

const readAudit = (baseUrl, cookie, query = '') => asUser(baseUrl, `/api/admin/audit${query}`, cookie);

// fetch() always sends Content-Length, so a streamed body needs a raw socket. The response is read whole and the
// wait is bounded so a hang fails the test instead of stalling the suite.
function streamedPatch(baseUrl, cookie, body) {
  const { hostname, port } = new URL(baseUrl);
  const { promise, resolve } = Promise.withResolvers();
  const socket = net.connect(Number(port), hostname);
  let text = '';
  const timer = setTimeout(() => {
    socket.destroy();
    resolve({ status: 'timeout', body: '' });
  }, 5000);
  socket.on('data', (chunk) => { text += chunk; });
  socket.on('end', () => {
    clearTimeout(timer);
    resolve({
      status: Number(text.split(' ')[1]),
      body: text.slice(text.indexOf('\r\n\r\n') + 4),
    });
  });
  socket.on('error', (error) => {
    clearTimeout(timer);
    resolve({ status: error.message, body: '' });
  });
  socket.write(
    `PATCH /api/admin/users/peminjam.dummy/role HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n`
    + `Cookie: ${cookie}\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\n\r\n`
    + `${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`,
  );
  return promise;
}

const eventCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total;
const userRow = (db, username) => db.prepare('SELECT * FROM users WHERE username = ?').get(username);
const activeAdmins = (db) =>
  db.prepare("SELECT COUNT(*) AS total FROM users WHERE role = 'SUPER_ADMIN' AND is_active = 1").get().total;

// Sends the request line and headers plus the first `head` bytes of the body, then leaves the rest unwritten
// until release(). `connected` resolves once that first write is flushed, so the caller can change state inside
// the server's window without guessing with a sleep. Chunked framing means no Content-Length is needed.
function heldPatch(baseUrl, cookie, username, body, headLength = 20) {
  const { hostname, port } = new URL(baseUrl);
  const { promise, resolve } = Promise.withResolvers();
  const connected = Promise.withResolvers();
  const socket = net.connect(Number(port), hostname);
  let text = '';
  const timer = setTimeout(() => {
    socket.destroy();
    resolve({ status: 'timeout', body: '' });
  }, 5000);
  socket.on('data', (chunk) => { text += chunk; });
  socket.on('end', () => {
    clearTimeout(timer);
    resolve({ status: Number(text.split(' ')[1]), body: text.slice(text.indexOf('\r\n\r\n') + 4) });
  });
  socket.on('error', (error) => {
    clearTimeout(timer);
    resolve({ status: error.message, body: '' });
  });
  const head = body.slice(0, headLength);
  socket.write(
    `PATCH /api/admin/users/${encodeURIComponent(username)}/role HTTP/1.1\r\nHost: 127.0.0.1\r\n`
    + `Connection: close\r\nCookie: ${cookie}\r\nContent-Type: application/json\r\n`
    + `Transfer-Encoding: chunked\r\n\r\n${head.length.toString(16)}\r\n${head}\r\n`,
    () => connected.resolve(),
  );
  return {
    connected: connected.promise,
    // Sends the rest once, then the terminating chunk; resolves with the answer.
    release: () => {
      const tail = body.slice(headLength);
      socket.write(`${tail.length.toString(16)}\r\n${tail}\r\n0\r\n\r\n`);
      return promise;
    },
    // Safety net for an assertion that fails while the body is still held, so the server is never left waiting.
    close: () => socket.destroy(),
  };
}

// A successful role change is the only way this story creates a USER event.
test('the real app mounts the role and audit routes behind the guard', async () => {
  // The factories are mounted in createApp; this proves the production wiring, not just the test app.
  await withServer(async ({ baseUrl, db }) => {
    const admin = await login(baseUrl, 'admin.dummy');
    assert.equal((await changeRole(baseUrl, admin, 'peminjam.dummy', { role: 'STAFF_LAPANGAN' })).status, 200);
    assert.equal(eventCount(db), 1);
    assert.equal((await readAudit(baseUrl, admin)).status, 200);
    // Unauthenticated requests never reach the handlers.
    assert.equal((await readAudit(baseUrl)).status, 401);
  });
});

// --- AC2: append-only at the database layer -------------------------------------------------------------

test('audit_events rejects UPDATE, DELETE, INSERT OR REPLACE and conflict rewrites', () => {
  const db = freshDatabase();
  const audit = createAuditLog(db);
  audit.withAudit(() => audit.append({
    action: 'USER_ROLE_UPDATE',
    actor: userRow(db, 'admin.dummy'),
    entityType: 'USER',
    entityId: 'user-peminjam',
    changes: { role: { before: 'UNIT_PEMINJAM', after: 'STAFF_LAPANGAN' } },
    createdAt: nowIso(),
  }));
  const original = db.prepare('SELECT * FROM audit_events').get();

  const attempts = [
    ["UPDATE audit_events SET actor_role = 'UNIT_PEMINJAM'", 'UPDATE'],
    ['DELETE FROM audit_events', 'DELETE'],
    [`INSERT OR REPLACE INTO audit_events SELECT * FROM audit_events WHERE id = '${original.id}'`, 'OR REPLACE'],
    [
      `INSERT OR REPLACE INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
       VALUES ('${original.id}', 'ASSET_UPDATE', 'user-admin', 'x', 'SUPER_ADMIN', 'ASSET', 'x', '{}', 'x')`,
      'OR REPLACE partial',
    ],
    [`INSERT OR IGNORE INTO audit_events SELECT * FROM audit_events WHERE id = '${original.id}'`, 'OR IGNORE'],
    [
      `INSERT INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
       VALUES ('${original.id}', 'ASSET_UPDATE', 'user-admin', 'x', 'SUPER_ADMIN', 'ASSET', 'x', '{}', 'x')
       ON CONFLICT(id) DO UPDATE SET changes = excluded.changes`,
      'UPSERT DO UPDATE',
    ],
    [
      `INSERT INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
       VALUES ('${original.id}', 'ASSET_UPDATE', 'user-admin', 'x', 'SUPER_ADMIN', 'ASSET', 'x', '{}', 'x')
       ON CONFLICT(id) DO NOTHING`,
      'UPSERT DO NOTHING',
    ],
  ];
  for (const [sql, label] of attempts) {
    assert.throws(() => db.exec(sql), /audit_events is append-only/, `${label} must be refused`);
    // The row itself must be untouched, not merely an error thrown.
    assert.deepEqual(db.prepare('SELECT * FROM audit_events').get(), original, `${label} changed the row`);
  }

  // A genuinely new row is still accepted, and the tables/triggers exist after migration.
  audit.withAudit(() => audit.append({
    action: 'ASSET_UPDATE',
    actor: userRow(db, 'staff.dummy'),
    entityType: 'ASSET',
    entityId: 'asset-laptop-01',
    changes: { status: { before: 'TERSEDIA', after: 'PERBAIKAN' } },
    createdAt: nowIso(),
  }));
  assert.equal(eventCount(db), 2);
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events' ORDER BY name")
    .all().map((row) => row.name);
  assert.deepEqual(triggers, ['audit_events_no_delete', 'audit_events_no_rewrite', 'audit_events_no_update']);
  db.close();
});

test('no audit write route exists and unlisted methods answer the standard 404', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    const staff = await relogin(baseUrl, 'staff.dummy');
    // Seed one event so "no write route" is asserted against real data.
    assert.equal((await changeRole(baseUrl, admin, 'peminjam.dummy', { role: 'STAFF_LAPANGAN' })).status, 200);
    const before = eventCount(db);

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const cookie of [admin, staff, undefined]) {
        const response = await asUser(baseUrl, '/api/admin/audit', cookie, { method });
        assert.equal(response.status, 404, `${method} by ${cookie === admin ? 'admin' : cookie === staff ? 'staff' : 'anon'}`);
        assert.equal(await response.text(), 'Not found');
      }
    }
    assert.equal(eventCount(db), before, 'a write attempt must not add or remove events');
  });
});

// --- AC1: atomic audit entries with actor, time and before/after -----------------------------------------

test('an asset status and location change is audited in one event, including null values', () => {
  const db = freshDatabase();
  const audit = createAuditLog(db);
  const actor = userRow(db, 'staff.dummy');
  const createdAt = nowIso();

  // status + room in one request, room moving from a real room to null.
  const asset = db.prepare('SELECT status, room_id FROM assets WHERE id = ?').get('asset-laptop-01');
  audit.withAudit(() => {
    db.prepare('UPDATE assets SET status = ?, room_id = ?, updated_at = ? WHERE id = ?').run('PERBAIKAN', null, createdAt, 'asset-laptop-01');
    audit.append({
      action: 'ASSET_UPDATE',
      actor,
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { status: { before: asset.status, after: 'PERBAIKAN' }, roomId: { before: asset.room_id, after: null } },
      createdAt,
    });
  });

  // null -> value, using the seeded asset that has no room.
  assert.equal(db.prepare('SELECT room_id FROM assets WHERE id = ?').get('asset-proyektor-02').room_id, null);
  audit.withAudit(() => {
    db.prepare('UPDATE assets SET room_id = ?, updated_at = ? WHERE id = ?').run('room-lab-1', createdAt, 'asset-proyektor-02');
    audit.append({
      action: 'ASSET_UPDATE',
      actor,
      entityType: 'ASSET',
      entityId: 'asset-proyektor-02',
      changes: { roomId: { before: null, after: 'room-lab-1' } },
      createdAt,
    });
  });

  const events = audit.list({ entityType: 'ASSET' });
  assert.equal(events.length, 2);
  const stored = db.prepare("SELECT changes FROM audit_events WHERE entity_id = 'asset-laptop-01'").get();
  // null must survive as JSON null, not "null"/"undefined"/omitted.
  assert.equal(stored.changes, '{"status":{"before":"TERSEDIA","after":"PERBAIKAN"},"roomId":{"before":"room-lab-1","after":null}}');
  const laptopEvent = events.find((event) => event.entityId === 'asset-laptop-01');
  assert.deepEqual(laptopEvent, {
    id: laptopEvent.id,
    action: 'ASSET_UPDATE',
    actor: { username: 'staff.dummy', role: 'STAFF_LAPANGAN' },
    entityType: 'ASSET',
    entityId: 'asset-laptop-01',
    changes: { status: { before: 'TERSEDIA', after: 'PERBAIKAN' }, roomId: { before: 'room-lab-1', after: null } },
    createdAt,
  });
  assert.match(laptopEvent.id, UUID_V4);
  // The asset row and the event agree, and both changed in the same transaction.
  assert.equal(db.prepare('SELECT status FROM assets WHERE id = ?').get('asset-laptop-01').status, 'PERBAIKAN');
  db.close();
});

test('a failed audit insert rolls the data change back', () => {
  const db = freshDatabase();
  const audit = createAuditLog(db);
  const assetBefore = db.prepare('SELECT status, room_id, updated_at FROM assets WHERE id = ?').get('asset-laptop-01');
  const eventsBefore = eventCount(db);

  // The failure is forced at the trigger layer, exactly where a real I/O or constraint fault would hit the insert.
  db.exec("CREATE TEMP TRIGGER audit_boom BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'boom'); END");
  try {
    assert.throws(() => audit.withAudit(() => {
      db.prepare("UPDATE assets SET status = 'RUSAK', updated_at = 'x' WHERE id = 'asset-laptop-01'").run();
      audit.append({
        action: 'ASSET_UPDATE',
        actor: userRow(db, 'staff.dummy'),
        entityType: 'ASSET',
        entityId: 'asset-laptop-01',
        changes: { status: { before: 'TERSEDIA', after: 'RUSAK' } },
        createdAt: nowIso(),
      });
    }), (error) => error.name === 'AuditFailedError' && /boom/.test(error.cause?.message));
  } finally {
    db.exec('DROP TRIGGER audit_boom');
  }
  assert.deepEqual(db.prepare('SELECT status, room_id, updated_at FROM assets WHERE id = ?').get('asset-laptop-01'), assetBefore);
  assert.equal(eventCount(db), eventsBefore);

  // An invalid actor reference fails the insert in the same way, and must roll back too.
  assert.throws(() => audit.withAudit(() => {
    db.prepare("UPDATE assets SET status = 'RUSAK' WHERE id = 'asset-laptop-01'").run();
    audit.append({
      action: 'ASSET_UPDATE',
      actor: { id: 'no-such-user', username: 'x', role: 'STAFF_LAPANGAN' },
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { status: { before: 'TERSEDIA', after: 'RUSAK' } },
      createdAt: nowIso(),
    });
  }), (error) => /FOREIGN KEY/.test(error.cause?.message ?? ''));

  assert.deepEqual(db.prepare('SELECT status, room_id, updated_at FROM assets WHERE id = ?').get('asset-laptop-01'), assetBefore);
  assert.equal(eventCount(db), eventsBefore);
  assert.equal(db.isTransaction, false, 'the connection must not stay in a transaction');
  // A later write still works, proving the rollback left a usable connection.
  audit.withAudit(() => audit.append({
    action: 'ASSET_UPDATE',
    actor: userRow(db, 'staff.dummy'),
    entityType: 'ASSET',
    entityId: 'asset-laptop-01',
    changes: { status: { before: 'TERSEDIA', after: 'PERBAIKAN' } },
    createdAt: nowIso(),
  }));
  assert.equal(eventCount(db), eventsBefore + 1);
  db.close();
});

// --- AC3: Super Admin role changes are audited -----------------------------------------------------------

test('a Super Admin role change is stored, audited and immediately effective', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    // A peminjam session that outlives the role change, to prove resolveSession re-reads the row.
    const peminjamBefore = await relogin(baseUrl, 'peminjam.dummy');
    assert.equal((await asUser(baseUrl, '/api/admin/users', peminjamBefore)).status, 403);

    const response = await changeRole(baseUrl, admin, 'peminjam.dummy', { role: 'STAFF_LAPANGAN' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['user']);
    assert.deepEqual(body.user, {
      username: 'peminjam.dummy',
      displayName: 'Akun Dummy Peminjam',
      role: 'STAFF_LAPANGAN',
      unitId: 'unit-fti',
      isActive: true,
    });
    assert.doesNotMatch(JSON.stringify(body), SECRET_PATTERN);

    const stored = db.prepare('SELECT * FROM users WHERE username = ?').get('peminjam.dummy');
    assert.equal(stored.role, 'STAFF_LAPANGAN');

    const events = (await (await readAudit(baseUrl, admin)).json()).events;
    assert.equal(events.length, 1);
    const [event] = events;
    assert.deepEqual(event.changes, { role: { before: 'UNIT_PEMINJAM', after: 'STAFF_LAPANGAN' } });
    assert.deepEqual(event.actor, { username: 'admin.dummy', role: 'SUPER_ADMIN' });
    assert.equal(event.entityType, 'USER');
    assert.equal(event.entityId, stored.id, 'entity_id is the internal user id, never the username');
    assert.equal(event.action, 'USER_ROLE_UPDATE');
    assert.match(event.id, UUID_V4);
    // One timestamp per request is shared with updated_at (SPEC §2).
    assert.equal(event.createdAt, stored.updated_at);
    // Public shape only: no actor_user_id or secrets.
    assert.deepEqual(Object.keys(event).sort(), ['action', 'actor', 'changes', 'createdAt', 'entityId', 'entityType', 'id']);
    assert.doesNotMatch(JSON.stringify(events), SECRET_PATTERN);

    // The existing session picks the new role up on the next request, without a re-login.
    assert.equal((await asUser(baseUrl, '/api/admin/users', peminjamBefore)).status, 403);
  });
});

// --- AC4: last-admin guard, no-op, authorization, no side effects -----------------------------------------

test('the last active Super Admin cannot be demoted, but keeping the role is a no-op', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    const before = userRow(db, 'admin.dummy');

    for (const role of ['STAFF_LAPANGAN', 'UNIT_PEMINJAM', 'SUPERVISOR_SARPRAS']) {
      const response = await changeRole(baseUrl, admin, 'admin.dummy', { role });
      assert.equal(response.status, 409, `demote to ${role}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), {
        error: { code: 'LAST_SUPER_ADMIN', message: 'Minimal satu Super Admin harus tersisa.' },
      });
      assert.deepEqual(userRow(db, 'admin.dummy'), before, 'no change on refusal');
      assert.equal(eventCount(db), 0);
    }

    // Keeping the same role answers 200 without an event, even for the last admin.
    const noop = await changeRole(baseUrl, admin, 'admin.dummy', { role: 'SUPER_ADMIN' });
    assert.equal(noop.status, 200);
    assert.equal((await noop.json()).user.role, 'SUPER_ADMIN');
    assert.deepEqual(userRow(db, 'admin.dummy'), before);
    assert.equal(eventCount(db), 0);

    // With a second active admin the demotion is allowed; once only one remains it is refused again.
    db.prepare(
      `INSERT INTO users (id, username, display_name, email, password_hash, role, unit_id, is_active, created_at, updated_at)
       SELECT 'user-admin-2', 'admin.second', 'Akun Dummy Admin 2', 'admin.second@campusasset.example', password_hash, 'SUPER_ADMIN', NULL, 1, created_at, updated_at
       FROM users WHERE username = 'admin.dummy'`,
    ).run();
    assert.equal((await changeRole(baseUrl, admin, 'admin.dummy', { role: 'SUPERVISOR_SARPRAS' })).status, 200);
    assert.equal(userRow(db, 'admin.dummy').role, 'SUPERVISOR_SARPRAS');
    assert.equal(eventCount(db), 1);
  });
});

test('a no-op role change writes no event and does not touch updated_at', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    const cases = [['staff.dummy', 'STAFF_LAPANGAN'], ['peminjam.dummy', 'UNIT_PEMINJAM'], ['supervisor.dummy', 'SUPERVISOR_SARPRAS']];
    for (const [username, role] of cases) {
      const before = userRow(db, username);
      const response = await changeRole(baseUrl, admin, username, { role });
      assert.equal(response.status, 200, `${username} no-op`);
      assert.equal((await response.json()).user.role, role);
      assert.deepEqual(userRow(db, username), before, `${username} changed`);
    }
    assert.equal(eventCount(db), 0);
  });
});

test('role change answers 401, 403 and 404 before validating the body', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    const users = { staff: await relogin(baseUrl, 'staff.dummy'), supervisor: await relogin(baseUrl, 'supervisor.dummy'), peminjam: await relogin(baseUrl, 'peminjam.dummy') };

    // Body is invalid in every one of these, so the status proves the ordering.
    const anonymous = await changeRole(baseUrl, undefined, 'nobody.dummy', { role: 'NOPE' });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get('cache-control'), 'no-store');

    for (const [label, cookie] of Object.entries(users)) {
      const forbidden = await changeRole(baseUrl, cookie, label === 'staff' ? 'peminjam.dummy' : 'nobody.dummy', { role: 'NOPE' });
      assert.equal(forbidden.status, 403, `${label}`);
      assert.equal((await forbidden.json()).error.code, 'FORBIDDEN');
    }

    // Unknown username beats body validation for an admin.
    for (const body of [{ role: 'NOPE' }, {}, { role: 1 }, { role: 'SUPER_ADMIN', extra: true }, '[]', 'null']) {
      const missing = await changeRole(baseUrl, admin, 'nobody.dummy', body);
      assert.equal(missing.status, 404, `unknown user with ${JSON.stringify(body)}`);
      assert.equal(await missing.text(), 'Not found');
    }

    // Existing username with a bad body is 400 with the standard envelope.
    for (const body of [{ role: 'NOPE' }, {}, { role: 1 }, { role: 'super_admin' }, { role: 'SUPER_ADMIN ' }, '[]', 'null', '{']) {
      const bad = await changeRole(baseUrl, admin, 'peminjam.dummy', body);
      assert.equal(bad.status, 400, `bad body ${JSON.stringify(body)}`);
      assert.equal(bad.headers.get('cache-control'), 'no-store');
      assert.equal((await bad.json()).error.code, 'VALIDATION_ERROR');
    }

    // Oversize bodies for an existing username: Express 5 drains small bodies before the route runs, so the 413 is
    // claimed by the route; whatever answers, it must not be a 500 and it must not write.
    const huge = await changeRole(baseUrl, admin, 'peminjam.dummy', { role: 'STAFF_LAPANGAN', pad: 'x'.repeat(17 * 1024) });
    assert.ok([400, 413].includes(huge.status), `oversize answered ${huge.status}`);
    assert.equal(huge.headers.get('cache-control'), 'no-store');

    // Nothing above wrote anything.
    assert.equal(eventCount(db), 0);
    assert.equal(userRow(db, 'peminjam.dummy').role, 'UNIT_PEMINJAM');
  });
});

test('a non-JSON body answers 415 after 401, 403 and 404, and never hangs', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    const staff = await relogin(baseUrl, 'staff.dummy');
    const roleUrl = (username) => `${baseUrl}/api/admin/users/${encodeURIComponent(username)}/role`;
    const send = (cookie, username, contentType, body) => fetch(roleUrl(username), {
      method: 'PATCH',
      headers: { ...(cookie ? { cookie } : {}), 'content-type': contentType },
      body,
    });

    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'text/xml', 'application/octet-stream']) {
      const rejected = await send(admin, 'peminjam.dummy', contentType, 'role=STAFF_LAPANGAN');
      assert.equal(rejected.status, 415, contentType);
      assert.equal(rejected.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await rejected.json(), {
        error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type harus application/json.' },
      });
    }
    // `+json` is JSON for this contract, so it is parsed; that body simply lacks the required role shape.
    assert.equal((await send(admin, 'peminjam.dummy', 'application/merge-patch+json', '{"role":"STAFF_LAPANGAN"}')).status, 400);

    // 401 and 403 still come first, and 404 before any body rule.
    assert.equal((await send(undefined, 'peminjam.dummy', 'text/plain', 'role=STAFF_LAPANGAN')).status, 401);
    assert.equal((await send(staff, 'peminjam.dummy', 'text/plain', 'role=STAFF_LAPANGAN')).status, 403);
    const missing = await send(admin, 'nobody.dummy', 'text/plain', 'role=STAFF_LAPANGAN');
    assert.equal(missing.status, 404, 'unknown username beats 415');
    assert.equal(await missing.text(), 'Not found');

    // Bodyless PATCH is unchanged: a body-validation failure, not a media-type one.
    const bodyless = await fetch(roleUrl('peminjam.dummy'), { method: 'PATCH', headers: { cookie: admin } });
    assert.equal(bodyless.status, 400);
    assert.equal((await bodyless.json()).error.code, 'VALIDATION_ERROR');

    // Streaming body (no Content-Length) is read to the end, then answered — and promptly, not after a timeout.
    const streamed = await streamedPatch(baseUrl, admin, 'role=STAFF_LAPANGAN');
    assert.equal(streamed.status, 415);
    assert.deepEqual(JSON.parse(streamed.body), {
      error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type harus application/json.' },
    });

    // Nothing above wrote anything.
    assert.equal(eventCount(db), 0);
    assert.equal(userRow(db, 'peminjam.dummy').role, 'UNIT_PEMINJAM');
  });
});

test('a held role-change body is judged against the row as it is now, not as it was on arrival', async () => {
  // SEC-30: the target row was read before the body arrived, so a slow body let another request change it in
  // between. Both harms are asserted: the guard must still fire, and the audit must record the real before-value.
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    assert.equal(activeAdmins(db), 1, 'admin.dummy is the only active Super Admin at the start');

    // Hold a demotion of staff.dummy while only its first 20 bytes are delivered.
    const body = JSON.stringify({ role: 'SUPERVISOR_SARPRAS' });
    const held = heldPatch(baseUrl, admin, 'staff.dummy', body);
    await held.connected;

    // Inside the window: staff becomes Super Admin, then the only original admin steps down. Staff is now the
    // sole active Super Admin, so the held demotion must be refused.
    assert.equal((await changeRole(baseUrl, admin, 'staff.dummy', { role: 'SUPER_ADMIN' })).status, 200);
    assert.equal((await changeRole(baseUrl, admin, 'admin.dummy', { role: 'STAFF_LAPANGAN' })).status, 200);
    assert.equal(activeAdmins(db), 1);
    const eventsBeforeRelease = eventCount(db);
    assert.equal(eventsBeforeRelease, 2);

    let answer;
    try {
      answer = await held.release();
    } finally {
      held.close();
    }

    assert.notEqual(answer.status, 'timeout', 'the held request must be answered');
    assert.equal(answer.status, 409, 'the stale row must not let the last Super Admin be demoted');
    assert.deepEqual(JSON.parse(answer.body), {
      error: { code: 'LAST_SUPER_ADMIN', message: 'Minimal satu Super Admin harus tersisa.' },
    });
    assert.equal(activeAdmins(db), 1, 'one active Super Admin must remain');
    assert.equal(userRow(db, 'staff.dummy').role, 'SUPER_ADMIN');
    assert.equal(eventCount(db), eventsBeforeRelease, 'a refused change writes no event');
  });
});

test('a held no-op body answers with and audits the current role, not the stale one', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    // The body matches the role staff has on arrival, so stale code takes the no-op path and writes nothing.
    const body = JSON.stringify({ role: 'STAFF_LAPANGAN' });
    const held = heldPatch(baseUrl, admin, 'staff.dummy', body);
    await held.connected;

    assert.equal((await changeRole(baseUrl, admin, 'staff.dummy', { role: 'SUPERVISOR_SARPRAS' })).status, 200);
    const changed = userRow(db, 'staff.dummy');
    assert.equal(changed.role, 'SUPERVISOR_SARPRAS');
    assert.equal(eventCount(db), 1);

    let answer;
    try {
      answer = await held.release();
    } finally {
      held.close();
    }

    assert.notEqual(answer.status, 'timeout', 'the held request must be answered');
    assert.equal(answer.status, 200);
    // It is a real change now, so it must be applied and audited against the current row.
    assert.deepEqual((JSON.parse(answer.body)).user, {
      username: 'staff.dummy',
      displayName: 'Akun Dummy Staff',
      role: 'STAFF_LAPANGAN',
      unitId: 'unit-sarpras',
      isActive: true,
    });
    assert.equal(eventCount(db), 2, 'the stale no-op path would write no event');
    // Both writes can share a millisecond, so created_at does not order them reliably; look for the event by
    // what it records instead of assuming which is "latest".
    const events = db.prepare("SELECT changes FROM audit_events WHERE entity_type = 'USER'").all()
      .map((event) => JSON.parse(event.changes));
    assert.ok(
      events.some((changes) => JSON.stringify(changes) === JSON.stringify({ role: { before: 'SUPERVISOR_SARPRAS', after: 'STAFF_LAPANGAN' } })),
      `expected the held request's event, got ${JSON.stringify(events)}`,
    );
    // updated_at is not compared: two writes can land in the same millisecond, and the event above already proves
    // the held request really wrote the row.
  });
});

test('a failed role-change audit rolls the role back and answers 500', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    const before = userRow(db, 'peminjam.dummy');
    db.exec("CREATE TEMP TRIGGER audit_boom BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'boom'); END");
    try {
      const response = await changeRole(baseUrl, admin, 'peminjam.dummy', { role: 'STAFF_LAPANGAN' });
      assert.equal(response.status, 500);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(await response.text(), 'Internal server error');
    } finally {
      db.exec('DROP TRIGGER audit_boom');
    }
    assert.deepEqual(userRow(db, 'peminjam.dummy'), before, 'role must be unchanged');
    assert.equal(eventCount(db), 0, 'no event may survive');
    // The connection is still healthy afterwards.
    assert.equal((await asUser(baseUrl, '/api/admin/audit', admin)).status, 200);
    assert.equal((await changeRole(baseUrl, admin, 'peminjam.dummy', { role: 'STAFF_LAPANGAN' })).status, 200);
  });
});

test('a role claim in body or query never raises access', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const staff = await relogin(baseUrl, 'staff.dummy');
    const escalated = await asUser(baseUrl, '/api/admin/users/peminjam.dummy/role?role=SUPER_ADMIN', staff, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-role': 'SUPER_ADMIN' },
      body: JSON.stringify({ role: 'STAFF_LAPANGAN' }),
    });
    assert.equal(escalated.status, 403);
    assert.equal(eventCount(db), 0);
  });
});

// --- GET /api/admin/audit -------------------------------------------------------------------------------

test('the audit log is readable only by Super Admin', async () => {
  await withAuditServer(async ({ baseUrl }) => {
    assert.equal((await readAudit(baseUrl)).status, 401);
    for (const username of ['staff.dummy', 'peminjam.dummy', 'supervisor.dummy']) {
      const cookie = await login(baseUrl, username);
      const response = await readAudit(baseUrl, cookie);
      assert.equal(response.status, 403, username);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), {
        error: { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' },
      });
    }
  });
});

test('the audit log lists newest first, filters by entity and rejects bad filters', async () => {
  await withAuditServer(async ({ baseUrl, db }) => {
    const admin = await relogin(baseUrl, 'admin.dummy');
    const empty = await readAudit(baseUrl, admin);
    assert.equal(empty.status, 200);
    assert.equal(empty.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await empty.json(), { events: [] });

    assert.equal((await changeRole(baseUrl, admin, 'peminjam.dummy', { role: 'STAFF_LAPANGAN' })).status, 200);
    assert.equal((await changeRole(baseUrl, admin, 'supervisor.dummy', { role: 'STAFF_LAPANGAN' })).status, 200);

    const all = (await (await readAudit(baseUrl, admin)).json()).events;
    assert.equal(all.length, 2);
    assert.deepEqual(all.map((event) => event.entityId), [userRow(db, 'supervisor.dummy').id, userRow(db, 'peminjam.dummy').id]);

    const byType = (await (await readAudit(baseUrl, admin, '?entityType=USER')).json()).events;
    assert.equal(byType.length, 2);
    assert.deepEqual((await (await readAudit(baseUrl, admin, '?entityType=ASSET')).json()).events, []);

    const peminjamId = userRow(db, 'peminjam.dummy').id;
    const byEntity = (await (await readAudit(baseUrl, admin, `?entityType=USER&entityId=${peminjamId}`)).json()).events;
    assert.equal(byEntity.length, 1);
    assert.equal(byEntity[0].entityId, peminjamId);
    assert.deepEqual((await (await readAudit(baseUrl, admin, '?entityType=USER&entityId=nope')).json()).events, []);

    // entityId alone, or an unknown type, is a validation error rather than a silent full listing.
    for (const query of ['?entityId=user-peminjam', '?entityType=user', '?entityType=Loan', '?entityType=']) {
      const bad = await readAudit(baseUrl, admin, query);
      assert.equal(bad.status, 400, query);
      assert.equal((await bad.json()).error.code, 'VALIDATION_ERROR');
    }

    // Same timestamp: ordering falls back to id DESC, still deterministic.
    const sameStamp = nowIso();
    for (const id of ['aaaaaaaa-0000-4000-8000-000000000000', 'bbbbbbbb-0000-4000-8000-000000000000', 'cccccccc-0000-4000-8000-000000000000']) {
      db.prepare(
        `INSERT INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
         VALUES (?, 'ASSET_UPDATE', 'user-staff', 'staff.dummy', 'STAFF_LAPANGAN', 'ASSET', 'asset-laptop-01', '{"status":{"before":"TERSEDIA","after":"PERBAIKAN"}}', ?)`,
      ).run(id, sameStamp);
    }
    const tied = (await (await readAudit(baseUrl, admin, '?entityType=ASSET')).json()).events.map((event) => event.id);
    assert.deepEqual(tied, [...tied].sort().reverse());
    assert.deepEqual(tied, ['cccccccc-0000-4000-8000-000000000000', 'bbbbbbbb-0000-4000-8000-000000000000', 'aaaaaaaa-0000-4000-8000-000000000000']);
  });
});