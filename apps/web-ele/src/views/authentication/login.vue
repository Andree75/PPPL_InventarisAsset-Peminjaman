<script lang="ts" setup>
import { nextTick, ref } from 'vue';

import { ApiError } from '#/api/core/auth';
import { useAuthStore } from '#/store/auth';
import {
  nextPasswordVisible,
  passwordInputType,
  passwordToggleLabel,
} from './password-visibility';

const authStore = useAuthStore();
const username = ref('');
const password = ref('');
const passwordVisible = ref(false);
const error = ref('');
const passwordInput = ref<HTMLInputElement>();
const errorMessage = ref<HTMLParagraphElement>();

function togglePasswordVisibility() {
  passwordVisible.value = nextPasswordVisible(passwordVisible.value);
  passwordInput.value?.focus();
}

async function submit() {
  if (authStore.loginLoading) return;
  error.value = '';
  try {
    await authStore.authLogin({ username: username.value, password: password.value });
  } catch (cause) {
    error.value = cause instanceof TypeError
      ? 'Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.'
      : cause instanceof Error
        ? cause.message
        : 'Login gagal. Silakan coba lagi.';
    await nextTick();
    if (cause instanceof ApiError && cause.code === 'INVALID_CREDENTIALS') {
      password.value = '';
      passwordInput.value?.focus();
    } else {
      errorMessage.value?.focus();
    }
  }
}
</script>

<template>
  <main class="login-layout">
    <section class="login-intro" aria-label="Tentang SIPAS">
      <div>
        <h1>SIPAS</h1>
        <p>Sistem Peminjaman Aset &amp; Sarpras</p>
        <span>Simulasi pendidikan · Bukan sistem resmi UISI</span>
      </div>
    </section>
    <section class="login-area" aria-labelledby="login-heading">
      <div class="uisi-mark" aria-label="UISI">UISI</div>
      <div class="login-card">
        <h2 id="login-heading">Masuk ke Akun Anda</h2>
        <p class="login-description">Selamat datang kembali! Masukkan username dan kata sandi.</p>
        <form id="login-form" method="post" action="/api/auth/login" @submit.prevent="submit">
          <div class="field">
            <label for="username">Username</label>
            <input id="username" v-model="username" name="username" type="text" autocomplete="username" maxlength="128" placeholder="Masukkan Username Anda" required autofocus>
          </div>
          <div class="field">
            <label for="password">Kata Sandi</label>
            <div class="password-field">
              <input id="password" ref="passwordInput" v-model="password" name="password" :type="passwordInputType(passwordVisible)" autocomplete="current-password" maxlength="1024" aria-describedby="form-status" placeholder="Masukkan Kata Sandi" required>
              <button
                type="button"
                class="password-toggle"
                aria-controls="password"
                :aria-label="passwordToggleLabel(passwordVisible)"
                :aria-pressed="passwordVisible"
                :title="passwordToggleLabel(passwordVisible)"
                @click="togglePasswordVisibility"
              >
                <svg v-if="passwordVisible" aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                  <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                  <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                  <line x1="2" x2="22" y1="2" y2="22" />
                </svg>
                <svg v-else aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </button>
            </div>
          </div>
          <p v-show="error" id="form-status" ref="errorMessage" class="status error-message" role="alert" aria-atomic="true" tabindex="-1">{{ error }}</p>
          <button id="login-button" type="submit" :disabled="authStore.loginLoading">
            {{ authStore.loginLoading ? 'Memeriksa…' : 'Masuk' }}
          </button>
          <p v-show="authStore.loginLoading" class="status" role="status">Memeriksa akun…</p>
        </form>
      </div>
    </section>
  </main>
</template>
