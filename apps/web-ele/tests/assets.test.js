import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canChangeLocation,
  createAsset,
  listReferenceRooms,
  listReferenceUnits,
  listReferenceUsers,
  manualTransitions,
  missingAssetFieldLabels,
  statusNames,
  updateAssetLocation,
  updateAssetStatus,
  validAsset,
  validReferenceRoom,
  validReferenceUnit,
  validReferenceUser,
} from '../src/api/core/assets.ts';

const asset = {
  id: 'asset-laptop-07',
  assetNumber: 'AST-007',
  name: 'Laptop 07',
  category: 'Elektronik',
  unitId: 'unit-sarpras',
  roomId: 'room-lab-1',
  responsibleUserId: 'user-staff',
  status: 'TERSEDIA',
  createdAt: '2026-12-08T04:00:00.000Z',
  updatedAt: '2026-12-08T04:00:00.000Z',
};

test('validAsset accepts the contract shape and rejects bad numbers, statuses, and dates', () => {
  assert.equal(validAsset(asset), true);
  assert.equal(validAsset({ ...asset, assetNumber: 'AST-DUMMY-001' }), false);
  assert.equal(validAsset({ ...asset, assetNumber: 'AST-ABC' }), false);
  assert.equal(validAsset({ ...asset, status: 'HILANG' }), false);
  assert.equal(validAsset({ ...asset, createdAt: 'bukan-waktu' }), false);
  assert.equal(validAsset({ ...asset, roomId: 12 }), false);
  assert.equal(validAsset(null), false);
});

test('validReferenceUnit, validReferenceRoom, and validReferenceUser accept contract shapes and reject malformed rows', () => {
  assert.equal(validReferenceUnit({ id: 'unit-sarpras', code: 'SARPRAS', name: 'Unit Dummy Sarpras' }), true);
  assert.equal(validReferenceUnit({ id: 'unit-sarpras', code: 'SARPRAS' }), false);
  assert.equal(validReferenceRoom({ id: 'room-lab-1', code: 'R-01', name: 'Ruang Dummy Lab 1', location: 'Gedung Dummy A' }), true);
  assert.equal(validReferenceRoom({ id: 'room-lab-1', code: 'R-01', name: 'Ruang Dummy Lab 1' }), false);
  assert.equal(validReferenceUser({ id: 'user-staff', username: 'staff.dummy', displayName: 'Akun Dummy Staff', role: 'STAFF_LAPANGAN', unitId: 'unit-sarpras' }), true);
  assert.equal(validReferenceUser({ id: 'user-admin', username: 'admin.dummy', displayName: 'Akun Dummy Admin', role: 'SUPER_ADMIN', unitId: null }), true);
  assert.equal(validReferenceUser({ id: 'user-staff', username: 'staff.dummy', displayName: 'Akun Dummy Staff', role: 'UNKNOWN', unitId: 'unit-sarpras' }), false);
  assert.equal(validReferenceUser(null), false);
});

test('createAsset sends only the five documented fields to POST /api/assets', async (t) => {
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested = { url, init };
    return { ok: true, text: async () => JSON.stringify({ asset }) };
  });
  assert.deepEqual(await createAsset({ name: 'Laptop 07', category: 'Elektronik', unitId: 'unit-sarpras', roomId: 'room-lab-1', responsibleUserId: 'user-staff' }), { asset });
  assert.equal(requested.url, '/api/assets');
  assert.equal(requested.init.method, 'POST');
  assert.deepEqual(JSON.parse(requested.init.body), { name: 'Laptop 07', category: 'Elektronik', unitId: 'unit-sarpras', roomId: 'room-lab-1', responsibleUserId: 'user-staff' });
});

test('reference lists hit the documented endpoints', async (t) => {
  const requestedUrls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requestedUrls.push(url);
    if (url === '/api/reference/units') return { ok: true, text: async () => JSON.stringify({ units: [] }) };
    if (url === '/api/reference/rooms') return { ok: true, text: async () => JSON.stringify({ rooms: [] }) };
    return { ok: true, text: async () => JSON.stringify({ users: [] }) };
  });
  assert.deepEqual(await listReferenceUnits(), { units: [] });
  assert.deepEqual(await listReferenceRooms(), { rooms: [] });
  assert.deepEqual(await listReferenceUsers(), { users: [] });
  assert.deepEqual(requestedUrls, ['/api/reference/units', '/api/reference/rooms', '/api/reference/users']);
});

test('createAsset preserves the server validation message naming the missing field', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: false,
    status: 400,
    text: async () => JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Kategori.' } }),
  }));
  await assert.rejects(createAsset({ name: 'Laptop 07', category: '', unitId: 'unit-sarpras', roomId: 'room-lab-1', responsibleUserId: 'user-staff' }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.message, 'Field wajib belum diisi: Kategori.');
    return true;
  });
});

test('missingAssetFieldLabels names exactly the one required field left empty', () => {
  const complete = { name: 'Laptop 07', category: 'Elektronik', unitId: 'unit-sarpras', roomId: 'room-lab-1', responsibleUserId: 'user-staff' };
  assert.deepEqual(missingAssetFieldLabels({ ...complete, name: '' }), ['Nama aset']);
  assert.deepEqual(missingAssetFieldLabels({ ...complete, name: '   ' }), ['Nama aset']);
  assert.deepEqual(missingAssetFieldLabels({ ...complete, category: '' }), ['Kategori']);
  assert.deepEqual(missingAssetFieldLabels({ ...complete, category: '   ' }), ['Kategori']);
  assert.deepEqual(missingAssetFieldLabels({ ...complete, unitId: '' }), ['Unit']);
  assert.deepEqual(missingAssetFieldLabels({ ...complete, roomId: '' }), ['Lokasi']);
  assert.deepEqual(missingAssetFieldLabels({ ...complete, responsibleUserId: '' }), ['Penanggung jawab']);
});

