import { apiRequest } from './auth.ts';
import { validateAvailabilityRange } from './assets.ts';

export type LoanStatus =
  | 'DIBATALKAN'
  | 'DIKEMBALIKAN'
  | 'DISERAHKAN'
  | 'DISETUJUI'
  | 'DITOLAK'
  | 'MENUNGGU';

// Bentuk LoanSummary kontrak OpenAPI v0.9.0 (SPEC-US-08 keputusan E):
// respons POST /api/loans dan baris GET /api/loans/mine sama persis.
export interface LoanSummary {
  id: string;
  assetId: string;
  purpose: string;
  startAt: string;
  endAt: string;
  status: LoanStatus;
  createdAt: string;
}

export interface CreateLoanData {
  assetId: string;
  purpose: string;
  startAt: string;
  endAt: string;
}

export const loanStatusNames: Record<LoanStatus, string> = {
  DIBATALKAN: 'Dibatalkan',
  DIKEMBALIKAN: 'Dikembalikan',
  DISERAHKAN: 'Diserahkan',
  DISETUJUI: 'Disetujui',
  DITOLAK: 'Ditolak',
  MENUNGGU: 'Menunggu persetujuan',
};

const LOAN_STATUSES: LoanStatus[] = [
  'MENUNGGU',
  'DISETUJUI',
  'DITOLAK',
  'DISERAHKAN',
  'DIKEMBALIKAN',
  'DIBATALKAN',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDateString(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function validLoan(value: unknown): value is LoanSummary {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string'
    && typeof value.assetId === 'string'
    && typeof value.purpose === 'string'
    && isDateString(value.startAt)
    && isDateString(value.endAt)
    && typeof value.status === 'string'
    && (LOAN_STATUSES as string[]).includes(value.status)
    && isDateString(value.createdAt);
}

export interface LoanFormData {
  purpose: string;
  startValue: string;
  endValue: string;
}

export type LoanFormValidation =
  | { ok: true; purpose: string; range: { startAt: string; endAt: string } }
  | { message: string; ok: false };

// Validasi form pengajuan sebelum request dikirim (pelajaran PR #53):
// pesan menyebut field yang bermasalah. Berbeda dari pencarian US-07,
// rentang lampau ditolak di sini mengikuti keputusan B US-08. Server
// tetap otoritatif bila UI dilewati; pesan 400/404/409 server
// ditampilkan apa adanya oleh halaman.
export function validateLoanForm(
  data: LoanFormData,
  now: Date = new Date(),
): LoanFormValidation {
  const purpose = data.purpose.trim();
  if (purpose === '') {
    return { message: 'Tujuan peminjaman wajib diisi.', ok: false };
  }
  if (purpose.length > 256) {
    return { message: 'Tujuan peminjaman maksimal 256 karakter.', ok: false };
  }
  const range = validateAvailabilityRange(data.startValue, data.endValue);
  if (!range.ok) return range;
  if (new Date(range.range.startAt) < now) {
    return {
      message: 'Waktu mulai tidak boleh di masa lalu. Pilih waktu mulai yang akan datang.',
      ok: false,
    };
  }
  return { ok: true, purpose, range: range.range };
}

export function createLoan(data: CreateLoanData) {
  return apiRequest<{ loan: LoanSummary }>('/loans', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function listMyLoans() {
  return apiRequest<{ loans: LoanSummary[] }>('/loans/mine');
}


// Antrean persetujuan (US-09 T-902): baris GET /api/loans/pending dan
// jawaban POST /api/loans/:loanId/decision sesuai OpenAPI v0.10.0.
export interface PendingLoan {
  id: string;
  assetId: string;
  assetNumber: string;
  assetName: string;
  requester: { username: string; displayName: string };
  unitId: string;
  unitName: string;
  purpose: string;
  startAt: string;
  endAt: string;
  status: 'MENUNGGU';
  createdAt: string;
}

export interface LoanDecisionSummary extends LoanSummary {
  status: 'DISETUJUI' | 'DITOLAK';
  rejectionReason: null | string;
}

export type LoanDecision = 'DISETUJUI' | 'DITOLAK';

export function validPendingLoan(value: unknown): value is PendingLoan {
  if (!isRecord(value)) return false;
  const requester = value.requester;
  return typeof value.id === 'string'
    && typeof value.assetId === 'string'
    && typeof value.assetNumber === 'string'
    && typeof value.assetName === 'string'
    && isRecord(requester)
    && typeof requester.username === 'string'
    && typeof requester.displayName === 'string'
    && typeof value.unitId === 'string'
    && typeof value.unitName === 'string'
    && typeof value.purpose === 'string'
    && isDateString(value.startAt)
    && isDateString(value.endAt)
    && value.status === 'MENUNGGU'
    && isDateString(value.createdAt);
}

export function validLoanDecision(value: unknown): value is LoanDecisionSummary {
  if (!validLoan(value)) return false;
  const loan = value as LoanSummary & { rejectionReason?: unknown };
  if (loan.status !== 'DISETUJUI' && loan.status !== 'DITOLAK') return false;
  return loan.rejectionReason === null || typeof loan.rejectionReason === 'string';
}

export type RejectionReasonValidation =
  | { ok: true; reason: string }
  | { message: string; ok: false };

// Penolakan wajib beralasan (AC2 US-09): pesan menyebut field Alasan
// penolakan, mengikuti pelajaran PR #53. Server tetap otoritatif.
export function validateRejectionReason(reason: string): RejectionReasonValidation {
  const trimmed = reason.trim();
  if (trimmed === '') {
    return { message: 'Alasan penolakan wajib diisi.', ok: false };
  }
  if (trimmed.length > 256) {
    return { message: 'Alasan penolakan maksimal 256 karakter.', ok: false };
  }
  return { ok: true, reason: trimmed };
}

export function listPendingLoans() {
  return apiRequest<{ loans: PendingLoan[] }>('/loans/pending');
}

export function decideLoan(loanId: string, decision: LoanDecision, reason?: string) {
  return apiRequest<{ loan: LoanDecisionSummary }>(
    `/loans/${encodeURIComponent(loanId)}/decision`,
    {
      method: 'POST',
      body: JSON.stringify(
        decision === 'DITOLAK' ? { decision, reason } : { decision },
      ),
    },
  );
}
