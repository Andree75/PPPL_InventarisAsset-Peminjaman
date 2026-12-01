// Role guards for protected routes and pages. `resolveSession` is injected so the active role is always
// re-read from the database per request (SPEC §2) and cookie/session parsing is never duplicated here.

const MESSAGES = {
  AUTHENTICATION_REQUIRED: 'Silakan login terlebih dahulu.',
  FORBIDDEN: 'Anda tidak memiliki akses ke fitur ini.',
  LAST_SUPER_ADMIN: 'Minimal satu Super Admin harus tersisa.',
  // Same wording as the login route (auth/routes.js), so one contract message describes both.
  UNSUPPORTED_MEDIA_TYPE: 'Content-Type harus application/json.',
};

// JSON envelope matching the US-01 error shape; every protected answer is uncacheable (SPEC §3).
export function denyJson(response, status, code) {
  response.status(status).set('Cache-Control', 'no-store').json({ error: { code, message: MESSAGES[code] } });
}

// `deny` is closed over per mount so /admin.html can answer in HTML instead of JSON.
export function createRoleGuards({ resolveSession }) {
  // Exactly three parameters: Express only treats a 4-parameter function as an error handler.
  const requireAuthentication = (deny = denyJson) => function authenticate(request, response, next) {
    // Server-derived only: a role or unit sent in body/query/header is never consulted.
    const user = resolveSession(request);
    if (!user) return deny(response, 401, 'AUTHENTICATION_REQUIRED');
    request.user = user;
    return next();
  };

  // Same three-parameter rule; `deny` comes first so each mount pins its answer format.
  const requireRole = (deny, ...roles) => function authorize(request, response, next) {
    const user = resolveSession(request);
    if (!user) return deny(response, 401, 'AUTHENTICATION_REQUIRED');
    if (!roles.includes(user.role)) return deny(response, 403, 'FORBIDDEN');
    request.user = user;
    return next();
  };

  return { requireAuthentication, requireRole, MESSAGES };
}