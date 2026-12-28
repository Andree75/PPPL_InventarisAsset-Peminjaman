import assert from 'node:assert/strict';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { hashPassword, seed } from '../src/db/seed.js';

const pagesDir = join(dirname(fileURLToPath(import.meta.url)), 'stubs/frontend/pages');
const PASSWORD = 'LoanRequest!2026';
const STAMP = '2026-11-01T00:00:00.000Z';
const PASSWORD_HASH = hashPassword(PASSWORD);
// Must never appear in a loan response: no credentials, no other requester's identity.
const SECRET_PATTERN = /password_hash|password|scrypt\$|@campusasset\.example|campusasset_session|requester/;

// A past start is rejected (SPEC-US-08 decision B), so every range is derived from the run time
// instead of fixed calendar dates that would age into the past.
const DAY_MS = 24 * 60 * 60 * 1000;
const at = (daysFromNow) => new Date(Date.now() + daysFromNow * DAY_MS).toISOString();

const ROLE_USERS = [
  ['user-loan-staff', 'loan.staff', 'STAFF_LAPANGAN', 'unit-sarpras'],
  ['user-loan-peminjam', 'loan.peminjam', 'UNIT_PEMINJAM', 'unit-fti'],
  ['user-loan-peminjam-lain', 'loan.peminjam.lain', 'UNIT_PEMINJAM', 'unit-feb'],
  ['user-loan-peminjam-tanpa-unit', 'loan.peminjam.tanpa.unit', 'UNIT_PEMINJAM', null],
  ['user-loan-supervisor', 'loan.supervisor', 'SUPERVISOR_SARPRAS', 'unit-sarpras'],
  ['user-loan-admin', 'loan.admin', 'SUPER_ADMIN', 'unit-sarpras'],
];

