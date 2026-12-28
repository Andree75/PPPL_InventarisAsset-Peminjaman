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
const PASSWORD = 'LoanDecision!2026';
const STAMP = '2026-11-01T00:00:00.000Z';
const PASSWORD_HASH = hashPassword(PASSWORD);
// Must never appear in a decision or queue response: no credentials, no email, no session.
const SECRET_PATTERN = /password_hash|password|scrypt\$|@campusasset\.example|campusasset_session/;

// Ranges are derived from the run time so a submission made through the API never ages into the
// past (SPEC-US-08 decision B rejects a past start).
const DAY_MS = 24 * 60 * 60 * 1000;
const at = (daysFromNow) => new Date(Date.now() + daysFromNow * DAY_MS).toISOString();

// Seed assets: asset-laptop-01/02, asset-proyektor-01/02 belong to user-staff; asset-kamera-01
// and asset-meja-01 belong to user-supervisor. The extra accounts below are officers who own no
// seed asset, plus a borrower and an admin for the role refusals.
const ROLE_USERS = [
  ['user-decision-staff-lain', 'decision.staff.lain', 'STAFF_LAPANGAN', 'unit-sarpras'],
  ['user-decision-supervisor-lain', 'decision.supervisor.lain', 'SUPERVISOR_SARPRAS', 'unit-sarpras'],
  ['user-decision-peminjam', 'decision.peminjam', 'UNIT_PEMINJAM', 'unit-fti'],
  ['user-decision-admin', 'decision.admin', 'SUPER_ADMIN', 'unit-sarpras'],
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

async function login(baseUrl, username, password = PASSWORD) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200, `login ${username}`);
  return response.headers.get('set-cookie').split(';')[0];
}

// Seed accounts share the dummy seed password, which the seed module owns; log in through the
// password hash fixture instead by resetting it to the test password for the accounts we use.
function useTestPassword(db, username) {
  db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(PASSWORD_HASH, username);
}

const submit = (baseUrl, cookie, body) => fetch(`${baseUrl}/api/loans`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify(body),
});

const decide = (baseUrl, cookie, loanId, body) => fetch(`${baseUrl}/api/loans/${loanId}/decision`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});

const pending = (baseUrl, cookie) => fetch(`${baseUrl}/api/loans/pending`, {
  headers: cookie ? { cookie } : {},
});

async function submitLoan(baseUrl, db, assetId = 'asset-laptop-01') {
  useTestPassword(db, 'peminjam.dummy');
  const peminjam = await login(baseUrl, 'peminjam.dummy');
  const response = await submit(baseUrl, peminjam, {
    assetId,
    purpose: 'Peminjaman uji US-09',
    startAt: at(7),
    endAt: at(9),
  });
  assert.equal(response.status, 201, 'submission accepted');
  return (await response.json()).loan;
}

const loanRow = (db, id) => db.prepare('SELECT * FROM loans WHERE id = ?').get(id);
const assetStatus = (db, id) => db.prepare('SELECT status FROM assets WHERE id = ?').get(id).status;
const auditCount = (db, action) => db
  .prepare('SELECT COUNT(*) AS total FROM audit_events WHERE action = ?').get(action).total;

// --- AC1: approval moves the loan and the asset together, with actor and time recorded ---

test('AC1: the responsible officer approves; loan DISETUJUI, asset DIPINJAM, audit recorded', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const loan = await submitLoan(baseUrl, db);
    useTestPassword(db, 'staff.dummy');
    const staff = await login(baseUrl, 'staff.dummy');

    const response = await decide(baseUrl, staff, loan.id, { decision: 'DISETUJUI' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text();
    assert.doesNotMatch(text, SECRET_PATTERN);
    const decided = JSON.parse(text).loan;
    assert.equal(decided.id, loan.id);
    assert.equal(decided.status, 'DISETUJUI');
    assert.equal(decided.rejectionReason, null);

    const row = loanRow(db, loan.id);
    assert.equal(row.status, 'DISETUJUI');
    assert.equal(row.approver_user_id, 'user-staff');
    assert.ok(row.updated_at > row.created_at, 'decision time recorded');
    assert.equal(assetStatus(db, 'asset-laptop-01'), 'DIPINJAM');

    const event = db.prepare(
      "SELECT * FROM audit_events WHERE action = 'LOAN_APPROVE' AND entity_id = ?",
    ).get(loan.id);
    assert.ok(event, 'LOAN_APPROVE audit event exists');
    assert.equal(event.actor_username, 'staff.dummy');
    assert.equal(event.entity_type, 'LOAN');
    const changes = JSON.parse(event.changes);
    assert.deepEqual(changes.status, { before: 'MENUNGGU', after: 'DISETUJUI' });
    assert.deepEqual(changes.assetStatus, { before: 'TERSEDIA', after: 'DIPINJAM' });
  });
});

