import assert from 'node:assert/strict';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URLSearchParams } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { hashPassword, seed } from '../src/db/seed.js';

const pagesDir = join(dirname(fileURLToPath(import.meta.url)), 'stubs/frontend/pages');
const PASSWORD = 'AvailableAssets!2026';
const STAMP = '2026-11-01T00:00:00.000Z';
const PASSWORD_HASH = hashPassword(PASSWORD);
// Must never appear in an availability response.
const SECRET_PATTERN = /password_hash|password|scrypt\$|@campusasset\.example|campusasset_session|responsibleUserId/;

const ROLE_USERS = [
  ['user-available-staff', 'available.staff', 'STAFF_LAPANGAN'],
  ['user-available-peminjam', 'available.peminjam', 'UNIT_PEMINJAM'],
  ['user-available-supervisor', 'available.supervisor', 'SUPERVISOR_SARPRAS'],
  ['user-available-admin', 'available.admin', 'SUPER_ADMIN'],
];

function freshDatabase() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  seed(db);
  const insertUser = db.prepare(
    `INSERT INTO users
       (id, username, display_name, email, password_hash, role, unit_id, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'unit-sarpras', 1, ?, ?)`,
  );
  for (const [id, username, role] of ROLE_USERS) {
    insertUser.run(
      id, username, `Akun Uji ${role}`, `${username}@campusasset.example`,
      PASSWORD_HASH, role, STAMP, STAMP,
    );
  }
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

const search = (baseUrl, cookie, params) => {
  const query = params instanceof URLSearchParams ? params : new URLSearchParams(params);
  return fetch(`${baseUrl}/api/assets/available?${query}`, {
    headers: cookie ? { cookie } : {},
  });
};

const searchIds = async (baseUrl, cookie, startAt, endAt) => {
  const response = await search(baseUrl, cookie, { startAt, endAt });
  assert.equal(response.status, 200, `${startAt}..${endAt}`);
  return (await response.json()).assets.map((asset) => asset.id);
};

function insertAsset(db, { id, number, status = 'TERSEDIA', roomId = 'room-lab-1' }) {
  db.prepare(
    `INSERT INTO assets
       (id, asset_number, name, category, unit_id, room_id, responsible_user_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'Elektronik', 'unit-sarpras', ?, 'user-staff', ?, ?, ?)`,
  ).run(id, number, `Aset Uji ${id}`, roomId, status, STAMP, STAMP);
}

function insertLoan(db, { id, assetId, status, startAt, endAt }) {
  db.prepare(
    `INSERT INTO loans
       (id, requester_user_id, unit_id, approver_user_id, purpose, start_at, end_at, status,
        rejection_reason, handed_over_at, handed_over_by_user_id, returned_at, returned_by_user_id,
        return_condition, is_late, created_at, updated_at)
     VALUES (?, 'user-peminjam', 'unit-fti', NULL, 'Peminjaman uji ketersediaan', ?, ?, ?,
             NULL, NULL, NULL, NULL, NULL, NULL, 0, ?, ?)`,
  ).run(id, startAt, endAt, status, STAMP, STAMP);
  db.prepare('INSERT INTO loan_items (loan_id, asset_id) VALUES (?, ?)').run(id, assetId);
}

const eventCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM audit_events').get().total;

// --- AC1: a free range lists every TERSEDIA asset, in assetNumber order, in the flat search shape ----------

