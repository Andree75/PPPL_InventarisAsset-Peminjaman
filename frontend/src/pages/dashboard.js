'use strict';

const roleNames = {
  STAFF_LAPANGAN: 'Staf Lapangan',
  UNIT_PEMINJAM: 'Unit Peminjam',
  SUPERVISOR_SARPRAS: 'Supervisor Sarpras',
  SUPER_ADMIN: 'Super Admin',
};

const sessionStatus = document.querySelector('#session-status');
const account = document.querySelector('#account');
const logoutButton = document.querySelector('#logout-button');
const retryButton = document.querySelector('#retry-button');
const adminLinks = document.querySelectorAll('#admin-link, #admin-feature');
const futureFeature = document.querySelector('#future-feature');
const mainHeading = document.querySelector('h1');

async function loadSession(focusHeading = false) {
  if (retryButton.disabled) return;

  sessionStatus.hidden = false;
  sessionStatus.textContent = 'Memeriksa sesi…';
  retryButton.disabled = true;
  retryButton.hidden = true;
  account.hidden = true;
  for (const link of adminLinks) link.hidden = true;
  futureFeature.hidden = true;

  try {
    const response = await fetch('/api/auth/session', {
      credentials: 'same-origin',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    if (response.status === 401) {
      window.location.replace('/login.html');
      return;
    }
    if (!response.ok) throw new Error('Session check failed');

    const session = await response.json();
    if (session.authenticated === false) {
      window.location.replace('/login.html');
      return;
    }

    if (session.authenticated !== true || !session.user || typeof session.user !== 'object') {
      throw new Error('Invalid session');
    }
    const { displayName, role, unitId } = session.user;
    if (typeof displayName !== 'string'
      || !Object.hasOwn(roleNames, role) || (typeof unitId !== 'string' && unitId !== null)) {
      throw new Error('Invalid session');
    }

    document.querySelector('#greeting').textContent = `Selamat datang, ${displayName}.`;
    document.querySelector('#display-name').textContent = displayName;
    document.querySelector('#role').textContent = roleNames[role];
    document.querySelector('#unit-row').hidden = !unitId;
    document.querySelector('#unit').textContent = unitId || '';
    for (const link of adminLinks) link.hidden = role !== 'SUPER_ADMIN';
    futureFeature.hidden = role === 'SUPER_ADMIN';
    sessionStatus.textContent = 'Sesi aktif.';
    sessionStatus.hidden = true;
    account.hidden = false;
    if (focusHeading) mainHeading.focus();
  } catch {
    sessionStatus.textContent = 'Sesi tidak dapat diperiksa. Silakan coba lagi.';
    retryButton.disabled = false;
    retryButton.hidden = false;
    retryButton.focus();
  }
}

logoutButton.addEventListener('click', async () => {
  if (logoutButton.disabled) return;

  logoutButton.disabled = true;
  logoutButton.textContent = 'Keluar…';
  sessionStatus.hidden = false;
  sessionStatus.textContent = 'Mengakhiri sesi…';

  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.loggedOut !== true) throw new Error('Logout failed');
    window.location.replace('/login.html');
  } catch {
    sessionStatus.textContent = 'Logout gagal. Periksa koneksi lalu coba lagi.';
    logoutButton.disabled = false;
    logoutButton.textContent = 'Keluar';
    logoutButton.focus();
  }
});

retryButton.addEventListener('click', () => loadSession(true));
loadSession();
