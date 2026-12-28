import { apiRequest, roleNames, validUser, type User } from './auth.ts';

// Nilai perubahan ruangan bisa angka (kapasitas) dan boolean (isActive),
// selain teks dan null seperti event aset/pengguna.
export type AuditValue = boolean | null | number | string;
export interface AuditEvent {
  id: string;
  action: 'ASSET_CREATE' | 'ASSET_LOCATION_CHANGE' | 'ASSET_STATUS_CHANGE' | 'ASSET_UPDATE' | 'LOAN_APPROVE' | 'LOAN_CREATE' | 'LOAN_REJECT' | 'ROOM_CREATE' | 'ROOM_DEACTIVATE' | 'ROOM_REACTIVATE' | 'ROOM_UPDATE' | 'USER_ROLE_UPDATE';
  actor: { username: string; role: User['role'] };
  entityType: 'ASSET' | 'LOAN' | 'ROOM' | 'USER';
  entityId: string;
  changes: Record<string, { before: AuditValue; after: AuditValue }>;
  createdAt: string;
}

export function validAuditEvent(event: unknown): event is AuditEvent {
  if (!event || typeof event !== 'object') return false;
  const value = event as Record<string, any>;
  const validChange = (change: any) => change && typeof change === 'object' && !Array.isArray(change)
    && Object.hasOwn(change, 'before') && Object.hasOwn(change, 'after')
    && ['before', 'after'].every((key) => change[key] === null || typeof change[key] === 'string'
      || typeof change[key] === 'boolean'
      || (typeof change[key] === 'number' && Number.isFinite(change[key])));
  return typeof value.id === 'string'
    && ['ASSET_CREATE', 'ASSET_LOCATION_CHANGE', 'ASSET_STATUS_CHANGE', 'ASSET_UPDATE', 'LOAN_APPROVE', 'LOAN_CREATE', 'LOAN_REJECT', 'ROOM_CREATE', 'ROOM_DEACTIVATE', 'ROOM_REACTIVATE', 'ROOM_UPDATE', 'USER_ROLE_UPDATE'].includes(value.action)
    && value.actor && typeof value.actor.username === 'string' && Object.hasOwn(roleNames, value.actor.role)
    && ['ASSET', 'LOAN', 'ROOM', 'USER'].includes(value.entityType)
    && typeof value.entityId === 'string'
    && value.changes && typeof value.changes === 'object' && !Array.isArray(value.changes)
    && Object.values(value.changes).every(validChange)
    && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt));
}

export function updateRole(username: string, role: User['role']) {
  return apiRequest<{ user: User }>(`/admin/users/${encodeURIComponent(username)}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export function listAudit(entityType = '', entityId = '') {
  const query = new URLSearchParams();
  if (entityType) query.set('entityType', entityType);
  if (entityType && entityId) query.set('entityId', entityId);
  return apiRequest<{ events: AuditEvent[] }>(`/admin/audit${query.size ? `?${query}` : ''}`);
}


