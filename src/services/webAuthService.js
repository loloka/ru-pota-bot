import crypto from 'crypto';
import db from '../db/database.js';
import { resendService } from './resendService.js';

export const PURE_CALLSIGN_REGEX = /^[A-Z0-9]{1,3}[0-9][A-Z0-9]{1,5}$/;
export const HAS_LETTER_REGEX = /[A-Z]/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAX_EMAIL_VERIFY_ATTEMPTS = 5;
const rateLimitBuckets = new Map();

/**
 * Escapes HTML special characters to prevent XSS in SSR templates and Telegram HTML messages.
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

/**
 * Safely serializes JSON for embedding inside an inline <script> tag.
 */
export function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Validates and normalizes an external URL so only http/https links are rendered.
 */
export function sanitizeExternalUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates relative redirect path to prevent Open Redirect vulnerabilities.
 */
export function sanitizeRedirectPath(rawPath, fallback = '/me') {
  if (!rawPath || typeof rawPath !== 'string') return fallback;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 256) return fallback;
  if (/[\r\n\0]/.test(trimmed)) return fallback;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  return trimmed;
}

/**
 * Normalizes a registration source label/path for audit & admin Telegram alerts.
 */
export function sanitizeRegistrationSource(rawSource, defaultSource = 'rupota.ru') {
  if (!rawSource || typeof rawSource !== 'string') return defaultSource;
  const clean = rawSource.replace(/[\r\n\0<>]/g, '').trim().slice(0, 120);
  return clean || defaultSource;
}

/**
 * In-memory sliding-window rate limiter for auth & upload actions.
 */
export function checkRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  let timestamps = rateLimitBuckets.get(key);
  if (!timestamps) {
    timestamps = [];
    rateLimitBuckets.set(key, timestamps);
  }
  const cutoff = now - windowMs;
  while (timestamps.length > 0 && timestamps[0] <= cutoff) {
    timestamps.shift();
  }
  if (timestamps.length >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);

  // Periodic map compaction to avoid unbounded memory growth
  if (rateLimitBuckets.size > 5000) {
    for (const [k, arr] of rateLimitBuckets.entries()) {
      if (!arr.length || arr[arr.length - 1] <= cutoff) {
        rateLimitBuckets.delete(k);
      }
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

/**
 * Defense-in-depth same-origin check when Origin header is present on browser POSTs.
 */
export function isSameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    if (!requestHost) return true;
    return originHost === requestHost;
  } catch {
    return false;
  }
}

/**
 * Checks whether a user ID is currently banned in blocked_users.
 */
export function isUserBanned(telegramId) {
  if (!telegramId) return false;
  try {
    const row = db.prepare(`
      SELECT 1 FROM blocked_users 
      WHERE telegram_id = ? AND action = 'banned' 
      LIMIT 1
    `).get(telegramId);
    return Boolean(row);
  } catch {
    return false;
  }
}

/**
 * Resolves fresh session/user state from cookie-session or web_token.
 * Always refreshes status/callsign from SQLite so admin moderation takes effect immediately.
 */
