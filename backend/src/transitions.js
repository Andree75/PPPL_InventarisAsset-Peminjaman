// Asset status state machine (US-05, SPEC §3). One source of truth for every status change: the loan
// flows (US-08–US-10) call the same functions from the server side, so a transition the machine
// forbids cannot happen through any route.

export const ASSET_STATUSES = ['TERSEDIA', 'DIPINJAM', 'PERBAIKAN', 'RUSAK'];

// 'manual' = allowed through PATCH /api/assets/:id/status; 'flow' = only through a loan flow
// (US-08–US-10), never through the manual endpoint. Absent pairs are forbidden outright.
const TRANSITIONS = {
  TERSEDIA: { DIPINJAM: 'flow', PERBAIKAN: 'manual', RUSAK: 'manual' },
  DIPINJAM: { TERSEDIA: 'flow', PERBAIKAN: 'flow', RUSAK: 'flow' },
  PERBAIKAN: { TERSEDIA: 'manual', RUSAK: 'manual' },
  RUSAK: { PERBAIKAN: 'manual' },
};

// Why a flow-only transition cannot be triggered manually (SPEC §3). Each message names the situation;
// the route prefixes it with the from → to pair, so the 409 answer names old status, target status,
// and reason.
const FLOW_REASONS = {
  'TERSEDIA>DIPINJAM': 'Aset hanya bisa berubah menjadi DIPINJAM lewat alur peminjaman.',
  'DIPINJAM>TERSEDIA': 'Aset yang sedang dipinjam hanya bisa kembali tersedia lewat pencatatan pengembalian.',
  'DIPINJAM>PERBAIKAN': 'Aset yang sedang dipinjam hanya bisa masuk perbaikan lewat pencatatan pengembalian.',
  'DIPINJAM>RUSAK': 'Aset yang sedang dipinjam hanya bisa dinyatakan rusak lewat pencatatan pengembalian.',
};

export function transitionKind(from, to) {
  if (!ASSET_STATUSES.includes(from) || !ASSET_STATUSES.includes(to)) return 'invalid';
  if (from === to) return 'same';
  return TRANSITIONS[from]?.[to] ?? 'forbidden';
}

// Decides one transition. `viaFlow` is true only when the caller is a loan flow running on the server
// (US-08–US-10); the manual endpoint always calls with `viaFlow: false`.
export function canTransition(from, to, { viaFlow = false } = {}) {
  const kind = transitionKind(from, to);
  if (kind === 'manual') return { allowed: true, kind };
  if (kind === 'flow') {
    return viaFlow
      ? { allowed: true, kind }
      : { allowed: false, kind, reason: FLOW_REASONS[`${from}>${to}`] };
  }
  if (kind === 'same') {
    return { allowed: false, kind, reason: 'Status tujuan sama dengan status saat ini.' };
  }
  if (kind === 'invalid') {
    return { allowed: false, kind, reason: `Status tidak dikenal: ${from} → ${to}.` };
  }
  return { allowed: false, kind, reason: 'Transisi ini tidak ada dalam state machine.' };
}

// Manual targets reachable from `from` through PATCH /api/assets/:id/status (SPEC §3, DECISION B).
// The five manual transitions across the whole table: TERSEDIA → PERBAIKAN, TERSEDIA → RUSAK,
// PERBAIKAN → TERSEDIA, PERBAIKAN → RUSAK, RUSAK → PERBAIKAN.
export function manualTransitions(from) {
  if (!ASSET_STATUSES.includes(from)) return [];
  return Object.entries(TRANSITIONS[from] ?? {})
    .filter(([, kind]) => kind === 'manual')
    .map(([to]) => to);
}
