import { apiRequest, type User } from './auth.ts';

export interface RoomSummary {
  id: string;
  code: string;
  name: string;
  location: string;
  capacity: number;
  responsibleUserId: string;
  isActive: boolean;
}

export interface RoomData {
  name: string;
  location: string;
  capacity: number;
  responsibleUserId: string;
}

export type RoomActiveFilter = '0' | '1' | 'all';

// Cermin label field wajib backend (SPEC-US-06 §4, urutan kontrak):
// form memakai daftar ini untuk menyebut field yang kurang sebelum
// request dikirim, dengan format pesan yang sama seperti server.
// Kapasitas kosong di form bernilai null; nilai bukan integer ≥ 1 juga
// disebut kurang. Server tetap otoritatif bila UI dilewati; test
// kontrak klien menjaga label dan urutannya agar tidak menyimpang.
export function missingRoomFieldLabels(
  data: Omit<RoomData, 'capacity'> & { capacity: null | number },
): string[] {
  const missing: string[] = [];
  if (data.name.trim() === '') missing.push('Nama ruangan');
  if (data.location.trim() === '') missing.push('Lokasi');
  if (data.capacity === null || !Number.isInteger(data.capacity) || data.capacity < 1) {
    missing.push('Kapasitas');
  }
  if (data.responsibleUserId.trim() === '') missing.push('Penanggung jawab');
  return missing;
}

// SPEC-US-06 §3C: tulis hanya Supervisor/Staff; baca semua peran login.
// Daftar ini hanya menentukan kontrol yang DITAMPILKAN — server tetap
// menegakkan (peran lain dijawab 403 dan pesannya ditampilkan).
const ROOM_MANAGERS: User['role'][] = ['SUPERVISOR_SARPRAS', 'STAFF_LAPANGAN'];

export function canManageRooms(role: User['role'] | undefined): boolean {
  return role !== undefined && ROOM_MANAGERS.includes(role);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validRoom(value: unknown): value is RoomSummary {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string'
    && typeof value.code === 'string' && /^R-[0-9]+$/.test(value.code)
    && typeof value.name === 'string'
    && typeof value.location === 'string'
    && typeof value.capacity === 'number' && Number.isInteger(value.capacity) && value.capacity > 0
    && typeof value.responsibleUserId === 'string'
    && typeof value.isActive === 'boolean';
}

export function listRooms(options: { isActive?: RoomActiveFilter; q?: string } = {}) {
  const query = new URLSearchParams();
  if (options.q) query.set('q', options.q);
  if (options.isActive) query.set('isActive', options.isActive);
  return apiRequest<{ rooms: RoomSummary[] }>(`/rooms${query.size ? `?${query}` : ''}`);
}

export function createRoom(data: RoomData) {
  return apiRequest<{ room: RoomSummary }>('/rooms', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

// Ubah field ruangan tanpa isActive: perubahan status aktif adalah event
// audit tersendiri di server (SPEC §4), jadi tidak dicampur di sini.
export function updateRoom(id: string, data: RoomData) {
  return apiRequest<{ room: RoomSummary }>(`/rooms/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function setRoomActive(id: string, isActive: boolean) {
  return apiRequest<{ room: RoomSummary }>(`/rooms/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ isActive }),
  });
}
