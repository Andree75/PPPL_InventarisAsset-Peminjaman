import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { after, test } from 'node:test';
import { COOKIE_NAME, createAuthRouter } from '../src/auth/routes.js';
import { openDatabase } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';
import { chunkedPost } from './chunked.js';

const PASSWORD = 'CampusAsset!2026';
const dataDir = mkdtempSync(join(tmpdir(), 'campusasset-auth-'));
let dbCounter = 0;

function openTestDatabase() {
  const db = openDatabase(join(dataDir, `db-${dbCounter++}.sqlite`));
  migrate(db);
  seed(db);
  return db;
}

// The real app, or just the auth router when a test needs its limiter state.
async function withServer(run, options = {}) {
  const db = openTestDatabase();
  const auth = createAuthRouter(db, { secureCookie: options.nodeEnv === 'production' });
  const app = express();
  app.disable('x-powered-by');
  app.use('/api/auth', auth.router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ baseUrl, db, limiter: auth.limiter });
  } finally {
    server.close();
    await once(server, 'close');
    db.close();
  }
}

function postLogin(baseUrl, body, headers = {}) {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function sessionCookie(response) {
  const header = response.headers.get('set-cookie');
  return header ? header.split(';')[0].split('=')[1] : undefined;
}

async function loginAs(baseUrl, username) {
  const response = await postLogin(baseUrl, { username, password: PASSWORD });
  assert.equal(response.status, 200, `login ${username}`);
  return sessionCookie(response);
}

const getSession = (baseUrl, token) =>
  fetch(`${baseUrl}/api/auth/session`, { headers: token ? { cookie: `${COOKIE_NAME}=${token}` } : {} });

after(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));

test('login succeeds for all four seed roles with the right profile', async () => {
  await withServer(async ({ baseUrl }) => {
    const expected = [
      ['staff.dummy', 'STAFF_LAPANGAN', 'unit-sarpras'],
      ['peminjam.dummy', 'UNIT_PEMINJAM', 'unit-fti'],
      ['supervisor.dummy', 'SUPERVISOR_SARPRAS', 'unit-sarpras'],
      ['admin.dummy', 'SUPER_ADMIN', null],
    ];
    for (const [username, role, unitId] of expected) {
      const response = await postLogin(baseUrl, { username, password: PASSWORD });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie');
      assert.match(cookie, new RegExp(`^${COOKIE_NAME}=[0-9a-f]{64};`));
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Strict/);
      assert.match(cookie, /Path=\//);
      assert.match(cookie, /Max-Age=28800/);
      assert.doesNotMatch(cookie, /Secure/);
      const body = await response.json();
      assert.deepEqual(Object.keys(body), ['user']);
      assert.equal(body.user.username, username);
      assert.equal(body.user.role, role);
      assert.equal(body.user.unitId, unitId);
      assert.deepEqual(JSON.parse(JSON.stringify(body)).user.unitId, unitId);
      assert.equal(response.headers.get('x-powered-by'), null);
      assert.doesNotMatch(JSON.stringify(body), /scrypt\$|[0-9a-f]{64}/);
    }
  });
});

test('auth responses are not cacheable', async () => {
  await withServer(async ({ baseUrl }) => {
    const login = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD });
    const token = sessionCookie(login);
    const responses = [
      login,
      await getSession(baseUrl),
      await getSession(baseUrl, token),
      await postLogin(baseUrl, { username: 'staff.dummy', password: 'salah' }),
      await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: { cookie: `${COOKIE_NAME}=${token}` } }),
    ];
    for (const response of responses) {
      assert.equal(response.headers.get('cache-control'), 'no-store', `${response.url} ${response.status}`);
    }
  });
});

