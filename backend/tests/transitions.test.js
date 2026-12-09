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
import { ASSET_STATUSES, canTransition, manualTransitions } from '../src/transitions.js';

const pagesDir = join(dirname(fileURLToPath(import.meta.url)), 'stubs/frontend/pages');
const PASSWORD = 'CampusAsset!2026';
// Must never appear in a status/location response.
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
  name: 'Laptop Baru 01',
  category: 'Elektronik',
  unitId: 'unit-sarpras',
  roomId: 'room-lab-1',
  responsibleUserId: 'user-staff',
};

const createAsset = (baseUrl, cookie, body) => asUser(baseUrl, '/api/assets', cookie, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const patchStatus = (baseUrl, cookie, id, body) => asUser(baseUrl, `/api/assets/${id}/status`, cookie, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const patchLocation = (baseUrl, cookie, id, body) => asUser(baseUrl, `/api/assets/${id}/location`, cookie, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const eventCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total;
const assetCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM assets').get().total;
const assetRow = (db, id) => db.prepare('SELECT * FROM assets WHERE id = ?').get(id);
// Test setup only: puts a fixture asset into the "from" status the matrix case needs. The machine itself
// is never bypassed by a route; only this direct SQL setup may set a status without an event.
const setAssetStatus = (db, id, status) =>
  db.prepare('UPDATE assets SET status = ? WHERE id = ?').run(status, id);

// --- Migration 004: the audit table is rebuilt, not dropped ----------------------------------------------

test('migration 004 rebuilds the audit table without losing rows or triggers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'campusasset-mig-'));
  try {
    const source = resolve(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
    copyFileSync(join(source, '001_init.sql'), join(dir, '001_init.sql'));
    copyFileSync(join(source, '002_audit_events.sql'), join(dir, '002_audit_events.sql'));
    copyFileSync(join(source, '003_audit_asset_create.sql'), join(dir, '003_audit_asset_create.sql'));
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, dir);
    seed(db);
    // One event under the old schema, then apply 004 on top of it.
    const audit = createAuditLog(db);
    const actor = db.prepare('SELECT * FROM users WHERE username = ?').get('admin.dummy');
    audit.withAudit(() => audit.append({
      action: 'USER_ROLE_UPDATE',
      actor,
      entityType: 'USER',
      entityId: 'user-staff',
      changes: { role: { before: 'UNIT_PEMINJAM', after: 'STAFF_LAPANGAN' } },
      createdAt: nowIso(),
    }));
    const original = db.prepare('SELECT * FROM audit_events').get();

    copyFileSync(join(source, '004_audit_asset_transition.sql'), join(dir, '004_audit_asset_transition.sql'));
    migrate(db, dir);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get().total, 4);
    assert.deepEqual(db.prepare('SELECT * FROM audit_events').get(), original, 'the rebuild must keep existing rows');
    const triggers = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events' ORDER BY name",
    ).all().map((row) => row.name);
    assert.deepEqual(triggers, ['audit_events_no_delete', 'audit_events_no_rewrite', 'audit_events_no_update']);
    // The new actions are accepted now, and the old guards still refuse rewrites.
    audit.withAudit(() => audit.append({
      action: 'ASSET_STATUS_CHANGE',
      actor,
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { status: { before: 'TERSEDIA', after: 'PERBAIKAN' } },
      createdAt: nowIso(),
    }));
    audit.withAudit(() => audit.append({
      action: 'ASSET_LOCATION_CHANGE',
      actor,
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { roomId: { before: 'room-lab-1', after: 'room-lab-2' } },
      createdAt: nowIso(),
    }));
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total, 3);
    assert.throws(() => db.exec('DELETE FROM audit_events'), /append-only/);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the audit service accepts ASSET_STATUS_CHANGE and ASSET_LOCATION_CHANGE and still rejects unknown actions', () => {
  const db = freshDatabase();
  const audit = createAuditLog(db);
  const actor = db.prepare('SELECT * FROM users WHERE username = ?').get('staff.dummy');
  audit.withAudit(() => audit.append({
    action: 'ASSET_STATUS_CHANGE',
    actor,
    entityType: 'ASSET',
    entityId: 'asset-laptop-01',
    changes: { status: { before: 'TERSEDIA', after: 'PERBAIKAN' } },
    createdAt: nowIso(),
  }));
  audit.withAudit(() => audit.append({
    action: 'ASSET_LOCATION_CHANGE',
    actor,
    entityType: 'ASSET',
    entityId: 'asset-laptop-01',
    changes: { roomId: { before: 'room-lab-1', after: 'room-lab-2' } },
    createdAt: nowIso(),
  }));
  assert.equal(eventCount(db), 2);
  assert.throws(
    () => audit.append({
      action: 'ASSET_DELETE',
      actor,
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { status: { before: 'TERSEDIA', after: null } },
      createdAt: nowIso(),
    }),
    /unknown action ASSET_DELETE/,
  );
  // The CHECK constraint itself refuses an unknown action, not just the service allow-list.
  assert.throws(
    () => db.prepare(
      `INSERT INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
       VALUES ('evt-x', 'ASSET_DELETE', 'user-staff', 'staff.dummy', 'STAFF_LAPANGAN', 'ASSET', 'asset-laptop-01', '{}', '2026-11-01T00:00:00.000Z')`,
    ).run(),
    /CHECK constraint failed/,
  );
  db.close();
});

