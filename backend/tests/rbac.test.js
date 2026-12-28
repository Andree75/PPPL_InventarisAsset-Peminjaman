import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { createApp } from '../src/app.js';
import { createRoleGuards, denyJson } from '../src/auth/guard.js';
import { createAuthRouter } from '../src/auth/routes.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

const pagesDir = join(dirname(fileURLToPath(import.meta.url)), 'stubs/frontend/pages');
const PASSWORD = 'CampusAsset!2026';
// Anything that must never appear in a protected response.
const SECRET_PATTERN = /password_hash|scrypt\$|@campusasset\.example|user-staff|user-admin|user-supervisor|user-peminjam|asset-|loan-dummy/;

function freshDatabase() {
  const db = new DatabaseSync(':memory:');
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
    await run({ baseUrl, db, port: server.address().port });
  } finally {
    // Raw probes use keep-alive sockets; drop them before waiting for close.
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
    db.close();
  }
}

// Each login is a success, so the per IP+username limiter is reset and never blocks a test.
async function login(baseUrl, username) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  assert.equal(response.status, 200, `login ${username}`);
  return response.headers.get('set-cookie').split(';')[0];
}

const asUser = (cookie, url, init = {}) => fetch(url, {
  ...init,
  headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) },
});

const decide = (baseUrl, cookie, extra = {}) => asUser(cookie, `${baseUrl}/api/loans/loan-dummy-pending/decision`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...extra.headers },
  body: extra.body ?? JSON.stringify({ decision: 'DISETUJUI' }),
});

// Raw request with the exact request-target on the wire: fetch/URL drop dot segments before sending, which hid
// every traversal spelling from earlier tests. Connection: close keeps each request one-shot and leak-free.
function rawRequest(port, target, cookie) {
  return new Promise((resolve, reject) => {
    const lines = [`GET ${target} HTTP/1.1`, 'Host: 127.0.0.1', 'Connection: close'];
    if (cookie) lines.push(`Cookie: ${cookie}`);
    const socket = net.connect(port, '127.0.0.1');
    let raw = '';
    const fail = (error) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(5000, () => fail(new Error(`timeout for ${target}`)));
    socket.on('error', fail);
    socket.on('data', (chunk) => { raw += chunk; });
    socket.on('end', () => {
      socket.destroy();
      const split = raw.indexOf('\r\n\r\n');
      const head = raw.slice(0, split);
      const body = raw.slice(split + 4);
      const headers = {};
      for (const line of head.split('\r\n').slice(1)) {
        const at = line.indexOf(':');
        headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
      }
      resolve({ status: Number(head.split(' ')[1]), headers, body });
    });
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  });
}

test('raw request helper sends the path literally', async () => {
  // Guards the helper itself: if it ever normalises, the traversal tests below go blind again.
  const express = (await import('express')).default;
  const app = express();
  app.use((request, response) => response.end(request.url));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const answer = await rawRequest(server.address().port, '/x/%2e%2e/admin.html');
    assert.equal(answer.status, 200);
    assert.equal(answer.body, '/x/%2e%2e/admin.html');
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
});

test('GET /api/admin/users returns only public fields, sorted, for SUPER_ADMIN', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await asUser(await login(baseUrl, 'admin.dummy'), `${baseUrl}/api/admin/users`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { users } = await response.json();

    assert.deepEqual(users.map((user) => user.username), ['admin.dummy', 'peminjam.dummy', 'staff.dummy', 'supervisor.dummy']);
    for (const user of users) {
      assert.deepEqual(Object.keys(user).sort(), ['displayName', 'isActive', 'role', 'unitId', 'username']);
      assert.equal(typeof user.isActive, 'boolean');
      assert.equal(typeof user.displayName, 'string');
    }
    assert.deepEqual(users[0], {
      username: 'admin.dummy',
      displayName: 'Akun Dummy Admin',
      role: 'SUPER_ADMIN',
      unitId: null,
      isActive: true,
    });
    assert.ok(users.every((user) => user.unitId === null || /^unit-/.test(user.unitId)));
    assert.doesNotMatch(JSON.stringify(users), SECRET_PATTERN);
    assert.doesNotMatch(JSON.stringify(users), /"id"|email|created_at|updated_at/);
  });
});

