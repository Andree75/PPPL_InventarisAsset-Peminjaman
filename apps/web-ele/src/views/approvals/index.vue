<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';

import {
  ElAlert,
  ElButton,
  ElCard,
  ElDialog,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElInput,
  ElTable,
  ElTableColumn,
  ElTag,
  vLoading,
} from 'element-plus';

import { ApiError } from '#/api/core/auth';
import {
  decideLoan,
  listPendingLoans,
  validLoanDecision,
  validPendingLoan,
  validateRejectionReason,
  type PendingLoan,
} from '#/api/core/loans';
import { useAuthStore } from '#/store/auth';

// Antrean persetujuan (US-09 T-902): hanya SUPERVISOR_SARPRAS dan
// STAFF_LAPANGAN yang melihat antrean. Server tetap otoritatif:
// hanya penanggung jawab aset terkait yang boleh memutuskan, dan
// antrean hanya memuat pengajuan aset tanggung jawab pemanggil.
const authStore = useAuthStore();
const isOfficer = computed(() =>
  authStore.user?.role === 'SUPERVISOR_SARPRAS'
  || authStore.user?.role === 'STAFF_LAPANGAN',
);

const pendingLoans = ref<PendingLoan[]>([]);
const pendingLoading = ref(false);
const pendingLoaded = ref(false);
const pendingError = ref('');
const decisionSuccess = ref('');
const decisionError = ref('');
const decisionErrorMessage = ref<{ $el?: unknown }>();
const decidingLoanId = ref('');

// Konfirmasi persetujuan dan form penolakan memakai dialog terpisah
// supaya alasan penolakan tidak tercampur dengan persetujuan.
const approveDialogOpen = ref(false);
const rejectDialogOpen = ref(false);
const selectedLoan = ref<PendingLoan | null>(null);
const rejectionReason = ref('');
const rejectError = ref('');
const rejectErrorMessage = ref<{ $el?: unknown }>();

function focus(target?: { $el?: unknown }) {
  const element = target?.$el;
  if (element instanceof HTMLElement) element.focus();
}

function redirectOn401(cause: unknown) {
  if (!(cause instanceof ApiError && cause.status === 401)) return false;
  window.location.replace('/login.html');
  return true;
}

function formatRange(startIso: string, endIso: string): string {
  const formatter = new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return `${formatter.format(new Date(startIso))} sampai ${formatter.format(new Date(endIso))}`;
}

async function loadPendingLoans() {
  if (!isOfficer.value || pendingLoading.value) return;
  pendingLoading.value = true;
  pendingError.value = '';
  try {
    const body = await listPendingLoans();
    if (!Array.isArray(body.loans) || !body.loans.every(validPendingLoan)) {
      throw new Error('Invalid pending loan list');
    }
    pendingLoans.value = body.loans;
    pendingLoaded.value = true;
  } catch (cause) {
    if (redirectOn401(cause)) return;
    pendingError.value = cause instanceof ApiError
      ? cause.message
      : 'Antrean persetujuan tidak dapat dimuat. Silakan coba lagi.';
  } finally {
    pendingLoading.value = false;
  }
}

function openApproveDialog(loan: PendingLoan) {
  selectedLoan.value = loan;
  decisionError.value = '';
  approveDialogOpen.value = true;
}

function openRejectDialog(loan: PendingLoan) {
  selectedLoan.value = loan;
  rejectionReason.value = '';
  rejectError.value = '';
  decisionError.value = '';
  rejectDialogOpen.value = true;
}

async function showDecisionError(message: string) {
  decisionError.value = message;
  await nextTick();
  focus(decisionErrorMessage.value);
}