// --- AC3: the machine itself, without HTTP -----------------------------------------------------------------

test('canTransition allows exactly the five manual transitions', () => {
  const allowed = [];
  for (const from of ASSET_STATUSES) {
    for (const to of ASSET_STATUSES) {
      if (canTransition(from, to).allowed) allowed.push(`${from} → ${to}`);
    }
  }
  assert.deepEqual(allowed, [
    'TERSEDIA → PERBAIKAN', 'TERSEDIA → RUSAK',
    'PERBAIKAN → TERSEDIA', 'PERBAIKAN → RUSAK',
    'RUSAK → PERBAIKAN',
  ]);
});

test('canTransition refuses same-status, flow-only, and forbidden transitions', () => {
  for (const status of ASSET_STATUSES) {
    const same = canTransition(status, status);
    assert.equal(same.allowed, false, `${status} → ${status}`);
    assert.equal(same.kind, 'same');
  }
  // Flow-only transitions stay refused without viaFlow, and open up for a loan flow (US-08–US-10).
  const flowCases = [
    ['TERSEDIA', 'DIPINJAM'],
    ['DIPINJAM', 'TERSEDIA'],
    ['DIPINJAM', 'PERBAIKAN'],
    ['DIPINJAM', 'RUSAK'],
  ];
  for (const [from, to] of flowCases) {
    assert.equal(canTransition(from, to).kind, 'flow', `${from} → ${to}`);
    assert.equal(canTransition(from, to).allowed, false);
    assert.equal(canTransition(from, to, { viaFlow: true }).allowed, true);
  }
  const forbiddenCases = [
    ['PERBAIKAN', 'DIPINJAM'],
    ['RUSAK', 'TERSEDIA'],
    ['RUSAK', 'DIPINJAM'],
  ];
  for (const [from, to] of forbiddenCases) {
    const decision = canTransition(from, to);
    assert.equal(decision.allowed, false, `${from} → ${to}`);
    assert.equal(decision.kind, 'forbidden');
    assert.equal(
      canTransition(from, to, { viaFlow: true }).allowed, false,
      'a flow cannot run a forbidden transition',
    );
  }
  // Unknown statuses are never allowed, with or without viaFlow.
  assert.equal(canTransition('HILANG', 'TERSEDIA').allowed, false);
  assert.equal(canTransition('TERSEDIA', 'HILANG').allowed, false);
  assert.equal(canTransition('HILANG', 'TERSEDIA', { viaFlow: true }).allowed, false);
});

test('manualTransitions lists only the manual targets from each status', () => {
  assert.deepEqual(manualTransitions('TERSEDIA'), ['PERBAIKAN', 'RUSAK']);
  assert.deepEqual(manualTransitions('DIPINJAM'), []);
  assert.deepEqual(manualTransitions('PERBAIKAN'), ['TERSEDIA', 'RUSAK']);
  assert.deepEqual(manualTransitions('RUSAK'), ['PERBAIKAN']);
  assert.deepEqual(manualTransitions('HILANG'), []);
});

// --- AC1–AC3: the full 4x4 matrix through PATCH /api/assets/:id/status --------------------------------------

