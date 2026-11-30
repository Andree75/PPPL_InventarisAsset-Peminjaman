import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

const dataDir = mkdtempSync(join(tmpdir(), 'campusasset-http-'));
const dbPath = join(dataDir, 'test.sqlite');

function openTestDatabase() {
  const db = openDatabase(dbPath);
  migrate(db);
  seed(db);
  return db;
}

async function withServer(db, run) {
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

after(() => rmSync(dataDir, { recursive: true, force: true }));

test('GET /api/health reports a real database query', async () => {
  const db = openTestDatabase();
  await withServer(db, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.deepEqual(await response.json(), { status: 'ok', database: 'ok' });
  });
  db.close();
});

test('GET / serves the CampusAsset placeholder page', async () => {
  const db = openTestDatabase();
  await withServer(db, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/`);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(html, /<html lang="id">/);
    assert.match(html, /<h1>CampusAsset<\/h1>/);
    assert.equal(html.match(/<h1/gi).length, 1);
    assert.match(html, /name="viewport"/);
    assert.match(html, /Simulasi pendidikan/);
  });
  db.close();
});

test('GET /api/health returns 503 when the database cannot be queried', async () => {
  const db = openTestDatabase();
  db.close();
  await withServer(db, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'error', database: 'error' });
  });
});