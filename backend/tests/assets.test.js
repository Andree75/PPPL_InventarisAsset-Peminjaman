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
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ASSET_NUMBER = /^AST-\d{3,}$/;
// Must never appear in an asset or reference response.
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

const eventCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total;
const assetCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM assets').get().total;
const assetRow = (db, id) => db.prepare('SELECT * FROM assets WHERE id = ?').get(id);

// --- Migration 003: the audit table is rebuilt, not dropped ----------------------------------------------

test('migration 003 rebuilds the audit table without losing rows or triggers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'campusasset-mig-'));
  try {
    const source = resolve(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
    copyFileSync(join(source, '001_init.sql'), join(dir, '001_init.sql'));
    copyFileSync(join(source, '002_audit_events.sql'), join(dir, '002_audit_events.sql'));
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, dir);
    seed(db);
    // One event under the old schema, then apply 003 on top of it.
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

    copyFileSync(join(source, '003_audit_asset_create.sql'), join(dir, '003_audit_asset_create.sql'));
    migrate(db, dir);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get().total, 3);
    assert.deepEqual(db.prepare('SELECT * FROM audit_events').get(), original, 'the rebuild must keep existing rows');
    const triggers = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events' ORDER BY name",
    ).all().map((row) => row.name);
    assert.deepEqual(triggers, ['audit_events_no_delete', 'audit_events_no_rewrite', 'audit_events_no_update']);
    // The new action is accepted now, and the old guards still refuse rewrites.
    audit.withAudit(() => audit.append({
      action: 'ASSET_CREATE',
      actor,
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { assetNumber: { before: null, after: 'AST-001' } },
      createdAt: nowIso(),
    }));
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total, 2);
    assert.throws(() => db.exec('DELETE FROM audit_events'), /append-only/);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the audit service accepts ASSET_CREATE and still rejects unknown actions', () => {
  const db = freshDatabase();
  const audit = createAuditLog(db);
  audit.withAudit(() => audit.append({
    action: 'ASSET_CREATE',
    actor: db.prepare('SELECT * FROM users WHERE username = ?').get('staff.dummy'),
    entityType: 'ASSET',
    entityId: 'asset-laptop-01',
    changes: { assetNumber: { before: null, after: 'AST-001' } },
    createdAt: nowIso(),
  }));
  assert.equal(eventCount(db), 1);
  assert.throws(
    () => audit.append({
      action: 'ASSET_DELETE',
      actor: db.prepare('SELECT * FROM users WHERE username = ?').get('staff.dummy'),
      entityType: 'ASSET',
      entityId: 'asset-laptop-01',
      changes: { assetNumber: { before: 'AST-001', after: null } },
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

// --- AC1: registration writes the asset and exactly one ASSET_CREATE event ---------------------------------

test('staff can register an asset and the audit event carries every field', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const response = await createAsset(baseUrl, staff, VALID_BODY);
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['asset']);
    const asset = body.asset;
    assert.match(asset.id, UUID_V4);
    assert.equal(asset.assetNumber, 'AST-001');
    assert.deepEqual(
      {
        name: asset.name,
        category: asset.category,
        unitId: asset.unitId,
        roomId: asset.roomId,
        responsibleUserId: asset.responsibleUserId,
        status: asset.status,
      },
      {
        name: 'Laptop Baru 01',
        category: 'Elektronik',
        unitId: 'unit-sarpras',
        roomId: 'room-lab-1',
        responsibleUserId: 'user-staff',
        status: 'TERSEDIA',
      },
    );
    assert.deepEqual(Object.keys(asset).sort(), [
      'assetNumber', 'category', 'createdAt', 'id', 'name', 'responsibleUserId', 'roomId', 'status', 'unitId',
      'updatedAt',
    ]);
    assert.doesNotMatch(JSON.stringify(body), SECRET_PATTERN);

    // The stored row agrees with the response, and one timestamp is shared with the event.
    const stored = assetRow(db, asset.id);
    assert.equal(stored.asset_number, 'AST-001');
    assert.equal(stored.status, 'TERSEDIA');
    assert.equal(stored.created_at, asset.createdAt);
    assert.equal(stored.updated_at, asset.updatedAt);

    assert.equal(eventCount(db), 1);
    const event = db.prepare('SELECT * FROM audit_events').get();
    assert.equal(event.action, 'ASSET_CREATE');
    assert.equal(event.actor_username, 'staff.dummy');
    assert.equal(event.actor_role, 'STAFF_LAPANGAN');
    assert.equal(event.entity_type, 'ASSET');
    assert.equal(event.entity_id, asset.id);
    assert.equal(event.created_at, asset.createdAt);
    assert.deepEqual(JSON.parse(event.changes), {
      assetNumber: { before: null, after: 'AST-001' },
      name: { before: null, after: 'Laptop Baru 01' },
      category: { before: null, after: 'Elektronik' },
      unitId: { before: null, after: 'unit-sarpras' },
      roomId: { before: null, after: 'room-lab-1' },
      responsibleUserId: { before: null, after: 'user-staff' },
      status: { before: null, after: 'TERSEDIA' },
    });
  });
});