export function resolveWebRequestAuth(req) {
  const sessUser = req.session && req.session.telegramUser ? req.session.telegramUser : null;
  let dbUser = null;

  const sessionId = sessUser ? (sessUser.id || sessUser.telegram_id) : null;
  if (sessionId) {
    try {
      dbUser = db.prepare(`
        SELECT telegram_id, callsign, status, email, auth_type, first_name, last_name, username, avatar_url, notifications_enabled
        FROM users
        WHERE telegram_id = ?
      `).get(sessionId);
    } catch {
      dbUser = null;
    }
  }

  // Fallback to Bearer / x-web-token if no cookie session
  if (!dbUser) {
    const authHeader = req.headers?.authorization || '';
    const webToken = req.headers?.['x-web-token'] ||
      (authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : '');
    if (webToken) {
      try {
        dbUser = db.prepare(`
          SELECT telegram_id, callsign, status, email, auth_type, first_name, last_name, username, avatar_url, notifications_enabled
          FROM users
          WHERE web_token = ?
        `).get(webToken);
      } catch {
        dbUser = null;
      }
    }
  }

  const resolvedId = dbUser?.telegram_id ?? sessionId ?? null;
  const banned = resolvedId ? isUserBanned(resolvedId) : false;

  let user = null;
  if (dbUser && !banned) {
    const isAdminUser = String(dbUser.telegram_id) === String(process.env.ADMIN_ID);
    user = {
      id: dbUser.telegram_id,
      telegram_id: dbUser.telegram_id,
      callsign: dbUser.callsign || '',
      first_name: dbUser.first_name || sessUser?.first_name || '',
      last_name: dbUser.last_name || sessUser?.last_name || '',
      username: dbUser.username || sessUser?.username || '',
      avatar_url: dbUser.avatar_url || sessUser?.avatar_url || null,
      email: dbUser.email || null,
      auth_type: dbUser.auth_type || (dbUser.telegram_id < 0 ? 'web' : 'telegram'),
      status: dbUser.status || 'guest',
      isWeb: dbUser.telegram_id < 0,
      isAdmin: isAdminUser,
    };
  } else if (sessUser && !banned) {
    user = sessUser;
  }

  const isAdmin = Boolean(
    !banned && req.session && (
      req.session.isAdmin ||
      req.session.authed ||
      (user && String(user.id) === String(process.env.ADMIN_ID))
    )
  );
  const isAuthed = Boolean(!banned && (user || (req.session && req.session.authed)));

  return { user, dbUser: banned ? null : dbUser, isAuthed, isAdmin, isBanned: banned };
}

/**
 * Writes unified cookie-session object for a logged-in user.
 */
export function setWebSessionUser(req, dbUser) {
  if (!req.session || !dbUser) return null;
  const isAdmin = String(dbUser.telegram_id) === String(process.env.ADMIN_ID);
  const sessionPayload = {
    id: dbUser.telegram_id,
    telegram_id: dbUser.telegram_id,
    callsign: dbUser.callsign || '',
    first_name: dbUser.first_name || '',
    last_name: dbUser.last_name || '',
    username: dbUser.username || '',
    avatar_url: dbUser.avatar_url || null,
    email: dbUser.email || null,
    auth_type: dbUser.auth_type || (dbUser.telegram_id < 0 ? 'web' : 'telegram'),
    status: dbUser.status || 'guest',
    isWeb: dbUser.telegram_id < 0,
    isAdmin,
  };
  req.session.telegramUser = sessionPayload;
  if (isAdmin) {
    req.session.isAdmin = true;
    req.session.authed = true;
  }
  return sessionPayload;
}

/**
 * Constant-time string comparison for 6-digit verification codes.
 */
