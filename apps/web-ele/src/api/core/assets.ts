import { apiRequest, roleNames, type User } from './auth.ts';

export type AssetStatus = 'TERSEDIA' | 'DIPINJAM' | 'PERBAIKAN' | 'RUSAK';

export interface AssetSummary {
  id: string;
  assetNumber: string;
  name: string;
  category: string;
  unitId: string;
  roomId: string;
  responsibleUserId: string;
  status: AssetStatus;
  createdAt: string;
  updatedAt: string;
}

// Bentuk hasil pencarian ketersediaan (SPEC-US-07 keputusan D): datar,
// dengan nama unit/ruangan yang terbaca peminjam, tanpa penanggung jawab
// dan timestamps. Ruangan boleh null untuk aset yang belum ditempatkan.
export interface AvailableAsset {
  id: string;
  assetNumber: string;
  name: string;
  category: string;
  unitId: string;
  unitName: string;
  roomId: null | string;
  roomName: null | string;
  roomLocation: null | string;
}

export interface ReferenceUnit {
  id: string;
  code: string;
  name: string;
}

export interface ReferenceRoom {
  id: string;
  code: string;
  name: string;
  location: string;
}

export interface ReferenceUser {
  id: string;
  username: string;
  displayName: string;
  role: User['role'];
  unitId: null | string;
}

export interface CreateAssetData {
  name: string;
  category: string;
  unitId: string;
  roomId: string;
  responsibleUserId: string;
}

// Cermin label field wajib backend (SPEC-US-04 §4, urutan kontrak):
// form memakai daftar ini untuk menyebut field yang kurang sebelum
// request dikirim, dengan format pesan yang sama seperti server.
// Server tetap otoritatif bila UI dilewati; test kontrak klien menjaga
// label dan urutannya agar tidak menyimpang dari backend.
export function missingAssetFieldLabels(data: CreateAssetData): string[] {
  const missing: string[] = [];
  if (data.name.trim() === '') missing.push('Nama aset');
  if (data.category.trim() === '') missing.push('Kategori');
  if (data.unitId.trim() === '') missing.push('Unit');
  if (data.roomId.trim() === '') missing.push('Lokasi');
  if (data.responsibleUserId.trim() === '') missing.push('Penanggung jawab');
  return missing;
}

export interface AvailabilityRange {
  startAt: string;
  endAt: string;
}

export type AvailabilityRangeValidation =
  | { ok: true; range: AvailabilityRange }
  | { message: string; ok: false };

const LOCAL_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

function parseLocalDateTime(value: string): Date | null {
  const match = LOCAL_DATE_TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second = '0', millisecond = '0'] = match;
  const parsed = new Date(0);
  parsed.setFullYear(Number(year), Number(month) - 1, Number(day));
  parsed.setHours(
    Number(hour),
    Number(minute),
    Number(second),
    Number(millisecond.padEnd(3, '0')),
  );
  const isExactLocalTime =
    parsed.getFullYear() === Number(year) &&
    parsed.getMonth() === Number(month) - 1 &&
    parsed.getDate() === Number(day) &&
    parsed.getHours() === Number(hour) &&
    parsed.getMinutes() === Number(minute) &&
    parsed.getSeconds() === Number(second);
  return isExactLocalTime ? parsed : null;
}

// Input datetime-local adalah waktu lokal perangkat. Helper ini menyebut
// masalah rentang sebelum request dikirim, lalu mengonversi rentang sah ke
// ISO UTC berzona eksplisit karena backend menolak date-time tanpa zona.
// Server tetap otoritatif bila UI dilewati.
export function validateAvailabilityRange(
  startValue: string,
  endValue: string,
): AvailabilityRangeValidation {
  const missing: string[] = [];
  if (startValue.trim() === '') missing.push('waktu mulai');
  if (endValue.trim() === '') missing.push('waktu selesai');
  if (missing.length > 0) {
    return {
      message: `Rentang waktu belum lengkap: ${missing.join(' dan ')} wajib diisi.`,
      ok: false,
    };
  }

  const start = parseLocalDateTime(startValue);
  const end = parseLocalDateTime(endValue);
  if (!start && !end) {
    return { message: 'Waktu mulai dan waktu selesai tidak valid.', ok: false };
  }
  if (!start) return { message: 'Waktu mulai tidak valid.', ok: false };
  if (!end) return { message: 'Waktu selesai tidak valid.', ok: false };
  if (end <= start) {
    return { message: 'Waktu selesai harus setelah waktu mulai.', ok: false };
  }
  return {
    ok: true,
    range: { startAt: start.toISOString(), endAt: end.toISOString() },
  };
}

