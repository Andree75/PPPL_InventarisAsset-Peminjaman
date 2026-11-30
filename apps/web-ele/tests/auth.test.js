import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiError, roleNames, validUser } from '../src/api/core/auth.ts';

const valid = { username: 'admin.dummy', displayName: 'Admin Dummy', role: 'SUPER_ADMIN', unitId: null };

test('validUser only accepts the existing public session contract', () => {
  assert.equal(validUser(valid), true);
  assert.equal(validUser({ ...valid, role: 'UNKNOWN' }), false);
  assert.equal(validUser({ ...valid, unitId: 1 }), false);
  assert.equal(validUser(null), false);
  assert.equal(roleNames[valid.role], 'Super Admin');
});

test('ApiError keeps the API status and error code for auth handling', () => {
  const error = new ApiError('Username atau kata sandi salah.', 401, 'INVALID_CREDENTIALS');
  assert.equal(error.status, 401);
  assert.equal(error.code, 'INVALID_CREDENTIALS');
  assert.match(error.message, /kata sandi/);
});
