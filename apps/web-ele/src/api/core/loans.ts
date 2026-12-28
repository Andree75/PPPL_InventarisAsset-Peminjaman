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