const EXPECTED_KIND = {
  TERSEDIA: { TERSEDIA: 'same', DIPINJAM: 'flow', PERBAIKAN: 'manual', RUSAK: 'manual' },
  DIPINJAM: { TERSEDIA: 'flow', DIPINJAM: 'same', PERBAIKAN: 'flow', RUSAK: 'flow' },
  PERBAIKAN: { TERSEDIA: 'manual', DIPINJAM: 'forbidden', PERBAIKAN: 'same', RUSAK: 'manual' },
  RUSAK: { TERSEDIA: 'forbidden', DIPINJAM: 'forbidden', PERBAIKAN: 'manual', RUSAK: 'same' },
};

test('PATCH status enforces the full 4x4 transition matrix', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    for (const from of ASSET_STATUSES) {
      for (const to of ASSET_STATUSES) {
        const created = await createAsset(baseUrl, staff, { ...VALID_BODY, name: `Aset ${from}-${to}` });
        assert.equal(created.status, 201, `${from} → ${to}: setup create`);
        const asset = (await created.json()).asset;
        setAssetStatus(db, asset.id, from);
        const before = eventCount(db);
        const response = await patchStatus(baseUrl, staff, asset.id, { toStatus: to });
        const kind = EXPECTED_KIND[from][to];
        if (kind === 'manual') {
          assert.equal(response.status, 200, `${from} → ${to} must be allowed`);
          assert.equal(response.headers.get('cache-control'), 'no-store');
          const body = await response.json();
          assert.equal(body.asset.status, to);
          assert.equal(assetRow(db, asset.id).status, to);
          assert.equal(eventCount(db), before + 1);
          const event = db.prepare(
            "SELECT * FROM audit_events WHERE action = 'ASSET_STATUS_CHANGE' AND entity_id = ?",
          ).get(asset.id);
          assert.equal(event.actor_username, 'staff.dummy');
          assert.equal(event.actor_role, 'STAFF_LAPANGAN');
          assert.equal(event.created_at, body.asset.updatedAt);
          assert.deepEqual(JSON.parse(event.changes), { status: { before: from, after: to } });
        } else {
          assert.equal(response.status, 409, `${from} → ${to} must be refused`);
          assert.equal(response.headers.get('cache-control'), 'no-store');
          const error = await response.json();
          assert.equal(error.error.code, 'TRANSITION_NOT_ALLOWED');
          assert.ok(error.error.message.includes(from), 'the message names the old status');
          assert.ok(error.error.message.includes(to), 'the message names the target status');
          assert.equal(assetRow(db, asset.id).status, from, 'a refused transition must not change status');
          assert.equal(eventCount(db), before, 'a refused transition must not write an event');
        }
      }
    }
  });
});

test('a valid manual transition writes exactly one ASSET_STATUS_CHANGE event', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const created = await createAsset(baseUrl, staff, VALID_BODY);
    const asset = (await created.json()).asset;
    assert.equal(eventCount(db), 1, 'setup: only the ASSET_CREATE event');
    const response = await patchStatus(baseUrl, staff, asset.id, { toStatus: 'PERBAIKAN' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['asset']);
    assert.equal(body.asset.status, 'PERBAIKAN');
    assert.equal(body.asset.roomId, 'room-lab-1', 'only the status changes');
    assert.doesNotMatch(JSON.stringify(body), SECRET_PATTERN);
    const stored = assetRow(db, asset.id);
    assert.equal(stored.status, 'PERBAIKAN');
    assert.equal(stored.updated_at, body.asset.updatedAt);
    assert.equal(eventCount(db), 2);
    const event = db.prepare("SELECT * FROM audit_events WHERE action = 'ASSET_STATUS_CHANGE'").get();
    assert.equal(event.actor_username, 'staff.dummy');
    assert.equal(event.actor_role, 'STAFF_LAPANGAN');
    assert.equal(event.entity_type, 'ASSET');
    assert.equal(event.entity_id, asset.id);
    assert.equal(event.created_at, body.asset.updatedAt);
    assert.deepEqual(JSON.parse(event.changes), { status: { before: 'TERSEDIA', after: 'PERBAIKAN' } });
  });
});

// --- AC4: location moves --------------------------------------------------------------------------------------

