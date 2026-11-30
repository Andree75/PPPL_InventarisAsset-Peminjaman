import assert from 'node:assert/strict';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

// Backend tests use this stub instead of frontend/src/pages so they do not depend on the frontend task.
const pagesDir = join(dirname(fileURLToPath(import.meta.url)), 'stubs/frontend/pages');

function healthyDatabase() {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  seed(db);
  return db;
}

async function withServer(db, run) {
  const server = createApp(db, { pagesDir }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, 'close');
    db.close();
  }
}

test('GET /api/health reports a real database query', async () => {
  await withServer(healthyDatabase(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.deepEqual(await response.json(), { status: 'ok', database: 'ok' });
  });
});

test('root redirects anonymous GET/HEAD requests to login and rejects POST', async () => {
  await withServer(healthyDatabase(), async (baseUrl) => {
    for (const path of ['/', '/index.html']) {
      for (const method of ['GET', 'HEAD']) {
        const response = await fetch(`${baseUrl}${path}`, { method, redirect: 'manual' });
        assert.equal(response.status, 302);
        assert.equal(response.headers.get('location'), '/login.html');
        assert.equal(response.headers.get('cache-control'), 'no-store');
        if (method === 'GET') assert.match(await response.text(), /\/login\.html/);
      }
    }
    assert.equal((await fetch(baseUrl, { method: 'POST' })).status, 404);
  });
});

test('GET /api/health returns 503 when the database cannot be queried', async () => {
  // A closed SQLite connection fails with "database is not open"; the stub reproduces that without a real file.
  const db = {
    prepare() {
      throw new Error('database is not open');
    },
  };
  const server = createApp(db, { pagesDir }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'error', database: 'error' });
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('unknown paths return 404 without leaking internals', async () => {
  await withServer(healthyDatabase(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/tidak-ada`);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'Not found');
  });
});