test('GET /api/assets/available lists available assets ordered by assetNumber with the flat shape', async () => {
  await withServer(async ({ baseUrl, db }) => {
    insertAsset(db, { id: 'asset-unplaced', number: 'AST-000', roomId: null });
    insertAsset(db, { id: 'asset-late-number', number: 'AST-DUMMY-900' });
    const peminjam = await login(baseUrl, 'available.peminjam');

    const response = await search(baseUrl, peminjam, {
      startAt: '2026-12-20T00:00:00.000Z',
      endAt: '2026-12-22T00:00:00.000Z',
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text();
    assert.doesNotMatch(text, SECRET_PATTERN);
    const { assets } = JSON.parse(text);

    const numbers = assets.map((asset) => asset.assetNumber);
    assert.deepEqual(numbers, [...numbers].sort(), 'ordered by assetNumber');
    assert.deepEqual(assets.map((asset) => asset.id), [
      'asset-unplaced',
      'asset-laptop-01',
      'asset-laptop-02',
      'asset-proyektor-01',
      'asset-kamera-01',
      'asset-meja-01',
      'asset-late-number',
    ], 'every TERSEDIA seed asset appears; the PERBAIKAN seed asset does not');
    assert.deepEqual(Object.keys(assets[0]).sort(), [
      'assetNumber', 'category', 'id', 'name', 'roomId', 'roomLocation', 'roomName', 'unitId', 'unitName',
    ]);
    // An unplaced asset carries null room fields instead of disappearing or inventing a room.
    assert.deepEqual(assets[0], {
      id: 'asset-unplaced',
      assetNumber: 'AST-000',
      name: 'Aset Uji asset-unplaced',
      category: 'Elektronik',
      unitId: 'unit-sarpras',
      unitName: 'Unit Dummy Sarpras',
      roomId: null,
      roomName: null,
      roomLocation: null,
    });
    assert.deepEqual(assets[1], {
      id: 'asset-laptop-01',
      assetNumber: 'AST-DUMMY-001',
      name: 'Laptop Dummy 01',
      category: 'Elektronik',
      unitId: 'unit-sarpras',
      unitName: 'Unit Dummy Sarpras',
      roomId: 'room-lab-1',
      roomName: 'Ruang Dummy Lab 1',
      roomLocation: 'Gedung Dummy A',
    });
  });
});

// --- AC2 on seed data: the pending loan blocks, the returned loan does not, touching ends do not ----------

test('the seed MENUNGGU loan hides its asset on an overlapping range; touching ends stay available', async () => {
  await withServer(async ({ baseUrl }) => {
    const peminjam = await login(baseUrl, 'available.peminjam');

    // loan-dummy-pending: asset-proyektor-01, 2026-11-10T02:00Z .. 2026-11-12T02:00Z, MENUNGGU.
    const overlapping = await searchIds(
      baseUrl, peminjam, '2026-11-11T00:00:00.000Z', '2026-11-13T00:00:00.000Z',
    );
    assert.ok(!overlapping.includes('asset-proyektor-01'), 'a pending request already books the asset');
    assert.ok(overlapping.includes('asset-laptop-01'));

    // Half-open overlap: starting exactly when the loan ends, or ending exactly when it starts,
    // is not a conflict, so back-to-back borrowing stays possible.
    const after = await searchIds(
      baseUrl, peminjam, '2026-11-12T02:00:00.000Z', '2026-11-13T02:00:00.000Z',
    );
    assert.ok(after.includes('asset-proyektor-01'), 'touching the loan end does not block');
    const before = await searchIds(
      baseUrl, peminjam, '2026-11-09T02:00:00.000Z', '2026-11-10T02:00:00.000Z',
    );
    assert.ok(before.includes('asset-proyektor-01'), 'touching the loan start does not block');

    // loan-dummy-returned (DIKEMBALIKAN, 2026-10-01..2026-10-03) never hides its assets.
    const returned = await searchIds(
      baseUrl, peminjam, '2026-10-01T00:00:00.000Z', '2026-10-04T00:00:00.000Z',
    );
    assert.ok(returned.includes('asset-laptop-01'));
    assert.ok(returned.includes('asset-kamera-01'));
  });
});

// --- AC2 matrix: blocking vs non-blocking loan statuses ---------------------------------------------------

test('only MENUNGGU, DISETUJUI, and DISERAHKAN loans hide an asset', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const statuses = ['MENUNGGU', 'DISETUJUI', 'DISERAHKAN', 'DITOLAK', 'DIBATALKAN', 'DIKEMBALIKAN'];
    statuses.forEach((status, index) => {
      const assetId = `asset-loan-${status.toLowerCase()}`;
      insertAsset(db, { id: assetId, number: `AST-T${index}` });
      insertLoan(db, {
        id: `loan-${status.toLowerCase()}`,
        assetId,
        status,
        startAt: '2026-12-20T00:00:00.000Z',
        endAt: '2026-12-22T00:00:00.000Z',
      });
    });
    const peminjam = await login(baseUrl, 'available.peminjam');
    const ids = await searchIds(
      baseUrl, peminjam, '2026-12-20T00:00:00.000Z', '2026-12-22T00:00:00.000Z',
    );
    for (const status of ['MENUNGGU', 'DISETUJUI', 'DISERAHKAN']) {
      assert.ok(!ids.includes(`asset-loan-${status.toLowerCase()}`), `${status} blocks`);
    }
    for (const status of ['DITOLAK', 'DIBATALKAN', 'DIKEMBALIKAN']) {
      assert.ok(ids.includes(`asset-loan-${status.toLowerCase()}`), `${status} does not block`);
    }
  });
});