test('a TERSEDIA asset can move and the move is recorded', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    // asset-laptop-01 is a seed TERSEDIA asset in room-lab-1.
    const response = await patchLocation(baseUrl, staff, 'asset-laptop-01', { roomId: 'room-lab-2' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.asset.roomId, 'room-lab-2');
    assert.equal(body.asset.status, 'TERSEDIA');
    assert.doesNotMatch(JSON.stringify(body), SECRET_PATTERN);
    const stored = assetRow(db, 'asset-laptop-01');
    assert.equal(stored.room_id, 'room-lab-2');
    assert.equal(stored.updated_at, body.asset.updatedAt);
    assert.equal(eventCount(db), 1);
    const event = db.prepare('SELECT * FROM audit_events').get();
    assert.equal(event.action, 'ASSET_LOCATION_CHANGE');
    assert.equal(event.actor_username, 'staff.dummy');
    assert.equal(event.actor_role, 'STAFF_LAPANGAN');
    assert.equal(event.entity_type, 'ASSET');
    assert.equal(event.entity_id, 'asset-laptop-01');
    assert.equal(event.created_at, body.asset.updatedAt);
    assert.deepEqual(JSON.parse(event.changes), { roomId: { before: 'room-lab-1', after: 'room-lab-2' } });
  });
});

test('location moves are refused for other statuses and unknown rooms', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    for (const status of ['DIPINJAM', 'PERBAIKAN', 'RUSAK']) {
      const created = await createAsset(baseUrl, staff, { ...VALID_BODY, name: `Aset ${status}` });
      const asset = (await created.json()).asset;
      setAssetStatus(db, asset.id, status);
      const before = eventCount(db);
      const response = await patchLocation(baseUrl, staff, asset.id, { roomId: 'room-lab-2' });
      assert.equal(response.status, 409, status);
      assert.deepEqual(await response.json(), {
        error: { code: 'TRANSITION_NOT_ALLOWED', message: 'Aset hanya bisa pindah lokasi saat tersedia.' },
      });
      assert.equal(assetRow(db, asset.id).room_id, 'room-lab-1');
      assert.equal(eventCount(db), before, 'a refused move must not write an event');
    }
    // Unknown or inactive rooms are a 400, decided before the status check.
    const unknown = await patchLocation(baseUrl, staff, 'asset-laptop-01', { roomId: 'room-tidak-ada' });
    assert.equal(unknown.status, 400);
    assert.deepEqual(await unknown.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Lokasi tidak ditemukan.' },
    });
    db.prepare("UPDATE rooms SET is_active = 0 WHERE id = 'room-lab-2'").run();
    const inactive = await patchLocation(baseUrl, staff, 'asset-laptop-01', { roomId: 'room-lab-2' });
    assert.equal(inactive.status, 400);
    assert.deepEqual(await inactive.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Lokasi tidak ditemukan.' },
    });
    assert.equal(eventCount(db), 3, 'refused moves must not write events');
  });
});

test('moving an asset to its own room is a no-op', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const before = assetRow(db, 'asset-laptop-01');
    const response = await patchLocation(baseUrl, staff, 'asset-laptop-01', { roomId: 'room-lab-1' });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.asset.roomId, 'room-lab-1');
    assert.equal(body.asset.updatedAt, before.updated_at, 'a no-op must not touch updated_at');
    assert.equal(eventCount(db), 0, 'a no-op must not write an event');
  });
});

// --- AC5: role matrix, no side effects on refusal --------------------------------------------------------------

