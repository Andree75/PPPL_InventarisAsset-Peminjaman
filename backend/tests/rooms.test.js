import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createAuditLog, nowIso } from '../src/audit.js';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

const pagesDir = join(dirname(fileURLToPath(import.meta.url)), 'stubs/frontend/pages');
const PASSWORD = 'CampusAsset!2026';
// Must never appear in a room response.
const SECRET_PATTERN = /password_hash|password|scrypt\$|@campusasset\.example|campusasset_session/;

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

const VALID_BODY = {
  name: 'Ruang Rapat Baru',
  location: 'Gedung Dummy C',
  capacity: 12,
  responsibleUserId: 'user-staff',
};

const createRoom = (baseUrl, cookie, body) => asUser(baseUrl, '/api/rooms', cookie, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const patchRoom = (baseUrl, cookie, id, body) => asUser(baseUrl, `/api/rooms/${id}`, cookie, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const listRooms = (baseUrl, cookie, query = '') => asUser(baseUrl, `/api/rooms${query}`, cookie);

const getRoom = (baseUrl, cookie, id) => asUser(baseUrl, `/api/rooms/${id}`, cookie);

const eventCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total;
const roomRow = (db, id) => db.prepare('SELECT * FROM rooms WHERE id = ?').get(id);
const roomCodes = (db) => db.prepare('SELECT code FROM rooms ORDER BY code').all().map((row) => row.code);

// --- Migration 005: the audit table is rebuilt, not dropped ----------------------------------------------

test('migration 005 rebuilds the audit table without losing rows or triggers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'campusasset-mig-'));
  try {
    const source = resolve(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
    for (const file of ['001_init.sql', '002_audit_events.sql', '003_audit_asset_create.sql', '004_audit_asset_transition.sql']) {
      copyFileSync(join(source, file), join(dir, file));
    }
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, dir);
    seed(db);
    // One event under the old schema, then apply 005 on top of it.
    const audit = createAuditLog(db);
    const actor = db.prepare('SELECT * FROM users WHERE username = ?').get('admin.dummy');
    audit.withAudit(() => audit.append({
      action: 'ASSET_STATUS_CHANGE',
      actor,
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { status: { before: 'TERSEDIA', after: 'PERBAIKAN' } },
      createdAt: nowIso(),
    }));
    const original = db.prepare('SELECT * FROM audit_events').get();

    copyFileSync(join(source, '005_audit_room_actions.sql'), join(dir, '005_audit_room_actions.sql'));
    migrate(db, dir);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get().total, 5);
    assert.deepEqual(db.prepare('SELECT * FROM audit_events').get(), original, 'the rebuild must keep existing rows');
    const triggers = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events' ORDER BY name",
    ).all().map((row) => row.name);
    assert.deepEqual(triggers, ['audit_events_no_delete', 'audit_events_no_rewrite', 'audit_events_no_update']);
    // The new actions are accepted now, and the old guards still refuse rewrites.
    for (const action of ['ROOM_CREATE', 'ROOM_UPDATE', 'ROOM_DEACTIVATE', 'ROOM_REACTIVATE']) {
      audit.withAudit(() => audit.append({
        action,
        actor,
        entityType: 'ROOM',
        entityId: 'room-lab-1',
        changes: { name: { before: null, after: 'Ruang Dummy Lab 1' } },
        createdAt: nowIso(),
      }));
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total, 5);
    assert.throws(() => db.exec('DELETE FROM audit_events'), /append-only/);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the audit service accepts the ROOM actions and still rejects unknown actions and entity types', () => {
  const db = freshDatabase();
  const audit = createAuditLog(db);
  const actor = db.prepare('SELECT * FROM users WHERE username = ?').get('staff.dummy');
  for (const action of ['ROOM_CREATE', 'ROOM_UPDATE', 'ROOM_DEACTIVATE', 'ROOM_REACTIVATE']) {
    audit.withAudit(() => audit.append({
      action,
      actor,
      entityType: 'ROOM',
      entityId: 'room-lab-1',
      changes: { name: { before: null, after: 'Ruang Dummy Lab 1' } },
      createdAt: nowIso(),
    }));
  }
  assert.equal(eventCount(db), 4);
  assert.throws(
    () => audit.append({
      action: 'ROOM_DELETE',
      actor,
      entityType: 'ROOM',
      entityId: 'room-lab-1',
      changes: { name: { before: 'Ruang Dummy Lab 1', after: null } },
      createdAt: nowIso(),
    }),
    /unknown action ROOM_DELETE/,
  );
  assert.throws(
    () => audit.append({
      action: 'ROOM_CREATE',
      actor,
      entityType: 'BUILDING', // LOAN became a valid entity in US-08 (migration 006)
      entityId: 'room-lab-1',
      changes: { name: { before: null, after: 'Ruang Dummy Lab 1' } },
      createdAt: nowIso(),
    }),
    /unknown entity type BUILDING/,
  );
  // The CHECK constraint itself refuses an unknown action and an unknown entity type.
  assert.throws(
    () => db.prepare(
      `INSERT INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
       VALUES ('evt-x', 'ROOM_DELETE', 'user-staff', 'staff.dummy', 'STAFF_LAPANGAN', 'ROOM', 'room-lab-1', '{}', '2026-11-01T00:00:00.000Z')`,
    ).run(),
    /CHECK constraint failed/,
  );
  assert.throws(
    () => db.prepare(
      `INSERT INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
       VALUES ('evt-y', 'ROOM_CREATE', 'user-staff', 'staff.dummy', 'STAFF_LAPANGAN', 'BUILDING', 'room-lab-1', '{}', '2026-11-01T00:00:00.000Z')`,
    ).run(),
    /CHECK constraint failed/,
  );
  db.close();
});