// Hasil keputusan: item hilang dari antrean lewat refresh. Pesan
// 403/404/409 server ditampilkan apa adanya; pada 409 antrean juga
// di-refresh karena keadaan pengajuan sudah berubah di server.
async function applyDecision(decision: 'DISETUJUI' | 'DITOLAK', reason?: string) {
  const loan = selectedLoan.value;
  if (!loan || decidingLoanId.value) return;
  decidingLoanId.value = loan.id;
  decisionError.value = '';
  try {
    const body = await decideLoan(loan.id, decision, reason);
    if (!validLoanDecision(body.loan) || body.loan.status !== decision) {
      throw new Error('Invalid loan decision response');
    }
    approveDialogOpen.value = false;
    rejectDialogOpen.value = false;
    selectedLoan.value = null;
    rejectionReason.value = '';
    decisionSuccess.value = decision === 'DISETUJUI'
      ? `Pengajuan ${loan.assetNumber} — ${loan.assetName} dari ${loan.requester.displayName} disetujui. Aset berstatus Dipinjam.`
      : `Pengajuan ${loan.assetNumber} — ${loan.assetName} dari ${loan.requester.displayName} ditolak dengan alasan yang tercatat.`;
    await loadPendingLoans();
  } catch (cause) {
    if (redirectOn401(cause)) return;
    approveDialogOpen.value = false;
    rejectDialogOpen.value = false;
    await showDecisionError(
      cause instanceof ApiError
        ? cause.message
        : 'Keputusan tidak dapat disimpan. Silakan coba lagi.',
    );
    if (cause instanceof ApiError && cause.status === 409) {
      await loadPendingLoans();
    }
  } finally {
    decidingLoanId.value = '';
  }
}

async function submitRejection() {
  const validation = validateRejectionReason(rejectionReason.value);
  if (!validation.ok) {
    rejectError.value = validation.message;
    await nextTick();
    focus(rejectErrorMessage.value);
    return;
  }
  rejectError.value = '';
  await applyDecision('DITOLAK', validation.reason);
}

onMounted(() => {
  void loadPendingLoans();
});
watch(isOfficer, (officer) => {
  if (officer && !pendingLoaded.value) void loadPendingLoans();
});
</script>

