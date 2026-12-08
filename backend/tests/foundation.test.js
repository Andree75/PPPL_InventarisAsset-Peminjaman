import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { resetDatabase } from '../src/db/reset.js';
import { seed } from '../src/db/seed.js';

const FIXTURE_COUNTS = { units: 4, users: 4, rooms: 3, assets: 6, loans: 2, loan_items: 3 };
const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const tempDirs = [];

function testConfig(overrides = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'campusasset-'));
  tempDirs.push(dataDir);
  return { dataDir, dbPath: join(dataDir, 'test.sqlite'), nodeEnv: 'test', ...overrides };
}

function tableCounts(db) {
  return Object.fromEntries(
    Object.keys(FIXTURE_COUNTS).map((table) => [table, db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total]),
  );
}

function fixtureSnapshot(db) {
  return {
    units: db.prepare('SELECT id, code, name, created_at FROM units ORDER BY id').all(),
    users: db.prepare('SELECT id, username, email, role, unit_id FROM users ORDER BY id').all(),
    rooms: db.prepare('SELECT id, code, name, created_at FROM rooms ORDER BY id').all(),
    assets: db.prepare('SELECT id, asset_number, unit_id, room_id, status FROM assets ORDER BY id').all(),
    loans: db.prepare('SELECT id, status, start_at, end_at FROM loans ORDER BY id').all(),
    loanItems: db.prepare('SELECT loan_id, asset_id FROM loan_items ORDER BY loan_id, asset_id').all(),
  };
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test('config resolves the project root, data dir and database path', () => {
  const config = loadConfig({});
  assert.equal(config.projectRoot, repoRoot);
  assert.equal(config.dataDir, join(repoRoot, 'data'));
  assert.equal(config.dbPath, join(repoRoot, 'data', 'campusasset.sqlite'));
  assert.equal(config.port, 3000);
});

test('migrate creates the schema once', () => {
  const db = openDatabase(testConfig().dbPath);
  migrate(db);
  migrate(db);

  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get().total, 3);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
  for (const table of [...Object.keys(FIXTURE_COUNTS), 'audit_events']) assert.ok(tables.includes(table), `missing table ${table}`);
  // The append-only guards travel with the migration, not with a one-off script.
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events'").all();
  assert.equal(triggers.length, 3);
  // A trigger only fires on a matching row, so the append-only check needs one that points at a seeded user.
  seed(db);
  db.prepare(
    `INSERT INTO audit_events (id, action, actor_user_id, actor_username, actor_role, entity_type, entity_id, changes, created_at)
     VALUES ('evt-1', 'USER_ROLE_UPDATE', 'user-admin', 'admin.dummy', 'SUPER_ADMIN', 'USER', 'user-staff', '{}', '2026-11-01T00:00:00.000Z')`,
  ).run();
  assert.throws(() => db.exec('DELETE FROM audit_events'), /append-only/);
  db.close();
});

test('seed is idempotent and provides the full fixture set', () => {
  const db = openDatabase(testConfig().dbPath);
  migrate(db);
  seed(db);
  const first = tableCounts(db);
  const firstSnapshot = fixtureSnapshot(db);
  seed(db);

  assert.deepEqual(first, FIXTURE_COUNTS);
  assert.deepEqual(tableCounts(db), first);
  assert.deepEqual(fixtureSnapshot(db), firstSnapshot);

  const roles = db.prepare('SELECT DISTINCT role FROM users ORDER BY role').all().map((row) => row.role);
  assert.deepEqual(roles, ['STAFF_LAPANGAN', 'SUPERVISOR_SARPRAS', 'SUPER_ADMIN', 'UNIT_PEMINJAM']);

  const statuses = db.prepare('SELECT status FROM loans ORDER BY id').all().map((row) => row.status);
  assert.deepEqual(statuses, ['MENUNGGU', 'DIKEMBALIKAN']);
  db.close();
});

test('seed keeps asset status consistent with loan status', () => {
  const db = openDatabase(testConfig().dbPath);
  migrate(db);
  seed(db);

  const items = db.prepare(`
    SELECT l.id AS loan_id, l.status AS loan_status, a.id AS asset_id, a.status AS asset_status
    FROM loan_items li
    JOIN loans l ON l.id = li.loan_id
    JOIN assets a ON a.id = li.asset_id
  `).all();

  assert.ok(items.length > 0);
  for (const item of items) {
    // An asset is only DIPINJAM after handover (loan DISERAHKAN), never while MENUNGGU/DIKEMBALIKAN.
    if (item.asset_status === 'DIPINJAM') {
      assert.equal(item.loan_status, 'DISERAHKAN', `${item.asset_id} is DIPINJAM under ${item.loan_status} loan ${item.loan_id}`);
    }
  }
  assert.equal(db.prepare("SELECT status FROM assets WHERE id = 'asset-proyektor-01'").get().status, 'TERSEDIA');
  db.close();
});

test('seed stores synthetic identities and scrypt hashes only', () => {
  const db = openDatabase(testConfig().dbPath);
  migrate(db);
  seed(db);

  for (const user of db.prepare('SELECT username, display_name, email, password_hash FROM users').all()) {
    assert.match(user.email, /@campusasset\.example$/);
    assert.match(user.display_name, /Dummy/);
    assert.notEqual(user.password_hash, 'CampusAsset!2026');
    assert.match(user.password_hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  }
  db.close();
});

test('seed does not overwrite local edits', () => {
  const db = openDatabase(testConfig().dbPath);
  migrate(db);
  seed(db);
  db.prepare("UPDATE units SET name = 'Unit Lokal' WHERE id = 'unit-sarpras'").run();

  assert.equal(db.prepare("SELECT name FROM units WHERE id = 'unit-sarpras'").get().name, 'Unit Lokal');
  db.close();
});

test('seed refuses to run in production', () => {
  const db = openDatabase(testConfig().dbPath);
  migrate(db);
  assert.throws(() => seed(db, { nodeEnv: 'production' }), /production/);
  db.close();
});

test('reset rebuilds the same fixtures', () => {
  const config = testConfig();
  let db = openDatabase(config);
  db = openDatabase(config.dbPath);
  migrate(db);
  seed(db);
  const before = fixtureSnapshot(db);
  db.close();

  db = resetDatabase(config);
  assert.deepEqual(fixtureSnapshot(db), before);
  assert.deepEqual(tableCounts(db), FIXTURE_COUNTS);
  db.close();
});

test('reset refuses production and paths outside the data directory', () => {
  assert.throws(() => resetDatabase({ ...testConfig(), nodeEnv: 'production' }), /production/);

  const config = testConfig();
  assert.throws(
    () => resetDatabase({ ...config, dbPath: join(tmpdir(), 'outside.sqlite') }),
    /outside the data directory/,
  );
});