test('GET /api/admin/users rejects anonymous with 401 and every non-admin role with 403', async () => {
  await withServer(async ({ baseUrl }) => {
    const anonymous = await fetch(`${baseUrl}/api/admin/users`);
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await anonymous.json(), {
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Silakan login terlebih dahulu.' },
    });

    for (const username of ['staff.dummy', 'peminjam.dummy', 'supervisor.dummy']) {
      const response = await asUser(await login(baseUrl, username), `${baseUrl}/api/admin/users`);
      assert.equal(response.status, 403, username);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), {
        error: { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' },
      });
    }
  });
});

test('GET /admin.html redirects anonymous and denies non-admins without admin data', async () => {
  await withServer(async ({ baseUrl }) => {
    const anonymous = await fetch(`${baseUrl}/admin.html`, { redirect: 'manual' });
    assert.equal(anonymous.status, 302);
    assert.equal(anonymous.headers.get('location'), '/login.html');
    assert.equal(anonymous.headers.get('cache-control'), 'no-store');
    // Express's redirect body is a fixed sentence; it carries no admin data.
    assert.match(await anonymous.text(), /Redirecting to \/login\.html/);

    for (const username of ['staff.dummy', 'peminjam.dummy', 'supervisor.dummy']) {
      const response = await asUser(await login(baseUrl, username), `${baseUrl}/admin.html`);
      assert.equal(response.status, 403, username);
      assert.match(response.headers.get('content-type'), /text\/html/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      const html = await response.text();
      // Refusal page only: no admin shell, no account list, no API hint.
      assert.match(html, /<html lang="id">/);
      assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
      assert.match(html, /<link rel="stylesheet" href="\/styles\.css">/);
      assert.equal(html.match(/<h1>/g)?.length, 1);
      assert.match(html, /<h1>Akses ditolak<\/h1>/);
      assert.match(html, /href="\/dashboard\.html"/);
      assert.doesNotMatch(html, /Kelola akun|<table|<script|\/api\/admin\/users/);
      assert.doesNotMatch(html, SECRET_PATTERN);
    }
  });
});

test('GET /admin.html serves the shell to SUPER_ADMIN only', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await asUser(await login(baseUrl, 'admin.dummy'), `${baseUrl}/admin.html`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    // Server-generated refusal/redirect HTML must never be sniffed to another type.
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const html = await response.text();
    assert.match(html, /<h1>Kelola akun<\/h1>/);
    assert.doesNotMatch(html, SECRET_PATTERN);
  });
});

test('admin shell guard holds for every path spelling, not just the literal /admin.html', async () => {
  // T-201R: express.static decodes and normalises the path itself, so a route mounted on the literal path
  // let /%61dmin.html and //admin.html fall through to the file.
  const shellSpellings = [
    '/admin.html', '/./admin.html', '/./%61dmin.html', '/%61dmin.html', '/%61dmin%2ehtml',
    '/admin%2Ehtml', '/admin%2ehtml', '/ADMIN.HTML', '/Admin.Html',
    '//admin.html',
  ];
  await withServer(async ({ baseUrl, port }) => {
    const staffCookie = await login(baseUrl, 'staff.dummy');
    const adminCookie = await login(baseUrl, 'admin.dummy');
    for (const spelling of shellSpellings) {
      const anonymous = await rawRequest(port, spelling);
      assert.equal(anonymous.status, 302, `anonymous ${spelling}`);
      assert.equal(anonymous.headers.location, '/login.html', `anonymous ${spelling}`);
      assert.equal(anonymous.headers['cache-control'], 'no-store', `anonymous ${spelling}`);
      assert.doesNotMatch(anonymous.body, /Kelola akun/, `anonymous ${spelling} served the shell`);

      const staff = await rawRequest(port, spelling, staffCookie);
      assert.equal(staff.status, 403, `staff ${spelling}`);
      assert.match(staff.headers['content-type'], /text\/html/, `staff ${spelling}`);
      assert.equal(staff.headers['cache-control'], 'no-store', `staff ${spelling}`);
      assert.equal(staff.headers['x-content-type-options'], 'nosniff', `staff ${spelling}`);
      assert.match(staff.body, /Akses ditolak/, `staff ${spelling}`);
      assert.doesNotMatch(staff.body, /Kelola akun|<table|<script|\/api\/admin\/users/, `staff ${spelling}`);
      assert.doesNotMatch(staff.body, SECRET_PATTERN, `staff ${spelling}`);

      const admin = await rawRequest(port, spelling, adminCookie);
      assert.equal(admin.status, 200, `admin ${spelling}`);
      assert.equal(admin.headers['cache-control'], 'no-store', `admin ${spelling}`);
      assert.equal(admin.headers['x-content-type-options'], 'nosniff', `admin ${spelling}`);
      assert.match(admin.body, /<h1>Kelola akun<\/h1>/, `admin ${spelling}`);
    }
  });
});

