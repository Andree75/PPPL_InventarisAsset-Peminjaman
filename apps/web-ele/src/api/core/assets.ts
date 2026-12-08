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

const ASSET_STATUSES: AssetStatus[] = ['TERSEDIA', 'DIPINJAM', 'PERBAIKAN', 'RUSAK'];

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

export function listReferenceUnits() {
  return apiRequest<{ units: ReferenceUnit[] }>('/reference/units');
}

export function listReferenceRooms() {
  return apiRequest<{ rooms: ReferenceRoom[] }>('/reference/rooms');
}

export function listReferenceUsers() {
  return apiRequest<{ users: ReferenceUser[] }>('/reference/users');
}
