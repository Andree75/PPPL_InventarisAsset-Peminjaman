import { apiRequest, roleNames, validUser, type User } from './auth.ts';

export type AuditValue = null | string;
export interface AuditEvent {
  id: string;
  action: 'ASSET_CREATE' | 'ASSET_LOCATION_CHANGE' | 'ASSET_STATUS_CHANGE' | 'ASSET_UPDATE' | 'USER_ROLE_UPDATE';
  actor: { username: string; role: User['role'] };
  entityType: 'ASSET' | 'USER';
  entityId: string;
  changes: Record<string, { before: AuditValue; after: AuditValue }>;
  createdAt: string;
}

export function validAuditEvent(event: unknown): event is AuditEvent {
  if (!event || typeof event !== 'object') return false;
  const value = event as Record<string, any>;
  const validChange = (change: any) => change && typeof change === 'object' && !Array.isArray(change)
    && Object.hasOwn(change, 'before') && Object.hasOwn(change, 'after')
    && ['before', 'after'].every((key) => change[key] === null || typeof change[key] === 'string');
  return typeof value.id === 'string'
    && ['ASSET_CREATE', 'ASSET_LOCATION_CHANGE', 'ASSET_STATUS_CHANGE', 'ASSET_UPDATE', 'USER_ROLE_UPDATE'].includes(value.action)
    && value.actor && typeof value.actor.username === 'string' && Object.hasOwn(roleNames, value.actor.role)
    && ['ASSET', 'USER'].includes(value.entityType)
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

