export interface User {
  displayName: string;
  role: 'STAFF_LAPANGAN' | 'SUPER_ADMIN' | 'SUPERVISOR_SARPRAS' | 'UNIT_PEMINJAM';
  unitId: null | string;
  username: string;
  isActive?: boolean;
}

export class ApiError extends Error {
  code?: string;
  status: number;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    redirect: 'error',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const text = await response.text().catch(() => '');
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const message = body?.error?.message || (typeof body === 'string' && body) || 'Permintaan tidak dapat diproses. Silakan coba lagi.';
    throw new ApiError(message, response.status, body?.error?.code);
  }
  return body as T;
}

export const roleNames: Record<User['role'], string> = {
  STAFF_LAPANGAN: 'Staf Lapangan',
  SUPER_ADMIN: 'Super Admin',
  SUPERVISOR_SARPRAS: 'Supervisor Sarpras',
  UNIT_PEMINJAM: 'Unit Peminjam',
};

export function validUser(user: unknown): user is User {
  if (!user || typeof user !== 'object') return false;
  const value = user as Record<string, unknown>;
  return (
    typeof value.username === 'string' &&
    typeof value.displayName === 'string' &&
    Object.hasOwn(roleNames, value.role as string) &&
    (typeof value.unitId === 'string' || value.unitId === null)
  );
}

export async function loginApi(data: { password: string; username: string }) {
  return apiRequest<{ user: User }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function logoutApi() {
  return apiRequest<{ loggedOut: boolean }>('/auth/logout', { method: 'POST' });
}

export async function sessionApi() {
  return apiRequest<{ authenticated: boolean; user?: User }>('/auth/session');
}