<template>
  <div class="grid gap-6 p-4 lg:p-6">
    <header>
      <h1 class="text-2xl font-semibold">Antrean persetujuan</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        Putuskan pengajuan peminjaman atas aset yang menjadi tanggung jawab
        Anda. Pengajuan yang paling lama menunggu tampil lebih dulu.
      </p>
    </header>

    <ElAlert
      v-show="decisionSuccess"
      id="decision-success"
      type="success"
      :closable="false"
      show-icon
      role="status"
      aria-live="polite"
    >
      {{ decisionSuccess }}
    </ElAlert>
    <ElAlert
      v-show="decisionError"
      id="decision-error"
      ref="decisionErrorMessage"
      type="error"
      :closable="false"
      show-icon
      tabindex="-1"
    >
      {{ decisionError }}
    </ElAlert>

    <ElCard
      v-if="isOfficer"
      id="pending-loans"
      v-loading="pendingLoading"
      class="rounded-xl"
      role="region"
      :aria-busy="pendingLoading"
      aria-labelledby="pending-loans-heading"
    >
      <template #header>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pending-loans-heading" class="m-0 text-lg font-semibold">
            Pengajuan menunggu keputusan
          </h2>
          <p
            class="m-0 text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {{
              pendingLoading
                ? 'Memuat antrean persetujuan…'
                : pendingLoaded
                  ? `${pendingLoans.length} pengajuan menunggu`
                  : ''
            }}
          </p>
        </div>
      </template>
      <ElAlert
        v-show="pendingError"
        id="pending-loans-error"
        type="error"
        :closable="false"
        show-icon
        class="mb-3"
      >
        {{ pendingError }}
      </ElAlert>
      <ElButton
        v-show="pendingError && !pendingLoading"
        class="mb-3"
        @click="loadPendingLoans"
      >
        Coba lagi
      </ElButton>
      <ElEmpty
        v-if="pendingLoaded && pendingLoans.length === 0"
        id="pending-loans-empty-state"
        :image-size="96"
        description="Tidak ada pengajuan yang menunggu keputusan Anda."
      />
      <div
        v-else-if="pendingLoaded"
        id="pending-loans-table-region"
        role="region"
        aria-label="Daftar pengajuan menunggu keputusan"
      >
        <ElTable
          :data="pendingLoans"
          row-key="id"
          scrollbar-always-on
          stripe
          style="width: 100%"
        >
          <ElTableColumn label="Aset" min-width="200">
            <template #default="{ row }">
              {{ row.assetNumber }} — {{ row.assetName }}
            </template>
          </ElTableColumn>
          <ElTableColumn label="Peminjam" min-width="190">
            <template #default="{ row }">
              {{ row.requester.displayName }} ({{ row.requester.username }})
            </template>
          </ElTableColumn>
          <ElTableColumn prop="unitName" label="Unit" min-width="160" />
          <ElTableColumn prop="purpose" label="Tujuan" min-width="200" />
          <ElTableColumn label="Rentang waktu" min-width="260">
            <template #default="{ row }">
              {{ formatRange(row.startAt, row.endAt) }}
            </template>
          </ElTableColumn>
          <ElTableColumn label="Status" min-width="160">
            <template #default>
              <ElTag type="warning" effect="light" disable-transitions>
                Menunggu persetujuan
              </ElTag>
            </template>
          </ElTableColumn>
          <ElTableColumn label="Keputusan" min-width="220">
            <template #default="{ row }">
              <div class="flex flex-wrap gap-2">
                <ElButton
                  type="primary"
                  :loading="decidingLoanId === row.id"
                  @click="openApproveDialog(row)"
                >
                  Setujui
                </ElButton>
                <ElButton type="danger" plain @click="openRejectDialog(row)">
                  Tolak
                </ElButton>
              </div>
            </template>
          </ElTableColumn>
        </ElTable>
      </div>
    </ElCard>

    <ElDialog
      v-model="approveDialogOpen"
      title="Setujui pengajuan"
      width="min(560px, 92vw)"
      :close-on-click-modal="false"
    >
      <p v-if="selectedLoan" class="mt-0 text-sm text-muted-foreground">
        Setujui pengajuan aset {{ selectedLoan.assetNumber }} —
        {{ selectedLoan.assetName }} dari
        {{ selectedLoan.requester.displayName }} untuk rentang
        {{ formatRange(selectedLoan.startAt, selectedLoan.endAt) }}? Status
        aset langsung berubah menjadi Dipinjam.
      </p>
      <div class="flex flex-wrap gap-2">
        <ElButton
          id="confirm-approve"
          type="primary"
          :loading="Boolean(decidingLoanId)"
          @click="applyDecision('DISETUJUI')"
        >
          Ya, setujui
        </ElButton>
        <ElButton @click="approveDialogOpen = false">Batal</ElButton>
      </div>
    </ElDialog>

    <ElDialog
      v-model="rejectDialogOpen"
      title="Tolak pengajuan"
      width="min(560px, 92vw)"
      :close-on-click-modal="false"
    >
      <p v-if="selectedLoan" class="mt-0 text-sm text-muted-foreground">
        Tolak pengajuan aset {{ selectedLoan.assetNumber }} —
        {{ selectedLoan.assetName }} dari
        {{ selectedLoan.requester.displayName }}. Alasan penolakan wajib
        diisi dan tercatat untuk peminjam.
      </p>
      <ElAlert
        v-show="rejectError"
        id="reject-form-error"
        ref="rejectErrorMessage"
        type="error"
        :closable="false"
        show-icon
        tabindex="-1"
        class="mb-3"
      >
        {{ rejectError }}
      </ElAlert>
      <ElForm label-position="top" @submit.prevent="submitRejection">
        <ElFormItem label="Alasan penolakan">
          <ElInput
            id="rejection-reason"
            v-model="rejectionReason"
            type="textarea"
            :rows="3"
            maxlength="256"
            show-word-limit
            placeholder="Contoh: Aset dipakai untuk kegiatan lain pada rentang tersebut"
          />
        </ElFormItem>
        <div class="flex flex-wrap gap-2">
          <ElButton
            id="submit-rejection"
            native-type="submit"
            type="danger"
            :loading="Boolean(decidingLoanId)"
          >
            {{ decidingLoanId ? 'Menyimpan…' : 'Tolak pengajuan' }}
          </ElButton>
          <ElButton @click="rejectDialogOpen = false">Batal</ElButton>
        </div>
      </ElForm>
    </ElDialog>
  </div>
</template>