// --- AC2: rejection needs a reason, keeps the asset free, and frees the slot ---

test('AC2: rejection without a reason is refused; with a reason the slot frees up', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const loan = await submitLoan(baseUrl, db);
    useTestPassword(db, 'staff.dummy');
    const staff = await login(baseUrl, 'staff.dummy');

    for (const body of [{ decision: 'DITOLAK' }, { decision: 'DITOLAK', reason: '   ' }]) {
      const response = await decide(baseUrl, staff, loan.id, body);
      assert.equal(response.status, 400, JSON.stringify(body));
      const { error } = await response.json();
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.match(error.message, /Alasan penolakan/);
    }
    assert.equal(loanRow(db, loan.id).status, 'MENUNGGU', 'refused rejection changes nothing');
    assert.equal(auditCount(db, 'LOAN_REJECT'), 0);

    const response = await decide(baseUrl, staff, loan.id, {
      decision: 'DITOLAK',
      reason: 'Aset dipakai kegiatan lain pada rentang itu.',
    });
    assert.equal(response.status, 200);
    const decided = (await response.json()).loan;
    assert.equal(decided.status, 'DITOLAK');
    assert.equal(decided.rejectionReason, 'Aset dipakai kegiatan lain pada rentang itu.');

    const row = loanRow(db, loan.id);
    assert.equal(row.status, 'DITOLAK');
    assert.equal(row.rejection_reason, 'Aset dipakai kegiatan lain pada rentang itu.');
    assert.equal(row.approver_user_id, 'user-staff');
    assert.equal(assetStatus(db, 'asset-laptop-01'), 'TERSEDIA', 'rejection never moves the asset');
    assert.equal(auditCount(db, 'LOAN_REJECT'), 1);

    // DITOLAK does not block (US-07 lock): the same asset and range can be requested again.
    const again = await submitLoan(baseUrl, db);
    assert.equal(again.status, 'MENUNGGU');
  });
});

// --- AC3: only the responsible officer decides ---

test('AC3: another officer, supervisor, admin, borrower and anonymous are all refused', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const loan = await submitLoan(baseUrl, db);

    const anonymous = await decide(baseUrl, undefined, loan.id, { decision: 'DISETUJUI' });
    assert.equal(anonymous.status, 401);

    // Role guard refusals: borrower and super admin never reach the handler.
    for (const username of ['decision.peminjam', 'decision.admin']) {
      const response = await decide(baseUrl, await login(baseUrl, username), loan.id, { decision: 'DISETUJUI' });
      assert.equal(response.status, 403, username);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    // Ownership refusals: officers of the right role who are not this asset's responsible
    // officer, including the seed supervisor who owns other assets.
    useTestPassword(db, 'supervisor.dummy');
    for (const username of ['decision.staff.lain', 'decision.supervisor.lain', 'supervisor.dummy']) {
      const response = await decide(baseUrl, await login(baseUrl, username), loan.id, { decision: 'DISETUJUI' });
      assert.equal(response.status, 403, username);
      const { error } = await response.json();
      assert.equal(error.code, 'FORBIDDEN');
    }

    assert.equal(loanRow(db, loan.id).status, 'MENUNGGU', 'no refusal decided the loan');
    assert.equal(assetStatus(db, 'asset-laptop-01'), 'TERSEDIA');
    assert.equal(auditCount(db, 'LOAN_APPROVE'), 0);
    assert.equal(auditCount(db, 'LOAN_REJECT'), 0);
  });
});

test('a decided loan cannot be decided again, and an unknown loan is 404', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const loan = await submitLoan(baseUrl, db);
    useTestPassword(db, 'staff.dummy');
    const staff = await login(baseUrl, 'staff.dummy');

    const missing = await decide(baseUrl, staff, 'loan-tidak-ada', { decision: 'DISETUJUI' });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'NOT_FOUND');

    assert.equal((await decide(baseUrl, staff, loan.id, { decision: 'DISETUJUI' })).status, 200);
    const again = await decide(baseUrl, staff, loan.id, { decision: 'DITOLAK', reason: 'Berubah pikiran.' });
    assert.equal(again.status, 409);
    assert.equal(loanRow(db, loan.id).status, 'DISETUJUI', 'the first decision stands');
    assert.equal(auditCount(db, 'LOAN_REJECT'), 0);
  });
});

