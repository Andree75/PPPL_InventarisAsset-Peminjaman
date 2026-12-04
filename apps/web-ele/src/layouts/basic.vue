<script lang="ts" setup>
import { computed, markRaw, nextTick, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import { InspectionPanel, LogOut, Settings } from '@vben/icons';
import { BasicLayout, UserDropdown } from '@vben/layouts';
import { useAccessStore } from '@vben/stores';

import { ElButton } from 'element-plus';

import { roleNames } from '#/api/core/auth';
import { useAuthStore } from '#/store/auth';

const authStore = useAuthStore();
const router = useRouter();
const accessStore = useAccessStore();
const description = computed(() => authStore.user ? roleNames[authStore.user.role] : '');
const menus = computed(() => [
  { icon: markRaw(InspectionPanel), name: 'Dashboard', path: '/dashboard.html' },
  ...(authStore.isAdmin ? [{ icon: markRaw(Settings), name: 'Kelola akun', path: '/admin.html' }] : []),
]);
const logoutButton = ref<{ $el?: unknown }>();

onMounted(async () => {
  await authStore.fetchSession();
  accessStore.setAccessMenus(menus.value);
  await nextTick();
  syncMenuKeyboard();
});
watch(menus, async (items) => {
  accessStore.setAccessMenus(items);
  await nextTick();
  syncMenuKeyboard();
});

// menu-ui merender <li> tanpa tabindex, jadi item menu tidak bisa difokus keyboard.
function syncMenuKeyboard() {
  document.querySelectorAll<HTMLElement>('aside .vben-menu-item:not([tabindex])').forEach((item) => {
    item.tabIndex = 0;
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        item.click();
      }
    });
  });
}

async function logout() {
  await authStore.logout();
  if (authStore.logoutError) {
    await nextTick();
    const element = logoutButton.value?.$el;
    if (element instanceof HTMLElement) element.focus();
  }
}
</script>

<template>
  <!-- Id <main> berasal dari ELEMENT_ID_MAIN_CONTENT di vben-layout.vue. -->
  <a id="skip-link" class="skip-link" href="#__vben_main_content">Lewati ke konten utama</a>
  <BasicLayout>
    <template #user-dropdown>
      <div class="flex items-center gap-2 pr-4">
        <p id="session-status" class="m-0 text-xs text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">
          {{ authStore.sessionLoading ? 'Memeriksa sesi…' : authStore.loginLoading ? 'Mengakhiri sesi…' : authStore.sessionError }}
        </p>
        <ElButton v-if="authStore.sessionError" id="session-retry-button" size="small" :disabled="authStore.sessionLoading" @click="router.go(0)">Coba lagi</ElButton>
        <p v-if="authStore.logoutError" id="logout-error" class="m-0 text-xs text-red-600" role="alert">{{ authStore.logoutError }}</p>
        <ElButton v-if="authStore.user" id="logout-button" ref="logoutButton" :icon="LogOut" :disabled="authStore.loginLoading" @click="logout">{{ authStore.loginLoading ? 'Keluar…' : 'Keluar' }}</ElButton>
        <UserDropdown :menus="[]" :text="authStore.user?.displayName" :description :enable-shortcut-key="false" @logout="logout" />
      </div>
    </template>
  </BasicLayout>
</template>