// --- AC1: creating a room -----------------------------------------------------------------------------------

test('POST /api/rooms creates a room with a server-generated id and code and one ROOM_CREATE event', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const response = await createRoom(baseUrl, staff, VALID_BODY);
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['room']);
    assert.equal(body.room.id, 'room-ruang-rapat-baru');
    assert.equal(body.room.code, 'R-04', 'seed codes are R-01..R-03, so the next one is R-04');
    assert.equal(body.room.name, 'Ruang Rapat Baru');
    assert.equal(body.room.location, 'Gedung Dummy C');
    assert.equal(body.room.capacity, 12);
    assert.equal(body.room.responsibleUserId, 'user-staff');
    assert.equal(body.room.isActive, true);
    assert.doesNotMatch(JSON.stringify(body), SECRET_PATTERN);
    const stored = roomRow(db, 'room-ruang-rapat-baru');
    assert.equal(stored.code, 'R-04');
    assert.equal(stored.capacity, 12);
    assert.equal(stored.is_active, 1);
    assert.equal(eventCount(db), 1, 'exactly one event');
    const event = db.prepare('SELECT * FROM audit_events').get();
    assert.equal(event.action, 'ROOM_CREATE');
    assert.equal(event.actor_username, 'staff.dummy');
    assert.equal(event.actor_role, 'STAFF_LAPANGAN');
    assert.equal(event.entity_type, 'ROOM');
    assert.equal(event.entity_id, 'room-ruang-rapat-baru');
    assert.equal(event.created_at, stored.created_at);
    assert.deepEqual(JSON.parse(event.changes), {
      code: { before: null, after: 'R-04' },
      name: { before: null, after: 'Ruang Rapat Baru' },
      location: { before: null, after: 'Gedung Dummy C' },
      capacity: { before: null, after: 12 },
      responsibleUserId: { before: null, after: 'user-staff' },
      isActive: { before: null, after: true },
    });
    // The new room shows up in the master list and in the reference list.
    const listed = (await (await listRooms(baseUrl, staff)).json()).rooms;
    assert.ok(listed.some((room) => room.id === 'room-ruang-rapat-baru'));
    const reference = (await (await asUser(baseUrl, '/api/reference/rooms', staff)).json()).rooms;
    assert.ok(reference.some((room) => room.id === 'room-ruang-rapat-baru'));
  });
});

test('a colliding slug gets a numbered suffix and the next free code', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const first = await createRoom(baseUrl, staff, VALID_BODY);
    assert.equal(first.status, 201);
    assert.equal((await first.json()).room.id, 'room-ruang-rapat-baru');
    const second = await createRoom(baseUrl, staff, { ...VALID_BODY, location: 'Gedung Dummy D' });
    assert.equal(second.status, 201);
    const secondBody = await second.json();
    assert.equal(secondBody.room.id, 'room-ruang-rapat-baru-2');
    assert.equal(secondBody.room.code, 'R-05');
    assert.deepEqual(roomCodes(db), ['R-01', 'R-02', 'R-03', 'R-04', 'R-05']);
    assert.equal(eventCount(db), 2);
  });
});