test('encoded traversal and non-shell paths follow static behaviour for every role', async () => {
  // Every target here reaches express.static. The admin request shows what static itself answers, so the other
  // roles must either get the shell refusal (when it IS the shell) or exactly what the public file serves.
  const targets = [
    // encoded traversal that resolves to the shell
    '/x/%2e%2e/admin.html', '/foo/%2f../admin.html', '/foo/..%5cadmin.html', '/x/../admin.html',
    '/%2e%2e/%2e%2e/admin.html',
    // traversal that leaves the static root: send refuses it, so it must stay a plain 404/400, not a refusal
    '/../login.html', '/../admin.html', '/%2e%2e/admin.html', '/..%2fadmin.html',
    // dot segments resolving to public files: must stay public 200 for everyone
    '/a/../login.html', '/admin.html/../login.html', '/login%2ehtml',
    // shell directory, not the shell file: static answers 404 for everyone
    '/admin.html/', '/admin.html/missing', '/admin.html/anything-here',
  ];
  await withServer(async ({ baseUrl, port }) => {
    const staffCookie = await login(baseUrl, 'staff.dummy');
    const adminCookie = await login(baseUrl, 'admin.dummy');

    for (const target of targets) {
      const publicAnswer = await rawRequest(port, target);
      const staffAnswer = await rawRequest(port, target, staffCookie);
      const adminAnswer = await rawRequest(port, target, adminCookie);

      // Admin is the reference: the shell (200) or exactly what static serves.
      const isShell = adminAnswer.status === 200 && /Kelola akun/.test(adminAnswer.body);
      // Admin is authoritative: refusals are only right when static really opened the shell.
      for (const [role, answer] of [['anonymous', publicAnswer], ['staff', staffAnswer]]) {
        if (!isShell) {
          assert.notEqual(answer.status, 403, `${role} refused a non-shell path ${target}`);
          assert.doesNotMatch(answer.body, /Akses ditolak/, `${role} refused a non-shell path ${target}`);
        }
      }
      assert.doesNotMatch(adminAnswer.body, SECRET_PATTERN, `admin ${target}`);

      assert.doesNotMatch(publicAnswer.body, /Kelola akun/, `anonymous ${target} served the shell`);
      assert.doesNotMatch(staffAnswer.body, /Kelola akun/, `staff ${target} served the shell`);

      if (isShell) {
        assert.equal(publicAnswer.status, 302, `anonymous ${target}`);
        assert.equal(publicAnswer.headers.location, '/login.html', `anonymous ${target}`);
        assert.equal(publicAnswer.headers['cache-control'], 'no-store', `anonymous ${target}`);
        assert.equal(staffAnswer.status, 403, `staff ${target}`);
        assert.equal(staffAnswer.headers['cache-control'], 'no-store', `staff ${target}`);
        assert.equal(staffAnswer.headers['x-content-type-options'], 'nosniff', `staff ${target}`);
        assert.match(staffAnswer.body, /Akses ditolak/, `staff ${target}`);
        assert.doesNotMatch(staffAnswer.body, /Kelola akun|<table|<script/, `staff ${target}`);
      } else {
        // Not the shell: both roles get the same thing the public file would produce.
        assert.equal(publicAnswer.status, adminAnswer.status, `anonymous should match static for ${target}`);
        assert.equal(staffAnswer.status, adminAnswer.status, `staff should match static for ${target}`);
        assert.equal(publicAnswer.headers.location, adminAnswer.headers.location, `location ${target}`);
        assert.equal(staffAnswer.headers.location, adminAnswer.headers.location, `location ${target}`);
        assert.doesNotMatch(publicAnswer.body, /Akses ditolak/, `anonymous should not be refused for ${target}`);
        assert.doesNotMatch(staffAnswer.body, /Akses ditolak/, `staff should not be refused for ${target}`);
      }
    }

    // A traversal that send rejects must never be turned into a refusal page.
    for (const target of ['/../login.html', '/%2e%2e/admin.html']) {
      const answer = await rawRequest(port, target);
      assert.equal(answer.status, 404, target);
    }
  });
});

