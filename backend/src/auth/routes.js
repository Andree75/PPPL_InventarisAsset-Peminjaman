import { Router } from 'express';
import express from 'express';
import { verifyPassword } from './password.js';
import { createLoginLimiter } from './loginLimiter.js';
import { createSessionStore } from './sessionStore.js';

export const COOKIE_NAME = 'campusasset_session';
const MAX_BODY_BYTES = 16 * 1024;

const fail = (response, status, code, message, headers = {}) =>
  response.status(status).set(headers).json({ error: { code, message } });

function parseCookies(header) {
  const cookies = {};
  if (typeof header !== 'string') return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (name && !(name in cookies)) cookies[name] = part.slice(index + 1).trim();
  }
  return cookies;
}

function publicUser(row) {
  return { username: row.username, displayName: row.display_name, role: row.role, unitId: row.unit_id };
}

// No CORS: a browser Origin that is not this host means a cross-site request.
function originAllowed(request) {
  const origin = request.get('origin');
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === request.get('host');
  } catch {
    return false;
  }
}

// fetch() sends `Transfer-Encoding: chunked` even for an empty body, so only a positive Content-Length counts as a body.
const hasBody = (request) => Number(request.get('content-length') ?? 0) > 0;

export const createAuthRouter = (db, options = {}) => {
  const secureCookie = options.secureCookie ?? false;
  const sessionStore = options.sessionStore ?? createSessionStore();
  const limiter = options.limiter ?? createLoginLimiter();
  // Prepared per call so the router can be built over a database that is not migrated yet (e.g. health tests).
  const findUser = (username) => db
    .prepare('SELECT id, username, display_name, role, unit_id, password_hash, is_active FROM users WHERE username = ?')
    .get(username);
  const findUserById = (id) => db
    .prepare('SELECT username, display_name, role, unit_id, is_active FROM users WHERE id = ?')
    .get(id);

  const router = Router();
  const cookieAttributes = `Path=/; HttpOnly; SameSite=Strict${secureCookie ? '; Secure' : ''}`;

  // Auth responses carry credentials/session state and must never be cached.
  router.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  function resolveSession(request) {
    const session = sessionStore.get(parseCookies(request.get('cookie'))[COOKIE_NAME]);
    if (!session) return null;
    const user = findUserById(session.userId);
    // A deactivated account loses access immediately.
    if (!user || user.is_active !== 1) return null;
    return user;
  }

  function guard(request, response, next) {
    if (request.method !== 'POST') return next();
    if (!originAllowed(request)) {
      return fail(response, 403, 'ORIGIN_NOT_ALLOWED', 'Origin tidak diizinkan.');
    }
    if (hasBody(request) && !request.is('application/json')) {
      return fail(response, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type harus application/json.');
    }
    next();
  }

  function login(request, response) {
    const body = request.body;
    const valid =
      body !== null && typeof body === 'object' && !Array.isArray(body) &&
      Object.keys(body).every((field) => field === 'username' || field === 'password') &&
      typeof body.username === 'string' && body.username.length >= 1 && body.username.length <= 128 &&
      typeof body.password === 'string' && body.password.length >= 1 && body.password.length <= 1024;
    if (!valid) {
      return fail(response, 400, 'VALIDATION_ERROR', 'Username dan kata sandi wajib diisi dengan format yang benar.');
    }

    const ip = request.ip ?? '';
    const wait = limiter.check(ip, body.username);
    if (wait > 0) {
      return fail(response, 429, 'LOGIN_RATE_LIMITED', 'Terlalu banyak percobaan login. Coba lagi nanti.', {
        'Retry-After': String(wait),
      });
    }

    // Row is fetched regardless of is_active so inactive accounts cost the same as active ones.
    const user = findUser(body.username);
    const hashOk = verifyPassword(body.password, user?.password_hash);
    if (!user || !hashOk || user.is_active !== 1) {
      limiter.fail(ip, body.username);
      return fail(response, 401, 'INVALID_CREDENTIALS', 'Username atau kata sandi salah.');
    }

    limiter.reset(ip, body.username);
    sessionStore.destroy(parseCookies(request.get('cookie'))[COOKIE_NAME]);
    const token = sessionStore.create(user.id);
    response.set('Set-Cookie', `${COOKIE_NAME}=${token}; ${cookieAttributes}; Max-Age=${sessionStore.ttlMs / 1000}`);
    response.json({ user: publicUser(user) });
  }

  function session(request, response) {
    const user = resolveSession(request);
    if (!user) return response.json({ authenticated: false });
    response.json({ authenticated: true, user: publicUser(user) });
  }

  function logout(request, response) {
    sessionStore.destroy(parseCookies(request.get('cookie'))[COOKIE_NAME]);
    response.set('Set-Cookie', `${COOKIE_NAME}=; ${cookieAttributes}; Max-Age=0`);
    response.json({ loggedOut: true });
  }

  // Body parsing lives on this router only; guard runs after parsing so a bad JSON body still returns 400.
  const parseJson = express.json({ limit: MAX_BODY_BYTES, strict: true });
  const jsonErrors = (error, request, response, next) => {
    if (!error) return next();
    const status = error.type === 'entity.too.large' ? 413 : 400;
    fail(response, status, 'VALIDATION_ERROR', 'Body request tidak valid.');
  };

  router
    .post('/login', parseJson, jsonErrors, guard, login)
    .get('/session', session)
    .post('/logout', parseJson, jsonErrors, guard, logout);

  return { router, sessionStore, limiter, resolveSession };
};