// --- AC1/AC2: a non-TERSEDIA asset never appears, even when its loan ends before the range ----------------

test('DIPINJAM, PERBAIKAN, and RUSAK assets never appear in availability results', async () => {
  await withServer(async ({ baseUrl, db }) => {
    insertAsset(db, { id: 'asset-borrowed', number: 'AST-T10', status: 'DIPINJAM' });
    // The running loan ends before the searched range; the asset still stays hidden because
    // availability does not predict a return (SPEC-US-07 decision A).
    insertLoan(db, {
      id: 'loan-borrowed',
      assetId: 'asset-borrowed',
      status: 'DISERAHKAN',
      startAt: '2026-12-18T00:00:00.000Z',
      endAt: '2026-12-19T00:00:00.000Z',
    });
    insertAsset(db, { id: 'asset-repair', number: 'AST-T11', status: 'PERBAIKAN', roomId: null });
    insertAsset(db, { id: 'asset-broken', number: 'AST-T12', status: 'RUSAK' });

    const peminjam = await login(baseUrl, 'available.peminjam');
    const ids = await searchIds(
      baseUrl, peminjam, '2026-12-20T00:00:00.000Z', '2026-12-22T00:00:00.000Z',
    );
    assert.ok(!ids.includes('asset-borrowed'), 'DIPINJAM stays hidden for a later range');
    assert.ok(!ids.includes('asset-repair'));
    assert.ok(!ids.includes('asset-broken'));
    assert.ok(!ids.includes('asset-proyektor-02'), 'the PERBAIKAN seed asset stays hidden');
    assert.ok(ids.includes('asset-laptop-01'));
  });
});

// --- Overlap geometry: every partial overlap blocks; disjoint and touching ranges do not ------------------

test('every partial overlap blocks, while disjoint and touching ranges do not', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const cases = [
      // [suffix, loan start, loan end, available on 2026-12-20..2026-12-22?]
      ['starts-before-ends-inside', '2026-12-19T00:00:00.000Z', '2026-12-21T00:00:00.000Z', false],
      ['starts-inside-ends-after', '2026-12-21T00:00:00.000Z', '2026-12-23T00:00:00.000Z', false],
      ['inside-search', '2026-12-20T12:00:00.000Z', '2026-12-21T12:00:00.000Z', false],
      ['contains-search', '2026-12-19T00:00:00.000Z', '2026-12-23T00:00:00.000Z', false],
      ['ends-at-search-start', '2026-12-18T00:00:00.000Z', '2026-12-20T00:00:00.000Z', true],
      ['starts-at-search-end', '2026-12-22T00:00:00.000Z', '2026-12-23T00:00:00.000Z', true],
      ['before-search', '2026-12-16T00:00:00.000Z', '2026-12-18T00:00:00.000Z', true],
      ['after-search', '2026-12-23T00:00:00.000Z', '2026-12-24T00:00:00.000Z', true],
    ];
    cases.forEach(([suffix, startAt, endAt], index) => {
      const assetId = `asset-overlap-${suffix}`;
      insertAsset(db, { id: assetId, number: `AST-T2${index}` });
      insertLoan(db, { id: `loan-overlap-${suffix}`, assetId, status: 'DISETUJUI', startAt, endAt });
    });

    const peminjam = await login(baseUrl, 'available.peminjam');
    const ids = await searchIds(
      baseUrl, peminjam, '2026-12-20T00:00:00.000Z', '2026-12-22T00:00:00.000Z',
    );
    for (const [suffix, , , available] of cases) {
      assert.equal(ids.includes(`asset-overlap-${suffix}`), available, suffix);
    }
  });
});

// --- Range validation: 400 naming the parameter; past ranges stay allowed ---------------------------------