function freshDatabase() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  seed(db);
  const insertUser = db.prepare(
    `INSERT INTO users
       (id, username, display_name, email, password_hash, role, unit_id, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  );
  for (const [id, username, role, unitId] of ROLE_USERS) {
    insertUser.run(
      id, username, `Akun Uji ${role}`, `${username}@campusasset.example`,
      PASSWORD_HASH, role, unitId, STAMP, STAMP,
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

const submit = (baseUrl, cookie, body) => fetch(`${baseUrl}/api/loans`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});

const mine = (baseUrl, cookie) => fetch(`${baseUrl}/api/loans/mine`, {
  headers: cookie ? { cookie } : {},
});

const validBody = (overrides = {}) => ({
  assetId: 'asset-laptop-01',
  purpose: 'Peminjaman uji US-08',
  startAt: at(7),
  endAt: at(9),
  ...overrides,
});

function insertAsset(db, { id, number, status = 'TERSEDIA' }) {
  db.prepare(
    `INSERT INTO assets
       (id, asset_number, name, category, unit_id, room_id, responsible_user_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'Elektronik', 'unit-sarpras', 'room-lab-1', 'user-staff', ?, ?, ?)`,
  ).run(id, number, `Aset Uji ${id}`, status, STAMP, STAMP);
}

function insertLoan(db, { id, assetId, status, startAt, endAt, requester = 'user-peminjam', createdAt = STAMP }) {
  db.prepare(
    `INSERT INTO loans
       (id, requester_user_id, unit_id, approver_user_id, purpose, start_at, end_at, status,
        rejection_reason, handed_over_at, handed_over_by_user_id, returned_at, returned_by_user_id,
        return_condition, is_late, created_at, updated_at)
     VALUES (?, ?, 'unit-fti', NULL, 'Peminjaman uji bentrok', ?, ?, ?,
             NULL, NULL, NULL, NULL, NULL, NULL, 0, ?, ?)`,
  ).run(id, requester, startAt, endAt, status, createdAt, createdAt);
  db.prepare('INSERT INTO loan_items (loan_id, asset_id) VALUES (?, ?)').run(id, assetId);
}

const loanCount = (db) => db.prepare('SELECT COUNT(*) AS total FROM loans').get().total;
const auditCount = (db, action) => db
  .prepare('SELECT COUNT(*) AS total FROM audit_events WHERE action = ?').get(action).total;

// --- AC1: a free TERSEDIA asset is accepted as MENUNGGU, audited, and listed only for its borrower --

test('POST /api/loans accepts a free asset as MENUNGGU without changing the asset status', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const peminjam = await login(baseUrl, 'loan.peminjam');
    const body = validBody();

    const response = await submit(baseUrl, peminjam, body);
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text();
    assert.doesNotMatch(text, SECRET_PATTERN);
    const { loan } = JSON.parse(text);
    assert.deepEqual(Object.keys(loan).sort(), [
      'assetId', 'createdAt', 'endAt', 'id', 'purpose', 'startAt', 'status',
    ]);
    assert.equal(loan.assetId, 'asset-laptop-01');
    assert.equal(loan.purpose, body.purpose);
    assert.equal(loan.startAt, body.startAt);
    assert.equal(loan.endAt, body.endAt);
    assert.equal(loan.status, 'MENUNGGU');

    const row = db.prepare('SELECT * FROM loans WHERE id = ?').get(loan.id);
    assert.equal(row.requester_user_id, 'user-loan-peminjam', 'requester comes from the session');
    assert.equal(row.unit_id, 'unit-fti', 'unit comes from the account, never from the body');
    assert.equal(
      db.prepare('SELECT COUNT(*) AS total FROM loan_items WHERE loan_id = ?').get(loan.id).total,
      1,
      'one submission writes exactly one loan item',
    );
    assert.equal(
      db.prepare('SELECT status FROM assets WHERE id = ?').get('asset-laptop-01').status,
      'TERSEDIA',
      'a submission does not change the asset status',
    );
    const event = db.prepare(
      "SELECT * FROM audit_events WHERE action = 'LOAN_CREATE' AND entity_id = ?",
    ).get(loan.id);
    assert.ok(event, 'LOAN_CREATE audit event exists');
    assert.equal(event.entity_type, 'LOAN');
    assert.equal(event.actor_username, 'loan.peminjam');
    // Migration 006 rebuilt the table; the append-only guards must survive it.
    assert.throws(() => db.exec('DELETE FROM audit_events'), /append-only/);

    const own = await mine(baseUrl, peminjam);
    assert.equal(own.status, 200);
    assert.equal(own.headers.get('cache-control'), 'no-store');
    const ownLoans = (await own.json()).loans;
    assert.deepEqual(ownLoans.map((entry) => entry.id), [loan.id]);

    const other = await login(baseUrl, 'loan.peminjam.lain');
    const otherLoans = (await (await mine(baseUrl, other)).json()).loans;
    assert.deepEqual(otherLoans, [], 'another borrower never sees this submission');
  });
});

// --- AC2: the US-07 blocking definition decides, including partial overlap and touching ends --------

test('MENUNGGU, DISETUJUI, and DISERAHKAN loans reject an overlapping submission with 409', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const peminjam = await login(baseUrl, 'loan.peminjam');
    const assets = [
      ['asset-block-menunggu', 'AST-910', 'MENUNGGU'],
      ['asset-block-disetujui', 'AST-911', 'DISETUJUI'],
      ['asset-block-diserahkan', 'AST-912', 'DISERAHKAN'],
    ];
    for (const [id, number, status] of assets) {
      insertAsset(db, { id, number });
      insertLoan(db, { id: `loan-${id}`, assetId: id, status, startAt: at(7), endAt: at(9) });
    }
    const before = loanCount(db);
    for (const [id, number, status] of assets) {
      const response = await submit(baseUrl, peminjam, validBody({ assetId: id }));
      assert.equal(response.status, 409, status);
      const text = await response.text();
      assert.doesNotMatch(text, SECRET_PATTERN);
      assert.doesNotMatch(text, /peminjam\.dummy|user-peminjam/, 'no other requester identity leaks');
      const { error } = JSON.parse(text);
      assert.equal(error.code, 'CONFLICT');
      assert.match(error.message, new RegExp(number), 'the message names the asset');
    }
    assert.equal(loanCount(db), before, 'a rejected submission writes no loan row');
    assert.equal(auditCount(db, 'LOAN_CREATE'), 0, 'a rejected submission writes no audit event');
  });
});

test('DITOLAK, DIBATALKAN, and DIKEMBALIKAN loans do not block a submission', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const peminjam = await login(baseUrl, 'loan.peminjam');
    const assets = [
      ['asset-free-ditolak', 'AST-920', 'DITOLAK'],
      ['asset-free-dibatalkan', 'AST-921', 'DIBATALKAN'],
      ['asset-free-dikembalikan', 'AST-922', 'DIKEMBALIKAN'],
    ];
    for (const [id, number, status] of assets) {
      insertAsset(db, { id, number });
      insertLoan(db, { id: `loan-${id}`, assetId: id, status, startAt: at(7), endAt: at(9) });
      const response = await submit(baseUrl, peminjam, validBody({ assetId: id }));
      assert.equal(response.status, 201, status);
      assert.equal((await response.json()).loan.status, 'MENUNGGU');
    }
  });
});

test('every partial overlap is rejected, while ranges touching at an endpoint are accepted', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const peminjam = await login(baseUrl, 'loan.peminjam');
    insertAsset(db, { id: 'asset-overlap', number: 'AST-930' });
    // Capture the blocking instants once: at() derives from Date.now(), so calling it again for a
    // touching range would land milliseconds inside the blocking loan instead of exactly on its end.
    const blockStart = at(7);
    const blockEnd = at(9);
    insertLoan(db, {
      id: 'loan-overlap', assetId: 'asset-overlap', status: 'DISETUJUI', startAt: blockStart, endAt: blockEnd,
    });

    const overlapping = [
      [6, 8, 'starts before, ends inside'],
      [8, 10, 'starts inside, ends after'],
      [7.5, 8.5, 'fully inside'],
      [6, 10, 'fully covering'],
      [7, 9, 'identical'],
    ];
    for (const [start, end, label] of overlapping) {
      const response = await submit(baseUrl, peminjam, validBody({
        assetId: 'asset-overlap', startAt: at(start), endAt: at(end),
      }));
      assert.equal(response.status, 409, label);
      await response.text();
    }

    // Half-open ranges: ending exactly when the blocking loan starts, and starting exactly when it
    // ends, are both free (the US-07 lock).
    for (const [startAt, endAt, label] of [
      [at(5), blockStart, 'touches the start'],
      [blockEnd, at(11), 'touches the end'],
    ]) {
      const response = await submit(baseUrl, peminjam, validBody({
        assetId: 'asset-overlap', startAt, endAt,
      }));
      assert.equal(response.status, 201, label);
      await response.json();
    }
  });
});

test('a +07:00 offset is normalised to UTC, so the same range in Z form then conflicts', async () => {
  await withServer(async ({ baseUrl }) => {
    const peminjam = await login(baseUrl, 'loan.peminjam');
    const other = await login(baseUrl, 'loan.peminjam.lain');
    const startUtc = at(7);
    const endUtc = at(9);
    const toJakarta = (iso) => new Date(Date.parse(iso) + 7 * 60 * 60 * 1000)
      .toISOString().replace('Z', '+07:00');

    const created = await submit(baseUrl, peminjam, validBody({
      startAt: toJakarta(startUtc), endAt: toJakarta(endUtc),
    }));
    assert.equal(created.status, 201);
    const { loan } = await created.json();
    assert.equal(loan.startAt, startUtc, 'stored and answered in UTC');
    assert.equal(loan.endAt, endUtc);

    const duplicate = await submit(baseUrl, other, validBody({ startAt: startUtc, endAt: endUtc }));
    assert.equal(duplicate.status, 409, 'the Z form of the same range is the same conflict');
    await duplicate.text();
  });
});

// --- Validation and roles: 401 -> 403 -> 400 naming the field -> 404/409 ----------------------------

test('only UNIT_PEMINJAM may submit or list; anonymous gets 401 and other roles 403', async () => {
  await withServer(async ({ baseUrl }) => {
    assert.equal((await submit(baseUrl, null, validBody())).status, 401);
    assert.equal((await mine(baseUrl, null)).status, 401);
    for (const username of ['loan.staff', 'loan.supervisor', 'loan.admin']) {
      const cookie = await login(baseUrl, username);
      assert.equal((await submit(baseUrl, cookie, validBody())).status, 403, username);
      assert.equal((await mine(baseUrl, cookie)).status, 403, username);
    }
  });
});

test('invalid submissions answer 400 naming the field, unknown asset 404, unavailable asset 409', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const peminjam = await login(baseUrl, 'loan.peminjam');
    const before = loanCount(db);

    const cases = [
      [{}, /Field wajib belum diisi: Aset, Tujuan, Waktu mulai, Waktu selesai\./, 'all fields missing'],
      [validBody({ purpose: '   ' }), /Field wajib belum diisi: Tujuan\./, 'blank purpose'],
      [validBody({ startAt: at(7).replace('Z', '') }), /Field Waktu mulai tidak valid\./, 'zone-less start'],
      [validBody({ endAt: 'bukan-tanggal' }), /Field Waktu selesai tidak valid\./, 'garbage end'],
      [validBody({ startAt: at(9), endAt: at(9) }), /Waktu selesai harus setelah Waktu mulai/, 'end equals start'],
      [validBody({ startAt: at(9), endAt: at(7) }), /Waktu selesai harus setelah Waktu mulai/, 'end before start'],
      [validBody({ startAt: at(-1), endAt: at(1) }), /Waktu mulai tidak boleh di masa lampau/, 'past start'],
      [validBody({ unitId: 'unit-feb' }), /Body request tidak valid\./, 'client-supplied unit rejected'],
      [validBody({ purpose: 42 }), /Body request tidak valid\./, 'non-string purpose'],
    ];
    for (const [body, pattern, label] of cases) {
      const response = await submit(baseUrl, peminjam, body);
      assert.equal(response.status, 400, label);
      const { error } = await response.json();
      assert.equal(error.code, 'VALIDATION_ERROR', label);
      assert.match(error.message, pattern, label);
    }

    const unknown = await submit(baseUrl, peminjam, validBody({ assetId: 'asset-tidak-ada' }));
    assert.equal(unknown.status, 404);
    assert.deepEqual((await unknown.json()).error, {
      code: 'NOT_FOUND', message: 'Aset tidak ditemukan.',
    });

    insertAsset(db, { id: 'asset-dipinjam', number: 'AST-940', status: 'DIPINJAM' });
    for (const [assetId, status] of [['asset-proyektor-02', 'PERBAIKAN'], ['asset-dipinjam', 'DIPINJAM']]) {
      const response = await submit(baseUrl, peminjam, validBody({ assetId }));
      assert.equal(response.status, 409, status);
      const { error } = await response.json();
      assert.equal(error.code, 'CONFLICT');
      assert.match(error.message, new RegExp(status), 'the message names the blocking status');
    }

    assert.equal(loanCount(db), before, 'no invalid submission wrote a loan row');
    assert.equal(auditCount(db, 'LOAN_CREATE'), 0);
  });
});

test('a borrower account without a unit cannot submit until it is bound to one', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const peminjam = await login(baseUrl, 'loan.peminjam.tanpa.unit');
    const response = await submit(baseUrl, peminjam, validBody());
    assert.equal(response.status, 409);
    const { error } = await response.json();
    assert.equal(error.code, 'CONFLICT');
    assert.match(error.message, /belum terikat pada unit/);
    assert.equal(auditCount(db, 'LOAN_CREATE'), 0);
  });
});

test('GET /api/loans/mine lists only own submissions, newest first', async () => {
  await withServer(async ({ baseUrl, db }) => {
    insertLoan(db, {
      id: 'loan-mine-old', assetId: 'asset-laptop-01', status: 'DIKEMBALIKAN',
      startAt: at(-30), endAt: at(-28), requester: 'user-loan-peminjam',
      createdAt: '2026-11-02T00:00:00.000Z',
    });
    insertLoan(db, {
      id: 'loan-mine-new', assetId: 'asset-laptop-02', status: 'MENUNGGU',
      startAt: at(7), endAt: at(9), requester: 'user-loan-peminjam',
      createdAt: '2026-11-03T00:00:00.000Z',
    });
    insertLoan(db, {
      id: 'loan-mine-other', assetId: 'asset-kamera-01', status: 'MENUNGGU',
      startAt: at(7), endAt: at(9), requester: 'user-loan-peminjam-lain',
      createdAt: '2026-11-04T00:00:00.000Z',
    });

    const peminjam = await login(baseUrl, 'loan.peminjam');
    const response = await mine(baseUrl, peminjam);
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.doesNotMatch(text, SECRET_PATTERN);
    const { loans } = JSON.parse(text);
    assert.deepEqual(loans.map((loan) => loan.id), ['loan-mine-new', 'loan-mine-old']);
    assert.deepEqual(Object.keys(loans[0]).sort(), [
      'assetId', 'createdAt', 'endAt', 'id', 'purpose', 'startAt', 'status',
    ]);
  });
});

// --- AC3: two identical parallel submissions produce exactly one success -----------------------------

test('two parallel identical submissions yield exactly one 201, one 409, and one blocking row', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const first = await login(baseUrl, 'loan.peminjam');
    const second = await login(baseUrl, 'loan.peminjam.lain');
    const body = validBody({ assetId: 'asset-meja-01' });
    const before = loanCount(db);

    const responses = await Promise.all([
      submit(baseUrl, first, body),
      submit(baseUrl, second, body),
    ]);
    const statuses = responses.map((response) => response.status).sort();
    assert.deepEqual(statuses, [201, 409], 'exactly one parallel submission succeeds');
    for (const response of responses) await response.text();

    assert.equal(loanCount(db), before + 1, 'exactly one loan row was written');
    const blocking = db.prepare(
      `SELECT COUNT(*) AS total FROM loan_items li
         JOIN loans l ON l.id = li.loan_id
        WHERE li.asset_id = 'asset-meja-01'
          AND l.status IN ('MENUNGGU', 'DISETUJUI', 'DISERAHKAN')
          AND l.start_at < ? AND ? < l.end_at`,
    ).get(body.endAt, body.startAt).total;
    assert.equal(blocking, 1, 'exactly one blocking loan exists for the asset and range');
    assert.equal(auditCount(db, 'LOAN_CREATE'), 1, 'exactly one audit event was written');
  });
});