test('Windows short names, ADS and other filesystem aliases never serve the admin shell', async () => {
  // T-201P: NTFS resolves these to admin.html, so no path-based rule can enumerate them. The shell therefore
  // lives outside the static root and only the guarded route sends it (see the private-shell test below).
  const aliases = [
    '/admin~1.htm', '/ADMIN~1.HTM', '/admin%7E1.htm', '/admin.html::$DATA',
    '/ADMIN.HTML::$DATA', '/admin.html.', '/admin.html%20', '/admin.html%2f',
  ];
  await withServer(async ({ baseUrl, port }) => {
    const staffCookie = await login(baseUrl, 'staff.dummy');
    const adminCookie = await login(baseUrl, 'admin.dummy');
    for (const alias of aliases) {
      for (const [role, cookie] of [['anonymous', undefined], ['staff', staffCookie], ['admin', adminCookie]]) {
        const answer = await rawRequest(port, alias, cookie);
        assert.equal(answer.status, 404, `${role} ${alias}`);
        assert.doesNotMatch(answer.body, /Kelola akun/, `${role} ${alias} served the shell`);
        assert.doesNotMatch(answer.body, SECRET_PATTERN, `${role} ${alias}`);
      }
    }

    // The canonical URL keeps the contract for the same three roles.
    assert.equal((await rawRequest(port, '/admin.html')).status, 302);
    assert.equal((await rawRequest(port, '/admin.html', staffCookie)).status, 403);
    const admin = await rawRequest(port, '/admin.html', adminCookie);
    assert.equal(admin.status, 200);
    assert.equal(admin.headers['cache-control'], 'no-store');
    assert.equal(admin.headers['x-content-type-options'], 'nosniff');
  });
});

test('the admin shell exists only in the private directory, outside the static root', async () => {
  // Guards the structural fix: if anyone moves the shell back into pagesDir, this fails.
  const privateShell = join(dirname(pagesDir), 'private', 'admin.html');
  assert.equal(existsSync(privateShell), true, `private shell missing at ${privateShell}`);
  for (const file of readdirSync(pagesDir)) {
    assert.notEqual(file.toLowerCase(), 'admin.html', `admin shell must not live in the public ${pagesDir}`);
  }

  // And the real frontend layout is the same shape, so production is protected too.
  const realPages = join(dirname(fileURLToPath(import.meta.url)), '../../frontend/src/pages');
  assert.equal(existsSync(join(realPages, 'admin.html')), false, 'frontend/src/pages/admin.html must not exist');
  assert.equal(existsSync(join(dirname(realPages), 'private', 'admin.html')), true, 'frontend/src/private/admin.html missing');
});

test('admin guard fails closed on malformed URLs and still serves other pages', async () => {
  await withServer(async ({ baseUrl, port }) => {
    const staffCookie = await login(baseUrl, 'staff.dummy');
    for (const spelling of ['/admin.html%00', '/%C0%AE%C0%AE/admin.html', '/%252fadmin.html']) {
      for (const cookie of [undefined, staffCookie]) {
        const answer = await rawRequest(port, spelling, cookie);
        assert.notEqual(answer.status, 200, spelling);
        assert.doesNotMatch(answer.body, /Kelola akun/, spelling);
      }
    }

    // Root entry points redirect by session; other public assets and the standard 404 are untouched.
    const admin = await login(baseUrl, 'admin.dummy');
    for (const path of ['/', '/index.html']) {
      const answer = await rawRequest(port, path, admin);
      assert.equal(answer.status, 302, path);
      assert.equal(answer.headers.location, '/dashboard.html');
      assert.equal(answer.headers['cache-control'], 'no-store');
    }
    const missing = await asUser(admin, `${baseUrl}/tidak-ada`);
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), 'Not found');
  });
});

