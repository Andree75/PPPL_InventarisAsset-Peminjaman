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
  listAvailableAssets,
  validAvailableAsset,
  validateAvailabilityRange,
  type AvailableAsset,
} from '#/api/core/assets';
import {
  createLoan,
  listMyLoans,
  loanStatusNames,
  validLoan,
  validateLoanForm,
  type LoanSummary,
} from '#/api/core/loans';
import { useAuthStore } from '#/store/auth';

const startAt = ref('');
const endAt = ref('');
const assets = ref<AvailableAsset[]>([]);
const searching = ref(false);
const hasSearched = ref(false);
const searchedRangeLabel = ref('');
const searchError = ref('');
const searchErrorMessage = ref<{ $el?: unknown }>();
const resultsHeading = ref<HTMLHeadingElement>();

// Pengajuan peminjaman (US-08 T-802): hanya UNIT_PEMINJAM yang melihat
// tombol Ajukan dan daftar pengajuan sendiri. Peran lain tetap bisa
// mencari ketersediaan sesuai US-07, tanpa tombol ajukan.
const authStore = useAuthStore();
const isBorrower = computed(() => authStore.user?.role === 'UNIT_PEMINJAM');
const loanDialogOpen = ref(false);
const selectedAsset = ref<AvailableAsset | null>(null);
const loanPurpose = ref('');
const loanStartAt = ref('');
const loanEndAt = ref('');
const loanError = ref('');
const loanErrorMessage = ref<{ $el?: unknown }>();
const submittingLoan = ref(false);
const loanSuccess = ref('');
const myLoans = ref<LoanSummary[]>([]);
const myLoansLoading = ref(false);
const myLoansLoaded = ref(false);
const myLoansError = ref('');
// Nama aset yang pernah terlihat di hasil pencarian, supaya daftar
// pengajuan saya terbaca manusia; LoanSummary hanya memuat assetId.
const knownAssetLabels = ref<Record<string, string>>({});

// Hanya hasil pencarian terakhir yang boleh mengubah tampilan. Tombol Cari
// tetap aktif selama pencarian berjalan, jadi respons lama tidak boleh
// menimpa hasil rentang yang lebih baru.
let searchSequence = 0;