test('GET /api/assets/available validates the range and names the offending parameter', async () => {
  await withServer(async ({ baseUrl }) => {
    const peminjam = await login(baseUrl, 'available.peminjam');
    const validStart = '2026-12-20T00:00:00.000Z';
    const validEnd = '2026-12-22T00:00:00.000Z';
    const cases = [
      [new URLSearchParams(), 'Parameter startAt dan endAt wajib diisi.'],
      [new URLSearchParams({ startAt: validStart }), 'Parameter endAt wajib diisi.'],
      [new URLSearchParams({ endAt: validEnd }), 'Parameter startAt wajib diisi.'],
      [new URLSearchParams({ startAt: 'besok', endAt: validEnd }), 'Parameter startAt tidak valid.'],
      [new URLSearchParams({ startAt: validStart, endAt: '2026-12-22' }), 'Parameter endAt tidak valid.'],
      // No zone: read in server-local time it would silently shift the range, so it is refused.
      [new URLSearchParams({ startAt: '2026-12-20T09:00:00', endAt: validEnd }), 'Parameter startAt tidak valid.'],
      [new URLSearchParams({ startAt: '2026-02-30T09:00:00Z', endAt: validEnd }), 'Parameter startAt tidak valid.'],
      [new URLSearchParams({ startAt: 'x'.repeat(129), endAt: validEnd }), 'Parameter startAt tidak valid.'],
      [new URLSearchParams({ startAt: 'x', endAt: 'y' }), 'Parameter startAt dan endAt tidak valid.'],
      [new URLSearchParams({ startAt: validStart, endAt: validStart }), 'Parameter endAt harus setelah startAt.'],
      [new URLSearchParams({ startAt: validEnd, endAt: validStart }), 'Parameter endAt harus setelah startAt.'],
    ];
    const repeated = new URLSearchParams({ endAt: validEnd });
    repeated.append('startAt', validStart);
    repeated.append('startAt', validStart);
    cases.push([repeated, 'Parameter startAt tidak valid.']);

    for (const [params, message] of cases) {
      const response = await search(baseUrl, peminjam, params);
      assert.equal(response.status, 400, message);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), { error: { code: 'VALIDATION_ERROR', message } });
    }

    // A past range is a valid search (the seed ranges stay usable for smoke and QA).
    const past = await search(baseUrl, peminjam, {
      startAt: '2026-10-01T00:00:00.000Z',
      endAt: '2026-10-02T00:00:00.000Z',
    });
    assert.equal(past.status, 200);
  });
});

// --- Zone offsets are normalised to UTC before comparing ---------------------------------------------------

test('a zone offset is normalised to UTC, giving the same result as its Z form', async () => {
  await withServer(async ({ baseUrl }) => {
    const peminjam = await login(baseUrl, 'available.peminjam');
    // 09:00+07:00 is 02:00Z: this range overlaps loan-dummy-pending (10 Nov 02:00Z .. 12 Nov 02:00Z).
    const overlapping = await searchIds(
      baseUrl, peminjam, '2026-11-11T09:00:00+07:00', '2026-11-12T09:00:00+07:00',
    );
    assert.ok(!overlapping.includes('asset-proyektor-01'), 'the offset form still sees the conflict');
    // Starting exactly at the loan end in +07:00 form touches it, so the asset is available.
    const touching = await searchIds(
      baseUrl, peminjam, '2026-11-12T09:00:00+07:00', '2026-11-13T09:00:00+07:00',
    );
    assert.ok(touching.includes('asset-proyektor-01'), 'the offset boundary is not shifted');
  });
});

// --- Role matrix: anonymous 401, every logged-in role 200, and searching changes nothing -------------------

test('every logged-in role may search; anonymous gets 401 and searching writes no audit', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const range = { startAt: '2026-12-20T00:00:00.000Z', endAt: '2026-12-22T00:00:00.000Z' };
    const anon = await search(baseUrl, undefined, range);
    assert.equal(anon.status, 401);
    assert.deepEqual(await anon.json(), {
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Silakan login terlebih dahulu.' },
    });

    const assetsBefore = db.prepare('SELECT COUNT(*) AS total FROM assets').get().total;
    const loansBefore = db.prepare('SELECT COUNT(*) AS total FROM loans').get().total;
    for (const [, username, role] of ROLE_USERS) {
      const cookie = await login(baseUrl, username);
      const response = await search(baseUrl, cookie, range);
      assert.equal(response.status, 200, role);
      assert.equal((await response.json()).assets.length, 5, role);
    }
    assert.equal(eventCount(db), 0, 'searching must not write audit events');
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM assets').get().total, assetsBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM loans').get().total, loansBefore);
  });
});

// --- AC3 server side: nothing available is 200 with an empty list, not an error ----------------------------

test('a range with nothing available answers 200 with an empty list', async () => {
  await withServer(async ({ baseUrl, db }) => {
    db.exec("UPDATE assets SET status = 'PERBAIKAN' WHERE status = 'TERSEDIA'");
    const peminjam = await login(baseUrl, 'available.peminjam');
    const response = await search(baseUrl, peminjam, {
      startAt: '2026-12-20T00:00:00.000Z',
      endAt: '2026-12-22T00:00:00.000Z',
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { assets: [] });
  });
});