test('chunked requests without Content-Length still get the media-type check', async () => {
  await withServer(async ({ baseUrl }) => {
    const textPlain = await chunkedPost(baseUrl, '/api/auth/login', `{"username":"staff.dummy","password":"${PASSWORD}"}`, 'text/plain');
    assert.equal(textPlain.status, 415);
    assert.equal(JSON.parse(textPlain.body).error.code, 'UNSUPPORTED_MEDIA_TYPE');

    const json = await chunkedPost(baseUrl, '/api/auth/login', JSON.stringify({ username: 'staff.dummy', password: PASSWORD }));
    assert.equal(json.status, 200);
    assert.match(json.headers['set-cookie'][0], new RegExp(`^${COOKIE_NAME}=[0-9a-f]{64};`));

    const malformedChunked = await chunkedPost(baseUrl, '/api/auth/login', '{"username":"admin.dummy","password":"x"');
    assert.equal(malformedChunked.status, 400);

    // Logout without a body (fetch sends Content-Length: 0) and chunked empty bodies stay 200.
    const emptyLogout = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(emptyLogout.status, 200);
    const chunkedLogout = await chunkedPost(baseUrl, '/api/auth/logout', '');
    assert.equal(chunkedLogout.status, 200);
  });
});

test('malformed login bodies count toward the limit and then return 429', async () => {
  await withServer(async ({ baseUrl }) => {
    const malformed = [
      '{"username":"staff.dummy","password":',
      '{"username":"staff.dummy","password":"x"',
      `{"username":"staff.dummy","password":"${'x'.repeat(17000)}"}`,
      '{"username":"staff.dummy"}',
      '{"username":"staff.dummy","password":"x","extra":1}',
    ];
    const expected = [400, 400, 413, 400, 400];
    for (const [index, body] of malformed.entries()) {
      const response = await postLogin(baseUrl, body);
      assert.equal(response.status, expected[index], body.slice(0, 40));
    }

    const blocked = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);

    // Still blocked for another malformed request with the same username.
    const stillBlocked = await postLogin(baseUrl, '{"username":"staff.dummy","password":');
    assert.equal(stillBlocked.status, 429);
    assert.ok(Number(stillBlocked.headers.get('retry-after')) >= 1);

    // A different username is unaffected.
    assert.equal((await postLogin(baseUrl, { username: 'admin.dummy', password: PASSWORD })).status, 200);
  });
});

test('malformed JSON with a non-JSON content type is blocked once the limit is reached', async () => {
  await withServer(async ({ baseUrl, limiter }) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await chunkedPost(baseUrl, '/api/auth/login', '{"username":"supervisor.dummy","password":"x"', 'text/plain');
      assert.equal(response.status, 415);
      if (attempt === 4) assert.equal(limiter.size, 1);
    }
    const blocked = await chunkedPost(baseUrl, '/api/auth/login', '{"username":"supervisor.dummy","password":"x"', 'text/plain');
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers['retry-after']) >= 1);
  });
});

test('usernames that are absent or invalid never create a limiter key', async () => {
  await withServer(async ({ baseUrl, limiter }) => {
    const bodies = [
      // Usernames too long for the 2024-byte raw prefix are not recoverable, so these stay uncounted.
      `{"username":"${'a'.repeat(3000)}","password":"x"`,
      '{"password":"x"}',
      '{"username":1,"password":"x"}',
      '{"username":null,"password":"x"}',
      '[]',
      'not json at all',
      // Duplicate keys are parsed as the last value, so the first one must not be used.
      '{"username":"staff.dummy","username":{"nested":true}}',
    ];
    for (const body of bodies) {
      const response = await postLogin(baseUrl, body);
      assert.equal(response.status, 400, body.slice(0, 60));
    }
    assert.equal(limiter.size, 0);

    // The unparseable-but-extractable case still counts, proving extraction itself works.
    await postLogin(baseUrl, '{"username":"staff.dummy","password":');
    assert.equal(limiter.size, 1);
  });
});

test('a burst of concurrent malformed attempts cannot slip past the limit', async () => {
  await withServer(async ({ baseUrl }) => {
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => postLogin(baseUrl, '{"username":"concurrent.dummy","password":')),
    );
    const statuses = responses.map((response) => response.status).sort();
    assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429, 429, 429]);
    for (const response of responses.filter((item) => item.status === 429)) {
      assert.ok(Number(response.headers.get('retry-after')) >= 1);
    }
  });
});

test('malformed JSON is not logged with its content', async (t) => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args.join(' ')));
  await withServer(async ({ baseUrl }) => {
    const secret = 'S3cretFragment!';
    const response = await postLogin(baseUrl, `{"username":"staff.dummy","password":"${secret}"`);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
  });
  const logged = errors.join('\n');
  assert.doesNotMatch(logged, /S3cretFragment|password|stack/i);
});

