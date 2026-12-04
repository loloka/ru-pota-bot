import express from 'express';
import crypto from 'crypto';
import db from '../../db/database.js';
import {
  setWebSessionUser,
  sanitizeRedirectPath,
  sanitizeRegistrationSource,
  isSameOriginRequest,
  checkRateLimit,
  sendEmailLoginCode,
  verifyEmailLoginCode,
} from '../../services/webAuthService.js';
import { isAdminAuthenticated } from '../middleware/auth.js';

export function createAuthRouter({ telegramClient = null } = {}) {
  const router = express.Router();
  const failedAttempts = new Map();

  // Admin Login Page
  router.get('/login', (req, res) => {
    if (isAdminAuthenticated(req)) {
      return res.redirect('/admin');
    }
    const html = `
      <!DOCTYPE html>
      <html lang="ru">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>RU-POTA Login</title>
        <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet">
      </head>
      <body class="bg-light d-flex align-items-center justify-content-center" style="height: 100vh;">
        <div class="card shadow-sm" style="width: 100%; max-width: 400px;">
          <div class="card-body p-4">
            <h3 class="card-title text-center mb-4">RU-POTA Admin</h3>
            ${req.query.error ? '<div class="alert alert-danger">Неверный пароль или слишком много попыток.</div>' : ''}
            <form action="/login" method="POST">
              <div class="mb-3">
                <label class="form-label">Пароль администратора</label>
                <input type="password" name="password" class="form-control" required autofocus>
              </div>
              <button type="submit" class="btn btn-primary w-100">Войти</button>
            </form>
          </div>
        </div>
      </body>
      </html>
    `;
    return res.send(html);
  });

  router.post('/login', (req, res) => {
    const ip = req.ip || req.connection?.remoteAddress || 'unknown';
    const now = Date.now();
    const attempt = failedAttempts.get(ip) || { count: 0, lastTry: 0 };

    if (attempt.count >= 5 && (now - attempt.lastTry) < 15 * 60 * 1000) {
      return res.redirect('/login?error=ratelimit');
    }
    if (attempt.count >= 5 && (now - attempt.lastTry) >= 15 * 60 * 1000) {
      attempt.count = 0;
    }

    const adminPassword = process.env.ADMIN_PASSWORD || 'qwerty12345';
    const submittedPassword = (req.body && req.body.password) ? String(req.body.password) : '';
    if (submittedPassword && submittedPassword === adminPassword) {
      failedAttempts.delete(ip);
      req.session.authed = true;
      return res.redirect('/admin');
    }

    attempt.count += 1;
    attempt.lastTry = now;
    failedAttempts.set(ip, attempt);
    console.warn(`[Security] Failed admin login from ${ip} (Attempt ${attempt.count}/5)`);
    return res.redirect('/login?error=1');
  });

  router.get('/logout', (req, res) => {
    try {
      const sessUser = req.session && req.session.telegramUser;
      const uid = sessUser && (sessUser.id || sessUser.telegram_id);
      if (uid) {
        db.prepare('UPDATE users SET web_token = NULL WHERE telegram_id = ?').run(uid);
      }
    } catch (_) {}
    req.session = null;
    const redirectTarget = sanitizeRedirectPath(req.query?.redirect, '/');
    return res.redirect(redirectTarget);
  });

  // Telegram Login Widget Authentication Callback
  router.get('/auth/telegram/callback', (req, res) => {
    const redirectPath = sanitizeRedirectPath(req.query?.redirect, '/me');
    try {
      const botToken = process.env.BOT_TOKEN;
      const { hash, redirect: _ignoredRedirect, ...userData } = req.query;
      if (!hash || !userData.auth_date) {
        return res.redirect('/me?error=' + encodeURIComponent('Отсутствуют данные авторизации Telegram'));
      }

      // Check auth_date not older than 24 hours
      const now = Math.floor(Date.now() / 1000);
      if (now - Number(userData.auth_date) > 86400) {
        return res.redirect('/me?error=' + encodeURIComponent('Срок действия сессии Telegram истёк'));
      }

      if (botToken) {
        const dataCheckArr = [];
        for (const key of Object.keys(userData).sort()) {
          if (userData[key] !== undefined && userData[key] !== null) {
            dataCheckArr.push(`${key}=${userData[key]}`);
          }
        }
        const dataCheckString = dataCheckArr.join('\n');
        const secretKey = crypto.createHash('sha256').update(botToken).digest();
        const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

        const hashBuf = Buffer.from(String(hash), 'hex');
        const calcBuf = Buffer.from(calculatedHash, 'hex');
        if (hashBuf.length !== calcBuf.length || !crypto.timingSafeEqual(hashBuf, calcBuf)) {
          console.warn('[Telegram Web Login] ❌ Неверная HMAC-подпись от Telegram Login Widget');
          return res.redirect('/me?error=' + encodeURIComponent('Ошибка проверки подписи Telegram'));
        }
      }

      const tgId = Number(userData.id);
      if (!Number.isFinite(tgId) || tgId <= 0) {
        return res.redirect('/me?error=' + encodeURIComponent('Некорректный Telegram ID'));
      }
      const firstName = String(userData.first_name || '').slice(0, 120);
      const lastName = String(userData.last_name || '').slice(0, 120);
      const username = String(userData.username || '').slice(0, 100);
      const photoUrl = userData.photo_url ? String(userData.photo_url).slice(0, 500) : null;

      let dbUser = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(tgId);
      if (dbUser) {
        db.prepare(`
          UPDATE users 
          SET first_name = COALESCE(?, first_name),
              last_name = COALESCE(?, last_name),
              username = COALESCE(?, username),
              avatar_url = COALESCE(?, avatar_url)
          WHERE telegram_id = ?
        `).run(firstName, lastName, username, photoUrl, tgId);
        dbUser = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(tgId);
      } else {
        db.prepare(`
          INSERT INTO users (telegram_id, callsign, first_name, last_name, username, avatar_url, status, registration_source)
          VALUES (?, ?, ?, ?, ?, ?, 'guest', ?)
        `).run(tgId, username ? username.toUpperCase() : `USER_${tgId}`, firstName, lastName, username, photoUrl, sanitizeRegistrationSource(redirectPath, '/me'));
        dbUser = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(tgId);
      }

      setWebSessionUser(req, dbUser);

      console.log(`\x1b[32m[Telegram Web Login]\x1b[0m 🌐 Успешный вход через Widget: ${dbUser.callsign || tgId} (TG: ${tgId})`);
      const sep = redirectPath.includes('?') ? '&' : '?';
      return res.redirect(`${redirectPath}${sep}success=logged_in`);
    } catch (err) {
      console.error('[Telegram Web Login] Ошибка обработки callback:', err);
      return res.redirect('/me?error=' + encodeURIComponent('Внутренняя ошибка сервера'));
    }
  });

  // Fast 6-Digit Code Login from Bot (/auth/code-login)
  router.post('/auth/code-login', (req, res) => {
    const redirectPath = sanitizeRedirectPath(req.body?.redirect, '/me');
    try {
      if (!isSameOriginRequest(req)) {
        return res.status(403).send('Forbidden');
      }
      const ip = req.ip || 'unknown';
      const limit = checkRateLimit(`tg_code_login:${ip}`, 15, 15 * 60 * 1000);
      if (!limit.allowed) {
        return res.redirect('/me?error=ratelimit');
      }

      const code = (req.body?.code || '').trim();
      if (!/^[0-9]{6}$/.test(code)) {
        return res.redirect('/me?error=invalid_code');
      }
      const now = Date.now();
      const session = db.prepare(`
        SELECT * FROM telegram_login_sessions 
        WHERE code = ? AND status = 'confirmed' AND expires_at > ?
        ORDER BY id DESC LIMIT 1
      `).get(code, now);

      if (!session || !session.telegram_id) {
        return res.redirect('/me?error=invalid_code');
      }

      const dbUser = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(session.telegram_id);
      if (!dbUser) {
        return res.redirect('/me?error=invalid_code');
      }

      db.prepare(`UPDATE telegram_login_sessions SET status = 'used' WHERE id = ?`).run(session.id);
      setWebSessionUser(req, dbUser);

      console.log(`\x1b[32m[Telegram Code Login]\x1b[0m 🌐 Успешный вход по коду ${code}: ${dbUser.callsign} (TG: ${dbUser.telegram_id})`);
      const sep = redirectPath.includes('?') ? '&' : '?';
      return res.redirect(`${redirectPath}${sep}success=logged_in`);
    } catch (err) {
      console.error('[Telegram Code Login] Ошибка входа по коду:', err);
      return res.redirect('/me?error=' + encodeURIComponent('Внутренняя ошибка сервера'));
    }
  });

  // Unified Website Email Auth Endpoints (/auth/email/send-code & /auth/email/verify)
  router.post('/auth/email/send-code', async (req, res) => {
    try {
      if (!isSameOriginRequest(req)) {
        return res.status(403).json({ success: false, error: 'Cross-origin request forbidden' });
      }
      const { callsign, email } = req.body || {};
      const result = await sendEmailLoginCode({ callsign, email, ip: req.ip || 'unknown' });
      if (result.error) {
        return res.status(result.status).json({
          success: false,
          error: result.error,
          ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}),
        });
      }
      return res.json(result.data);
    } catch (err) {
      console.error('[Web Email Auth] Error in /auth/email/send-code:', err.message);
      return res.status(500).json({ success: false, error: 'Внутренняя ошибка сервера' });
    }
  });

  router.post('/auth/email/verify', async (req, res) => {
    try {
      if (!isSameOriginRequest(req)) {
        return res.status(403).json({ success: false, error: 'Cross-origin request forbidden' });
      }
      const { email, code, callsign, source, redirect } = req.body || {};
      const safeRedirect = sanitizeRedirectPath(redirect, '/me');
      const cleanSource = sanitizeRegistrationSource(source || safeRedirect, '/me');

      const result = await verifyEmailLoginCode({
        email,
        code,
        callsign,
        ip: req.ip || 'unknown',
        source: cleanSource,
        sourceType: 'web',
        telegramClient,
      });

      if (result.error) {
        return res.status(result.status).json({ success: false, error: result.error });
      }

      setWebSessionUser(req, result.user);
      return res.json({
        success: true,
        token: result.token,
        redirect: safeRedirect,
        user: {
          id: result.user.telegram_id,
          callsign: result.user.callsign,
          email: result.user.email,
          status: result.user.status,
          auth_type: result.user.auth_type,
        },
      });
    } catch (err) {
      console.error('[Web Email Auth] Error in /auth/email/verify:', err.message);
      return res.status(500).json({ success: false, error: 'Ошибка проверки кода' });
    }
  });

  return router;
}