test('approval is refused 409 when the asset left TERSEDIA before the decision', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const loan = await submitLoan(baseUrl, db);
    db.prepare("UPDATE assets SET status = 'PERBAIKAN' WHERE id = 'asset-laptop-01'").run();
    useTestPassword(db, 'staff.dummy');
    const staff = await login(baseUrl, 'staff.dummy');

    const response = await decide(baseUrl, staff, loan.id, { decision: 'DISETUJUI' });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error.message, /AST-DUMMY-001/);
    assert.equal(loanRow(db, loan.id).status, 'MENUNGGU', 'refused approval changes nothing');
    assert.equal(assetStatus(db, 'asset-laptop-01'), 'PERBAIKAN');
    assert.equal(auditCount(db, 'LOAN_APPROVE'), 0);

    // Rejection stays possible: it never needs the asset to be available.
    const rejected = await decide(baseUrl, staff, loan.id, {
      decision: 'DITOLAK',
      reason: 'Aset sedang diperbaiki.',
    });
    assert.equal(rejected.status, 200);
  });
});

test('decision body validation follows the repo pattern', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const loan = await submitLoan(baseUrl, db);
    useTestPassword(db, 'staff.dummy');
    const staff = await login(baseUrl, 'staff.dummy');

    const cases = [
      [{}, 400, /Keputusan/],
      [{ decision: 'SETUJU' }, 400, /Keputusan/],
      [{ decision: 'DISETUJUI', reason: 'Tidak perlu alasan.' }, 400, /tidak valid/],
      [{ decision: 'DISETUJUI', approver: 'user-staff' }, 400, /tidak valid/],
      [{ decision: 'DITOLAK', reason: 'x'.repeat(257) }, 400, /tidak valid/],
    ];
    for (const [body, status, pattern] of cases) {
      const response = await decide(baseUrl, staff, loan.id, body);
      assert.equal(response.status, status, JSON.stringify(body));
      assert.match((await response.json()).error.message, pattern);
    }
    assert.equal(loanRow(db, loan.id).status, 'MENUNGGU');
  });
});

// --- Queue: only own assets, only MENUNGGU, oldest first ---

test('GET /api/loans/pending lists only the caller\'s pending loans, oldest first', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const staffLoan = await submitLoan(baseUrl, db, 'asset-laptop-01');
    const supervisorLoan = await submitLoan(baseUrl, db, 'asset-kamera-01');
    // A decided loan and the seed pending loan (staff asset, past range) frame the queue rules:
    // decided loans leave the queue, seed MENUNGGU stays until decided.
    useTestPassword(db, 'staff.dummy');
    useTestPassword(db, 'supervisor.dummy');
    const staff = await login(baseUrl, 'staff.dummy');
    const supervisor = await login(baseUrl, 'supervisor.dummy');

    const staffQueue = await pending(baseUrl, staff);
    assert.equal(staffQueue.status, 200);
    assert.equal(staffQueue.headers.get('cache-control'), 'no-store');
    const staffText = await staffQueue.text();
    assert.doesNotMatch(staffText, SECRET_PATTERN);
    const staffLoans = JSON.parse(staffText).loans;
    assert.deepEqual(staffLoans.map((entry) => entry.id), ['loan-dummy-pending', staffLoan.id]);
    const mine = staffLoans.find((entry) => entry.id === staffLoan.id);
    assert.equal(mine.assetNumber, 'AST-DUMMY-001');
    assert.equal(mine.requester.username, 'peminjam.dummy');
    assert.equal(mine.unitId, 'unit-fti');
    assert.ok(mine.unitName);
    assert.equal(mine.purpose, 'Peminjaman uji US-09');
    assert.equal(mine.status, 'MENUNGGU');

    const supervisorLoans = (await (await pending(baseUrl, supervisor)).json()).loans;
    assert.deepEqual(supervisorLoans.map((entry) => entry.id), [supervisorLoan.id]);

    // Role refusals mirror the decision route.
    assert.equal((await pending(baseUrl, undefined)).status, 401);
    assert.equal((await pending(baseUrl, await login(baseUrl, 'decision.peminjam'))).status, 403);
    assert.equal((await pending(baseUrl, await login(baseUrl, 'decision.admin'))).status, 403);
    const empty = (await (await pending(baseUrl, await login(baseUrl, 'decision.staff.lain'))).json()).loans;
    assert.deepEqual(empty, []);

    // Once decided, the loan leaves the queue.
    assert.equal((await decide(baseUrl, staff, staffLoan.id, { decision: 'DISETUJUI' })).status, 200);
    const after = (await (await pending(baseUrl, staff)).json()).loans;
    assert.deepEqual(after.map((entry) => entry.id), ['loan-dummy-pending']);
  });
});