test('production mode adds the Secure flag to the cookie', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD });
    assert.match(response.headers.get('set-cookie'), /; Secure;?/);
  }, { nodeEnv: 'production' });
});

test('credential failures are indistinguishable and never set a cookie', async () => {
  await withServer(async ({ baseUrl, db }) => {
    db.prepare("UPDATE users SET is_active = 0 WHERE username = 'peminjam.dummy'").run();
    const wrongPassword = await postLogin(baseUrl, { username: 'staff.dummy', password: 'salah' });
    const unknownUser = await postLogin(baseUrl, { username: 'tidak.ada', password: PASSWORD });
    const inactive = await postLogin(baseUrl, { username: 'peminjam.dummy', password: PASSWORD });

    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownUser.status, 401);
    assert.equal(inactive.status, 401);
    const bodies = [];
    for (const response of [wrongPassword, unknownUser, inactive]) {
      assert.equal(response.headers.get('set-cookie'), null);
      bodies.push(await response.json());
    }
    for (const body of bodies) {
      assert.deepEqual(body, {
        error: { code: 'INVALID_CREDENTIALS', message: 'Username atau kata sandi salah.' },
      });
    }
  });
});

test('inactive accounts are rejected with the same response', async () => {
  await withServer(async ({ baseUrl, db }) => {
    db.prepare("UPDATE users SET is_active = 0 WHERE username = 'staff.dummy'").run();
    const response = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: { code: 'INVALID_CREDENTIALS', message: 'Username atau kata sandi salah.' },
    });
  });
});

test('a corrupted password hash is rejected instead of authenticating', async () => {
  await withServer(async ({ baseUrl, db }) => {
    for (const broken of ['scrypt$zz$zz', 'plaintext-hash', '', PASSWORD]) {
      db.prepare("UPDATE users SET password_hash = ? WHERE username = 'staff.dummy'").run(broken);
      const response = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD });
      assert.equal(response.status, 401, `hash ${JSON.stringify(broken)} must not authenticate`);
    }
  });
});

test('invalid bodies return 400 VALIDATION_ERROR', async () => {
  await withServer(async ({ baseUrl }) => {
    // Each case uses a distinct username so the shared IP+username limit does not turn later cases into 429.
    const bodies = [
      'null',
      '[]',
      '"string"',
      '42',
      '{"username":"missing.password"}',
      '{"password":"x"}',
      '{"username":"","password":"x"}',
      '{"username":"empty.password","password":""}',
      '{"username":1,"password":"x"}',
      '{"username":"typed.user","password":{"a":1}}',
      `{"username":"${'a'.repeat(129)}","password":"x"}`,
      `{"username":"long.password","password":"${'a'.repeat(1025)}"}`,
      // additionalProperties: false in the contract, including keys that would look like privilege escalation.
      '{"username":"extra.role","password":"x","role":"SUPER_ADMIN"}',
      '{"username":"extra.unit","password":"CampusAsset!2026","unitId":"unit-feb"}',
      '{"username":"proto.user","password":"x","__proto__":{"polluted":true}}',
      'not json',
    ];
    for (const body of bodies) {
      const response = await postLogin(baseUrl, body);
      assert.equal(response.status, 400, `body ${body.slice(0, 40)}`);
      assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
    }
  });
});

test('boundary-length credentials are validated, not crashed on', async () => {
  await withServer(async ({ baseUrl }) => {
    const username = 'a'.repeat(128);
    const password = 'Z'.repeat(1024);
    const response = await postLogin(baseUrl, { username, password });
    assert.equal(response.status, 401);
  });
});

test('non-JSON content types are rejected with 415', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ username: 'staff.dummy', password: PASSWORD }),
    });
    assert.equal(response.status, 415);
    assert.equal((await response.json()).error.code, 'UNSUPPORTED_MEDIA_TYPE');
  });
});

test('bodies over 16 KiB are rejected', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await postLogin(baseUrl, { username: 'staff.dummy', password: 'a'.repeat(17000) });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
  });
});

