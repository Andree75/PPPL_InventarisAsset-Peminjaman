import { Buffer } from 'node:buffer';
import { setTimeout as delay, clearTimeout } from 'node:timers';
import express from 'express';
import { Router } from 'express';
import { verifyPassword } from './password.js';
import { createLoginLimiter } from './loginLimiter.js';
import { createSessionStore } from './sessionStore.js';

export const COOKIE_NAME = 'campusasset_session';
const MAX_BODY_BYTES = 16 * 1024;
const RAW_PREFIX_BYTES = 2048;
const BODY_TIMEOUT_MS = 10_000;

const MESSAGES = {
  400: 'Body request tidak valid.',
  413: 'Body request tidak valid.',
  415: 'Content-Type harus application/json.',
};

const fail = (response, status, code, message, headers = {}) =>
  response.status(status).set(headers).json({ error: { code, message } });

// The whole body-error family keeps the contract code (SPEC §3, OpenAPI BodyTooLarge).
const BODY_ERROR_CODE = 'VALIDATION_ERROR';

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

// fetch() sends `Content-Length: 0` when there is no body, and chunked when there is one.
const hasBody = (request) =>
  Number(request.get('content-length') ?? 0) > 0 ||
  /^(chunked|gzip|deflate|br)$/i.test(request.get('transfer-encoding') ?? '');

// Only a bounded prefix is kept for username extraction; it is never logged or echoed.
// One fixed buffer is copied into once per chunk, so a large body costs no extra allocation or concat.
function capture(request, response, next) {
  const prefix = Buffer.alloc(RAW_PREFIX_BYTES);
  let size = 0;
  request.rawPrefix = Buffer.alloc(0);
  request.on('data', (chunk) => {
    const copy = Math.min(chunk.length, RAW_PREFIX_BYTES - size);
    if (copy > 0) chunk.copy(prefix, size, 0, copy);
    size += chunk.length;
    request.rawPrefix = prefix.subarray(0, Math.min(size, RAW_PREFIX_BYTES));
  });
  next();
}

