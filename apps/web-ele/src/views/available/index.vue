<script lang="ts" setup>
import { nextTick, ref } from 'vue';

import {
  ElAlert,
  ElButton,
  ElCard,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElInput,
  ElTable,
  ElTableColumn,
  vLoading,
} from 'element-plus';

import { ApiError } from '#/api/core/auth';
import {
  listAvailableAssets,
  validAvailableAsset,
  validateAvailabilityRange,
  type AvailableAsset,
} from '#/api/core/assets';

const startAt = ref('');
const endAt = ref('');
const assets = ref<AvailableAsset[]>([]);
const searching = ref(false);
const hasSearched = ref(false);
const searchedRangeLabel = ref('');
const searchError = ref('');
const searchErrorMessage = ref<{ $el?: unknown }>();
const resultsHeading = ref<HTMLHeadingElement>();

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
        </ElTable>
      </div>
    </ElCard>
  </div>
</template>