// Elemen Element Plus membungkus alert, jadi fokus diambil dari $el komponen.
function focus(target?: HTMLHeadingElement | { $el?: unknown }) {
  const element = target && '$el' in target ? target.$el : target;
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

async function showSearchError(message: string) {
  assets.value = [];
  hasSearched.value = false;
  searchedRangeLabel.value = '';
  searchError.value = message;
  await nextTick();
  focus(searchErrorMessage.value);
}

async function searchAssets() {
  const validation = validateAvailabilityRange(startAt.value, endAt.value);
  if (!validation.ok) {
    searchSequence += 1;
    searching.value = false;
    await showSearchError(validation.message);
    return;
  }

  const sequence = ++searchSequence;
  searching.value = true;
  searchError.value = '';
  try {
    const body = await listAvailableAssets(validation.range);
    if (sequence !== searchSequence) return;
    if (!Array.isArray(body.assets) || !body.assets.every(validAvailableAsset)) {
      throw new Error('Invalid available asset list');
    }
    assets.value = body.assets;
    for (const asset of body.assets) {
      knownAssetLabels.value[asset.id] = `${asset.assetNumber} — ${asset.name}`;
    }
    hasSearched.value = true;
    searchedRangeLabel.value = formatRange(
      validation.range.startAt,
      validation.range.endAt,
    );
    await nextTick();
    if (sequence === searchSequence) focus(resultsHeading.value);
  } catch (cause) {
    if (sequence !== searchSequence) return;
    if (redirectOn401(cause)) return;
    await showSearchError(
      cause instanceof ApiError
        ? cause.message
        : 'Pencarian aset tersedia tidak dapat dijalankan. Silakan coba lagi.',
    );
  } finally {
    if (sequence === searchSequence) searching.value = false;
  }
}

function assetLabel(assetId: string): string {
  return knownAssetLabels.value[assetId] ?? assetId;
}

function openLoanDialog(asset: AvailableAsset) {
  selectedAsset.value = asset;
  loanPurpose.value = '';
  // Rentang terisi dari pencarian yang sedang aktif, tetap bisa diubah.
  loanStartAt.value = startAt.value;
  loanEndAt.value = endAt.value;
  loanError.value = '';
  loanDialogOpen.value = true;
}

async function showLoanError(message: string) {
  loanError.value = message;
  await nextTick();
  focus(loanErrorMessage.value);
}

async function submitLoan() {
  if (!selectedAsset.value || submittingLoan.value) return;
  const validation = validateLoanForm({
    purpose: loanPurpose.value,
    startValue: loanStartAt.value,
    endValue: loanEndAt.value,
  });
  if (!validation.ok) {
    await showLoanError(validation.message);
    return;
  }
  submittingLoan.value = true;
  loanError.value = '';
  try {
    const body = await createLoan({
      assetId: selectedAsset.value.id,
      purpose: validation.purpose,
      startAt: validation.range.startAt,
      endAt: validation.range.endAt,
    });
    if (!validLoan(body.loan) || body.loan.status !== 'MENUNGGU') {
      throw new Error('Invalid loan response');
    }
    const asset = selectedAsset.value;
    loanDialogOpen.value = false;
    selectedAsset.value = null;
    loanPurpose.value = '';
    loanSuccess.value = `Pengajuan peminjaman ${asset.assetNumber} — ${asset.name} berhasil dikirim dan berstatus Menunggu persetujuan.`;
    // Daftar pengajuan saya dan hasil pencarian rentang aktif di-refresh:
    // aset yang baru diajukan kini terblokir untuk rentang yang sama.
    await loadMyLoans();
    if (hasSearched.value) await searchAssets();
  } catch (cause) {
    if (redirectOn401(cause)) return;
    await showLoanError(
      cause instanceof ApiError
        ? cause.message
        : 'Pengajuan peminjaman tidak dapat dikirim. Silakan coba lagi.',
    );
  } finally {
    submittingLoan.value = false;
  }
}

async function loadMyLoans() {
  if (!isBorrower.value || myLoansLoading.value) return;
  myLoansLoading.value = true;
  myLoansError.value = '';
  try {
    const body = await listMyLoans();
    if (!Array.isArray(body.loans) || !body.loans.every(validLoan)) {
      throw new Error('Invalid loan list');
    }
    myLoans.value = body.loans;
    myLoansLoaded.value = true;
  } catch (cause) {
    if (redirectOn401(cause)) return;
    myLoansError.value = cause instanceof ApiError
      ? cause.message
      : 'Daftar pengajuan saya tidak dapat dimuat. Silakan coba lagi.';
  } finally {
    myLoansLoading.value = false;
  }
}

onMounted(() => {
  void loadMyLoans();
});
watch(isBorrower, (borrower) => {
  if (borrower && !myLoansLoaded.value) void loadMyLoans();
});

function roomName(asset: AvailableAsset): string {
  return asset.roomName ?? 'Belum ditempatkan';
}

function roomLocation(asset: AvailableAsset): string {
  return asset.roomLocation ?? '—';
}
</script>

<template>
  <div class="grid gap-6 p-4 lg:p-6">
    <header>
      <h1 class="text-2xl font-semibold">Cari aset tersedia</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        Lihat aset berstatus tersedia yang tidak bentrok dengan jadwal peminjaman
        pada rentang waktu yang Anda butuhkan.
      </p>
    </header>

    <ElAlert
      v-show="loanSuccess"
      id="loan-success"
      type="success"
      :closable="false"
      show-icon
      role="status"
      aria-live="polite"
    >
      {{ loanSuccess }}
    </ElAlert>

    <ElCard class="rounded-xl" role="region" aria-labelledby="available-search-heading">
      <template #header>
        <h2 id="available-search-heading" class="m-0 text-lg font-semibold">
          Rentang waktu
        </h2>
      </template>
      <ElAlert
        v-show="searchError"
        id="available-search-error"
        ref="searchErrorMessage"
        type="error"
        :closable="false"
        show-icon
        tabindex="-1"
        class="mb-3"
      >
        {{ searchError }}
      </ElAlert>
      <ElForm label-position="top" @submit.prevent="searchAssets">
        <div class="grid gap-4 md:grid-cols-2">
          <ElFormItem label="Waktu mulai">
            <ElInput
              id="available-start"
              v-model="startAt"
              type="datetime-local"
              class="w-full"
            />
          </ElFormItem>
          <ElFormItem label="Waktu selesai">
            <ElInput
              id="available-end"
              v-model="endAt"
              type="datetime-local"
              class="w-full"
            />
          </ElFormItem>
        </div>
        <p class="text-sm text-muted-foreground">
          Waktu mengikuti zona waktu perangkat Anda dan dikonversi ke UTC saat
          pencarian dikirim.
        </p>
        <ElFormItem class="mb-0">
          <ElButton id="search-available-assets" native-type="submit" type="primary">
            {{ searching ? 'Mencari…' : 'Cari aset tersedia' }}
          </ElButton>
        </ElFormItem>
      </ElForm>
    </ElCard>

    <ElCard
      v-loading="searching"
      class="rounded-xl"
      role="region"
      :aria-busy="searching"
      aria-labelledby="available-results-heading"
    >
      <template #header>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="available-results-heading"
            ref="resultsHeading"
            tabindex="-1"
            class="m-0 text-lg font-semibold"
          >
            Hasil pencarian
          </h2>
          <p
            id="available-results-status"
            class="m-0 text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {{
              searching
                ? 'Mencari aset tersedia…'
                : hasSearched
                  ? `${assets.length} aset tersedia pada rentang ${searchedRangeLabel}.`
                  : ''
            }}
          </p>
        </div>
      </template>

      <ElEmpty
        v-if="!hasSearched && !searching"
        id="available-initial-state"
        :image-size="96"
        description="Pilih waktu mulai dan selesai, lalu jalankan pencarian untuk melihat aset yang tersedia."
      />
      <ElEmpty
        v-else-if="hasSearched && assets.length === 0"
        id="available-empty-state"
        :image-size="96"
        description="Tidak ada aset tersedia pada rentang waktu tersebut."
      />
      <div
        v-else-if="hasSearched"
        id="available-table-region"
        role="region"
        aria-label="Daftar aset tersedia"
      >
        <ElTable :data="assets" row-key="id" scrollbar-always-on stripe style="width: 100%">
          <ElTableColumn prop="assetNumber" label="Nomor aset" min-width="130" />
          <ElTableColumn prop="name" label="Nama aset" min-width="190" />
          <ElTableColumn prop="category" label="Kategori" min-width="150" />
          <ElTableColumn prop="unitName" label="Unit" min-width="180" />
          <ElTableColumn label="Ruangan" min-width="190">
            <template #default="{ row }">{{ roomName(row) }}</template>
          </ElTableColumn>
          <ElTableColumn label="Lokasi" min-width="160">
            <template #default="{ row }">{{ roomLocation(row) }}</template>
          </ElTableColumn>
          <ElTableColumn v-if="isBorrower" label="Pengajuan" min-width="130">
            <template #default="{ row }">
              <ElButton type="primary" @click="openLoanDialog(row)">Ajukan</ElButton>
            </template>
          </ElTableColumn>
        </ElTable>
      </div>
    </ElCard>

    <ElCard
      v-if="isBorrower"
      id="my-loans"
      v-loading="myLoansLoading"
      class="rounded-xl"
      role="region"
      :aria-busy="myLoansLoading"
      aria-labelledby="my-loans-heading"
    >
      <template #header>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="my-loans-heading" class="m-0 text-lg font-semibold">Pengajuan saya</h2>
          <p class="m-0 text-xs text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">
            {{ myLoansLoading ? 'Memuat pengajuan saya…' : myLoansLoaded ? `${myLoans.length} pengajuan` : '' }}
          </p>
        </div>
      </template>
      <ElAlert v-show="myLoansError" id="my-loans-error" type="error" :closable="false" show-icon class="mb-3">
        {{ myLoansError }}
      </ElAlert>
      <ElButton v-show="myLoansError && !myLoansLoading" class="mb-3" @click="loadMyLoans">Coba lagi</ElButton>
      <ElEmpty
        v-if="myLoansLoaded && myLoans.length === 0"
        id="my-loans-empty-state"
        :image-size="96"
        description="Belum ada pengajuan peminjaman. Cari aset tersedia, lalu ajukan peminjaman dari hasil pencarian."
      />
      <div v-else-if="myLoansLoaded" id="my-loans-table-region" role="region" aria-label="Daftar pengajuan saya">
        <ElTable :data="myLoans" row-key="id" scrollbar-always-on stripe style="width: 100%">
          <ElTableColumn label="Aset" min-width="200">
            <template #default="{ row }">{{ assetLabel(row.assetId) }}</template>
          </ElTableColumn>
          <ElTableColumn prop="purpose" label="Tujuan" min-width="200" />
          <ElTableColumn label="Rentang waktu" min-width="260">
            <template #default="{ row }">{{ formatRange(row.startAt, row.endAt) }}</template>
          </ElTableColumn>
          <ElTableColumn label="Status" min-width="170">
            <template #default="{ row }">
              <ElTag :type="row.status === 'MENUNGGU' ? 'warning' : 'primary'" effect="light" disable-transitions>
                {{ loanStatusNames[row.status] }}
              </ElTag>
            </template>
          </ElTableColumn>
        </ElTable>
      </div>
    </ElCard>

    <ElDialog
      v-model="loanDialogOpen"
      title="Ajukan peminjaman"
      width="min(560px, 92vw)"
      :close-on-click-modal="false"
    >
      <p v-if="selectedAsset" class="mt-0 text-sm text-muted-foreground">
        Aset: {{ selectedAsset.assetNumber }} — {{ selectedAsset.name }}
        ({{ selectedAsset.category }})
      </p>
      <ElAlert
        v-show="loanError"
        id="loan-form-error"
        ref="loanErrorMessage"
        type="error"
        :closable="false"
        show-icon
        tabindex="-1"
        class="mb-3"
      >
        {{ loanError }}
      </ElAlert>
      <ElForm label-position="top" @submit.prevent="submitLoan">
        <ElFormItem label="Tujuan peminjaman">
          <ElInput
            id="loan-purpose"
            v-model="loanPurpose"
            type="textarea"
            :rows="3"
            maxlength="256"
            show-word-limit
            placeholder="Contoh: Praktikum jaringan komputer"
          />
        </ElFormItem>
        <div class="grid gap-4 md:grid-cols-2">
          <ElFormItem label="Waktu mulai">
            <ElInput id="loan-start" v-model="loanStartAt" type="datetime-local" class="w-full" />
          </ElFormItem>
          <ElFormItem label="Waktu selesai">
            <ElInput id="loan-end" v-model="loanEndAt" type="datetime-local" class="w-full" />
          </ElFormItem>
        </div>
        <p class="text-sm text-muted-foreground">
          Waktu mengikuti zona waktu perangkat Anda. Pengajuan berstatus
          Menunggu persetujuan sesudah terkirim.
        </p>
        <div class="flex flex-wrap gap-2">
          <ElButton id="submit-loan" native-type="submit" type="primary">
            {{ submittingLoan ? 'Mengirim…' : 'Kirim pengajuan' }}
          </ElButton>
          <ElButton @click="loanDialogOpen = false">Batal</ElButton>
        </div>
      </ElForm>
    </ElDialog>
  </div>
</template>
