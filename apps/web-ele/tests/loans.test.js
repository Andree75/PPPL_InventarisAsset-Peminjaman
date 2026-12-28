import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createLoan,
  decideLoan,
  listMyLoans,
  listPendingLoans,
  loanStatusNames,
  validLoan,
  validLoanDecision,
  validPendingLoan,
  validateLoanForm,
  validateRejectionReason,
} from '../src/api/core/loans.ts';

const loan = {
  id: 'loan-uuid-1',
  assetId: 'asset-proyektor-01',
  purpose: 'Praktikum jaringan komputer',
  startAt: '2027-01-10T02:00:00.000Z',
  endAt: '2027-01-10T04:00:00.000Z',
  status: 'MENUNGGU',
  createdAt: '2026-12-28T10:00:00.000Z',
};

test('validLoan accepts the LoanSummary contract and rejects bad statuses and dates', () => {
  assert.equal(validLoan(loan), true);
  for (const status of Object.keys(loanStatusNames)) {
    assert.equal(validLoan({ ...loan, status }), true);
  }
  assert.equal(validLoan({ ...loan, status: 'HILANG' }), false);
  assert.equal(validLoan({ ...loan, startAt: 'bukan-waktu' }), false);
  assert.equal(validLoan({ ...loan, purpose: 12 }), false);
  assert.equal(validLoan(null), false);
});

test('validateLoanForm names the missing purpose and rejects overlong purpose', () => {
  const now = new Date(2026, 11, 28, 17, 0);
  const range = { startValue: '2026-12-29T09:00', endValue: '2026-12-29T11:00' };
  assert.deepEqual(validateLoanForm({ purpose: '', ...range }, now), {
    message: 'Tujuan peminjaman wajib diisi.',
    ok: false,
  });
  assert.deepEqual(validateLoanForm({ purpose: '   ', ...range }, now), {
    message: 'Tujuan peminjaman wajib diisi.',
    ok: false,
  });
  assert.deepEqual(validateLoanForm({ purpose: 'x'.repeat(257), ...range }, now), {
    message: 'Tujuan peminjaman maksimal 256 karakter.',
    ok: false,
  });
});

test('validateLoanForm rejects incomplete, reversed, and past ranges naming the field', () => {
  const now = new Date(2026, 11, 28, 17, 0);
  assert.deepEqual(
    validateLoanForm({ purpose: 'Praktikum', startValue: '', endValue: '2026-12-29T11:00' }, now),
    { message: 'Rentang waktu belum lengkap: waktu mulai wajib diisi.', ok: false },
  );
  assert.deepEqual(
    validateLoanForm({ purpose: 'Praktikum', startValue: '2026-12-29T11:00', endValue: '2026-12-29T09:00' }, now),
    { message: 'Waktu selesai harus setelah waktu mulai.', ok: false },
  );
  assert.deepEqual(
    validateLoanForm({ purpose: 'Praktikum', startValue: '2026-12-28T16:00', endValue: '2026-12-28T18:00' }, now),
    {
      message: 'Waktu mulai tidak boleh di masa lalu. Pilih waktu mulai yang akan datang.',
      ok: false,
    },
  );
});

test('validateLoanForm trims purpose and converts local range to explicit UTC ISO', () => {
  const now = new Date(2026, 11, 28, 17, 0);
  assert.deepEqual(
    validateLoanForm(
      { purpose: '  Praktikum  ', startValue: '2026-12-29T09:00', endValue: '2026-12-29T11:30' },
      now,
    ),
    {
      ok: true,
      purpose: 'Praktikum',
      range: {
        startAt: new Date(2026, 11, 29, 9, 0).toISOString(),
        endAt: new Date(2026, 11, 29, 11, 30).toISOString(),
      },
    },
  );
});

test('createLoan sends only the four documented fields to POST /api/loans', async (t) => {
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested = { url, init };
    return { ok: true, text: async () => JSON.stringify({ loan }) };
  });
  const data = {
    assetId: loan.assetId,
    purpose: loan.purpose,
    startAt: loan.startAt,
    endAt: loan.endAt,
  };
  assert.deepEqual(await createLoan(data), { loan });
  assert.equal(requested.url, '/api/loans');
  assert.equal(requested.init.method, 'POST');
  assert.deepEqual(JSON.parse(requested.init.body), data);
});

test('createLoan preserves server 400 and 409 messages naming field and conflict', async (t) => {
  for (const [status, code, message] of [
    [400, 'VALIDATION_ERROR', 'Field wajib belum diisi: Tujuan peminjaman.'],
    [404, 'NOT_FOUND', 'Aset tidak ditemukan.'],
    [409, 'CONFLICT', 'Aset AST-DUMMY-001 bentrok dengan peminjaman lain pada rentang tersebut.'],
  ]) {
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: false,
      status,
      text: async () => JSON.stringify({ error: { code, message } }),
    }));
    await assert.rejects(
      createLoan({ assetId: 'x', purpose: 'y', startAt: loan.startAt, endAt: loan.endAt }),
      (error) => {
        assert.equal(error.status, status);
        assert.equal(error.code, code);
        assert.equal(error.message, message);
        return true;
      },
    );
  }
});

test('listMyLoans hits GET /api/loans/mine and preserves empty and filled results', async (t) => {
  const requestedUrls = [];
  const bodies = [{ loans: [loan] }, { loans: [] }];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requestedUrls.push(url);
    return { ok: true, text: async () => JSON.stringify(bodies.shift()) };
  });
  assert.deepEqual(await listMyLoans(), { loans: [loan] });
  assert.deepEqual(await listMyLoans(), { loans: [] });
  assert.deepEqual(requestedUrls, ['/api/loans/mine', '/api/loans/mine']);
});