test('logout keeps the JSON body checks and stays out of the rate limiter', async () => {
  await withServer(async ({ baseUrl, limiter }) => {
    const post = (body, headers = {}) => fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });

    const malformed = await post('{"username":"staff.dummy","password":');
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, 'VALIDATION_ERROR');

    const oversize = await post(JSON.stringify({ username: 'staff.dummy', padding: 'a'.repeat(17000) }));
    assert.equal(oversize.status, 413);
    assert.equal((await oversize.json()).error.code, 'VALIDATION_ERROR');

    const wrongType = await post('{"a":1}', { 'content-type': 'text/plain' });
    assert.equal(wrongType.status, 415);
    assert.equal((await wrongType.json()).error.code, 'UNSUPPORTED_MEDIA_TYPE');

    // Bodyless (fetch sends Content-Length: 0) and chunked empty bodies are still idempotent 200s.
    assert.equal((await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' })).status, 200);
    assert.equal((await chunkedPost(baseUrl, '/api/auth/logout', '')).status, 200);
    assert.equal((await chunkedPost(baseUrl, '/api/auth/logout', '{"a":1}')).status, 200);

    // Well past the login limit, none of it may touch the limiter.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      assert.equal((await post('{"username":"staff.dummy","password":')).status, 400);
    }
    assert.equal(limiter.size, 0);
  });
});

test('a non-JSON body that never finishes is dropped, not recorded', async () => {
  await withServer(async ({ baseUrl, limiter }) => {
    const { port } = new URL(baseUrl);
    const socket = net.connect(port, '127.0.0.1');
    const closed = new Promise((resolve) => socket.once('close', resolve));
    let received = '';
    socket.on('data', (chunk) => { received += chunk; });
    await once(socket, 'connect');
    // Headers and a body that stops short of Content-Length, then vanish: the request never ends.
    socket.write('POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: text/plain\r\nContent-Length: 1000\r\n\r\n{"username":"aborted.dummy"');
    await delay(50);
    socket.destroy();
    await closed;

    // No answer reached the client and the partial username was never counted.
    assert.equal(received, '');
    assert.equal(limiter.size, 0);
  });
});

test('foreign Origins are rejected, same-origin and absent Origins allowed', async () => {
  await withServer(async ({ baseUrl }) => {
    const foreign = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD }, { origin: 'http://evil.example' });
    assert.equal(foreign.status, 403);
    assert.equal((await foreign.json()).error.code, 'ORIGIN_NOT_ALLOWED');
    assert.equal(foreign.headers.get('set-cookie'), null);

    const nullOrigin = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD }, { origin: 'null' });
    assert.equal(nullOrigin.status, 403);

    const sameOrigin = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD }, { origin: baseUrl });
    assert.equal(sameOrigin.status, 200);

    const logoutForeign = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: { origin: 'http://evil.example' } });
    assert.equal(logoutForeign.status, 403);
  });
});

test('login is rate limited per IP + username with Retry-After', async () => {
  await withServer(async ({ baseUrl }) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await postLogin(baseUrl, { username: 'staff.dummy', password: 'salah' });
      assert.equal(response.status, 401);
    }
    const blocked = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD });
    assert.equal(blocked.status, 429);
    const retryAfter = Number(blocked.headers.get('retry-after'));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1);
    assert.deepEqual(await blocked.json(), {
      error: { code: 'LOGIN_RATE_LIMITED', message: 'Terlalu banyak percobaan login. Coba lagi nanti.' },
    });

    const otherUser = await postLogin(baseUrl, { username: 'admin.dummy', password: PASSWORD });
    assert.equal(otherUser.status, 200, 'limit is per username');
  });
});

test('case variants of a username cannot bypass the login limit', async () => {
  await withServer(async ({ baseUrl }) => {
    const variants = ['staff.dummy', 'STAFF.DUMMY', 'Staff.Dummy', 'staff.dummy '];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await postLogin(baseUrl, { username: variants[attempt % variants.length], password: 'salah' });
      assert.equal(response.status, 401);
    }
    for (const username of variants) {
      const blocked = await postLogin(baseUrl, { username, password: PASSWORD });
      assert.equal(blocked.status, 429, `variant ${JSON.stringify(username)} must be blocked`);
      assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    }
  });
});