test('POST /api/loans/:loanId/decision guards anonymous and the two excluded roles', async () => {
  await withServer(async ({ baseUrl }) => {
    const anonymous = await decide(baseUrl, undefined);
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await anonymous.json(), {
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Silakan login terlebih dahulu.' },
    });

    for (const username of ['peminjam.dummy', 'admin.dummy']) {
      const response = await decide(baseUrl, await login(baseUrl, username));
      assert.equal(response.status, 403, username);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), {
        error: { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' },
      });
    }
  });
});

test('POST /api/loans/:loanId/decision lets only the responsible officer decide (US-09)', async () => {
  await withServer(async ({ baseUrl }) => {
    // The seed pending loan's asset belongs to staff.dummy; supervisor.dummy passes the role
    // guard but is not the responsible officer, so the decision is refused 403 (AC3).
    const refused = await decide(baseUrl, await login(baseUrl, 'supervisor.dummy'));
    assert.equal(refused.status, 403);
    assert.equal(refused.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await refused.text(), SECRET_PATTERN);

    const approved = await decide(baseUrl, await login(baseUrl, 'staff.dummy'));
    assert.equal(approved.status, 200);
    assert.equal(approved.headers.get('cache-control'), 'no-store');
    const { loan } = await approved.json();
    assert.equal(loan.id, 'loan-dummy-pending');
    assert.equal(loan.status, 'DISETUJUI');
  });
});

test('wrong roles never reach the decision handler (spy probe)', async () => {
  const db = freshDatabase();
  const auth = createAuthRouter(db);
  const { requireRole } = createRoleGuards({ resolveSession: auth.resolveSession });
  const reached = [];
  const app = express();
  app.use('/api/auth', auth.router);
  app.post('/api/loans/:loanId/decision', requireRole(denyJson, 'STAFF_LAPANGAN', 'SUPERVISOR_SARPRAS'),
    (request, response) => {
      reached.push(request.params.loanId);
      response.json({ handled: true });
    });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await decide(baseUrl, undefined)).status, 401);
    for (const username of ['peminjam.dummy', 'admin.dummy']) {
      assert.equal((await decide(baseUrl, await login(baseUrl, username))).status, 403, username);
    }
    assert.deepEqual(reached, []);

    // Proven reachable for the allowed roles, so the spy is not trivially empty.
    for (const username of ['staff.dummy', 'supervisor.dummy']) {
      assert.equal((await decide(baseUrl, await login(baseUrl, username))).status, 200, username);
    }
    assert.deepEqual(reached, ['loan-dummy-pending', 'loan-dummy-pending']);
  } finally {
    server.close();
    await once(server, 'close');
  }
  // Closed only now: an earlier close raises 500 inside the guard, hiding a passing 401/403.
  db.close();
});

test('role claims in body, query or headers never raise access', async () => {
  await withServer(async ({ baseUrl }) => {
    const cookie = await login(baseUrl, 'peminjam.dummy');
    const attempts = [
      asUser(cookie, `${baseUrl}/api/admin/users?role=SUPER_ADMIN&username=admin.dummy`),
      asUser(cookie, `${baseUrl}/api/admin/users`, { headers: { 'x-role': 'SUPER_ADMIN', 'x-user-role': 'SUPER_ADMIN' } }),
      asUser(cookie, `${baseUrl}/admin.html?role=SUPER_ADMIN`, { redirect: 'manual' }),
      decide(baseUrl, cookie, { body: JSON.stringify({ decision: 'DISETUJUI', role: 'SUPERVISOR_SARPRAS' }) }),
      decide(baseUrl, cookie, { headers: { 'x-role': 'STAFF_LAPANGAN' } }),
    ];
    const statuses = [];
    for (const response of attempts) statuses.push((await response).status);
    assert.deepEqual(statuses, [403, 403, 403, 403, 403]);

    // A forged username query cannot borrow the admin's session either.
    const forged = await asUser(cookie, `${baseUrl}/api/admin/users?username=admin.dummy`);
    assert.equal(forged.status, 403);
  });
});