test('missingAssetFieldLabels names every missing field in contract order and none when complete', () => {
  const complete = { name: 'Laptop 07', category: 'Elektronik', unitId: 'unit-sarpras', roomId: 'room-lab-1', responsibleUserId: 'user-staff' };
  assert.deepEqual(missingAssetFieldLabels(complete), []);
  const missing = missingAssetFieldLabels({ name: '', category: '', unitId: '', roomId: '', responsibleUserId: '' });
  assert.deepEqual(missing, ['Nama aset', 'Kategori', 'Unit', 'Lokasi', 'Penanggung jawab']);
  assert.equal(
    `Field wajib belum diisi: ${missing.join(', ')}.`,
    'Field wajib belum diisi: Nama aset, Kategori, Unit, Lokasi, Penanggung jawab.',
  );
  assert.equal(
    `Field wajib belum diisi: ${missingAssetFieldLabels({ ...complete, category: '' }).join(', ')}.`,
    'Field wajib belum diisi: Kategori.',
  );
});

test('createAsset preserves 401 and 403 without a side effect on the client', async (t) => {
  for (const status of [401, 403]) {
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: false,
      status,
      text: async () => JSON.stringify({ error: { code: status === 401 ? 'AUTHENTICATION_REQUIRED' : 'FORBIDDEN', message: status === 401 ? 'Silakan login terlebih dahulu.' : 'Anda tidak memiliki akses ke fitur ini.' } }),
    }));
    await assert.rejects(createAsset({ name: 'Laptop 07', category: 'Elektronik', unitId: 'unit-sarpras', roomId: 'room-lab-1', responsibleUserId: 'user-staff' }), (error) => {
      assert.equal(error.status, status);
      return true;
    });
  }
});


test('manualTransitions lists only the five manual transitions of SPEC §3', () => {
  assert.deepEqual(manualTransitions('TERSEDIA'), ['PERBAIKAN', 'RUSAK']);
  assert.deepEqual(manualTransitions('DIPINJAM'), []);
  assert.deepEqual(manualTransitions('PERBAIKAN'), ['TERSEDIA', 'RUSAK']);
  assert.deepEqual(manualTransitions('RUSAK'), ['PERBAIKAN']);
  assert.deepEqual(manualTransitions('HILANG'), []);
});

test('statusNames labels the four statuses in Indonesian', () => {
  assert.deepEqual(statusNames, { TERSEDIA: 'Tersedia', DIPINJAM: 'Dipinjam', PERBAIKAN: 'Perbaikan', RUSAK: 'Rusak' });
});

test('canChangeLocation allows location changes only while TERSEDIA', () => {
  assert.equal(canChangeLocation('TERSEDIA'), true);
  for (const status of ['DIPINJAM', 'PERBAIKAN', 'RUSAK']) assert.equal(canChangeLocation(status), false);
});

test('updateAssetStatus sends only toStatus to PATCH /api/assets/:id/status', async (t) => {
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested = { url, init };
    return { ok: true, text: async () => JSON.stringify({ asset: { ...asset, status: 'PERBAIKAN' } }) };
  });
  assert.deepEqual(await updateAssetStatus('asset-laptop-07', 'PERBAIKAN'), { asset: { ...asset, status: 'PERBAIKAN' } });
  assert.equal(requested.url, '/api/assets/asset-laptop-07/status');
  assert.equal(requested.init.method, 'PATCH');
  assert.deepEqual(JSON.parse(requested.init.body), { toStatus: 'PERBAIKAN' });
});

test('updateAssetLocation sends only roomId to PATCH /api/assets/:id/location', async (t) => {
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested = { url, init };
    return { ok: true, text: async () => JSON.stringify({ asset: { ...asset, roomId: 'room-lab-2' } }) };
  });
  assert.deepEqual(await updateAssetLocation('asset-laptop-07', 'room-lab-2'), { asset: { ...asset, roomId: 'room-lab-2' } });
  assert.equal(requested.url, '/api/assets/asset-laptop-07/location');
  assert.equal(requested.init.method, 'PATCH');
  assert.deepEqual(JSON.parse(requested.init.body), { roomId: 'room-lab-2' });
});

test('updateAssetStatus preserves the server 409 transition message', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: false,
    status: 409,
    text: async () => JSON.stringify({ error: { code: 'TRANSITION_NOT_ALLOWED', message: 'Aset yang sedang dipinjam hanya bisa kembali tersedia lewat pencatatan pengembalian.' } }),
  }));
  await assert.rejects(updateAssetStatus('asset-laptop-07', 'TERSEDIA'), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, 'TRANSITION_NOT_ALLOWED');
    assert.equal(error.message, 'Aset yang sedang dipinjam hanya bisa kembali tersedia lewat pencatatan pengembalian.');
    return true;
  });
});

test('updateAssetLocation preserves 400/401/403 without a side effect on the client', async (t) => {
  for (const [status, code] of [[400, 'VALIDATION_ERROR'], [401, 'AUTHENTICATION_REQUIRED'], [403, 'FORBIDDEN']]) {
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: false,
      status,
      text: async () => JSON.stringify({ error: { code, message: 'Pesan server.' } }),
    }));
    await assert.rejects(updateAssetLocation('asset-laptop-07', 'room-lab-2'), (error) => {
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      return true;
    });
  }
});