test('POST /api/rooms validates the body and names missing required fields', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const missingAll = await createRoom(baseUrl, staff, {});
    assert.equal(missingAll.status, 400);
    assert.deepEqual(await missingAll.json(), {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Field wajib belum diisi: Nama ruangan, Lokasi, Kapasitas, Penanggung jawab.',
      },
    });
    const missingCapacity = await createRoom(baseUrl, staff, {
      name: 'Ruang X', location: 'Gedung X', responsibleUserId: 'user-staff',
    });
    assert.equal(missingCapacity.status, 400);
    assert.deepEqual(await missingCapacity.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Kapasitas.' },
    });

    const cases = [
      [{ ...VALID_BODY, name: 'x'.repeat(129) }, 'name over 128'],
      [{ ...VALID_BODY, location: 'x'.repeat(129) }, 'location over 128'],
      [{ ...VALID_BODY, capacity: 0 }, 'capacity zero'],
      [{ ...VALID_BODY, capacity: -1 }, 'capacity negative'],
      [{ ...VALID_BODY, capacity: 2.5 }, 'capacity not an integer'],
      [{ ...VALID_BODY, capacity: '10' }, 'capacity as a string'],
      [{ ...VALID_BODY, capacity: null }, 'capacity null'],
      [{ ...VALID_BODY, responsibleUserId: 'user-tidak-ada' }, 'unknown responsible user'],
      [{ ...VALID_BODY, code: 'R-99' }, 'client-supplied code'],
      [{ ...VALID_BODY, id: 'room-pilihan' }, 'client-supplied id'],
      ['null', 'null body'],
      ['[]', 'array body'],
    ];
    for (const [body, label] of cases) {
      const response = await createRoom(baseUrl, staff, body);
      assert.equal(response.status, 400, label);
      assert.deepEqual(await response.json(), {
        error: { code: 'VALIDATION_ERROR', message: body?.responsibleUserId === 'user-tidak-ada'
          ? 'Penanggung jawab tidak ditemukan atau tidak aktif.'
          : 'Body request tidak valid.' },
      }, label);
    }
    const emptyName = await createRoom(baseUrl, staff, { ...VALID_BODY, name: '' });
    assert.equal(emptyName.status, 400);
    assert.deepEqual(await emptyName.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Nama ruangan.' },
    });
    const blankName = await createRoom(baseUrl, staff, { ...VALID_BODY, name: '   ' });
    assert.equal(blankName.status, 400);
    assert.deepEqual(await blankName.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Nama ruangan.' },
    });
    const emptyResponsible = await createRoom(baseUrl, staff, { ...VALID_BODY, responsibleUserId: '' });
    assert.equal(emptyResponsible.status, 400);
    assert.deepEqual(await emptyResponsible.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Penanggung jawab.' },
    });
    const plain = await asUser(baseUrl, '/api/rooms', staff, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify(VALID_BODY),
    });
    assert.equal(plain.status, 415);
    assert.deepEqual(await plain.json(), {
      error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type harus application/json.' },
    });
    const oversize = await createRoom(baseUrl, staff, { ...VALID_BODY, name: 'x'.repeat(17 * 1024) });
    assert.ok([400, 413].includes(oversize.status), `oversize answered ${oversize.status}`);
    assert.deepEqual(roomCodes(db), ['R-01', 'R-02', 'R-03'], 'refused creates must not add rooms');
    assert.equal(eventCount(db), 0, 'refused creates must not write events');
  });
});

// --- AC2: updating, deactivating, reactivating ----------------------------------------------------------------

