import { resolveWebRequestAuth, isSameOriginRequest } from '../../services/webAuthService.js';

/**
 * Checks if the current request belongs to an authenticated admin
 * via cookie-session (`authed` / `isAdmin`) or Telegram `ADMIN_ID`.
 */
export function isAdminAuthenticated(req) {
  if (req.session && req.session.authed) {
    return true;
  }
  const { isAdmin } = resolveWebRequestAuth(req);
  return Boolean(isAdmin);
}

/**
 * Express middleware protecting /admin and /api/admin/* routes.
 * Also enforces same-origin on mutating browser requests when Origin header is present.
 */
export function requireAuth(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Cross-origin request forbidden' });
    }
  }
  if (isAdminAuthenticated(req)) {
    return next();
  }
  if (req.xhr || req.path.startsWith('/api') || req.method === 'POST') {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  return res.redirect('/login');
}