test('supervisor can register too and asset numbers rise in sequence', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const supervisor = await login(baseUrl, 'supervisor.dummy');
    const staff = await login(baseUrl, 'staff.dummy');
    // Seed rows are AST-DUMMY-001..006: they must not count, so the first created asset is AST-001.
    const first = await (await createAsset(baseUrl, supervisor, VALID_BODY)).json();
    assert.equal(first.asset.assetNumber, 'AST-001');
    const second = await (await createAsset(baseUrl, staff, { ...VALID_BODY, name: 'Laptop Baru 02' })).json();
    assert.equal(second.asset.assetNumber, 'AST-002');
    assert.match(second.asset.assetNumber, ASSET_NUMBER);
    assert.equal(assetCount(db), 8);
    assert.equal(eventCount(db), 2);
  });
});

// --- AC2: validation names the missing field ----------------------------------------------------------------

test('missing fields are named all at once', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const allMissing = await createAsset(baseUrl, staff, {});
    assert.equal(allMissing.status, 400);
    assert.deepEqual(await allMissing.json(), {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Field wajib belum diisi: Nama aset, Kategori, Unit, Lokasi, Penanggung jawab.',
      },
    });
    const onlyName = await createAsset(baseUrl, staff, { name: 'Laptop Baru 01' });
    assert.equal(onlyName.status, 400);
    assert.deepEqual(await onlyName.json(), {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Field wajib belum diisi: Kategori, Unit, Lokasi, Penanggung jawab.',
      },
    });
    // Whitespace-only counts as missing.
    const blankCategory = await createAsset(baseUrl, staff, { ...VALID_BODY, category: '   ' });
    assert.equal(blankCategory.status, 400);
    assert.deepEqual(await blankCategory.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Kategori.' },
    });
    assert.equal(assetCount(db), 6, 'a refused create must not add an asset');
    assert.equal(eventCount(db), 0);
  });
});

test('unknown references are refused naming the field', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const cases = [
      [{ ...VALID_BODY, unitId: 'unit-tidak-ada' }, 'Unit tidak ditemukan.'],
      [{ ...VALID_BODY, roomId: 'room-tidak-ada' }, 'Lokasi tidak ditemukan.'],
      [{ ...VALID_BODY, responsibleUserId: 'user-tidak-ada' }, 'Penanggung jawab tidak ditemukan atau tidak aktif.'],
    ];
    for (const [body, message] of cases) {
      const response = await createAsset(baseUrl, staff, body);
      assert.equal(response.status, 400, message);
      assert.deepEqual(await response.json(), { error: { code: 'VALIDATION_ERROR', message } });
    }
    // An inactive user cannot be made responsible; an inactive room cannot be the location.
    db.prepare("UPDATE users SET is_active = 0 WHERE id = 'user-peminjam'").run();
    const inactiveUser = await createAsset(baseUrl, staff, { ...VALID_BODY, responsibleUserId: 'user-peminjam' });
    assert.equal(inactiveUser.status, 400);
    assert.deepEqual(await inactiveUser.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Penanggung jawab tidak ditemukan atau tidak aktif.' },
    });
    db.prepare("UPDATE rooms SET is_active = 0 WHERE id = 'room-lab-2'").run();
    const inactiveRoom = await createAsset(baseUrl, staff, { ...VALID_BODY, roomId: 'room-lab-2' });
    assert.equal(inactiveRoom.status, 400);
    assert.deepEqual(await inactiveRoom.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Lokasi tidak ditemukan.' },
    });
    assert.equal(assetCount(db), 6);
    assert.equal(eventCount(db), 0);
  });
});