function safeCompareCode(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Validates callsign + email and sends 6-digit verification code via Resend.
 */
export async function sendEmailLoginCode({ callsign, email, ip = 'unknown' }) {
  if (!callsign || !email) {
    return { status: 400, error: 'Позывной и email обязательны для заполнения' };
  }

  const ipLimit = checkRateLimit(`email_send_ip:${ip}`, 10, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    return {
      status: 429,
      error: `Слишком много запросов с вашего адреса. Повторите через ${ipLimit.retryAfterSec} сек.`,
      retryAfter: ipLimit.retryAfterSec,
    };
  }

  const cleanCallsign = String(callsign).trim().toUpperCase();
  const cleanEmail = String(email).trim().toLowerCase();

  if (cleanCallsign.includes('/') || cleanCallsign.includes('\\')) {
    return {
      status: 400,
      error: 'Пожалуйста, укажите только основной позывной без дробей (например, R9OGL или RA9ODW, без /P, /M, /1)',
    };
  }

  if (!PURE_CALLSIGN_REGEX.test(cleanCallsign) || !HAS_LETTER_REGEX.test(cleanCallsign)) {
    return {
      status: 400,
      error: 'Некорректный формат позывного (например: R9OGL, RA9ODW, UB3AAA)',
    };
  }

  if (!EMAIL_REGEX.test(cleanEmail) || cleanEmail.length > 160) {
    return { status: 400, error: 'Некорректный формат адреса электронной почты' };
  }

  // 60-second cooldown per email
  const lastRequest = db.prepare(`
    SELECT created_at FROM email_verifications
    WHERE email = ?
    ORDER BY id DESC LIMIT 1
  `).get(cleanEmail);

  if (lastRequest && lastRequest.created_at) {
    const ts = lastRequest.created_at.includes('T') || lastRequest.created_at.endsWith('Z')
      ? new Date(lastRequest.created_at).getTime()
      : new Date(`${lastRequest.created_at}Z`).getTime();
    if (!Number.isNaN(ts)) {
      const elapsedSec = (Date.now() - ts) / 1000;
      if (elapsedSec < 60) {
        const waitSec = Math.ceil(60 - elapsedSec);
        return {
          status: 429,
          error: `Пожалуйста, подождите ${waitSec} сек. перед повторной отправкой кода`,
          retryAfter: waitSec,
        };
      }
    }
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = Date.now() + 10 * 60 * 1000;

  db.prepare(`
    INSERT INTO email_verifications (email, callsign, code, expires_at, attempts)
    VALUES (?, ?, ?, ?, 0)
  `).run(cleanEmail, cleanCallsign, code, expiresAt);

  const sendResult = await resendService.sendVerificationCode({
    email: cleanEmail,
    callsign: cleanCallsign,
    code,
  });

  if (!sendResult.success) {
    return {
      status: 500,
      error: sendResult.error || 'Не удалось отправить письмо с кодом. Проверьте адрес или повторите позже.',
    };
  }

  return {
    status: 200,
    data: {
      success: true,
      message: 'Проверочный код отправлен на вашу почту',
      email: cleanEmail,
      callsign: cleanCallsign,
      expiresInSeconds: 600,
    },
  };
}

/**
 * Verifies 6-digit Email code with brute-force protection, creates/updates user,
 * sends admin Telegram notification with registration source, and returns user + web_token.
 */
export async function verifyEmailLoginCode({
  email,
  code,
  callsign,
  ip = 'unknown',
  source = 'RU-POTA Hub (rupota.ru/app)',
  sourceType = 'tma',
  telegramClient = null,
}) {
  if (!email || !code) {
    return { status: 400, error: 'Email и проверочный код обязательны' };
  }

  const ipLimit = checkRateLimit(`email_verify_ip:${ip}`, 20, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    return {
      status: 429,
      error: `Слишком много попыток входа. Повторите через ${ipLimit.retryAfterSec} сек.`,
    };
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const cleanCode = String(code).trim();
  const cleanCallsign = callsign ? String(callsign).trim().toUpperCase() : null;

  if (cleanCallsign && (cleanCallsign.includes('/') || cleanCallsign.includes('\\'))) {
    return { status: 400, error: 'Пожалуйста, укажите только основной позывной без дробей' };
  }

  const now = Date.now();
  const latest = db.prepare(`
    SELECT * FROM email_verifications
    WHERE email = ? AND expires_at > ?
    ORDER BY id DESC LIMIT 1
  `).get(cleanEmail, now);

  if (!latest) {
    return { status: 400, error: 'Неверный или истекший проверочный код' };
  }

  if ((latest.attempts || 0) >= MAX_EMAIL_VERIFY_ATTEMPTS) {
    db.prepare('DELETE FROM email_verifications WHERE email = ?').run(cleanEmail);
    return { status: 429, error: 'Превышено число попыток ввода кода. Запросите новый код.' };
  }

  if (!safeCompareCode(latest.code, cleanCode)) {
    const nextAttempts = (latest.attempts || 0) + 1;
    if (nextAttempts >= MAX_EMAIL_VERIFY_ATTEMPTS) {
      db.prepare('DELETE FROM email_verifications WHERE email = ?').run(cleanEmail);
      return { status: 429, error: 'Неверный код. Превышено число попыток — запросите новый код.' };
    }
    db.prepare('UPDATE email_verifications SET attempts = ? WHERE id = ?').run(nextAttempts, latest.id);
    return { status: 400, error: 'Неверный или истекший проверочный код' };
  }

  // Code matched — consume all verification records for this email
  db.prepare('DELETE FROM email_verifications WHERE email = ?').run(cleanEmail);

  const targetCallsign = (cleanCallsign || latest.callsign || '').toUpperCase();
  if (!PURE_CALLSIGN_REGEX.test(targetCallsign) || !HAS_LETTER_REGEX.test(targetCallsign)) {
    return { status: 400, error: 'Некорректный позывной' };
  }

  const webToken = crypto.randomBytes(32).toString('hex');
  const cleanSource = sanitizeRegistrationSource(source, 'RU-POTA Hub (rupota.ru/app)');

  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);

  if (user) {
    if (isUserBanned(user.telegram_id)) {
      return { status: 403, error: 'Аккаунт заблокирован администратором сообщества' };
    }

    db.prepare('UPDATE users SET web_token = ? WHERE telegram_id = ?').run(webToken, user.telegram_id);
    user = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(user.telegram_id);
    console.log(`\x1b[32m[Web Auth]\x1b[0m 🌐 Успешный вход пользователя по Email: ${user.callsign} (${cleanEmail}), ID: ${user.telegram_id}`);

    if (telegramClient && user.telegram_id > 0) {
      const loginPlace = sourceType === 'web'
        ? `сайт rupota.ru (${escapeHtml(cleanSource)})`
        : 'личный кабинет RU-POTA Hub (pota.r9o.ru/app)';
      telegramClient.sendMessage(
        user.telegram_id,
        `🌐 <b>Вход через ${loginPlace}</b>\n\n` +
        `Пользователь с позывным <b>${escapeHtml(user.callsign)}</b> успешно вошёл по привязанной почте <code>${escapeHtml(cleanEmail)}</code>.\n` +
        `Если это были не вы, обратитесь к администратору сообщества. 73! 🌲📡`,
        { parse_mode: 'HTML' }
      ).catch((tgNotifyErr) => {
        console.warn('[Web Auth] Failed to send Telegram DM alert:', tgNotifyErr.message);
      });
    }
  } else {
    // Atomic negative ID allocation for standalone web user
    const createWebUserTx = db.transaction(() => {
      const minIdRow = db.prepare('SELECT MIN(telegram_id) as min_id FROM users').get();
      let nextId = -1000000001;
      if (minIdRow && minIdRow.min_id && minIdRow.min_id < 0) {
        nextId = minIdRow.min_id - 1;
      }
      db.prepare(`
        INSERT INTO users (telegram_id, callsign, status, email, auth_type, web_token, registration_source)
        VALUES (?, ?, 'pending', ?, 'web', ?, ?)
      `).run(nextId, targetCallsign, cleanEmail, webToken, cleanSource);
      return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(nextId);
    });

    user = createWebUserTx();
    console.log(`\x1b[32m[Web Auth]\x1b[0m 🌐 Зарегистрирован новый веб-пользователь: ${targetCallsign} (${cleanEmail}), ID: ${user.telegram_id}, source: ${cleanSource}`);

    const adminId = process.env.ADMIN_ID;
    if (telegramClient && adminId) {
      const headerLine = sourceType === 'web'
        ? `🌐 <b>Новая регистрация через сайт rupota.ru (${escapeHtml(cleanSource)})!</b>`
        : `🌐 <b>Новая регистрация через RU-POTA Hub (rupota.ru/app)!</b>`;

      telegramClient.sendMessage(
        adminId,
        `${headerLine}\n\n` +
        `📡 Позывной: <b>${escapeHtml(targetCallsign)}</b>\n` +
        `✉️ Email: <code>${escapeHtml(cleanEmail)}</code>\n` +
        `📍 Источник: <code>${escapeHtml(cleanSource)}</code>\n` +
        `🆔 Web ID: <code>${user.telegram_id}</code>\n` +
        `⏳ Статус: <b>Ожидает модерации</b>\n\n` +
        `👉 Проверьте позывной оператора:`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '✅ Одобрить', callback_data: `admin_appr:${user.telegram_id}` },
                { text: '❌ Отклонить', callback_data: `admin_rej:${user.telegram_id}` }
              ],
              [
                { text: '🔍 Проверить на QRZ.ru', url: `https://www.qrz.ru/db/${encodeURIComponent(targetCallsign)}` }
              ]
            ]
          }
        }
      ).catch((adminErr) => {
        console.warn('[Web Auth] Failed to notify admin about new web user:', adminErr.message);
      });
    }
  }

  return {
    status: 200,
    user,
    token: webToken,
  };
}