// Parsed JSON is authoritative; a bounded scan of the raw prefix (unterminated values included) is the
// fallback for bodies the parser rejected. Anything not a 1..128 char quoted string is ignored, so a
// missing, non-string or over-long username never creates a limiter key.
// shortcut: a malformed body carrying a nested "username" is counted under that key; it can only burn a
// key the caller could burn with a well-formed body, so this under- or over-counts a single attempt only.
function extractUsername(request) {
  const body = request.body;
  if (body !== null && typeof body === 'object' && Object.hasOwn(body, 'username')) {
    return typeof body.username === 'string' && body.username.length >= 1 && body.username.length <= 128
      ? body.username
      : undefined;
  }
  // Latin-1 keeps every byte 1:1 (UTF-8 can swallow a literal quote into a replacement char);
  // non-ASCII usernames simply are not recovered, which only under-counts the limiter.
  const text = (request.rawPrefix ?? Buffer.alloc(0)).toString('latin1');
  const match = /"username"\s*:\s*"([^"\\\u0000-\u001f]{1,128})(?=["}])/.exec(text);
  return match ? match[1] : undefined;
}

export const createAuthRouter = (db, options = {}) => {
  const secureCookie = options.secureCookie ?? false;
  const sessionStore = options.sessionStore ?? createSessionStore();
  const limiter = options.limiter ?? createLoginLimiter();
  // Prepared per call so the router can be built over a database that is not migrated yet (e.g. health tests).
  const findUser = (username) => db
    .prepare('SELECT id, username, display_name, role, unit_id, password_hash, is_active FROM users WHERE username = ?')
    .get(username);
  const findUserById = (id) => db
    .prepare('SELECT id, username, display_name, role, unit_id, is_active FROM users WHERE id = ?')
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

  // The parser runs before the guard, so only jsonErrors (400/413), guard (415) and login (invalid body) answer,
  // and each records the attempt once; a blocked username is stopped where the attempt would be recorded.
  // Logout keeps the same body checks but never touches the limiter (SPEC §3).
  const recordAttempt = (request, response, status, code) => {
    if (request.path !== '/login') return fail(response, status, code, MESSAGES[status]);
    if (blockedAttempt(request, response)) return;
    const username = extractUsername(request);
    if (username !== undefined) limiter.fail(request.ip ?? '', username);
    fail(response, status, code, MESSAGES[status]);
  };

  const blockedAttempt = (request, response) => {
    const username = extractUsername(request);
    const wait = username === undefined ? 0 : limiter.check(request.ip ?? '', username);
    if (wait === 0) return false;
    rateLimited(response, wait);
    return true;
  };

  // Per login request: the guard (415) or the JSON error handler (400/413) records the attempt, and an
  // already-blocked username stops it right there; login() only handles well-formed bodies.
  function guard(request, response, next) {
    if (request.method !== 'POST') return next();
    if (!originAllowed(request)) {
      return fail(response, 403, 'ORIGIN_NOT_ALLOWED', 'Origin tidak diizinkan.');
    }
    if (!unsupportedType(request)) return next();
    // The body may still be arriving, so the 415 waits for it once and is dropped if the request dies.
    return answerAfterBody(request, response, () => recordAttempt(request, response, 415, 'UNSUPPORTED_MEDIA_TYPE'));
  }

  /** Answers once the body has been read, and never after an error, abort or stall. */
  function answerAfterBody(request, response, answer) {
    let settled = false;
    function settle(fn) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.removeListener('end', onEnd);
      request.removeListener('error', drop);
      request.removeListener('aborted', drop);
      fn();
    }
    function onEnd() {
      settle(answer);
    }
    function drop() {
      // The socket is gone, so the answer cannot be delivered; it is attempted for correctness only.
      settle(() => {
        if (response.headersSent) return;
        try {
          fail(response, 415, 'UNSUPPORTED_MEDIA_TYPE', MESSAGES[415]);
        } catch {
          // Nothing left to answer.
        }
      });
    }
    // A client that trickles or stalls the body must not hold the request open until the server timeout.
    const timer = delay(drop, BODY_TIMEOUT_MS);
    timer.unref();
    request.once('end', onEnd);
    request.once('error', drop);
    request.once('aborted', drop);
    request.resume();
  }

  /** Records a rejected login attempt once; answers 429 instead when that username is already blocked. */
  const rejectAttempt = (request, response, status) =>
    recordAttempt(request, response, status, BODY_ERROR_CODE);

  const rateLimited = (response, wait) =>
    fail(response, 429, 'LOGIN_RATE_LIMITED', 'Terlalu banyak percobaan login. Coba lagi nanti.', {
      'Retry-After': String(wait),
    });

  function login(request, response) {
    const body = request.body;
    const valid =
      body !== null && typeof body === 'object' && !Array.isArray(body) &&
      Object.keys(body).every((field) => field === 'username' || field === 'password') &&
      typeof body.username === 'string' && body.username.length >= 1 && body.username.length <= 128 &&
      typeof body.password === 'string' && body.password.length >= 1 && body.password.length <= 1024;
    if (!valid) {
      return rejectAttempt(request, response, 400);
    }

    const ip = request.ip ?? '';
    const wait = limiter.check(ip, body.username);
    if (wait > 0) return rateLimited(response, wait);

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

  // Only JSON bodies are parsed; a non-JSON body is drained by guard, which answers 415.
  const parseJson = express.json({ limit: MAX_BODY_BYTES, strict: true });
  // A function, not an arrow: Express only treats 4-argument handlers as error handlers.
  // JSON bodies are answered here (400/413); the stream is complete because the parser already consumed it.
  function jsonErrors(error, request, response, next) {
    if (!error) return next();
    const status = error.status >= 400 && error.status < 500 ? error.status : 400;
    return recordAttempt(request, response, status, BODY_ERROR_CODE);
  }
  // Rejects unknown Content-Type values on POST, but never a JSON type or a bodyless request.
  const unsupportedType = (request) =>
    hasBody(request) && !request.is('application/json') && !request.is('application/*+json');

  // Logout keeps the same body checks as before; recordAttempt keeps it out of the limiter.
  router
    .post('/login', capture, parseJson, jsonErrors, guard, login)
    .get('/session', session)
    .post('/logout', capture, parseJson, jsonErrors, guard, logout);

  return { router, sessionStore, limiter, resolveSession };
};