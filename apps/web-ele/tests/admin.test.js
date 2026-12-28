import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listAudit, updateRole, validAuditEvent } from '../src/api/core/admin.ts';

const event = {
  id: '5ce279a5-d789-4fa0-858e-73a4ed06ee87',
  action: 'USER_ROLE_UPDATE',
  actor: { username: 'admin.dummy', role: 'SUPER_ADMIN' },
  entityType: 'USER',
  entityId: 'user-staff',
  changes: { role: { before: 'STAFF_LAPANGAN', after: 'SUPERVISOR_SARPRAS' }, unitId: { before: null, after: 'unit-fti' } },
  createdAt: '2026-12-01T04:00:00.000Z',
};

test('validAuditEvent accepts the contract, null changes, and rejects malformed events', () => {
  assert.equal(validAuditEvent(event), true);
  assert.equal(validAuditEvent({ ...event, changes: { role: { before: 'STAFF_LAPANGAN' } } }), false);
  assert.equal(validAuditEvent({ ...event, changes: { role: { before: null, after: {} } } }), false);
  assert.equal(validAuditEvent({ ...event, actor: { username: 'admin.dummy', role: 'UNKNOWN' } }), false);
  assert.equal(validAuditEvent({ ...event, createdAt: 'bukan-waktu' }), false);
  assert.equal(validAuditEvent(null), false);
});

test('validAuditEvent accepts ASSET_CREATE events from asset registration', () => {
  assert.equal(validAuditEvent({ ...event, action: 'ASSET_CREATE', entityType: 'ASSET', entityId: 'asset-laptop-07', changes: { assetNumber: { before: null, after: 'AST-007' }, status: { before: null, after: 'TERSEDIA' } } }), true);
  assert.equal(validAuditEvent({ ...event, action: 'ASSET_DELETE' }), false);
});

test('validAuditEvent accepts ASSET_STATUS_CHANGE and ASSET_LOCATION_CHANGE events', () => {
  assert.equal(validAuditEvent({ ...event, action: 'ASSET_STATUS_CHANGE', entityType: 'ASSET', entityId: 'asset-laptop-07', changes: { status: { before: 'TERSEDIA', after: 'PERBAIKAN' } } }), true);
  assert.equal(validAuditEvent({ ...event, action: 'ASSET_LOCATION_CHANGE', entityType: 'ASSET', entityId: 'asset-laptop-07', changes: { roomId: { before: 'room-lab-1', after: 'room-lab-2' } } }), true);
});

test('validAuditEvent accepts ROOM_CREATE/ROOM_UPDATE/ROOM_DEACTIVATE/ROOM_REACTIVATE with numeric and boolean changes', () => {
  const roomEvent = { ...event, entityType: 'ROOM', entityId: 'room-aula' };
  assert.equal(validAuditEvent({ ...roomEvent, action: 'ROOM_CREATE', changes: { code: { before: null, after: 'R-03' }, capacity: { before: null, after: 100 }, isActive: { before: null, after: true } } }), true);
  assert.equal(validAuditEvent({ ...roomEvent, action: 'ROOM_UPDATE', changes: { capacity: { before: 100, after: 120 } } }), true);
  assert.equal(validAuditEvent({ ...roomEvent, action: 'ROOM_DEACTIVATE', changes: { isActive: { before: true, after: false } } }), true);
  assert.equal(validAuditEvent({ ...roomEvent, action: 'ROOM_REACTIVATE', changes: { isActive: { before: false, after: true } } }), true);
  assert.equal(validAuditEvent({ ...roomEvent, action: 'ROOM_DELETE', changes: {} }), false);
  assert.equal(validAuditEvent({ ...roomEvent, action: 'ROOM_UPDATE', changes: { capacity: { before: 100, after: Number.NaN } } }), false);
});

test('updateRole sends only the documented role payload', async (t) => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    count += 1;
    assert.equal(url, '/api/admin/users/staff.dummy/role');
    assert.equal(init.method, 'PATCH');
    assert.deepEqual(JSON.parse(init.body), { role: 'SUPERVISOR_SARPRAS' });
    return { ok: true, text: async () => JSON.stringify({ user: { username: 'staff.dummy', role: 'SUPERVISOR_SARPRAS' } }) };
  });
  const noOp = updateRole('staff.dummy', 'SUPERVISOR_SARPRAS');
  const roleChange = updateRole('staff.dummy', 'SUPERVISOR_SARPRAS');
  await Promise.all([noOp, roleChange]);
  assert.equal(count, 2);
});

test('listAudit builds optional filters in memory', async (t) => {
  let requestedUrl;
  t.mock.method(globalThis, 'fetch', async (url) => {
    requestedUrl = url;
    return { ok: true, status: 200, text: async () => JSON.stringify({ events: [] }) };
  });
  assert.deepEqual(await listAudit('USER', 'user admin'), { events: [] });
  assert.equal(requestedUrl, '/api/admin/audit?entityType=USER&entityId=user+admin');
});

test('updateRole preserves the documented LAST_SUPER_ADMIN error', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: false,
    status: 409,
    text: async () => JSON.stringify({ error: { code: 'LAST_SUPER_ADMIN', message: 'Minimal satu Super Admin aktif harus tersisa.' } }),
  }));
  await assert.rejects(updateRole('admin.dummy', 'STAFF_LAPANGAN'), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, 'LAST_SUPER_ADMIN');
    assert.equal(error.message, 'Minimal satu Super Admin aktif harus tersisa.');
    return true;
  });
});

test('apiRequest preserves plain-text server errors from role updates', async (t) => {
  for (const [status, message] of [[404, 'Not found'], [500, 'Internal server error']]) {
    t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status, text: async () => message }));
    await assert.rejects(updateRole('staff.dummy', 'SUPERVISOR_SARPRAS'), (error) => {
      assert.equal(error.status, status);
      assert.equal(error.message, message);
      return true;
    });
  }
});


test('validAuditEvent accepts LOAN_CREATE events from loan submission (US-08)', () => {
  assert.equal(validAuditEvent({ ...event, action: 'LOAN_CREATE', entityType: 'LOAN', entityId: 'loan-uuid-1', changes: { status: { before: null, after: 'MENUNGGU' } } }), true);
  assert.equal(validAuditEvent({ ...event, action: 'LOAN_DELETE', entityType: 'LOAN' }), false);
  assert.equal(validAuditEvent({ ...event, action: 'LOAN_CREATE', entityType: 'BUILDING' }), false);
});


test('validAuditEvent accepts LOAN_APPROVE and LOAN_REJECT events from loan decisions (US-09)', () => {
  assert.equal(validAuditEvent({ ...event, action: 'LOAN_APPROVE', entityType: 'LOAN', entityId: 'loan-uuid-2', changes: { status: { before: 'MENUNGGU', after: 'DISETUJUI' } } }), true);
  assert.equal(validAuditEvent({ ...event, action: 'LOAN_REJECT', entityType: 'LOAN', entityId: 'loan-uuid-2', changes: { status: { before: 'MENUNGGU', after: 'DITOLAK' }, rejectionReason: { before: null, after: 'Aset dipakai kegiatan lain.' } } }), true);
  assert.equal(validAuditEvent({ ...event, action: 'LOAN_APPROVE', entityType: 'ASSET' }), true);
});