test('the client cannot supply the asset number or extra fields', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const withNumber = await createAsset(baseUrl, staff, { ...VALID_BODY, assetNumber: 'AST-999' });
    assert.equal(withNumber.status, 400);
    assert.deepEqual(await withNumber.json(), {
      error: { code: 'VALIDATION_ERROR', message: 'Body request tidak valid.' },
    });
    const extraField = await createAsset(baseUrl, staff, { ...VALID_BODY, status: 'RUSAK' });
    assert.equal(extraField.status, 400);
    const wrongType = await createAsset(baseUrl, staff, { ...VALID_BODY, name: 42 });
    assert.equal(wrongType.status, 400);
    const nullBody = await createAsset(baseUrl, staff, 'null');
    assert.equal(nullBody.status, 400);
    const arrayBody = await createAsset(baseUrl, staff, '[]');
    assert.equal(arrayBody.status, 400);
    assert.equal(assetCount(db), 6);
    assert.equal(eventCount(db), 0);
  });
});

test('non-JSON bodies are refused with 415 and oversize bodies with 400 or 413', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const plain = await asUser(baseUrl, '/api/assets', staff, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify(VALID_BODY),
    });
    assert.equal(plain.status, 415);
    assert.deepEqual(await plain.json(), {
      error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type harus application/json.' },
    });
    const oversize = await createAsset(baseUrl, staff, { ...VALID_BODY, name: 'x'.repeat(17 * 1024) });
    assert.ok([400, 413].includes(oversize.status), `oversize answered ${oversize.status}`);
    assert.equal(assetCount(db), 6);
    assert.equal(eventCount(db), 0);
  });
});

// --- AC1: a failed audit insert rolls the asset back ----------------------------------------------------------

test('a failed audit insert rolls the asset back and answers 500', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    db.exec("CREATE TEMP TRIGGER audit_boom BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'boom'); END");
    try {
      const response = await createAsset(baseUrl, staff, VALID_BODY);
      assert.equal(response.status, 500);
      assert.equal(await response.text(), 'Internal server error');
    } finally {
      db.exec('DROP TRIGGER audit_boom');
    }
    assert.equal(assetCount(db), 6, 'the asset must not survive a failed audit');
    assert.equal(eventCount(db), 0);
    assert.equal(db.isTransaction, false, 'the connection must not stay in a transaction');
    // A later create still works, proving the rollback left a usable connection.
    const retry = await createAsset(baseUrl, staff, VALID_BODY);
    assert.equal(retry.status, 201);
    assert.equal((await retry.json()).asset.assetNumber, 'AST-001');
  });
});

// --- AC3: the number stays unique, and no API path accepts one from the client --------------------------------

test('a duplicate asset_number is rejected by the database UNIQUE constraint', () => {
  const db = freshDatabase();
  assert.throws(
    () => db.prepare(
      `INSERT INTO assets (id, asset_number, name, category, unit_id, room_id, responsible_user_id, status, created_at, updated_at)
       VALUES ('asset-dupe', 'AST-DUMMY-001', 'Duplikat', 'Elektronik', 'unit-sarpras', 'room-lab-1', 'user-staff', 'TERSEDIA', 'x', 'x')`,
    ).run(),
    /UNIQUE constraint failed: assets\.asset_number/,
  );
  assert.equal(assetCount(db), 6);
  db.close();
});

// --- AC4: role matrix, no side effects on refusal --------------------------------------------------------------

test('only staff and supervisor may create; other roles and anonymous cannot', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const supervisor = await login(baseUrl, 'supervisor.dummy');
    const peminjam = await login(baseUrl, 'peminjam.dummy');
    const admin = await login(baseUrl, 'admin.dummy');

    const anon = await createAsset(baseUrl, undefined, VALID_BODY);
    assert.equal(anon.status, 401);
    assert.deepEqual(await anon.json(), {
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Silakan login terlebih dahulu.' },
    });
    for (const [cookie, label] of [[peminjam, 'peminjam'], [admin, 'admin']]) {
      const refused = await createAsset(baseUrl, cookie, VALID_BODY);
      assert.equal(refused.status, 403, label);
      assert.deepEqual(await refused.json(), {
        error: { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' },
      });
    }
    // A forged role claim in a header or in the body never raises access.
    const forgedHeader = await asUser(baseUrl, '/api/assets', peminjam, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-role': 'STAFF_LAPANGAN' },
      body: JSON.stringify(VALID_BODY),
    });
    assert.equal(forgedHeader.status, 403);
    const forgedBody = await createAsset(baseUrl, peminjam, { ...VALID_BODY, role: 'SUPER_ADMIN' });
    assert.equal(forgedBody.status, 403);

    assert.equal((await createAsset(baseUrl, staff, VALID_BODY)).status, 201);
    assert.equal((await createAsset(baseUrl, supervisor, { ...VALID_BODY, name: 'Laptop Baru 02' })).status, 201);
    assert.equal(assetCount(db), 8);
    assert.equal(eventCount(db), 2);
  });
});

