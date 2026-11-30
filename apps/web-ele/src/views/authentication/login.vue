<script lang="ts" setup>
import { nextTick, ref } from 'vue';

import { ApiError } from '#/api/core/auth';
import { useAuthStore } from '#/store/auth';

const authStore = useAuthStore();
const username = ref('');
const password = ref('');
const error = ref('');
const passwordInput = ref<HTMLInputElement>();
const errorMessage = ref<HTMLParagraphElement>();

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
            <input id="password" ref="passwordInput" v-model="password" name="password" type="password" autocomplete="current-password" maxlength="1024" aria-describedby="form-status" placeholder="Masukkan Kata Sandi" required>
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
