import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLoginLimiter } from '../src/auth/loginLimiter.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { createSessionStore } from '../src/auth/sessionStore.js';

test('password hashes are salted scrypt and verify only the right password', () => {
  const first = hashPassword('CampusAsset!2026');
  const second = hashPassword('CampusAsset!2026');
  assert.match(first, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.notEqual(first, second, 'salt is random per hash');
  assert.equal(verifyPassword('CampusAsset!2026', first), true);
  assert.equal(verifyPassword('campusasset!2026', first), false);
  assert.equal(verifyPassword('CampusAsset!2026', first.replace(/\$[0-9a-f]{128}$/, `$${'0'.repeat(128)}`)), false);
});

test('malformed hashes never verify', () => {
  const malformed = [
    undefined, null, '', 'CampusAsset!2026', 'scrypt$$', 'scrypt$abc$def', 'bcrypt$' + 'a'.repeat(32) + '$' + 'b'.repeat(128),
    'scrypt$' + 'A'.repeat(32) + '$' + 'b'.repeat(128), `scrypt$${'a'.repeat(32)}$${'b'.repeat(126)}`,
  ];
  for (const stored of malformed) assert.equal(verifyPassword('CampusAsset!2026', stored), false, String(stored));
});

test('non-string passwords are rejected without throwing', () => {
  const stored = hashPassword('x');
  for (const password of [null, undefined, 123, {}, ['x']]) {
    assert.equal(verifyPassword(password, stored), false);
  }
});

test('a stored hash never equals the plaintext password', () => {
  assert.notEqual(hashPassword('CampusAsset!2026'), 'CampusAsset!2026');
});

test('session store issues 256-bit tokens and keeps only hashed keys', () => {
  const store = createSessionStore();
  const token = store.create('user-staff');
  const other = store.create('user-admin');
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.notEqual(token, other);
  assert.deepEqual(store.get(token), { userId: 'user-staff' });
  assert.deepEqual(store.get(other), { userId: 'user-admin' });
  store.destroy(token);
  assert.equal(store.get(token), null);
  assert.deepEqual(store.get(other), { userId: 'user-admin' });
});

test('session store evicts the oldest session at capacity', () => {
  const store = createSessionStore({ maxSessions: 2 });
  const first = store.create('a');
  store.create('b');
  store.create('c');
  assert.equal(store.size, 2);
  assert.equal(store.get(first), null);
});

test('login limiter counts 5 failures per IP + username, then blocks until the window ends', () => {
  let clock = 1_000_000;
  const limiter = createLoginLimiter({ now: () => clock });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal(limiter.check('10.0.0.1', 'staff.dummy'), 0);
    limiter.fail('10.0.0.1', 'staff.dummy');
  }
  assert.equal(limiter.check('10.0.0.1', 'staff.dummy'), 600);
  assert.equal(limiter.check('10.0.0.2', 'staff.dummy'), 0, 'other IP is unaffected');
  assert.equal(limiter.check('10.0.0.1', 'admin.dummy'), 0, 'other username is unaffected');
  clock += 10 * 60 * 1000;
  assert.equal(limiter.check('10.0.0.1', 'staff.dummy'), 0, 'window expired');
});

test('login limiter stays bounded and evicts oldest entries', () => {
  const limiter = createLoginLimiter({ maxEntries: 3 });
  for (let index = 0; index < 10; index += 1) limiter.fail('10.0.0.1', `user-${index}`);
  assert.ok(limiter.size <= 3);
});

test('login limiter cannot be bypassed with case or whitespace variants', () => {
  const limiter = createLoginLimiter();
  const variants = ['Staff.Dummy', 'STAFF.DUMMY', ' staff.dummy', 'staff.dummy '];
  for (const variant of variants) {
    for (let attempt = 0; attempt < 5; attempt += 1) limiter.fail('10.0.0.1', variant);
    assert.ok(limiter.check('10.0.0.1', 'staff.dummy') > 0, `${variant} must share the staff.dummy budget`);
    assert.ok(limiter.check('10.0.0.1', variant) > 0);
    limiter.reset('10.0.0.1', variant);
    assert.equal(limiter.check('10.0.0.1', 'staff.dummy'), 0, `reset via ${variant} clears the shared budget`);
  }
  assert.equal(limiter.size, 0);
});