test('PATCH /api/rooms/:id updates fields and records exactly one ROOM_UPDATE event', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const before = roomRow(db, 'room-lab-1');
    const response = await patchRoom(baseUrl, staff, 'room-lab-1', {
      name: 'Ruang Lab 1 Baru', location: 'Gedung Dummy C', capacity: 40,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['room']);
    assert.equal(body.room.id, 'room-lab-1');
    assert.equal(body.room.code, 'R-01', 'the code never changes');
    assert.equal(body.room.name, 'Ruang Lab 1 Baru');
    assert.equal(body.room.location, 'Gedung Dummy C');
    assert.equal(body.room.capacity, 40);
    assert.equal(body.room.responsibleUserId, 'user-staff', 'untouched fields stay');
    assert.equal(body.room.isActive, true);
    assert.doesNotMatch(JSON.stringify(body), SECRET_PATTERN);
    const stored = roomRow(db, 'room-lab-1');
    assert.equal(stored.name, 'Ruang Lab 1 Baru');
    assert.equal(eventCount(db), 1, 'exactly one event');
    const event = db.prepare('SELECT * FROM audit_events').get();
    assert.equal(event.action, 'ROOM_UPDATE');
    assert.equal(event.actor_username, 'staff.dummy');
    assert.equal(event.actor_role, 'STAFF_LAPANGAN');
    assert.equal(event.entity_type, 'ROOM');
    assert.equal(event.entity_id, 'room-lab-1');
    assert.equal(event.created_at, stored.updated_at);
    assert.deepEqual(JSON.parse(event.changes), {
      name: { before: 'Ruang Dummy Lab 1', after: 'Ruang Lab 1 Baru' },
      location: { before: 'Gedung Dummy A', after: 'Gedung Dummy C' },
      capacity: { before: 30, after: 40 },
    });
    // Only the changed fields are in the event: responsibleUserId was not sent, so it is absent.
    assert.equal(before.updated_at, '2026-11-01T00:00:00.000Z');
  });
});

test('PATCH /api/rooms/:id can change the responsible user and rejects an unknown one', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const response = await patchRoom(baseUrl, staff, 'room-lab-1', { responsibleUserId: 'user-supervisor' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).room.responsibleUserId, 'user-supervisor');
    const event = db.prepare('SELECT * FROM audit_events').get();
    assert.equal(event.action, 'ROOM_UPDATE');
    assert.deepEqual(JSON.parse(event.changes), {
      responsibleUserId: { before: 'user-staff', after: 'user-supervisor' },
    });
    const unknown = await patchRoom(baseUrl, staff, 'room-lab-1', { responsibleUserId: 'user-tidak-ada' });
    assert.equal(unknown.status, 400);
    assert.deepEqual(await unknown.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Penanggung jawab tidak ditemukan atau tidak aktif.' },
    });
    assert.equal(roomRow(db, 'room-lab-1').responsible_user_id, 'user-supervisor');
    assert.equal(eventCount(db), 1, 'the refused change must not write an event');
  });
});

test('deactivating a room is allowed even while it holds assets, and it can be reactivated', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    // room-lab-1 holds two seed assets; DECISION B allows deactivating it anyway.
    const deactivated = await patchRoom(baseUrl, staff, 'room-lab-1', { isActive: false });
    assert.equal(deactivated.status, 200);
    assert.equal((await deactivated.json()).room.isActive, false);
    const stored = roomRow(db, 'room-lab-1');
    assert.equal(stored.is_active, 0);
    assert.equal(eventCount(db), 1);
    const event = db.prepare('SELECT * FROM audit_events').get();
    assert.equal(event.action, 'ROOM_DEACTIVATE');
    assert.equal(event.actor_username, 'staff.dummy');
    assert.deepEqual(JSON.parse(event.changes), { isActive: { before: true, after: false } });
    // The assets stay bound to the room; only new assignments are blocked.
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM assets WHERE room_id = 'room-lab-1'").get().total, 2);
    // The room is gone from the active list and from the reference list, but visible with ?isActive=all.
    const active = (await (await listRooms(baseUrl, staff)).json()).rooms;
    assert.deepEqual(active.map((room) => room.id), ['room-lab-2', 'room-aula']);
    const reference = (await (await asUser(baseUrl, '/api/reference/rooms', staff)).json()).rooms;
    assert.deepEqual(reference.map((room) => room.id), ['room-lab-2', 'room-aula']);
    const all = (await (await listRooms(baseUrl, staff, '?isActive=all')).json()).rooms;
    assert.deepEqual(all.map((room) => room.id), ['room-lab-1', 'room-lab-2', 'room-aula']);
    const inactive = (await (await listRooms(baseUrl, staff, '?isActive=0')).json()).rooms;
    assert.deepEqual(inactive.map((room) => room.id), ['room-lab-1']);

    const reactivated = await patchRoom(baseUrl, staff, 'room-lab-1', { isActive: true });
    assert.equal(reactivated.status, 200);
    assert.equal((await reactivated.json()).room.isActive, true);
    assert.equal(eventCount(db), 2);
    const second = db.prepare("SELECT * FROM audit_events WHERE action = 'ROOM_REACTIVATE'").get();
    assert.equal(second.entity_id, 'room-lab-1');
    assert.deepEqual(JSON.parse(second.changes), { isActive: { before: false, after: true } });
    const activeAgain = (await (await listRooms(baseUrl, staff)).json()).rooms;
    assert.deepEqual(activeAgain.map((room) => room.id), ['room-lab-1', 'room-lab-2', 'room-aula']);
  });
});