const ASSET_STATUSES: AssetStatus[] = ['TERSEDIA', 'DIPINJAM', 'PERBAIKAN', 'RUSAK'];

export const statusNames: Record<AssetStatus, string> = {
  TERSEDIA: 'Tersedia',
  DIPINJAM: 'Dipinjam',
  PERBAIKAN: 'Perbaikan',
  RUSAK: 'Rusak',
};

// Cermin tabel transisi manual SPEC-US-05 §3 / DECISION B (lima transisi:
// TERSEDIA → PERBAIKAN, TERSEDIA → RUSAK, PERBAIKAN → TERSEDIA,
// PERBAIKAN → RUSAK, RUSAK → PERBAIKAN). Satu sumber kebenaran tetap
// backend/src/transitions.js — tabel ini hanya menentukan opsi yang
// DITAMPILKAN; server tetap menegakkan (transisi di luar daftar dijawab
// 409 dan pesannya ditampilkan). Test kontrak klien memetakan kelima
// transisi ini, jadi penyimpangan dari SPEC ketahuan sebelum merge.
const MANUAL_TRANSITIONS: Record<AssetStatus, AssetStatus[]> = {
  TERSEDIA: ['PERBAIKAN', 'RUSAK'],
  DIPINJAM: [],
  PERBAIKAN: ['TERSEDIA', 'RUSAK'],
  RUSAK: ['PERBAIKAN'],
};

export function manualTransitions(from: AssetStatus): AssetStatus[] {
  return [...(MANUAL_TRANSITIONS[from] ?? [])];
}

export function canChangeLocation(status: AssetStatus): boolean {
  return status === 'TERSEDIA';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDateString(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function validAsset(value: unknown): value is AssetSummary {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string'
    && typeof value.assetNumber === 'string' && /^AST-[0-9]+$/.test(value.assetNumber)
    && typeof value.name === 'string'
    && typeof value.category === 'string'
    && typeof value.unitId === 'string'
    && typeof value.roomId === 'string'
    && typeof value.responsibleUserId === 'string'
    && typeof value.status === 'string' && (ASSET_STATUSES as string[]).includes(value.status)
    && isDateString(value.createdAt)
    && isDateString(value.updatedAt);
}

export function validAvailableAsset(value: unknown): value is AvailableAsset {
  if (!isRecord(value)) return false;
  const roomFields = [value.roomId, value.roomName, value.roomLocation];
  const roomIsNull = roomFields.every((field) => field === null);
  const roomIsComplete = roomFields.every((field) => typeof field === 'string');
  return typeof value.id === 'string'
    && typeof value.assetNumber === 'string'
    && typeof value.name === 'string'
    && typeof value.category === 'string'
    && typeof value.unitId === 'string'
    && typeof value.unitName === 'string'
    && (roomIsNull || roomIsComplete);
}

export function validReferenceUnit(value: unknown): value is ReferenceUnit {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.code === 'string'
    && typeof value.name === 'string';
}

export function validReferenceRoom(value: unknown): value is ReferenceRoom {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.code === 'string'
    && typeof value.name === 'string'
    && typeof value.location === 'string';
}

export function validReferenceUser(value: unknown): value is ReferenceUser {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.username === 'string'
    && typeof value.displayName === 'string'
    && Object.hasOwn(roleNames, value.role as string)
    && (typeof value.unitId === 'string' || value.unitId === null);
}

export function createAsset(data: CreateAssetData) {
  return apiRequest<{ asset: AssetSummary }>('/assets', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateAssetStatus(id: string, toStatus: AssetStatus) {
  return apiRequest<{ asset: AssetSummary }>(`/assets/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ toStatus }),
  });
}

export function updateAssetLocation(id: string, roomId: string) {
  return apiRequest<{ asset: AssetSummary }>(`/assets/${encodeURIComponent(id)}/location`, {
    method: 'PATCH',
    body: JSON.stringify({ roomId }),
  });
}

export function listReferenceUnits() {
  return apiRequest<{ units: ReferenceUnit[] }>('/reference/units');
}

export function listReferenceRooms() {
  return apiRequest<{ rooms: ReferenceRoom[] }>('/reference/rooms');
}

export function listReferenceUsers() {
  return apiRequest<{ users: ReferenceUser[] }>('/reference/users');
}

export function listAvailableAssets(range: AvailabilityRange) {
  const query = new URLSearchParams({
    startAt: range.startAt,
    endAt: range.endAt,
  });
  return apiRequest<{ assets: AvailableAsset[] }>(`/assets/available?${query}`);
}
