import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canManageRooms,
  createRoom,
  listRooms,
  missingRoomFieldLabels,
  setRoomActive,
  updateRoom,
  validRoom,
} from '../src/api/core/rooms.ts';

const room = {
  id: 'room-aula',
  code: 'R-03',
  name: 'Ruang Dummy Aula',
  location: 'Gedung Dummy B',
  capacity: 100,
  responsibleUserId: 'user-supervisor',
  isActive: true,
};

const data = {
  name: 'Ruang Lab 3',
  location: 'Gedung A',
  capacity: 30,
  responsibleUserId: 'user-staff',
};

test('validRoom accepts the seven-field contract shape and rejects malformed rows', () => {
  assert.equal(validRoom(room), true);
  assert.equal(validRoom({ ...room, isActive: false }), true);
  assert.equal(validRoom({ ...room, code: 'RNG-03' }), false);
  assert.equal(validRoom({ ...room, capacity: 0 }), false);
  assert.equal(validRoom({ ...room, capacity: 12.5 }), false);
  assert.equal(validRoom({ ...room, capacity: '100' }), false);
  assert.equal(validRoom({ ...room, isActive: 1 }), false);
  assert.equal(validRoom({ ...room, responsibleUserId: undefined }), false);
  assert.equal(validRoom(null), false);
});

test('canManageRooms allows only Supervisor Sarpras and Staf Lapangan to write', () => {
  assert.equal(canManageRooms('SUPERVISOR_SARPRAS'), true);
  assert.equal(canManageRooms('STAFF_LAPANGAN'), true);
  assert.equal(canManageRooms('UNIT_PEMINJAM'), false);
  assert.equal(canManageRooms('SUPER_ADMIN'), false);
  assert.equal(canManageRooms(undefined), false);
});

test('listRooms builds search and active filters in memory', async (t) => {
  const requestedUrls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requestedUrls.push(url);
    return { ok: true, text: async () => JSON.stringify({ rooms: [room] }) };
  });
  assert.deepEqual(await listRooms(), { rooms: [room] });
  assert.deepEqual(await listRooms({ q: 'gedung dummy b', isActive: 'all' }), { rooms: [room] });
  assert.deepEqual(await listRooms({ isActive: '0' }), { rooms: [room] });
  assert.deepEqual(requestedUrls, [
    '/api/rooms',
    '/api/rooms?q=gedung+dummy+b&isActive=all',
    '/api/rooms?isActive=0',
  ]);
});

test('createRoom sends only the four documented fields to POST /api/rooms', async (t) => {
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested = { url, init };
    return { ok: true, text: async () => JSON.stringify({ room }) };
  });
  assert.deepEqual(await createRoom(data), { room });
  assert.equal(requested.url, '/api/rooms');
  assert.equal(requested.init.method, 'POST');
  assert.deepEqual(JSON.parse(requested.init.body), data);
});

test('updateRoom sends only the four fields, without isActive, to PATCH /api/rooms/:id', async (t) => {
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested = { url, init };
    return { ok: true, text: async () => JSON.stringify({ room: { ...room, ...data } }) };
  });
  assert.deepEqual(await updateRoom('room-aula', data), { room: { ...room, ...data } });
  assert.equal(requested.url, '/api/rooms/room-aula');
  assert.equal(requested.init.method, 'PATCH');
  assert.deepEqual(JSON.parse(requested.init.body), data);
});

test('setRoomActive sends only isActive for deactivate and reactivate', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init });
    return { ok: true, text: async () => JSON.stringify({ room: { ...room, isActive: JSON.parse(init.body).isActive } }) };
  });
  assert.deepEqual(await setRoomActive('room-aula', false), { room: { ...room, isActive: false } });
  assert.deepEqual(await setRoomActive('room-aula', true), { room });
  assert.deepEqual(requests.map(({ url, init }) => [url, init.method, JSON.parse(init.body)]), [
    ['/api/rooms/room-aula', 'PATCH', { isActive: false }],
    ['/api/rooms/room-aula', 'PATCH', { isActive: true }],
  ]);
});

test('createRoom preserves the server validation message naming the missing field', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: false,
    status: 400,
    text: async () => JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'Field wajib belum diisi: Nama ruangan.' } }),
  }));
  await assert.rejects(createRoom({ ...data, name: '' }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.message, 'Field wajib belum diisi: Nama ruangan.');
    return true;
  });
});

test('missingRoomFieldLabels names exactly the one required field left empty or invalid', () => {
  assert.deepEqual(missingRoomFieldLabels({ ...data, name: '' }), ['Nama ruangan']);
  assert.deepEqual(missingRoomFieldLabels({ ...data, name: '   ' }), ['Nama ruangan']);
  assert.deepEqual(missingRoomFieldLabels({ ...data, location: '' }), ['Lokasi']);
  assert.deepEqual(missingRoomFieldLabels({ ...data, location: '   ' }), ['Lokasi']);
  assert.deepEqual(missingRoomFieldLabels({ ...data, capacity: null }), ['Kapasitas']);
  assert.deepEqual(missingRoomFieldLabels({ ...data, capacity: 0 }), ['Kapasitas']);
  assert.deepEqual(missingRoomFieldLabels({ ...data, capacity: 12.5 }), ['Kapasitas']);
  assert.deepEqual(missingRoomFieldLabels({ ...data, responsibleUserId: '' }), ['Penanggung jawab']);
});

test('missingRoomFieldLabels names every missing field in contract order and none when complete', () => {
  assert.deepEqual(missingRoomFieldLabels(data), []);
  const missing = missingRoomFieldLabels({ name: '', location: '', capacity: null, responsibleUserId: '' });
  assert.deepEqual(missing, ['Nama ruangan', 'Lokasi', 'Kapasitas', 'Penanggung jawab']);
  assert.equal(
    `Field wajib belum diisi: ${missing.join(', ')}.`,
    'Field wajib belum diisi: Nama ruangan, Lokasi, Kapasitas, Penanggung jawab.',
  );
  assert.equal(
    `Field wajib belum diisi: ${missingRoomFieldLabels({ ...data, name: '' }).join(', ')}.`,
    'Field wajib belum diisi: Nama ruangan.',
  );
});

test('room writes preserve 401/403/404/500 server errors without a client side effect', async (t) => {
  for (const [status, code] of [[401, 'AUTHENTICATION_REQUIRED'], [403, 'FORBIDDEN'], [404, 'NOT_FOUND'], [500, 'INTERNAL_ERROR']]) {
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: false,
      status,
      text: async () => JSON.stringify({ error: { code, message: 'Pesan server.' } }),
    }));
    await assert.rejects(updateRoom('room-aula', data), (error) => {
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      assert.equal(error.message, 'Pesan server.');
      return true;
    });
    await assert.rejects(setRoomActive('room-aula', false), (error) => {
      assert.equal(error.status, status);
      return true;
    });
  }
});