test('PATCH /api/rooms/:id refuses an isActive change combined with other changes', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const combined = await patchRoom(baseUrl, staff, 'room-lab-1', { isActive: false, name: 'Ruang Lain' });
    assert.equal(combined.status, 400);
    assert.deepEqual(await combined.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' },
    });
    assert.equal(roomRow(db, 'room-lab-1').is_active, 1, 'the refused change must not apply');
    assert.equal(eventCount(db), 0);
    // An isActive value that equals the current one is not a change, so a name change alone is a ROOM_UPDATE.
    const renamed = await patchRoom(baseUrl, staff, 'room-lab-1', { isActive: true, name: 'Ruang Lab 1 Baru' });
    assert.equal(renamed.status, 200);
    assert.equal(eventCount(db), 1);
    assert.equal(db.prepare('SELECT * FROM audit_events').get().action, 'ROOM_UPDATE');
  });
});

test('a PATCH that changes nothing is a no-op', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const before = roomRow(db, 'room-lab-1');
    const response = await patchRoom(baseUrl, staff, 'room-lab-1', {
      name: 'Ruang Dummy Lab 1', capacity: 30, isActive: true,
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.room.name, 'Ruang Dummy Lab 1');
    assert.equal(roomRow(db, 'room-lab-1').updated_at, before.updated_at, 'a no-op must not touch updated_at');
    assert.equal(eventCount(db), 0, 'a no-op must not write an event');
  });
});

test('PATCH /api/rooms/:id validates the body and answers 404 for an unknown room', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const peminjam = await login(baseUrl, 'peminjam.dummy');

    // The id decides 404 before any body rule.
    const unknown = await patchRoom(baseUrl, staff, 'room-tidak-ada', { name: 'Ruang X' });
    assert.equal(unknown.status, 404);
    assert.equal(await unknown.text(), 'Not found');
    const unknownAnon = await patchRoom(baseUrl, undefined, 'room-tidak-ada', { name: 'Ruang X' });
    assert.equal(unknownAnon.status, 401, 'authentication still precedes the 404');
    const unknownForbidden = await patchRoom(baseUrl, peminjam, 'room-tidak-ada', { name: 'Ruang X' });
    assert.equal(unknownForbidden.status, 403, 'authorization still precedes the 404');

    const cases = [
      [{}, 'empty body'],
      [{ code: 'R-99' }, 'code is server-generated'],
      [{ id: 'room-lain' }, 'id is server-generated'],
      [{ name: '' }, 'empty name'],
      [{ name: 'x'.repeat(129) }, 'name over 128'],
      [{ capacity: 0 }, 'capacity zero'],
      [{ capacity: 2.5 }, 'capacity not an integer'],
      [{ capacity: '10' }, 'capacity as a string'],
      [{ isActive: 'yes' }, 'isActive as a string'],
      [{ name: 42 }, 'name as a number'],
      ['null', 'null body'],
      ['[]', 'array body'],
    ];
    for (const [body, label] of cases) {
      const response = await patchRoom(baseUrl, staff, 'room-lab-1', body);
      assert.equal(response.status, 400, label);
      assert.deepEqual(await response.json(), {
        error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' },
      }, label);
    }
    const plain = await asUser(baseUrl, '/api/rooms/room-lab-1', staff, {
      method: 'PATCH',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ name: 'Ruang X' }),
    });
    assert.equal(plain.status, 415);
    const oversize = await patchRoom(baseUrl, staff, 'room-lab-1', { name: 'x'.repeat(17 * 1024) });
    assert.ok([400, 413].includes(oversize.status), `oversize answered ${oversize.status}`);
    assert.equal(roomRow(db, 'room-lab-1').name, 'Ruang Dummy Lab 1');
    assert.equal(eventCount(db), 0, 'refused changes must not write events');
  });
});

