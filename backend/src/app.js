import { basename, dirname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createRoleGuards, denyJson } from './auth/guard.js';
import { createAuthRouter } from './auth/routes.js';

const defaultPagesDir = join(dirname(fileURLToPath(import.meta.url)), '../../frontend/dist/pages');

// Shared 404 body, also used by the not-yet-implemented decision route (T-201).
const notFound = (request, response) => response.status(404).type('text/plain').send('Not found');

// serve-static decodes the URL path and then normalises it as `normalize('.' + sep + decoded)` (send/index.js),
// and answers 400 for malformed or NUL paths and 403 for anything landing above its root. The guard must reach
// the same verdict or a spelling skips it, so it mirrors that exactly instead of matching on the literal path.
const ADMIN_SHELL = 'admin.html';

function staticTarget(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return { file: null }; // send answers 400; never treat as a public file.
  }
  if (decoded.includes('\0')) return { file: null };
  const normalized = normalize(`.${sep}${decoded}`);
  // Above the static root: send refuses it, so it can never be the shell.
  if (normalized === '..' || normalized.startsWith(`..${sep}`)) return { file: null };
  // A directory URL: static answers 404 for `/admin.html/` (`html` is not in the default extensions) or serves
  // index.html for any other directory, so it never opens the shell file.
  if (normalized.endsWith(sep)) return { file: null };
  // The file that would be opened (directory index or extension fallback aside, as serve-static defaults).
  return { file: basename(normalized) };
}

// True only when serve-static would actually open the admin shell for this path.
const isAdminShellPath = (urlPath) => staticTarget(urlPath).file?.toLowerCase() === ADMIN_SHELL;

export function createApp(db, { pagesDir = defaultPagesDir, nodeEnv = process.env.NODE_ENV } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // The private shell sits beside the public pages directory; resolve() keeps a relative pagesDir off the CWD.
  const adminShellPath = join(resolve(pagesDir), '..', 'private', ADMIN_SHELL);

  app.get('/api/health', (request, response) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      response.json({ status: 'ok', database: 'ok' });
    } catch {
      response.status(503).json({ status: 'error', database: 'error' });
    }
  });

  const auth = createAuthRouter(db, { secureCookie: nodeEnv === 'production' });
  app.use('/api/auth', auth.router);

  const { requireRole, MESSAGES } = createRoleGuards({ resolveSession: auth.resolveSession });

  // Session-dependent entry points stay uncacheable and precede the static placeholder.
  app.get(['/', '/index.html'], (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.redirect(302, auth.resolveSession(request) ? '/dashboard.html' : '/login.html');
  });

  // Read-only account summary; public fields only, deterministic order (SPEC §4).
  // Mounted on GET only: other methods fall through to the standard 404 and leak nothing.
  app.get('/api/admin/users', requireRole(denyJson, 'SUPER_ADMIN'), (request, response) => {
    const users = db.prepare(
      'SELECT username, display_name, role, unit_id, is_active FROM users ORDER BY username',
    ).all();
    response.set('Cache-Control', 'no-store');
    response.json({
      users: users.map((user) => ({
        username: user.username,
        displayName: user.display_name,
        role: user.role,
        unitId: user.unit_id,
        isActive: user.is_active === 1,
      })),
    });
  });

  // Decision 404 keeps the standard status/body but must not be cached (SPEC §3).
  app.post(
    '/api/loans/:loanId/decision',
    requireRole(denyJson, 'STAFF_LAPANGAN', 'SUPERVISOR_SARPRAS'),
    (request, response) => {
      response.set('Cache-Control', 'no-store');
      response.status(404).type('text/plain').send('Not found');
    },
  );

  // Must stay before express.static so the admin shell is never served to a non-admin.
  const adminPage = requireRole((response, status, code) => {
    response.set('Cache-Control', 'no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    if (status === 401) return response.redirect(302, '/login.html');
    // A simple Indonesian page linking back; no admin shell, no data, no inline script.
    return response.status(403).type('text/html')
      .send('<!doctype html><html lang="id"><head><meta charset="utf-8">'
        + '<meta name="viewport" content="width=device-width, initial-scale=1">'
        + '<title>Akses ditolak — CampusAsset</title>'
        + '<link rel="stylesheet" href="/styles.css"></head><body>'
        + '<main class="app-main"><p class="brand">CampusAsset</p><h1>Akses ditolak</h1>'
        + `<p>${MESSAGES[code]}</p>`
        + '<p><a href="/dashboard.html">Kembali ke dashboard</a></p>'
        + '</main></body></html>');
  }, 'SUPER_ADMIN');
  // The shell lives outside pagesDir (../private), so express.static can never reach it through a short name,
  // alternate data stream, trailing suffix or other filesystem alias. Only this guarded route serves it.
  app.use((request, response, next) => {
    // Only GET/HEAD are page requests; other methods fall through to the standard 404.
    const pageMethod = request.method === 'GET' || request.method === 'HEAD';
    if (!pageMethod || !isAdminShellPath(request.path)) return next();
    return adminPage(request, response, (error) => {
      if (error) return next(error);
      response.set('Cache-Control', 'no-store');
      response.set('X-Content-Type-Options', 'nosniff');
      // A fixed path, never derived from the URL; sendFile's callback form never also emits an error.
      return response.sendFile(adminShellPath, { dotfiles: 'deny' }, (sendError) => {
        if (sendError) next(sendError);
      });
    });
  });

  app.use(express.static(pagesDir));

  app.use(notFound);

  // No stack traces or database details in the response or normal logs.
  app.use((error, request, response, next) => {
    console.error(`Request failed: ${error.name}`);
    response.status(500).type('text/plain').send('Internal server error');
  });

  return app;
}