test('only staff and supervisor may change status or location; other roles and anonymous cannot', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const supervisor = await login(baseUrl, 'supervisor.dummy');
    const peminjam = await login(baseUrl, 'peminjam.dummy');
    const admin = await login(baseUrl, 'admin.dummy');

    // One fresh TERSEDIA asset per allowed role and per endpoint.
    const forStaff = (await (await createAsset(baseUrl, staff, { ...VALID_BODY, name: 'Aset Staf' })).json()).asset;
    const forSupervisor = (await (await createAsset(baseUrl, supervisor, { ...VALID_BODY, name: 'Aset Supervisor' })).json()).asset;
    const forStaffRoom = (await (await createAsset(baseUrl, staff, { ...VALID_BODY, name: 'Aset Staf Lokasi' })).json()).asset;
    const forSupervisorRoom = (await (await createAsset(baseUrl, supervisor, { ...VALID_BODY, name: 'Aset Supervisor Lokasi' })).json()).asset;
    assert.equal(eventCount(db), 4, 'setup: four ASSET_CREATE events');

    const anonStatus = await patchStatus(baseUrl, undefined, forStaff.id, { toStatus: 'PERBAIKAN' });
    assert.equal(anonStatus.status, 401);
    assert.deepEqual(await anonStatus.json(), {
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Silakan login terlebih dahulu.' },
    });
    const anonLocation = await patchLocation(baseUrl, undefined, forStaffRoom.id, { roomId: 'room-lab-2' });
    assert.equal(anonLocation.status, 401);

    for (const [cookie, label] of [[peminjam, 'peminjam'], [admin, 'admin']]) {
      const refusedStatus = await patchStatus(baseUrl, cookie, forStaff.id, { toStatus: 'PERBAIKAN' });
      assert.equal(refusedStatus.status, 403, `${label} status`);
      assert.deepEqual(await refusedStatus.json(), {
        error: { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' },
      });
      const refusedLocation = await patchLocation(baseUrl, cookie, forStaffRoom.id, { roomId: 'room-lab-2' });
      assert.equal(refusedLocation.status, 403, `${label} location`);
    }
    // A forged role claim in a header or in the body never raises access.
    const forgedHeader = await asUser(baseUrl, `/api/assets/${forStaff.id}/status`, peminjam, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-role': 'STAFF_LAPANGAN' },
      body: JSON.stringify({ toStatus: 'PERBAIKAN' }),
    });
    assert.equal(forgedHeader.status, 403);
    const forgedBody = await patchStatus(baseUrl, peminjam, forStaff.id, { toStatus: 'PERBAIKAN', role: 'SUPER_ADMIN' });
    assert.equal(forgedBody.status, 403);

    assert.equal(assetRow(db, forStaff.id).status, 'TERSEDIA', 'refusals must not change status');
    assert.equal(eventCount(db), 4, 'refusals must not write events');

    assert.equal((await patchStatus(baseUrl, staff, forStaff.id, { toStatus: 'PERBAIKAN' })).status, 200);
    assert.equal((await patchStatus(baseUrl, supervisor, forSupervisor.id, { toStatus: 'RUSAK' })).status, 200);
    assert.equal((await patchLocation(baseUrl, staff, forStaffRoom.id, { roomId: 'room-lab-2' })).status, 200);
    assert.equal((await patchLocation(baseUrl, supervisor, forSupervisorRoom.id, { roomId: 'room-aula' })).status, 200);
    assert.equal(eventCount(db), 8);
  });
});

// --- Atomicity: a failed audit insert rolls the change back ---------------------------------------------------

test('a failed audit insert rolls the status and location changes back and answers 500', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const created = await createAsset(baseUrl, staff, VALID_BODY);
    const asset = (await created.json()).asset;
    assert.equal(eventCount(db), 1);

    db.exec("CREATE TEMP TRIGGER audit_boom BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'boom'); END");
    try {
      const statusResponse = await patchStatus(baseUrl, staff, asset.id, { toStatus: 'PERBAIKAN' });
      assert.equal(statusResponse.status, 500);
      assert.equal(await statusResponse.text(), 'Internal server error');
      const locationResponse = await patchLocation(baseUrl, staff, asset.id, { roomId: 'room-lab-2' });
      assert.equal(locationResponse.status, 500);
      assert.equal(await locationResponse.text(), 'Internal server error');
    } finally {
      db.exec('DROP TRIGGER audit_boom');
    }
    assert.equal(assetRow(db, asset.id).status, 'TERSEDIA', 'the status must not survive a failed audit');
    assert.equal(assetRow(db, asset.id).room_id, 'room-lab-1', 'the location must not survive a failed audit');
    assert.equal(eventCount(db), 1);
    assert.equal(db.isTransaction, false, 'the connection must not stay in a transaction');
    // Later changes still work, proving the rollback left a usable connection.
    // The location move goes first: once the status is PERBAIKAN the asset may no longer move
    // (SPEC §5, DECISION C - location changes need TERSEDIA).
    assert.equal((await patchLocation(baseUrl, staff, asset.id, { roomId: 'room-lab-2' })).status, 200);
    assert.equal((await patchStatus(baseUrl, staff, asset.id, { toStatus: 'PERBAIKAN' })).status, 200);
    assert.equal(eventCount(db), 3);
  });
});

// --- Validation and 404 -----------------------------------------------------------------------------------------