// --- Reference lists (SPEC §4) ----------------------------------------------------------------------------------

test('reference lists return public fields in deterministic order', async () => {
  await withServer(async ({ baseUrl }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    const units = await asUser(baseUrl, '/api/reference/units', staff);
    assert.equal(units.status, 200);
    assert.equal(units.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await units.json(), {
      units: [
        { id: 'unit-feb', code: 'FEB', name: 'Unit Dummy FEB' },
        { id: 'unit-fti', code: 'FTI', name: 'Unit Dummy FTI' },
        { id: 'unit-sarpras', code: 'SARPRAS', name: 'Unit Dummy Sarpras' },
        { id: 'unit-umum', code: 'UMUM', name: 'Unit Dummy Umum' },
      ],
    });
    const rooms = await asUser(baseUrl, '/api/reference/rooms', staff);
    assert.equal(rooms.status, 200);
    assert.deepEqual(await rooms.json(), {
      rooms: [
        { id: 'room-lab-1', code: 'R-01', name: 'Ruang Dummy Lab 1', location: 'Gedung Dummy A' },
        { id: 'room-lab-2', code: 'R-02', name: 'Ruang Dummy Lab 2', location: 'Gedung Dummy A' },
        { id: 'room-aula', code: 'R-03', name: 'Ruang Dummy Aula', location: 'Gedung Dummy B' },
      ],
    });
    const users = await asUser(baseUrl, '/api/reference/users', staff);
    assert.equal(users.status, 200);
    const usersBody = await users.json();
    assert.deepEqual(usersBody, {
      users: [
        { id: 'user-admin', username: 'admin.dummy', displayName: 'Akun Dummy Admin', role: 'SUPER_ADMIN', unitId: null },
        { id: 'user-peminjam', username: 'peminjam.dummy', displayName: 'Akun Dummy Peminjam', role: 'UNIT_PEMINJAM', unitId: 'unit-fti' },
        { id: 'user-staff', username: 'staff.dummy', displayName: 'Akun Dummy Staff', role: 'STAFF_LAPANGAN', unitId: 'unit-sarpras' },
        { id: 'user-supervisor', username: 'supervisor.dummy', displayName: 'Akun Dummy Supervisor', role: 'SUPERVISOR_SARPRAS', unitId: 'unit-sarpras' },
      ],
    });
    assert.doesNotMatch(JSON.stringify(usersBody), SECRET_PATTERN);
  });
});

test('reference lists refuse anonymous and other roles', async () => {
  await withServer(async ({ baseUrl }) => {
    const supervisor = await login(baseUrl, 'supervisor.dummy');
    const peminjam = await login(baseUrl, 'peminjam.dummy');
    const admin = await login(baseUrl, 'admin.dummy');
    for (const path of ['/api/reference/units', '/api/reference/rooms', '/api/reference/users']) {
      assert.equal((await asUser(baseUrl, path)).status, 401, `${path} anon`);
      assert.equal((await asUser(baseUrl, path, peminjam)).status, 403, `${path} peminjam`);
      assert.equal((await asUser(baseUrl, path, admin)).status, 403, `${path} admin`);
      assert.equal((await asUser(baseUrl, path, supervisor)).status, 200, `${path} supervisor`);
    }
  });
});

test('no write method exists on the reference lists and no GET exists on assets', async () => {
  await withServer(async ({ baseUrl }) => {
    const staff = await login(baseUrl, 'staff.dummy');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const path of ['/api/reference/units', '/api/reference/rooms', '/api/reference/users']) {
        const response = await asUser(baseUrl, path, staff, { method });
        assert.equal(response.status, 404, `${method} ${path}`);
        assert.equal(await response.text(), 'Not found');
      }
    }
    const getAssets = await asUser(baseUrl, '/api/assets', staff);
    assert.equal(getAssets.status, 404);
    assert.equal(await getAssets.text(), 'Not found');
  });
});