// --- AC3: listing and searching ----------------------------------------------------------------------------------

test('GET /api/rooms lists active rooms ordered by code and searches name, location, and code', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const all = await listRooms(baseUrl, staff);
    assert.equal(all.status, 200);
    assert.equal(all.headers.get('cache-control'), 'no-store');
    const rooms = (await all.json()).rooms;
    assert.deepEqual(rooms.map((room) => room.code), ['R-01', 'R-02', 'R-03']);
    assert.deepEqual(Object.keys(rooms[0]).sort(), [
      'capacity', 'code', 'id', 'isActive', 'location', 'name', 'responsibleUserId',
    ]);

    const byName = (await (await listRooms(baseUrl, staff, '?q=lab')).json()).rooms;
    assert.deepEqual(byName.map((room) => room.id), ['room-lab-1', 'room-lab-2']);
    const byNameUpper = (await (await listRooms(baseUrl, staff, '?q=LAB')).json()).rooms;
    assert.deepEqual(byNameUpper.map((room) => room.id), ['room-lab-1', 'room-lab-2'], 'the search is case-insensitive');
    const byLocation = (await (await listRooms(baseUrl, staff, '?q=Dummy B')).json()).rooms;
    assert.deepEqual(byLocation.map((room) => room.id), ['room-aula']);
    const byCode = (await (await listRooms(baseUrl, staff, '?q=R-02')).json()).rooms;
    assert.deepEqual(byCode.map((room) => room.id), ['room-lab-2']);
    const byPartialCode = (await (await listRooms(baseUrl, staff, '?q=R-0')).json()).rooms;
    assert.equal(byPartialCode.length, 3);
    const none = (await (await listRooms(baseUrl, staff, '?q=zzz')).json()).rooms;
    assert.deepEqual(none, []);
    // A search term matches literally: % and _ are not wildcards.
    const percent = (await (await listRooms(baseUrl, staff, '?q=%')).json()).rooms;
    assert.deepEqual(percent, []);
    const underscore = (await (await listRooms(baseUrl, staff, '?q=_')).json()).rooms;
    assert.deepEqual(underscore, []);
  });
});

test('GET /api/rooms validates the query and filters by isActive', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const inactive = (await (await listRooms(baseUrl, staff, '?isActive=0')).json()).rooms;
    assert.deepEqual(inactive, [], 'no room is inactive yet');
    const all = (await (await listRooms(baseUrl, staff, '?isActive=all')).json()).rooms;
    assert.equal(all.length, 3);
    const explicit = (await (await listRooms(baseUrl, staff, '?isActive=1')).json()).rooms;
    assert.equal(explicit.length, 3);
    for (const query of ['?isActive=2', '?isActive=yes', '?isActive=', '?q=' + 'x'.repeat(129), '?q=lab&q=aula']) {
      const response = await listRooms(baseUrl, staff, query);
      assert.equal(response.status, 400, query);
      assert.deepEqual(await response.json(), {
        error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' },
      });
    }
  });
});

test('GET /api/rooms/:id returns one room and 404 for an unknown id', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const response = await getRoom(baseUrl, staff, 'room-aula');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      room: {
        id: 'room-aula',
        code: 'R-03',
        name: 'Ruang Dummy Aula',
        location: 'Gedung Dummy B',
        capacity: 100,
        responsibleUserId: 'user-supervisor',
        isActive: true,
      },
    });
    const unknown = await getRoom(baseUrl, staff, 'room-tidak-ada');
    assert.equal(unknown.status, 404);
    assert.equal(await unknown.text(), 'Not found');
  });
});

// --- AC4: role matrix, no side effects on refusal ----------------------------------------------------------------