const pendingLoan = {
  id: 'loan-uuid-2',
  assetId: 'asset-proyektor-01',
  assetNumber: 'AST-DUMMY-001',
  assetName: 'Proyektor Dummy 01',
  requester: { username: 'peminjam.dummy', displayName: 'Peminjam Dummy' },
  unitId: 'unit-fti',
  unitName: 'Fakultas Teknologi Informasi',
  purpose: 'Praktikum jaringan komputer',
  startAt: '2027-01-10T02:00:00.000Z',
  endAt: '2027-01-10T04:00:00.000Z',
  status: 'MENUNGGU',
  createdAt: '2026-12-28T10:00:00.000Z',
};

test('validPendingLoan accepts the PendingLoan contract and rejects decided or malformed rows', () => {
  assert.equal(validPendingLoan(pendingLoan), true);
  assert.equal(validPendingLoan({ ...pendingLoan, status: 'DISETUJUI' }), false);
  assert.equal(validPendingLoan({ ...pendingLoan, requester: { username: 'peminjam.dummy' } }), false);
  assert.equal(validPendingLoan({ ...pendingLoan, unitName: 12 }), false);
  assert.equal(validPendingLoan({ ...pendingLoan, startAt: 'bukan-waktu' }), false);
  assert.equal(validPendingLoan(null), false);
});

test('validLoanDecision accepts approved and rejected summaries only', () => {
  assert.equal(validLoanDecision({ ...loan, status: 'DISETUJUI', rejectionReason: null }), true);
  assert.equal(validLoanDecision({ ...loan, status: 'DITOLAK', rejectionReason: 'Aset dipakai kegiatan lain.' }), true);
  assert.equal(validLoanDecision({ ...loan, status: 'MENUNGGU', rejectionReason: null }), false);
  assert.equal(validLoanDecision({ ...loan, status: 'DITOLAK' }), false);
  assert.equal(validLoanDecision({ ...loan, status: 'DITOLAK', rejectionReason: 12 }), false);
});

test('validateRejectionReason names the field and trims the reason', () => {
  assert.deepEqual(validateRejectionReason(''), {
    message: 'Alasan penolakan wajib diisi.',
    ok: false,
  });
  assert.deepEqual(validateRejectionReason('   '), {
    message: 'Alasan penolakan wajib diisi.',
    ok: false,
  });
  assert.deepEqual(validateRejectionReason('x'.repeat(257)), {
    message: 'Alasan penolakan maksimal 256 karakter.',
    ok: false,
  });
  assert.deepEqual(validateRejectionReason('  Aset dipakai kegiatan lain.  '), {
    ok: true,
    reason: 'Aset dipakai kegiatan lain.',
  });
});

test('listPendingLoans hits GET /api/loans/pending and preserves empty and filled results', async (t) => {
  const requestedUrls = [];
  const bodies = [{ loans: [pendingLoan] }, { loans: [] }];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requestedUrls.push(url);
    return { ok: true, text: async () => JSON.stringify(bodies.shift()) };
  });
  assert.deepEqual(await listPendingLoans(), { loans: [pendingLoan] });
  assert.deepEqual(await listPendingLoans(), { loans: [] });
  assert.deepEqual(requestedUrls, ['/api/loans/pending', '/api/loans/pending']);
});

test('decideLoan sends approval without reason and rejection with reason', async (t) => {
  const requests = [];
  const bodies = [
    { loan: { ...loan, status: 'DISETUJUI', rejectionReason: null } },
    { loan: { ...loan, status: 'DITOLAK', rejectionReason: 'Aset dipakai kegiatan lain.' } },
  ];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init });
    return { ok: true, text: async () => JSON.stringify(bodies.shift()) };
  });
  assert.deepEqual(await decideLoan('loan-uuid-2', 'DISETUJUI'), { loan: { ...loan, status: 'DISETUJUI', rejectionReason: null } });
  await decideLoan('loan/uuid 2', 'DITOLAK', 'Aset dipakai kegiatan lain.');
  assert.equal(requests[0].url, '/api/loans/loan-uuid-2/decision');
  assert.equal(requests[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].init.body), { decision: 'DISETUJUI' });
  assert.equal(requests[1].url, '/api/loans/loan%2Fuuid%202/decision');
  assert.deepEqual(JSON.parse(requests[1].init.body), {
    decision: 'DITOLAK',
    reason: 'Aset dipakai kegiatan lain.',
  });
});

test('decideLoan preserves server 403, 404, and 409 messages', async (t) => {
  for (const [status, code, message] of [
    [403, 'FORBIDDEN', 'Hanya penanggung jawab aset yang dapat memutuskan pengajuan ini.'],
    [404, 'NOT_FOUND', 'Pengajuan peminjaman tidak ditemukan.'],
    [409, 'CONFLICT', 'Pengajuan peminjaman sudah diputuskan.'],
  ]) {
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: false,
      status,
      text: async () => JSON.stringify({ error: { code, message } }),
    }));
    await assert.rejects(
      decideLoan('loan-uuid-2', 'DISETUJUI'),
      (error) => {
        assert.equal(error.status, status);
        assert.equal(error.code, code);
        assert.equal(error.message, message);
        return true;
      },
    );
  }
});