test('role changes and deactivation after login apply to the next request', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const cookie = await login(baseUrl, 'peminjam.dummy');
    assert.equal((await asUser(cookie, `${baseUrl}/api/admin/users`)).status, 403);

    // Promoted in the database: the same session is now an admin, no re-login.
    db.prepare("UPDATE users SET role = 'SUPER_ADMIN' WHERE username = 'peminjam.dummy'").run();
    assert.equal((await asUser(cookie, `${baseUrl}/api/admin/users`)).status, 200);
    assert.equal((await asUser(cookie, `${baseUrl}/admin.html`)).status, 200);

    // Demoted again: access is lost immediately.
    db.prepare("UPDATE users SET role = 'UNIT_PEMINJAM' WHERE username = 'peminjam.dummy'").run();
    assert.equal((await asUser(cookie, `${baseUrl}/api/admin/users`)).status, 403);

    // A deactivated account is treated as anonymous, not as a forbidden role.
    const adminCookie = await login(baseUrl, 'admin.dummy');
    assert.equal((await asUser(adminCookie, `${baseUrl}/api/admin/users`)).status, 200);
    db.prepare("UPDATE users SET is_active = 0 WHERE username = 'admin.dummy'").run();
    assert.equal((await asUser(adminCookie, `${baseUrl}/api/admin/users`)).status, 401);
    const page = await asUser(adminCookie, `${baseUrl}/admin.html`, { redirect: 'manual' });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), '/login.html');
  });
});

test('root redirects every active role to dashboard and deactivated sessions to login', async () => {
  await withServer(async ({ baseUrl, db }) => {
    for (const username of ['staff.dummy', 'peminjam.dummy', 'supervisor.dummy', 'admin.dummy']) {
      const cookie = await login(baseUrl, username);
      for (const path of ['/', '/index.html']) {
        for (const method of ['GET', 'HEAD']) {
          const response = await asUser(cookie, `${baseUrl}${path}`, { method, redirect: 'manual' });
          assert.equal(response.status, 302, `${method} ${path} ${username}`);
          assert.equal(response.headers.get('location'), '/dashboard.html');
          assert.equal(response.headers.get('cache-control'), 'no-store');
          if (method === 'GET') assert.match(await response.text(), /\/dashboard\.html/);
        }
      }
      if (username === 'admin.dummy') {
        db.prepare("UPDATE users SET is_active = 0 WHERE username = 'admin.dummy'").run();
        for (const path of ['/', '/index.html']) {
          const response = await asUser(cookie, `${baseUrl}${path}`, { redirect: 'manual' });
          assert.equal(response.status, 302);
          assert.equal(response.headers.get('location'), '/login.html');
          assert.equal(response.headers.get('cache-control'), 'no-store');
        }
      }
    }
  });
});

test('protected routes stay uncacheable and answer other methods with the standard 404', async () => {
  await withServer(async ({ baseUrl }) => {
    const cookie = await login(baseUrl, 'admin.dummy');
    // Only GET is defined here, so other methods fall through to the standard 404 and leak nothing.
    assert.equal((await asUser(cookie, `${baseUrl}/api/admin/users`, { method: 'POST' })).status, 404);
    assert.equal((await asUser(cookie, `${baseUrl}/admin.html`, { method: 'POST' })).status, 404);
    // A GET on the decision route is not defined either.
    assert.equal((await asUser(cookie, `${baseUrl}/api/loans/loan-dummy-pending/decision`)).status, 404);
    // HEAD follows the GET guard, so a non-admin gets the same refusal with no body.
    const head = await asUser(await login(baseUrl, 'staff.dummy'), `${baseUrl}/api/admin/users`, { method: 'HEAD' });
    assert.equal(head.status, 403);
  });
});

test('US-01 and US-00 behaviour is unchanged for public routes', async () => {
  await withServer(async ({ baseUrl }) => {
    assert.deepEqual(await (await fetch(`${baseUrl}/api/health`)).json(), { status: 'ok', database: 'ok' });
    const home = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(home.status, 302);
    assert.equal(home.headers.get('location'), '/login.html');
    assert.equal(home.headers.get('cache-control'), 'no-store');
    assert.equal(await (await fetch(`${baseUrl}/tidak-ada`)).text(), 'Not found');
    const session = await fetch(`${baseUrl}/api/auth/session`);
    assert.deepEqual(await session.json(), { authenticated: false });
  });
});