test('a successful login resets the failure counter', async () => {
  await withServer(async ({ baseUrl }) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await postLogin(baseUrl, { username: 'staff.dummy', password: 'salah' });
    }
    assert.equal((await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD })).status, 200);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      assert.equal((await postLogin(baseUrl, { username: 'staff.dummy', password: 'salah' })).status, 401);
    }
  });
});

test('session reports the logged-in user and nothing for anonymous requests', async () => {
  await withServer(async ({ baseUrl }) => {
    const anonymous = await getSession(baseUrl);
    assert.equal(anonymous.status, 200);
    assert.deepEqual(await anonymous.json(), { authenticated: false });

    const token = await loginAs(baseUrl, 'supervisor.dummy');
    const response = await getSession(baseUrl, token);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      authenticated: true,
      user: { username: 'supervisor.dummy', displayName: 'Akun Dummy Supervisor', role: 'SUPERVISOR_SARPRAS', unitId: 'unit-sarpras' },
    });
    assert.equal(response.headers.get('x-powered-by'), null);
  });
});

test('random, tampered and other-purpose tokens are not accepted', async () => {
  await withServer(async ({ baseUrl }) => {
    const token = await loginAs(baseUrl, 'staff.dummy');
    const tampered = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
    const candidates = ['', 'a'.repeat(64), tampered, token.toUpperCase()];
    for (const candidate of candidates) {
      const response = await getSession(baseUrl, candidate);
      assert.deepEqual(await response.json(), { authenticated: false });
    }
    const withoutCookieHeader = await fetch(`${baseUrl}/api/auth/session`, { headers: { cookie: 'other=x' } });
    assert.deepEqual(await withoutCookieHeader.json(), { authenticated: false });
  });
});

test('expired sessions are rejected', async () => {
  const db = openTestDatabase();
  let clock = Date.now();
  const { createSessionStore } = await import('../src/auth/sessionStore.js');
  const { createAuthRouter } = await import('../src/auth/routes.js');
  const sessions = createSessionStore({ now: () => clock });
  const auth = createAuthRouter(db, { sessionStore: sessions });
  const sessionStore = auth.sessionStore;
  const token = sessionStore.create('user-staff');
  assert.equal(auth.resolveSession({ get: () => `${COOKIE_NAME}=${token}` }).username, 'staff.dummy');
  clock += 8 * 60 * 60 * 1000 + 1;
  assert.equal(auth.resolveSession({ get: () => `${COOKIE_NAME}=${token}` }), null);
  assert.equal(sessionStore.size, 0, 'expired entry is removed');
  db.close();
});

test('logging out invalidates the session, clears the cookie, and is idempotent', async () => {
  await withServer(async ({ baseUrl }) => {
    const token = await loginAs(baseUrl, 'staff.dummy');
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { cookie: `${COOKIE_NAME}=${token}` },
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { loggedOut: true });
      assert.match(response.headers.get('set-cookie'), new RegExp(`^${COOKIE_NAME}=; .*Max-Age=0`));
    }
    assert.deepEqual(await (await getSession(baseUrl, token)).json(), { authenticated: false });

    const noCookie = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(noCookie.status, 200);
  });
});

test('logging in again replaces the session issued with the old cookie', async () => {
  await withServer(async ({ baseUrl }) => {
    const first = await loginAs(baseUrl, 'staff.dummy');
    const response = await postLogin(baseUrl, { username: 'staff.dummy', password: PASSWORD }, { cookie: `${COOKIE_NAME}=${first}` });
    const second = sessionCookie(response);
    assert.notEqual(first, second);
    assert.deepEqual(await (await getSession(baseUrl, first)).json(), { authenticated: false });
    assert.equal((await (await getSession(baseUrl, second)).json()).authenticated, true);
  });
});

test('deactivating a user also invalidates existing sessions', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const token = await loginAs(baseUrl, 'staff.dummy');
    db.prepare("UPDATE users SET is_active = 0 WHERE username = 'staff.dummy'").run();
    assert.deepEqual(await (await getSession(baseUrl, token)).json(), { authenticated: false });
  });
});