test('only staff and supervisor may write rooms; every logged-in role may read them', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const supervisor = await login(baseUrl, 'supervisor.dummy');
    const peminjam = await login(baseUrl, 'peminjam.dummy');
    const admin = await login(baseUrl, 'admin.dummy');

    const anonCreate = await createRoom(baseUrl, undefined, VALID_BODY);
    assert.equal(anonCreate.status, 401);
    assert.deepEqual(await anonCreate.json(), {
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Silakan login terlebih dahulu.' },
    });
    const anonList = await listRooms(baseUrl, undefined);
    assert.equal(anonList.status, 401);
    const anonGet = await getRoom(baseUrl, undefined, 'room-lab-1');
    assert.equal(anonGet.status, 401);
    const anonPatch = await patchRoom(baseUrl, undefined, 'room-lab-1', { name: 'Ruang X' });
    assert.equal(anonPatch.status, 401);

    for (const [cookie, label] of [[peminjam, 'peminjam'], [admin, 'admin']]) {
      const refusedCreate = await createRoom(baseUrl, cookie, VALID_BODY);
      assert.equal(refusedCreate.status, 403, `${label} create`);
      assert.deepEqual(await refusedCreate.json(), {
        error: { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' },
      });
      const refusedPatch = await patchRoom(baseUrl, cookie, 'room-lab-1', { name: 'Ruang X' });
      assert.equal(refusedPatch.status, 403, `${label} patch`);
      // Reading is open to every logged-in role.
      assert.equal((await listRooms(baseUrl, cookie)).status, 200, `${label} list`);
      assert.equal((await getRoom(baseUrl, cookie, 'room-lab-1')).status, 200, `${label} get`);
    }
    // A forged role claim in a header or in the body never raises access.
    const forgedHeader = await asUser(baseUrl, '/api/rooms', peminjam, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-role': 'STAFF_LAPANGAN' },
      body: JSON.stringify(VALID_BODY),
    });
    assert.equal(forgedHeader.status, 403);
    const forgedBody = await createRoom(baseUrl, peminjam, { ...VALID_BODY, role: 'SUPER_ADMIN' });
    assert.equal(forgedBody.status, 403);

    assert.deepEqual(roomCodes(db), ['R-01', 'R-02', 'R-03'], 'refusals must not add rooms');
    assert.equal(eventCount(db), 0, 'refusals must not write events');

    assert.equal((await createRoom(baseUrl, staff, VALID_BODY)).status, 201);
    assert.equal((await createRoom(baseUrl, supervisor, { ...VALID_BODY, name: 'Ruang Supervisor' })).status, 201);
    assert.equal((await patchRoom(baseUrl, staff, 'room-lab-1', { capacity: 31 })).status, 200);
    assert.equal((await patchRoom(baseUrl, supervisor, 'room-lab-2', { capacity: 25 })).status, 200);
    assert.equal(eventCount(db), 4);
  });
});

// --- Atomicity: a failed audit insert rolls the change back ---------------------------------------------------

test('a failed audit insert rolls the room create and update back and answers 500', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    db.exec("CREATE TEMP TRIGGER audit_boom BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'boom'); END");
    try {
      const createResponse = await createRoom(baseUrl, staff, VALID_BODY);
      assert.equal(createResponse.status, 500);
      assert.equal(await createResponse.text(), 'Internal server error');
      const patchResponse = await patchRoom(baseUrl, staff, 'room-lab-1', { capacity: 31 });
      assert.equal(patchResponse.status, 500);
      assert.equal(await patchResponse.text(), 'Internal server error');
    } finally {
      db.exec('DROP TRIGGER audit_boom');
    }
    assert.equal(roomRow(db, 'room-ruang-rapat-baru'), undefined, 'the room must not survive a failed audit');
    assert.equal(roomRow(db, 'room-lab-1').capacity, 30, 'the capacity must not survive a failed audit');
    assert.equal(eventCount(db), 0);
    assert.equal(db.isTransaction, false, 'the connection must not stay in a transaction');
    // Later changes still work, proving the rollback left a usable connection.
    assert.equal((await createRoom(baseUrl, staff, VALID_BODY)).status, 201);
    assert.equal((await patchRoom(baseUrl, staff, 'room-lab-1', { capacity: 31 })).status, 200);
    assert.equal(eventCount(db), 2);
  });
});

// --- No other method exists on the room paths -------------------------------------------------------------------

test('no other method exists on the room paths', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    for (const method of ['PUT', 'DELETE']) {
      const response = await asUser(baseUrl, '/api/rooms', staff, { method });
      assert.equal(response.status, 404, `${method} /api/rooms`);
      assert.equal(await response.text(), 'Not found');
    }
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const response = await asUser(baseUrl, '/api/rooms/room-lab-1', staff, { method });
      assert.equal(response.status, 404, `${method} /api/rooms/:id`);
      assert.equal(await response.text(), 'Not found');
    }
    assert.deepEqual(roomCodes(db), ['R-01', 'R-02', 'R-03']);
    assert.equal(eventCount(db), 0);
  });
});