test('PATCH status validates the body and answers 404 for an unknown asset', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const peminjam = await login(baseUrl, 'peminjam.dummy');
    const created = await createAsset(baseUrl, staff, VALID_BODY);
    const asset = (await created.json()).asset;

    // The id decides 404 before any body rule.
    const unknown = await patchStatus(baseUrl, staff, 'asset-tidak-ada', { toStatus: 'PERBAIKAN' });
    assert.equal(unknown.status, 404);
    assert.equal(await unknown.text(), 'Not found');
    const unknownAnon = await patchStatus(baseUrl, undefined, 'asset-tidak-ada', { toStatus: 'PERBAIKAN' });
    assert.equal(unknownAnon.status, 401, 'authentication still precedes the 404');
    const unknownForbidden = await patchStatus(baseUrl, peminjam, 'asset-tidak-ada', { toStatus: 'PERBAIKAN' });
    assert.equal(unknownForbidden.status, 403, 'authorization still precedes the 404');

    const cases = [
      [{}, 'missing toStatus'],
      [{ toStatus: 'HILANG' }, 'unknown status'],
      [{ toStatus: '' }, 'empty status'],
      [{ toStatus: 42 }, 'non-string status'],
      [{ toStatus: 'PERBAIKAN', status: 'RUSAK' }, 'extra field'],
      ['null', 'null body'],
      ['[]', 'array body'],
    ];
    for (const [body, label] of cases) {
      const response = await patchStatus(baseUrl, staff, asset.id, body);
      assert.equal(response.status, 400, label);
      assert.deepEqual(await response.json(), {
        error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' },
      });
    }
    const plain = await asUser(baseUrl, `/api/assets/${asset.id}/status`, staff, {
      method: 'PATCH',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ toStatus: 'PERBAIKAN' }),
    });
    assert.equal(plain.status, 415);
    assert.deepEqual(await plain.json(), {
      error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type harus application/json.' },
    });
    const oversize = await patchStatus(baseUrl, staff, asset.id, { toStatus: 'x'.repeat(17 * 1024) });
    assert.ok([400, 413].includes(oversize.status), `oversize answered ${oversize.status}`);
    assert.equal(assetRow(db, asset.id).status, 'TERSEDIA');
    assert.equal(eventCount(db), 1, 'refused changes must not write events');
  });
});

test('PATCH location validates the body and answers 404 for an unknown asset', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const created = await createAsset(baseUrl, staff, VALID_BODY);
    const asset = (await created.json()).asset;

    const unknown = await patchLocation(baseUrl, staff, 'asset-tidak-ada', { roomId: 'room-lab-2' });
    assert.equal(unknown.status, 404);
    assert.equal(await unknown.text(), 'Not found');

    const cases = [
      [{}, 'missing roomId'],
      [{ roomId: 42 }, 'non-string roomId'],
      [{ roomId: 'room-lab-2', status: 'RUSAK' }, 'extra field'],
      ['null', 'null body'],
      ['[]', 'array body'],
    ];
    for (const [body, label] of cases) {
      const response = await patchLocation(baseUrl, staff, asset.id, body);
      assert.equal(response.status, 400, label);
      assert.deepEqual(await response.json(), {
        error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' },
      });
    }
    const plain = await asUser(baseUrl, `/api/assets/${asset.id}/location`, staff, {
      method: 'PATCH',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ roomId: 'room-lab-2' }),
    });
    assert.equal(plain.status, 415);
    const oversize = await patchLocation(baseUrl, staff, asset.id, { roomId: 'x'.repeat(17 * 1024) });
    assert.ok([400, 413].includes(oversize.status), `oversize answered ${oversize.status}`);
    assert.equal(assetRow(db, asset.id).room_id, 'room-lab-1');
    assert.equal(eventCount(db), 1);
  });
});

test('no other method exists on the status and location paths', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const created = await createAsset(baseUrl, staff, VALID_BODY);
    const asset = (await created.json()).asset;
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      for (const path of [`/api/assets/${asset.id}/status`, `/api/assets/${asset.id}/location`]) {
        const response = await asUser(baseUrl, path, staff, { method });
        assert.equal(response.status, 404, `${method} ${path}`);
        assert.equal(await response.text(), 'Not found');
      }
    }
    assert.equal(assetRow(db, asset.id).status, 'TERSEDIA');
    assert.equal(eventCount(db), 1);
  });
});
