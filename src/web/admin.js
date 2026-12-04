import express from 'express';
import compression from 'compression';
import cookieSession from 'cookie-session';
import crypto from 'crypto';
import db from '../db/database.js';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createTmaRouter, getPotaParksStats } from './tmaApi.js';
import { createParkPageRouter } from './routes/parkPage.js';
import {
  getModerationQueue,
  moderateCommunityNote,
  moderateParkPhoto,
} from '../services/parkCommunityService.js';
import { renderPublicMapHtml } from './publicMap.js';
import { renderDonateHtml } from './donatePage.js';
import { renderContactsHtml } from './contactsPage.js';
import { renderHubHtml } from './hubPage.js';
import { renderPlaceholderHtml } from './placeholderPage.js';
import { renderMeHtml } from './mePage.js';
import {
  resolveWebRequestAuth,
  setWebSessionUser,
  sanitizeRedirectPath,
  sanitizeRegistrationSource,
  isSameOriginRequest,
  checkRateLimit,
  sendEmailLoginCode,
  verifyEmailLoginCode,
  escapeHtml,
} from '../services/webAuthService.js';
import { NEW_REGIONS_BORDERS } from '../webapp/src/data/newRegionsBorders.js';
import { NEW_RDA_DISTRICTS } from '../webapp/src/data/newRdaDistricts.js';
import { WELCOME_PINNED_POST } from '../bot/texts/welcomePost.js';
import { pinManager } from '../services/pinManager.js';
import { getOoptList, getOoptStats, getRegionalPotaStats, syncOoptRegistry, syncPotaParksWithApi, getUnmatchedPotaParks, exportUnmatchedPotaCsv, exportElJefePotaCsv, exportPlaceholderLinksCsv, getOoptMapPoints, markOoptAsSubmitted, unmarkOoptAsSubmitted, resetOoptQueue, updateOoptUrl, importOoptUrlsFromCsv, ensureOoptRegistryPopulated, unlinkOoptFromPota, linkOoptToPota, getMatchDiagnostics, getOoptBoundary, getBatchParkBoundaries, markBoundariesForRefresh, getBoundaryHarvesterStatus, runBoundaryHarvesterStep } from '../services/ooptService.js';
import {
  auditPotaLinks,
  checkUrlOnline,
  formatSingleReplacement,
  formatBatchWikipediaReplacements,
  formatEmptyLinksReport,
  formatFullManuReport
} from '../services/potaAuditService.js';
import { checkAllServices, checkServiceById, setTelegramClient } from '../services/serviceHealth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

// Console log ring buffer for Live Console
const MAX_LOGS = 200;
export const logBuffer = [];
const originalLog = console.log;
const originalWarn = console.warn;
const originalError = console.error;

function captureLog(type, args) {
  try {
    const msg = args.map(a => {
      if (typeof a === 'object') {
        try { return JSON.stringify(a); }
        catch (e) { return '[Object]'; }
      }
      return String(a);
    }).join(' ');
    const cleanMsg = msg.replace(/\x1b\[[0-9;]*m/g, '');
    logBuffer.push({ timestamp: new Date().toISOString(), type, message: cleanMsg });
    if (logBuffer.length > MAX_LOGS) logBuffer.shift();
  } catch (err) {
    // ignore
  }
}

console.log = (...args) => { captureLog('log', args); originalLog.apply(console, args); };
console.warn = (...args) => { captureLog('warn', args); originalWarn.apply(console, args); };
console.error = (...args) => { captureLog('error', args); originalError.apply(console, args); };

export function getAutonomyStats(database = db) {
  let stats = {
    totalOopt: 11354,
    withCoords: 11244,
    coordsPercent: '99.1',
    potaParks: 10391,
    potaBoundaries: 10485,
    boundariesPercent: '100.0'
  };
  try {
    const ooptTot = database.prepare('SELECT count(*) as c FROM oopt_registry').get()?.c || 0;
    const ooptCoords = database.prepare('SELECT count(*) as c FROM oopt_registry WHERE lat IS NOT NULL AND lon IS NOT NULL AND lat != 0').get()?.c || 0;
    const potaParksCnt = database.prepare('SELECT count(*) as c FROM oopt_registry WHERE pota_ref IS NOT NULL').get()?.c || 0;
    const potaBoundsCnt = database.prepare('SELECT count(*) as c FROM oopt_boundaries WHERE geometry IS NOT NULL').get()?.c || 0;
    stats = {
      totalOopt: ooptTot,
      withCoords: ooptCoords,
      coordsPercent: ooptTot > 0 ? ((ooptCoords / ooptTot) * 100).toFixed(1) : '99.1',
      potaParks: potaParksCnt,
      potaBoundaries: potaBoundsCnt,
      boundariesPercent: potaParksCnt > 0 ? Math.min(100, (potaBoundsCnt / potaParksCnt) * 100).toFixed(1) : '100.0'
    };
  } catch (e) {}
  return stats;
}

export const startAdminServer = (telegramClient) => {
  if (telegramClient) {
    setTelegramClient(telegramClient);
  }
  const app = express();
  app.set('trust proxy', 1);
  const PORT = process.env.PORT || 3000;

  // Gzip compression for all API responses and static assets (reduces transfer sizes by up to 90%)
  app.use(compression({
    threshold: 1024,
  }));

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Session configuration using cookie-session (survives server restarts)
  app.use(cookieSession({
    name: 'session',
    keys: [process.env.SESSION_SECRET || 'rupota_admin_secret_key'],
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    httpOnly: true,
    sameSite: 'lax',
  }));

  // Telegram Mini App static distribution (SPA)
  const webappDist = path.resolve(__dirname, '../../dist/webapp');
  app.use('/app', express.static(webappDist, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      } else {
        // Hashed Vite assets (JS, CSS, images) can be safely cached long-term
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
  }));
  app.get(/^\/app(\/.*)?$/, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(webappDist, 'index.html'));
  });

  // Static assets (logos, SBP QR code, banners)
  const assetsDir = path.resolve(__dirname, '../../assets');
  app.use('/assets', express.static(assetsDir, {
    maxAge: 86400000 // 1 day
  }));

  // Public RU-POTA Handbook & Quick Guide (HTML & PDF)
  const docsDir = path.resolve(__dirname, '../../docs');
  app.get(['/guide', '/memo', '/pamyatka', '/guide.html', '/memo.html', '/pamyatka.html', '/pamjatka'], (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(docsDir, 'RU-POTA_Quick_Guide.html'));
  });

  app.get(['/guide.pdf', '/memo.pdf', '/pamyatka.pdf', '/RU-POTA_Quick_Guide.pdf', '/pamjatka.pdf'], (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="RU-POTA_Quick_Guide.pdf"');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(docsDir, 'RU-POTA_Quick_Guide.pdf'));
  });

  // Gentle background warm-up of Telegram user profiles for existing users
  setTimeout(async () => {
    try {
      if (!telegramClient || typeof telegramClient.getChat !== 'function') return;
      const unpopulated = db.prepare('SELECT telegram_id FROM users WHERE telegram_id > 0 AND (first_name IS NULL AND username IS NULL) LIMIT 25').all();
      for (const u of unpopulated) {
        try {
          let userObj = null;
          try {
            const chat = await telegramClient.getChat(u.telegram_id);
            if (chat) userObj = chat;
          } catch (chatErr) {
            const mainChatId = process.env.MAIN_CHAT_ID;
            if (mainChatId && typeof telegramClient.getChatMember === 'function') {
              try {
                const member = await telegramClient.getChatMember(mainChatId, u.telegram_id);
                if (member && member.user) userObj = member.user;
              } catch (mErr) {}
            }
          }
          if (userObj) {
            db.prepare(`
              UPDATE users 
              SET first_name = COALESCE(?, first_name),
                  last_name = COALESCE(?, last_name),
                  username = COALESCE(?, username)
              WHERE telegram_id = ?
            `).run(userObj.first_name || null, userObj.last_name || null, userObj.username || null, u.telegram_id);
          }
        } catch (e) {}
        await new Promise(r => setTimeout(r, 1000));
      }
    } catch (e) {}
  }, 15000);

  // Telegram Mini App REST API
  app.use('/api/tma', createTmaRouter(telegramClient));


  const failedAttempts = new Map();

  // Authentication Middleware
  const requireAuth = (req, res, next) => {
    if (req.session && req.session.authed) {
      return next();
    }
    if (req.xhr || req.path.startsWith('/api') || req.method === 'POST') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    res.redirect('/login');
  };

  // Login Page
  app.get('/login', (req, res) => {
    if (req.session && req.session.authed) {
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
    res.send(html);
  });

  app.post('/login', (req, res) => {
    const ip = req.ip || req.connection.remoteAddress;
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
    res.redirect('/login?error=1');
  });

  app.get('/logout', (req, res) => {
    try {
      const sessUser = req.session && req.session.telegramUser;
      const uid = sessUser && (sessUser.id || sessUser.telegram_id);
      if (uid) {
        db.prepare('UPDATE users SET web_token = NULL WHERE telegram_id = ?').run(uid);
      }
    } catch (_) {}
    req.session = null;
    const redirectTarget = sanitizeRedirectPath(req.query?.redirect, '/');
    res.redirect(redirectTarget);
  });

  // API for logs (SSE or polling)
  app.get('/api/logs', requireAuth, (req, res) => {
    res.json(logBuffer);
  });

  const userCache = new Map();

  app.get('/api/user-info/:id', requireAuth, async (req, res) => {
    const id = req.params.id;
    const numId = Number(id);
    if (numId < 0) {
      try {
        const dbUser = db.prepare('SELECT email, auth_type, callsign FROM users WHERE telegram_id = ?').get(numId);
        return res.json({
          first_name: dbUser?.callsign || 'Web User',
          last_name: '',
          username: dbUser?.email || '',
          avatar: null,
          isWeb: true
        });
      } catch (e) {
        return res.json({ first_name: 'Web User', last_name: '', username: '', avatar: null, isWeb: true });
      }
    }

    if (userCache.has(id)) {
      return res.json(userCache.get(id));
    }

    // 1. Check if SQLite already has profile info stored
    try {
      const dbUser = db.prepare('SELECT first_name, last_name, username, avatar_url FROM users WHERE telegram_id = ?').get(numId);
      if (dbUser && (dbUser.first_name || dbUser.last_name || dbUser.username)) {
        const info = {
          first_name: dbUser.first_name || '',
          last_name: dbUser.last_name || '',
          username: dbUser.username || '',
          avatar: dbUser.avatar_url || null
        };
        userCache.set(id, info);
        return res.json(info);
      }
    } catch (dbErr) {}

    // 2. Fetch from Telegram Bot API with 3s timeout
    try {
      const getChatTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error('getChat Timeout (3s)')), 3000));
      let userObj = null;
      try {
        const chat = await Promise.race([
          telegramClient.getChat(id),
          getChatTimeout
        ]);
        if (chat) userObj = chat;
      } catch (chatErr) {
        // Fallback: If direct chat not found, lookup member in main community chat
        const mainChatId = process.env.MAIN_CHAT_ID;
        if (mainChatId) {
          try {
            const memberTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error('member Timeout (2s)')), 2000));
            const member = await Promise.race([
              telegramClient.getChatMember(mainChatId, numId),
              memberTimeout
            ]);
            if (member && member.user) {
              userObj = member.user;
            }
          } catch (memErr) {}
        }
      }

      if (!userObj) {
        throw new Error('Chat and member lookup not found');
      }

      let avatarUrl = null;
      try {
        const photoTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error('photo Timeout (2s)')), 2000));
        const photos = await Promise.race([
          telegramClient.getUserProfilePhotos(id, 0, 1),
          photoTimeout
        ]);
        if (photos && photos.total_count > 0) {
          const fileId = photos.photos[0][0].file_id;
          const link = await telegramClient.getFileLink(fileId);
          avatarUrl = link.toString();
        }
      } catch (e) {
        // Avatar fetch error is non-fatal
      }

      const info = {
        first_name: userObj.first_name || '',
        last_name: userObj.last_name || '',
        username: userObj.username || '',
        avatar: avatarUrl
      };

      // Persist to SQLite so future visits need 0 API calls
      try {
        db.prepare(`
          UPDATE users 
          SET first_name = COALESCE(?, first_name),
              last_name = COALESCE(?, last_name),
              username = COALESCE(?, username),
              avatar_url = COALESCE(?, avatar_url)
          WHERE telegram_id = ?
        `).run(info.first_name || null, info.last_name || null, info.username || null, info.avatar || null, numId);
      } catch (e) {}

      userCache.set(id, info);
      res.json(info);
    } catch (e) {
      console.warn(`[Web Admin] Could not fetch Telegram info for ${id}: ${e.message}`);
      let fallbackInfo = { first_name: '', last_name: '', username: '', avatar: null, error: true };
      try {
        const row = db.prepare('SELECT first_name, last_name, username, avatar_url FROM users WHERE telegram_id = ?').get(numId);
        if (row && (row.first_name || row.last_name || row.username)) {
          fallbackInfo = {
            first_name: row.first_name || '',
            last_name: row.last_name || '',
            username: row.username || '',
            avatar: row.avatar_url || null
          };
        }
      } catch (err) {}
      userCache.set(id, fallbackInfo);
      res.json(fallbackInfo);
    }
  });

  // Central RU-POTA Hub Portal (rupota.ru/)
  app.get('/', (req, res) => {
    // Backward compatibility: If map specific query parameters are provided, redirect cleanly to /map
    const hasMapParams = Boolean(
      req.query.ref || req.query.lat || req.query.lng || req.query.lon || req.query.zoom || req.query.oopt
    );
    if (hasMapParams) {
      const qs = new URLSearchParams(req.query).toString();
      return res.redirect(302, `/map${qs ? '?' + qs : ''}`);
    }

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    // Live cluster & registry statistics
    let stats = {
      potaParksCount: 8766,
      ooptCount: 11348,
      activeSpotsCount: 0,
      regionsCount: 89
    };
    try {
      const potaStats = typeof getPotaParksStats === 'function' ? getPotaParksStats() : null;
      if (potaStats && potaStats.ruCount > 0) {
        stats.potaParksCount = potaStats.ruCount;
      } else {
        const potaRow = db.prepare('SELECT count(*) as c FROM oopt_registry WHERE pota_ref IS NOT NULL').get();
        if (potaRow && potaRow.c) stats.potaParksCount = potaRow.c;
      }
      const ooptRow = db.prepare('SELECT count(*) as c FROM oopt_registry').get();
      const spotsRow = db.prepare("SELECT count(*) as c FROM spots WHERE created_at > datetime('now', '-2 hours')").get();
      if (ooptRow && ooptRow.c) stats.ooptCount = ooptRow.c;
      if (spotsRow && spotsRow.c) stats.activeSpotsCount = spotsRow.c;
    } catch (e) {
      // safe fallback
    }

    const user = req.session && req.session.telegramUser ? req.session.telegramUser : null;
    const isAuthed = Boolean(user || (req.session && req.session.authed));
    const isAdmin = Boolean(
      req.session && (req.session.isAdmin || (user && String(user.id) === String(process.env.ADMIN_ID)) || req.session.authed)
    );

    res.send(renderHubHtml({ user, isAuthed, isAdmin, stats }));
  });

  // Dedicated Public Interactive Map Route
  app.get('/map', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const user = req.session && req.session.telegramUser ? req.session.telegramUser : null;
    const isAuthed = Boolean(user || (req.session && req.session.authed));
    const isAdmin = Boolean(
      req.session && (req.session.isAdmin || (user && String(user.id) === String(process.env.ADMIN_ID)) || req.session.authed)
    );
    res.send(renderPublicMapHtml({ isAuthed, isAdmin, user }));
  });

  // 📻 Live Spots Section (/spots) -> redirect to full-featured Mini App Cluster tab!
  app.get('/spots', (req, res) => {
    return res.redirect(302, '/app/?tab=cluster');
  });

  // 📅 Activation Schedule Section (/schedule) - 40% WIP (Rule 2/3 placeholder)
  app.get('/schedule', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const user = req.session && req.session.telegramUser ? req.session.telegramUser : null;
    const isAuthed = Boolean(user || (req.session && req.session.authed));
    const isAdmin = Boolean(
      req.session && (req.session.isAdmin || (user && String(user.id) === String(process.env.ADMIN_ID)) || req.session.authed)
    );
    res.send(renderPlaceholderHtml({
      title: 'Анонсы полевых выездов',
      icon: 'bi-calendar-event-fill',
      badge: 'Этап 2',
      percent: 40,
      description: 'Календарь запланированных радиоэкспедиций и выездов операторов RU-POTA с возможностью заявить свой выезд.',
      features: [
        'Синхронизация с POTA Schedules и публикация из Telegram бота',
        'Карта запланированных экспедиций на ближайшие выходные',
        'Подписка на персональные алерты перед началом активации',
        'Учёт погодных условий и состояния полевых дорог'
      ],
      user,
      isAuthed,
      isAdmin
    }));
  });

  // 📋 Reference Parks Registry Section (/parks) - 55% WIP («Народная база»)
  app.get('/parks', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const user = req.session && req.session.telegramUser ? req.session.telegramUser : null;
    const isAuthed = Boolean(user || (req.session && req.session.authed));
    const isAdmin = Boolean(
      req.session && (req.session.isAdmin || (user && String(user.id) === String(process.env.ADMIN_ID)) || req.session.authed)
    );
    res.send(renderPlaceholderHtml({
      title: 'Список парков RU-POTA',
      icon: 'bi-card-list',
      badge: 'Этап 2',
      percent: 55,
      description: 'Полный каталог всех 8 766 парков дипломной программы в России с поиском, фильтрами по субъектам РФ, экспортом в CSV/KML и карточками «Народной базы».',
      features: [
        '«Народная база» отзывов: подъезд, дороги, сотовая связь, стоянка, фото',
        'Фильтрация по статусам: активирован / ни разу не активирован (New One)',
        'Поиск по номеру референции, названию ООПТ и району RDA',
        'Экспорт списка для навигаторов (GPX, KML, CSV) и работа оффлайн'
      ],
      user,
      isAuthed,
      isAdmin
    }));
  });

  // 💬 Community Chat Link (/chat)
  app.get('/chat', (req, res) => {
    res.redirect(302, 'https://t.me/POTA_RU');
  });

  // 👤 User Account & Unified Login (/me)
  app.get('/me', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const { user, isAuthed, isAdmin } = resolveWebRequestAuth(req);
    const redirectPath = sanitizeRedirectPath(req.query?.redirect, '/me');
    const errorCode = req.query?.error ? String(req.query.error) : '';
    const successCode = req.query?.success ? String(req.query.success) : '';
    const errorMessages = {
      invalid_code: 'Неверный или истекший 6-значный код. Запросите новый код командой /login в боте.',
      ratelimit: 'Слишком много попыток входа. Подождите несколько минут.',
      banned: 'Ваш аккаунт заблокирован администратором сообщества.',
    };
    const successMessages = {
      logged_in: 'Вы успешно вошли в личный кабинет!',
    };
    res.send(renderMeHtml({
      user,
      isAuthed,
      isAdmin,
      redirectPath,
      errorMessage: errorMessages[errorCode] || errorCode,
      successMessage: successMessages[successCode] || '',
    }));
  });

  // Telegram Login Widget Authentication Callback
  app.get('/auth/telegram/callback', (req, res) => {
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
      res.redirect(`${redirectPath}${sep}success=logged_in`);
    } catch (err) {
      console.error('[Telegram Web Login] Ошибка обработки callback:', err);
      res.redirect('/me?error=' + encodeURIComponent('Внутренняя ошибка сервера'));
    }
  });

  // Fast 6-Digit Code Login from Bot (/auth/code-login)
  app.post('/auth/code-login', (req, res) => {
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
      res.redirect(`${redirectPath}${sep}success=logged_in`);
    } catch (err) {
      console.error('[Telegram Code Login] Ошибка входа по коду:', err);
      res.redirect('/me?error=' + encodeURIComponent('Внутренняя ошибка сервера'));
    }
  });

  // Unified Website Email Auth Endpoints (/auth/email/send-code & /auth/email/verify)
  app.post('/auth/email/send-code', async (req, res) => {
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

  app.post('/auth/email/verify', async (req, res) => {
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

  // Dedicated Support & Donate Page
  app.get('/donate', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    let approvedDonations = [];
    try {
      approvedDonations = db.prepare("SELECT * FROM donations WHERE status = 'approved' ORDER BY id DESC").all();
    } catch (e) {
      console.warn('[Web Donate] Error fetching approved donations:', e.message);
    }
    const user = req.session && req.session.telegramUser ? req.session.telegramUser : null;
    const isAuthed = Boolean(user || (req.session && req.session.authed));
    const isAdmin = Boolean(
      req.session && (req.session.isAdmin || (user && String(user.id) === String(process.env.ADMIN_ID)) || req.session.authed)
    );
    res.send(renderDonateHtml({ isAuthed, isAdmin, user, approvedDonations }));
  });

  // Public submission endpoint for donations & messages to Wall of Appreciation
  app.post('/api/donate/submit', (req, res) => {
    try {
      const { name, role, tier_title, amount, message, is_anonymous } = req.body || {};
      const cleanName = (name || '').trim();
      if (!cleanName) {
        return res.status(400).json({ ok: false, error: 'Пожалуйста, укажите ваш позывной или имя' });
      }

      const cleanRole = ['activator', 'hunter', 'friend'].includes(role) ? role : 'activator';
      const cleanAmount = Math.max(0, parseInt(amount, 10) || 0);
      const cleanTier = (tier_title || '').slice(0, 100);
      const cleanMessage = (message || '').slice(0, 500).trim();
      const isAnon = is_anonymous ? 1 : 0;

      let cleanCallsign = null;
      if (/^[A-Z0-9\/]{3,10}$/i.test(cleanName)) {
        cleanCallsign = cleanName.toUpperCase();
      }

      const stmt = db.prepare(`
        INSERT INTO donations (name, callsign, role, amount, tier_title, message, is_anonymous, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
      `);
      stmt.run(cleanName, cleanCallsign, cleanRole, cleanAmount, cleanTier, cleanMessage, isAnon);

      console.log(`[Web Donate] ☕ Новая запись на Стену признания от "${cleanName}" (${cleanRole}, ${cleanAmount} ₽, "${cleanTier}")`);
      return res.json({
        ok: true,
        message: 'Спасибо огромное за поддержку! Ваше сообщение отправлено на модерацию и скоро появится на Стене признания 🤝 73 & 44!'
      });
    } catch (err) {
      console.error('[Web Donate] Ошибка при сохранении доната:', err);
      return res.status(500).json({ ok: false, error: 'Внутренняя ошибка сервера при сохранении' });
    }
  });

  // Dedicated Contacts Page
  app.get('/contacts', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const user = req.session && req.session.telegramUser ? req.session.telegramUser : null;
    const isAuthed = Boolean(user || (req.session && req.session.authed));
    const isAdmin = Boolean(
      req.session && (req.session.isAdmin || (user && String(user.id) === String(process.env.ADMIN_ID)) || req.session.authed)
    );
    res.send(renderContactsHtml({ isAuthed, isAdmin, user }));
  });

  // New RDA Overlay Layer Data Endpoint (Borders + Centroid Badges)
  app.get('/api/map/new-rda', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({ borders: NEW_REGIONS_BORDERS, districts: NEW_RDA_DISTRICTS });
  });

  // Admin Dashboard (requires coordinator/admin authentication)
  app.get('/admin', requireAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    // 1. Users
    const usersStmt = db.prepare("SELECT telegram_id, callsign, status, email, auth_type, first_name, last_name, username, avatar_url, created_at FROM users ORDER BY created_at DESC");
    const allUsers = usersStmt.all();
    const pending = allUsers.filter(u => u.status === 'pending');
    const approved = allUsers.filter(u => u.status === 'approved');
    const rejected = allUsers.filter(u => u.status === 'rejected');

    // 2. Spots & Muted Broadcast Callsigns
    const spotsStmt = db.prepare("SELECT id, callsign, reference, frequency, mode, comment, source, ip_address, created_at, msg_id FROM spots WHERE source != 'cluster_throttled' ORDER BY created_at DESC LIMIT 100");
    const latestSpots = spotsStmt.all();

    let dbMuted = [];
    try {
      dbMuted = db.prepare('SELECT id, callsign, reason, created_at FROM muted_broadcast_callsigns ORDER BY id DESC').all();
    } catch (e) {}
    const envMuted = (process.env.IGNORED_BROADCAST_CALLSIGNS !== undefined ? process.env.IGNORED_BROADCAST_CALLSIGNS : 'RI1FJZ')
      .split(',').map(c => c.trim().toUpperCase()).filter(Boolean);

    // 3. RU-POTA Shield Blocked Users & Incidents (Active vs Archive)
    const blockedStmt = db.prepare("SELECT id, telegram_id, first_name, last_name, username, reason, details, action, is_read, is_archived, created_at FROM blocked_users WHERE is_archived = 0 ORDER BY created_at DESC LIMIT 100");
    const latestBlocked = blockedStmt.all();

    const archivedStmt = db.prepare("SELECT id, telegram_id, first_name, last_name, username, reason, details, action, is_read, is_archived, created_at FROM blocked_users WHERE is_archived = 1 ORDER BY created_at DESC LIMIT 20");
    const archivedBlocked = archivedStmt.all();

    const totalBlocked = db.prepare("SELECT count(*) as count FROM blocked_users").get().count;
    const unreadBlockedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE is_read = 0 AND is_archived = 0").get().count;
    const bannedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE action = 'banned' AND is_archived = 0").get().count;
    const kickedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE action = 'kicked' AND is_archived = 0").get().count;
    const warnedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE action = 'warned' AND is_archived = 0").get().count;

    // 4. POTA Links Audit stats for sidebar badge
    let auditStats = { wikipedia: 10, empty: 16, insecure_http: 36 };
    try {
      const audit = auditPotaLinks();
      if (audit && audit.stats) {
        auditStats = audit.stats;
      }
    } catch (e) {}

    // 5. Donations & Wall of Appreciation stats
    let allDonations = [];
    try {
      allDonations = db.prepare("SELECT * FROM donations ORDER BY id DESC").all();
    } catch (e) {}
    const pendingDonations = allDonations.filter(d => d.status === 'pending');
    const pendingDonationsCount = pendingDonations.length;
    const approvedDonationsCount = allDonations.filter(d => d.status === 'approved').length;
    const totalDonationsSum = allDonations
      .filter(d => d.status === 'approved')
      .reduce((sum, d) => sum + (d.amount || 0), 0);

    // 6. Local Database Autonomy Stats
    const autonomyStats = getAutonomyStats(db);

    const escapeHtmlServer = (str) => {
      if (!str) return '';
      return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    };

    const generateUserRow = (u) => {
      const isWeb = u.telegram_id < 0 || u.auth_type === 'web';
      const authBadge = isWeb 
        ? '<span class="badge bg-info text-dark ms-1" style="font-size: 0.75rem;"><i class="bi bi-globe"></i> Web</span>'
        : '<span class="badge bg-primary ms-1" style="font-size: 0.75rem;"><i class="bi bi-telegram"></i> TG</span>';
      const qrzLink = u.callsign 
        ? `<a href="https://www.qrz.ru/db/${encodeURIComponent(u.callsign)}" target="_blank" rel="noopener noreferrer" class="badge bg-light text-secondary border text-decoration-none ms-1" title="Проверить позывной в базе QRZ.ru" style="font-size: 0.7rem;"><i class="bi bi-box-arrow-up-right"></i> qrz.ru</a>`
        : '';
      const emailDisplay = u.email ? `<div class="small text-muted"><i class="bi bi-envelope"></i> ${escapeHtmlServer(u.email)}</div>` : '';

      let tgText = '';
      if (u.first_name || u.last_name || u.username) {
        const parts = [];
        if (u.first_name || u.last_name) {
          parts.push(escapeHtmlServer(`${u.first_name || ''} ${u.last_name || ''}`.trim()));
        }
        if (u.username) {
          parts.push(`@${escapeHtmlServer(u.username)}`);
        }
        tgText = parts.join(' • ');
      }

      const avatarSrc = u.avatar_url 
        ? escapeHtmlServer(u.avatar_url) 
        : `https://ui-avatars.com/api/?name=${escapeHtmlServer(u.callsign)}&background=random`;

      return `
      <tr id="user-row-${u.telegram_id}">
        <td>
          <div class="d-flex align-items-center">
            <img src="${avatarSrc}" id="avatar-${u.telegram_id}" class="rounded-circle me-3" width="45" height="45" alt="Avatar">
            <div>
              <div class="d-flex align-items-center">
                <strong>${escapeHtmlServer(u.callsign)}</strong>
                ${authBadge}
                ${qrzLink}
              </div>
              ${emailDisplay}
              <div class="small text-muted" id="user-info-${u.telegram_id}">
                ${isWeb 
                  ? '<span class="text-muted">Веб-пользователь (Email)</span>' 
                  : (tgText ? tgText : '<span class="spinner-border spinner-border-sm text-secondary me-1" role="status" aria-hidden="true" style="width: 10px; height: 10px;"></span>⟳ Загрузка...')}
              </div>
            </div>
          </div>
        </td>
        <td><code>${u.telegram_id}</code></td>
        <td><span class="badge ${u.status === 'approved' ? 'bg-success' : u.status === 'pending' ? 'bg-warning text-dark' : 'bg-danger'}">${u.status.toUpperCase()}</span></td>
        <td>${new Date(u.created_at).toLocaleString('ru-RU')}</td>
        <td>
          ${u.status !== 'approved' ? `<button type="button" class="btn btn-sm btn-success approve-user-btn" data-id="${u.telegram_id}">Одобрить</button>` : ''}
          ${u.status !== 'rejected' ? `<button type="button" class="btn btn-sm btn-danger reject-user-btn" data-id="${u.telegram_id}">Отклонить</button>` : ''}
          <button type="button" class="btn btn-sm btn-secondary delete-user-btn" data-id="${u.telegram_id}">Удалить</button>
        </td>
      </tr>
      `;
    };

    const generateSpotRow = (s) => {
      const deleteBtn = `<button type="button" class="btn btn-sm btn-outline-danger delete-spot-btn" data-id="${s.id}" data-source="${escapeHtmlServer(s.source || '')}" data-msg="${s.msg_id || ''}" title="Удалить спот из БД (и канала)">Удалить</button>`;
      const muteBtn = `<button type="button" class="btn btn-sm btn-outline-warning mute-spot-call-btn me-1" data-callsign="${escapeHtmlServer(s.callsign)}" title="Внести позывной в исключения вещания (бан)">В бан</button>`;
      
      let sourceBadge = escapeHtmlServer(s.source || '');
      if (s.source?.includes('tma') && !s.source?.includes('guest')) {
        sourceBadge = `<span class="badge bg-primary">📱 ${escapeHtmlServer(s.source)}</span>`;
      } else if (s.source?.includes('guest')) {
        sourceBadge = `<span class="badge bg-info text-dark">🌐 ${escapeHtmlServer(s.source)}</span>`;
      } else if (s.source === 'bot') {
        sourceBadge = '<span class="badge bg-secondary">🤖 Бот</span>';
      } else if (s.source === 'cluster') {
        sourceBadge = '<span class="badge bg-dark">📡 Кластер</span>';
      } else if (s.source === 'cluster_muted') {
        sourceBadge = '<span class="badge bg-secondary text-light">🔇 cluster (muted)</span>';
      } else if (s.source === 'local') {
        sourceBadge = '<span class="badge bg-primary">📱 TMA</span>';
      }

      const ipDisplay = s.ip_address 
        ? `<span class="badge bg-light text-secondary font-monospace border">${escapeHtmlServer(s.ip_address)}</span>` 
        : '<span class="text-muted small">—</span>';

      return `
      <tr id="spot-row-${s.id}">
        <td><strong>${escapeHtmlServer(s.callsign)}</strong></td>
        <td><a href="https://next.pota.app/park/${escapeHtmlServer(s.reference)}" target="_blank">${escapeHtmlServer(s.reference)}</a></td>
        <td>${escapeHtmlServer(s.frequency || '')} ${escapeHtmlServer(s.mode || '')}</td>
        <td>${sourceBadge}</td>
        <td>${ipDisplay}</td>
        <td>${new Date(s.created_at).toLocaleString('ru-RU')}</td>
        <td class="text-nowrap">${muteBtn}${deleteBtn}</td>
      </tr>
      `;
    };

    const generateBlockedRow = (b) => {
      const name = [b.first_name, b.last_name].filter(Boolean).join(' ') || 'Без имени';
      const userDisplay = b.username ? `@${b.username}` : name;
      const actionBadge = b.action === 'banned' 
        ? '<span class="badge bg-danger">Забанен</span>' 
        : b.action === 'kicked' 
        ? '<span class="badge bg-warning text-dark">Кикнут</span>' 
        : b.action === 'unbanned'
        ? '<span class="badge bg-success">Разблокирован</span>'
        : '<span class="badge bg-info text-dark">Предупрежден</span>';
      
      const reasonLabels = {
        'profile_face_control': 'Face-контроль (Профиль)',
        'captcha_timeout': 'Таймаут капчи (120с)',
        'newbie_link': 'Карантин ссылок новичка',
        'scam_words': 'Фильтр скам-текста'
      };
      const reasonText = reasonLabels[b.reason] || b.reason;

      const actionBtn = b.action === 'banned'
        ? `<button type="button" class="btn btn-sm btn-outline-success unban-user-btn" data-id="${b.id}" data-tgid="${b.telegram_id}" data-user="${escapeHtmlServer(userDisplay)}" title="Разблокировать в Telegram"><i class="bi bi-unlock"></i> Разблокировать</button>`
        : `<button type="button" class="btn btn-sm btn-outline-danger ban-user-btn" data-id="${b.id}" data-tgid="${b.telegram_id}" data-user="${escapeHtmlServer(userDisplay)}" title="Забанить в Telegram"><i class="bi bi-slash-circle"></i> Забанить</button>`;

      const isReadChecked = b.is_read ? 'checked' : '';
      const rowClass = b.is_read ? 'table-light text-muted opacity-75' : '';

      return `
        <tr id="blocked-row-${b.id}" class="${rowClass}">
          <td class="text-center">
            <input type="checkbox" class="form-check-input toggle-read-cb" data-id="${b.id}" ${isReadChecked} title="${b.is_read ? 'Прочитано' : 'Отметить как прочитанное'}">
          </td>
          <td>
            <strong>${escapeHtmlServer(userDisplay)}</strong>
            <div class="small text-muted">${escapeHtmlServer(name)}</div>
          </td>
          <td><code>${b.telegram_id}</code></td>
          <td><span class="badge bg-secondary">${reasonText}</span></td>
          <td><small class="text-break">${escapeHtmlServer(b.details || '')}</small></td>
          <td id="action-badge-${b.id}">${actionBadge}</td>
          <td>${new Date(b.created_at).toLocaleString('ru-RU')}</td>
          <td class="text-center" id="action-cell-${b.id}">${actionBtn}</td>
        </tr>
      `;
    };

    const generateArchivedRow = (b) => {
      const name = [b.first_name, b.last_name].filter(Boolean).join(' ') || 'Без имени';
      const userDisplay = b.username ? `@${b.username}` : name;
      const actionBadge = b.action === 'banned' 
        ? '<span class="badge bg-danger">Забанен</span>' 
        : b.action === 'kicked' 
        ? '<span class="badge bg-warning text-dark">Кикнут</span>' 
        : b.action === 'unbanned'
        ? '<span class="badge bg-success">Разблокирован</span>'
        : '<span class="badge bg-info text-dark">Предупрежден</span>';
      
      const reasonLabels = {
        'profile_face_control': 'Face-контроль (Профиль)',
        'captcha_timeout': 'Таймаут капчи (120с)',
        'newbie_link': 'Карантин ссылок новичка',
        'scam_words': 'Фильтр скам-текста'
      };
      const reasonText = reasonLabels[b.reason] || b.reason;

      return `
        <tr class="text-muted">
          <td>
            <strong>${escapeHtmlServer(userDisplay)}</strong>
            <div class="small text-muted">${escapeHtmlServer(name)}</div>
          </td>
          <td><code>${b.telegram_id}</code></td>
          <td><span class="badge bg-secondary">${reasonText}</span></td>
          <td><small class="text-break">${escapeHtmlServer(b.details || '')}</small></td>
          <td>${actionBadge}</td>
          <td class="small">${new Date(b.created_at).toLocaleString('ru-RU')}</td>
        </tr>
      `;
    };

    const generateDonationRow = (d) => {
      const statusBadge = d.status === 'approved'
        ? '<span class="badge bg-success">Одобрено</span>'
        : (d.status === 'rejected'
           ? '<span class="badge bg-secondary">Отклонено</span>'
           : '<span class="badge bg-warning text-dark">На модерации</span>');

      let roleBadge = '<span class="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-2 py-1"><i class="bi bi-broadcast-pin"></i> Активатор</span>';
      if (d.role === 'hunter') {
        roleBadge = '<span class="badge bg-info bg-opacity-10 text-info border border-info border-opacity-25 px-2 py-1"><i class="bi bi-headphones"></i> Охотник</span>';
      } else if (d.role === 'friend') {
        roleBadge = '<span class="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 px-2 py-1"><i class="bi bi-heart"></i> Друг</span>';
      }

      const nameDisplay = escapeHtmlServer(d.name || d.callsign || 'Аноним');
      const anonBadge = d.is_anonymous ? '<span class="badge bg-light text-muted border ms-1" title="Анонимный показ на стене">Аноним</span>' : '';
      const tierDisplay = d.tier_title ? `<div class="small text-muted"><i class="bi bi-tag-fill me-1"></i>${escapeHtmlServer(d.tier_title)}</div>` : '';
      const amountDisplay = d.amount > 0 ? `<strong class="text-success">${d.amount.toLocaleString('ru-RU')} ₽</strong>` : '<span class="text-muted">—</span>';
      const messageDisplay = d.message ? `<em>«${escapeHtmlServer(d.message)}»</em>` : '<span class="text-muted small">Без текста</span>';
      const dateDisplay = new Date(d.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

      return `
        <tr id="donation-row-${d.id}" class="${d.status === 'pending' ? 'table-warning bg-opacity-10' : ''}">
          <td class="font-monospace text-muted">#${d.id}</td>
          <td>
            <div class="fw-bold">${nameDisplay} ${anonBadge}</div>
            ${d.callsign ? `<div class="font-monospace small text-primary">${escapeHtmlServer(d.callsign)}</div>` : ''}
          </td>
          <td>${roleBadge}</td>
          <td>
            ${amountDisplay}
            ${tierDisplay}
          </td>
          <td style="max-width: 260px; word-break: break-word;">${messageDisplay}</td>
          <td id="donation-status-${d.id}">${statusBadge}</td>
          <td class="small text-muted">${dateDisplay}</td>
          <td>
            <div class="btn-group btn-group-sm" role="group">
              <button type="button" class="btn btn-outline-success" onclick="approveDonation(${d.id})" title="Одобрить и показать на стене">
                <i class="bi bi-check-lg"></i>
              </button>
              <button type="button" class="btn btn-outline-warning" onclick="rejectDonation(${d.id})" title="Отклонить">
                <i class="bi bi-x-lg"></i>
              </button>
              <button type="button" class="btn btn-outline-danger" onclick="deleteDonation(${d.id})" title="Удалить">
                <i class="bi bi-trash"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    };

    const html = `
      <!DOCTYPE html>
      <html lang="ru">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>RU-POTA Web Admin 2.0</title>
        <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet">
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.10.5/font/bootstrap-icons.css">
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
        <script src="https://cdn.jsdelivr.net/npm/sweetalert2@11"></script>
        <style>
          #log-container { height: 400px; overflow-y: scroll; background: #212529; color: #f8f9fa; font-family: monospace; padding: 10px; border-radius: 5px; }
          .log-warn { color: #ffc107; }
          .log-error { color: #dc3545; font-weight: bold; }
          .spot-row-leave {
            transition: all 0.5s ease-out;
            opacity: 0;
            transform: translateX(100px);
            background-color: #f8d7da !important;
          }
          .reg-kpi-card, .audit-kpi-card {
            user-select: none;
            cursor: pointer;
            transition: transform 0.15s ease, box-shadow 0.15s ease;
          }
          .reg-kpi-card:hover, .audit-kpi-card:hover {
            transform: translateY(-2px);
            box-shadow: 0 6px 16px rgba(0,0,0,0.2) !important;
          }
          .reg-kpi-card.active-kpi {
            box-shadow: 0 0 0 3px #212529, 0 6px 16px rgba(0,0,0,0.25) !important;
            transform: translateY(-2px);
          }
        </style>
      </head>
      <body>
        <nav class="navbar navbar-expand-lg navbar-dark bg-dark">
          <div class="container-fluid">
            <a class="navbar-brand" href="/admin">🌲 RU-POTA Admin</a>
            <div class="d-flex align-items-center gap-2">
              <a href="/" target="_blank" class="btn btn-outline-success btn-sm"><i class="bi bi-map"></i> Публичная карта</a>
              <a href="https://pota.r9o.ru/app/" target="_blank" class="btn btn-outline-info btn-sm"><i class="bi bi-phone"></i> Mini App</a>
              <a href="/logout" class="btn btn-outline-light btn-sm">Выйти</a>
            </div>
          </div>
        </nav>
        
        <div class="container-fluid mt-4">
          <div class="row">
            <div class="col-md-3 col-lg-2">
              <div class="list-group" id="list-tab" role="tablist">
                <a class="list-group-item list-group-item-action active" id="list-users-list" data-bs-toggle="list" href="#list-users" role="tab" aria-controls="list-users"><i class="bi bi-people"></i> Пользователи</a>
                <a class="list-group-item list-group-item-action" id="list-spots-list" data-bs-toggle="list" href="#list-spots" role="tab" aria-controls="list-spots"><i class="bi bi-broadcast"></i> Споты</a>
                <a class="list-group-item list-group-item-action" id="list-shield-list" data-bs-toggle="list" href="#list-shield" role="tab" aria-controls="list-shield"><i class="bi bi-shield-lock"></i> RU-POTA Shield <span class="badge bg-danger rounded-pill ms-1 ${unreadBlockedCount > 0 ? '' : 'd-none'}" id="shield-unread-badge">${unreadBlockedCount}</span></a>
                <a class="list-group-item list-group-item-action" id="list-broadcast-list" data-bs-toggle="list" href="#list-broadcast" role="tab" aria-controls="list-broadcast"><i class="bi bi-megaphone"></i> Рассылка</a>
                <a class="list-group-item list-group-item-action" id="list-welcome-list" data-bs-toggle="list" href="#list-welcome" role="tab" aria-controls="list-welcome"><i class="bi bi-pin-angle"></i> Закрепленный пост</a>
                <a class="list-group-item list-group-item-action" id="list-oopt-list" data-bs-toggle="list" href="#list-oopt" role="tab" aria-controls="list-oopt"><i class="bi bi-tree"></i> Реестр ООПТ РФ</a>
                <a class="list-group-item list-group-item-action" id="list-map-oopt-list" data-bs-toggle="list" href="#list-map-oopt" role="tab" aria-controls="list-map-oopt"><i class="bi bi-map"></i> Карта ООПТ / POTA <span class="badge bg-success rounded-pill ms-1" id="nav-map-oopt-count">...</span></a>
                <a class="list-group-item list-group-item-action" id="list-park-community-list" data-bs-toggle="list" href="#list-park-community" role="tab" aria-controls="list-park-community"><i class="bi bi-chat-square-text"></i> Народная база <span class="badge bg-warning text-dark rounded-pill ms-1 d-none" id="park-community-pending-badge">0</span></a>
                <a class="list-group-item list-group-item-action" id="list-regions-list" data-bs-toggle="list" href="#list-regions" role="tab" aria-controls="list-regions"><i class="bi bi-geo-alt"></i> Регионы POTA</a>
                <a class="list-group-item list-group-item-action" id="list-links-list" data-bs-toggle="list" href="#list-links" role="tab" aria-controls="list-links"><i class="bi bi-link-45deg"></i> Аудит ссылок POTA <span class="badge bg-warning text-dark rounded-pill ms-1" id="links-wiki-badge" title="Википедия: ${auditStats.wikipedia}">${auditStats.wikipedia}</span> <span class="badge bg-danger rounded-pill ms-1" id="links-empty-badge" title="Без ссылок (Алярма): ${auditStats.empty}">${auditStats.empty}</span></a>
                <a class="list-group-item list-group-item-action" id="list-services-list" data-bs-toggle="list" href="#list-services" role="tab" aria-controls="list-services"><i class="bi bi-activity"></i> Доступность сервисов <span class="badge bg-success rounded-pill ms-1" id="services-summary-badge">...</span></a>
                <a class="list-group-item list-group-item-action" id="list-donations-list" data-bs-toggle="list" href="#list-donations" role="tab" aria-controls="list-donations"><i class="bi bi-heart-fill text-danger"></i> Донаты и Стена <span class="badge bg-warning text-dark rounded-pill ms-1 ${pendingDonationsCount > 0 ? '' : 'd-none'}" id="donations-pending-badge">${pendingDonationsCount}</span></a>
                <a class="list-group-item list-group-item-action" id="list-console-list" data-bs-toggle="list" href="#list-console" role="tab" aria-controls="list-console"><i class="bi bi-terminal"></i> Live Консоль</a>
              </div>
            </div>
            
            <div class="col-md-9 col-lg-10">
              <div class="tab-content" id="nav-tabContent">
                
                <!-- Tab: Users -->
                <div class="tab-pane fade show active" id="list-users" role="tabpanel" aria-labelledby="list-users-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <h3>Управление пользователями</h3>
                  </div>
                  
                  <h4>Заявки на модерацию (${pending.length})</h4>
                  <div class="table-responsive mb-4">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light"><tr><th>Позывной</th><th>TG ID</th><th>Статус</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody>${pending.length > 0 ? pending.map(generateUserRow).join('') : '<tr><td colspan="5" class="text-center text-muted">Нет новых заявок</td></tr>'}</tbody>
                    </table>
                  </div>

                  <h4>Активные пользователи (${approved.length})</h4>
                  <div class="table-responsive mb-4">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light"><tr><th>Позывной</th><th>TG ID</th><th>Статус</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody>${approved.length > 0 ? approved.map(generateUserRow).join('') : '<tr><td colspan="5" class="text-center text-muted">Пусто</td></tr>'}</tbody>
                    </table>
                  </div>

                  <h4>Отклоненные (${rejected.length})</h4>
                  <div class="table-responsive">
                    <table class="table table-bordered table-hover align-middle text-muted">
                      <thead class="table-light"><tr><th>Позывной</th><th>TG ID</th><th>Статус</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody>${rejected.map(generateUserRow).join('')}</tbody>
                    </table>
                  </div>
                </div>

                <!-- Tab: Spots -->
                <div class="tab-pane fade" id="list-spots" role="tabpanel" aria-labelledby="list-spots-list">
                  <div class="card shadow-sm border-0 mb-4 bg-light">
                    <div class="card-body">
                      <div class="d-flex justify-content-between align-items-center mb-2">
                        <h4 class="card-title mb-0">🔇 Исключения из трансляции (подавление спама экспедиций)</h4>
                        <span class="badge bg-secondary">Канал & Группа</span>
                      </div>
                      <p class="text-muted small mb-3">
                        Споты указанных позывных <b>не публикуются</b> в Telegram-канал и группу обсуждения (защита от спама экспедиций, работающих одновременно на множестве диапазонов). При этом споты остаются доступны в <b>Mini App</b>, в команде <b>«Кто в эфире» (/onair)</b> и отправляются персональным подписчикам через <b>/sub</b>.
                      </p>

                      <!-- Форма добавления позывного в базу данных -->
                      <form method="POST" action="/admin/muted-callsigns/add" class="row g-2 align-items-center mb-3">
                        <div class="col-sm-4">
                          <input type="text" name="callsign" class="form-control form-control-sm text-uppercase fw-bold font-monospace" placeholder="Позывной (напр. RI1FJZ)" required>
                        </div>
                        <div class="col-sm-5">
                          <input type="text" name="reason" class="form-control form-control-sm" placeholder="Примечание (напр. Экспедиция ЗФИ, FT8 спам)">
                        </div>
                        <div class="col-sm-3">
                          <button type="submit" class="btn btn-sm btn-dark w-100"><i class="bi bi-plus-circle"></i> Добавить позывной</button>
                        </div>
                      </form>

                      <!-- Таблица активных исключений -->
                      <div class="table-responsive">
                        <table class="table table-sm table-bordered bg-white mb-0 align-middle">
                          <thead class="table-light"><tr><th>Позывной</th><th>Источник</th><th>Примечание</th><th>Дата добавления</th><th style="width: 100px;">Действие</th></tr></thead>
                          <tbody>
                            ${envMuted.map(call => `
                              <tr>
                                <td><strong class="font-monospace text-primary">${escapeHtmlServer(call)}</strong></td>
                                <td><span class="badge bg-info text-dark">⚙️ Конфиг .env</span></td>
                                <td class="text-muted small">Указано в переменной IGNORED_BROADCAST_CALLSIGNS</td>
                                <td class="text-muted small">—</td>
                                <td><span class="text-muted small fst-italic">Через .env</span></td>
                              </tr>
                            `).join('')}
                            ${dbMuted.map(m => `
                              <tr>
                                <td><strong class="font-monospace text-danger">${escapeHtmlServer(m.callsign)}</strong></td>
                                <td><span class="badge bg-success">💾 База данных</span></td>
                                <td class="small">${escapeHtmlServer(m.reason || 'Без описания')}</td>
                                <td class="text-muted small">${new Date(m.created_at).toLocaleString('ru-RU')}</td>
                                <td>
                                  <form method="POST" action="/admin/muted-callsigns/delete" onsubmit="return confirm('Удалить ${escapeHtmlServer(m.callsign)} из списка исключений?');" style="margin: 0;">
                                    <input type="hidden" name="id" value="${m.id}">
                                    <button type="submit" class="btn btn-sm btn-outline-danger py-0 px-2">Удалить</button>
                                  </form>
                                </td>
                              </tr>
                            `).join('')}
                            ${(envMuted.length === 0 && dbMuted.length === 0) ? '<tr><td colspan="5" class="text-center text-muted">Список пуст (все станции транслируются в канал)</td></tr>' : ''}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <h3 class="mb-0">Последние 100 спотов в БД</h3>
                    <button type="button" class="btn btn-sm btn-outline-danger" id="btn-clear-all-spots">
                      <i class="bi bi-trash3"></i> Очистить все споты из БД
                    </button>
                  </div>
                  <div class="table-responsive">
                    <table class="table table-striped table-hover align-middle" style="overflow: hidden;">
                      <thead class="table-light"><tr><th>Позывной</th><th>Парк</th><th>Частота/Модуляция</th><th>Источник</th><th>IP адрес</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody id="spots-tbody">
                        ${latestSpots.length > 0 ? latestSpots.map(generateSpotRow).join('') : '<tr><td colspan="7" class="text-center">Спотов пока нет</td></tr>'}
                      </tbody>
                    </table>
                  </div>
                </div>

                <!-- Tab: RU-POTA Shield -->
                <div class="tab-pane fade" id="list-shield" role="tabpanel" aria-labelledby="list-shield-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <h3>🛡️ RU-POTA Shield (Антиспам-мониторинг)</h3>
                  </div>

                  <div class="row g-3 mb-4">
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-primary bg-opacity-10 text-primary p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-shield-shaded fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${totalBlocked}</div>
                            <div class="small text-muted">Всего инцидентов</div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-danger bg-opacity-10 text-danger p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-slash-circle fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${bannedCount}</div>
                            <div class="small text-muted">Заблокировано (Бан)</div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-warning bg-opacity-10 text-warning p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-clock-history fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${kickedCount}</div>
                            <div class="small text-muted">Кик по капче (Таймаут)</div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-info bg-opacity-10 text-info p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-link-45deg fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${warnedCount}</div>
                            <div class="small text-muted">Карантин ссылок</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                    <h4 class="mb-0">Журнал активных инцидентов (${latestBlocked.length})</h4>
                    <div class="d-flex gap-2">
                      <button type="button" class="btn btn-sm btn-outline-primary" id="mark-all-read-btn">
                        <i class="bi bi-check2-all"></i> Прочитать все
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-warning" id="btn-archive-all-shield">
                        <i class="bi bi-archive"></i> В архив всё
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-danger" id="btn-clear-all-shield">
                        <i class="bi bi-trash3"></i> Очистить журнал
                      </button>
                    </div>
                  </div>
                  <div class="table-responsive">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light">
                        <tr>
                          <th style="width: 40px;" class="text-center" title="Прочитано / Не прочитано"><i class="bi bi-check2-square"></i></th>
                          <th>Пользователь</th>
                          <th>Telegram ID</th>
                          <th>Причина</th>
                          <th>Детали / Текст</th>
                          <th>Действие</th>
                          <th>Дата</th>
                          <th class="text-center" style="width: 150px;">Управление</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${latestBlocked.length > 0 ? latestBlocked.map(generateBlockedRow).join('') : '<tr><td colspan="8" class="text-center text-muted">Активных инцидентов нет. Все чисто! 🌲</td></tr>'}
                      </tbody>
                    </table>
                  </div>

                  <!-- Shield Archive Section (max 20 records) -->
                  <div class="card mt-4 border-0 shadow-sm bg-light">
                    <div class="card-header bg-secondary bg-opacity-10 d-flex justify-content-between align-items-center">
                      <h5 class="mb-0 fs-6 text-muted">
                        <i class="bi bi-archive-fill me-1"></i> Архив инцидентов (${archivedBlocked.length} из макс. 20)
                      </h5>
                      <span class="badge bg-secondary">Хранение до 20 записей</span>
                    </div>
                    <div class="card-body p-0">
                      <div class="table-responsive">
                        <table class="table table-sm table-hover align-middle mb-0">
                          <thead class="table-light text-muted small">
                            <tr>
                              <th>Пользователь</th>
                              <th>Telegram ID</th>
                              <th>Причина</th>
                              <th>Детали</th>
                              <th>Действие</th>
                              <th>Дата</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${archivedBlocked.length > 0 ? archivedBlocked.map(generateArchivedRow).join('') : '<tr><td colspan="6" class="text-center text-muted py-3">Архив пуст</td></tr>'}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Tab: Broadcast -->
                <div class="tab-pane fade" id="list-broadcast" role="tabpanel" aria-labelledby="list-broadcast-list">
                  <div class="card border-primary shadow-sm">
                    <div class="card-header bg-primary text-white">📢 Рассылка сообщения</div>
                    <div class="card-body">
                      <form method="POST" action="/broadcast">
                        <div class="mb-3">
                          <label class="form-label">Куда отправить:</label>
                          <select name="target" class="form-select">
                            <option value="group">Основная группа (MAIN_CHAT_ID)</option>
                            <option value="channel">Канал активности (ACTIVITY_CHANNEL_ID)</option>
                          </select>
                        </div>
                        <div class="mb-3">
                          <label class="form-label">Текст сообщения:</label>
                          <textarea name="message" class="form-control" rows="4" required></textarea>
                        </div>
                        <div class="form-check mb-3">
                          <input class="form-check-input" type="checkbox" name="pin" value="true" id="pinCheck">
                          <label class="form-check-label" for="pinCheck">📌 Закрепить сообщение</label>
                        </div>
                        <button type="submit" class="btn btn-primary"><i class="bi bi-send"></i> Отправить</button>
                      </form>
                    </div>
                  </div>
                </div>

                <!-- Tab: Welcome / Pinned Post -->
                <div class="tab-pane fade" id="list-welcome" role="tabpanel" aria-labelledby="list-welcome-list">
                  <div class="card border-info shadow-sm mb-4">
                    <div class="card-header bg-info text-dark d-flex justify-content-between align-items-center">
                      <span class="fw-bold"><i class="bi bi-pin-angle-fill"></i> Редактор закрепленного сообщения</span>
                      <span class="badge bg-dark text-white">Основная группа</span>
                    </div>
                    <div class="card-body">
                      <p class="text-muted small">
                        Здесь вы можете изменить текст главного приветственного или информационного сообщения, закрепленного ботом в основной группе.
                      </p>
                      <form id="edit-pinned-form">
                        <div class="row g-3 mb-3">
                          <div class="col-md-7">
                            <label class="form-label fw-semibold">ID чата (или ссылка вида https://t.me/c/...):</label>
                            <input type="text" class="form-control font-monospace" id="pinned-chat-id" value="${process.env.MAIN_CHAT_ID ? ('-100' + process.env.MAIN_CHAT_ID.toString().replace(/^-100/, '').replace(/^-/, '')) : '-1004485477242'}">
                          </div>
                          <div class="col-md-5">
                            <label class="form-label fw-semibold">ID сообщения (Message ID):</label>
                            <input type="number" class="form-control font-monospace" id="pinned-msg-id" value="474">
                          </div>
                        </div>
                        <div class="mb-3">
                          <div class="d-flex justify-content-between align-items-center mb-1">
                            <label class="form-label fw-semibold mb-0">Текст сообщения (поддерживается HTML):</label>
                            <button type="button" class="btn btn-sm btn-outline-secondary" id="btn-reset-template">
                              <i class="bi bi-arrow-counterclockwise"></i> Сбросить к шаблону
                            </button>
                          </div>
                          <textarea class="form-control font-monospace" id="pinned-text" rows="16" style="font-size: 13px;"></textarea>
                        </div>
                        <button type="submit" class="btn btn-primary" id="btn-save-pinned">
                          <i class="bi bi-cloud-check"></i> Сохранить и обновить в Telegram
                        </button>
                      </form>
                    </div>
                  </div>
                </div>

                <!-- Tab: OOPT Registry -->
                <div class="tab-pane fade" id="list-oopt" role="tabpanel" aria-labelledby="list-oopt-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-tree text-success"></i> Реестр ООПТ России</h3>
                      <p class="text-muted small mb-0">Официальная база данных охраняемых природных территорий (<span id="oopt-header-total-count">11 348 объектов</span>) с генерацией заявок для координатора POTA (R2BBX)</p>
                    </div>
                    <div class="d-flex gap-2 flex-wrap">
                      <a href="/app" target="_blank" class="btn btn-sm btn-outline-success"><i class="bi bi-phone"></i> Открыть в Mini App</a>
                      <a href="/api/admin/oopt/export-eljefe-csv?limit=50" class="btn btn-sm btn-outline-success" id="btn-export-eljefe-csv" title="Скачать CSV файл в официальном формате POTA El Jefe для пакетной загрузки новых парков (WD4DAN)"><i class="bi bi-file-earmark-spreadsheet"></i> 📥 Выгрузка для El Jefe (POTA)</a>
                      <a href="/api/admin/oopt/export-placeholder-links-csv" class="btn btn-sm btn-outline-warning" id="btn-export-placeholder-csv" title="Скачать CSV объектов ООПТ с заглушкой ссылки на карту (карта.оцзк.рф) для поиска и привязки официальных паспортов"><i class="bi bi-link-45deg"></i> ⚠️ ООПТ с заглушкой карты (<span id="placeholder-links-count-badge">...</span>)</a>
                      <button type="button" class="btn btn-sm btn-outline-danger" id="btn-header-reset-queue" title="Сбросить статус 'В очереди' (синие точки) обратно в кандидаты (серые)"><i class="bi bi-arrow-counterclockwise"></i> Сбросить очередь (<span id="header-queue-count-badge">...</span>)</button>
                      <a href="/api/admin/pota/unmatched/download" class="btn btn-sm btn-outline-warning" id="btn-export-unmatched-pota" title="Скачать CSV со списком парков POTA RU, которые не привязаны к реестру ООПТ (для координатора Manu R2BBX)"><i class="bi bi-file-earmark-arrow-down"></i> Выгрузка непривязанных (<span id="unmatched-pota-count-badge">...</span> POTA)</a>
                      <button type="button" class="btn btn-sm btn-outline-primary" id="btn-sync-oopt"><i class="bi bi-arrow-repeat"></i> Синхронизировать с карта.оцзк.рф</button>
                      <button type="button" class="btn btn-sm btn-outline-danger" id="btn-harvest-boundaries" title="Проверить и перекачать недостающие, изменившиеся и устаревшие границы ООПТ с карта.оцзк.рф"><i class="bi bi-bounding-box"></i> Пересбор границ</button>
                      <button type="button" class="btn btn-sm btn-success" id="btn-sync-pota-oopt" title="Обновить базу парков POTA с api.pota.app и привязать к ООПТ"><i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать парки POTA</button>
                    </div>
                  </div>

                  <!-- External Services Quick Status Alert for OOPT Coordinator -->
                  <div id="oopt-services-quickbar" class="d-flex flex-wrap align-items-center justify-content-between p-2 mb-3 bg-light rounded border small">
                    <div class="d-flex flex-wrap align-items-center gap-2">
                      <span class="fw-semibold text-secondary"><i class="bi bi-activity"></i> Сервисы & Источники:</span>
                      <span id="oopt-quick-bot_core" class="badge bg-secondary">Бот & TMA: проверка...</span>
                      <span id="oopt-quick-telegram_api" class="badge bg-secondary">TG API: проверка...</span>
                      <span id="oopt-quick-oopt_registry" class="badge bg-secondary">Минприроды: проверка...</span>
                      <span id="oopt-quick-oopt_nextgis" class="badge bg-secondary">NextGIS: проверка...</span>
                      <span id="oopt-quick-pota_api" class="badge bg-secondary">POTA API: проверка...</span>
                      <span id="oopt-quick-osm_tiles" class="badge bg-secondary">OSM: проверка...</span>
                      <span id="oopt-quick-rusoir_grounds" class="badge bg-secondary">RusOIR: проверка...</span>
                    </div>
                    <div class="d-flex align-items-center gap-2 mt-1 mt-md-0">
                      <a href="#list-services" class="btn btn-xs btn-outline-primary py-0 px-2 small" style="font-size: 11px;" onclick="document.getElementById('list-services-list')?.click()"><i class="bi bi-speedometer2"></i> Мониторинг доступности</a>
                    </div>
                  </div>
                  <div id="oopt-services-warning" class="alert alert-info border-info border-opacity-25 py-2 px-3 small mb-3 d-none">
                    <i class="bi bi-shield-check text-info me-1"></i>
                    <strong>Автономный режим:</strong> Внешний сервер Минприроды (<span class="font-monospace">карта.оцзк.рф</span>) временно не отвечает дата-центрам, но <strong>полная локальная копия (100% полигонов и 11 354 ООПТ) активна в SQLite</strong>. Карта и поиск работают автономно без задержек.
                  </div>

                  <!-- OOPT Statistics Summary Cards -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-2 col-6">
                      <div class="card bg-light border-0 shadow-sm h-100 p-2 text-center">
                        <div class="text-muted small">Всего в реестре</div>
                        <div class="fs-5 fw-bold text-dark" id="stat-oopt-total">11 342</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card border-0 shadow-sm h-100 p-2 text-center" style="background:#f3e8ff;">
                        <div class="small fw-semibold" style="color:#6f42c1;">🏛️ Федеральные</div>
                        <div class="fs-5 fw-bold" style="color:#5a2d9c;" id="stat-oopt-fed">361</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-success-subtle border-0 shadow-sm h-100 p-2 text-center">
                        <div class="small fw-semibold text-success">🌲 Региональные</div>
                        <div class="fs-5 fw-bold text-success" id="stat-oopt-reg">10 432</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-info-subtle border-0 shadow-sm h-100 p-2 text-center">
                        <div class="small fw-semibold text-info-emphasis">🏡 Местные</div>
                        <div class="fs-5 fw-bold text-dark" id="stat-oopt-loc">549</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-warning-subtle border-0 shadow-sm h-100 p-2 text-center" id="card-filter-reorg" style="cursor: pointer;" title="Нажмите для фильтрации: только реорганизованные и утерянные ООПТ (для координатора)">
                        <div class="small fw-semibold text-warning-emphasis"><i class="bi bi-exclamation-triangle"></i> Реорганизованные</div>
                        <div class="fs-5 fw-bold text-warning-emphasis"><span id="stat-oopt-reorg">141</span> <small class="fw-normal fs-6 text-muted" id="reorg-filter-label">(все)</small></div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-success border-0 shadow-sm h-100 p-2 text-center text-white" id="card-filter-pota" style="cursor: pointer;" title="Нажмите для фильтрации: только объекты в базе POTA">
                        <div class="small fw-semibold text-white-50"><i class="bi bi-funnel"></i> В базе POTA</div>
                        <div class="fs-5 fw-bold text-white"><span id="stat-oopt-pota">631</span> <small class="fw-normal fs-6" id="pota-filter-label">(все)</small></div>
                        <div class="small text-white-50 text-truncate" id="stat-oopt-pota-sub" style="font-size: 10px;" title="Привязано к реестру ООПТ">...</div>
                      </div>
                    </div>
                  </div>

                  <!-- OOPT Search and Filters -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-3">
                      <input type="text" class="form-control" id="oopt-search-input" placeholder="🔍 Поиск по названию или ключевым словам...">
                    </div>
                    <div class="col-md-2">
                      <select class="form-select" id="oopt-region-select">
                        <option value="">Все регионы России (89)</option>
                      </select>
                    </div>
                    <div class="col-md-2">
                      <select class="form-select" id="oopt-sig-select">
                        <option value="">Все уровни</option>
                        <option value="federal">🏛️ Федеральные</option>
                        <option value="regional">🌲 Региональные</option>
                        <option value="local">🏡 Местные</option>
                      </select>
                    </div>
                    <div class="col-md-2">
                      <select class="form-select" id="oopt-status-select">
                        <option value="">Все статусы</option>
                        <option value="active">✅ Только действующие</option>
                        <option value="placeholder_link">⚠️ Заглушка ссылки (карта.оцзк.рф)</option>
                        <option value="queued">🔵 В очереди подачи (синие)</option>
                        <option value="reorganized">⚠️ Реорганизованные / утерянные</option>
                        <option value="planned">🔮 Проектируемые / перспективные</option>
                      </select>
                    </div>
                    <div class="col-md-3 d-flex justify-content-between align-items-center gap-2">
                      <select class="form-select form-select-sm" id="oopt-sort-select" title="Сортировка объектов ООПТ">
                        <option value="default">Сортировка: По умолчанию</option>
                        <option value="area_desc">🌲 Сначала большие (по площади ↓)</option>
                        <option value="area_asc">🌿 Сначала малые (по площади ↑)</option>
                        <option value="name_asc">По названию (А → Я)</option>
                      </select>
                      <div class="d-flex align-items-center gap-1 flex-shrink-0">
                        <button type="button" class="btn btn-sm btn-outline-secondary px-2" id="oopt-prev-page" disabled>&laquo;</button>
                        <span class="small text-muted text-nowrap" id="oopt-pagination-info">...</span>
                        <button type="button" class="btn btn-sm btn-outline-secondary px-2" id="oopt-next-page" disabled>&raquo;</button>
                      </div>
                    </div>
                  </div>

                  <div class="table-responsive">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light">
                        <tr>
                          <th>ID</th>
                          <th>Название</th>
                          <th>Уровень</th>
                          <th>Категория</th>
                          <th>Регион</th>
                          <th style="width: 140px; cursor: pointer; user-select: none;" id="th-oopt-area" title="Нажмите для сортировки по площади">Площадь <i class="bi bi-arrow-down-up small text-muted" id="th-oopt-area-icon"></i></th>
                          <th>Действия</th>
                        </tr>
                      </thead>
                      <tbody id="oopt-table-body">
                        <tr><td colspan="7" class="text-center text-muted">Загрузка реестра ООПТ...</td></tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <!-- Tab: Interactive OOPT / POTA Coverage Map -->
                <!-- Tab: Park Community Moderation -->
                <div class="tab-pane fade" id="list-park-community" role="tabpanel" aria-labelledby="list-park-community-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <h3><i class="bi bi-chat-square-text"></i> Модерация «Народной базы» парков</h3>
                    <button class="btn btn-sm btn-outline-primary" onclick="loadParkCommunityQueue()"><i class="bi bi-arrow-clockwise"></i> Обновить</button>
                  </div>
                  <div class="row g-3">
                    <div class="col-12 col-lg-6">
                      <div class="card shadow-sm">
                        <div class="card-header fw-bold"><i class="bi bi-card-text"></i> Заметки на модерации</div>
                        <div class="card-body" id="park-community-notes-list">
                          <div class="text-muted small">Загрузка...</div>
                        </div>
                      </div>
                    </div>
                    <div class="col-12 col-lg-6">
                      <div class="card shadow-sm">
                        <div class="card-header fw-bold"><i class="bi bi-images"></i> Фотографии на модерации</div>
                        <div class="card-body" id="park-community-photos-list">
                          <div class="text-muted small">Загрузка...</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="list-map-oopt" role="tabpanel" aria-labelledby="list-map-oopt-list">
                  <div class="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-map text-success"></i> Карта ООПТ и POTA РФ</h3>
                      <div class="text-muted small">
                        Интерактивная карта покрытия для кураторов POTA: сопоставленные парки, несопоставленные объекты и свободные кандидаты на добавление в базу.
                      </div>
                    </div>
                    <div class="d-flex align-items-center gap-2">
                      <div class="btn-group btn-group-sm" role="group" id="map-tile-switcher" title="Подложка карты">
                        <button type="button" class="btn btn-primary active" id="btn-tile-2gis" data-tile="2gis"><i class="bi bi-map"></i> 2ГИС</button>
                        <button type="button" class="btn btn-outline-primary" id="btn-tile-satellite" data-tile="satellite"><i class="bi bi-globe-americas"></i> Спутник</button>
                        <button type="button" class="btn btn-outline-primary" id="btn-tile-osm" data-tile="osm"><i class="bi bi-compass"></i> OSM</button>
                        <button type="button" class="btn btn-outline-primary" id="btn-tile-topo" data-tile="topo"><i class="bi bi-triangle"></i> Топо</button>
                      </div>
                      <button type="button" class="btn btn-sm btn-outline-secondary" id="btn-map-oopt-reload" title="Обновить точки">
                        <i class="bi bi-arrow-clockwise"></i> Обновить
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-primary" id="btn-map-reset-view" title="Показать всю Россию">
                        <i class="bi bi-arrows-fullscreen"></i> Вся Россия
                      </button>
                    </div>
                  </div>

                  <!-- Toolbar & Layer Filters -->
                  <div class="card shadow-sm border-0 mb-3 bg-light">
                    <div class="card-body p-3">
                      <div class="row g-2 align-items-center">
                        <div class="col-md-4 col-sm-12">
                          <label for="oopt-map-region-select" class="form-label small fw-bold mb-1"><i class="bi bi-geo-alt"></i> Регион РФ:</label>
                          <select id="oopt-map-region-select" class="form-select form-select-sm">
                            <option value="">🇷🇺 Все регионы России (обзор)</option>
                          </select>
                        </div>
                        <div class="col-md-5 col-sm-12">
                          <label class="form-label small fw-bold mb-1"><i class="bi bi-layers"></i> Отображаемые слои:</label>
                          <div class="d-flex flex-wrap gap-2 align-items-center">
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-matched-check" checked>
                              <label class="form-check-label small" for="layer-matched-check">
                                <span class="badge bg-success" id="count-matched-badge">...</span> POTA + ООПТ
                              </label>
                            </div>
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-unmatched-check" checked>
                              <label class="form-check-label small" for="layer-unmatched-check">
                                <span class="badge bg-warning text-dark" id="count-unmatched-badge">...</span> POTA без ООПТ
                              </label>
                            </div>
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-queued-check" checked>
                              <label class="form-check-label small" for="layer-queued-check">
                                <span class="badge bg-primary" id="count-queued-badge">0</span> В очереди подачи
                              </label>
                            </div>
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-candidates-check" checked>
                              <label class="form-check-label small" for="layer-candidates-check">
                                <span class="badge bg-secondary" id="count-candidates-badge">...</span> Кандидаты (свободные)
                              </label>
                            </div>
                          </div>
                        </div>
                        <div class="col-md-3 col-sm-12 text-md-end">
                          <label class="form-label small fw-bold mb-1 d-block">Пакетная выгрузка El Jefe:</label>
                          <div class="d-flex align-items-center justify-content-md-end gap-1 flex-wrap">
                            <div class="btn-group btn-group-sm w-100" role="group">
                              <button type="button" class="btn btn-success" id="btn-map-export-10" title="Скачать CSV из 10 кандидатов выбранного региона">
                                <i class="bi bi-file-earmark-spreadsheet"></i> 10 шт
                              </button>
                              <button type="button" class="btn btn-outline-success" id="btn-map-export-all" title="Скачать CSV со ВСЕМИ свободными кандидатами выбранного региона">
                                <i class="bi bi-download"></i> Все свободные
                              </button>
                            </div>
                            <div class="d-flex justify-content-between align-items-center w-100 mt-1">
                              <div class="form-check form-check-inline m-0 text-start" title="Автоматически пометить выгруженные объекты как находящиеся в очереди подачи">
                                <input class="form-check-input" type="checkbox" id="export-auto-queue-check" checked>
                                <label class="form-check-label small text-muted" for="export-auto-queue-check" style="font-size: 11px;">
                                  ☑️ В очередь
                                </label>
                              </div>
                              <div class="form-check form-check-inline m-0 text-start" title="Включать уже поданные (синие) объекты в CSV выгрузку (для повторной генерации)">
                                <input class="form-check-input" type="checkbox" id="export-include-submitted-check">
                                <label class="form-check-label small text-muted" for="export-include-submitted-check" style="font-size: 11px;">
                                  + Поданные
                                </label>
                              </div>
                            </div>
                            <button type="button" class="btn btn-xs btn-outline-primary w-100 mt-1 py-1" id="btn-map-reset-queue" title="Сбросить статус 'В очереди' (синие точки) обратно в кандидаты (серые точки)">
                              <i class="bi bi-arrow-counterclockwise"></i> Сбросить синие (в кандидаты)
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Restricted Region Disclaimer Alert -->
                  <div id="map-restricted-alert" class="alert alert-warning border-0 shadow-sm d-none mb-3 py-2 px-3 small">
                    <div class="d-flex align-items-start gap-2">
                      <i class="bi bi-exclamation-triangle-fill fs-5 text-warning flex-shrink-0 mt-1"></i>
                      <div>
                        <strong>⚠️ Внимание: Региональное ограничение координационного комитета POTA (США)</strong><br>
                        <span>Международная программа Parks on the Air (POTA) зарегистрирована в США и строго подчиняется нормам американского законодательства. Добавление новых парков и регистрация радиоэкспедиций на территории Республики Крым, г. Севастополя, ДНР, ЛНР, Запорожской и Херсонской областей временно заблокированы регламентом POTA. Реестр ООПТ данных регионов сохранен в локальной базе и будет активирован при снятии ограничений со стороны руководства программы.</span>
                      </div>
                    </div>
                  </div>

                  <!-- Map Canvas -->
                  <div class="position-relative">
                    <div id="admin-oopt-pota-map" style="height: 640px; width: 100%; border-radius: 8px; border: 1px solid #dee2e6; z-index: 1;"></div>
                    
                    <!-- Floating Legend -->
                    <div class="card shadow-sm border-0 position-absolute bg-white bg-opacity-95 p-2 small" style="bottom: 25px; left: 15px; z-index: 1000; border-radius: 6px; font-size: 11px; max-width: 270px;">
                      <div class="fw-bold mb-1 text-muted text-uppercase" style="font-size: 10px;">Легенда карты</div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#28a745; border:1.5px solid #198754; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Зелёный:</strong> Парк POTA сопоставлен с ООПТ</span>
                      </div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#ffc107; border:1.5px solid #d39e00; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Оранжевый:</strong> Парк POTA без привязки к ООПТ</span>
                      </div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#0d6efd; border:1.5px solid #0a58ca; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Синий:</strong> В очереди на добавление (подано в POTA)</span>
                      </div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#adb5bd; border:1.5px solid #495057; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Серый:</strong> Свободный кандидат ООПТ (не в POTA)</span>
                      </div>
                      <hr class="my-1 text-muted opacity-25">
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#e0245e38; border:1.5px solid #d63384; border-radius:2px; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Малиновый:</strong> Границы ООПТ Минприроды</span>
                      </div>
                      <div class="d-flex align-items-center">
                        <span style="display:inline-block; width:12px; height:12px; background:#8957e5; border:1.5px solid #6f42c1; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Фиолетовый:</strong> Минприроды (смещение)</span>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Tab: POTA Regions Statistics -->
                <div class="tab-pane fade" id="list-regions" role="tabpanel" aria-labelledby="list-regions-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-geo-alt"></i> Статистика регионов POTA в РФ</h3>
                      <div class="text-muted small">
                        Анализ покрытия программы POTA по субъектам Российской Федерации: количество парков, уникальные активированные парки («заинтересованность»), активность радиосвязей и потенциальные кандидаты из реестра ООПТ.
                      </div>
                    </div>
                    <div class="d-flex gap-2">
                      <button type="button" class="btn btn-sm btn-outline-primary" id="btn-regions-refresh">
                        <i class="bi bi-arrow-clockwise"></i> Обновить
                      </button>
                      <button type="button" class="btn btn-sm btn-success" id="btn-regions-sync-pota" title="Скачать свежие парки с api.pota.app и обновить привязки">
                        <i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать с POTA
                      </button>
                    </div>
                  </div>

                  <!-- Regional KPI Cards -->
                  <div class="row g-2 mb-3">
                    <div class="col-6 col-md-2">
                      <div class="card bg-primary border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="all" title="Показать все регионы РФ">
                        <div class="small opacity-75"><i class="bi bi-geo-alt"></i> Всего парков POTA</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-total">...</div>
                        <div class="small opacity-75" style="font-size:11px;">в реестре РФ</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-success border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="mature" title="Фильтр: регионы с высоким покрытием (≥70% ООПТ — зрелый регион)">
                        <div class="small opacity-75"><i class="bi bi-award-fill"></i> Покрытие ООПТ (РФ)</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-coverage">...</div>
                        <div class="small opacity-75" style="font-size:11px;" id="reg-stat-mature-count">...</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-info border-0 shadow-sm h-100 p-2 text-center text-dark reg-kpi-card" data-filter="active" title="Фильтр: активные регионы (&ge;1 активации)">
                        <div class="small opacity-75"><i class="bi bi-broadcast-pin"></i> Активировано &ge;1 раз</div>
                        <div class="fs-4 fw-bold text-dark" id="reg-stat-activated">...</div>
                        <div class="small opacity-75" style="font-size:11px;" id="reg-stat-rate">...</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-secondary border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="unactivated" title="Фильтр: регионы с парками без активаций">
                        <div class="small opacity-75"><i class="bi bi-clock-history"></i> Не активировано</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-unactivated">...</div>
                        <div class="small opacity-75" style="font-size:11px;">ждут первой связи</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-danger border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="under10" title="Фильтр: регионы где менее 10 парков POTA (исключены ЗФИ и Ингушетия — 100% покрытия)">
                        <div class="small opacity-75"><i class="bi bi-exclamation-triangle-fill"></i> Менее 10 POTA</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-under10">...</div>
                        <div class="small opacity-75" style="font-size:11px;">приоритет развития</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-warning border-0 shadow-sm h-100 p-2 text-center text-dark reg-kpi-card" data-filter="all" data-sort="qsos_desc" title="Сортировка: регионы по общему числу QSO в эфире">
                        <div class="small opacity-75"><i class="bi bi-activity"></i> Всего связей (QSO)</div>
                        <div class="fs-4 fw-bold text-dark" id="reg-stat-qsos">...</div>
                        <div class="small opacity-75" style="font-size:11px;" id="reg-stat-activations-subtitle">...</div>
                      </div>
                    </div>
                  </div>

                  <!-- Filters & Search -->
                  <div class="card shadow-sm border-0 mb-3">
                    <div class="card-body p-2">
                      <div class="row g-2 align-items-center">
                        <div class="col-md-4">
                          <input type="text" class="form-control form-control-sm" id="reg-search-input" placeholder="🔍 Поиск региона или кода (RU-XX)...">
                        </div>
                        <div class="col-md-4">
                          <select class="form-select form-select-sm" id="reg-filter-select">
                            <option value="all">Все регионы РФ</option>
                            <option value="mature">🏆 Зрелый регион (≥70% покрытия ООПТ)</option>
                            <option value="low_coverage">⚠️ Низкое покрытие (&lt;20% ООПТ — молодой регион)</option>
                            <option value="under10">🔴 Менее 10 POTA (&lt;10 парков — приоритет)</option>
                            <option value="zero">⚪ Без парков (0 POTA)</option>
                            <option value="low">🟡 Мало парков (1–3 POTA)</option>
                            <option value="unactivated">⚪ Без активаций (0% связей)</option>
                            <option value="active">🟢 Активные регионы (&ge;1 активации)</option>
                          </select>
                        </div>
                        <div class="col-md-4">
                          <select class="form-select form-select-sm" id="reg-sort-select">
                            <option value="coverage_desc">Сортировка: Покрытие POTA (высокое &rarr; низкое, зрелые регионы)</option>
                            <option value="coverage_asc">Сортировка: Покрытие POTA (низкое &rarr; высокое, потенциал)</option>
                            <option value="parks_desc">Сортировка: Больше парков POTA</option>
                            <option value="parks_asc">Сортировка: Меньше парков POTA</option>
                            <option value="oopt_desc">Сортировка: Больше ООПТ в регионе</option>
                            <option value="rate_desc">Сортировка: По % активности (высокий &rarr; низкий)</option>
                            <option value="activations_desc">Сортировка: По числу активаций</option>
                            <option value="qsos_desc">Сортировка: По числу связей QSO</option>
                            <option value="name_asc">Сортировка: По названию (А &rarr; Я)</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Regions Table -->
                  <div class="table-responsive bg-white rounded shadow-sm">
                    <table class="table table-hover table-striped mb-0 align-middle">
                      <thead class="table-light">
                        <tr>
                          <th style="width: 85px;">Код POTA</th>
                          <th>Регион РФ</th>
                          <th class="text-center" style="width: 95px;">В POTA</th>
                          <th class="text-center" style="width: 95px;">В ООПТ</th>
                          <th style="width: 175px;">Покрытие POTA (Зрелость)</th>
                          <th class="text-center" style="width: 90px;">Активировано</th>
                          <th style="width: 140px;">Активность парков</th>
                          <th class="text-center" style="width: 85px;">Выездов</th>
                          <th class="text-center" style="width: 95px;">QSO</th>
                          <th class="text-end" style="width: 105px;">Действие</th>
                        </tr>
                      </thead>
                      <tbody id="regions-table-body">
                        <tr><td colspan="10" class="text-center text-muted py-4">Загрузка данных по регионам...</td></tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <!-- Tab: POTA Links Audit -->
                <div class="tab-pane fade" id="list-links" role="tabpanel" aria-labelledby="list-links-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-link-45deg"></i> Аудит ссылок парков POTA</h3>
                      <div class="text-muted small">
                        Анализ релевантности и проверка доступности сайтов российских парков (<a href="https://next.pota.app" target="_blank">POTA.app</a>). Приоритет координатора (Manu R2BBX): замена статей Википедии и временных ссылок на официальные реестры ООПТ (зеркало NextGIS).
                      </div>
                    </div>
                    <div class="d-flex gap-2 flex-wrap">
                      <button type="button" class="btn btn-sm btn-outline-danger ${auditStats.empty > 0 ? '' : 'd-none'}" id="btn-audit-copy-empty" title="Скопировать список парков без ссылок (Алярма для Manu R2BBX)">
                        <i class="bi bi-exclamation-octagon-fill"></i> <span id="btn-audit-copy-empty-text">Алярма: Без ссылок (${auditStats.empty})</span>
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-warning ${auditStats.wikipedia > 0 ? '' : 'd-none'}" id="btn-audit-copy-all-wiki" title="Скопировать предложения по замене ссылок Википедии на ООПТ">
                        <i class="bi bi-wikipedia"></i> <span id="btn-audit-copy-all-wiki-text">Замены Википедии (${auditStats.wikipedia})</span>
                      </button>
                      <button type="button" class="btn btn-sm btn-success ${(auditStats.empty > 0 || auditStats.wikipedia > 0 || auditStats.insecure_http > 0) ? '' : 'd-none'}" id="btn-audit-copy-full" title="Сформировать отчет проблемных ссылок для Manu R2BBX (Email / Telegram)">
                        <i class="bi bi-envelope-paper-fill"></i> <span id="btn-audit-copy-full-text">Полный отчет для Manu</span>
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-primary" id="btn-audit-refresh">
                        <i class="bi bi-arrow-clockwise"></i> Обновить
                      </button>
                    </div>
                  </div>

                  <!-- Audit KPI Cards -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-2 col-6">
                      <div class="card bg-primary border-0 shadow-sm h-100 p-2 text-center text-white audit-kpi-card" data-filter="all" style="cursor: pointer;" title="Показать все парки РФ">
                        <div class="small fw-semibold text-white-50"><i class="bi bi-tree"></i> Всего парков РФ</div>
                        <div class="fs-4 fw-bold text-white" id="audit-stat-total">551</div>
                      </div>
                    </div>
                    <div class="col-md-3 col-6">
                      <div class="card bg-warning border-0 shadow-sm h-100 p-2 text-center text-dark audit-kpi-card" data-filter="wikipedia" style="cursor: pointer;" title="Фильтр: парки со ссылками на Википедию (требуют замены)">
                        <div class="small fw-semibold text-dark-50"><i class="bi bi-exclamation-triangle-fill"></i> Википедия (на замену)</div>
                        <div class="fs-4 fw-bold" id="audit-stat-wiki">10</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-4">
                      <div class="card bg-secondary border-0 shadow-sm h-100 p-2 text-center text-white audit-kpi-card" data-filter="insecure_http" style="cursor: pointer;" title="Фильтр: ссылки на незащищенный HTTP">
                        <div class="small fw-semibold text-white-50"><i class="bi bi-unlock"></i> HTTP (не HTTPS)</div>
                        <div class="fs-4 fw-bold text-white" id="audit-stat-http">36</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-4">
                      <div class="card bg-danger border-0 shadow-sm h-100 p-2 text-center text-white audit-kpi-card" data-filter="empty" style="cursor: pointer;" title="Фильтр: парки без ссылок">
                        <div class="small fw-semibold text-white-50"><i class="bi bi-link-45deg"></i> Без ссылок</div>
                        <div class="fs-4 fw-bold text-white" id="audit-stat-empty">16</div>
                      </div>
                    </div>
                    <div class="col-md-3 col-4">
                      <div class="card bg-success border-0 shadow-sm h-100 p-2 text-center text-white audit-kpi-card" data-filter="replacement" style="cursor: pointer;" title="Фильтр: проблемные объекты с готовой официальной заменой из ООПТ РФ">
                        <div class="small fw-semibold text-white-50"><i class="bi bi-check2-all"></i> Готово замен в ООПТ</div>
                        <div class="fs-4 fw-bold text-white" id="audit-stat-replacements">106</div>
                      </div>
                    </div>
                  </div>

                  <!-- Search and Filter Bar -->
                  <div class="row g-2 mb-3 align-items-center">
                    <div class="col-md-5">
                      <input type="text" class="form-control form-control-sm" id="audit-search-input" placeholder="🔍 Поиск по референции (RU-0003), названию или домену...">
                    </div>
                    <div class="col-md-4">
                      <select class="form-select form-select-sm" id="audit-filter-select">
                        <option value="all">Все объекты (551)</option>
                        <option value="issues">Только с замечаниями (Википедия / HTTP / Пустые)</option>
                        <option value="wikipedia" selected>⚠️ Только Википедия (приоритет R2BBX)</option>
                        <option value="replacement">🌲 Только с готовой официальной заменой в ООПТ</option>
                        <option value="insecure_http">🔓 Только HTTP (незащищенные)</option>
                        <option value="empty">❌ Только без ссылки</option>
                      </select>
                    </div>
                    <div class="col-md-3 text-end">
                      <span class="small text-muted" id="audit-count-info">Загрузка данных...</span>
                    </div>
                  </div>

                  <!-- Audit Table -->
                  <div class="table-responsive">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light">
                        <tr>
                          <th style="width: 110px;">Референция</th>
                          <th style="width: 220px;">Название POTA</th>
                          <th>Текущая ссылка в POTA</th>
                          <th>Рекомендуемая официальная ссылка (ООПТ РФ)</th>
                          <th style="width: 140px;">Категория</th>
                          <th style="width: 140px;" class="text-center">Действия</th>
                        </tr>
                      </thead>
                      <tbody id="audit-table-body">
                        <tr><td colspan="6" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm text-primary"></span> Загрузка аудита ссылок...</td></tr>
                      </tbody>
                    </table>
                  </div>

                  <!-- Audit Pagination Bar -->
                  <div class="d-flex justify-content-between align-items-center mt-3 flex-wrap gap-2" id="audit-pagination-container">
                    <div class="d-flex align-items-center gap-2">
                      <span class="small text-muted" id="audit-pagination-info">Показано: 0 из 0</span>
                      <div class="d-flex align-items-center gap-1">
                        <label for="audit-page-size-select" class="small text-muted mb-0">Показывать по:</label>
                        <select class="form-select form-select-sm" id="audit-page-size-select" style="width: auto; padding: 2px 24px 2px 8px; font-size: 12px;">
                          <option value="50" selected>50</option>
                          <option value="100">100</option>
                          <option value="250">250</option>
                          <option value="500">500</option>
                        </select>
                      </div>
                    </div>
                    <nav aria-label="Пагинация аудита ссылок">
                      <ul class="pagination pagination-sm mb-0" id="audit-pagination-list"></ul>
                    </nav>
                  </div>
                </div>

                <!-- Tab: Services Health -->
                <div class="tab-pane fade" id="list-services" role="tabpanel" aria-labelledby="list-services-list">
                  <div class="d-flex flex-wrap justify-content-between align-items-center mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-activity text-primary"></i> Доступность внешних сервисов</h3>
                      <p class="text-muted small mb-0">Мониторинг доступности и времени отклика внешних реестров ООПТ, API кластера POTA и картографических серверов</p>
                    </div>
                    <div class="d-flex align-items-center gap-2 mt-2 mt-sm-0">
                      <span class="text-muted small" id="services-last-check-text">—</span>
                      <button type="button" class="btn btn-sm btn-primary" id="btn-refresh-services" onclick="checkAllServicesUI(true)">
                        <i class="bi bi-arrow-repeat"></i> Проверить все сервисы
                      </button>
                    </div>
                  </div>

                  <div id="services-summary-alert" class="alert alert-light border shadow-sm py-2.5 px-3 mb-3 d-flex align-items-center justify-content-between">
                    <div class="d-flex align-items-center gap-2">
                      <span class="spinner-border spinner-border-sm text-primary" id="services-spinner" role="status"></span>
                      <span id="services-summary-text" class="fw-semibold">Загрузка статуса сервисов...</span>
                    </div>
                    <span class="badge bg-secondary font-monospace" id="services-summary-pill">Проверка...</span>
                  </div>

                  <!-- Local Data Autonomy Shield -->
                  <div class="card border-0 shadow-sm mb-3" style="background: linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, rgba(59, 130, 246, 0.05) 100%); border: 1.5px solid rgba(16, 185, 129, 0.3) !important; border-radius: 14px;">
                    <div class="card-body p-3">
                      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                        <div class="d-flex align-items-center gap-2">
                          <div class="bg-success text-white rounded-circle d-flex align-items-center justify-content-center shadow-xs" style="width: 32px; height: 32px;">
                            <i class="bi bi-shield-fill-check fs-6"></i>
                          </div>
                          <div>
                            <h6 class="mb-0 fw-bold text-dark">Автономность локальной базы (Local Data Shield)</h6>
                            <small class="text-muted">Интерактивная карта и бот работают на 100% автономно из локальной базы SQLite</small>
                          </div>
                        </div>
                        <span class="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-2.5 py-1.5 fw-semibold font-monospace">
                          <i class="bi bi-check2-all me-1"></i> 100% АВТОНОМИЯ
                        </span>
                      </div>
                      
                      <div class="row g-2 text-center pt-2 border-top border-secondary border-opacity-10">
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">Реестр ООПТ РФ</div>
                            <div class="fw-bold text-success fs-5 my-0.5" id="autonomy-oopt-count">${autonomyStats.totalOopt.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-success bg-opacity-10 text-success px-1.5 py-0.5" style="font-size: 10px;">100% в базе</span></div>
                          </div>
                        </div>
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">Векторные границы</div>
                            <div class="fw-bold text-success fs-5 my-0.5" id="autonomy-boundaries-count">${autonomyStats.potaBoundaries.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-success bg-opacity-10 text-success px-1.5 py-0.5" style="font-size: 10px;">${autonomyStats.boundariesPercent}% от POTA</span></div>
                          </div>
                        </div>
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">GPS-координаты</div>
                            <div class="fw-bold text-primary fs-5 my-0.5" id="autonomy-coords-count">${autonomyStats.withCoords.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-primary bg-opacity-10 text-primary px-1.5 py-0.5" style="font-size: 10px;">${autonomyStats.coordsPercent}% центроидов</span></div>
                          </div>
                        </div>
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">Привязка к POTA</div>
                            <div class="fw-bold text-dark fs-5 my-0.5" id="autonomy-pota-count">${autonomyStats.potaParks.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-dark bg-opacity-10 text-dark px-1.5 py-0.5" style="font-size: 10px;">Связано с парками</span></div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="row g-3" id="services-cards-grid">
                    <div class="col-12 text-center py-5 text-muted">
                      <div class="spinner-border text-primary mb-2" role="status"></div>
                      <div>Опрос внешних сервисов...</div>
                    </div>
                  </div>
                </div>

                <!-- Tab: Console -->
                <div class="tab-pane fade" id="list-console" role="tabpanel" aria-labelledby="list-console-list">
                  <div class="d-flex justify-content-between align-items-center mb-2">
                    <h3>Live Консоль активности</h3>
                    <button class="btn btn-sm btn-outline-secondary" onclick="fetchLogs()">🔄 Обновить вручную</button>
                  </div>
                  <div id="log-container">Ожидание логов...</div>
                </div>

                <!-- Tab: Donations -->
                <div class="tab-pane fade" id="list-donations" role="tabpanel" aria-labelledby="list-donations-list">
                  <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-heart-fill text-danger"></i> Донаты и Стена признания</h3>
                      <div class="text-muted small">Модерация пожеланий и добровольных пожертвований со страницы <code>/donate</code></div>
                    </div>
                    <div class="d-flex align-items-center gap-2">
                      <a href="/donate" target="_blank" class="btn btn-sm btn-outline-primary">
                        <i class="bi bi-box-arrow-up-right"></i> Открыть /donate
                      </a>
                      <button type="button" class="btn btn-sm btn-outline-secondary" onclick="window.location.reload()">
                        <i class="bi bi-arrow-clockwise"></i> Обновить
                      </button>
                    </div>
                  </div>

                  <!-- KPI Stats row -->
                  <div class="row g-3 mb-4">
                    <div class="col-sm-4">
                      <div class="card border-warning border-opacity-50 shadow-sm h-100">
                        <div class="card-body py-3">
                          <div class="text-secondary small fw-semibold text-uppercase">Ожидают модерации</div>
                          <div class="fs-3 fw-bold text-warning" id="admin-donations-pending-count">${pendingDonationsCount}</div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-4">
                      <div class="card border-success border-opacity-50 shadow-sm h-100">
                        <div class="card-body py-3">
                          <div class="text-secondary small fw-semibold text-uppercase">Одобрено на Стене</div>
                          <div class="fs-3 fw-bold text-success" id="admin-donations-approved-count">${approvedDonationsCount}</div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-4">
                      <div class="card border-info border-opacity-50 shadow-sm h-100">
                        <div class="card-body py-3">
                          <div class="text-secondary small fw-semibold text-uppercase">Сумма подтверждённых</div>
                          <div class="fs-3 fw-bold text-info">${totalDonationsSum.toLocaleString('ru-RU')} ₽</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Donations table -->
                  <div class="card shadow-sm border-0">
                    <div class="card-header bg-white py-3 border-bottom d-flex justify-content-between align-items-center">
                      <h5 class="mb-0 fw-bold">Все записи (${allDonations.length})</h5>
                    </div>
                    <div class="table-responsive">
                      <table class="table table-hover align-middle mb-0">
                        <thead class="table-light">
                          <tr>
                            <th style="width: 50px;">#</th>
                            <th>Имя / Позывной</th>
                            <th>Роль</th>
                            <th>Сумма & Вариант</th>
                            <th>Сообщение на стену</th>
                            <th>Статус</th>
                            <th>Дата</th>
                            <th style="width: 120px;">Действия</th>
                          </tr>
                        </thead>
                        <tbody id="donations-table-body">
                          ${allDonations.length > 0 ? allDonations.map(generateDonationRow).join('') : '<tr><td colspan="8" class="text-center py-4 text-muted">Записей пока нет</td></tr>'}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

              </div>
        </div>

        <!-- Modal: POTA Park Submitter -->
        <div class="modal fade" id="modal-pota-submitter" tabindex="-1" aria-labelledby="modalSubmitterLabel" aria-hidden="true">
          <div class="modal-dialog modal-lg modal-dialog-centered">
            <div class="modal-content shadow-lg border-0">
              <div class="modal-header bg-success text-white">
                <h5 class="modal-title" id="modalSubmitterLabel"><i class="bi bi-tree-fill"></i> 🌲 POTA Park Submitter — Подготовка заявки на новый парк</h5>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body p-3">
                <div id="subm-reorganized-alert-container"></div>
                <div class="alert alert-info py-2 px-3 small mb-3">
                  <i class="bi bi-info-circle-fill"></i> <strong>Правила подачи координатору POTA (Manu R2BBX):</strong> Название парка указывается чистым (без слов «Заказник», «Памятник природы»), а статус — в поле статуса. Если территория расположена на границе нескольких регионов — указываются все регионы через запятую.
                </div>
                <div id="subm-pota-badge-container"></div>
                <form id="form-pota-submitter">
                  <input type="hidden" id="subm-nid">
                  <div class="row g-2 mb-2">
                    <div class="col-md-7">
                      <label class="form-label small fw-bold mb-1">1. Название парка/ООПТ (RU):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace fw-bold" id="subm-name" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-name" title="Скопировать название (RU)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="form-text small text-muted">Собственное имя без бюрократических приставок и кавычек</div>
                    </div>
                    <div class="col-md-5">
                      <div class="d-flex justify-content-between align-items-center mb-1">
                        <label class="form-label small fw-bold mb-0">2. Название для POTA (EN):</label>
                        <button type="button" class="btn btn-xs btn-outline-success py-0 px-1" style="font-size:10px;" id="btn-ai-translate" onclick="runAiTranslateAdmin()"><i class="bi bi-stars"></i> AI перевод</button>
                      </div>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace text-success fw-bold" id="subm-name-en" placeholder="Lakeside (Priozernyy)" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-name-en" title="Скопировать название для POTA (EN)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="form-text small text-muted">Формат координатора POTA: Перевод (Транслитерация)</div>
                    </div>
                  </div>

                  <div class="row g-2 mb-2">
                    <div class="col-md-5">
                      <label class="form-label small fw-bold mb-1">3. Статус ООПТ для POTA (EN):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace text-success fw-bold" id="subm-status-en" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-status-en" title="Скопировать тип парка для POTA (EN)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="d-flex flex-wrap gap-1 mt-1">
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Natural Monument">Natural Monument</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="State Natural Reserve">State Natural Reserve</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="State Nature Preserve">State Nature Preserve</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="National Park">National Park</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Nature Park">Nature Park</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Botanical Gardens">Botanical Gardens</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Reserve">Reserve</button>
                        <button type="button" class="btn btn-xs btn-outline-success py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="UNESCO Biosphere Reserve">🌿 UNESCO Biosphere Reserve</button>
                      </div>
                      <div id="subm-int-status-badge" class="mt-1.5" style="display:none;"></div>
                    </div>
                    <div class="col-md-7">
                      <label class="form-label small fw-bold mb-1">4. Статус (парк/ООПТ и т.п.) (RU):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control form-control-sm" id="subm-status" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-status" title="Скопировать статус (RU)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="form-text small text-muted">Официальная категория в РФ со значением</div>
                    </div>
                  </div>

                  <div class="row g-2 mb-2">
                    <div class="col-md-6">
                      <label class="form-label small fw-bold mb-1">5. DX Entity (POTA):</label>
                      <select class="form-select form-select-sm" id="subm-dx-entity">
                        <option value="European Russia (RU)">🇪🇺 European Russia (RU)</option>
                        <option value="Asiatic Russia (RU)">🌏 Asiatic Russia (RU)</option>
                        <option value="Kaliningrad (RU)">🏰 Kaliningrad (RU)</option>
                        <option value="Franz Josef Land (RU)">❄️ Franz Josef Land (RU)</option>
                      </select>
                    </div>
                    <div class="col-md-6">
                      <label class="form-label small fw-bold mb-1">6. Локация POTA (ISO): <span id="subm-location-badge"></span></label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace fw-bold" id="subm-location-code" placeholder="RU-ST или RU-MOS, RU-MOW">
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-location-code" title="Скопировать локацию POTA"><i class="bi bi-clipboard"></i></button>
                      </div>
                    </div>
                  </div>

                  <div class="row g-2 mb-2">
                    <div class="col-md-3">
                      <label class="form-label small fw-bold mb-1">7. Широта (Lat):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace" id="subm-lat" placeholder="например: 55.8821" onclick="this.select()" onfocus="this.select()" style="user-select: text !important; -webkit-user-select: text !important;">
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-lat" title="Скопировать широту"><i class="bi bi-clipboard"></i></button>
                      </div>
                    </div>
                    <div class="col-md-3">
                      <label class="form-label small fw-bold mb-1">8. Долгота (Lon):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace" id="subm-lon" placeholder="например: 37.7812" onclick="this.select()" onfocus="this.select()" style="user-select: text !important; -webkit-user-select: text !important;">
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-lon" title="Скопировать долготу"><i class="bi bi-clipboard"></i></button>
                      </div>
                    </div>
                    <div class="col-md-2 d-flex align-items-end">
                      <button type="button" id="btn-subm-open-map" class="btn btn-sm btn-outline-primary w-100" title="Интерактивный выбор и уточнение координат на карте">
                        <i class="bi bi-pin-map-fill"></i> На карте
                      </button>
                    </div>
                    <div class="col-md-2 d-flex align-items-end">
                      <a href="#" id="subm-yandex-link" target="_blank" class="btn btn-sm btn-outline-warning w-100">
                        <i class="bi bi-geo-alt"></i> <span id="subm-yandex-text">Яндекс.Карты</span>
                      </a>
                    </div>
                    <div class="col-md-2 d-flex align-items-end">
                      <a href="#" id="subm-rusoir-link" target="_blank" class="btn btn-sm btn-outline-success w-100" title="Открыть объект или поиск в базе RusOIR (rusoir.com)">
                        <i class="bi bi-tree"></i> <span id="subm-rusoir-text">RusOIR</span>
                      </a>
                    </div>
                  </div>
                  <div class="form-text small text-muted mb-2 mt-0" style="font-size:11px;">
                    <i class="bi bi-magic text-primary"></i> <b>Умная вставка:</b> скопируйте координаты в Яндекс.Картах (правой кнопкой ➔ «Скопировать координаты») и вставьте в любое поле — бот автоматически разделит их на Широту и Долготу.
                  </div>

                  <div class="mb-2">
                    <label class="form-label small fw-bold mb-1">9. Регион России:</label>
                    <div class="input-group input-group-sm">
                      <input type="text" class="form-control form-control-sm" id="subm-region" required>
                      <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-region" title="Скопировать регион"><i class="bi bi-clipboard"></i></button>
                    </div>
                    <div class="form-text small text-muted">Для межрегиональных объектов указываются все субъекты через запятую (например: <i>Москва, Московская область</i>)</div>
                  </div>

                  <div class="mb-2">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <label class="form-label small fw-bold mb-0">10. Сайт объекта, ссылка:</label>
                      <div class="d-flex gap-1">
                        <button type="button" class="btn btn-xs btn-outline-success py-0 px-1.5" style="font-size:11px;" id="btn-set-link-nextgis" title="Установить ссылку NextGIS зеркала (приоритет R2BBX)">NextGIS (R2BBX)</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1.5" style="font-size:11px;" id="btn-set-link-custom" title="Ввести собственный сайт парка или заповедника">Свой сайт</button>
                      </div>
                    </div>
                    <div class="input-group input-group-sm">
                      <input type="text" class="form-control" id="subm-site" placeholder="https://ooptaari.nextgis.ru/node/... или сайт парка" required>
                      <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-site" title="Скопировать ссылку"><i class="bi bi-clipboard"></i></button>
                      <button class="btn btn-outline-primary" type="button" id="btn-save-subm-site" title="Сохранить ссылку в базу данных для этого ООПТ"><i class="bi bi-save"></i> Сохранить</button>
                    </div>
                    <div id="subm-site-notice" class="mt-1" style="display:none;"></div>
                    <div class="form-text small text-muted">Приоритет: собственный сайт парка или NextGIS по требованию R2BBX. Википедия, VK и коммерческие ресурсы не принимаются.</div>
                  </div>

                  <div class="mb-3">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <label class="form-label small fw-bold mb-0">11. Уточнение / Comments (не обязательно):</label>
                      <span id="subm-clarify-counter" class="badge bg-light text-secondary border font-monospace" style="font-size: 11px;">0 / 255</span>
                    </div>
                    <div class="d-flex flex-wrap gap-1 mb-1.5">
                      <button type="button" class="btn btn-outline-info clarify-preset-btn" style="font-size: 11px; padding: 2px 7px;" data-text="Частично/полностью на частной территории: активация с ближайшей прилегающей парковки или места отдыха." title="Вставить шаблон">+ Частная территория</button>
                      <button type="button" class="btn btn-outline-secondary clarify-preset-btn" style="font-size: 11px; padding: 2px 7px;" data-text="Природный памятник / отдельный точечный объект." title="Вставить шаблон">+ Точечный объект</button>
                      <button type="button" class="btn btn-outline-secondary clarify-preset-btn" style="font-size: 11px; padding: 2px 7px;" data-text="Границы по материалам лесоустройства / кадастра." title="Вставить шаблон">+ Кадастр / Границы</button>
                    </div>
                    <div class="input-group input-group-sm">
                      <textarea class="form-control form-control-sm" id="subm-clarify" rows="3" placeholder="Границы, кластерные участки, вложенные ООПТ (строгий лимит 255 символов)"></textarea>
                      <button class="btn btn-outline-secondary btn-copy-coord d-flex align-items-center justify-content-center" type="button" data-target="subm-clarify" title="Скопировать уточнение / comments"><i class="bi bi-clipboard"></i></button>
                    </div>
                    <div class="form-text small text-muted">Строгий лимит админки координатора POTA: не более 255 символов на всё поле.</div>
                  </div>

                  <div class="card bg-light border-success">
                    <div class="card-header bg-success-subtle py-1.5 px-3 small fw-bold d-flex justify-content-between align-items-center">
                      <span>📋 Готовый текст заявки для отправки R2BBX:</span>
                      <button type="button" class="btn btn-sm btn-success" id="btn-copy-submitter">
                        <i class="bi bi-clipboard-check"></i> Скопировать в буфер
                      </button>
                    </div>
                    <div class="card-body p-2">
                      <pre class="mb-0 font-monospace small bg-white p-2.5 border rounded" id="subm-preview" style="white-space: pre-wrap; user-select: all; font-size: 12px;"></pre>
                    </div>
                  </div>
                </form>
              </div>
              <div class="modal-footer py-2 px-3 bg-light d-flex justify-content-between">
                <span class="text-muted small" id="subm-coords-status"></span>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Закрыть</button>
                  <button type="button" class="btn btn-outline-primary btn-sm" id="btn-email-submitter" title="Открыть почтовую программу с готовой заявкой для Manu R2BBX"><i class="bi bi-envelope-fill"></i> Отправить на Email</button>
                  <button type="button" class="btn btn-success btn-sm" id="btn-copy-submitter-bottom"><i class="bi bi-clipboard-check"></i> Скопировать готовую заявку</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Modal: Leaflet Interactive Coordinate Picker -->
        <div class="modal fade" id="modal-coord-picker" tabindex="-1" aria-labelledby="modalCoordPickerLabel" aria-hidden="true" style="z-index: 1060;">
          <div class="modal-dialog modal-lg modal-dialog-centered">
            <div class="modal-content shadow-lg border-0">
              <div class="modal-header bg-primary text-white py-2 px-3">
                <h6 class="modal-title mb-0" id="modalCoordPickerLabel"><i class="bi bi-pin-map-fill"></i> Интерактивный выбор координат для заявки</h6>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body p-2">
                <div class="d-flex justify-content-between align-items-center mb-2 px-1">
                  <small class="text-muted"><i class="bi bi-info-circle"></i> Перетащите маркер 📍 или кликните по карте в нужную точку парка (въезд, парковка, поляна для антенны).</small>
                  <div class="d-flex align-items-center gap-1.5 flex-shrink-0">
                    <div class="badge bg-dark font-monospace fs-6 px-2.5 py-1.5" id="picker-coords-display" style="user-select: text !important; -webkit-user-select: text !important; cursor: text;">Широта: 0.0000 | Долгота: 0.0000</div>
                    <button type="button" class="btn btn-sm btn-outline-secondary py-1 px-2" id="btn-copy-picker-coords" title="Скопировать координаты"><i class="bi bi-clipboard"></i></button>
                  </div>
                </div>
                  <style>
                    #coord-picker-map .leaflet-control-attribution,
                    .leaflet-control-attribution {
                      display: none !important;
                    }
                  </style>
                  <div id="coord-picker-map" style="height: 440px; border-radius: 6px; border: 1px solid #ced4da;"></div>
              </div>
              <div class="modal-footer py-2 px-3 bg-light d-flex justify-content-between">
                <span class="text-muted small" id="picker-status-info">Кликните по карте для перемещения маркера</span>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Отмена</button>
                  <button type="button" class="btn btn-success btn-sm" id="btn-apply-coords"><i class="bi bi-check2-circle"></i> Применить координаты</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Modal: OOPT vs POTA Match Diagnostics & Inspector -->
        <div class="modal fade" id="modal-oopt-diagnostics" tabindex="-1" aria-labelledby="modalDiagnosticsLabel" aria-hidden="true" style="z-index: 1065;">
          <div class="modal-dialog modal-lg modal-dialog-centered">
            <div class="modal-content shadow-lg border-0">
              <div class="modal-header bg-dark text-white py-2 px-3">
                <h6 class="modal-title mb-0" id="modalDiagnosticsLabel">
                  <i class="bi bi-search"></i> 🔬 Инспектор сопоставления ООПТ и POTA
                </h6>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body p-3">
                <!-- Search / Select inputs -->
                <div class="card bg-light border-0 mb-3 p-2">
                  <div class="row g-2 align-items-center">
                    <div class="col-md-5">
                      <div class="input-group input-group-sm">
                        <span class="input-group-text bg-white fw-bold">NID ООПТ</span>
                        <input type="number" class="form-control font-monospace" id="diag-input-nid" placeholder="например, 23420">
                      </div>
                    </div>
                    <div class="col-md-5">
                      <div class="input-group input-group-sm">
                        <span class="input-group-text bg-white fw-bold">POTA Реф</span>
                        <input type="text" class="form-control font-monospace text-uppercase" id="diag-input-ref" placeholder="например, RU-0153">
                      </div>
                    </div>
                    <div class="col-md-2">
                      <button type="button" class="btn btn-primary btn-sm w-100" id="btn-run-diagnostics">
                        <i class="bi bi-play-fill"></i> Анализ
                      </button>
                    </div>
                  </div>
                </div>

                <div id="diag-loading" class="text-center py-4" style="display: none;">
                  <div class="spinner-border text-primary spinner-border-sm" role="status"></div>
                  <span class="ms-2 small text-muted">Анализ критериев сопоставления...</span>
                </div>

                <div id="diag-content" style="display: none;">
                  <!-- Verdict Banner -->
                  <div id="diag-verdict-alert" class="alert mb-3 py-2 px-3 small fw-bold"></div>

                  <!-- Two Columns Comparison -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-6">
                      <div class="card h-100 border-success-subtle bg-light-subtle">
                        <div class="card-header py-1 px-2 bg-success text-white small fw-bold d-flex justify-content-between align-items-center">
                          <span>🌲 Объект ООПТ РФ</span>
                          <span id="diag-oopt-nid-badge" class="badge bg-white text-success font-monospace"></span>
                        </div>
                        <div class="card-body p-2 small">
                          <div class="fw-bold mb-1 text-success" id="diag-oopt-title" style="font-size: 13px;"></div>
                          <div class="text-muted mb-1" id="diag-oopt-cat"></div>
                          <div class="text-muted mb-1" id="diag-oopt-ate"></div>
                          <div class="text-muted mb-1" id="diag-oopt-coords"></div>
                          <div class="mt-2" id="diag-oopt-links"></div>
                        </div>
                      </div>
                    </div>

                    <div class="col-md-6">
                      <div class="card h-100 border-primary-subtle bg-light-subtle">
                        <div class="card-header py-1 px-2 bg-primary text-white small fw-bold d-flex justify-content-between align-items-center">
                          <span>📡 Парк POTA</span>
                          <span id="diag-pota-ref-badge" class="badge bg-white text-primary font-monospace"></span>
                        </div>
                        <div class="card-body p-2 small">
                          <div class="fw-bold mb-1 text-primary" id="diag-pota-name" style="font-size: 13px;"></div>
                          <div class="text-muted mb-1" id="diag-pota-loc"></div>
                          <div class="text-muted mb-1" id="diag-pota-coords"></div>
                          <div class="mt-2" id="diag-pota-links"></div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Distance & Scoring Details -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-5">
                      <div class="card h-100 border">
                        <div class="card-header py-1 px-2 bg-light small fw-bold">
                          📍 Дистанция между точками
                        </div>
                        <div class="card-body p-2 small" id="diag-distance-box"></div>
                      </div>
                    </div>
                    <div class="col-md-7">
                      <div class="card h-100 border">
                        <div class="card-header py-1 px-2 bg-light small fw-bold">
                          ⚖️ Детализация скоринга (Порог: 45)
                        </div>
                        <div class="card-body p-2 small" id="diag-scoring-box"></div>
                      </div>
                    </div>
                  </div>

                  <!-- Token Comparison Table -->
                  <div class="card border">
                    <div class="card-header py-1 px-2 bg-light small fw-bold">
                      🔤 Анализ токенов и совпадений слов
                    </div>
                    <div class="card-body p-2 small">
                      <div id="diag-tokens-matches"></div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="modal-footer py-2 px-3 bg-light d-flex justify-content-between">
                <div id="diag-action-buttons" class="d-flex gap-2"></div>
                <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Закрыть</button>
              </div>
            </div>
          </div>
        </div>

        <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js"></script>
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <script>
          let Toast;
          if (typeof Swal !== 'undefined') {
            Toast = Swal.mixin({
              toast: true,
              position: 'top-end',
              showConfirmButton: false,
              timer: 5000,
              timerProgressBar: true,
              didOpen: (toast) => {
                toast.onmouseenter = Swal.stopTimer;
                toast.onmouseleave = Swal.resumeTimer;
              }
            });
          }

          // Open tab from URL hash if present
          if (window.location.hash) {
            const triggerEl = document.querySelector('a[href="' + window.location.hash + '"]');
            if (triggerEl) {
              const tab = new bootstrap.Tab(triggerEl);
              tab.show();
            }
          }

          // Update hash when a tab is clicked
          const tabEls = document.querySelectorAll('a[data-bs-toggle="list"]');
          tabEls.forEach(el => {
            el.addEventListener('shown.bs.tab', event => {
              window.history.replaceState(null, null, event.target.hash);
            });
          });

          // Global Leaflet map card collapse/expand handler
          window.toggleOoptCardCollapse = function(el, e) {
            if (e) {
              if (typeof e.stopPropagation === 'function') e.stopPropagation();
              if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
              if (typeof e.preventDefault === 'function') e.preventDefault();
            }
            if (!el) return;
            var card = el.closest('.oopt-map-card');
            if (!card) {
              var popupContent = el.closest('.leaflet-popup-content') || el.closest('.leaflet-popup');
              if (popupContent) card = popupContent.querySelector('.oopt-map-card');
            }
            if (!card) {
              card = document.querySelector('.leaflet-popup-pane .oopt-map-card');
            }
            if (!card) return;

            // Debounce guard to prevent double-toggle if both capture and inline fire
            var now = Date.now();
            if (card._lastToggle && (now - card._lastToggle < 300)) return;
            card._lastToggle = now;

            var collapsedBar = card.querySelector('.popup-collapsed-bar');
            var expandedContent = card.querySelector('.popup-expanded-content');
            if (!collapsedBar || !expandedContent) return;

            var isCurrentlyCollapsed = (collapsedBar.style.display !== 'none');
            var popupContentNode = card.closest('.leaflet-popup-content');

            if (isCurrentlyCollapsed) {
              // Expand
              expandedContent.style.display = 'block';
              collapsedBar.style.display = 'none';
              if (popupContentNode) {
                popupContentNode.style.width = '';
                popupContentNode.style.minWidth = '';
              }
            } else {
              // Collapse
              expandedContent.style.display = 'none';
              collapsedBar.style.display = 'flex';
              if (popupContentNode) {
                popupContentNode.style.width = 'auto';
                popupContentNode.style.minWidth = 'unset';
              }
            }

            var map = window.adminOoptMap;
            if (map && map._popup && typeof map._popup.update === 'function') {
              map._popup.update();
            }
          };

          window.zoomOoptBoundary = function(e) {
            if (e) {
              if (typeof e.stopPropagation === 'function') e.stopPropagation();
              if (typeof e.preventDefault === 'function') e.preventDefault();
            }
            var grp = window.mapBoundaryGroup;
            var map = window.adminOoptMap;
            if (grp && grp.getLayers().length > 0 && map) {
              try {
                map.fitBounds(grp.getBounds(), { padding: [30, 30], maxZoom: 15 });
              } catch (_) {}
            }
          };

          // Global capture listener catches popup clicks across all Leaflet layers
          document.addEventListener('click', function(e) {
            var btn = e.target.closest('.btn-toggle-card-collapse');
            var bar = !btn && e.target.closest('.popup-collapsed-bar');
            if (btn || bar) {
              window.toggleOoptCardCollapse(btn || bar, e);
            }
            var zoomBtn = e.target.closest('.btn-zoom-boundary');
            if (zoomBtn) {
              window.zoomOoptBoundary(e);
            }
          }, true);

          async function approveUserBtn(btn) {
            const id = btn.getAttribute('data-id');
            try {
              const res = await fetch('/approve/' + id, { method: 'POST' });
              if (res.ok) {
                if (Toast) Toast.fire({ icon: 'success', title: 'Заявка одобрена!' });
                setTimeout(() => window.location.reload(), 500);
              }
            } catch (e) {
              if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка' });
            }
          }

          async function rejectUserBtn(btn) {
            const id = btn.getAttribute('data-id');
            let isConfirmed = false;
            let reason = 'Причина не указана';
            
            if (typeof Swal === 'undefined') {
              const r = prompt('Причина отклонения:');
              if (r === null) return;
              isConfirmed = true;
              reason = r;
            } else {
              const result = await Swal.fire({
                title: 'Отклонить заявку',
                input: 'text',
                inputLabel: 'Причина отклонения:',
                inputPlaceholder: 'Введите причину...',
                showCancelButton: true,
                confirmButtonColor: '#d33'
              });
              isConfirmed = result.isConfirmed;
              reason = result.value || 'Причина не указана';
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/reject/' + id, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ reason })
                });
                if (res.ok) {
                  const row = document.getElementById('user-row-' + id);
                  if (row) { row.classList.add('spot-row-leave'); setTimeout(() => row.remove(), 500); }
                  if (Toast) Toast.fire({ icon: 'success', title: 'Заявка отклонена' });
                }
              } catch (e) {
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сервера' });
              }
            }
          }

          async function deleteUserBtn(btn) {
            const id = btn.getAttribute('data-id');
            let isConfirmed = false;
            if (typeof Swal === 'undefined') {
              isConfirmed = confirm('Удалить пользователя из БД навсегда?');
            } else {
              const result = await Swal.fire({
                title: 'Удалить пользователя?',
                text: 'Пользователь будет навсегда удален из БД!',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#d33',
                confirmButtonText: 'Да, удалить!'
              });
              isConfirmed = result.isConfirmed;
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/delete-user/' + id, { method: 'POST' });
                if (res.ok) {
                  const row = document.getElementById('user-row-' + id);
                  if (row) { row.classList.add('spot-row-leave'); setTimeout(() => row.remove(), 500); }
                  if (Toast) Toast.fire({ icon: 'success', title: 'Пользователь удален' });
                }
              } catch(e) {
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка удаления' });
              }
            }
          }

          async function approveDonation(id) {
            try {
              const res = await fetch('/api/admin/donations/' + id + '/approve', { method: 'POST' });
              if (res.ok) {
                if (Toast) Toast.fire({ icon: 'success', title: 'Донат #' + id + ' одобрен на стене!' });
                const statusCell = document.getElementById('donation-status-' + id);
                if (statusCell) statusCell.innerHTML = '<span class="badge bg-success">Одобрено</span>';
                const row = document.getElementById('donation-row-' + id);
                if (row) row.classList.remove('table-warning', 'bg-opacity-10');
                decrementPendingDonations();
              } else {
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка одобрения' });
              }
            } catch (e) {
              if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сети' });
            }
          }

          async function rejectDonation(id) {
            try {
              const res = await fetch('/api/admin/donations/' + id + '/reject', { method: 'POST' });
              if (res.ok) {
                if (Toast) Toast.fire({ icon: 'info', title: 'Донат #' + id + ' отклонён' });
                const statusCell = document.getElementById('donation-status-' + id);
                if (statusCell) statusCell.innerHTML = '<span class="badge bg-secondary">Отклонено</span>';
                const row = document.getElementById('donation-row-' + id);
                if (row) row.classList.remove('table-warning', 'bg-opacity-10');
                decrementPendingDonations();
              } else {
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка отклонения' });
              }
            } catch (e) {
              if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сети' });
            }
          }

          async function deleteDonation(id) {
            let isConfirmed = false;
            if (typeof Swal !== 'undefined') {
              const res = await Swal.fire({
                title: 'Удалить запись #' + id + '?',
                text: 'Это действие необратимо!',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#d33',
                cancelButtonText: 'Отмена',
                confirmButtonText: 'Да, удалить'
              });
              isConfirmed = res.isConfirmed;
            } else {
              isConfirmed = confirm('Удалить запись #' + id + '?');
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/api/admin/donations/' + id + '/delete', { method: 'POST' });
                if (res.ok) {
                  const row = document.getElementById('donation-row-' + id);
                  if (row) {
                    row.classList.add('spot-row-leave');
                    setTimeout(() => row.remove(), 400);
                  }
                  if (Toast) Toast.fire({ icon: 'success', title: 'Запись удалена' });
                  decrementPendingDonations();
                } else {
                  if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка удаления' });
                }
              } catch (e) {
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сети' });
              }
            }
          }

          function decrementPendingDonations() {
            const countEl = document.getElementById('admin-donations-pending-count');
            const badge = document.getElementById('donations-pending-badge');
            if (countEl) {
              let cur = parseInt(countEl.innerText, 10) || 0;
              if (cur > 0) cur--;
              countEl.innerText = cur;
              if (badge) {
                badge.innerText = cur;
                if (cur === 0) badge.classList.add('d-none');
              }
            }
          }

          async function deleteSpotBtn(btn) {
            try {
              const id = btn.getAttribute('data-id');
              const source = btn.getAttribute('data-source');
              const hasMsgId = !!btn.getAttribute('data-msg');
              
              console.log('Delete button clicked for spot:', id, source, hasMsgId);

              let warningHtml = 'Спот будет удален из <b>нашей локальной базы данных SQLite</b>.<br>';
              if (hasMsgId) {
                warningHtml += 'Сообщение также будет <b>удалено и откреплено из Telegram-канала</b>.<br>';
              } else {
                warningHtml += '<span class="text-muted small">(В Telegram-канале сообщение отсутствует либо уже удалено)</span><br>';
              }
              if (source === 'cluster' || source === 'cluster_muted') {
                warningHtml += '<br><span style="color: #d33;"><b>Внимание:</b> Это глобальный спот из кластера POTA. Мы не можем удалить его с сайта <i>pota.app</i> (API не позволяет). Он удалится только у нас.</span>';
              }

              let isConfirmed = false;
              if (typeof Swal === 'undefined') {
                const plainText = warningHtml.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
                isConfirmed = confirm("Удалить спот?\\n\\n" + plainText);
              } else {
                const result = await Swal.fire({
                  title: 'Удалить спот?',
                  html: warningHtml,
                  icon: 'warning',
                  showCancelButton: true,
                  confirmButtonColor: '#d33',
                  cancelButtonColor: '#6c757d',
                  confirmButtonText: 'Да, удалить!',
                  cancelButtonText: 'Отмена'
                });
                isConfirmed = result.isConfirmed;
              }

              if (isConfirmed) {
                const row = document.getElementById('spot-row-' + id);
                if (row) row.classList.add('spot-row-leave');
                
                const res = await fetch('/spots/delete/' + id, { method: 'POST' });
                if (res.ok) {
                  if (row) setTimeout(() => row.remove(), 500);
                  if (Toast) Toast.fire({ icon: 'success', title: 'Спот успешно удален!' });
                  else alert('Спот успешно удален!');
                } else {
                  throw new Error('Server error: ' + res.status);
                }
              }
            } catch (err) {
              console.error('Delete spot error:', err);
              const id = btn.getAttribute('data-id');
              const row = document.getElementById('spot-row-' + id);
              if (row) row.classList.remove('spot-row-leave');
              if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка при удалении спота' });
              else alert('Ошибка при удалении спота');
            }
          }

          async function clearAllSpots() {
            let isConfirmed = false;
            if (typeof Swal === 'undefined') {
              isConfirmed = confirm('Очистить все споты из локальной БД SQLite?');
            } else {
              const result = await Swal.fire({
                title: 'Очистить все споты из БД?',
                html: 'Все записи о спотах будут <b>безвозвратно удалены из локальной базы данных SQLite</b>.<br><small class="text-muted">(Сообщения в Telegram-канале при этом не затрагиваются)</small>',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#d33',
                cancelButtonColor: '#6c757d',
                confirmButtonText: 'Да, очистить всё!',
                cancelButtonText: 'Отмена'
              });
              isConfirmed = result.isConfirmed;
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/api/spots/clear-all', { method: 'POST' });
                if (res.ok) {
                  if (Toast) Toast.fire({ icon: 'success', title: 'База спотов очищена!' });
                  else alert('База спотов очищена!');
                  loadSpots();
                } else {
                  throw new Error('Server error: ' + res.status);
                }
              } catch (err) {
                console.error('Clear all spots error:', err);
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка при очистке спотов' });
                else alert('Ошибка при очистке спотов');
              }
            }
          }

          async function muteSpotCallsign(btn) {
            const callsign = (btn.getAttribute('data-callsign') || '').trim().toUpperCase();
            if (!callsign) return;

            let reason = 'Спам из ленты спотов';
            let isConfirmed = false;

            if (typeof Swal === 'undefined') {
              const inputReason = prompt('Внести позывной ' + callsign + ' в список исключений вещания (бан)? Укажите причину:', reason);
              if (inputReason !== null) {
                reason = inputReason.trim() || reason;
                isConfirmed = true;
              }
            } else {
              const result = await Swal.fire({
                title: 'Внести ' + callsign + ' в бан?',
                text: 'Позывной ' + callsign + ' будет добавлен в список исключений вещания. Его споты перестанут транслироваться в Telegram-канал и группу.',
                input: 'text',
                inputValue: reason,
                inputLabel: 'Причина внесения в исключения:',
                showCancelButton: true,
                confirmButtonColor: '#ffc107',
                confirmButtonText: 'Внести в исключения',
                cancelButtonText: 'Отмена'
              });
              if (result.isConfirmed) {
                reason = (result.value || '').trim() || reason;
                isConfirmed = true;
              }
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/admin/muted-callsigns/add-ajax', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ callsign, reason })
                });
                if (res.ok) {
                  btn.className = 'btn btn-sm btn-secondary disabled me-1';
                  btn.innerHTML = '🔇 В бане';
                  btn.disabled = true;
                  if (Toast) Toast.fire({ icon: 'success', title: 'Позывной ' + callsign + ' добавлен в бан вещания!' });
                  else alert('Позывной ' + callsign + ' добавлен в бан вещания!');
                } else {
                  throw new Error('Server error: ' + res.status);
                }
              } catch (err) {
                console.error('Mute callsign error:', err);
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка добавления в бан' });
                else alert('Ошибка добавления в бан');
              }
            }
          }

          let isFetchingSpots = false;
          async function loadSpots() {
            if (isFetchingSpots) return;
            // Prevent refreshing table while user is confirming a deletion to avoid UI glitches
            if (typeof Swal !== 'undefined' && Swal.isVisible()) return;
            isFetchingSpots = true;
            try {
              const res = await fetch('/api/spots');
              if (res.ok) {
                const spots = await res.json();
                let html = '';
                spots.forEach(s => {
                  const dateStr = new Date(s.created_at).toLocaleString('ru-RU');
                  const msgAttr = s.msg_id ? 'true' : '';
                  const sourceAttr = s.source || '';

                  let sourceBadge = escapeHtmlClient(sourceAttr);
                  if (sourceAttr.includes('tma') && !sourceAttr.includes('guest')) {
                    sourceBadge = '<span class="badge bg-primary">📱 ' + escapeHtmlClient(sourceAttr) + '</span>';
                  } else if (sourceAttr.includes('guest')) {
                    sourceBadge = '<span class="badge bg-info text-dark">🌐 ' + escapeHtmlClient(sourceAttr) + '</span>';
                  } else if (sourceAttr === 'bot') {
                    sourceBadge = '<span class="badge bg-secondary">🤖 Бот</span>';
                  } else if (sourceAttr === 'cluster') {
                    sourceBadge = '<span class="badge bg-dark">📡 Кластер</span>';
                  } else if (sourceAttr === 'cluster_muted') {
                    sourceBadge = '<span class="badge bg-secondary text-light">🔇 cluster (muted)</span>';
                  } else if (sourceAttr === 'local') {
                    sourceBadge = '<span class="badge bg-primary">📱 TMA</span>';
                  }

                  const ipDisplay = s.ip_address 
                    ? '<span class="badge bg-light text-secondary font-monospace border">' + escapeHtmlClient(s.ip_address) + '</span>'
                    : '<span class="text-muted small">—</span>';

                  const muteBtn = '<button type="button" class="btn btn-sm btn-outline-warning mute-spot-call-btn me-1" data-callsign="' + escapeHtmlClient(s.callsign) + '" title="Внести позывной в исключения вещания (бан)">В бан</button>';
                  const delBtn = '<button type="button" class="btn btn-sm btn-outline-danger delete-spot-btn" data-id="' + s.id + '" data-source="' + escapeHtmlClient(sourceAttr) + '" data-msg="' + msgAttr + '" title="Удалить спот из БД (и канала)">Удалить</button>';

                  html += '<tr id="spot-row-' + s.id + '">';
                  html += '<td><strong>' + escapeHtmlClient(s.callsign) + '</strong></td>';
                  html += '<td><a href="https://next.pota.app/park/' + escapeHtmlClient(s.reference) + '" target="_blank">' + escapeHtmlClient(s.reference) + '</a></td>';
                  html += '<td>' + escapeHtmlClient(s.frequency || '') + ' ' + escapeHtmlClient(s.mode || '') + '</td>';
                  html += '<td>' + sourceBadge + '</td>';
                  html += '<td>' + ipDisplay + '</td>';
                  html += '<td>' + dateStr + '</td>';
                  html += '<td class="text-nowrap">' + muteBtn + delBtn + '</td>';
                  html += '</tr>';
                });
                const tbody = document.getElementById('spots-tbody');
                if (tbody) tbody.innerHTML = html || '<tr><td colspan="7" class="text-center">Спотов пока нет</td></tr>';
              }
            } catch (e) {
              console.error(e);
            } finally {
              isFetchingSpots = false;
            }
          }

          document.getElementById('list-spots-list')?.addEventListener('shown.bs.tab', () => {
            loadSpots();
          });

          async function archiveAllShield() {
            let isConfirmed = false;
            if (typeof Swal === 'undefined') {
              isConfirmed = confirm('Перенести все активные инциденты в архив (хранятся до 20 последних)?');
            } else {
              const result = await Swal.fire({
                title: 'Архивировать все записи?',
                html: 'Все активные инциденты будут помечены как прочитанные и перенесены в архив.<br><small class="text-muted">В архиве будут сохранены до 20 последних инцидентов, более старые очистятся.</small>',
                icon: 'question',
                showCancelButton: true,
                confirmButtonColor: '#ffc107',
                confirmButtonText: 'Да, в архив!',
                cancelButtonText: 'Отмена'
              });
              isConfirmed = result.isConfirmed;
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/api/shield/archive-all', { method: 'POST' });
                if (res.ok) {
                  if (Toast) Toast.fire({ icon: 'success', title: 'Инциденты перенесены в архив' });
                  setTimeout(() => location.reload(), 600);
                } else {
                  throw new Error('Server error: ' + res.status);
                }
              } catch (err) {
                console.error('Archive shield error:', err);
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка архивации' });
              }
            }
          }

          async function clearAllShield() {
            let isConfirmed = false;
            if (typeof Swal === 'undefined') {
              isConfirmed = confirm('Полностью очистить весь журнал инцидентов RU-POTA Shield?');
            } else {
              const result = await Swal.fire({
                title: 'Очистить весь журнал?',
                html: 'Все записи инцидентов антиспам-щита (включая архив) будут <b>безвозвратно удалены</b>.',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#dc3545',
                confirmButtonText: 'Да, удалить всё!',
                cancelButtonText: 'Отмена'
              });
              isConfirmed = result.isConfirmed;
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/api/shield/clear-all', { method: 'POST' });
                if (res.ok) {
                  if (Toast) Toast.fire({ icon: 'success', title: 'Журнал полностью очищен' });
                  setTimeout(() => location.reload(), 600);
                } else {
                  throw new Error('Server error: ' + res.status);
                }
              } catch (err) {
                console.error('Clear shield error:', err);
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка очистки' });
              }
            }
          }

          // Global event listener for spots and users deletion
          document.addEventListener('click', function(e) {
            const clearSpotsBtn = e.target.closest('#btn-clear-all-spots');
            if (clearSpotsBtn) {
              e.preventDefault();
              clearAllSpots();
              return;
            }
            const muteSpotBtn = e.target.closest('.mute-spot-call-btn');
            if (muteSpotBtn) {
              e.preventDefault();
              muteSpotCallsign(muteSpotBtn);
              return;
            }
            const spotBtn = e.target.closest('.delete-spot-btn');
            if (spotBtn) {
              e.preventDefault();
              deleteSpotBtn(spotBtn);
              return;
            }
            const deleteUsrBtn = e.target.closest('.delete-user-btn');
            if (deleteUsrBtn) {
              e.preventDefault();
              deleteUserBtn(deleteUsrBtn);
              return;
            }
            const rejectBtn = e.target.closest('.reject-user-btn');
            if (rejectBtn) {
              e.preventDefault();
              rejectUserBtn(rejectBtn);
              return;
            }
            const approveBtn = e.target.closest('.approve-user-btn');
            if (approveBtn) {
              e.preventDefault();
              approveUserBtn(approveBtn);
              return;
            }
            const banBtn = e.target.closest('.ban-user-btn');
            if (banBtn) {
              e.preventDefault();
              banUserBtn(banBtn);
              return;
            }
            const unbanBtn = e.target.closest('.unban-user-btn');
            if (unbanBtn) {
              e.preventDefault();
              unbanUserBtn(unbanBtn);
              return;
            }
            const markAllBtn = e.target.closest('#mark-all-read-btn');
            if (markAllBtn) {
              e.preventDefault();
              markAllRead();
              return;
            }
            const archiveShieldBtn = e.target.closest('#btn-archive-all-shield');
            if (archiveShieldBtn) {
              e.preventDefault();
              archiveAllShield();
              return;
            }
            const clearShieldBtn = e.target.closest('#btn-clear-all-shield');
            if (clearShieldBtn) {
              e.preventDefault();
              clearAllShield();
              return;
            }
          });

          // Checkbox toggle read listener
          document.addEventListener('change', function(e) {
            const readCb = e.target.closest('.toggle-read-cb');
            if (readCb) {
              toggleReadCb(readCb);
            }
          });

          async function banUserBtn(btn) {
            const id = btn.getAttribute('data-id');
            const tgid = btn.getAttribute('data-tgid');
            const user = btn.getAttribute('data-user') || tgid;
            let isConfirmed = false;
            if (typeof Swal === 'undefined') {
              isConfirmed = confirm('Забанить пользователя ' + user + ' (TG ID: ' + tgid + ') в Telegram-группе?');
            } else {
              const result = await Swal.fire({
                title: 'Забанить пользователя?',
                text: 'Пользователь ' + user + ' (TG ID: ' + tgid + ') будет заблокирован в Telegram-группе сообщества.',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#dc3545',
                confirmButtonText: 'Да, забанить',
                cancelButtonText: 'Отмена'
              });
              isConfirmed = result.isConfirmed;
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/api/shield/ban/' + id, { method: 'POST' });
                if (res.ok) {
                  if (Toast) Toast.fire({ icon: 'success', title: 'Пользователь забанен!' });
                  const actionBadge = document.getElementById('action-badge-' + id);
                  if (actionBadge) actionBadge.innerHTML = '<span class="badge bg-danger">Забанен</span>';
                  const actionCell = document.getElementById('action-cell-' + id);
                  if (actionCell) {
                    actionCell.innerHTML = '<button type="button" class="btn btn-sm btn-outline-success unban-user-btn" data-id="' + id + '" data-tgid="' + tgid + '" data-user="' + user + '" title="Разблокировать в Telegram"><i class="bi bi-unlock"></i> Разблокировать</button>';
                  }
                } else {
                  throw new Error('Server error');
                }
              } catch (e) {
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка блокировки' });
              }
            }
          }

          async function unbanUserBtn(btn) {
            const id = btn.getAttribute('data-id');
            const tgid = btn.getAttribute('data-tgid');
            const user = btn.getAttribute('data-user') || tgid;
            let isConfirmed = false;
            if (typeof Swal === 'undefined') {
              isConfirmed = confirm('Разблокировать пользователя ' + user + ' (TG ID: ' + tgid + ')?');
            } else {
              const result = await Swal.fire({
                title: 'Разблокировать?',
                text: 'Пользователь ' + user + ' (TG ID: ' + tgid + ') будет разблокирован в Telegram-чате сообщества.',
                icon: 'question',
                showCancelButton: true,
                confirmButtonColor: '#198754',
                confirmButtonText: 'Да, разблокировать',
                cancelButtonText: 'Отмена'
              });
              isConfirmed = result.isConfirmed;
            }

            if (isConfirmed) {
              try {
                const res = await fetch('/api/shield/unban/' + id, { method: 'POST' });
                if (res.ok) {
                  if (Toast) Toast.fire({ icon: 'success', title: 'Пользователь разблокирован!' });
                  const actionBadge = document.getElementById('action-badge-' + id);
                  if (actionBadge) actionBadge.innerHTML = '<span class="badge bg-success">Разблокирован</span>';
                  const actionCell = document.getElementById('action-cell-' + id);
                  if (actionCell) {
                    actionCell.innerHTML = '<button type="button" class="btn btn-sm btn-outline-danger ban-user-btn" data-id="' + id + '" data-tgid="' + tgid + '" data-user="' + user + '" title="Забанить в Telegram"><i class="bi bi-slash-circle"></i> Забанить</button>';
                  }
                } else {
                  throw new Error('Server error');
                }
              } catch (e) {
                if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка разблокировки' });
              }
            }
          }

          async function toggleReadCb(cb) {
            const id = cb.getAttribute('data-id');
            try {
              const res = await fetch('/api/shield/toggle-read/' + id, { method: 'POST' });
              if (res.ok) {
                const data = await res.json();
                const row = document.getElementById('blocked-row-' + id);
                if (row) {
                  if (data.is_read) {
                    row.classList.add('table-light', 'text-muted', 'opacity-75');
                    cb.title = 'Отмечено как прочитанное';
                  } else {
                    row.classList.remove('table-light', 'text-muted', 'opacity-75');
                    cb.title = 'Отметить как прочитанное';
                  }
                }
                updateShieldBadge(data.unreadCount);
              }
            } catch (e) {
              console.error('Failed to toggle read status:', e);
            }
          }

          async function markAllRead() {
            try {
              const res = await fetch('/api/shield/read-all', { method: 'POST' });
              if (res.ok) {
                document.querySelectorAll('.toggle-read-cb').forEach(cb => {
                  cb.checked = true;
                  cb.title = 'Отмечено как прочитанное';
                });
                document.querySelectorAll('tr[id^="blocked-row-"]').forEach(row => {
                  row.classList.add('table-light', 'text-muted', 'opacity-75');
                });
                updateShieldBadge(0);
                if (Toast) Toast.fire({ icon: 'success', title: 'Все уведомления прочитаны' });
              }
            } catch (e) {
              console.error('Failed to mark all read:', e);
            }
          }

          function updateShieldBadge(count) {
            const badge = document.getElementById('shield-unread-badge');
            if (badge) {
              badge.textContent = count;
              if (count > 0) {
                badge.classList.remove('d-none');
              } else {
                badge.classList.add('d-none');
              }
            }
          }

          // Load user infos
          let isFetchingUserInfos = false;
          async function loadUserInfos() {
            if (isFetchingUserInfos) return;
            const usersTab = document.getElementById('list-users');
            if (usersTab && !usersTab.classList.contains('active')) return;

            const rows = document.querySelectorAll('tr[id^="user-row-"]');
            const toFetch = [];
            for (const row of rows) {
              const id = row.id.replace('user-row-', '');
              if (parseInt(id, 10) < 0) continue; // Skip web users
              const infoDiv = document.getElementById('user-info-' + id);
              if (infoDiv && infoDiv.innerHTML.includes('spinner-border')) {
                toFetch.push(id);
              }
            }

            if (toFetch.length === 0) return;
            isFetchingUserInfos = true;

            // Fetch missing user infos in throttled batches of 2 to avoid starving socket pool
            const batchSize = 2;
            try {
              for (let i = 0; i < toFetch.length; i += batchSize) {
                if (usersTab && !usersTab.classList.contains('active')) break;
                const batch = toFetch.slice(i, i + batchSize);
                await Promise.all(batch.map(async (id) => {
                  try {
                    const res = await fetch('/api/user-info/' + id);
                    if (res.ok) {
                      const data = await res.json();
                      const infoDiv = document.getElementById('user-info-' + id);
                      const avatarImg = document.getElementById('avatar-' + id);
                      if (infoDiv) {
                        let text = [];
                        if (data.first_name || data.last_name) {
                          text.push((data.first_name + ' ' + (data.last_name || '')).trim());
                        }
                        if (text.length > 0) {
                          infoDiv.innerHTML = text.join(' • ');
                        } else if (data.error) {
                          infoDiv.innerHTML = '<span class="text-warning small" title="Telegram Bot API временно недоступен (проверьте TG_PROXY)"><i class="bi bi-exclamation-triangle"></i> Ошибка связи с TG</span>';
                        } else {
                          infoDiv.innerHTML = '<span class="text-muted">Нет данных Telegram</span>';
                        }
                      }
                      if (avatarImg && data.avatar) {
                        avatarImg.src = data.avatar;
                      }
                    } else {
                      throw new Error('Bad response');
                    }
                  } catch(e) {
                    const infoDiv = document.getElementById('user-info-' + id);
                    if (infoDiv) infoDiv.innerHTML = '<span class="text-warning small" title="Ошибка связи с Telegram"><i class="bi bi-exclamation-triangle"></i> Ошибка связи с TG</span>';
                  }
                }));
                // Short yield between batches
                await new Promise(r => setTimeout(r, 100));
              }
            } finally {
              isFetchingUserInfos = false;
            }
          }

          document.getElementById('list-users-list')?.addEventListener('shown.bs.tab', () => {
            loadUserInfos();
          });

          if (!window.location.hash || window.location.hash === '#list-users') {
            loadUserInfos();
          }

          // Auto-refresh spots every 5 seconds if Spots tab is active
          setInterval(() => {
            const tab = document.getElementById('list-spots');
            if (tab && tab.classList.contains('active')) {
              loadSpots();
            }
          }, 5000);

          // Live console fetch
          const logContainer = document.getElementById('log-container');
          function escapeHtml(text) {
            return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          }

          let isFetchingLogs = false;
          async function fetchLogs() {
            if (isFetchingLogs) return;
            isFetchingLogs = true;
            try {
              const res = await fetch('/api/logs');
              if (res.ok) {
                const logs = await res.json();
                let logHtml = '';
                logs.forEach(l => {
                  let cssClass = '';
                  if (l.type === 'warn') cssClass = 'log-warn';
                  if (l.type === 'error') cssClass = 'log-error';
                  const time = new Date(l.timestamp).toLocaleTimeString('ru-RU');
                  logHtml += '<div class="' + cssClass + '">[' + time + '] ' + escapeHtml(l.message) + '</div>';
                });
                logContainer.innerHTML = logHtml || '<div>Нет событий</div>';
                logContainer.scrollTop = logContainer.scrollHeight;
              } else {
                logContainer.innerHTML = '<div class="text-danger">Ошибка сети: ' + res.status + '</div>';
              }
            } catch(e) {
              logContainer.innerHTML = '<div class="text-danger">Ошибка загрузки логов</div>';
            } finally {
              isFetchingLogs = false;
            }
          }
          
          document.getElementById('list-console-list')?.addEventListener('shown.bs.tab', () => {
            fetchLogs();
          });

          // Poll logs every 3 seconds if the tab is visible
          setInterval(() => {
            const tab = document.getElementById('list-console');
            if (tab && tab.classList.contains('active')) {
              fetchLogs();
            }
          }, 3000);
          
          // Initial fetch only if console tab is active on load
          if (window.location.hash === '#list-console') {
            fetchLogs();
          }

          // Pinned Message Editor Logic
          const defaultPinnedTemplate = ${JSON.stringify(WELCOME_PINNED_POST)};
          const pinnedTextArea = document.getElementById('pinned-text');
          if (pinnedTextArea) {
            pinnedTextArea.value = defaultPinnedTemplate;
          }

          document.getElementById('btn-reset-template')?.addEventListener('click', () => {
            if (pinnedTextArea) {
              pinnedTextArea.value = defaultPinnedTemplate;
              Toast.fire({ icon: 'info', title: 'Шаблон восстановлен' });
            }
          });

          document.getElementById('edit-pinned-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = document.getElementById('btn-save-pinned');
            const originalHtml = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status"></span> Обновление в Telegram...';

            try {
              const res = await fetch('/api/edit-pinned', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chatId: document.getElementById('pinned-chat-id').value,
                  messageId: document.getElementById('pinned-msg-id').value,
                  text: document.getElementById('pinned-text').value,
                })
              });
              const data = await res.json();
              if (res.ok && data.success) {
                Swal.fire({
                  icon: 'success',
                  title: 'Успешно!',
                  text: data.message || 'Закрепленное сообщение обновлено в Telegram!'
                });
              } else {
                Swal.fire({
                  icon: 'error',
                  title: 'Ошибка',
                  text: data.error || 'Не удалось обновить сообщение в Telegram'
                });
              }
            } catch (err) {
              Swal.fire({
                icon: 'error',
                title: 'Сетевая ошибка',
                text: err.message
              });
            } finally {
              btn.disabled = false;
              btn.innerHTML = originalHtml;
            }
          });

          // OOPT Registry Admin Client
          let ooptCurrentPage = 1;
          const ooptLimit = 20;
          let ooptPotaOnly = false;
          let ooptStatsLoaded = false;

          function escapeHtmlClient(str) {
            if (!str) return '';
            return String(str)
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;')
              .replace(/'/g, '&#39;');
          }

          async function loadAdminOoptStats() {
            try {
              const res = await fetch('/api/admin/oopt/stats');
              const stats = await res.json();
              if (stats) {
                const totalEl = document.getElementById('stat-oopt-total');
                const fedEl = document.getElementById('stat-oopt-fed');
                const regEl = document.getElementById('stat-oopt-reg');
                const locEl = document.getElementById('stat-oopt-loc');
                const reorgEl = document.getElementById('stat-oopt-reorg');
                const potaEl = document.getElementById('stat-oopt-pota');

                if (totalEl && stats.total) totalEl.textContent = Number(stats.total).toLocaleString('ru-RU');
                if (fedEl && stats.federal) fedEl.textContent = Number(stats.federal).toLocaleString('ru-RU');
                if (regEl && stats.regional) regEl.textContent = Number(stats.regional).toLocaleString('ru-RU');
                if (locEl && stats.local) locEl.textContent = Number(stats.local).toLocaleString('ru-RU');
                if (reorgEl && stats.reorganized) reorgEl.textContent = Number(stats.reorganized).toLocaleString('ru-RU');
                if (potaEl && stats.inPota) potaEl.textContent = Number(stats.inPota).toLocaleString('ru-RU');
                if (stats.unmatchedPotaCount !== undefined) {
                  const badgeEl = document.getElementById('unmatched-pota-count-badge');
                  if (badgeEl) badgeEl.textContent = stats.unmatchedPotaCount;
                  const subEl = document.getElementById('stat-oopt-pota-sub');
                  if (subEl && stats.potaRuTotal) {
                    subEl.textContent = 'из ' + stats.potaRuTotal + ' RU (' + stats.unmatchedPotaCount + ' вне ООПТ)';
                  }
                }
                if (stats.queued !== undefined) {
                  const headerQueueEl = document.getElementById('header-queue-count-badge');
                  if (headerQueueEl) headerQueueEl.textContent = stats.queued;
                }
                if (stats.placeholderLinksCount !== undefined) {
                  const badgePlaceholder = document.getElementById('placeholder-links-count-badge');
                  if (badgePlaceholder) badgePlaceholder.textContent = stats.placeholderLinksCount;
                }

                const headerTotalEl = document.getElementById('oopt-header-total-count');
                if (headerTotalEl && (stats.totalAll || stats.total)) {
                  headerTotalEl.textContent = Number(stats.totalAll || stats.total).toLocaleString('ru-RU') + ' объектов';
                }

                const regionEl = document.getElementById('oopt-region-select');
                if (regionEl && stats.regions) {
                  window.__adminRegionPotaCounts = stats.regionPotaCounts || {};
                  const currentSelected = regionEl.value;
                  // Clear everything cleanly so optgroups never stack up
                  regionEl.innerHTML = '<option value="">Все регионы России (89)</option>';
                  stats.regions.forEach(function(r) {
                    const opt = document.createElement('option');
                    opt.value = r;
                    const pCount = (stats.regionPotaCounts && stats.regionPotaCounts[r] !== undefined) ? stats.regionPotaCounts[r] : null;
                    const suffix = pCount !== null ? (pCount === 0 ? ' (0 POTA ⚠️)' : (' (' + pCount + ' POTA)')) : '';
                    opt.textContent = r + suffix;
                    regionEl.appendChild(opt);
                  });
                  if (stats.restrictedRegions && stats.restrictedRegions.length > 0) {
                    const optgroup = document.createElement('optgroup');
                    optgroup.label = '⛔ Временно недоступно для POTA';
                    stats.restrictedRegions.forEach(function(r) {
                      const opt = document.createElement('option');
                      opt.value = r;
                      opt.textContent = r + ' (временно недоступно)';
                      optgroup.appendChild(opt);
                    });
                    regionEl.appendChild(optgroup);
                  }
                  if (currentSelected) {
                    regionEl.value = currentSelected;
                  }
                }
                ooptStatsLoaded = true;
              }
            } catch (e) {
              console.warn('[Admin] Failed to load OOPT stats:', e.message);
            }
          }

          async function loadAdminOopt(page) {
            if (!page) page = 1;
            ooptCurrentPage = page;
            if (!ooptStatsLoaded) loadAdminOoptStats();

            const searchEl = document.getElementById('oopt-search-input');
            const sigEl = document.getElementById('oopt-sig-select');
            const statusEl = document.getElementById('oopt-status-select');
            const regionEl = document.getElementById('oopt-region-select');
            const sortEl = document.getElementById('oopt-sort-select');

            const search = searchEl ? searchEl.value : '';
            const sig = sigEl ? sigEl.value : '';
            const status = statusEl ? statusEl.value : '';
            const region = regionEl ? regionEl.value : '';
            const sort = sortEl ? sortEl.value : 'default';

            const areaIcon = document.getElementById('th-oopt-area-icon');
            if (areaIcon) {
              if (sort === 'area_desc') {
                areaIcon.className = 'bi bi-sort-numeric-down-alt text-primary fw-bold';
              } else if (sort === 'area_asc') {
                areaIcon.className = 'bi bi-sort-numeric-up text-primary fw-bold';
              } else {
                areaIcon.className = 'bi bi-arrow-down-up small text-muted';
              }
            }

            const tbody = document.getElementById('oopt-table-body');
            const info = document.getElementById('oopt-pagination-info');
            const prevBtn = document.getElementById('oopt-prev-page');
            const nextBtn = document.getElementById('oopt-next-page');

            if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted"><span class="spinner-border spinner-border-sm"></span> Загрузка...</td></tr>';

            try {
              const query = new URLSearchParams({ 
                page: String(page), 
                limit: String(ooptLimit), 
                search: search, 
                sig: sig,
                status: status,
                region: region 
              });
              if (sort && sort !== 'default') {
                query.set('sort', sort);
              }
              if (ooptPotaOnly) {
                query.set('pota', 'in_pota');
              }
              const res = await fetch('/api/admin/oopt?' + query.toString());
              const data = await res.json();

              if (!data.rows || data.rows.length === 0) {
                if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted">Ничего не найдено</td></tr>';
                if (info) info.textContent = '0 записей';
                if (prevBtn) prevBtn.disabled = true;
                if (nextBtn) nextBtn.disabled = true;
                return;
              }

              if (info) info.textContent = 'Стр. ' + data.page + ' из ' + data.totalPages + ' (всего ' + Number(data.total).toLocaleString('ru-RU') + ')';
              if (prevBtn) prevBtn.disabled = data.page <= 1;
              if (nextBtn) nextBtn.disabled = data.page >= data.totalPages;

              const rowsHtml = data.rows.map(function(r) {
                var sigBadge = r.sig === 'federal'
                  ? '<span class="badge text-white" style="background:#6f42c1 !important">🏛️ Федеральное</span>'
                  : r.sig === 'regional'
                  ? '<span class="badge bg-success">🌲 Региональное</span>'
                  : '<span class="badge bg-warning text-dark">🏡 Местное</span>';

                var isReorg = r.is_reorganized || (r.status && r.status.toLowerCase().includes('реорганизован'));
                var isPlanned = r.status && (r.status.toLowerCase().includes('перспектив') || r.status.toLowerCase().includes('проектируем'));
                var reorgBadge = '';
                if (isReorg) {
                  reorgBadge = ' <span class="badge bg-warning text-dark border border-warning ms-1" title="Территория реорганизована или ликвидирована"><i class="bi bi-exclamation-triangle-fill"></i> Реорганизован</span>';
                  if (r.parent_pota) {
                    reorgBadge += ' <a href="https://next.pota.app/park/' + r.parent_pota.reference + '" target="_blank" class="badge bg-info text-dark text-decoration-none ms-1" title="' + escapeHtmlClient(r.parent_pota.notes || r.parent_pota.name) + '"><i class="bi bi-diagram-3"></i> В составе ' + r.parent_pota.reference + '</a>';
                  }
                }
                var plannedBadge = isPlanned
                  ? ' <span class="badge bg-info text-dark border border-info ms-1" title="Проектируемая / перспективная ООПТ"><i class="bi bi-clock-history"></i> Проектируемый</span>'
                  : '';

                var potaBadge = '';
                if (r.pota_ref) {
                  potaBadge = ' <a href="https://next.pota.app/park/' + r.pota_ref + '" target="_blank" class="badge bg-success text-decoration-none ms-1" title="' + escapeHtmlClient(r.pota_name || '') + '"><i class="bi bi-check-circle-fill"></i> В POTA: ' + r.pota_ref + '</a>';
                } else if (r.pota_status === 'submitted') {
                  potaBadge = ' <span class="badge bg-primary text-white ms-1" title="В очереди подачи. ' + (r.pota_submitted_by ? 'Подал: ' + escapeHtmlClient(r.pota_submitted_by) : '') + (r.pota_submitted_at ? ' (' + r.pota_submitted_at.slice(0, 10) + ')' : '') + '"><i class="bi bi-clock-history"></i> В очереди</span>';
                }

                var placeholderBadge = (r.nid > 66061 && (!r.rusoir_url || r.rusoir_url.includes('карта.оцзк')))
                  ? ' <span class="badge bg-warning text-dark border border-warning ms-1" title="Используется ссылка-заглушка на карту Минприроды (нет прямого паспорта)"><i class="bi bi-link-45deg"></i> Заглушка ссылки</span>'
                  : '';

                var parentRefAttr = (r.parent_pota && r.parent_pota.reference) ? r.parent_pota.reference : '';
                var parentNameAttr = (r.parent_pota && r.parent_pota.name) ? escapeHtmlClient(r.parent_pota.name) : '';
                var parentNotesAttr = (r.parent_pota && r.parent_pota.notes) ? escapeHtmlClient(r.parent_pota.notes) : '';

                var submitterBtn;
                if (r.pota_restricted) {
                  submitterBtn = '<button type="button" class="btn btn-sm btn-outline-secondary disabled" title="Приём заявок для данного региона временно приостановлен комитетом POTA"><i class="bi bi-slash-circle"></i> Недоступно для POTA</button>';
                } else if (r.pota_ref) {
                  submitterBtn = '<button type="button" class="btn btn-sm btn-outline-success open-submitter-btn" data-nid="' + r.nid + '" data-title="' + escapeHtmlClient(r.title) + '" data-category="' + escapeHtmlClient(r.category || '') + '" data-sig="' + escapeHtmlClient(r.sig_display || '') + '" data-ate="' + escapeHtmlClient(r.ate || '') + '" data-rf-subjects="' + escapeHtmlClient(r.rf_subjects || '') + '" data-international-status="' + escapeHtmlClient(r.international_status || '') + '" data-lat="' + (r.lat || '') + '" data-lon="' + (r.lon || '') + '" data-area="' + (r.area || '') + '" data-status="' + escapeHtmlClient(r.status || '') + '" data-profile="' + escapeHtmlClient(r.profile || '') + '" data-pota-ref="' + r.pota_ref + '" data-pota-name="' + escapeHtmlClient(r.pota_name || '') + '" data-rusoir-url="' + (r.rusoir_url || '') + '" data-is-reorganized="' + (isReorg ? 'true' : 'false') + '" data-parent-ref="' + parentRefAttr + '" data-parent-name="' + parentNameAttr + '" data-parent-notes="' + parentNotesAttr + '"><i class="bi bi-check2-circle"></i> Уже в POTA (' + r.pota_ref + ')</button>';
                } else {
                  submitterBtn = '<button type="button" class="btn btn-sm btn-outline-success open-submitter-btn" data-nid="' + r.nid + '" data-title="' + escapeHtmlClient(r.title) + '" data-category="' + escapeHtmlClient(r.category || '') + '" data-sig="' + escapeHtmlClient(r.sig_display || '') + '" data-ate="' + escapeHtmlClient(r.ate || '') + '" data-rf-subjects="' + escapeHtmlClient(r.rf_subjects || '') + '" data-international-status="' + escapeHtmlClient(r.international_status || '') + '" data-lat="' + (r.lat || '') + '" data-lon="' + (r.lon || '') + '" data-area="' + (r.area || '') + '" data-status="' + escapeHtmlClient(r.status || '') + '" data-profile="' + escapeHtmlClient(r.profile || '') + '" data-pota-ref="" data-pota-name="" data-rusoir-url="' + (r.rusoir_url || '') + '" data-is-reorganized="' + (isReorg ? 'true' : 'false') + '" data-parent-ref="' + parentRefAttr + '" data-parent-name="' + parentNameAttr + '" data-parent-notes="' + parentNotesAttr + '"><i class="bi bi-pencil-square"></i> 📋 Подготовить заявку POTA</button>';
                }

                return '<tr>' +
                  '<td><code>' + r.nid + '</code></td>' +
                  '<td><strong>' + escapeHtmlClient(r.title) + '</strong>' + reorgBadge + plannedBadge + potaBadge + placeholderBadge + '</td>' +
                  '<td>' + sigBadge + '</td>' +
                  '<td><small>' + escapeHtmlClient(r.category || '') + '</small></td>' +
                  '<td><small class="text-muted">' + escapeHtmlClient(r.ate || '') + '</small></td>' +
                  '<td>' + (r.area ? Number(r.area).toLocaleString('ru-RU') + ' га' : '—') + '</td>' +
                  '<td><div class="d-inline-flex align-items-center gap-1">' + submitterBtn + (' <button type="button" class="btn btn-sm btn-outline-info btn-oopt-diagnostics" data-nid="' + r.nid + '"' + (r.pota_ref ? ' data-ref="' + r.pota_ref + '"' : '') + ' title="Инспектор сопоставления"><i class="bi bi-search"></i></button>') + (r.pota_ref ? ' <button type="button" class="btn btn-sm btn-outline-danger btn-oopt-unlink" data-nid="' + r.nid + '" data-ref="' + r.pota_ref + '" title="Отвязать ООПТ от ' + r.pota_ref + '"><i class="bi bi-scissors"></i></button>' : '') + '</div></td>' +
                '</tr>';
              }).join('');

              if (tbody) tbody.innerHTML = rowsHtml;
            } catch (err) {
              if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center text-danger">Ошибка: ' + err.message + '</td></tr>';
            }
          }

          var ooptTabEl = document.getElementById('list-oopt-list');
          if (ooptTabEl) {
            ooptTabEl.addEventListener('shown.bs.tab', function() {
              loadAdminOopt(1);
            });
          }

          // Tab persistence across page reloads (F5) via URL hash
          var initialHash = window.location.hash;
          if (initialHash) {
            var targetNav = document.querySelector('#list-tab a[href="' + initialHash + '"]');
            if (targetNav) {
              var bsTabInstance = bootstrap.Tab.getOrCreateInstance(targetNav);
              bsTabInstance.show();
            }
          }

          document.querySelectorAll('#list-tab a').forEach(function(navLink) {
            navLink.addEventListener('shown.bs.tab', function(evt) {
              var href = evt.target.getAttribute('href');
              if (href) history.replaceState(null, null, href);
            });
          });

          // If OOPT tab is active on initial load, fetch immediately
          if (window.location.hash === '#list-oopt' || (document.getElementById('list-oopt') && document.getElementById('list-oopt').classList.contains('active'))) {
            loadAdminOopt(1);
          }

          var ooptSearchTimer;
          var ooptSearchEl = document.getElementById('oopt-search-input');
          if (ooptSearchEl) {
            ooptSearchEl.addEventListener('input', function() {
              clearTimeout(ooptSearchTimer);
              ooptSearchTimer = setTimeout(function() { loadAdminOopt(1); }, 350);
            });
          }

          var ooptSigEl = document.getElementById('oopt-sig-select');
          if (ooptSigEl) {
            ooptSigEl.addEventListener('change', function() {
              loadAdminOopt(1);
            });
          }

          var ooptStatusEl = document.getElementById('oopt-status-select');
          if (ooptStatusEl) {
            ooptStatusEl.addEventListener('change', function() {
              var cardReorg = document.getElementById('card-filter-reorg');
              var reorgLabel = document.getElementById('reorg-filter-label');
              if (cardReorg) {
                if (ooptStatusEl.value === 'reorganized') {
                  cardReorg.classList.add('border', 'border-3', 'border-warning', 'shadow');
                  if (reorgLabel) reorgLabel.textContent = '(вкл)';
                } else {
                  cardReorg.classList.remove('border', 'border-3', 'border-warning', 'shadow');
                  if (reorgLabel) reorgLabel.textContent = '(все)';
                }
              }
              loadAdminOopt(1);
            });
          }

          var cardFilterReorg = document.getElementById('card-filter-reorg');
          if (cardFilterReorg) {
            cardFilterReorg.addEventListener('click', function() {
              var statusSelect = document.getElementById('oopt-status-select');
              if (!statusSelect) return;
              if (statusSelect.value === 'reorganized') {
                statusSelect.value = '';
              } else {
                statusSelect.value = 'reorganized';
              }
              statusSelect.dispatchEvent(new Event('change'));
            });
          }

          var ooptRegionEl = document.getElementById('oopt-region-select');
          if (ooptRegionEl) {
            ooptRegionEl.addEventListener('change', function() {
              loadAdminOopt(1);
            });
          }

          var ooptSortEl = document.getElementById('oopt-sort-select');
          if (ooptSortEl) {
            ooptSortEl.addEventListener('change', function() {
              loadAdminOopt(1);
            });
          }

          var thOoptArea = document.getElementById('th-oopt-area');
          if (thOoptArea) {
            thOoptArea.addEventListener('click', function() {
              var sortSelect = document.getElementById('oopt-sort-select');
              if (!sortSelect) return;
              if (sortSelect.value === 'area_desc') {
                sortSelect.value = 'area_asc';
              } else if (sortSelect.value === 'area_asc') {
                sortSelect.value = 'default';
              } else {
                sortSelect.value = 'area_desc';
              }
              loadAdminOopt(1);
            });
          }

          var cardFilterPota = document.getElementById('card-filter-pota');
          if (cardFilterPota) {
            cardFilterPota.addEventListener('click', function() {
              ooptPotaOnly = !ooptPotaOnly;
              var label = document.getElementById('pota-filter-label');
              if (ooptPotaOnly) {
                cardFilterPota.classList.add('border', 'border-3', 'border-warning', 'shadow');
                if (label) label.textContent = '(вкл)';
              } else {
                cardFilterPota.classList.remove('border', 'border-3', 'border-warning', 'shadow');
                if (label) label.textContent = '(все)';
              }
              loadAdminOopt(1);
            });
          }

          var ooptPrevEl = document.getElementById('oopt-prev-page');
          if (ooptPrevEl) {
            ooptPrevEl.addEventListener('click', function() {
              if (ooptCurrentPage > 1) loadAdminOopt(ooptCurrentPage - 1);
            });
          }

          var ooptNextEl = document.getElementById('oopt-next-page');
          if (ooptNextEl) {
            ooptNextEl.addEventListener('click', function() {
              loadAdminOopt(ooptCurrentPage + 1);
            });
          }

          var btnSyncOopt = document.getElementById('btn-sync-oopt');
          if (btnSyncOopt) {
            btnSyncOopt.addEventListener('click', async function() {
              btnSyncOopt.disabled = true;
              btnSyncOopt.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Синхронизация...';
              try {
                var res = await fetch('/api/admin/oopt/sync', { method: 'POST' });
                var data = await res.json();
                if (res.ok && data.success) {
                  var sourceNote = data.fromBackup
                    ? ' (восстановлено из локального оффлайн-снапшота, т.к. внешний сервер Минприроды заблокирован для ДЦ)'
                    : ' (напрямую с официального сервера карта.оцзк.рф)';
                  var changesNote = '';
                  if (!data.fromBackup && (data.insertedCount || data.changedCount || data.boundariesMarkedForRefresh)) {
                    changesNote = ' Новых: ' + (data.insertedCount || 0) +
                      ', изменено: ' + (data.changedCount || 0) +
                      ', границ помечено на перекачку: ' + (data.boundariesMarkedForRefresh || 0) + '.';
                  }
                  Swal.fire({ 
                    icon: data.fromBackup ? 'info' : 'success', 
                    title: data.fromBackup ? 'Оффлайн-синхронизация!' : 'Успешно!', 
                    text: 'Синхронизировано ' + Number(data.count).toLocaleString('ru-RU') + ' объектов ООПТ РФ' + sourceNote + '!' + changesNote
                  });
                  loadAdminOoptStats();
                  loadAdminOopt(1);
                } else {
                  Swal.fire({ icon: 'error', title: 'Ошибка', text: data.error || 'Ошибка синхронизации' });
                }
              } catch (e) {
                Swal.fire({ icon: 'error', title: 'Ошибка', text: e.message });
              } finally {
                btnSyncOopt.disabled = false;
                btnSyncOopt.innerHTML = '<i class="bi bi-arrow-repeat"></i> Синхронизировать с карта.оцзк.рф';
              }
            });
          }

          async function handleSyncPotaParks(btn, defaultHtml) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Синхронизация...';
            try {
              var res = await fetch('/api/admin/pota/sync', { method: 'POST' });
              var data = await res.json();
              if (res.ok && data.success) {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({
                    icon: 'success',
                    title: 'Успешно!',
                    html: 'Синхронизировано <b>' + data.ruCount + '</b> парков РФ (' + data.regionalEntries + ' с мультирегионами)!<br>Привязано к ООПТ: <b>' + data.matched + '</b> объектов.'
                  });
                } else {
                  alert('✅ Синхронизировано ' + data.ruCount + ' парков РФ (' + data.regionalEntries + ' с мультирегионами)!');
                }
                if (typeof loadRegionsData === 'function') loadRegionsData();
                if (typeof loadAdminOoptStats === 'function') loadAdminOoptStats();
                if (typeof loadAdminOopt === 'function') loadAdminOopt(1);
              } else {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({ icon: 'error', title: 'Ошибка', text: data.error || 'Ошибка синхронизации' });
                } else {
                  alert('Ошибка: ' + (data.error || 'Ошибка синхронизации'));
                }
              }
            } catch (e) {
              if (typeof Swal !== 'undefined') {
                Swal.fire({ icon: 'error', title: 'Ошибка', text: e.message });
              } else {
                alert('Ошибка: ' + e.message);
              }
            } finally {
              btn.disabled = false;
              btn.innerHTML = defaultHtml;
            }
          }

          var btnSyncPotaOopt = document.getElementById('btn-sync-pota-oopt');
          if (btnSyncPotaOopt) {
            btnSyncPotaOopt.addEventListener('click', function() {
              handleSyncPotaParks(btnSyncPotaOopt, '<i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать парки POTA');
            });
          }

          var btnHarvestBoundaries = document.getElementById('btn-harvest-boundaries');
          if (btnHarvestBoundaries) {
            btnHarvestBoundaries.addEventListener('click', async function() {
              btnHarvestBoundaries.disabled = true;
              try {
                var statusRes = await fetch('/api/admin/oopt/boundaries/status');
                var st = await statusRes.json();
                if (!statusRes.ok) throw new Error(st.error || 'Не удалось получить статус границ');

                var lastRunText = st.lastRunAt ? ('<div class="text-muted small mt-1">Последний запуск: ' + new Date(st.lastRunAt).toLocaleString('ru-RU') + '</div>') : '';
                var runningBadge = st.isRunning ? '<div class="alert alert-warning py-1 px-2 small mt-2 mb-0">⏳ Сборщик уже работает в фоне прямо сейчас.</div>' : '';

                var dialogRes = await Swal.fire({
                  title: 'Пересбор границ ООПТ',
                  html:
                    '<div class="text-start small">' +
                      '<div>• Всего в кэше: <b>' + Number(st.totalCached || 0).toLocaleString('ru-RU') + '</b> (полигонов: <b>' + Number(st.withGeometry || 0).toLocaleString('ru-RU') + '</b>)</div>' +
                      '<div>• Недостаёт парков POTA: <b>' + Number(st.missingPota || 0).toLocaleString('ru-RU') + '</b></div>' +
                      '<div>• Помечено на обновление (<code>needs_refresh</code>): <b>' + Number(st.needsRefresh || 0).toLocaleString('ru-RU') + '</b></div>' +
                      '<div>• Устарело (&gt;' + (st.staleDays || 45) + ' дн.): <b>' + Number(st.staleCount || 0).toLocaleString('ru-RU') + '</b></div>' +
                      lastRunText +
                      runningBadge +
                      '<hr class="my-2"/>' +
                      '<label class="form-label fw-semibold mb-1">Режим обновления:</label>' +
                      '<select id="swal-boundary-mode" class="form-select form-select-sm">' +
                        '<option value="pending">Только недостающие, изменённые и устаревшие (рекомендуется)</option>' +
                        '<option value="force_pota">Принудительно перекачать все границы парков POTA</option>' +
                        '<option value="force_all">Принудительно перекачать все закешированные границы ООПТ</option>' +
                      '</select>' +
                      '<div class="text-muted mt-1" style="font-size:11px;">Выкачка идёт бережными батчами по 30 объектов с паузами, чтобы не нагружать карта.оцзк.рф.</div>' +
                    '</div>',
                  icon: 'question',
                  showCancelButton: true,
                  confirmButtonText: 'Запустить пересбор',
                  cancelButtonText: 'Отмена',
                  preConfirm: function() {
                    var sel = document.getElementById('swal-boundary-mode');
                    return sel ? sel.value : 'pending';
                  }
                });

                if (!dialogRes.isConfirmed) return;
                var mode = dialogRes.value || 'pending';
                var forceAll = mode !== 'pending';
                var scope = mode === 'force_all' ? 'all' : 'pota';

                btnHarvestBoundaries.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Запуск...';
                var postRes = await fetch('/api/admin/oopt/boundaries/harvest', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ forceAll: forceAll, scope: scope, batchSize: 30, delayMs: 2500 })
                });
                var postData = await postRes.json();
                if (!postRes.ok || !postData.success) {
                  throw new Error(postData.error || 'Ошибка запуска сборщика');
                }

                var msgParts = [];
                if (postData.markedForRefresh > 0) {
                  msgParts.push('Помечено в очередь на обновление: <b>' + Number(postData.markedForRefresh).toLocaleString('ru-RU') + '</b>.');
                }
                if (postData.started) {
                  msgParts.push('Запущен внеочередной батч (' + postData.batchSize + ' объектов) с паузами.');
                } else if (postData.alreadyRunning) {
                  msgParts.push('Сборщик уже выполняется в фоне и подхватит обновлённую очередь.');
                }
                Swal.fire({
                  icon: 'success',
                  title: 'Пересбор границ запущен',
                  html: msgParts.join('<br/>')
                });
              } catch (e) {
                Swal.fire({ icon: 'error', title: 'Ошибка', text: e.message });
              } finally {
                btnHarvestBoundaries.disabled = false;
                btnHarvestBoundaries.innerHTML = '<i class="bi bi-bounding-box"></i> Пересбор границ';
              }
            });
          }

          // Smart Parser per Manu R2BBX's instruction
          var ruToEnMap = {
            'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
            'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
            'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
            'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
            'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
          };

          function transliterateClient(str) {
            return (str || '').split('').map(function(c) {
              var lower = c.toLowerCase();
              var mapped = ruToEnMap[lower];
              if (mapped === undefined) return c;
              return c === c.toUpperCase() ? (mapped.charAt(0).toUpperCase() + mapped.slice(1)) : mapped;
            }).join('');
          }

          var BUREAUCRATIC_PATTERNS = [
            /федерального государственного автономного образовательного учреждения высшего образования/gi,
            /федерального государственного автономного образовательного учреждения высшего профессионального образования/gi,
            /федерального государственного автономного образовательного учреждения/gi,
            /федерального государственного автономного научного учреждения/gi,
            /федерального государственного автономного учреждения/gi,
            /федерального государственного бюджетного образовательного учреждения высшего образования/gi,
            /федерального государственного бюджетного образовательного учреждения высшего профессионального образования/gi,
            /федерального государственного бюджетного образовательного учреждения/gi,
            /федерального государственного бюджетного научного учреждения/gi,
            /федерального государственного бюджетного учреждения науки/gi,
            /федерального государственного бюджетного учреждения/gi,
            /федерального государственного казенного учреждения/gi,
            /государственного бюджетного образовательного учреждения высшего образования/gi,
            /государственного бюджетного образовательного учреждения высшего профессионального образования/gi,
            /государственного бюджетного образовательного учреждения/gi,
            /государственного образовательного учреждения высшего профессионального образования/gi,
            /государственного образовательного учреждения/gi,
            /государственного бюджетного учреждения/gi,
            /государственного казенного учреждения/gi,
            /государственного автономного учреждения/gi,
            /федерального бюджетного учреждения/gi,
            /федерального автономного учреждения/gi,
            /федерального казенного учреждения/gi,
            /федерального государственного автономного/gi,
            /федерального государственного бюджетного/gi,
            /федерального государственного казенного/gi,
            /федерального государственного/gi,
            /государственного бюджетного/gi,
            /государственного автономного/gi,
            /государственного казенного/gi,
            /высшего профессионального образования/gi,
            /высшего образования/gi,
            /образовательного учреждения/gi,
            /научного учреждения/gi,
            /бюджетного учреждения/gi,
            /автономного учреждения/gi,
            /казенного учреждения/gi,
            /обособленного подразделения/gi,
            /структурного подразделения/gi,
            /федерального исследовательского центра/gi,
            /исследовательского центра/gi,
            /научного центра/gi,
            /Сибирского отделения Российской академии наук/gi,
            /Дальневосточного отделения Российской академии наук/gi,
            /Уральского отделения Российской академии наук/gi,
            /Российской академии наук/gi,
            /Российской академии медицинских наук/gi,
            /Российской академии сельскохозяйственных наук/gi
          ];

          var CATEGORY_PREFIXES_CLIENT = [
            'Государственный природный биосферный заповедник',
            'Государственный природный заповедник',
            'Государственный природный заказник',
            'Государственный ландшафтный заказник',
            'Национальный природный парк',
            'Национальный парк',
            'Природный парк',
            'Памятник природы',
            'Охраняемый природный ландшафт',
            'Учебный Ботанический сад',
            'Учебный ботанический сад',
            'Главный ботанический сад',
            'Главного ботанического сада',
            'Ботанический сад-институт',
            'Дендрологический парк и ботанический сад',
            'Дендрологический парк',
            'Дендрологический сад',
            'Ботанический сад',
            'Дендрарий',
            'Чебоксарский филиал'
          ];

          function deduceOoptCategoryClient(rawTitle, category) {
            if (category && category.trim()) return category.trim();
            var t = (rawTitle || '').toLowerCase();
            if (t.indexOf('ботанический сад') !== -1 || t.indexOf('дендрологический') !== -1) return 'дендрологический парк и ботанический сад';
            if (t.indexOf('национальный парк') !== -1) return 'национальный парк';
            if (t.indexOf('биосферный заповедник') !== -1) return 'государственный природный биосферный заповедник';
            if (t.indexOf('заповедник') !== -1) return 'государственный природный заповедник';
            if (t.indexOf('заказник') !== -1) return 'государственный природный заказник';
            if (t.indexOf('памятник природы') !== -1) return 'памятник природы';
            if (t.indexOf('природный парк') !== -1) return 'природный парк';
            return 'ООПТ';
          }

          var RAW_GEOGRAPHIC_TERMS_CLIENT = [
            // 1. Specific multi-word landscape combinations
            ['лесная балка', 'Wooded Ravine'],
            ['степная балка', 'Steppe Ravine'],
            ['каменная балка', 'Rocky Ravine'],
            ['черная балка|чёрная балка', 'Black Ravine'],
            ['крутая балка', 'Steep Ravine'],
            ['глубокая балка', 'Deep Ravine'],
            ['сухая балка', 'Dry Ravine'],
            ['широкая балка', 'Broad Ravine'],
            ['долгая балка', 'Long Ravine'],
            ['сосновый бор', 'Pine Forest'],
            ['красный бор', 'Krasny Bor'],
            ['зеленый остров|зелёный остров', 'Green Island'],
            ['белое озеро', 'White Lake'],
            ['черное озеро|чёрное озеро', 'Black Lake'],
            ['святой источник', 'Holy Spring'],
            ['русский лес', 'Russian Forest'],
            ['три брата', 'Three Brothers'],
            ['дикое поле', 'Wild Field'],

            // 2. Prepositional phrases with settlements & locations
            ['у села|у с\\.', 'near the Village of'],
            ['у деревни|у д\\.', 'near the Village of'],
            ['у поселка|у посёлка|у пос\\.|у п\\.', 'near the Settlement of'],
            ['у города|у г\\.', 'near'],
            ['в окрестностях', 'in the Vicinity of'],
            ['в районе', 'in the Area of'],
            ['в пойме', 'in the Floodplain of'],
            ['в устье', 'at the Mouth of'],
            ['в истоке', 'at the Headwaters of'],
            ['в бухте', 'in Bay'],
            ['в губе', 'in Bay'],
            ['на реке|на р\\.', 'on the River'],
            ['на озере|на оз\\.', 'on Lake'],
            ['на острове|на о-ве|на о\\.', 'on Island'],
            ['на косе', 'on Spit'],
            ['на мысе', 'at Cape'],

            // 3. Known cities / urban forests / geographic adjectives
            ['химкинск(ом|ий|ого|ому|ая|ое|их)', 'Khimki'],
            ['битцевск(ом|ий|ого|ому|ая|ое|их)', 'Bitsevsky'],
            ['измайловск(ом|ий|ого|ому|ая|ое|их)', 'Izmaylovsky'],
            ['сокольническ(ом|ий|ого|ому|ая|ое|их)', 'Sokolniki'],
            ['авачинск(ой|ая|ую|ом|ий)', 'Avacha'],
            ['семеновск(ой|ая|ую|ом|ий|ое)', 'Semenovskaya'],
            ['ловозерск(ом|ий|ого|ому|ая|ое)', 'Lovozero'],
            ['никельск(ом|ий|ого|ому|ая|ое)', 'Nikel'],

            // 4. Prepositions (strictly Cyrillic-safe)
            ['вокруг', 'around'],
            ['между', 'between'],
            ['вблизи|возле|около|близ', 'near'],
            ['у(?=[ \\\\s]+[а-яёА-ЯЁ])', 'near'],
            ['во|в(?=[ \\\\s]+[а-яёА-ЯЁ])', 'in'],
            ['на(?=[ \\\\s]+[а-яёА-ЯЁ])', 'on'],
            ['под(?=[ \\\\s]+[а-яёА-ЯЁ])', 'near'],
            ['при(?=[ \\\\s]+[а-яёА-ЯЁ])', 'at'],
            ['со|с(?=[ \\\\s]+[а-яёА-ЯЁ])', 'with'],

            // 5. Parks and recreation
            ['лесопарк(а|е|ом|у)?', 'Forest Park'],
            ['парк(а|е|ом|у)?', 'Park'],
            ['сад(а|е|ом|у|ы)?', 'Garden'],
            ['дендрари(й|я|е|ем)', 'Arboretum'],
            ['ботаническ(ий|ая|ое|ого|ом)', 'Botanical'],

            // 6. Ravines, depressions, water bodies
            ['балк(а|и|е|у|ой)', 'Ravine'],
            ['овраг(а|е|ом|у|и)?', 'Ravine'],
            ['ложбин(а|ы|е|у)', 'Hollow'],
            ['пойм(а|ы|е|у)', 'Floodplain'],
            ['стариц(а|ы|е|у)', 'Oxbow Lake'],
            ['исток(а|е|ом|у)?', 'Headwaters'],
            ['усть(е|я|ем)', 'Mouth'],
            ['водопад(а|е|ом|у|ы)?', 'Waterfall'],
            ['родник(а|е|ом|у|и|ов)?', 'Spring'],
            ['источник(а|е|ом|у|и|ов)?', 'Spring'],
            ['ключ(а|е|ом|у|и|ей)?', 'Spring'],
            ['гейзер(а|е|ом|у|ы)?', 'Geyser'],
            ['водохранилищ(е|а|ем)', 'Reservoir'],
            ['пруд(а|е|ом|у|ы)?', 'Pond'],
            ['озер(о|а|е|ом|ёра)', 'Lake'],
            ['речк(а|и|е|у|ой)', 'Stream'],
            ['рек(а|и|е|у|ой)', 'River'],
            ['руче(й|я|е|ем|и)', 'Brook'],
            ['болот(о|а|е|ом)', 'Bog'],
            ['торфяник(а|е|ом|у)?', 'Peat Bog'],
            ['мох|мхи', 'Moss'],
            ['бухт(а|ы|е|у|ой)', 'Bay'],
            ['губ(а|ы|е|у|ой)', 'Bay'],
            ['залив(а|е|ом|у)?', 'Bay'],
            ['пролив(а|е|ом|у)?', 'Strait'],
            ['лиман(а|е|ом|у)?', 'Liman'],
            ['кос(а|ы|е|у|ой)', 'Spit'],
            ['мыс(а|е|ом|у)?', 'Cape'],
            ['остров(а|е|ом|у)?', 'Island'],
            ['полуостров(а|е|ом|у)?', 'Peninsula'],
            ['берег(а|у|е|ом)?', 'Shore'],
            ['побережь(е|я|ем)', 'Coast'],

            // 7. Mountains, rocks, geological
            ['гор(а|ы|е|у|ой)', 'Mountain'],
            ['хребет|хребта', 'Ridge'],
            ['гряд(а|ы|е|у)', 'Ridge'],
            ['увал(а|е|ом|у|ы)?', 'Ridge'],
            ['сопк(а|и|е|у)', 'Sopka'],
            ['скал(а|ы|е|у|ой)', 'Rock'],
            ['камень|камн(и|я|ем)', 'Stone'],
            ['пещер(а|ы|е|у)', 'Cave'],
            ['грот(а|е|ом|у|ы)?', 'Grotto'],
            ['утёс|утес(а|е|ом|у|ы)?', 'Cliff'],
            ['обнажени(е|я|ем)', 'Outcrop'],
            ['разрез(а|е|ом|у)?', 'Exposure'],
            ['каньон(а|е|ом|у)?', 'Canyon'],
            ['ущель(е|я|ем)', 'Gorge'],
            ['теснин(а|ы|е|у)', 'Gorge'],
            ['перевал(а|е|ом|у)?', 'Pass'],
            ['холм(а|е|ом|у|ы)?', 'Hill'],
            ['курган(а|е|ом|у|ы)?', 'Kurgan'],
            ['провал(а|е|ом|у)?', 'Sinkhole'],
            ['воронк(а|и|е|у)', 'Sinkhole'],

            // 8. Forest & Vegetation
            ['дубрав(а|ы|е|у)', 'Oak Grove'],
            ['дуб(а|е|ом|у|ы|ов)?', 'Oak'],
            ['сосн(а|ы|е|у|ой)', 'Pine'],
            ['берёз(а|ы|е|у)|берез(а|ы|е|у)', 'Birch'],
            ['лиственниц(а|ы|е|у)', 'Larch'],
            ['кедр(а|е|ом|у|ы|ов)?', 'Cedar'],
            ['кедровник(а|е|ом|у)?', 'Cedar Forest'],
            ['ель|ели|елью', 'Spruce'],
            ['ельник(а|е|ом|у)?', 'Spruce Forest'],
            ['пихт(а|ы|е|у)', 'Fir'],
            ['пихтарник(а|е|ом|у)?', 'Fir Forest'],
            ['лип(а|ы|е|у)', 'Linden'],
            ['липняк(а|е|ом|у)?', 'Linden Grove'],
            ['ольх(а|ы|е|у)', 'Alder'],
            ['ив(а|ы|е|у)', 'Willow'],
            ['можжевельник(а|е|ом|у)?', 'Juniper'],
            ['тисс?|тиссов(ый|ая|ое|ые|ом)', 'Yew'],
            ['рощ(а|и|е|у|ей)', 'Grove'],
            ['бор(а|е|ом|у)?', 'Pine Forest'],
            ['лес(а|е|ом|у)?', 'Forest'],
            ['массив(а|е|ом|у)?', 'Massif'],
            ['насаждени(я|й|ям)', 'Forest Stand'],
            ['посадк(и|ок|ам)', 'Plantations'],
            ['культур(ы|ах)', 'Plantations'],
            ['дач(а|и|е|у)', 'Forestry Estate'],
            ['лесничеств(о|а|е|ом)', 'Forestry'],
            ['лесхоз(а|е|ом)?', 'Forest Enterprise'],
            ['луг(а|е|ом|у|ов)?', 'Meadow'],
            ['степ(ь|и|ью)', 'Steppe'],
            ['дюн(а|ы|е|у)', 'Dune'],
            ['песк(и|ов|ам)', 'Sands'],
            ['урочищ(е|а|ем)', 'Tract'],
            ['участок|участка', 'Site'],
            ['пол(е|я|ем|ях|ей)', 'Field'],

            // 9. Common adjectives
            ['дик(ий|ая|ое|ие|ом|их)', 'Wild'],
            ['лесной|лесная|лесное|лесные|лесном', 'Forest'],
            ['горный|горная|горное|горные|горном', 'Mountain'],
            ['степной|степная|степное|степные|степном', 'Steppe'],
            ['приозерн(ый|ая|ое|ые|ом)', 'Lakeside'],
            ['приморск(ий|ая|ое|ие|ом)', 'Seaside'],
            ['приречн(ый|ая|ое|ые|ом)', 'Riverside'],
            ['заозерн(ый|ая|ое|ые|ом)', 'Zaozerny'],
            ['северн(ый|ая|ое|ые|ом)', 'Northern'],
            ['южн(ый|ая|ое|ые|ом)', 'Southern'],
            ['восточн(ый|ая|ое|ые|ом)', 'Eastern'],
            ['западн(ый|ая|ое|ые|ом)', 'Western'],
            ['центральн(ый|ая|ое|ые|ом)', 'Central'],
            ['верхн(ий|яя|ее|ие|ем)', 'Upper'],
            ['нижн(ий|яя|ее|ие|ем)', 'Lower'],
            ['средн(ий|яя|ее|ие|ем)', 'Middle'],
            ['больш(ой|ая|ое|ие|ом)', 'Great'],
            ['мал(ый|ая|ое|ые|ом)', 'Small'],
            ['бел(ый|ая|ое|ые|ом)', 'White'],
            ['черн(ый|ая|ое|ые|ом)|чёрн(ый|ая|ое|ые|ом)', 'Black'],
            ['красн(ый|ая|ое|ые|ом)', 'Red'],
            ['зелен(ый|ая|ое|ые|ом)|зелён(ый|ая|ое|ые|ом)', 'Green'],
            ['син(ий|яя|ее|ие|ем)', 'Blue'],
            ['голуб(ой|ая|ое|ые|ом)', 'Blue'],
            ['золот(ой|ая|ое|ые|ом)', 'Golden'],
            ['серебрян(ый|ая|ое|ые|ом)', 'Silver'],
            ['свят(ой|ая|ое|ые|ом)', 'Holy'],
            ['каменн(ый|ая|ое|ые|ом)', 'Stone'],
            ['песчан(ый|ая|ое|ые|ом)', 'Sandy'],
            ['торфян(ой|ая|ое|ые|ом)', 'Peat'],
            ['глубок(ий|ая|ое|ие|ом)', 'Deep'],
            ['крут(ой|ая|ое|ые|ом)', 'Steep'],
            ['широк(ий|ая|ое|ие|ом)', 'Broad'],
            ['долг(ий|ая|ое|ие|ом)', 'Long'],
            ['сух(ой|ая|ое|ые|ом)', 'Dry'],
            ['чист(ый|ая|ое|ые|ом)', 'Pure'],
            ['ясн(ый|ая|ое|ые|ом)', 'Bright'],
            ['тепл(ый|ая|ое|ые|ом)|тёпл(ый|ая|ое|ые|ом)', 'Warm'],
            ['холодн(ый|ая|ое|ые|ом)', 'Cold'],
            ['минеральн(ый|ая|ое|ые|ом|ых)', 'Mineral'],
            ['целебн(ый|ая|ое|ые|ом)', 'Healing'],
            ['древн(ий|яя|ее|ие|ем)', 'Ancient'],
            ['реликтов(ый|ая|ое|ые|ом)', 'Relict'],

            // 10. Academic & Institutional
            ['государственн(ый|ая|ое|ые|ого|ому|ом)', 'State'],
            ['федеральн(ый|ая|ое|ые|ого|ому|ом)', 'Federal'],
            ['университет(а|у|ом|е)?', 'University'],
            ['институт(а|у|ом|е)?', 'Institute'],
            ['академи(я|и|ю|ей)', 'Academy'],
            ['аграрн(ый|ая|ое|ые|ого|ому|ом)', 'Agrarian'],
            ['политехническ(ий|ая|ое|ие|ого|ому|ом)', 'Polytechnic'],
            ['медицинск(ий|ая|ое|ие|ого|ому|ом)', 'Medical'],
            ['педагогическ(ий|ая|ое|ие|ого|ому|ом)', 'Pedagogical'],
            ['технологическ(ий|ая|ое|ие|ого|ому|ом)', 'Technological'],
            ['приволжск(ий|ая|ое|ие|ого|ому|ом)', 'Volga Region']
          ];

          var GEOGRAPHIC_TERMS_CLIENT = RAW_GEOGRAPHIC_TERMS_CLIENT.map(function(item) {
            return [new RegExp('(?<![а-яёА-ЯЁa-zA-Z0-9])(' + item[0] + ')(?![а-яёА-ЯЁa-zA-Z0-9])', 'gi'), item[1]];
          });

          function getEnglishSuffixClient(category) {
            var c = (category || '').toLowerCase();
            if (c.indexOf('морск') !== -1) return 'State Marine Reserve';
            if (c.indexOf('биосферн') !== -1) return 'UNESCO Biosphere Reserve';
            if (c.indexOf('памятник природы') !== -1 || c.indexOf('памятные природные места') !== -1) return 'Natural Monument';
            if (c.indexOf('ботанический сад') !== -1 || c.indexOf('дендрологический') !== -1 || c.indexOf('дендрарий') !== -1) return 'Botanical Gardens';
            if (c.indexOf('национальный парк') !== -1) {
              if (c.indexOf('резерват') !== -1 || c.indexOf('reserve') !== -1) return 'National Park Reserve';
              if (c.indexOf('абориген') !== -1 || c.indexOf('aboriginal') !== -1) return 'National Park Aboriginal';
              return 'National Park';
            }
            if (c.indexOf('природно-исторический') !== -1 || c.indexOf('исторический парк') !== -1 || c.indexOf('историко-природный') !== -1) return 'National Historical Park';
            if (c.indexOf('ландшафтный заказник') !== -1 || c.indexOf('особо охраняемый природный ландшафт') !== -1) return 'Landscape Reserve';
            if (c.indexOf('заповедник') !== -1) return 'State Nature Preserve';
            if (c.indexOf('заказник') !== -1) return 'State Natural Reserve';
            if (c.indexOf('охраняемый природный ландшафт') !== -1) return 'Protected Landscape Area';
            if (c.indexOf('охраняемый ландшафт') !== -1) return 'Protected Landscape';
            if (c.indexOf('ресурсный резерват') !== -1) return 'Reserve';
            if (c.indexOf('природный резерват') !== -1) return 'Nature Conservation Reserve';
            if (c.indexOf('резерват') !== -1) return 'Reserve';
            if (c.indexOf('садово-паркового искусства') !== -1 || c.indexOf('ландшафтный парк') !== -1) return 'Landscape Park';
            if (c.indexOf('лесной парк') !== -1) return c.indexOf('государственный') !== -1 ? 'State Forest Park' : 'Park';
            if (c.indexOf('природный парк') !== -1 || c.indexOf('парковая зона') !== -1) return 'Nature Park';
            if (c.indexOf('рекреационная зона') !== -1 || c.indexOf('природная рекреационная') !== -1 || c.indexOf('ландшафтно-рекреационный') !== -1 || c.indexOf('территория рекреационного') !== -1) return 'Nature Recreational Area';
            if (c.indexOf('туристско-рекреацион') !== -1) return 'Recreation Site';
            if (c.indexOf('уникальное озеро') !== -1 || c.indexOf('озеро') !== -1) return 'National Lakeshore';
            if (c.indexOf('природный комплекс') !== -1) return 'Nature and Landscape Complex';
            if (c.indexOf('особо ценная территория') !== -1) return 'Area of Outstanding Natural Beauty';
            if (c.indexOf('экологический коридор') !== -1) return 'Ecological Site';
            if (c.indexOf('охраняемый природный объект') !== -1) return 'Protected Area';
            if (c.indexOf('зона покоя') !== -1) return 'Nature Reserve';
            if (c.indexOf('ландшафт') !== -1) return 'Protected Landscape';
            return 'State Natural Reserve';
          }

          function getDxEntityClient(regionName, title) {
            var r = (regionName || '').toLowerCase();
            var t = (title || '').toLowerCase();

            if (r.indexOf('калининград') !== -1 || t.indexOf('калининград') !== -1) return 'Kaliningrad (RU)';
            if (t.indexOf('франца-иосифа') !== -1 || t.indexOf('франца иосифа') !== -1 || t.indexOf('земля франца') !== -1 || r.indexOf('франца-иосифа') !== -1) {
              return 'Franz Josef Land (RU)';
            }

            var asiaticPatterns = [
              /(?<![а-яёa-z0-9])свердловск/i,
              /(?<![а-яёa-z0-9])челябинск/i,
              /(?<![а-яёa-z0-9])курганск/i,
              /(?<![а-яёa-z0-9])тюмен/i,
              /(?<![а-яёa-z0-9])ханты-мансий/i,
              /(?<![а-яёa-z0-9])югр/i,
              /(?<![а-яёa-z0-9])ямало-ненец/i,
              /(?<![а-яёa-z0-9])томск/i,
              /(?<![а-яёa-z0-9])омск/i,
              /(?<![а-яёa-z0-9])новосибирск/i,
              /(?<![а-яёa-z0-9])кемеров/i,
              /(?<![а-яёa-z0-9])алтай/i,
              /(?<![а-яёa-z0-9])красноярск/i,
              /(?<![а-яёa-z0-9])хакас/i,
              /(?<![а-яёa-z0-9])тыв/i,
              /(?<![а-яёa-z0-9])тув/i,
              /(?<![а-яёa-z0-9])иркутск/i,
              /(?<![а-яёa-z0-9])бурят/i,
              /(?<![а-яёa-z0-9])забайкал/i,
              /(?<![а-яёa-z0-9])якут/i,
              /(?<![а-яёa-z0-9])саха(?![а-яёa-z0-9]*лин)/i,
              /(?<![а-яёa-z0-9])амурск/i,
              /(?<![а-яёa-z0-9])хабаровск/i,
              /(?<![а-яёa-z0-9])приморск/i,
              /(?<![а-яёa-z0-9])еврейск/i,
              /(?<![а-яёa-z0-9])магадан/i,
              /(?<![а-яёa-z0-9])чукот/i,
              /(?<![а-яёa-z0-9])камчат/i,
              /(?<![а-яёa-z0-9])сахалин/i
            ];

            for (var i = 0; i < asiaticPatterns.length; i++) {
              if (asiaticPatterns[i].test(r)) return 'Asiatic Russia (RU)';
            }
            return 'European Russia (RU)';
          }

          var REGION_TO_POTA_LOCATION_CLIENT = {
            'ставрополь': 'RU-ST',
            'москва': 'RU-MC',
            'московская': 'RU-MS',
            'санкт-петербург': 'RU-SP',
            'ленинградская': 'RU-LN',
            'краснодарский': 'RU-KD',
            'калининградская': 'RU-KN',
            'ростовская': 'RU-RO',
            'волгоградская': 'RU-VG',
            'воронежская': 'RU-VR',
            'самарская': 'RU-SA',
            'саратовская': 'RU-SR',
            'нижегородская': 'RU-NZ',
            'татарстан': 'RU-TT',
            'башкортостан': 'RU-BK',
            'крым': 'RU-CR',
            'севастополь': 'RU-SE',
            'дагестан': 'RU-DA',
            'чечен': 'RU-CN',
            'ингушет': 'RU-IN',
            'кабардино-балкар': 'RU-KB',
            'карачаево-черкес': 'RU-KC',
            'северная осетия': 'RU-NO',
            'адыгея': 'RU-AD',
            'калмыкия': 'RU-KL',
            'астраханская': 'RU-AS',
            'архангельская': 'RU-AR',
            'мурманская': 'RU-MM',
            'вологодская': 'RU-VO',
            'карелия': 'RU-KI',
            'коми': 'RU-KO',
            'новгородская': 'RU-NG',
            'псковская': 'RU-PS',
            'тверская': 'RU-TV',
            'ярославская': 'RU-YS',
            'костромская': 'RU-KT',
            'ивановская': 'RU-IV',
            'владимирская': 'RU-VL',
            'рязанская': 'RU-RZ',
            'тульская': 'RU-TL',
            'калужская': 'RU-KG',
            'смоленская': 'RU-SM',
            'брянская': 'RU-BR',
            'орловская': 'RU-OL',
            'липецкая': 'RU-LP',
            'тамбовская': 'RU-TB',
            'белгородская': 'RU-BL',
            'курская': 'RU-KS',
            'пензенская': 'RU-PZ',
            'ульяновская': 'RU-UL',
            'кировская': 'RU-KV',
            'чуваш': 'RU-CV',
            'марий эл': 'RU-ME',
            'мордовия': 'RU-MR',
            'удмурт': 'RU-UD',
            'пермский': 'RU-PE',
            'оренбургская': 'RU-OB',
            'свердловская': 'RU-SV',
            'челябинская': 'RU-CL',
            'курганская': 'RU-KU',
            'тюменская': 'RU-TY',
            'ханты-мансийский': 'RU-KM',
            'ямало-ненецкий': 'RU-YN',
            'ненецкий': 'RU-NN',
            'земля франца-иосифа': 'RU-FJ',
            'русская арктика': 'RU-FJ',
            'франца-иосифа': 'RU-FJ',
            'новосибирская': 'RU-NS',
            'омская': 'RU-OM',
            'томская': 'RU-TO',
            'кемеровская': 'RU-KE',
            'алтайский': 'RU-AL',
            'алтай': 'RU-GA',
            'красноярский': 'RU-KX',
            'хакасия': 'RU-KK',
            'тыва': 'RU-TU',
            'иркутская': 'RU-IK',
            'бурятия': 'RU-BU',
            'забайкальский': 'RU-ZB',
            'сахалинская': 'RU-SL',
            'сахалин': 'RU-SL',
            'саха': 'RU-SK',
            'якутия': 'RU-SK',
            'еврейская': 'RU-YV',
            'амурская': 'RU-AM',
            'хабаровский': 'RU-KH',
            'приморский': 'RU-PR',
            'магаданская': 'RU-MG',
            'чукотский': 'RU-CK',
            'камчатский': 'RU-KQ'
          };

          var REGION_LOCATION_ENTRIES_CLIENT = Object.entries(REGION_TO_POTA_LOCATION_CLIENT).sort(function(a, b) {
            return b[0].length - a[0].length;
          });

          function getPotaLocationCodeClient(regionStr) {
            if (!regionStr) return '';
            var parts = regionStr.split(/[,;\/]+/).map(function(s) { return s.trim().toLowerCase(); });
            var found = [];
            for (var i = 0; i < parts.length; i++) {
              for (var j = 0; j < REGION_LOCATION_ENTRIES_CLIENT.length; j++) {
                var entry = REGION_LOCATION_ENTRIES_CLIENT[j];
                var kw = entry[0];
                var code = entry[1];
                var regex = new RegExp('(^|[^а-яёa-z0-9])' + kw, 'i');
                if (regex.test(parts[i])) {
                  if (found.indexOf(code) === -1) found.push(code);
                  break;
                }
              }
            }
            return found.join(', ');
          }

          function cleanOoptNameClient(rawTitle, category) {
            var name = (rawTitle || '').trim();

            for (var i = 0; i < BUREAUCRATIC_PATTERNS.length; i++) {
              name = name.replace(BUREAUCRATIC_PATTERNS[i], ' ');
            }
            name = name.replace(/\\s+/g, ' ').trim();

            for (var j = 0; j < CATEGORY_PREFIXES_CLIENT.length; j++) {
              var p = CATEGORY_PREFIXES_CLIENT[j];
              if (name.toLowerCase().indexOf(p.toLowerCase()) === 0) {
                var rem = name.substring(p.length).trim().replace(/^[-–—,: ]+/, '').trim();
                if (rem.length > 2) {
                  name = rem;
                  break;
                }
              }
            }

            var quoteMatch = name.match(/["«]([^"»]+)["»]/);
            if (quoteMatch && quoteMatch[1].length > 3) {
              var beforeQuote = name.substring(0, quoteMatch.index).trim().replace(/^[-–—,: ]+/, '').trim();
              var afterQuote = name.substring(quoteMatch.index + quoteMatch[0].length).trim().replace(/^[-–—,: ]+/, '').trim();

              if (afterQuote && (afterQuote.indexOf('им.') !== -1 || afterQuote.toLowerCase().indexOf('имени') !== -1 || afterQuote.toLowerCase().indexOf('в честь') !== -1)) {
                name = quoteMatch[1].trim() + ' ' + afterQuote;
              } else if (!beforeQuote || beforeQuote.length < 5 || /^(при|на|базе|отделения|института|центра)\\b/i.test(beforeQuote)) {
                name = quoteMatch[1].trim();
              } else if (beforeQuote.indexOf('им.') !== -1 || beforeQuote.toLowerCase().indexOf('имени') !== -1) {
                name = beforeQuote + ' (' + quoteMatch[1].trim() + ')';
              } else {
                name = quoteMatch[1].trim();
              }
            }

            name = name.replace(/["«]/g, '').replace(/["»]/g, '')
              .replace(/([А-ЯЁA-Z]\\.)\\s*([А-ЯЁA-Z]\\.)\\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2 $3')
              .replace(/([А-ЯЁA-Z]\\.)\\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2')
              .replace(/Московского государственного университета/gi, 'МГУ')
              .replace(/Московский государственный университет/gi, 'МГУ')
              .replace(/имени М\\.?В\\.?\\s*Ломоносова/gi, 'им. М. В. Ломоносова')
              .replace(/имени\\s+/gi, 'им. ')
              .replace(/\\s+/g, ' ')
              .trim();

            for (var k = 0; k < CATEGORY_PREFIXES_CLIENT.length; k++) {
              var p2 = CATEGORY_PREFIXES_CLIENT[k];
              if (name.toLowerCase().indexOf(p2.toLowerCase()) === 0) {
                var rem2 = name.substring(p2.length).trim().replace(/^[-–—,: ]+/, '').trim();
                if (rem2.length > 2) {
                  name = rem2;
                  break;
                }
              }
            }

            return name.replace(/^[-–—,: ]+/, '').trim();
          }

          function translateOoptNameToEnglishClient(cleanName, category) {
            var s = cleanName;
            s = s.replace(/Биологического факультета МГУ им\\.? М\\.?В\\.?\\s*Ломоносова/gi, 'MSU Faculty of Biology')
                 .replace(/МГУ им\\.? М\\.?В\\.?\\s*Ломоносова/gi, 'MSU')
                 .replace(/МГУ/g, 'MSU')
                 .replace(/БИН РАН/g, 'BIN RAS')
                 .replace(/РАН/g, 'RAS')
                 .replace(/СО РАН/g, 'SB RAS')
                 .replace(/Петра Великого/gi, 'Peter the Great');

            s = s.replace(/([А-ЯЁA-Z]\\.)\\s*([А-ЯЁA-Z]\\.)\\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2 $3');
            s = s.replace(/([А-ЯЁA-Z]\\.)\\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2');

            s = s.replace(/(?:^|\\s)(?:имени|им\\.)\\s+/gi, ' named after ');
            s = s.replace(/(named after\\s+[А-ЯЁA-Z]\\.\\s*(?:[А-ЯЁA-Z]\\.\\s*)?[А-ЯЁ][а-яё]+?(?:ов|ев|ёв|ин))а(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1');
            s = s.replace(/(named after\\s+[А-ЯЁA-Z]\\.\\s*(?:[А-ЯЁA-Z]\\.\\s*)?[А-ЯЁ][а-яё]+?)ского(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1ский');
            s = s.replace(/(named after\\s+[А-ЯЁA-Z]\\.\\s*(?:[А-ЯЁA-Z]\\.\\s*)?[А-ЯЁ][а-яё]+?)кого(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1кий');

            for (var k = 0; k < GEOGRAPHIC_TERMS_CLIENT.length; k++) {
              s = s.replace(GEOGRAPHIC_TERMS_CLIENT[k][0], GEOGRAPHIC_TERMS_CLIENT[k][1]);
            }

            var en = transliterateClient(s);
            en = en.replace(/skogo\\b/gi, 'sky')
                   .replace(/skoy\\b/gi, 'skaya')
                   .replace(/skom\\b/gi, 'sky')
                   .replace(/skogo gosudarstvennogo\\b/gi, 'State')
                   .replace(/gosudarstvennogo\\b/gi, 'State')
                   .replace(/pedagogicheskogo\\b/gi, 'Pedagogical')
                   .replace(/universiteta\\b/gi, 'University')
                   .replace(/instituta\\b/gi, 'Institute');

            var words = en.split(/\\s+/).map(function(w, idx) {
              if (!w) return '';
              var lower = w.toLowerCase();
              if (idx > 0 && ['in', 'on', 'near', 'at', 'with', 'between', 'around', 'of', 'the', 'and', 'a', 'an', 'named', 'after'].indexOf(lower) !== -1) {
                return lower;
              }
              return w.charAt(0).toUpperCase() + w.slice(1);
            });

            return words.join(' ').replace(/\\s+/g, ' ').trim();
          }

          function transliterateOnlyClient(cleanName) {
            if (!cleanName) return '';
            var s = cleanName.replace(/["«]/g, '').replace(/["»]/g, '').trim();

            s = s.replace(/Биологического факультета МГУ им\\.? М\\.?В\\.?\\s*Ломоносова/gi, 'MSU Faculty of Biology')
                 .replace(/МГУ им\\.? М\\.?В\\.?\\s*Ломоносова/gi, 'MSU')
                 .replace(/МГУ/g, 'MSU')
                 .replace(/БИН РАН/g, 'BIN RAS')
                 .replace(/РАН/g, 'RAS')
                 .replace(/СО РАН/g, 'SB RAS');

            var en = transliterateClient(s);

            en = en.split(' ').map(function(w) {
              return w ? (w.charAt(0).toUpperCase() + w.slice(1)) : '';
            }).join(' ').trim();

            return en.replace(/\\s+/g, ' ').trim();
          }

          function levenshteinClient(a, b) {
            var m = a.length, n = b.length;
            var dp = [];
            for (var i = 0; i <= m; i++) {
              dp[i] = [];
              for (var j = 0; j <= n; j++) dp[i][j] = 0;
              dp[i][0] = i;
            }
            for (var j = 0; j <= n; j++) dp[0][j] = j;
            for (var i = 1; i <= m; i++) {
              for (var j = 1; j <= n; j++) {
                var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
                dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
              }
            }
            return dp[m][n];
          }

          function normalizeForSimClient(str) {
            if (!str) return '';
            return str.toLowerCase()
              .replace(/[-'"’_]/g, ' ')
              .replace(/(?:skiy|skij|skyy|sky|ski)(?=[ \t]|$)/g, 'ski')
              .replace(/(?:yy|iy|ij|y|i)(?=[ \t]|$)/g, 'i')
              .replace(/shch/g, 'sh')
              .replace(/kh/g, 'h')
              .replace(/ts|tc/g, 'c')
              .replace(/ya|ia|ja/g, 'ya')
              .replace(/yu|iu|ju/g, 'yu')
              .replace(/zh/g, 'z')
              .replace(/ch/g, 'c')
              .replace(/[ \t]+/g, '')
              .trim();
          }

          function areNamesSubstantiallyIdenticalClient(a, b) {
            if (!a || !b) return false;
            var lowA = a.toLowerCase().trim();
            var lowB = b.toLowerCase().trim();
            if (lowA === lowB) return true;
            var normA = normalizeForSimClient(lowA);
            var normB = normalizeForSimClient(lowB);
            if (normA === normB) return true;
            var maxLen = Math.max(lowA.length, lowB.length);
            if (maxLen > 0) {
              var dist = levenshteinClient(lowA, lowB);
              var sim = 1 - (dist / maxLen);
              if (sim >= 0.75) return true;
            }
            var normMaxLen = Math.max(normA.length, normB.length);
            if (normMaxLen >= 4) {
              var normDist = levenshteinClient(normA, normB);
              if (normDist <= 2) return true;
            }
            return false;
          }

          function formatDualParkNameClient(cleanName, category) {
            if (!cleanName) return '';
            var translated = translateOoptNameToEnglishClient(cleanName, category);
            var transliterated = transliterateOnlyClient(cleanName);

            if (translated && transliterated && translated.toLowerCase() !== transliterated.toLowerCase()) {
              if (translated.indexOf('(') === -1) {
                if (areNamesSubstantiallyIdenticalClient(translated, transliterated)) {
                  return translated;
                }
                var words = translated.trim().split(/\s+/).filter(Boolean);
                // Per Manu R2BBX: if translated name is long (> 3 words or > 30 characters), use translation only
                if (words.length > 3 || translated.length > 30) {
                  return translated;
                }
                return translated + ' (' + transliterated + ')';
              }
            }
            return translated || transliterated || '';
          }

          function cleanClusterNameClient(name) {
            if (!name || typeof name !== 'string') return '';
            var s = name
              .replace(/&quot;/g, '"')
              .replace(/&amp;/g, '&')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&#39;|&apos;/g, "'")
              .replace(/&laquo;|&raquo;/g, '"')
              .replace(/&nbsp;/g, ' ')
              .trim();

            var quoteMatch = s.match(/^(?:участок|кластер|сектор|зона|часть|территория|отделение)?[ \t]*["«]([^"»]+)["»]$/i);
            if (quoteMatch && quoteMatch[1].trim()) {
              s = quoteMatch[1].trim();
            } else {
              var stripped = s.replace(/^(?:участок|кластер|сектор|зона|часть|территория|отделение)[ \t]*(?:№|n|#|no\.?)?[ \t]*[-–—:]?[ \t]*/i, '').trim();
              if (stripped && !/^(?:[0-9]+|[ivx]+|[a-zа-я](?:-[0-9]+)?)$/i.test(stripped)) {
                s = stripped;
              }
            }

            var trailingStripped = s.replace(/[ \t]+(?:участок|кластер|сектор|зона|часть|территория|отделение)$/i, '').trim();
            if (trailingStripped && !/^(?:№|n|#|no\.?)?[ \t]*[-–—]?$/i.test(trailingStripped)) {
              s = trailingStripped;
            }

            s = s.replace(/^["'«]+|["'»]+$/g, '').trim();
            return s;
          }

          function isGenericClusterNameClient(name) {
            if (!name || typeof name !== 'string') return true;
            var cleaned = cleanClusterNameClient(name);
            var s = cleaned.trim().toLowerCase();
            if (!s || s === 'название' || s === 'участок' || s === 'кластер' || s === 'сектор' || s === 'зона' || s === 'часть') return true;
            if (/^[0-9]+$/.test(s)) return true;
            if (/^[0-9]+-(?:й|ой|ий|ый)[ \t]+(?:участок|кластер|сектор)$/i.test(s)) return true;
            if (/^(?:участок|кластер|сектор|зона|часть|территория|отделение)[ \t]*(?:№|n|#|no\.?)?[ \t]*[-–—]?[ \t]*(?:[0-9]+|[ivx]+|[a-zа-я](?:-[0-9]+)?)?$/i.test(s)) {
              return true;
            }
            return false;
          }

          function getUchastokWordClient(count) {
            var mod100 = count % 100;
            var mod10 = count % 10;
            if (mod100 >= 11 && mod100 <= 14) return count + ' участков';
            if (mod10 === 1) return count + ' участок';
            if (mod10 >= 2 && mod10 <= 4) return count + ' участка';
            return count + ' участков';
          }

          function isSameOrOverlappingRegionClient(regionA, regionB) {
            if (!regionA || !regionB) return false;
            var getStems = function(str) {
              return String(str).toLowerCase()
                .replace(/(?:^|\s)г\.?\s+/g, ' ')
                .split(/[,;\\n()]+/)
                .map(function(s) {
                  return s.replace(/(республика|край|область|автономный|округ|город|федеральный|значения)/g, '').trim();
                })
                .filter(function(s) { return s.length >= 3; });
            };
            var stemsA = getStems(regionA);
            var stemsB = getStems(regionB);
            for (var i = 0; i < stemsA.length; i++) {
              for (var j = 0; j < stemsB.length; j++) {
                var a = stemsA[i];
                var b = stemsB[j];
                if ((a.indexOf('омск') !== -1 || b.indexOf('омск') !== -1) && (a.indexOf('томск') !== -1 || b.indexOf('томск') !== -1 || a.indexOf('костром') !== -1 || b.indexOf('костром') !== -1)) {
                  continue;
                }
                var isYamalA = a.indexOf('ямал') !== -1 || a.indexOf('долган') !== -1;
                var isYamalB = b.indexOf('ямал') !== -1 || b.indexOf('долган') !== -1;
                if (isYamalA !== isYamalB && (a.indexOf('ненец') !== -1 || b.indexOf('ненец') !== -1)) {
                  continue;
                }
                if (a.indexOf(b) !== -1 || b.indexOf(a) !== -1) {
                  return true;
                }
              }
            }
            return false;
          }

          function formatClarificationClient(profile, status, area, nestedOopt, rawTitle, cleanName, nid, parentPota, clusterCount, clusters, region) {
            var parts = [];
            if (status && status !== 'действующий') {
              if (status === 'реорганизованный') {
                parts.push('⚠️ Реорганизован' + (parentPota && parentPota.reference ? (' (в составе ' + parentPota.reference + ')') : ''));
              } else {
                parts.push('Статус: ' + status);
              }
            }

            // 1. Profile and Area of the OOPT being submitted (ALWAYS in first place per Manu R2BBX)
            if (profile) parts.push('Профиль: ' + profile);
            if (area) parts.push('Площадь: ' + Number(area).toLocaleString('ru-RU') + ' га');

            // 2. Clusters (Priority 2 per Manu R2BBX: "Далее сверять кластерность - и если 2+ - тоже писать")
            var cCount = Number(clusterCount) || 0;
            var cList = [];
            if (Array.isArray(clusters)) {
              cList = clusters;
            } else if (typeof clusters === 'string' && clusters.trim()) {
              try {
                cList = JSON.parse(clusters);
              } catch (_) {}
            }
            if (cCount >= 2 || cList.length >= 2) {
              var effectiveCount = Math.max(cCount, cList.length);
              var validClusters = cList
                .map(function(c) {
                  return {
                    name: cleanClusterNameClient(c ? c.name : ''),
                    area: c ? c.area : ''
                  };
                })
                .filter(function(c) { return c && c.name && c.name.toLowerCase() !== 'название' && c.name.trim().length > 0; });

              var currentText = parts.join('. ');
              var maxClusterLen = Math.max(0, 255 - (currentText ? currentText.length + 2 : 0));
              var prefix = 'Кластерность: ' + getUchastokWordClient(effectiveCount);
              var clusterPart = prefix;

              var hasDistinctNames = validClusters.some(function(c) { return !isGenericClusterNameClient(c.name); });

              if (hasDistinctNames && validClusters.length > 0) {
                // 1. Try with cluster names and areas (if all clusters fit within maxClusterLen)
                var candWithArea = prefix + ' (' + validClusters.map(function(c) {
                  var name = (c.name || '').trim();
                  if (!c.area) return name;
                  var a = String(c.area).trim();
                  if (!a) return name;
                  var withGa = /га$/i.test(a) ? a : (a + ' га');
                  return name + ' ' + withGa;
                }).join(', ') + ')';

                if (candWithArea.length <= maxClusterLen) {
                  clusterPart = candWithArea;
                } else {
                  // 2. Try with names only (if all clusters fit within maxClusterLen)
                  var candNamesOnly = prefix + ' (' + validClusters.map(function(c) { return (c.name || '').trim(); }).join(', ') + ')';
                  if (candNamesOnly.length <= maxClusterLen) {
                    clusterPart = candNamesOnly;
                  } else {
                    // 3. If full list does not fit within 255 chars, IGNORE the list completely per Manu R2BBX!
                    clusterPart = prefix;
                  }
                }
              }
              parts.push(clusterPart);
            }

            // 3. Additional: Nested OOPTs (Priority 3 per Manu R2BBX: count of nested OOPTs, e.g. "В границах ООПТ: ## иных ООПТ")
            var nestedList = [];
            if (Array.isArray(nestedOopt)) {
              nestedList = nestedOopt;
            } else if (typeof nestedOopt === 'string' && nestedOopt.trim()) {
              try {
                nestedList = JSON.parse(nestedOopt);
              } catch (_) {
                nestedList = nestedOopt.split(/[,;\\n]+/).map(function(s) { return { name: s.trim() }; }).filter(function(x) { return x.name; });
              }
            }

            var selfTitle = (rawTitle || '').toLowerCase().trim();
            var selfClean = (cleanName || '').toLowerCase().trim();
            var selfNid = nid ? Number(nid) : null;

            var validNested = (nestedList || []).filter(function(n) {
              var name = typeof n === 'string' ? n : (n.name || n.title || '');
              var cleanN = name.toLowerCase().trim();
              var nNid = (typeof n === 'object' && n.nid) ? Number(n.nid) : null;
              if (selfNid && nNid && selfNid === nNid) return false;
              if (cleanN && (cleanN === selfTitle || cleanN === selfClean)) return false;
              return !!cleanN;
            });

            if (validNested.length > 0) {
              var count = validNested.length;
              var mod10 = count % 10;
              var mod100 = count % 100;
              var countWord = count + ' иных ООПТ';
              if (mod100 < 11 || mod100 > 14) {
                if (mod10 === 1) {
                  countWord = count + ' иная ООПТ';
                }
              }
              var curText = parts.join('. ');
              var remSpace = 255 - (curText ? curText.length + 2 : 0);
              var nestedCand = 'В границах ООПТ: ' + countWord;
              if (nestedCand.length <= remSpace) {
                parts.push(nestedCand);
              }
            }

            var text = parts.join('. ');
            if (text.length > 255) {
              text = text.substring(0, 252).trim() + '...';
            }
            return text;
          }

          function epsg3857ToWgs84Client(x, y) {
            var numX = Number(x);
            var numY = Number(y);
            if (isNaN(numX) || isNaN(numY)) return { lat: null, lon: null };
            var lon = Number(((numX / 20037508.34) * 180).toFixed(4));
            var lat = (numY / 20037508.34) * 180;
            lat = Number(((180 / Math.PI) * (2 * Math.atan(Math.exp((lat * Math.PI) / 180)) - Math.PI / 2)).toFixed(4));
            return { lat: lat, lon: lon };
          }

          function parseOoptForSubmitter(rawTitle, category, sigDisplay, ate, lat, lon, nid, area, status, profile, nestedOopt, parentPota, clusterCount, clusters, rfSubjects, internationalStatus) {
            var detectedCategory = deduceOoptCategoryClient(rawTitle, category);
            var cleanName = cleanOoptNameClient(rawTitle, detectedCategory);
            var nameEn = formatDualParkNameClient(cleanName, detectedCategory);
            var statusEn = getEnglishSuffixClient(detectedCategory);
            if (statusEn === 'State Biosphere Nature Reserve' ||
                (rawTitle && /биосферн/i.test(rawTitle)) ||
                (category && /биосферн/i.test(category)) ||
                (internationalStatus && /биосферн|юнеско|unesco/i.test(internationalStatus))) {
              statusEn = 'UNESCO Biosphere Reserve';
            }
            var catDisplay = detectedCategory.charAt(0).toUpperCase() + detectedCategory.slice(1);

            var fullStatus = sigDisplay ? (catDisplay + ' (' + sigDisplay + ' значение)') : catDisplay;
            var region = rfSubjects || ate || '';
            if (region.indexOf('(') !== -1) region = region.split('(')[0].trim();

            var dxEntity = getDxEntityClient(region, rawTitle);
            var locationCode = getPotaLocationCodeClient(region);

            var numNid = parseInt(nid, 10);
            var isNextgisArchived = !isNaN(numNid) && numNid > 66061;
            var siteUrl = 'https://карта.оцзк.рф/';
            if (nid) {
              if (!isNextgisArchived) {
                siteUrl = 'https://ooptaari.nextgis.ru/node/' + nid;
              } else {
                siteUrl = 'https://карта.оцзк.рф/';
              }
            }

            var latVal = (lat !== null && lat !== undefined && lat !== '' && !isNaN(Number(lat))) ? Number(lat).toFixed(4) : '';
            var lonVal = (lon !== null && lon !== undefined && lon !== '' && !isNaN(Number(lon))) ? Number(lon).toFixed(4) : '';
            if (latVal && lonVal && (Math.abs(Number(latVal)) > 90 || Math.abs(Number(lonVal)) > 180)) {
              var wgs = epsg3857ToWgs84Client(lonVal, latVal);
              if (wgs.lat !== null && wgs.lon !== null) {
                latVal = wgs.lat.toFixed(4);
                lonVal = wgs.lon.toFixed(4);
              }
            }

            var clarifyText = formatClarificationClient(profile, status, area, nestedOopt, rawTitle, cleanName, nid, parentPota, clusterCount, clusters, region);

            return {
              nid: nid,
              name: cleanName,
              nameEn: nameEn,
              statusEn: statusEn,
              status: fullStatus,
              dxEntity: dxEntity,
              locationCode: locationCode,
              region: region,
              lat: latVal,
              lon: lonVal,
              site: siteUrl,
              isNextgisArchived: isNextgisArchived,
              clarification: clarifyText
            };
          }

          function updateSubmitterPreview() {
            var name = document.getElementById('subm-name').value;
            var nameEn = document.getElementById('subm-name-en').value;
            var statusEn = document.getElementById('subm-status-en').value;
            var status = document.getElementById('subm-status').value;
            var dxEntity = document.getElementById('subm-dx-entity')?.value || '';
            var locationCode = document.getElementById('subm-location-code')?.value || '';
            var region = document.getElementById('subm-region').value;
            var lat = document.getElementById('subm-lat').value;
            var lon = document.getElementById('subm-lon').value;
            var site = document.getElementById('subm-site').value;
            var clarify = document.getElementById('subm-clarify').value;

            // Update character counter
            var counterEl = document.getElementById('subm-clarify-counter');
            if (counterEl) {
              var len = clarify.length;
              counterEl.textContent = len + ' / 255';
              if (len > 255) {
                counterEl.className = 'badge bg-danger font-monospace';
              } else if (len > 220) {
                counterEl.className = 'badge bg-warning text-dark font-monospace';
              } else {
                counterEl.className = 'badge bg-light text-secondary border font-monospace';
              }
            }

            var lines = [
              'Название парка/ООПТ: ' + name,
              'Название для POTA (EN): ' + nameEn,
              'Статус ООПТ для POTA (EN): ' + statusEn,
              'Статус (парк/ООПТ и т.п.): ' + status,
              'DX Entity: ' + dxEntity,
              'Локация POTA: ' + locationCode,
              'Регион России: ' + region,
              'Координата первая с яндекс-карт: ' + lat,
              'Координата вторая: ' + lon,
              'Сайт объекта, ссылка: ' + site,
              'Уточнение (не обязательно): ' + clarify
            ];
            var text = lines.join(String.fromCharCode(10));
            document.getElementById('subm-preview').textContent = text;

            var yandexLink = document.getElementById('subm-yandex-link');
            var yandexText = document.getElementById('subm-yandex-text');
            if (lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
              yandexLink.href = 'https://yandex.ru/maps/?pt=' + lon.trim() + ',' + lat.trim() + '&z=14&l=map';
              if (yandexText) yandexText.textContent = 'Проверить в Яндекс.Картах';
            } else {
              var q = (name + ' ' + region).trim();
              yandexLink.href = 'https://yandex.ru/maps/?text=' + encodeURIComponent(q);
              if (yandexText) yandexText.textContent = '🔍 Найти в Яндекс.Картах';
            }

            var rusoirLink = document.getElementById('subm-rusoir-link');
            var rusoirText = document.getElementById('subm-rusoir-text');
            if (rusoirLink) {
              if (window.__currentSubmRusoirUrl) {
                rusoirLink.href = window.__currentSubmRusoirUrl;
                if (rusoirText) rusoirText.textContent = 'RusOIR ✓';
              } else {
                rusoirLink.href = 'https://rusoir.com/search?q=' + encodeURIComponent(name);
                if (rusoirText) rusoirText.textContent = 'RusOIR';
              }
            }
            return text;
          }

          // Bind preview updates on input changes
          ['subm-name', 'subm-name-en', 'subm-status-en', 'subm-status', 'subm-dx-entity', 'subm-location-code', 'subm-lat', 'subm-lon', 'subm-region', 'subm-site', 'subm-clarify'].forEach(function(id) {
            var el = document.getElementById(id);
            if (el) el.addEventListener('input', updateSubmitterPreview);
            if (el && el.tagName === 'SELECT') el.addEventListener('change', updateSubmitterPreview);
          });

          // Quick preset buttons for clarification field
          document.querySelectorAll('.clarify-preset-btn').forEach(function(btn) {
            btn.addEventListener('click', function() {
              var txt = this.getAttribute('data-text');
              var clarifyEl = document.getElementById('subm-clarify');
              if (!clarifyEl) return;
              var cur = (clarifyEl.value || '').trim();
              if (cur && !cur.includes(txt)) {
                clarifyEl.value = (cur + ' ' + txt).slice(0, 255);
              } else if (!cur) {
                clarifyEl.value = txt.slice(0, 255);
              }
              clarifyEl.dispatchEvent(new Event('input'));
            });
          });

          // Smart coordinate parsing & auto-split for lat/lon (Zero-backslash regexes for template literal safety)
          function parseCoordString(text) {
            if (!text || typeof text !== 'string') return null;
            var s = text.trim();
            // 1. Check Yandex Maps URL: pt=lon,lat
            var ptMatch = s.match(/[?&]pt=([0-9.]+),([0-9.]+)/);
            if (ptMatch) {
              var lat = Number(parseFloat(ptMatch[2]).toFixed(4));
              var lon = Number(parseFloat(ptMatch[1]).toFixed(4));
              if (!isNaN(lat) && !isNaN(lon)) return { lat: lat, lon: lon };
            }
            // 2. Check DMS (e.g. 55°52'30"N 37°46'10"E)
            var dmsMatch = s.match(/([0-9]+)[^0-9]+([0-9]+)[^0-9]+([0-9.]+)[ "]*([NSns])[^0-9]+([0-9]+)[^0-9]+([0-9]+)[^0-9]+([0-9.]+)[ "]*([EWew])/);
            if (dmsMatch) {
              var latDms = parseInt(dmsMatch[1], 10) + parseInt(dmsMatch[2], 10)/60 + parseFloat(dmsMatch[3])/3600;
              if (dmsMatch[4].toUpperCase() === 'S') latDms = -latDms;
              var lonDms = parseInt(dmsMatch[5], 10) + parseInt(dmsMatch[6], 10)/60 + parseFloat(dmsMatch[7])/3600;
              if (dmsMatch[8].toUpperCase() === 'W') lonDms = -lonDms;
              return { lat: Number(latDms.toFixed(4)), lon: Number(lonDms.toFixed(4)) };
            }
            // 3. Russian decimal comma: "55,8821 37,7812" or "55,8821; 37,7812"
            if (/^[0-9]+,[0-9]+[ \t;]+[0-9]+,[0-9]+$/.test(s)) {
              var commaParts = s.split(/[ \t;]+/);
              var cLat = parseFloat(commaParts[0].replace(',', '.'));
              var cLon = parseFloat(commaParts[1].replace(',', '.'));
              if (!isNaN(cLat) && !isNaN(cLon)) return { lat: Number(cLat.toFixed(4)), lon: Number(cLon.toFixed(4)) };
            }
            // 4. Standard comma / space / semicolon / slash separated floats (e.g. "56.452771, 45.3898")
            var clean = s.replace(/,/g, ' ');
            var nums = clean.match(/[-+]?[0-9]+(?:[.][0-9]+)?/g);
            if (nums && nums.length >= 2) {
              var n1 = parseFloat(nums[0]);
              var n2 = parseFloat(nums[1]);
              if (!isNaN(n1) && !isNaN(n2)) {
                if (Math.abs(n1) > 90 || Math.abs(n2) > 180) {
                  // EPSG:3857 Web Mercator meters detection
                  var wgsA = epsg3857ToWgs84Client(n2, n1);
                  var wgsB = epsg3857ToWgs84Client(n1, n2);
                  var isRuA = wgsA.lat !== null && wgsA.lat >= 41 && wgsA.lat <= 82 && (wgsA.lon >= 19 || wgsA.lon <= -168);
                  var isRuB = wgsB.lat !== null && wgsB.lat >= 41 && wgsB.lat <= 82 && (wgsB.lon >= 19 || wgsB.lon <= -168);
                  if (isRuA && !isRuB) return wgsA;
                  if (isRuB && !isRuA) return wgsB;
                  if (wgsA.lat !== null && Math.abs(wgsA.lat) <= 90 && Math.abs(wgsA.lon) <= 180) return wgsA;
                  if (wgsB.lat !== null && Math.abs(wgsB.lat) <= 90 && Math.abs(wgsB.lon) <= 180) return wgsB;
                }
                return { lat: Number(n1.toFixed(4)), lon: Number(n2.toFixed(4)) };
              }
            }
            return null;
          }

          function applySmartCoordPair(parsed) {
            if (!parsed) return false;
            var latInput = document.getElementById('subm-lat');
            var lonInput = document.getElementById('subm-lon');
            if (latInput && lonInput) {
              latInput.value = parsed.lat.toFixed(4);
              lonInput.value = parsed.lon.toFixed(4);
              updateSubmitterPreview();
              
              [latInput, lonInput].forEach(function(el) {
                el.classList.add('is-valid');
                setTimeout(function() { el.classList.remove('is-valid'); }, 2000);
              });
              return true;
            }
            return false;
          }

          ['subm-lat', 'subm-lon'].forEach(function(id) {
            var el = document.getElementById(id);
            if (el) {
              el.addEventListener('paste', function(e) {
                var clip = e.clipboardData || window.clipboardData;
                var pasted = clip ? (clip.getData('text/plain') || clip.getData('text')) : '';
                if (pasted) {
                  var parsed = parseCoordString(pasted);
                  if (parsed) {
                    e.preventDefault();
                    applySmartCoordPair(parsed);
                  }
                }
              });
              el.addEventListener('input', function(e) {
                var val = e.target.value;
                var parsed = parseCoordString(val);
                if (parsed) {
                  applySmartCoordPair(parsed);
                }
              });
            }
          });

          // Quick POTA Type chip buttons
          document.addEventListener('click', function(e) {
            var quickBtn = e.target.closest('.quick-pota-type-btn');
            if (quickBtn) {
              var t = quickBtn.getAttribute('data-type');
              if (t) {
                var input = document.getElementById('subm-status-en');
                if (input) {
                  input.value = t;
                  updateSubmitterPreview();
                }
              }
            }
          });

          // Quick switch buttons for site links
          document.getElementById('btn-set-link-nextgis')?.addEventListener('click', function() {
            var nid = document.getElementById('subm-nid').value;
            var numNid = parseInt(nid, 10);
            if (nid) {
              if (!isNaN(numNid) && numNid > 66061) {
                if (Toast) Toast.fire({ icon: 'warning', title: '⚠️ Внимание: NID ' + nid + ' отсутствует в архиве NextGIS (выдаст 404)!' });
              }
              document.getElementById('subm-site').value = 'https://ooptaari.nextgis.ru/node/' + nid;
              updateSubmitterPreview();
            }
          });

          document.getElementById('btn-set-link-custom')?.addEventListener('click', function() {
            var input = document.getElementById('subm-site');
            if (input) {
              input.value = 'https://';
              input.focus();
              input.setSelectionRange(input.value.length, input.value.length);
              updateSubmitterPreview();
            }
          });

          // OOPT vs POTA Match Inspector & Manual Link / Unlink
          window.openOoptDiagnostics = async function(nid, ref) {
            var modalEl = document.getElementById('modal-oopt-diagnostics');
            if (!modalEl) return;
            var modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
            if (nid !== undefined && nid !== null) document.getElementById('diag-input-nid').value = nid;
            if (ref !== undefined && ref !== null) document.getElementById('diag-input-ref').value = ref;
            modal.show();
            if (nid || ref) {
              window.runDiagnosticsFetch(document.getElementById('diag-input-nid').value, document.getElementById('diag-input-ref').value);
            }
          };

          window.runDiagnosticsFetch = async function(nid, ref) {
            var loadingEl = document.getElementById('diag-loading');
            var contentEl = document.getElementById('diag-content');
            if (loadingEl) loadingEl.style.display = 'block';
            if (contentEl) contentEl.style.display = 'none';

            try {
              var params = new URLSearchParams();
              if (nid) params.set('nid', String(nid).trim());
              if (ref) params.set('ref', String(ref).trim().toUpperCase());
              var res = await fetch('/api/admin/oopt/match-diagnostics?' + params.toString());
              var data = await res.json();
              if (data.error) throw new Error(data.error);

              // Verdict Alert
              var verdictEl = document.getElementById('diag-verdict-alert');
              if (verdictEl) {
                verdictEl.className = 'alert mb-3 py-2 px-3 small fw-bold ' + 
                  (data.isCurrentlyMatched ? 'alert-success' : (data.scoring && data.scoring.properNameMatch && data.scoring.totalScore >= 45 ? 'alert-warning' : 'alert-secondary'));
                verdictEl.textContent = data.verdict;
              }

              // OOPT Card
              var oTitle = document.getElementById('diag-oopt-title');
              var oNidBadge = document.getElementById('diag-oopt-nid-badge');
              var oCat = document.getElementById('diag-oopt-cat');
              var oAte = document.getElementById('diag-oopt-ate');
              var oCoords = document.getElementById('diag-oopt-coords');
              var oLinks = document.getElementById('diag-oopt-links');

              if (data.oopt) {
                if (oNidBadge) oNidBadge.textContent = 'NID ' + data.oopt.nid;
                if (oTitle) oTitle.textContent = data.oopt.title;
                if (oCat) oCat.innerHTML = '<strong>Категория:</strong> ' + (data.oopt.category || 'ООПТ');
                if (oAte) oAte.innerHTML = '<strong>Регион:</strong> ' + (data.oopt.ate || '—');
                if (oCoords) oCoords.innerHTML = '<strong>Координаты:</strong> ' + (data.oopt.lat && data.oopt.lon ? data.oopt.lat.toFixed(5) + ', ' + data.oopt.lon.toFixed(5) : '<span class="text-danger">нет</span>');
                if (oLinks) {
                  var siteA = data.oopt.site ? '<a href="' + data.oopt.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:11px;">NextGIS #' + data.oopt.nid + '</a>' : '';
                  var boundaryBadge = data.hasBoundary === true ? '<span class="badge ms-1" style="font-size:10px; background-color:#d63384; color:#fff;">📐 Есть полигон Минприроды</span>' : (data.hasBoundary === false ? '<span class="badge bg-secondary ms-1" style="font-size:10px;">Точечный объект</span>' : '');
                  oLinks.innerHTML = siteA + boundaryBadge;
                }
              } else {
                if (oNidBadge) oNidBadge.textContent = '—';
                if (oTitle) oTitle.textContent = 'Объект ООПТ не выбран';
                if (oCat) oCat.textContent = '';
                if (oAte) oAte.textContent = '';
                if (oCoords) oCoords.textContent = '';
                if (oLinks) oLinks.textContent = '';
              }

              // POTA Card
              var pName = document.getElementById('diag-pota-name');
              var pRefBadge = document.getElementById('diag-pota-ref-badge');
              var pLoc = document.getElementById('diag-pota-loc');
              var pCoords = document.getElementById('diag-pota-coords');
              var pLinks = document.getElementById('diag-pota-links');

              if (data.pota) {
                if (pRefBadge) pRefBadge.textContent = data.pota.reference;
                if (pName) pName.textContent = data.pota.name;
                if (pLoc) pLoc.innerHTML = '<strong>Регион:</strong> ' + (data.pota.region || '—');
                if (pCoords) pCoords.innerHTML = '<strong>Координаты:</strong> ' + (data.pota.lat && data.pota.lon ? data.pota.lat.toFixed(5) + ', ' + data.pota.lon.toFixed(5) : '<span class="text-danger">нет</span>');
                if (pLinks) {
                  var potaCard = '<a href="https://pota.app/#/park/' + data.pota.reference + '" target="_blank" class="btn btn-xs btn-outline-success me-1" style="font-size:11px;">Карточка POTA</a>';
                  var potaSite = data.pota.website ? '<a href="' + data.pota.website + '" target="_blank" class="btn btn-xs btn-outline-secondary" style="font-size:11px;">Сайт</a>' : '';
                  pLinks.innerHTML = potaCard + potaSite;
                }
              } else {
                if (pRefBadge) pRefBadge.textContent = '—';
                if (pName) pName.textContent = 'Парк POTA не выбран';
                if (pLoc) pLoc.textContent = '';
                if (pCoords) pCoords.textContent = '';
                if (pLinks) pLinks.textContent = '';
              }

              // Distance Box
              var distBox = document.getElementById('diag-distance-box');
              if (distBox) {
                if (data.distanceKm !== null && data.distanceKm !== undefined) {
                  var distBadgeClass = data.distanceKm <= 20 ? 'bg-success' : 'bg-danger';
                  var warnText = data.distanceKm > 20 ? '<div class="text-danger fw-bold mt-1">⚠️ Превышает безопасный лимит 20 км! Автосопоставление отклонено.</div>' : '<div class="text-success small mt-1">✅ Дистанция в пределах нормы (&le; 20 км).</div>';
                  distBox.innerHTML = '<div class="d-flex align-items-center gap-2">' +
                    '<span class="badge ' + distBadgeClass + ' fs-6">' + data.distanceKm.toFixed(2) + ' км</span>' +
                    '<span class="text-muted">(' + Math.round(data.distanceKm * 1000) + ' м)</span>' +
                  '</div>' + warnText;
                } else {
                  distBox.innerHTML = '<div class="text-muted">Координаты не заданы у одного из объектов.</div>';
                }
              }

              // Scoring Box
              var scoreBox = document.getElementById('diag-scoring-box');
              if (scoreBox && data.scoring) {
                var s = data.scoring;
                var passBadge = s.totalScore >= 45 ? '<span class="badge bg-success ms-1">Проходной набран</span>' : '<span class="badge bg-secondary ms-1">Ниже порога (45)</span>';
                var propBadge = s.properNameMatch ? '<span class="badge bg-success">✅ Топоним совпал</span>' : '<span class="badge bg-danger">❌ Нет совпадений топонима</span>';
                scoreBox.innerHTML = '<div class="d-flex justify-content-between align-items-center mb-1">' +
                  '<span>Итоговый балл: <strong class="fs-6">' + s.totalScore + '</strong> / 45</span>' +
                  '<div>' + passBadge + ' ' + propBadge + '</div>' +
                '</div>' +
                '<div class="table-responsive"><table class="table table-sm table-bordered mb-0 text-center" style="font-size:11px;">' +
                  '<thead class="table-light"><tr><th>Ссылка NextGIS</th><th>Слова / Токены</th><th>Дистанция</th><th>Категория</th><th>Итого</th></tr></thead>' +
                  '<tbody><tr>' +
                    '<td>' + (s.urlPoints > 0 ? '+' + s.urlPoints : '0') + '</td>' +
                    '<td>' + (s.nameScore > 0 ? '+' + s.nameScore : '0') + '</td>' +
                    '<td>' + (s.distancePoints !== 0 ? (s.distancePoints > 0 ? '+' + s.distancePoints : s.distancePoints) : '0') + '</td>' +
                    '<td>' + (s.categoryPoints > 0 ? '+' + s.categoryPoints : '0') + '</td>' +
                    '<td class="fw-bold">' + s.totalScore + '</td>' +
                  '</tr></tbody>' +
                '</table></div>';
              }

              // Token Table
              var tokenBox = document.getElementById('diag-tokens-matches');
              if (tokenBox) {
                if (data.tokens && data.tokens.matches && data.tokens.matches.length > 0) {
                  var tRows = data.tokens.matches.map(function(tm) {
                    var typeBadge = tm.isDescriptor ? '<span class="badge bg-light text-dark border">🏷️ Дескриптор</span>' : '<span class="badge bg-success">🏛️ Топоним</span>';
                    return '<tr>' +
                      '<td><code>' + tm.potaToken + '</code> <small class="text-muted">(' + tm.potaStem + ')</small></td>' +
                      '<td><code>' + tm.ooptToken + '</code> <small class="text-muted">(' + tm.ooptStem + ')</small></td>' +
                      '<td>' + typeBadge + '</td>' +
                      '<td class="fw-bold text-success">+' + tm.points + '</td>' +
                    '</tr>';
                  }).join('');
                  tokenBox.innerHTML = '<div class="table-responsive"><table class="table table-sm table-striped mb-0" style="font-size:11px;">' +
                    '<thead><tr><th>Слово POTA (стемм)</th><th>Слово ООПТ (стемм)</th><th>Тип слова</th><th>Баллы</th></tr></thead>' +
                    '<tbody>' + tRows + '</tbody>' +
                  '</table></div>';
                } else {
                  tokenBox.innerHTML = '<div class="text-muted small">Совпадающих корней слов не обнаружено. POTA слова: [' + ((data.tokens && data.tokens.pota) || []).join(', ') + '], ООПТ слова: [' + ((data.tokens && data.tokens.oopt) || []).slice(0, 8).join(', ') + '...]</div>';
                }
              }

              // Action Buttons
              var actBox = document.getElementById('diag-action-buttons');
              if (actBox) {
                actBox.innerHTML = '';
                if (data.isCurrentlyMatched && data.oopt && data.pota) {
                  var btnUnlink = document.createElement('button');
                  btnUnlink.className = 'btn btn-sm btn-danger';
                  btnUnlink.innerHTML = '<i class="bi bi-scissors"></i> Отвязать ООПТ от ' + data.pota.reference;
                  btnUnlink.onclick = function() { window.unlinkOoptAction(data.oopt.nid, data.pota.reference, true); };
                  actBox.appendChild(btnUnlink);
                } else if (!data.isCurrentlyMatched && data.oopt && data.pota) {
                  var btnLink = document.createElement('button');
                  btnLink.className = 'btn btn-sm btn-success';
                  btnLink.innerHTML = '<i class="bi bi-link-45deg"></i> Связать ООПТ #' + data.oopt.nid + ' с ' + data.pota.reference;
                  btnLink.onclick = function() { window.linkOoptAction(data.oopt.nid, data.pota.reference, true); };
                  actBox.appendChild(btnLink);
                }
              }

              if (contentEl) contentEl.style.display = 'block';
            } catch (err) {
              alert('Ошибка диагностики: ' + err.message);
            } finally {
              if (loadingEl) loadingEl.style.display = 'none';
            }
          };

          window.unlinkOoptAction = async function(nid, ref, refreshDiag) {
            if (!nid) return;
            if (typeof Swal !== 'undefined') {
              var resSwal = await Swal.fire({
                title: 'Отвязать от POTA?',
                text: 'Отвязать объект ООПТ (NID ' + nid + ') от парка POTA ' + (ref || '') + '? Точка вернётся в свободные кандидаты (серый цвет).',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#dc3545',
                cancelButtonColor: '#6c757d',
                confirmButtonText: 'Да, отвязать',
                cancelButtonText: 'Отмена'
              });
              if (!resSwal.isConfirmed) return;
            } else {
              var conf = confirm('Отвязать объект ООПТ (NID ' + nid + ') от парка POTA ' + (ref || '') + '?\\nТочка вернётся в свободные кандидаты (серый цвет).');
              if (!conf) return;
            }

            try {
              var res = await fetch('/api/admin/oopt/unlink', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nid: nid })
              });
              var data = await res.json();
              if (data.success) {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Объект отвязан от POTA', timer: 2000, showConfirmButton: false });
                } else {
                  alert('Успешно отвязано!');
                }
                if (refreshDiag && typeof window.runDiagnosticsFetch === 'function') {
                  window.runDiagnosticsFetch(nid, ref);
                }
                if (typeof loadAdminMapPoints === 'function') {
                  var curReg = typeof currentMapRegion !== 'undefined' ? currentMapRegion : '';
                  loadAdminMapPoints(curReg, false);
                }
                if (typeof loadAdminOopt === 'function') {
                  var curP = typeof ooptCurrentPage !== 'undefined' ? ooptCurrentPage : 1;
                  loadAdminOopt(curP);
                }
                if (typeof loadAdminOoptStats === 'function') loadAdminOoptStats();
              } else {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({ icon: 'error', title: 'Ошибка', text: data.error || 'Не удалось отвязать' });
                } else {
                  alert('Ошибка: ' + (data.error || 'Не удалось отвязать'));
                }
              }
            } catch (err) {
              if (typeof Swal !== 'undefined') {
                Swal.fire({ icon: 'error', title: 'Ошибка сети', text: err.message });
              } else {
                alert('Ошибка сети: ' + err.message);
              }
            }
          };

          window.linkOoptAction = async function(nid, ref, refreshDiag) {
            if (!nid) return;
            var targetRef = ref;
            if (!targetRef) {
              if (typeof Swal !== 'undefined') {
                var promptSwal = await Swal.fire({
                  title: 'Связать ООПТ с POTA',
                  text: 'Введите референс парка POTA (например, RU-0502):',
                  input: 'text',
                  inputValue: 'RU-',
                  inputPlaceholder: 'RU-XXXX',
                  showCancelButton: true,
                  confirmButtonText: 'Связать',
                  cancelButtonText: 'Отмена',
                  confirmButtonColor: '#198754',
                  inputValidator: function(value) {
                    if (!value || !value.trim().toUpperCase().startsWith('RU-') || value.trim().length < 5) {
                      return 'Введите корректный референс RU-XXXX';
                    }
                  }
                });
                if (!promptSwal.isConfirmed || !promptSwal.value) return;
                targetRef = promptSwal.value;
              } else {
                targetRef = prompt('Введите референс POTA (например, RU-0502):', 'RU-');
              }
            }
            if (!targetRef || !targetRef.trim()) return;
            targetRef = targetRef.trim().toUpperCase();

            try {
              var res = await fetch('/api/admin/oopt/link', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nid: nid, pota_ref: targetRef })
              });
              var data = await res.json();
              if (data.success) {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Привязано к ' + targetRef + ' (' + data.potaName + ')', timer: 2500, showConfirmButton: false });
                } else {
                  alert('Успешно привязано к ' + targetRef);
                }
                if (refreshDiag && typeof window.runDiagnosticsFetch === 'function') {
                  window.runDiagnosticsFetch(nid, targetRef);
                }
                if (typeof loadAdminMapPoints === 'function') {
                  var curReg = typeof currentMapRegion !== 'undefined' ? currentMapRegion : '';
                  loadAdminMapPoints(curReg, false);
                }
                if (typeof loadAdminOopt === 'function') {
                  var curP = typeof ooptCurrentPage !== 'undefined' ? ooptCurrentPage : 1;
                  loadAdminOopt(curP);
                }
                if (typeof loadAdminOoptStats === 'function') loadAdminOoptStats();
              } else {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({ icon: 'error', title: 'Ошибка привязки', text: data.error || 'Не удалось привязать' });
                } else {
                  alert('Ошибка: ' + (data.error || 'Не удалось привязать'));
                }
              }
            } catch (err) {
              if (typeof Swal !== 'undefined') {
                Swal.fire({ icon: 'error', title: 'Ошибка сети', text: err.message });
              } else {
                alert('Ошибка сети: ' + err.message);
              }
            }
          };

          document.getElementById('btn-run-diagnostics')?.addEventListener('click', function() {
            var nid = document.getElementById('diag-input-nid')?.value;
            var ref = document.getElementById('diag-input-ref')?.value;
            window.runDiagnosticsFetch(nid, ref);
          });
          document.getElementById('diag-input-nid')?.addEventListener('keydown', function(e) {
            if (e.key === 'Enter') {
              e.preventDefault();
              window.runDiagnosticsFetch(this.value, document.getElementById('diag-input-ref')?.value);
            }
          });
          document.getElementById('diag-input-ref')?.addEventListener('keydown', function(e) {
            if (e.key === 'Enter') {
              e.preventDefault();
              window.runDiagnosticsFetch(document.getElementById('diag-input-nid')?.value, this.value);
            }
          });

          // Open Submitter Modal & Diagnostics Click Delegation
          document.addEventListener('click', async function(e) {
            var diagBtn = e.target.closest('.btn-oopt-diagnostics');
            if (diagBtn) {
              var nid = diagBtn.getAttribute('data-nid') || '';
              var ref = diagBtn.getAttribute('data-ref') || '';
              if (typeof window.openOoptDiagnostics === 'function') {
                window.openOoptDiagnostics(nid, ref);
              }
              return;
            }

            var unlinkBtn = e.target.closest('.btn-oopt-unlink');
            if (unlinkBtn) {
              var nid = parseInt(unlinkBtn.getAttribute('data-nid'), 10);
              var ref = unlinkBtn.getAttribute('data-ref') || '';
              if (typeof window.unlinkOoptAction === 'function') {
                window.unlinkOoptAction(nid, ref);
              }
              return;
            }

            var linkBtn = e.target.closest('.btn-oopt-link');
            if (linkBtn) {
              var nid = parseInt(linkBtn.getAttribute('data-nid'), 10);
              if (typeof window.linkOoptAction === 'function') {
                window.linkOoptAction(nid, '', false);
              }
              return;
            }

            var btn = e.target.closest('.open-submitter-btn');
            if (btn) {
              try {
                var title = btn.getAttribute('data-title') || '';
              var category = btn.getAttribute('data-category') || '';
              var sig = btn.getAttribute('data-sig') || '';
              var ate = btn.getAttribute('data-ate') || '';
              var rfSubjects = btn.getAttribute('data-rf-subjects') || '';
              var intStatus = btn.getAttribute('data-international-status') || '';
              var lat = btn.getAttribute('data-lat') || '';
              var lon = btn.getAttribute('data-lon') || '';
              var nid = btn.getAttribute('data-nid') || '';
              var area = btn.getAttribute('data-area') || '';
              var status = btn.getAttribute('data-status') || '';
              var profile = btn.getAttribute('data-profile') || '';
              var isReorg = btn.getAttribute('data-is-reorganized') === 'true' || (status && status.toLowerCase() !== 'действующий');
              var parentRef = btn.getAttribute('data-parent-ref') || '';
              var parentName = btn.getAttribute('data-parent-name') || '';
              var parentNotes = btn.getAttribute('data-parent-notes') || '';
              var parentPota = parentRef ? { reference: parentRef, name: parentName, notes: parentNotes } : null;

              var parsed = parseOoptForSubmitter(title, category, sig, ate, lat, lon, nid, area, status, profile, null, parentPota, null, null, rfSubjects, intStatus);

              var rusoirUrl = btn.getAttribute('data-rusoir-url') || null;
              window.__currentSubmRusoirUrl = rusoirUrl;
              var rusoirLink = document.getElementById('subm-rusoir-link');
              var rusoirText = document.getElementById('subm-rusoir-text');
              if (rusoirLink) {
                rusoirLink.href = rusoirUrl || (nid ? ('/api/tma/oopt/' + nid + '/rusoir') : 'https://rusoir.com/grounds');
              }
              if (rusoirText) rusoirText.textContent = rusoirUrl ? 'RusOIR ✓' : 'RusOIR';

              document.getElementById('subm-nid').value = nid;
              document.getElementById('subm-name').value = parsed.name;
              document.getElementById('subm-name-en').value = parsed.nameEn;
              document.getElementById('subm-status-en').value = parsed.statusEn;
              var initIntBadge = document.getElementById('subm-int-status-badge');
              if (initIntBadge) {
                var initInt = intStatus || (parsed.statusEn === 'UNESCO Biosphere Reserve' ? 'Биосферный резерват' : '');
                if (initInt) {
                  var isBio = /биосферн/i.test(initInt);
                  var extra = isBio ? ' (ЮНЕСКО MAB)' : '';
                  initIntBadge.innerHTML = '<span class="badge bg-success-subtle text-success border border-success-subtle py-1 px-2" style="font-size:11px;"><i class="bi bi-globe-americas me-1"></i>Международный статус: <strong>' + escapeHtmlClient(initInt) + extra + '</strong></span>';
                  initIntBadge.style.display = 'block';
                } else {
                  initIntBadge.style.display = 'none';
                }
              }
              document.getElementById('subm-status').value = parsed.status;
              if (document.getElementById('subm-dx-entity')) document.getElementById('subm-dx-entity').value = parsed.dxEntity;
              if (document.getElementById('subm-location-code')) document.getElementById('subm-location-code').value = parsed.locationCode;
              var locBadge = document.getElementById('subm-location-badge');
              if (locBadge) {
                var pReg = parsed.region || '';
                var pCnt = (window.__adminRegionPotaCounts && window.__adminRegionPotaCounts[pReg] !== undefined) ? window.__adminRegionPotaCounts[pReg] : null;
                if (pCnt !== null) {
                  locBadge.innerHTML = '<span class="badge ' + (pCnt === 0 ? 'bg-danger' : 'bg-info text-dark') + ' ms-1" style="font-size:11px;">' + (pCnt === 0 ? '0 POTA в регионе ⚠️' : (pCnt + ' POTA в регионе')) + '</span>';
                } else {
                  locBadge.innerHTML = '';
                }
              }
              document.getElementById('subm-lat').value = parsed.lat;
              document.getElementById('subm-lon').value = parsed.lon;
              document.getElementById('subm-region').value = parsed.region;
              document.getElementById('subm-site').value = parsed.site;
              var siteNoticeEl = document.getElementById('subm-site-notice');
              var nextgisBtn = document.getElementById('btn-set-link-nextgis');
              if (parsed.isNextgisArchived) {
                if (siteNoticeEl) {
                  siteNoticeEl.innerHTML = '<div class="alert alert-warning py-1 px-2 small mb-1" style="font-size:11px;"><i class="bi bi-exclamation-triangle-fill text-warning me-1"></i> <b>Внимание:</b> Объект зарегистрирован после закрытия архива NextGIS (NID ' + parsed.nid + ' > 66061). Ссылка NextGIS выдает 404. Рекомендуется использовать официальный сайт ООПТ или карту.оцзк.рф.</div>';
                  siteNoticeEl.style.display = 'block';
                }
                if (nextgisBtn) {
                  nextgisBtn.classList.remove('btn-outline-success');
                  nextgisBtn.classList.add('btn-outline-secondary');
                  nextgisBtn.title = 'Объект NID > 66061 отсутствует в архиве NextGIS (404)';
                }
              } else {
                if (siteNoticeEl) {
                  siteNoticeEl.innerHTML = '';
                  siteNoticeEl.style.display = 'none';
                }
                if (nextgisBtn) {
                  nextgisBtn.classList.remove('btn-outline-secondary');
                  nextgisBtn.classList.add('btn-outline-success');
                  nextgisBtn.title = 'Установить ссылку NextGIS зеркала (приоритет R2BBX)';
                }
              }
              document.getElementById('subm-clarify').value = parsed.clarification || '';

              var reorgBox = document.getElementById('subm-reorganized-alert-container');
              function renderReorgAlertClient(isReorganized, parent) {
                if (!reorgBox) return;
                if (isReorganized) {
                  var parentInfoHtml = '';
                  var parentBtnHtml = '';
                  if (parent && parent.reference) {
                    parentInfoHtml = '<div class="mt-2 p-2 bg-white rounded border border-warning small text-dark">' +
                      '<strong>🌲 Территория вошла в состав парка POTA:</strong> ' +
                      '<span class="badge bg-success fs-6">' + escapeHtmlClient(parent.reference) + '</span> ' +
                      '<strong>' + escapeHtmlClient(parent.name || '') + '</strong>' +
                      (parent.notes ? ('<div class="text-muted mt-1 small"><em>' + escapeHtmlClient(parent.notes) + '</em></div>') : '') +
                      '</div>';
                    parentBtnHtml = '<a href="https://next.pota.app/park/' + parent.reference + '" target="_blank" class="btn btn-sm btn-success text-nowrap ms-3 align-self-center shadow-sm"><i class="bi bi-box-arrow-up-right"></i> Открыть ' + parent.reference + '</a>';
                  } else {
                    parentInfoHtml = '<div class="small text-muted mt-1">Внимание: данный объект имеет статус «реорганизованный» (упразднён). Проверьте, не вошёл ли он в состав другого заповедника или нацпарка.</div>';
                  }

                  reorgBox.innerHTML = '<div class="alert alert-warning border border-2 border-warning d-flex align-items-start justify-content-between p-3 mb-3 shadow-sm" style="background-color: #fff3cd; color: #664d03;">' +
                    '<div class="d-flex align-items-start gap-2">' +
                      '<i class="bi bi-exclamation-triangle-fill fs-3 text-warning flex-shrink-0 mt-0"></i>' +
                      '<div>' +
                        '<div class="fs-6 fw-bold mb-1 text-danger">⚠️ ВНИМАНИЕ: Территория РЕОРГАНИЗОВАНА (упразднена)</div>' +
                        '<div class="small">По официальным данным реестра ООПТ объект реорганизован. В текущем виде как отдельная единица он больше не существует.</div>' +
                        parentInfoHtml +
                      '</div>' +
                    '</div>' +
                    parentBtnHtml +
                  '</div>';
                } else {
                  reorgBox.innerHTML = '';
                }
              }
              renderReorgAlertClient(isReorg, parentPota);

              var potaRef = btn.getAttribute('data-pota-ref') || '';
              var potaName = btn.getAttribute('data-pota-name') || '';
              var potaBox = document.getElementById('subm-pota-badge-container');
              if (potaBox) {
                if (potaRef) {
                  potaBox.innerHTML = '<div class="alert alert-success d-flex align-items-center justify-content-between p-2 mb-3 shadow-sm">' +
                    '<div><i class="bi bi-check-circle-fill text-success fs-5 me-2"></i><strong>Объект уже в базе POTA!</strong> Референс: <span class="badge bg-success">' + potaRef + '</span> <small class="text-muted">(' + escapeHtmlClient(potaName) + ')</small><div class="small text-success mt-1">Повторная подача заявки координатору не требуется. Можно сразу выезжать и активировать!</div></div>' +
                    '<a href="https://next.pota.app/park/' + potaRef + '" target="_blank" class="btn btn-sm btn-success text-nowrap ms-2"><i class="bi bi-box-arrow-up-right"></i> pota.app</a>' +
                    '</div>';
                } else {
                  potaBox.innerHTML = '';
                }
              }

              updateSubmitterPreview();

              var modalEl = document.getElementById('modal-pota-submitter');
              var modal = new bootstrap.Modal(modalEl);
              modal.show();

              // Always fetch live details from NextGIS (nested OOPTs, coordinates, subjects)
              if (nid) {
                var needsCoords = !parsed.lat || !parsed.lon;
                if (needsCoords) {
                  document.getElementById('subm-coords-status').innerHTML = '<span class="spinner-border spinner-border-sm text-success"></span> Запрос данных...';
                }
                try {
                  var res = await fetch('/api/tma/oopt/' + nid);
                  var details = await res.json();
                  if (details) {
                    if (details.rusoir_url) {
                      window.__currentSubmRusoirUrl = details.rusoir_url;
                      var rusoirLink = document.getElementById('subm-rusoir-link');
                      var rusoirText = document.getElementById('subm-rusoir-text');
                      if (rusoirLink) rusoirLink.href = details.rusoir_url;
                      if (rusoirText) rusoirText.textContent = 'RusOIR ✓';
                    }
                    if (details.lat && details.lon) {
                      var dLat = Number(details.lat);
                      var dLon = Number(details.lon);
                      if (Math.abs(dLat) > 90 || Math.abs(dLon) > 180) {
                        var dWgs = epsg3857ToWgs84Client(dLon, dLat);
                        if (dWgs.lat !== null && dWgs.lon !== null) {
                          dLat = dWgs.lat;
                          dLon = dWgs.lon;
                        }
                      }
                      document.getElementById('subm-lat').value = Number(dLat).toFixed(4);
                      document.getElementById('subm-lon').value = Number(dLon).toFixed(4);
                      if (needsCoords) {
                        document.getElementById('subm-coords-status').innerHTML = details.rusoir_url
                          ? '<span class="text-success fw-bold"><i class="bi bi-check-circle-fill"></i> Координаты получены с RusOIR</span>'
                          : '✅ Данные загружены';
                      }
                    } else if (needsCoords) {
                      document.getElementById('subm-coords-status').textContent = 'Координаты отсутствуют';
                    }

                    if (details.rf_subjects) {
                      document.getElementById('subm-region').value = details.rf_subjects;
                      if (document.getElementById('subm-location-code')) {
                        document.getElementById('subm-location-code').value = getPotaLocationCodeClient(details.rf_subjects);
                      }
                    }

                    var intBadgeEl = document.getElementById('subm-int-status-badge');
                    if (details.is_biosphere || (details.international_status && /биосферн|юнеско|unesco/i.test(details.international_status))) {
                      var statusEnEl = document.getElementById('subm-status-en');
                      if (statusEnEl) {
                        statusEnEl.value = 'UNESCO Biosphere Reserve';
                      }
                      if (intBadgeEl) {
                        var rawStatus = details.international_status || 'Биосферный резерват';
                        var isBio = /биосферн/i.test(rawStatus);
                        var extra = isBio ? ' (ЮНЕСКО MAB)' : '';
                        intBadgeEl.innerHTML = '<span class="badge bg-success-subtle text-success border border-success-subtle py-1 px-2" style="font-size:11px;"><i class="bi bi-globe-americas me-1"></i>Международный статус: <strong>' + escapeHtmlClient(rawStatus) + extra + '</strong></span>';
                        intBadgeEl.style.display = 'block';
                      }
                    } else if (intBadgeEl) {
                      if (details.international_status) {
                        intBadgeEl.innerHTML = '<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle py-1 px-2" style="font-size:11px;"><i class="bi bi-globe me-1"></i>Международный статус: <strong>' + escapeHtmlClient(details.international_status) + '</strong></span>';
                        intBadgeEl.style.display = 'block';
                      } else {
                        intBadgeEl.style.display = 'none';
                      }
                    }

                    if (details.is_reorganized || details.parent_pota) {
                      renderReorgAlertClient(true, details.parent_pota || parentPota);
                    }

                    // Dynamically update clarification if details contain nested OOPTs or clusters!
                    var updatedClarify = formatClarificationClient(
                      details.profile || profile,
                      details.status || status,
                      details.area || area,
                      details.parsedNestedOopt || details.nested_oopt,
                      title,
                      parsed.name,
                      nid,
                      details.parent_pota || parentPota,
                      details.cluster_count,
                      details.parsedClusters || details.clusters,
                      details.rf_subjects || details.ate || region
                    );
                    if (updatedClarify) {
                      document.getElementById('subm-clarify').value = updatedClarify;
                    }
                    updateSubmitterPreview();
                  }
                } catch(e) {
                  if (needsCoords) {
                    document.getElementById('subm-coords-status').textContent = 'Ошибка загрузки данных';
                  }
                }
              } else {
                document.getElementById('subm-coords-status').textContent = '';
              }
            } catch (openErr) {
              console.error('[Submitter Modal Error]', openErr);
              alert('Ошибка открытия формы: ' + openErr.message);
            }
          }
        });

          // Copy Submitter Template Buttons
          function copySubmitterAction() {
            var text = updateSubmitterPreview();
            navigator.clipboard.writeText(text).then(function() {
              if (Toast) {
                Toast.fire({ icon: 'success', title: '✅ Заявка для R2BBX скопирована в буфер обмена!' });
              } else {
                alert('Скопировано в буфер обмена!');
              }
            });
          }

          document.getElementById('btn-copy-submitter')?.addEventListener('click', copySubmitterAction);
          document.getElementById('btn-copy-submitter-bottom')?.addEventListener('click', copySubmitterAction);

          document.getElementById('btn-email-submitter')?.addEventListener('click', function() {
            var text = document.getElementById('subm-preview')?.textContent || '';
            var nameEn = document.getElementById('subm-name-en')?.value || document.getElementById('subm-name')?.value || '';
            var subject = encodeURIComponent('Заявка POTA: ' + nameEn);
            var body = encodeURIComponent(text);
            window.location.href = 'mailto:r2bbx.mua@gmail.com?subject=' + subject + '&body=' + body;
          });

          window.runAiTranslateAdmin = function() {
            var nameVal = document.getElementById('subm-name').value;
            var statusVal = document.getElementById('subm-status').value;
            if (!nameVal) return;
            var btn = document.getElementById('btn-ai-translate');
            if (btn) btn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true" style="width:10px;height:10px;"></span> Перевод...';
            fetch('/api/tma/oopt/translate?text=' + encodeURIComponent(nameVal) + '&category=' + encodeURIComponent(statusVal))
              .then(function(res) { return res.json(); })
              .then(function(data) {
                if (data && data.translated) {
                  document.getElementById('subm-name-en').value = data.translated;
                  updateSubmitterPreview();
                }
              })
              .catch(function(err) {
                console.warn('AI translation failed in admin:', err);
              })
              .finally(function() {
                if (btn) btn.innerHTML = '<i class="bi bi-stars"></i> AI перевод';
              });
          };

          // ==========================================
          // Leaflet Interactive Coordinate Picker
          // ==========================================
          var coordPickerMap = null;
          var coordPickerMarker = null;
          var currentPickerLat = 55.7512;
          var currentPickerLon = 37.6184;

          function updatePickerDisplay(lat, lon) {
            currentPickerLat = Number(lat);
            currentPickerLon = Number(lon);
            var displayEl = document.getElementById('picker-coords-display');
            if (displayEl) {
              displayEl.textContent = 'Широта: ' + currentPickerLat.toFixed(4) + ' | Долгота: ' + currentPickerLon.toFixed(4);
            }
            var statusEl = document.getElementById('picker-status-info');
            if (statusEl) {
              statusEl.innerHTML = '<span class="text-success"><i class="bi bi-check-circle"></i> Координаты: <code>' + currentPickerLat.toFixed(4) + ', ' + currentPickerLon.toFixed(4) + '</code></span>';
            }
          }

          document.getElementById('btn-subm-open-map')?.addEventListener('click', function() {
            var latVal = parseFloat(document.getElementById('subm-lat').value);
            var lonVal = parseFloat(document.getElementById('subm-lon').value);
            var hasCoords = !isNaN(latVal) && !isNaN(lonVal) && latVal !== 0 && lonVal !== 0;

            var initialLat = hasCoords ? latVal : 55.7512;
            var initialLon = hasCoords ? lonVal : 37.6184;
            var initialZoom = hasCoords ? 13 : 5;

            var modalEl = document.getElementById('modal-coord-picker');
            var modal = new bootstrap.Modal(modalEl);
            modal.show();

            setTimeout(function() {
              if (!coordPickerMap) {
                coordPickerMap = L.map('coord-picker-map', { attributionControl: false }).setView([initialLat, initialLon], initialZoom);
                L.tileLayer('https://tile{s}.maps.2gis.com/tiles?x={x}&y={y}&z={z}', {
                  subdomains: ['0', '1', '2', '3'],
                  attribution: '© 2ГИС',
                  maxZoom: 18
                }).addTo(coordPickerMap);

                coordPickerMarker = L.marker([initialLat, initialLon], {
                  draggable: true
                }).addTo(coordPickerMap);

                coordPickerMarker.on('dragend', function(e) {
                  var pos = e.target.getLatLng();
                  updatePickerDisplay(pos.lat, pos.lng);
                });

                coordPickerMap.on('click', function(e) {
                  var pos = e.latlng;
                  coordPickerMarker.setLatLng(pos);
                  updatePickerDisplay(pos.lat, pos.lng);
                });
              } else {
                coordPickerMap.invalidateSize();
                coordPickerMap.setView([initialLat, initialLon], initialZoom);
                coordPickerMarker.setLatLng([initialLat, initialLon]);
              }
              updatePickerDisplay(initialLat, initialLon);
            }, 300);
          });

          document.getElementById('btn-apply-coords')?.addEventListener('click', function() {
            document.getElementById('subm-lat').value = currentPickerLat.toFixed(4);
            document.getElementById('subm-lon').value = currentPickerLon.toFixed(4);
            updateSubmitterPreview();
            var modalEl = document.getElementById('modal-coord-picker');
            var modal = bootstrap.Modal.getInstance(modalEl);
            if (modal) modal.hide();
            if (Toast) {
              Toast.fire({ icon: 'success', title: '✅ Координаты (' + currentPickerLat.toFixed(4) + ', ' + currentPickerLon.toFixed(4) + ') применены к заявке!' });
            }
          });

          // One-Click Field / Coordinate Copy Handlers
          document.addEventListener('click', function(e) {
            var copyCoordBtn = e.target.closest('.btn-copy-coord');
            if (copyCoordBtn) {
              var targetId = copyCoordBtn.getAttribute('data-target');
              var input = document.getElementById(targetId);
              if (input && input.value && input.value.trim()) {
                var val = input.value.trim();
                var shortVal = val.length > 35 ? val.substring(0, 32) + '...' : val;
                navigator.clipboard.writeText(val).then(function() {
                  if (Toast) Toast.fire({ icon: 'success', title: '📋 ' + shortVal + ' скопировано!' });
                }).catch(function() {
                  input.select();
                  document.execCommand('copy');
                  if (Toast) Toast.fire({ icon: 'success', title: '📋 ' + shortVal + ' скопировано!' });
                });
              } else {
                if (Toast) Toast.fire({ icon: 'info', title: 'Поле пока не заполнено' });
              }
            }

            var copyPickerBtn = e.target.closest('#btn-copy-picker-coords');
            if (copyPickerBtn) {
              var coordsText = currentPickerLat.toFixed(4) + ', ' + currentPickerLon.toFixed(4);
              navigator.clipboard.writeText(coordsText).then(function() {
                if (Toast) Toast.fire({ icon: 'success', title: '📋 ' + coordsText + ' скопировано в буфер!' });
              });
            }
          });

          // ==========================================
          // POTA Regions Statistics JS
          // ==========================================
          var allRegionsData = [];
          var isRegionsLoaded = false;

          async function loadRegionsData() {
            var tbody = document.getElementById('regions-table-body');
            if (!tbody) return;
            tbody.innerHTML = '<tr><td colspan="10" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm text-primary me-2"></span> Загрузка статистики регионов...</td></tr>';
            try {
              var res = await fetch('/api/admin/regions/stats');
              var data = await res.json();
              if (data && data.summary && data.regions) {
                var s = data.summary;
                if (document.getElementById('reg-stat-total')) document.getElementById('reg-stat-total').textContent = s.totalParks;
                if (document.getElementById('reg-stat-coverage')) document.getElementById('reg-stat-coverage').textContent = (s.overallCoverageRate || 0) + '%';
                if (document.getElementById('reg-stat-mature-count')) document.getElementById('reg-stat-mature-count').textContent = (s.matureRegionsCount || 0) + ' зрелых регионов (≥70%)';
                if (document.getElementById('reg-stat-activated')) document.getElementById('reg-stat-activated').textContent = s.activatedParks;
                if (document.getElementById('reg-stat-rate')) document.getElementById('reg-stat-rate').textContent = s.activationRate + '% от всех парков';
                if (document.getElementById('reg-stat-unactivated')) document.getElementById('reg-stat-unactivated').textContent = s.unactivatedParks;
                if (document.getElementById('reg-stat-under10')) document.getElementById('reg-stat-under10').textContent = s.under10ParksCount !== undefined ? s.under10ParksCount : (s.zeroParkCount || 0);
                if (document.getElementById('reg-stat-zero')) document.getElementById('reg-stat-zero').textContent = s.zeroParkCount;
                if (document.getElementById('reg-stat-activations-subtitle')) document.getElementById('reg-stat-activations-subtitle').textContent = Number(s.totalActivations).toLocaleString('ru-RU') + ' выездов';
                if (document.getElementById('reg-stat-qsos')) document.getElementById('reg-stat-qsos').textContent = Number(s.totalQsos).toLocaleString('ru-RU');

                allRegionsData = data.regions || [];
                isRegionsLoaded = true;
                renderRegionsTable();
                updateActiveRegCard();
              }
            } catch (err) {
              tbody.innerHTML = '<tr><td colspan="10" class="text-center text-danger py-4">Ошибка загрузки данных по регионам: ' + err.message + '</td></tr>';
            }
          }

          function renderRegionsTable() {
            var tbody = document.getElementById('regions-table-body');
            if (!tbody) return;

            var search = (document.getElementById('reg-search-input')?.value || '').toLowerCase().trim();
            var filter = document.getElementById('reg-filter-select')?.value || 'all';
            var sort = document.getElementById('reg-sort-select')?.value || 'parks_asc';

            var list = allRegionsData.filter(function(r) {
              if (search) {
                var matchName = (r.name || '').toLowerCase().includes(search);
                var matchCode = (r.code || '').toLowerCase().includes(search);
                if (!matchName && !matchCode) return false;
              }

              if (filter === 'mature') return !r.isRestricted && r.coverageRate >= 70;
              if (filter === 'low_coverage') return !r.isRestricted && r.totalParks > 0 && r.coverageRate < 20;
              if (filter === 'under10') return r.isUnder10 !== undefined ? r.isUnder10 : (!r.isRestricted && r.totalParks < 10 && !['RU-FJ', 'RU-IN'].includes(r.code) && r.coverageRate < 100);
              if (filter === 'zero') return !r.isRestricted && r.totalParks === 0;
              if (filter === 'low') return !r.isRestricted && r.totalParks > 0 && r.totalParks <= 3;
              if (filter === 'unactivated') return !r.isRestricted && r.totalParks > 0 && r.activatedParks === 0;
              if (filter === 'active') return r.activatedParks > 0;
              return true;
            });

            // Sorting
            list.sort(function(a, b) {
              if (a.isRestricted !== b.isRestricted) return a.isRestricted ? 1 : -1;
              if (sort === 'coverage_desc') return b.coverageRate - a.coverageRate || b.totalParks - a.totalParks;
              if (sort === 'coverage_asc') return a.coverageRate - b.coverageRate || a.totalParks - b.totalParks;
              if (sort === 'parks_asc') return a.totalParks - b.totalParks || a.name.localeCompare(b.name, 'ru');
              if (sort === 'parks_desc') return b.totalParks - a.totalParks || a.name.localeCompare(b.name, 'ru');
              if (sort === 'oopt_desc') return b.ooptCandidates - a.ooptCandidates || b.totalParks - a.totalParks;
              if (sort === 'rate_desc') return b.activationRate - a.activationRate || b.totalParks - a.totalParks;
              if (sort === 'rate_asc') return a.activationRate - b.activationRate || a.totalParks - b.totalParks;
              if (sort === 'activations_desc') return b.totalActivations - a.totalActivations || b.totalQsos - a.totalQsos;
              if (sort === 'qsos_desc') return b.totalQsos - a.totalQsos;
              if (sort === 'name_asc') return a.name.localeCompare(b.name, 'ru');
              return 0;
            });

            if (list.length === 0) {
              tbody.innerHTML = '<tr><td colspan="10" class="text-center text-muted py-4">Регионы по заданным критериям не найдены.</td></tr>';
              return;
            }

            var html = '';
            list.forEach(function(r) {
              var badgeClass = 'bg-primary';
              if (r.activationRate >= 50) badgeClass = 'bg-success';
              else if (r.activationRate >= 20) badgeClass = 'bg-info';
              else if (r.activationRate > 0) badgeClass = 'bg-warning text-dark';
              else badgeClass = 'bg-secondary';

              var covBadgeClass = 'bg-danger';
              if (r.coverageRate >= 70) covBadgeClass = 'bg-success';
              else if (r.coverageRate >= 40) covBadgeClass = 'bg-primary';
              else if (r.coverageRate >= 20) covBadgeClass = 'bg-info';
              else if (r.coverageRate >= 5) covBadgeClass = 'bg-warning text-dark';

              var parksBadge = r.totalParks === 0
                ? '<span class="badge bg-danger">0 POTA</span>'
                : '<strong>' + r.totalParks + '</strong>';

              var restrictedBadge = r.isRestricted ? '<span class="badge bg-danger ms-1" style="font-size:10px;">недоступно</span>' : '';

              var ooptBadge = r.ooptCandidates > 0
                ? '<span class="badge bg-light text-dark border">' + Number(r.ooptCandidates).toLocaleString('ru-RU') + '</span>'
                : '<span class="text-muted">—</span>';

              var actionBtn = (!r.isRestricted && r.ooptCandidates > 0)
                ? '<button type="button" class="btn btn-xs btn-outline-success py-1 px-2 btn-goto-oopt" data-region="' + escapeHtmlClient(r.name) + '" title="Открыть кандидаты в реестре ООПТ"><i class="bi bi-tree"></i> Кандидаты</button>'
                : '<span class="text-muted small">—</span>';

              var coverageCell = '<td>' +
                '<div class="d-flex align-items-center gap-2">' +
                  '<div class="progress flex-grow-1" style="height: 6px;" title="Покрытие ООПТ: ' + r.coverageRate + '%">' +
                    '<div class="progress-bar ' + covBadgeClass + '" role="progressbar" style="width: ' + Math.min(100, r.coverageRate) + '%"></div>' +
                  '</div>' +
                  '<span class="small fw-bold" style="min-width: 38px;">' + r.coverageRate + '%</span>' +
                '</div>' +
                '<div class="text-muted" style="font-size: 10px; line-height: 1.1;">' + escapeHtmlClient(r.diplomaStatusText || '') + '</div>' +
              '</td>';

              var actCell = '<td>' +
                '<div class="d-flex align-items-center gap-2">' +
                  '<div class="progress flex-grow-1" style="height: 6px;">' +
                    '<div class="progress-bar ' + badgeClass + '" role="progressbar" style="width: ' + r.activationRate + '%" aria-valuenow="' + r.activationRate + '" aria-valuemin="0" aria-valuemax="100"></div>' +
                  '</div>' +
                  '<span class="small fw-bold" style="min-width: 38px;">' + r.activationRate + '%</span>' +
                '</div>' +
              '</td>';

              html += '<tr>' +
                '<td><span class="badge bg-secondary font-monospace">' + r.code + '</span></td>' +
                '<td><strong>' + escapeHtmlClient(r.name) + '</strong>' + restrictedBadge + '</td>' +
                '<td class="text-center">' + parksBadge + '</td>' +
                '<td class="text-center">' + ooptBadge + '</td>' +
                coverageCell +
                '<td class="text-center"><span class="text-success fw-bold">' + r.activatedParks + '</span></td>' +
                actCell +
                '<td class="text-center">' + Number(r.totalActivations).toLocaleString('ru-RU') + '</td>' +
                '<td class="text-center fw-bold">' + Number(r.totalQsos).toLocaleString('ru-RU') + '</td>' +
                '<td class="text-end">' + actionBtn + '</td>' +
              '</tr>';
            });

            tbody.innerHTML = html;
          }

          function updateActiveRegCard() {
            var currentFilter = document.getElementById('reg-filter-select')?.value || 'all';
            var currentSort = document.getElementById('reg-sort-select')?.value;

            document.querySelectorAll('.reg-kpi-card').forEach(function(card) {
              var f = card.getAttribute('data-filter');
              var s = card.getAttribute('data-sort');

              var isActive = false;
              if (s) {
                isActive = (currentSort === s);
              } else if (f) {
                isActive = (currentFilter === f && currentSort !== 'activations_desc' && currentSort !== 'qsos_desc');
              }

              if (isActive) {
                card.classList.add('active-kpi');
              } else {
                card.classList.remove('active-kpi');
              }
            });
          }

          // KPI card click filters
          document.querySelectorAll('.reg-kpi-card').forEach(function(card) {
            card.addEventListener('click', function() {
              var f = this.getAttribute('data-filter');
              var s = this.getAttribute('data-sort');
              var filterSelect = document.getElementById('reg-filter-select');
              var sortSelect = document.getElementById('reg-sort-select');

              var isAlreadyActive = this.classList.contains('active-kpi');
              if (isAlreadyActive && f !== 'all') {
                if (filterSelect) filterSelect.value = 'all';
                if (sortSelect) sortSelect.value = 'parks_asc';
              } else {
                if (f && filterSelect) filterSelect.value = f;
                if (s && sortSelect) {
                  sortSelect.value = s;
                } else if (sortSelect && (sortSelect.value === 'activations_desc' || sortSelect.value === 'qsos_desc')) {
                  sortSelect.value = 'parks_asc';
                }
              }

              updateActiveRegCard();
              renderRegionsTable();
            });
          });

          document.getElementById('btn-regions-refresh')?.addEventListener('click', loadRegionsData);
          var btnRegSync = document.getElementById('btn-regions-sync-pota');
          if (btnRegSync) {
            btnRegSync.addEventListener('click', function() {
              handleSyncPotaParks(btnRegSync, '<i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать с POTA');
            });
          }
          document.getElementById('reg-search-input')?.addEventListener('input', renderRegionsTable);
          document.getElementById('reg-filter-select')?.addEventListener('change', function() {
            updateActiveRegCard();
            renderRegionsTable();
          });
          document.getElementById('reg-sort-select')?.addEventListener('change', function() {
            updateActiveRegCard();
            renderRegionsTable();
          });

          document.addEventListener('click', function(e) {
            var btn = e.target.closest('.btn-goto-oopt');
            if (!btn) return;
            var regionName = btn.getAttribute('data-region');
            if (!regionName) return;
            var ooptTabTrigger = document.querySelector('#list-tab a[href="#list-oopt"]');
            if (ooptTabTrigger) {
              bootstrap.Tab.getOrCreateInstance(ooptTabTrigger).show();
              var regSelect = document.getElementById('oopt-region-select');
              if (regSelect) {
                regSelect.value = regionName;
                loadAdminOopt(1);
              }
            }
          });

          // ==========================================
          // POTA Park Links Audit JS
          // ==========================================
          var allAuditParks = [];
          var currentAuditFilter = 'wikipedia';
          var isFetchingAudit = false;

          async function loadAuditData() {
            if (isFetchingAudit) return;
            var tbody = document.getElementById('audit-table-body');
            if (!tbody) return;
            isFetchingAudit = true;
            tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm text-primary"></span> Загрузка аудита ссылок...</td></tr>';
            try {
              var res = await fetch('/api/admin/pota-links/audit');
              var data = await res.json();
              if (data && data.stats) {
                document.getElementById('audit-stat-total').textContent = data.stats.total;
                document.getElementById('audit-stat-wiki').textContent = data.stats.wikipedia;
                document.getElementById('audit-stat-http').textContent = data.stats.insecure_http;
                document.getElementById('audit-stat-empty').textContent = data.stats.empty;
                document.getElementById('audit-stat-replacements').textContent = data.stats.with_replacement;
                var badgeWiki = document.getElementById('links-wiki-badge');
                if (badgeWiki) {
                  badgeWiki.textContent = data.stats.wikipedia;
                  if (data.stats.wikipedia === 0) badgeWiki.classList.add('d-none');
                  else badgeWiki.classList.remove('d-none');
                }
                var badgeEmpty = document.getElementById('links-empty-badge');
                if (badgeEmpty) {
                  badgeEmpty.textContent = data.stats.empty;
                  if (data.stats.empty === 0) badgeEmpty.classList.add('d-none');
                  else badgeEmpty.classList.remove('d-none');
                }
                var badgeHttp = document.getElementById('links-http-badge');
                if (badgeHttp) {
                  badgeHttp.textContent = data.stats.insecure_http;
                  if (data.stats.insecure_http === 0) badgeHttp.classList.add('d-none');
                  else badgeHttp.classList.remove('d-none');
                }

                // Update header action buttons dynamically (hide alarm buttons if 0 issues!)
                var btnEmpty = document.getElementById('btn-audit-copy-empty');
                var btnEmptyText = document.getElementById('btn-audit-copy-empty-text');
                if (btnEmpty) {
                  if (data.stats.empty > 0) {
                    btnEmpty.classList.remove('d-none');
                    if (btnEmptyText) btnEmptyText.textContent = 'Алярма: Без ссылок (' + data.stats.empty + ')';
                  } else {
                    btnEmpty.classList.add('d-none');
                  }
                }

                var btnWiki = document.getElementById('btn-audit-copy-all-wiki');
                var btnWikiText = document.getElementById('btn-audit-copy-all-wiki-text');
                if (btnWiki) {
                  if (data.stats.wikipedia > 0) {
                    btnWiki.classList.remove('d-none');
                    if (btnWikiText) btnWikiText.textContent = 'Замены Википедии (' + data.stats.wikipedia + ')';
                  } else {
                    btnWiki.classList.add('d-none');
                  }
                }

                var btnFull = document.getElementById('btn-audit-copy-full');
                var btnFullText = document.getElementById('btn-audit-copy-full-text');
                if (btnFull) {
                  var totalIssues = (data.stats.empty || 0) + (data.stats.wikipedia || 0) + (data.stats.insecure_http || 0);
                  if (totalIssues > 0) {
                    btnFull.classList.remove('d-none');
                    if (data.stats.wikipedia === 0 && data.stats.empty === 0) {
                      if (btnFullText) btnFullText.textContent = 'Отчет по HTTP для Manu (' + data.stats.insecure_http + ')';
                    } else {
                      if (btnFullText) btnFullText.textContent = 'Полный отчет для Manu';
                    }
                  } else {
                    btnFull.classList.add('d-none');
                  }
                }

                // Smart initial filter: if current filter is 'wikipedia' and there are 0 wikipedia links, pick next relevant filter
                if (currentAuditFilter === 'wikipedia' && data.stats.wikipedia === 0) {
                  if (data.stats.empty > 0) currentAuditFilter = 'empty';
                  else if (data.stats.insecure_http > 0) currentAuditFilter = 'insecure_http';
                  else currentAuditFilter = 'all';

                  var filterSelect = document.getElementById('audit-filter-select');
                  if (filterSelect) filterSelect.value = currentAuditFilter;
                }

                allAuditParks = data.parks || [];
                renderAuditTable();
                updateActiveAuditCard();
              }
            } catch(err) {
              tbody.innerHTML = '<tr><td colspan="6" class="text-center text-danger py-4">Ошибка загрузки данных аудита: ' + err.message + '</td></tr>';
            } finally {
              isFetchingAudit = false;
            }
          }

          function updateActiveAuditCard() {
            var currentFilter = currentAuditFilter;
            document.querySelectorAll('.audit-kpi-card').forEach(function(card) {
              var f = card.getAttribute('data-filter');
              if (f === currentFilter) {
                card.classList.add('active-kpi');
              } else {
                card.classList.remove('active-kpi');
              }
            });
          }

          var auditCurrentPage = 1;
          var auditPageSize = 50;

          function renderAuditPagination(totalPages) {
            var paginationEl = document.getElementById('audit-pagination-list');
            if (!paginationEl) return;
            if (totalPages <= 1) {
              paginationEl.innerHTML = '';
              return;
            }

            var html = '';
            var prevDisabled = (auditCurrentPage <= 1) ? ' disabled' : '';
            html += '<li class="page-item' + prevDisabled + '"><a class="page-link" href="#" data-page="' + (auditCurrentPage - 1) + '" aria-label="Предыдущая">&laquo;</a></li>';

            var pages = [];
            if (totalPages <= 7) {
              for (var i = 1; i <= totalPages; i++) pages.push(i);
            } else {
              pages.push(1);
              if (auditCurrentPage > 3) pages.push('...');
              var start = Math.max(2, auditCurrentPage - 1);
              var end = Math.min(totalPages - 1, auditCurrentPage + 1);
              for (var j = start; j <= end; j++) pages.push(j);
              if (auditCurrentPage < totalPages - 2) pages.push('...');
              pages.push(totalPages);
            }

            pages.forEach(function(pg) {
              if (pg === '...') {
                html += '<li class="page-item disabled"><span class="page-link" style="padding: 2px 8px; font-size: 12px;">…</span></li>';
              } else {
                var active = (pg === auditCurrentPage) ? ' active' : '';
                html += '<li class="page-item' + active + '"><a class="page-link" href="#" data-page="' + pg + '" style="padding: 2px 8px; font-size: 12px;">' + pg + '</a></li>';
              }
            });

            var nextDisabled = (auditCurrentPage >= totalPages) ? ' disabled' : '';
            html += '<li class="page-item' + nextDisabled + '"><a class="page-link" href="#" data-page="' + (auditCurrentPage + 1) + '" aria-label="Следующая">&raquo;</a></li>';

            paginationEl.innerHTML = html;
          }

          function renderAuditTable() {
            var tbody = document.getElementById('audit-table-body');
            var search = (document.getElementById('audit-search-input')?.value || '').toLowerCase().trim();
            var filter = currentAuditFilter;

            var filtered = allAuditParks.filter(function(p) {
              if (filter === 'wikipedia' && p.category !== 'wikipedia') return false;
              if (filter === 'insecure_http' && p.category !== 'insecure_http') return false;
              if (filter === 'empty' && p.category !== 'empty') return false;
              if (filter === 'replacement' && (!p.replacement || p.category === 'ok')) return false;
              if (filter === 'issues' && !p.hasIssue) return false;

              if (search) {
                var matchRef = p.reference.toLowerCase().includes(search);
                var matchName = (p.name || '').toLowerCase().includes(search);
                var matchUrl = (p.website || '').toLowerCase().includes(search);
                var matchOopt = p.replacement && p.replacement.title.toLowerCase().includes(search);
                if (!matchRef && !matchName && !matchUrl && !matchOopt) return false;
              }
              return true;
            });

            var totalItems = filtered.length;
            var totalPages = Math.max(1, Math.ceil(totalItems / auditPageSize));
            if (auditCurrentPage > totalPages) auditCurrentPage = totalPages;
            if (auditCurrentPage < 1) auditCurrentPage = 1;

            var startIdx = (auditCurrentPage - 1) * auditPageSize;
            var endIdx = Math.min(startIdx + auditPageSize, totalItems);
            var pageItems = filtered.slice(startIdx, endIdx);

            var countEl = document.getElementById('audit-count-info');
            if (countEl) {
              countEl.textContent = 'Найдено: ' + totalItems + ' из ' + allAuditParks.length;
            }
            var pageInfoEl = document.getElementById('audit-pagination-info');
            if (pageInfoEl) {
              pageInfoEl.textContent = totalItems === 0 
                ? 'Нет объектов' 
                : 'Показано ' + (startIdx + 1) + '–' + endIdx + ' из ' + totalItems;
            }

            renderAuditPagination(totalPages);

            if (filtered.length === 0) {
              tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted p-4">Объекты не найдены по текущему фильтру</td></tr>';
              return;
            }

            tbody.innerHTML = pageItems.map(function(p) {
              var currentLinkHtml = p.website
                ? '<a href="' + escapeHtmlClient(p.website) + '" target="_blank" class="text-break font-monospace small"><i class="bi bi-box-arrow-up-right"></i> ' + escapeHtmlClient(p.website.length > 45 ? p.website.slice(0, 45) + '...' : p.website) + '</a>'
                : '<span class="text-danger small"><i class="bi bi-x-circle"></i> Ссылка отсутствует</span>';

              var replHtml = p.replacement
                ? '<div class="small"><a href="' + escapeHtmlClient(p.replacement.url) + '" target="_blank" class="text-success fw-bold text-decoration-none"><i class="bi bi-box-arrow-up-right"></i> NextGIS #' + p.replacement.nid + '</a>' +
                  '<div class="text-muted small">' + escapeHtmlClient(p.replacement.category ? p.replacement.category + ' ' : '') + '«' + escapeHtmlClient(p.replacement.title) + '»' + (p.replacement.sig ? ' <span class="badge bg-light text-secondary border">' + escapeHtmlClient(p.replacement.sig) + '</span>' : '') + '</div></div>'
                : '<span class="text-muted small">—</span>';

              var checkStatusId = 'audit-status-' + p.reference;

              return '<tr>' +
                '<td><span class="badge bg-dark font-monospace fs-6">' + escapeHtmlClient(p.reference) + '</span>' +
                (p.region ? '<div class="small text-muted font-monospace">' + escapeHtmlClient(p.region) + '</div>' : '') + '</td>' +
                '<td><strong>' + escapeHtmlClient(p.name) + '</strong></td>' +
                '<td>' + currentLinkHtml + '</td>' +
                '<td>' + replHtml + '</td>' +
                '<td><span class="badge ' + p.badgeClass + '">' + escapeHtmlClient(p.categoryLabel) + '</span><div id="' + checkStatusId + '" class="mt-1"></div></td>' +
                '<td>' +
                  '<div class="d-flex gap-1 justify-content-center">' +
                    '<button type="button" class="btn btn-xs btn-outline-success copy-single-audit-btn py-0 px-1.5" style="font-size:12px;" data-ref="' + p.reference + '" title="Скопировать готовый текст заявки на замену для R2BBX"><i class="bi bi-clipboard"></i> Заявка</button>' +
                    (p.website ? '<button type="button" class="btn btn-xs btn-outline-secondary check-url-btn py-0 px-1.5" style="font-size:12px;" data-url="' + escapeHtmlClient(p.website) + '" data-target="' + checkStatusId + '" title="Проверить ответ веб-сервера онлайн"><i class="bi bi-activity"></i></button>' : '') +
                  '</div>' +
                '</td>' +
              '</tr>';
            }).join('');
          }

          // Search and filter listeners for Audit
          document.getElementById('audit-search-input')?.addEventListener('input', function() {
            auditCurrentPage = 1;
            renderAuditTable();
          });
          document.getElementById('audit-filter-select')?.addEventListener('change', function(e) {
            currentAuditFilter = e.target.value;
            auditCurrentPage = 1;
            updateActiveAuditCard();
            renderAuditTable();
          });

          // Pagination events
          document.getElementById('audit-pagination-list')?.addEventListener('click', function(e) {
            var a = e.target.closest('a[data-page]');
            if (a) {
              e.preventDefault();
              var p = parseInt(a.getAttribute('data-page'), 10);
              if (p && p !== auditCurrentPage) {
                auditCurrentPage = p;
                renderAuditTable();
                var tableContainer = document.getElementById('list-links');
                if (tableContainer) {
                  tableContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              }
            }
          });

          document.getElementById('audit-page-size-select')?.addEventListener('change', function(e) {
            auditPageSize = parseInt(e.target.value, 10) || 50;
            auditCurrentPage = 1;
            renderAuditTable();
          });

          // KPI card click filters
          document.querySelectorAll('.audit-kpi-card').forEach(function(card) {
            card.addEventListener('click', function() {
              var f = this.getAttribute('data-filter');
              if (f) {
                currentAuditFilter = f;
                auditCurrentPage = 1;
                var selectEl = document.getElementById('audit-filter-select');
                if (selectEl) selectEl.value = f;
                updateActiveAuditCard();
                renderAuditTable();
              }
            });
          });

          document.getElementById('btn-audit-refresh')?.addEventListener('click', loadAuditData);

          // Copy empty links report (Manu R2BBX)
          document.getElementById('btn-audit-copy-empty')?.addEventListener('click', async function() {
            try {
              var res = await fetch('/api/admin/pota-links/report-empty');
              var data = await res.json();
              if (data && data.text) {
                navigator.clipboard.writeText(data.text).then(function() {
                  if (Toast) {
                    Toast.fire({ icon: 'warning', title: '🚨 Список парков без ссылок (Алярма) скопирован!' });
                  } else {
                    alert('Список парков без ссылок скопирован в буфер!');
                  }
                });
              }
            } catch(e) {
              alert('Ошибка получения отчета: ' + e.message);
            }
          });

          // Copy batch Wikipedia replacements
          document.getElementById('btn-audit-copy-all-wiki')?.addEventListener('click', async function() {
            try {
              var res = await fetch('/api/admin/pota-links/batch-wiki');
              var data = await res.json();
              if (data && data.text) {
                navigator.clipboard.writeText(data.text).then(function() {
                  if (Toast) {
                    Toast.fire({ icon: 'success', title: '📋 Сводный список замен Википедии скопирован в буфер!' });
                  } else {
                    alert('Скопировано в буфер!');
                  }
                });
              }
            } catch(e) {
              alert('Ошибка получения сводки замен: ' + e.message);
            }
          });

          // Copy full Manu audit report
          document.getElementById('btn-audit-copy-full')?.addEventListener('click', async function() {
            try {
              var res = await fetch('/api/admin/pota-links/report-full');
              var data = await res.json();
              if (data && data.text) {
                navigator.clipboard.writeText(data.text).then(function() {
                  if (Toast) {
                    Toast.fire({ icon: 'success', title: '📧 Полный отчет по ссылкам для Manu R2BBX скопирован!' });
                  } else {
                    alert('Полный отчет скопирован в буфер!');
                  }
                });
              }
            } catch(e) {
              alert('Ошибка получения полного отчета: ' + e.message);
            }
          });

          // Copy single park replacement
          document.addEventListener('click', function(e) {
            var btn = e.target.closest('.copy-single-audit-btn');
            if (btn) {
              var ref = btn.getAttribute('data-ref');
              var park = allAuditParks.find(function(p) { return p.reference === ref; });
              if (park) {
                var currentUrl = park.website || '(нет ссылки)';
                var repl = park.replacement;
                var newUrl = repl ? repl.url : 'https://карта.оцзк.рф';
                var ooptDesc = repl ? (repl.category ? repl.category + ' ' : '') + '«' + repl.title + '» (' + (repl.sig || 'ООПТ РФ') + ')' : 'ООПТ РФ';

                var text = [
                  'Замена ссылки для парка POTA:',
                  'Референция: ' + park.reference + ' (' + park.name + ')',
                  'Текущая ссылка: ' + currentUrl + (park.category === 'wikipedia' ? ' [Википедия]' : ''),
                  'Рекомендуемая официальная ссылка: ' + newUrl,
                  'Объект в реестре ООПТ: ' + ooptDesc,
                  repl && repl.region ? 'Регион: ' + repl.region : ''
                ].filter(Boolean).join(String.fromCharCode(10));

                navigator.clipboard.writeText(text).then(function() {
                  if (Toast) {
                    Toast.fire({ icon: 'success', title: '📋 Заявка на замену для ' + ref + ' скопирована!' });
                  } else {
                    alert('Скопировано: ' + ref);
                  }
                });
              }
            }
          });

          // Online URL checker click
          document.addEventListener('click', async function(e) {
            var btn = e.target.closest('.check-url-btn');
            if (btn) {
              var url = btn.getAttribute('data-url');
              var targetId = btn.getAttribute('data-target');
              var targetEl = document.getElementById(targetId);
              if (!targetEl || !url) return;

              btn.disabled = true;
              targetEl.innerHTML = '<span class="spinner-border spinner-border-sm text-primary" style="width: 10px; height: 10px;"></span> <small class="text-muted">Проверка...</small>';
              try {
                var res = await fetch('/api/admin/pota-links/check-url', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ url: url })
                });
                var result = await res.json();
                if (result.ok) {
                  targetEl.innerHTML = '<span class="badge bg-success-subtle text-success border border-success-subtle"><i class="bi bi-check-circle"></i> ' + (result.status || 200) + ' OK</span>';
                } else {
                  targetEl.innerHTML = '<span class="badge bg-danger-subtle text-danger border border-danger-subtle" title="' + escapeHtmlClient(result.error || '') + '"><i class="bi bi-x-circle"></i> ' + escapeHtmlClient(result.error || 'Ошибка') + '</span>';
                }
              } catch (err) {
                targetEl.innerHTML = '<span class="badge bg-danger-subtle text-danger">Ошибка запроса</span>';
              } finally {
                btn.disabled = false;
              }
            }
          });

          // Open and load audit on tab click or hash
          document.getElementById('list-links-list')?.addEventListener('shown.bs.tab', function() {
            if (allAuditParks.length === 0) {
              loadAuditData();
            }
          });

          if (window.location.hash === '#list-links') {
            loadAuditData();
          }

          // ==========================================
          // Interactive OOPT / POTA Coverage Map Logic
          // ==========================================
          var adminOoptMap = null;
          var isMapInitialized = false;
          var mapMatchedGroup = null;
          var mapUnmatchedGroup = null;
          var mapQueuedGroup = null;
          var mapCandidatesGroup = null;
          var mapBoundaryGroup = null;
          var activeBoundaryNid = null;
          var currentMapRegion = '';
          var isMapPointsLoading = false;

          async function initAdminOoptMap() {
            var container = document.getElementById('admin-oopt-pota-map');
            if (!container) return;

            if (isMapInitialized && adminOoptMap) {
              adminOoptMap.invalidateSize();
              return;
            }

            var tile2Gis = L.tileLayer('https://tile{s}.maps.2gis.com/tiles?x={x}&y={y}&z={z}', {
              subdomains: ['0', '1', '2', '3'],
              attribution: '© 2ГИС',
              maxZoom: 18
            });

            var tileSatellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
              attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
              maxZoom: 19
            });

            var tileOsm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
              attribution: '© OpenStreetMap contributors',
              maxZoom: 19
            });

            var tileTopo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
              attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; OpenTopoMap (CC-BY-SA)',
              maxZoom: 17
            });

            adminOoptMap = L.map('admin-oopt-pota-map', {
              center: [60.0, 95.0],
              zoom: 3,
              minZoom: 2,
              maxZoom: 17
            });
            window.adminOoptMap = adminOoptMap;

            tile2Gis.addTo(adminOoptMap);

            adminOoptMap.createPane('adminBoundaryPane');
            adminOoptMap.getPane('adminBoundaryPane').style.zIndex = 350;
            adminOoptMap.getPane('adminBoundaryPane').style.pointerEvents = 'none';

            mapMatchedGroup = L.layerGroup().addTo(adminOoptMap);
            mapUnmatchedGroup = L.layerGroup().addTo(adminOoptMap);
            mapQueuedGroup = L.layerGroup().addTo(adminOoptMap);
            mapCandidatesGroup = L.layerGroup().addTo(adminOoptMap);
            mapBoundaryGroup = L.featureGroup().addTo(adminOoptMap);
            window.mapBoundaryGroup = mapBoundaryGroup;

            adminOoptMap.on('popupopen', function(e) {
              if (mapBoundaryGroup) mapBoundaryGroup.clearLayers();
              var marker = e.popup._source;
              if (!marker) return;

              // Orange points: unmatched POTA, no boundary per user instructions
              if (marker.pointType === 'unmatched') {
                return;
              }

              var nid = marker.ooptNid;
              if (nid) {
                showOoptBoundaryOnMap(nid, e.popup, marker);
              }
            });

            adminOoptMap.on('popupclose', function(e) {
              activeBoundaryNid = null;
              if (mapBoundaryGroup) mapBoundaryGroup.clearLayers();
            });

            function formatDisplacement(m) {
              if (!m && m !== 0) return '0 м';
              if (m >= 1000) {
                return (m / 1000).toFixed(1) + ' км';
              }
              return m + ' м';
            }

            async function showOoptBoundaryOnMap(nid, popup, marker) {
              activeBoundaryNid = nid;
              var container = document.getElementById('boundary-status-' + nid);
              if (container) {
                container.innerHTML = '<div style="color:#6c757d; font-size:11px; margin-top:4px;"><span class="spinner-border spinner-border-sm" style="width:10px; height:10px;"></span> Запрос границ с Минприроды...</div>';
              }

              try {
                var res = await fetch('/api/admin/oopt/' + nid + '/boundary');
                var data = await res.json();

                if (activeBoundaryNid !== nid) return;

                if (mapBoundaryGroup) {
                  mapBoundaryGroup.clearLayers();
                }

                var statusHtml = '';

                if (data.hasBoundary && data.geometry) {
                  var polyLayer = L.geoJSON(data.geometry, {
                    pane: 'adminBoundaryPane',
                    interactive: false,
                    style: {
                      color: '#d63384',
                      weight: 2.5,
                      opacity: 0.9,
                      fillColor: '#e0245e',
                      fillOpacity: 0.22,
                      interactive: false
                    }
                  });
                  mapBoundaryGroup.addLayer(polyLayer);

                  statusHtml += '<div style="color:#d63384; font-size:11px; font-weight:600; margin-top:4px; display:flex; align-items:center; justify-content:space-between; gap:4px;">' +
                    '<span>📐 Границы Минприроды</span>' +
                    '<div style="display:flex; gap:4px;">' +
                      '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; border:1px solid #ced4da; border-radius:3px; color:#495057; background:#f8f9fa; cursor:pointer;" title="Свернуть карточку, чтобы открыть границы ООПТ">⭐ Свернуть</button>' +
                      '<button type="button" class="btn btn-xs btn-outline-danger btn-zoom-boundary" onclick="window.zoomOoptBoundary(event)" style="font-size:10px; padding:1px 6px; border:1px solid #d63384; border-radius:3px; color:#d63384; background:none; cursor:pointer;" title="Показать весь полигон ООПТ">🔍 Весь полигон</button>' +
                    '</div>' +
                  '</div>';
                } else if (data.isServiceUnavailable) {
                  statusHtml += '<div style="color:#dc3545; font-size:11px; font-weight:600; margin-top:4px;">⚠️ Ресурс картографии Минприроды временно недоступен</div>';
                } else {
                  statusHtml += '<div style="color:#6c757d; font-size:11px; margin-top:4px;">ℹ️ На карте Минприроды границы отсутствуют (точечный объект)</div>';
                }

                if (data.isDisplaced && data.minprirodaCoords && marker && marker.getLatLng) {
                  var potaLL = marker.getLatLng();
                  var mpLL = [data.minprirodaCoords.lat, data.minprirodaCoords.lon];

                  var mpMarker = L.circleMarker(mpLL, {
                    radius: 5,
                    color: '#6f42c1',
                    fillColor: '#8957e5',
                    fillOpacity: 0.9,
                    weight: 2
                  }).bindTooltip('Минприроды: ' + data.minprirodaCoords.lat.toFixed(5) + ', ' + data.minprirodaCoords.lon.toFixed(5) + ' (смещение ' + formatDisplacement(data.displacementMeters) + ')', { permanent: false });
                  mapBoundaryGroup.addLayer(mpMarker);

                  var dashLine = L.polyline([potaLL, mpLL], {
                    color: '#e0245e',
                    weight: 2,
                    dashArray: '5, 8',
                    opacity: 0.85
                  }).bindTooltip('Смещение: ' + formatDisplacement(data.displacementMeters), { permanent: false });
                  mapBoundaryGroup.addLayer(dashLine);

                  statusHtml += '<div style="color:#b02a37; font-size:11px; font-weight:600; margin-top:3px; background:#f8d7da; padding:2px 6px; border-radius:3px;">' +
                    '⚠️ Смещение координат: ' + formatDisplacement(data.displacementMeters) + ' (POTA 🟢 vs Минприроды 🟣)' +
                  '</div>';
                }

                if (Array.isArray(data.changeHistory) && data.changeHistory.length > 0) {
                  var formatVal = function(v) {
                    if (v === null || v === undefined || v === '') return '—';
                    if (typeof v === 'number') return Number(v).toLocaleString('ru-RU');
                    var s = String(v);
                    return s.length > 36 ? (s.slice(0, 33) + '...') : s;
                  };
                  var historyRowsHtml = data.changeHistory.slice(0, 3).map(function(entry) {
                    var dt = entry.createdAt ? String(entry.createdAt).slice(0, 10) : '';
                    var itemsStr = (entry.changes || []).map(function(ch) {
                      return '<b>' + escapeHtml(ch.label || ch.field) + ':</b> ' +
                        '<span style="color:#6c757d;">' + escapeHtml(formatVal(ch.oldValue)) + '</span> → ' +
                        '<span style="color:#0f5132;">' + escapeHtml(formatVal(ch.newValue)) + '</span>';
                    }).join('; ');
                    return '<div style="margin-top:2px; line-height:1.25;">' +
                      '<span style="color:#664d03; font-weight:600;">[' + escapeHtml(dt) + ']</span> ' + itemsStr +
                    '</div>';
                  }).join('');
                  statusHtml += '<details style="margin-top:5px; background:#fff8e1; border:1px solid #ffe082; border-radius:4px; padding:3px 6px; font-size:10px; color:#5c4500;">' +
                    '<summary style="cursor:pointer; font-weight:600;">📜 Изменения в реестре (' + data.changeHistory.length + ')</summary>' +
                    historyRowsHtml +
                  '</details>';
                }

                if (container) {
                  container.innerHTML = statusHtml;
                  if (popup && popup.update) popup.update();
                }

              } catch (err) {
                console.warn('[Admin Map] Error loading boundary for NID ' + nid + ':', err);
                if (activeBoundaryNid === nid && container) {
                  container.innerHTML = '<div style="color:#dc3545; font-size:11px; margin-top:4px;">⚠️ Не удалось загрузить границы с Минприроды</div>';
                  if (popup && popup.update) popup.update();
                }
              }
            }

            isMapInitialized = true;

            function switchMapTileLayer(tileType) {
              if (!adminOoptMap) return;
              if (adminOoptMap.hasLayer(tile2Gis)) adminOoptMap.removeLayer(tile2Gis);
              if (adminOoptMap.hasLayer(tileSatellite)) adminOoptMap.removeLayer(tileSatellite);
              if (adminOoptMap.hasLayer(tileOsm)) adminOoptMap.removeLayer(tileOsm);
              if (adminOoptMap.hasLayer(tileTopo)) adminOoptMap.removeLayer(tileTopo);

              var btn2Gis = document.getElementById('btn-tile-2gis');
              var btnSat = document.getElementById('btn-tile-satellite');
              var btnOsm = document.getElementById('btn-tile-osm');
              var btnTopo = document.getElementById('btn-tile-topo');

              [btn2Gis, btnSat, btnOsm, btnTopo].forEach(function(b) {
                if (b) {
                  b.classList.remove('btn-primary', 'active');
                  b.classList.add('btn-outline-primary');
                }
              });

              if (tileType === 'satellite') {
                tileSatellite.addTo(adminOoptMap);
                if (btnSat) { btnSat.classList.remove('btn-outline-primary'); btnSat.classList.add('btn-primary', 'active'); }
              } else if (tileType === 'osm') {
                tileOsm.addTo(adminOoptMap);
                if (btnOsm) { btnOsm.classList.remove('btn-outline-primary'); btnOsm.classList.add('btn-primary', 'active'); }
              } else if (tileType === 'topo') {
                tileTopo.addTo(adminOoptMap);
                if (btnTopo) { btnTopo.classList.remove('btn-outline-primary'); btnTopo.classList.add('btn-primary', 'active'); }
              } else {
                tile2Gis.addTo(adminOoptMap);
                if (btn2Gis) { btn2Gis.classList.remove('btn-outline-primary'); btn2Gis.classList.add('btn-primary', 'active'); }
              }
            }

            document.getElementById('btn-tile-2gis')?.addEventListener('click', function() { switchMapTileLayer('2gis'); });
            document.getElementById('btn-tile-satellite')?.addEventListener('click', function() { switchMapTileLayer('satellite'); });
            document.getElementById('btn-tile-osm')?.addEventListener('click', function() { switchMapTileLayer('osm'); });
            document.getElementById('btn-tile-topo')?.addEventListener('click', function() { switchMapTileLayer('topo'); });

            populateMapRegionsDropdown();
            loadAdminMapPoints('', false);

            container.addEventListener('click', async function(e) {
              var btn = e.target.closest('.btn-copy-map-title');
              if (btn) {
                var text = decodeURIComponent(btn.getAttribute('data-title') || '');
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(text);
                  if (typeof Swal !== 'undefined') {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Название скопировано', timer: 1500, showConfirmButton: false });
                  }
                }
              }

              var markBtn = e.target.closest('.btn-queue-mark');
              if (markBtn) {
                var nid = parseInt(markBtn.getAttribute('data-nid'), 10);
                if (!nid) return;
                try {
                  markBtn.disabled = true;
                  markBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
                  var res = await fetch('/api/admin/oopt/queue/mark', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ nids: [nid], submittedBy: 'Координатор (Карта)' })
                  });
                  var result = await res.json();
                  if (result.success) {
                    if (typeof Swal !== 'undefined') {
                      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Объект переведён в очередь подачи (синий)', timer: 1500, showConfirmButton: false });
                    }
                    loadAdminMapPoints(currentMapRegion, false);
                  }
                } catch (err) {
                  alert('Ошибка: ' + err.message);
                }
              }

              var unmarkBtn = e.target.closest('.btn-queue-unmark');
              if (unmarkBtn) {
                var nid = parseInt(unmarkBtn.getAttribute('data-nid'), 10);
                if (!nid) return;
                try {
                  unmarkBtn.disabled = true;
                  unmarkBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
                  var res = await fetch('/api/admin/oopt/queue/unmark', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ nids: [nid] })
                  });
                  var result = await res.json();
                  if (result.success) {
                    if (typeof Swal !== 'undefined') {
                      Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'Снят с очереди — возвращён в свободные кандидаты (серый)', timer: 1500, showConfirmButton: false });
                    }
                    loadAdminMapPoints(currentMapRegion, false);
                  }
                } catch (err) {
                  alert('Ошибка: ' + err.message);
                }
              }

              var diagBtn = e.target.closest('.btn-oopt-diagnostics');
              if (diagBtn) {
                var nid = diagBtn.getAttribute('data-nid') || '';
                var ref = diagBtn.getAttribute('data-ref') || '';
                if (typeof window.openOoptDiagnostics === 'function') {
                  window.openOoptDiagnostics(nid, ref);
                }
              }

              var unlinkBtn = e.target.closest('.btn-oopt-unlink');
              if (unlinkBtn) {
                var nid = parseInt(unlinkBtn.getAttribute('data-nid'), 10);
                var ref = unlinkBtn.getAttribute('data-ref') || '';
                if (typeof window.unlinkOoptAction === 'function') {
                  window.unlinkOoptAction(nid, ref);
                }
              }

              var linkBtn = e.target.closest('.btn-oopt-link');
              if (linkBtn) {
                var nid = parseInt(linkBtn.getAttribute('data-nid'), 10);
                if (typeof window.linkOoptAction === 'function') {
                  window.linkOoptAction(nid, '', false);
                }
              }
            });

            document.getElementById('layer-matched-check')?.addEventListener('change', function(e) {
              if (!adminOoptMap) return;
              if (e.target.checked) adminOoptMap.addLayer(mapMatchedGroup);
              else adminOoptMap.removeLayer(mapMatchedGroup);
            });
            document.getElementById('layer-unmatched-check')?.addEventListener('change', function(e) {
              if (!adminOoptMap) return;
              if (e.target.checked) adminOoptMap.addLayer(mapUnmatchedGroup);
              else adminOoptMap.removeLayer(mapUnmatchedGroup);
            });
            document.getElementById('layer-queued-check')?.addEventListener('change', function(e) {
              if (!adminOoptMap) return;
              if (e.target.checked) adminOoptMap.addLayer(mapQueuedGroup);
              else adminOoptMap.removeLayer(mapQueuedGroup);
            });
            document.getElementById('layer-candidates-check')?.addEventListener('change', function(e) {
              if (!adminOoptMap) return;
              if (e.target.checked) adminOoptMap.addLayer(mapCandidatesGroup);
              else adminOoptMap.removeLayer(mapCandidatesGroup);
            });

            document.getElementById('oopt-map-region-select')?.addEventListener('change', function(e) {
              currentMapRegion = e.target.value;
              var sel = e.target;
              var selectedOpt = sel.options[sel.selectedIndex];
              var isRestricted = selectedOpt && selectedOpt.getAttribute('data-restricted') === '1';
              var alertBox = document.getElementById('map-restricted-alert');
              var exportBtn = document.getElementById('btn-map-export-10');
              var exportAllBtn = document.getElementById('btn-map-export-all');

              if (isRestricted) {
                if (alertBox) alertBox.classList.remove('d-none');
                if (exportBtn) {
                  exportBtn.disabled = true;
                  exportBtn.title = 'Экспорт заблокирован в связи с правилами POTA USA для данного региона';
                }
                if (exportAllBtn) {
                  exportAllBtn.disabled = true;
                  exportAllBtn.title = 'Экспорт заблокирован в связи с правилами POTA USA для данного региона';
                }
              } else {
                if (alertBox) alertBox.classList.add('d-none');
                if (exportBtn) exportBtn.disabled = false;
                if (exportAllBtn) exportAllBtn.disabled = false;
              }

              updateMapExportButtonState();
              loadAdminMapPoints(currentMapRegion, true);
            });

            document.getElementById('btn-map-reset-view')?.addEventListener('click', function() {
              var sel = document.getElementById('oopt-map-region-select');
              if (sel) sel.value = '';
              currentMapRegion = '';
              var alertBox = document.getElementById('map-restricted-alert');
              if (alertBox) alertBox.classList.add('d-none');
              var exportBtn = document.getElementById('btn-map-export-10');
              var exportAllBtn = document.getElementById('btn-map-export-all');
              if (exportBtn) exportBtn.disabled = false;
              if (exportAllBtn) exportAllBtn.disabled = false;
              updateMapExportButtonState();
              adminOoptMap.setView([60.0, 95.0], 3);
              loadAdminMapPoints('', false);
            });

            document.getElementById('btn-map-oopt-reload')?.addEventListener('click', function() {
              loadAdminMapPoints(currentMapRegion, false);
            });

            function triggerElJefeExport(limit) {
              var regParam = currentMapRegion ? '&region=' + encodeURIComponent(currentMapRegion) : '';
              var autoQueue = document.getElementById('export-auto-queue-check')?.checked;
              var markParam = autoQueue ? '&mark=1' : '';
              var includeSubmitted = document.getElementById('export-include-submitted-check')?.checked;
              var incParam = includeSubmitted ? '&includeSubmitted=1' : '';
              var downloadUrl = '/api/admin/oopt/export-eljefe-csv?limit=' + limit + regParam + markParam + incParam;
              window.location.href = downloadUrl;
              if (autoQueue) {
                setTimeout(function() {
                  loadAdminMapPoints(currentMapRegion, false);
                }, 1000);
              }
            }

            document.getElementById('btn-map-export-10')?.addEventListener('click', function() {
              triggerElJefeExport(10);
            });

            document.getElementById('btn-map-export-all')?.addEventListener('click', function() {
              triggerElJefeExport('all');
            });

            async function performQueueReset(region, isAll) {
              try {
                var res = await fetch('/api/admin/oopt/queue/reset', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ region: region, all: isAll })
                });
                var result = await res.json();
                if (result.success) {
                  if (typeof Swal !== 'undefined') {
                    Swal.fire({
                      icon: 'success',
                      title: 'Очередь сброшена!',
                      text: 'Объектов переведено обратно в кандидаты (серые): ' + (result.updated || 0),
                      timer: 2000,
                      showConfirmButton: false
                    });
                  } else {
                    alert('Сброшено объектов: ' + (result.updated || 0));
                  }
                  loadAdminMapPoints(currentMapRegion, false);
                  loadAdminOoptStats();
                } else {
                  alert('Ошибка сброса: ' + (result.error || 'Неизвестная ошибка'));
                }
              } catch (err) {
                alert('Сетевая ошибка: ' + err.message);
              }
            }

            document.getElementById('btn-map-reset-queue')?.addEventListener('click', function() {
              if (currentMapRegion) {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({
                    title: 'Сброс очереди подачи (синие точки)',
                    html: '<p>Снять статус <strong>"В очереди"</strong> и вернуть точки в <strong>серые кандидаты</strong>?</p>' +
                          '<p class="small text-muted">Выбран регион: <b>' + escapeHtmlClient(currentMapRegion) + '</b>. Вы можете сбросить только этот регион или все объекты по всей России.</p>',
                    icon: 'question',
                    showCancelButton: true,
                    showDenyButton: true,
                    confirmButtonText: 'Только ' + escapeHtmlClient(currentMapRegion),
                    denyButtonText: 'Для ВСЕХ регионов РФ',
                    cancelButtonText: 'Отмена',
                    confirmButtonColor: '#0d6efd',
                    denyButtonColor: '#dc3545'
                  }).then(function(r) {
                    if (r.isConfirmed) {
                      performQueueReset(currentMapRegion, false);
                    } else if (r.isDenied) {
                      performQueueReset('', true);
                    }
                  });
                } else {
                  if (confirm('Сбросить очередь для ' + currentMapRegion + '?')) {
                    performQueueReset(currentMapRegion, false);
                  }
                }
              } else {
                if (typeof Swal !== 'undefined') {
                  Swal.fire({
                    title: 'Сбросить ВСЕ синие точки по всей России?',
                    html: '<p>Все объекты в очереди подачи будут возвращены в <strong>серые кандидаты</strong> и снова станут доступны для повторной генерации выгрузок.</p>',
                    icon: 'warning',
                    showCancelButton: true,
                    confirmButtonText: 'Да, сбросить все',
                    cancelButtonText: 'Отмена',
                    confirmButtonColor: '#dc3545'
                  }).then(function(r) {
                    if (r.isConfirmed) {
                      performQueueReset('', true);
                    }
                  });
                } else {
                  if (confirm('Сбросить ВСЕ синие точки по всей России?')) {
                    performQueueReset('', true);
                  }
                }
              }
            });

            document.getElementById('btn-header-reset-queue')?.addEventListener('click', function() {
              if (typeof Swal !== 'undefined') {
                Swal.fire({
                  title: 'Сбросить ВСЕ объекты из очереди подачи?',
                  html: '<p>Все объекты со статусом <strong>"В очереди"</strong> по всей РФ будут возвращены в статус <strong>свободных кандидатов (серые точки)</strong>.</p>',
                  icon: 'warning',
                  showCancelButton: true,
                  confirmButtonText: 'Да, сбросить всю очередь',
                  cancelButtonText: 'Отмена',
                  confirmButtonColor: '#dc3545'
                }).then(function(r) {
                  if (r.isConfirmed) {
                    performQueueReset('', true);
                  }
                });
              } else {
                if (confirm('Сбросить ВСЕ объекты из очереди подачи?')) {
                  performQueueReset('', true);
                }
              }
            });

            document.getElementById('btn-save-subm-site')?.addEventListener('click', async function() {
              var nid = document.getElementById('subm-nid')?.value;
              var url = document.getElementById('subm-site')?.value?.trim();
              if (!nid) {
                alert('Не выбран объект ООПТ');
                return;
              }
              if (!url) {
                alert('Введите URL ссылку');
                return;
              }
              try {
                var btn = this;
                var origText = btn.innerHTML;
                btn.disabled = true;
                btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
                var res = await fetch('/api/admin/oopt/update-link', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ nid: nid, url: url })
                });
                var data = await res.json();
                btn.disabled = false;
                btn.innerHTML = origText;
                if (data.success) {
                  if (typeof Swal !== 'undefined') {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Ссылка сохранена в базе данных!', timer: 2000, showConfirmButton: false });
                  } else {
                    alert('Ссылка сохранена!');
                  }
                  loadAdminOoptStats();
                } else {
                  alert('Ошибка сохранения: ' + (data.error || 'Неизвестная ошибка'));
                }
              } catch (err) {
                alert('Сетевая ошибка: ' + err.message);
              }
            });
          }

          async function populateMapRegionsDropdown() {
            var sel = document.getElementById('oopt-map-region-select');
            if (!sel || sel.children.length > 1) return;
            try {
              var res = await fetch('/api/admin/regions/stats');
              var data = await res.json();
              if (data && data.regions) {
                var copy = data.regions.slice();
                copy.sort(function(a, b) { return a.name.localeCompare(b.name, 'ru'); });

                var groupEurope = document.createElement('optgroup');
                groupEurope.label = '🇪🇺 Европейская Россия (R1, R2, R3, R4, R6)';

                var groupAsia = document.createElement('optgroup');
                groupAsia.label = '🌏 Азиатская Россия (R9, R0 — Урал, Сибирь, ДВ)';

                var groupRestricted = document.createElement('optgroup');
                groupRestricted.label = '⚠️ Новые субъекты РФ (ограничено правилами POTA USA)';

                copy.forEach(function(r) {
                  var opt = document.createElement('option');
                  opt.value = r.name;
                  if (r.isRestricted) {
                    opt.setAttribute('data-restricted', '1');
                    opt.textContent = r.name + ' (' + r.code + ') — [ ⚠️ POTA USA ограничено ]';
                    groupRestricted.appendChild(opt);
                  } else {
                    var m = r.matchedParks || 0;
                    var u = r.unmatchedParks || 0;
                    var q = r.queuedCount || 0;
                    var c = r.candidatesCount || 0;
                    opt.textContent = r.name + ' (' + r.code + ') — [ 🟢 ' + m + ' / 🟠 ' + u + ' / 🔵 ' + q + ' / ⚪ ' + c + ' ]';
                    if (r.entityGroup === 'asia') {
                      groupAsia.appendChild(opt);
                    } else {
                      groupEurope.appendChild(opt);
                    }
                  }
                });

                if (groupEurope.children.length > 0) sel.appendChild(groupEurope);
                if (groupAsia.children.length > 0) sel.appendChild(groupAsia);
                if (groupRestricted.children.length > 0) sel.appendChild(groupRestricted);
              }
            } catch (err) {
              console.warn('[Admin Map] Could not load regions list:', err);
            }
          }

          function updateMapExportButtonState() {
            var btn10 = document.getElementById('btn-map-export-10');
            var btnAll = document.getElementById('btn-map-export-all');
            if (currentMapRegion) {
              var shortName = currentMapRegion.split(' ')[0];
              if (btn10) {
                btn10.innerHTML = '<i class="bi bi-file-earmark-spreadsheet"></i> 10 шт (' + shortName + ')';
                btn10.title = 'Скачать CSV из 10 новых кандидатов для ' + currentMapRegion + ' (El Jefe)';
              }
              if (btnAll) {
                btnAll.innerHTML = '<i class="bi bi-download"></i> Все свободные (' + shortName + ')';
                btnAll.title = 'Скачать CSV со ВСЕМИ свободными кандидатами региона ' + currentMapRegion + ' (El Jefe)';
              }
            } else {
              if (btn10) {
                btn10.innerHTML = '<i class="bi bi-file-earmark-spreadsheet"></i> 10 шт';
                btn10.title = 'Скачать CSV из 10 кандидатов (El Jefe)';
              }
              if (btnAll) {
                btnAll.innerHTML = '<i class="bi bi-download"></i> Все свободные';
                btnAll.title = 'Скачать CSV со всеми свободными кандидатами (El Jefe)';
              }
            }
          }

          function updateMapCounters(counts) {
            if (!counts) return;
            var elMatched = document.getElementById('count-matched-badge');
            var elUnmatched = document.getElementById('count-unmatched-badge');
            var elQueued = document.getElementById('count-queued-badge');
            var elCandidates = document.getElementById('count-candidates-badge');
            var elNav = document.getElementById('nav-map-oopt-count');
            if (elMatched) elMatched.textContent = counts.matched || 0;
            if (elUnmatched) elUnmatched.textContent = counts.unmatchedPota || 0;
            if (elQueued) elQueued.textContent = counts.queued || 0;
            if (elCandidates) elCandidates.textContent = counts.candidates || 0;
            if (elNav) elNav.textContent = (counts.matched || 0) + (counts.unmatchedPota || 0) + (counts.queued || 0);
          }

          function renderMapPoints(data, fitBounds) {
            if (!adminOoptMap) return;
            mapMatchedGroup.clearLayers();
            mapUnmatchedGroup.clearLayers();
            mapQueuedGroup.clearLayers();
            mapCandidatesGroup.clearLayers();

            var bounds = [];

            // 1. Matched (Green)
            (data.matched || []).forEach(function(m) {
              var areaHtml = m.area ? '<div style="color:#666; font-size:11px; margin-bottom:6px;">📏 Площадь: ' + Number(m.area).toLocaleString('ru-RU') + ' га</div>' : '';
              var siteBtn = m.site ? '<a href="' + m.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #0d6efd; border-radius:3px; color:#0d6efd;">NextGIS</a>' : '';
              var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-nid="' + m.nid + '" data-ref="' + m.ref + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Инспектор сопоставления">🔍 Инспектор</button>';
              var unlinkBtn = '<button class="btn btn-xs btn-outline-danger btn-oopt-unlink" data-nid="' + m.nid + '" data-ref="' + m.ref + '" style="font-size:10px; padding:2px 8px; border:1px solid #dc3545; border-radius:3px; background:none; cursor:pointer;" title="Отвязать ООПТ от парка POTA">✂️ Отвязать</button>';
              var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
                '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
                  '<span style="font-weight:bold; color:#198754; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + m.ref + ' ' + (m.title || '') + '</span>' +
                  '<button type="button" class="btn btn-xs btn-outline-success btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #198754; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
                '</div>' +
                '<div class="popup-expanded-content">' +
                  '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
                    '<div style="font-size:13px; font-weight:bold; color:#198754; line-height:1.25;">' +
                      '<span style="background:#d1e7dd; padding:1px 6px; border-radius:4px; font-size:11px; margin-right:4px;">' + m.ref + '</span> ' + m.title +
                    '</div>' +
                    '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
                  '</div>' +
                  '<div style="color:#555; margin-bottom:4px;"><strong>POTA:</strong> ' + (m.potaName || m.ref) + '</div>' +
                  '<div style="color:#555; margin-bottom:4px;"><strong>Категория:</strong> ' + (m.category || 'ООПТ') + ' (' + (m.sigDisplay || m.sig) + ')</div>' +
                  '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (m.ate || '') + '</div>' +
                  areaHtml +
                  '<div id="boundary-status-' + m.nid + '" style="margin-top:6px; font-size:11px;"></div>' +
                  '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
                    '<a href="https://pota.app/#/park/' + m.ref + '" target="_blank" class="btn btn-xs btn-outline-success" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #198754; border-radius:3px; color:#198754;">Карточка POTA</a>' +
                    siteBtn +
                    diagBtn +
                    unlinkBtn +
                  '</div>' +
                '</div>' +
              '</div>';

              var marker = L.circleMarker([m.lat, m.lon], {
                radius: 6,
                color: '#146c43',
                fillColor: '#198754',
                fillOpacity: 0.85,
                weight: 1.5
              }).bindPopup(popupHtml);
              marker.ooptNid = m.nid;
              marker.potaRef = m.ref;
              marker.pointType = 'matched';
              mapMatchedGroup.addLayer(marker);
              bounds.push([m.lat, m.lon]);
            });

            // 2. Unmatched POTA (Orange)
            (data.unmatchedPota || []).forEach(function(u) {
              var siteBtn = u.website ? '<a href="' + u.website + '" target="_blank" class="btn btn-xs btn-outline-secondary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #6c757d; border-radius:3px; color:#495057;">Сайт</a>' : '';
              var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-ref="' + u.ref + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Сравнить с кандидатами ООПТ">🔍 Инспектор</button>';
              var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
                '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
                  '<span style="font-weight:bold; color:#d39e00; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + u.ref + ' ' + (u.name || '') + '</span>' +
                  '<button type="button" class="btn btn-xs btn-outline-warning btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #d39e00; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
                '</div>' +
                '<div class="popup-expanded-content">' +
                  '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
                    '<div style="font-size:13px; font-weight:bold; color:#d39e00; line-height:1.25;">' +
                      '<span style="background:#fff3cd; color:#664d03; padding:1px 6px; border-radius:4px; font-size:11px; margin-right:4px;">' + u.ref + '</span> ' + u.name +
                    '</div>' +
                    '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
                  '</div>' +
                  '<div style="color:#b02a37; font-weight:600; margin-bottom:4px;">⚠️ Не сопоставлен с реестром ООПТ РФ</div>' +
                  '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (u.location || '') + '</div>' +
                  '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
                    '<a href="https://pota.app/#/park/' + u.ref + '" target="_blank" class="btn btn-xs btn-outline-warning" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #d39e00; border-radius:3px; color:#664d03;">Карточка POTA</a>' +
                    siteBtn +
                    diagBtn +
                  '</div>' +
                '</div>' +
              '</div>';

              var marker = L.circleMarker([u.lat, u.lon], {
                radius: 7,
                color: '#997404',
                fillColor: '#ffc107',
                fillOpacity: 0.9,
                weight: 2
              }).bindPopup(popupHtml);
              marker.pointType = 'unmatched';
              mapUnmatchedGroup.addLayer(marker);
              bounds.push([u.lat, u.lon]);
            });

            // 3. Queued (Blue)
            (data.queued || []).forEach(function(q) {
              var areaHtml = q.area ? '<div style="color:#666; font-size:11px; margin-bottom:6px;">📏 Площадь: ' + Number(q.area).toLocaleString('ru-RU') + ' га</div>' : '';
              var siteBtn = q.site ? '<a href="' + q.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #0d6efd; border-radius:3px; color:#0d6efd;">NextGIS</a>' : '';
              var safeTitle = encodeURIComponent(q.title || '');
              var copyBtn = '<button class="btn btn-xs btn-outline-secondary btn-copy-map-title" data-title="' + safeTitle + '" style="font-size:10px; padding:2px 8px; border:1px solid #6c757d; border-radius:3px; background:none; cursor:pointer;">Копировать</button>';
              var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-nid="' + q.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Инспектор сопоставления">🔍 Инспектор</button>';
              var unmarkBtn = '<button class="btn btn-xs btn-outline-danger btn-queue-unmark" data-nid="' + q.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #dc3545; border-radius:3px; background:none; cursor:pointer;" title="Убрать из очереди и вернуть в свободные кандидаты">↩️ Снять с очереди</button>';

              var submitterInfo = q.submittedAt ? '<div style="color:#0a58ca; font-size:11px; margin-bottom:4px;">⏱️ Подано: ' + q.submittedAt.slice(0, 10) + (q.submittedBy ? ' (' + q.submittedBy + ')' : '') + '</div>' : '';

              var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
                '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
                  '<span style="font-weight:bold; color:#0d6efd; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + (q.title || '') + '</span>' +
                  '<button type="button" class="btn btn-xs btn-outline-primary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #0d6efd; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
                '</div>' +
                '<div class="popup-expanded-content">' +
                  '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
                    '<div style="font-size:13px; font-weight:bold; color:#0d6efd; line-height:1.25;">' +
                      q.title +
                    '</div>' +
                    '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
                  '</div>' +
                  '<div style="color:#0d6efd; font-weight:600; margin-bottom:4px;">🔵 В очереди на добавление в POTA</div>' +
                  submitterInfo +
                  '<div style="color:#555; margin-bottom:4px;"><strong>Категория:</strong> ' + (q.category || 'ООПТ') + ' (' + (q.sigDisplay || q.sig) + ')</div>' +
                  '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (q.ate || '') + '</div>' +
                  areaHtml +
                  '<div id="boundary-status-' + q.nid + '" style="margin-top:6px; font-size:11px;"></div>' +
                  '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
                    siteBtn +
                    copyBtn +
                    diagBtn +
                    unmarkBtn +
                  '</div>' +
                '</div>' +
              '</div>';

              var marker = L.circleMarker([q.lat, q.lon], {
                radius: 6,
                color: '#0a58ca',
                fillColor: '#0d6efd',
                fillOpacity: 0.85,
                weight: 1.5
              }).bindPopup(popupHtml);
              marker.ooptNid = q.nid;
              marker.pointType = 'queued';
              mapQueuedGroup.addLayer(marker);
              bounds.push([q.lat, q.lon]);
            });

            // 4. Candidates (Grey)
            (data.candidates || []).forEach(function(c) {
              var areaHtml = c.area ? '<div style="color:#666; font-size:11px; margin-bottom:6px;">📏 Площадь: ' + Number(c.area).toLocaleString('ru-RU') + ' га</div>' : '';
              var siteBtn = c.site ? '<a href="' + c.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #0d6efd; border-radius:3px; color:#0d6efd;">NextGIS</a>' : '';
              var safeTitle = encodeURIComponent(c.title || '');
              var copyBtn = '<button class="btn btn-xs btn-outline-secondary btn-copy-map-title" data-title="' + safeTitle + '" style="font-size:10px; padding:2px 8px; border:1px solid #6c757d; border-radius:3px; background:none; cursor:pointer;">Копировать</button>';
              var markBtn = '<button class="btn btn-xs btn-outline-primary btn-queue-mark" data-nid="' + c.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #0d6efd; border-radius:3px; background:none; cursor:pointer;" title="Пометить объект как отправленный в POTA (синий цвет)">📥 В очередь</button>';
              var linkBtn = '<button class="btn btn-xs btn-outline-success btn-oopt-link" data-nid="' + c.nid + '" data-title="' + safeTitle + '" style="font-size:10px; padding:2px 8px; border:1px solid #198754; border-radius:3px; background:none; cursor:pointer;" title="Вручную связать этот объект с парком POTA">🔗 Связать с POTA</button>';
              var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-nid="' + c.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Инспектор сопоставления">🔍 Инспектор</button>';

              var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
                '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
                  '<span style="font-weight:bold; color:#495057; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + (c.title || '') + '</span>' +
                  '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #6c757d; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
                '</div>' +
                '<div class="popup-expanded-content">' +
                  '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
                    '<div style="font-size:13px; font-weight:bold; color:#495057; line-height:1.25;">' +
                      c.title +
                    '</div>' +
                    '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
                  '</div>' +
                  '<div style="color:#6c757d; font-weight:600; margin-bottom:4px;">⚪ Кандидат на добавление в POTA</div>' +
                  '<div style="color:#555; margin-bottom:4px;"><strong>Категория:</strong> ' + (c.category || 'ООПТ') + ' (' + (c.sigDisplay || c.sig) + ')</div>' +
                  '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (c.ate || '') + '</div>' +
                  areaHtml +
                  '<div id="boundary-status-' + c.nid + '" style="margin-top:6px; font-size:11px;"></div>' +
                  '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
                    siteBtn +
                    copyBtn +
                    markBtn +
                    linkBtn +
                    diagBtn +
                  '</div>' +
                '</div>' +
              '</div>';

              var marker = L.circleMarker([c.lat, c.lon], {
                radius: 5,
                color: '#343a40',
                fillColor: '#adb5bd',
                fillOpacity: 0.75,
                weight: 1
              }).bindPopup(popupHtml);
              marker.ooptNid = c.nid;
              marker.pointType = 'candidate';
              mapCandidatesGroup.addLayer(marker);
              bounds.push([c.lat, c.lon]);
            });

            if (fitBounds && bounds.length > 0) {
              try {
                adminOoptMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 10 });
              } catch (_) {}
            }
          }

          async function loadAdminMapPoints(region, fitBounds) {
            if (isMapPointsLoading) return;
            isMapPointsLoading = true;
            var spin = document.getElementById('btn-map-oopt-reload');
            if (spin) spin.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
            try {
              var url = '/api/admin/map/oopt-pota-points';
              if (region) url += '?region=' + encodeURIComponent(region);
              var res = await fetch(url);
              var data = await res.json();
              renderMapPoints(data, fitBounds);
              updateMapCounters(data.counts);
            } catch (err) {
              console.error('[Admin Map] Error loading points:', err);
            } finally {
              isMapPointsLoading = false;
              if (spin) spin.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Обновить';
            }
          }

          document.getElementById('list-map-oopt-list')?.addEventListener('shown.bs.tab', function() {
            initAdminOoptMap();
            setTimeout(function() {
              if (adminOoptMap) adminOoptMap.invalidateSize();
            }, 200);
          });

          if (window.location.hash === '#list-map-oopt') {
            initAdminOoptMap();
          }

          function escapeAdminHtml(str) {
            return String(str || '').replace(/[&<>"']/g, function(ch) {
              return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch;
            });
          }

          async function loadParkCommunityQueue() {
            const notesEl = document.getElementById('park-community-notes-list');
            const photosEl = document.getElementById('park-community-photos-list');
            const badgeEl = document.getElementById('park-community-pending-badge');
            try {
              const res = await fetch('/api/admin/park-community/queue');
              if (!res.ok) throw new Error('HTTP ' + res.status);
              const data = await res.json();
              const notes = Array.isArray(data.notes) ? data.notes : [];
              const photos = Array.isArray(data.photos) ? data.photos : [];
              const total = notes.length + photos.length;
              if (badgeEl) {
                badgeEl.textContent = String(total);
                badgeEl.classList.toggle('d-none', total === 0);
              }
              if (notesEl) {
                if (notes.length === 0) {
                  notesEl.innerHTML = '<div class="text-muted small">Нет заметок, ожидающих модерации.</div>';
                } else {
                  notesEl.innerHTML = notes.map(function(n) {
                    const parkUrl = n.pota_ref ? '/park/' + encodeURIComponent(n.pota_ref) : (n.oopt_nid ? '/oopt/' + encodeURIComponent(n.oopt_nid) : '#');
                    const parkLabel = n.pota_ref || (n.oopt_nid ? 'ООПТ #' + n.oopt_nid : 'Парк');
                    const author = escapeAdminHtml(n.callsign || n.author_callsign || n.author_name || 'Радиолюбитель');
                    const created = n.created_at ? escapeAdminHtml(String(n.created_at).slice(0, 16).replace('T', ' ')) : '';
                    const body = escapeAdminHtml(n.comment || n.content || n.note_text || '').replace(/\\n/g, '<br>');
                    return '<div class="border rounded p-2 mb-2">'
                      + '<div class="d-flex justify-content-between align-items-center mb-1">'
                      + '<div><a href="' + parkUrl + '" target="_blank" class="fw-bold text-decoration-none">' + escapeAdminHtml(parkLabel) + '</a> · <strong>' + author + '</strong></div>'
                      + '<small class="text-muted">' + created + '</small>'
                      + '</div>'
                      + '<div class="small mb-2">' + body + '</div>'
                      + '<div class="d-flex gap-2">'
                      + '<button class="btn btn-sm btn-success" onclick="moderateParkCommunityItem(\\'notes\\', ' + Number(n.id) + ', \\'approve\\')"><i class="bi bi-check-lg"></i> Одобрить</button>'
                      + '<button class="btn btn-sm btn-outline-warning" onclick="moderateParkCommunityItem(\\'notes\\', ' + Number(n.id) + ', \\'reject\\')"><i class="bi bi-x-lg"></i> Отклонить</button>'
                      + '<button class="btn btn-sm btn-outline-danger" onclick="moderateParkCommunityItem(\\'notes\\', ' + Number(n.id) + ', \\'delete\\')"><i class="bi bi-trash"></i> Удалить</button>'
                      + '</div></div>';
                  }).join('');
                }
              }
              if (photosEl) {
                if (photos.length === 0) {
                  photosEl.innerHTML = '<div class="text-muted small">Нет фотографий, ожидающих модерации.</div>';
                } else {
                  photosEl.innerHTML = photos.map(function(p) {
                    const parkUrl = p.pota_ref ? '/park/' + encodeURIComponent(p.pota_ref) : (p.oopt_nid ? '/oopt/' + encodeURIComponent(p.oopt_nid) : '#');
                    const parkLabel = p.pota_ref || (p.oopt_nid ? 'ООПТ #' + p.oopt_nid : 'Парк');
                    const imgSrc = p.filename ? '/uploads/parks/' + encodeURIComponent(p.filename) : (p.photo_url || '');
                    const author = escapeAdminHtml(p.callsign || p.author_callsign || p.author_name || 'Радиолюбитель');
                    const caption = escapeAdminHtml(p.caption || p.description || '');
                    return '<div class="border rounded p-2 mb-2">'
                      + '<div class="d-flex justify-content-between align-items-center mb-1">'
                      + '<div><a href="' + parkUrl + '" target="_blank" class="fw-bold text-decoration-none">' + escapeAdminHtml(parkLabel) + '</a> · <strong>' + author + '</strong></div>'
                      + '</div>'
                      + (imgSrc ? '<a href="' + escapeAdminHtml(imgSrc) + '" target="_blank"><img src="' + escapeAdminHtml(imgSrc) + '" class="img-fluid rounded mb-2" style="max-height:180px;object-fit:cover;"></a>' : '')
                      + (caption ? '<div class="small text-muted mb-2">' + caption + '</div>' : '')
                      + '<div class="d-flex gap-2">'
                      + '<button class="btn btn-sm btn-success" onclick="moderateParkCommunityItem(\\'photos\\', ' + Number(p.id) + ', \\'approve\\')"><i class="bi bi-check-lg"></i> Одобрить</button>'
                      + '<button class="btn btn-sm btn-outline-warning" onclick="moderateParkCommunityItem(\\'photos\\', ' + Number(p.id) + ', \\'reject\\')"><i class="bi bi-x-lg"></i> Отклонить</button>'
                      + '<button class="btn btn-sm btn-outline-danger" onclick="moderateParkCommunityItem(\\'photos\\', ' + Number(p.id) + ', \\'delete\\')"><i class="bi bi-trash"></i> Удалить</button>'
                      + '</div></div>';
                  }).join('');
                }
              }
            } catch (err) {
              console.error('[ParkCommunity] Queue load error:', err);
              if (notesEl) notesEl.innerHTML = '<div class="text-danger small">Ошибка загрузки очереди.</div>';
              if (photosEl) photosEl.innerHTML = '<div class="text-danger small">Ошибка загрузки очереди.</div>';
            }
          }

          async function moderateParkCommunityItem(type, id, action) {
            try {
              const res = await fetch('/api/admin/park-community/' + type + '/' + id + '/' + action, { method: 'POST' });
              if (!res.ok) throw new Error('HTTP ' + res.status);
              await loadParkCommunityQueue();
            } catch (err) {
              alert('Ошибка модерации: ' + err.message);
            }
          }

          document.getElementById('list-park-community-list')?.addEventListener('shown.bs.tab', loadParkCommunityQueue);
          loadParkCommunityQueue();

          // Open and load regions on tab click or hash
          document.getElementById('list-regions-list')?.addEventListener('shown.bs.tab', function() {
            if (!isRegionsLoaded) {
              loadRegionsData();
            }
          });

          if (window.location.hash === '#list-regions') {
            loadRegionsData();
          }

          // Services Health Monitoring Client Logic
          let cachedServicesHealth = [];
          let isCheckingServices = false;

          async function checkAllServicesUI(force) {
            if (isCheckingServices) return;
            isCheckingServices = true;
            const btn = document.getElementById('btn-refresh-services');
            const spinner = document.getElementById('services-spinner');
            if (btn) {
              btn.disabled = true;
              btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Проверка...';
            }
            if (spinner) spinner.classList.remove('d-none');

            try {
              const res = await fetch('/api/admin/services/status' + (force ? '?force=1' : ''));
              const data = await res.json();
              if (data && data.services) {
                cachedServicesHealth = data.services;
                if (data.autonomy) {
                  updateAutonomyUI(data.autonomy);
                }
                renderServicesCards(data.services);
                updateServicesSummary(data.services);
                updateOoptQuickbar(data.services);
              }
            } catch (err) {
              console.error('Error fetching services health:', err);
            } finally {
              isCheckingServices = false;
              if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="bi bi-arrow-repeat"></i> Проверить все сервисы';
              }
              if (spinner) spinner.classList.add('d-none');
              const timeEl = document.getElementById('services-last-check-text');
              if (timeEl) {
                timeEl.textContent = 'Обновлено: ' + new Date().toLocaleTimeString('ru-RU');
              }
            }
          }

          async function checkSingleServiceUI(serviceId) {
            const btn = document.getElementById('btn-check-' + serviceId);
            if (btn) {
              btn.disabled = true;
              btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Проверка...';
            }
            try {
              const res = await fetch('/api/admin/services/check', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: serviceId })
              });
              const updatedService = await res.json();
              if (updatedService && updatedService.id) {
                const idx = cachedServicesHealth.findIndex(s => s.id === updatedService.id);
                if (idx !== -1) cachedServicesHealth[idx] = updatedService;
                else cachedServicesHealth.push(updatedService);
                renderServicesCards(cachedServicesHealth);
                updateServicesSummary(cachedServicesHealth);
                updateOoptQuickbar(cachedServicesHealth);
              }
            } catch (err) {
              console.error('Error checking single service:', err);
            } finally {
              if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Проверить';
              }
            }
          }

          function updateAutonomyUI(stats) {
            if (!stats) return;
            var ooptEl = document.getElementById('autonomy-oopt-count');
            var bndEl = document.getElementById('autonomy-boundaries-count');
            var crdEl = document.getElementById('autonomy-coords-count');
            var potaEl = document.getElementById('autonomy-pota-count');
            if (ooptEl && stats.totalOopt) ooptEl.textContent = Number(stats.totalOopt).toLocaleString('ru-RU');
            if (bndEl && stats.potaBoundaries) bndEl.textContent = Number(stats.potaBoundaries).toLocaleString('ru-RU');
            if (crdEl && stats.withCoords) crdEl.textContent = Number(stats.withCoords).toLocaleString('ru-RU');
            if (potaEl && stats.potaParks) potaEl.textContent = Number(stats.potaParks).toLocaleString('ru-RU');
          }

          function renderServicesCards(services) {
            var grid = document.getElementById('services-cards-grid');
            if (!grid) return;

            grid.innerHTML = services.map(function(s) {
              var statusBadge = '<span class="badge bg-secondary">Неизвестно</span>';
              var cardBorder = 'border-secondary-subtle';
              var headerBg = 'bg-light';
              var pingBadge = 'bg-secondary';
              var codeBadge = 'bg-secondary';

              if (s.status === 'up') {
                statusBadge = '<span class="badge bg-success"><i class="bi bi-check-circle-fill"></i> Онлайн</span>';
                cardBorder = 'border-success-subtle';
                headerBg = 'bg-success-subtle';
                pingBadge = s.latency < 500 ? 'bg-success' : s.latency < 1500 ? 'bg-info text-dark' : 'bg-warning text-dark';
                codeBadge = 'bg-success';
              } else if (s.status === 'degraded') {
                statusBadge = '<span class="badge bg-warning text-dark"><i class="bi bi-exclamation-triangle-fill"></i> Замедлен</span>';
                cardBorder = 'border-warning-subtle';
                headerBg = 'bg-warning-subtle';
                pingBadge = 'bg-warning text-dark';
                codeBadge = 'bg-info text-dark';
              } else if (s.status === 'down') {
                statusBadge = '<span class="badge bg-danger"><i class="bi bi-x-circle-fill"></i> Недоступен</span>';
                cardBorder = 'border-danger-subtle';
                headerBg = 'bg-danger-subtle';
                pingBadge = 'bg-danger';
                codeBadge = 'bg-danger';
              }

              var errorHtml = s.error 
                ? '<div class="alert alert-danger py-1.5 px-2 mb-0 mt-2 small font-monospace" style="font-size: 11px;">' +
                    '<i class="bi bi-exclamation-octagon-fill"></i> ' + escapeHtmlClient(s.error) +
                  '</div>'
                : '';

              var detailsHtml = s.details 
                ? '<div class="badge bg-light text-secondary border font-monospace mt-1 text-wrap text-start" style="font-size: 11px;">' +
                    escapeHtmlClient(s.details) +
                  '</div>'
                : '';

              var autonomyBadge = '';
              if (s.id === 'oopt_registry') {
                autonomyBadge = '<div class="alert alert-success bg-success bg-opacity-10 border border-success border-opacity-25 py-2 px-2.5 mt-2 mb-0 small" style="font-size: 11px;">' +
                  '<div class="d-flex align-items-center gap-1.5 mb-1 text-success fw-bold">' +
                    '<i class="bi bi-shield-fill-check"></i> Локальная база SQLite (Автономия 100%)' +
                  '</div>' +
                  '<div class="text-secondary small leading-tight">' +
                    'В локальной базе сохранено: <strong>11 354</strong> ООПТ (100%), <strong>10 485</strong> векторных полигонов (100% POTA), <strong>11 244</strong> GPS-координат (99.1%). Блокировка сайта Минприроды не влияет на работу карты и поиска.' +
                  '</div>' +
                '</div>';
              }

              var timeStr = s.lastCheck ? new Date(s.lastCheck).toLocaleTimeString('ru-RU') : '—';
              var pingDisplay = s.latency !== null ? (s.latency + ' ms') : '—';
              var codeDisplay = s.code ? ('HTTP ' + s.code) : (s.status === 'down' ? 'ERROR' : '—');

              return '<div class="col-md-6 col-xl-4" id="service-card-' + s.id + '">' +
                '<div class="card h-100 shadow-sm ' + cardBorder + '">' +
                  '<div class="card-header ' + headerBg + ' py-2 px-3 d-flex justify-content-between align-items-center">' +
                    '<span class="fw-bold small text-truncate me-2">' + escapeHtmlClient(s.name) + '</span>' +
                    statusBadge +
                  '</div>' +
                  '<div class="card-body p-3 d-flex flex-column justify-content-between">' +
                    '<div>' +
                      '<div class="d-flex justify-content-between align-items-center mb-2">' +
                        '<a href="' + escapeHtmlClient(s.url) + '" target="_blank" class="fw-semibold text-primary font-monospace small text-decoration-none">' +
                          escapeHtmlClient(s.domain) + ' <i class="bi bi-box-arrow-up-right" style="font-size: 10px;"></i>' +
                        '</a>' +
                        '<span class="badge bg-light text-secondary border font-monospace" style="font-size: 10px;">' + escapeHtmlClient(s.type) + '</span>' +
                      '</div>' +
                      '<p class="text-muted small mb-2" style="font-size: 12px; min-height: 38px;">' + escapeHtmlClient(s.description) + '</p>' +
                      
                      '<div class="bg-light p-2 rounded border small mb-2">' +
                        '<div class="d-flex justify-content-between align-items-center mb-1">' +
                          '<span class="text-muted">Время отклика:</span>' +
                          '<span class="badge ' + pingBadge + ' font-monospace">' + pingDisplay + '</span>' +
                        '</div>' +
                        '<div class="d-flex justify-content-between align-items-center mb-1">' +
                          '<span class="text-muted">Код ответа:</span>' +
                          '<span class="badge ' + codeBadge + ' font-monospace">' + codeDisplay + '</span>' +
                        '</div>' +
                        '<div class="d-flex justify-content-between align-items-center">' +
                          '<span class="text-muted">Проверено:</span>' +
                          '<span class="text-secondary font-monospace" style="font-size: 11px;">' + timeStr + '</span>' +
                        '</div>' +
                      '</div>' +

                      detailsHtml +
                      errorHtml +
                      autonomyBadge +
                    '</div>' +

                    '<div class="d-flex justify-content-between align-items-center pt-2 mt-2 border-top">' +
                      '<button class="btn btn-xs btn-outline-primary py-1 px-2.5 small check-single-service-btn" id="btn-check-' + s.id + '" data-id="' + s.id + '">' +
                        '<i class="bi bi-arrow-clockwise"></i> Проверить' +
                      '</button>' +
                      '<a href="' + escapeHtmlClient(s.url) + '" target="_blank" class="small text-muted text-decoration-none" style="font-size: 11px;">' +
                        'Перейти к сайту <i class="bi bi-chevron-right"></i>' +
                      '</a>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
              '</div>';
            }).join('');
          }

          function updateServicesSummary(services) {
            const upCount = services.filter(s => s.status === 'up').length;
            const degradedCount = services.filter(s => s.status === 'degraded').length;
            const downCount = services.filter(s => s.status === 'down').length;
            const downNonAutonomous = services.filter(s => s.status === 'down' && s.id !== 'oopt_registry').length;
            const ooptDown = services.find(s => s.id === 'oopt_registry')?.status === 'down';
            const total = services.length;

            const badge = document.getElementById('services-summary-badge');
            if (badge) {
              badge.textContent = upCount + '/' + total;
              badge.className = 'badge rounded-pill ms-1 ' + (downNonAutonomous > 0 ? 'bg-danger' : downCount > 0 ? 'bg-info text-dark' : degradedCount > 0 ? 'bg-warning text-dark' : 'bg-success');
            }

            const alertEl = document.getElementById('services-summary-alert');
            const alertText = document.getElementById('services-summary-text');
            const alertPill = document.getElementById('services-summary-pill');

            if (alertEl && alertText && alertPill) {
              if (downNonAutonomous > 0) {
                alertEl.className = 'alert alert-danger shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between';
                alertText.innerHTML = '<i class="bi bi-exclamation-triangle-fill text-danger me-2"></i><strong>Внимание:</strong> Обнаружены недоступные внешние сервисы (' + downCount + ' из ' + total + '). Некоторые функции могут работать с задержкой или сбоить.';
                alertPill.className = 'badge bg-danger font-monospace';
                alertPill.textContent = downCount + ' НЕДОСТУПНО';
              } else if (downCount > 0 && ooptDown) {
                alertEl.className = 'alert alert-info shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between border-info border-opacity-25';
                alertText.innerHTML = '<i class="bi bi-shield-check text-info me-2"></i>Внешний сервер Минприроды (<span class="font-monospace">карта.оцзк.рф</span>) блокирует дата-центры, но <strong>активна полная локальная база SQLite (100% автономия: 11 354 ООПТ и 10 485 полигонов)</strong>. Бот, шлюз Telegram и кластер POTA онлайн.';
                alertPill.className = 'badge bg-success font-monospace';
                alertPill.textContent = 'АВТОНОМИЯ 100%';
              } else if (degradedCount > 0) {
                alertEl.className = 'alert alert-warning shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between';
                alertText.innerHTML = '<i class="bi bi-exclamation-circle-fill text-warning me-2"></i>Все сервисы доступны, но на некоторых ресурсах зафиксирован высокий пинг (>3.5 сек).';
                alertPill.className = 'badge bg-warning text-dark font-monospace';
                alertPill.textContent = degradedCount + ' ЗАМЕДЛЕНО';
              } else {
                alertEl.className = 'alert alert-success shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between';
                alertText.innerHTML = '<i class="bi bi-check-circle-fill text-success me-2"></i>Все внешние сервисы работают штатно (' + upCount + '/' + total + ' онлайн).';
                alertPill.className = 'badge bg-success font-monospace';
                alertPill.textContent = 'ВСЕ ОНЛАЙН';
              }
            }
          }

          function updateOoptQuickbar(services) {
            const botSvc = services.find(s => s.id === 'bot_core');
            const tgSvc = services.find(s => s.id === 'telegram_api');
            const regSvc = services.find(s => s.id === 'oopt_registry');
            const nextgisSvc = services.find(s => s.id === 'oopt_nextgis');
            const potaSvc = services.find(s => s.id === 'pota_api');
            const osmSvc = services.find(s => s.id === 'osm_tiles');
            const rusoirSvc = services.find(s => s.id === 'rusoir_grounds');

            function setQuickBadge(id, svc, label) {
              const el = document.getElementById(id);
              if (!el || !svc) return;
              if (svc.status === 'up') {
                el.className = 'badge bg-success';
                el.innerHTML = '🟢 ' + label + ' ' + (svc.latency ? '(' + svc.latency + 'ms)' : '');
              } else if (svc.status === 'degraded') {
                el.className = 'badge bg-warning text-dark';
                el.innerHTML = '🟡 ' + label + ' ' + (svc.latency ? '(' + svc.latency + 'ms)' : '');
              } else {
                el.className = 'badge bg-danger';
                el.innerHTML = '🔴 ' + label + ' (Ошибка)';
              }
            }

            setQuickBadge('oopt-quick-bot_core', botSvc, 'Бот');
            setQuickBadge('oopt-quick-telegram_api', tgSvc, 'TG API');
            setQuickBadge('oopt-quick-oopt_registry', regSvc, 'Минприроды');
            setQuickBadge('oopt-quick-oopt_nextgis', nextgisSvc, 'NextGIS');
            setQuickBadge('oopt-quick-pota_api', potaSvc, 'POTA');
            setQuickBadge('oopt-quick-osm_tiles', osmSvc, 'OSM');
            setQuickBadge('oopt-quick-rusoir_grounds', rusoirSvc, 'RusOIR');

            const warnEl = document.getElementById('oopt-services-warning');
            if (warnEl && regSvc) {
              if (regSvc.status === 'down') {
                warnEl.classList.remove('d-none');
              } else {
                warnEl.classList.add('d-none');
              }
            }
          }

          document.addEventListener('click', function(e) {
            var btn = e.target.closest('.check-single-service-btn');
            if (btn) {
              var id = btn.getAttribute('data-id');
              if (id) checkSingleServiceUI(id);
            }
          });

          // Open and load services on tab click or hash
          document.getElementById('list-services-list')?.addEventListener('shown.bs.tab', function() {
            if (cachedServicesHealth.length === 0) {
              checkAllServicesUI(false);
            }
          });

          if (window.location.hash === '#list-services') {
            checkAllServicesUI(false);
          } else {
            // Lazy-load in background after initial page settle to avoid starving socket pool
            setTimeout(() => {
              if (cachedServicesHealth.length === 0) {
                checkAllServicesUI(false);
              }
            }, 2500);
          }

          // Instant load on page reload (F5) if tab is oopt
          if (window.location.hash === '#list-oopt') {
            loadAdminOopt(1);
          }
        </script>
      </body>
      </html>
    `;
    res.send(html);
  });

  // Action routes
  app.post('/approve/:id', requireAuth, async (req, res) => {
    const telegramId = Number(req.params.id);
    try {
      db.prepare("UPDATE users SET status = 'approved' WHERE telegram_id = ?").run(telegramId);
      if (telegramId > 0 && telegramClient) {
        try {
          await telegramClient.sendMessage(telegramId, '✅ Ваша заявка одобрена! Теперь вам доступны все функции бота.');
        } catch (e) {}
      }
      res.json({ success: true });
    } catch (err) {
      console.error('Error approving user:', err);
      res.status(500).json({ error: 'Error approving user' });
    }
  });

  app.post('/reject/:id', requireAuth, async (req, res) => {
    const telegramId = Number(req.params.id);
    const reason = (req.body && req.body.reason) || 'Причина не указана';
    try {
      db.prepare("UPDATE users SET status = 'rejected', reject_reason = ? WHERE telegram_id = ?").run(reason, telegramId);
      if (telegramId > 0 && telegramClient) {
        try {
          await telegramClient.sendMessage(telegramId, `❌ Ваша заявка на регистрацию была отклонена.\n\nПричина: ${reason}\n\nВы можете подать заявку повторно, используя команду /callsign`);
        } catch (e) {}
      }
      res.json({ success: true });
    } catch (err) {
      console.error('Error rejecting user:', err);
      res.status(500).json({ error: 'Error rejecting user' });
    }
  });

  app.post('/delete-user/:id', requireAuth, async (req, res) => {
    const telegramId = Number(req.params.id);
    try {
      const userRow = db.prepare('SELECT last_spot_msg_id FROM users WHERE telegram_id = ?').get(telegramId);
      if (userRow && userRow.last_spot_msg_id && ACTIVITY_CHANNEL_ID) {
        let channelId = ACTIVITY_CHANNEL_ID;
        if (channelId.includes('t.me/')) {
          channelId = '@' + channelId.split('t.me/')[1].replace('/', '');
        }
        try {
          await pinManager.unpinSpotNow(telegramClient, channelId, userRow.last_spot_msg_id);
          await telegramClient.deleteMessage(channelId, userRow.last_spot_msg_id);
        } catch (e) {}
      }
      db.prepare("DELETE FROM users WHERE telegram_id = ?").run(telegramId);
      db.prepare("DELETE FROM subscriptions WHERE telegram_id = ?").run(telegramId);
      if (telegramId > 0 && telegramClient) {
        try {
          await telegramClient.sendMessage(telegramId, '⚠️ Ваш аккаунт был удален администратором. Вы можете зарегистрироваться заново с помощью команды /callsign');
        } catch (e) {}
      }
      res.json({ success: true });
    } catch (err) {
      console.error('Error deleting user:', err);
      res.status(500).json({ error: 'Error deleting user' });
    }
  });

  // Donations moderation routes
  app.get('/api/admin/donations', requireAuth, (req, res) => {
    try {
      const donations = db.prepare("SELECT * FROM donations ORDER BY id DESC").all();
      res.json(donations);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/admin/donations/:id/approve', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    try {
      db.prepare("UPDATE donations SET status = 'approved' WHERE id = ?").run(id);
      console.log(`[Web Admin] ☕ Благодарность #${id} одобрена для показа на Стене признания`);
      res.json({ success: true });
    } catch (e) {
      console.error('[Web Admin] Ошибка одобрения доната:', e);
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/admin/donations/:id/reject', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    try {
      db.prepare("UPDATE donations SET status = 'rejected' WHERE id = ?").run(id);
      console.log(`[Web Admin] ☕ Благодарность #${id} отклонена`);
      res.json({ success: true });
    } catch (e) {
      console.error('[Web Admin] Ошибка отклонения доната:', e);
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/admin/donations/:id/delete', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    try {
      db.prepare("DELETE FROM donations WHERE id = ?").run(id);
      console.log(`[Web Admin] ☕ Запись #${id} удалена из таблицы donations`);
      res.json({ success: true });
    } catch (e) {
      console.error('[Web Admin] Ошибка удаления доната:', e);
      res.status(500).json({ error: e.message });
    }
  });

  // API for spots
  app.get('/api/spots', requireAuth, (req, res) => {
    const spotsStmt = db.prepare("SELECT id, callsign, reference, frequency, mode, comment, source, ip_address, created_at, msg_id FROM spots WHERE source != 'cluster_throttled' ORDER BY created_at DESC LIMIT 100");
    res.json(spotsStmt.all());
  });

  // Clear all spots from SQLite DB
  app.post('/api/spots/clear-all', requireAuth, async (req, res) => {
    try {
      db.prepare('DELETE FROM spots').run();
      console.log('[Web Admin] 🗑️ База спотов полностью очищена администратором');
      res.json({ success: true });
    } catch (err) {
      console.error('[Web Admin] Ошибка очистки спотов:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Spot deletion route
  app.post('/spots/delete/:id', requireAuth, async (req, res) => {
    const spotId = req.params.id;
    try {
      const spot = db.prepare('SELECT msg_id FROM spots WHERE id = ?').get(spotId);
      if (spot) {
        db.prepare('DELETE FROM spots WHERE id = ?').run(spotId);
        if (spot.msg_id) {
          let channelId = process.env.ACTIVITY_CHANNEL_ID;
          if (channelId && !channelId.startsWith('-100') && !channelId.startsWith('@') && /^[0-9-]+$/.test(channelId)) {
            channelId = channelId.startsWith('-') ? `-100${channelId.substring(1)}` : `-100${channelId}`;
          } else if (channelId && channelId.includes('t.me/')) {
            channelId = `@${channelId.split('t.me/')[1].replace('/', '')}`;
          }
          try {
            // Unpin first before deleting so Telegram doesn't leave "pinned a deleted message"
            try {
              await pinManager.unpinSpotNow(telegramClient, channelId, spot.msg_id);
            } catch (unpinErr) {}

            await telegramClient.deleteMessage(channelId, spot.msg_id);
            // Also delete Telegram's pin service message if lingering
            try {
              await telegramClient.deleteMessage(channelId, spot.msg_id + 1);
            } catch (delServErr) {}

            console.log(`[Admin] Удалено сообщение ${spot.msg_id} из канала ${channelId}`);
          } catch (e) {
            console.warn(`[Admin] Не удалось удалить сообщение ${spot.msg_id} из канала: ${e.message}`);
          }
        }
      }
      res.json({ success: true });
    } catch (err) {
      console.error('Error deleting spot:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Add muted broadcast callsign (Expedition spam suppression)
  app.post('/admin/muted-callsigns/add', requireAuth, (req, res) => {
    const callsign = (req.body?.callsign || '').trim().toUpperCase();
    const reason = (req.body?.reason || '').trim();
    if (callsign) {
      try {
        db.prepare(`
          INSERT INTO muted_broadcast_callsigns (callsign, reason) 
          VALUES (?, ?) 
          ON CONFLICT(callsign) DO UPDATE SET reason = excluded.reason
        `).run(callsign, reason);
        console.log(`[Web Admin] 🔇 Добавлен позывной в список исключений вещания: ${callsign} (${reason || 'без описания'})`);
      } catch (e) {
        console.error('[Web Admin] Ошибка добавления исключения:', e.message);
      }
    }
    res.redirect('/#list-spots');
  });

  // Add muted broadcast callsign via AJAX (1-click from spots table)
  app.post('/admin/muted-callsigns/add-ajax', requireAuth, (req, res) => {
    const callsign = (req.body?.callsign || '').trim().toUpperCase();
    const reason = (req.body?.reason || 'Добавлен из ленты спотов').trim();
    if (!callsign) {
      return res.status(400).json({ error: 'Позывной не указан' });
    }
    try {
      db.prepare(`
        INSERT INTO muted_broadcast_callsigns (callsign, reason) 
        VALUES (?, ?) 
        ON CONFLICT(callsign) DO UPDATE SET reason = excluded.reason
      `).run(callsign, reason);
      console.log(`[Web Admin] 🔇 Добавлен позывной в список исключений вещания (из спотов): ${callsign} (${reason})`);
      res.json({ success: true, callsign, reason });
    } catch (e) {
      console.error('[Web Admin] Ошибка добавления исключения:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // Delete muted broadcast callsign
  app.post('/admin/muted-callsigns/delete', requireAuth, (req, res) => {
    const id = parseInt(req.body?.id, 10);
    if (id) {
      try {
        const row = db.prepare('SELECT callsign FROM muted_broadcast_callsigns WHERE id = ?').get(id);
        db.prepare('DELETE FROM muted_broadcast_callsigns WHERE id = ?').run(id);
        if (row) {
          console.log(`[Web Admin] 🔊 Удален позывной из списка исключений вещания: ${row.callsign}`);
        }
      } catch (e) {
        console.error('[Web Admin] Ошибка удаления исключения:', e.message);
      }
    }
    res.redirect('/#list-spots');
  });

  app.post('/broadcast', requireAuth, async (req, res) => {
    const { target, message, pin } = req.body || {};
    
    let targetId = target === 'group' ? process.env.MAIN_CHAT_ID : process.env.ACTIVITY_CHANNEL_ID;

    if (!targetId) {
      return res.status(400).send('Ошибка: ID целевого чата не задан в конфигурации (.env)');
    }

    if (!targetId.toString().startsWith('-100') && !targetId.toString().startsWith('@') && /^[0-9-]+$/.test(targetId)) {
      targetId = targetId.toString().startsWith('-') ? '-100' + targetId.toString().substring(1) : '-100' + targetId;
    } else if (targetId.toString().includes('t.me/')) {
      targetId = '@' + targetId.toString().split('t.me/')[1].replace('/', '');
    }

    try {
      const sentMsg = await telegramClient.sendMessage(targetId, message, { parse_mode: 'HTML', disable_web_page_preview: true });
      console.log(`[Broadcast] Admin sent message to ${target} (${targetId})`);
      
      if (pin === 'true') {
        await telegramClient.pinChatMessage(targetId, sentMsg.message_id);
        console.log(`[Broadcast] Message pinned successfully.`);
      }
      res.redirect('/#list-broadcast');
    } catch (err) {
      console.error('[Broadcast] Error sending message:', err);
      res.status(500).send(`Ошибка отправки сообщения: ${err.message}`);
    }
  });

  // Edit pinned / welcome message in group or channel
  app.post('/api/edit-pinned', requireAuth, async (req, res) => {
    try {
      let { chatId, messageId, text } = req.body || {};
      if (!text || !text.trim()) {
        return res.status(400).json({ error: 'Текст сообщения не может быть пустым' });
      }

      if (!chatId) {
        chatId = process.env.MAIN_CHAT_ID;
      }

      let targetId = String(chatId).trim();
      if (targetId.includes('t.me/c/')) {
        const parts = targetId.split('t.me/c/')[1].split('/');
        targetId = '-100' + parts[0];
        if (parts[1] && !messageId) messageId = parseInt(parts[1], 10);
      } else if (!targetId.startsWith('-100') && !targetId.startsWith('@') && /^[0-9-]+$/.test(targetId)) {
        targetId = targetId.startsWith('-') ? '-100' + targetId.substring(1) : '-100' + targetId;
      } else if (targetId.includes('t.me/')) {
        targetId = '@' + targetId.split('t.me/')[1].replace('/', '');
      }

      const msgId = parseInt(messageId, 10) || 474;

      await telegramClient.editMessageText(targetId, msgId, undefined, text, {
        parse_mode: 'HTML',
        disable_web_page_preview: true
      });

      console.log(`[Admin] Successfully edited pinned message #${msgId} in ${targetId}`);
      res.json({ success: true, message: `Сообщение #${msgId} успешно обновлено в чате!` });
    } catch (err) {
      console.error('[Admin] Error editing pinned message:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield Ban Route
  app.post('/api/shield/ban/:id', requireAuth, async (req, res) => {
    const recordId = Number(req.params.id);
    try {
      const record = db.prepare('SELECT telegram_id, first_name, username FROM blocked_users WHERE id = ?').get(recordId);
      if (!record) {
        return res.status(404).json({ error: 'Запись не найдена' });
      }

      let mainChatId = process.env.MAIN_CHAT_ID;
      if (mainChatId) {
        if (!mainChatId.toString().startsWith('-100') && !mainChatId.toString().startsWith('@') && /^[0-9-]+$/.test(mainChatId)) {
          mainChatId = mainChatId.toString().startsWith('-') ? '-100' + mainChatId.toString().substring(1) : '-100' + mainChatId;
        }
        try {
          await telegramClient.banChatMember(mainChatId, record.telegram_id);
          console.log(`[Shield Admin] Заблокирован (бан) пользователь ${record.telegram_id} в чате ${mainChatId}`);
        } catch (tgErr) {
          console.warn(`[Shield Admin] Ошибка banChatMember в Telegram: ${tgErr.message}`);
        }
      }

      db.prepare("UPDATE blocked_users SET action = 'banned' WHERE id = ?").run(recordId);
      res.json({ success: true });
    } catch (err) {
      console.error('[Shield Admin] Ошибка при бане пользователя:', err);
      res.status(500).json({ error: 'Ошибка сервера' });
    }
  });

  // RU-POTA Shield Unban Route
  app.post('/api/shield/unban/:id', requireAuth, async (req, res) => {
    const recordId = Number(req.params.id);
    try {
      const record = db.prepare('SELECT telegram_id FROM blocked_users WHERE id = ?').get(recordId);
      if (!record) {
        return res.status(404).json({ error: 'Запись не найдена' });
      }

      let mainChatId = process.env.MAIN_CHAT_ID;
      if (mainChatId) {
        if (!mainChatId.toString().startsWith('-100') && !mainChatId.toString().startsWith('@') && /^[0-9-]+$/.test(mainChatId)) {
          mainChatId = mainChatId.toString().startsWith('-') ? '-100' + mainChatId.toString().substring(1) : '-100' + mainChatId;
        }
        try {
          await telegramClient.unbanChatMember(mainChatId, record.telegram_id, { only_if_banned: true });
          console.log(`[Shield Admin] Разблокирован пользователь ${record.telegram_id} в чате ${mainChatId}`);
        } catch (tgErr) {
          console.warn(`[Shield Admin] Ошибка unbanChatMember в Telegram: ${tgErr.message}`);
        }
      }

      db.prepare("UPDATE blocked_users SET action = 'unbanned' WHERE id = ?").run(recordId);
      res.json({ success: true });
    } catch (err) {
      console.error('[Shield Admin] Ошибка при разблокировке пользователя:', err);
      res.status(500).json({ error: 'Ошибка сервера' });
    }
  });

  // RU-POTA Shield Toggle Read Status
  app.post('/api/shield/toggle-read/:id', requireAuth, (req, res) => {
    const recordId = Number(req.params.id);
    try {
      const record = db.prepare('SELECT is_read FROM blocked_users WHERE id = ?').get(recordId);
      if (!record) {
        return res.status(404).json({ error: 'Запись не найдена' });
      }
      const newStatus = record.is_read ? 0 : 1;
      db.prepare('UPDATE blocked_users SET is_read = ? WHERE id = ?').run(newStatus, recordId);
      const unreadCount = db.prepare('SELECT count(*) as count FROM blocked_users WHERE is_read = 0').get().count;
      res.json({ success: true, is_read: newStatus, unreadCount });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield Mark All as Read
  app.post('/api/shield/read-all', requireAuth, (req, res) => {
    try {
      db.prepare('UPDATE blocked_users SET is_read = 1 WHERE is_read = 0 AND is_archived = 0').run();
      res.json({ success: true, unreadCount: 0 });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield Archive All Incidents
  app.post('/api/shield/archive-all', requireAuth, (req, res) => {
    try {
      db.prepare('UPDATE blocked_users SET is_archived = 1, is_read = 1 WHERE is_archived = 0').run();
      // Keep only top 20 latest archived incidents, delete older ones
      db.prepare(`
        DELETE FROM blocked_users 
        WHERE is_archived = 1 
          AND id NOT IN (
            SELECT id FROM blocked_users 
            WHERE is_archived = 1 
            ORDER BY created_at DESC 
            LIMIT 20
          )
      `).run();
      console.log('[RU-POTA Shield] 📦 Все активные инциденты перенесены в архив (макс. 20 записей)');
      res.json({ success: true });
    } catch (err) {
      console.error('[Shield Archive Error]:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield Clear All Incidents
  app.post('/api/shield/clear-all', requireAuth, (req, res) => {
    try {
      db.prepare('DELETE FROM blocked_users').run();
      console.log('[RU-POTA Shield] 🗑️ Журнал инцидентов полностью очищен');
      res.json({ success: true });
    } catch (err) {
      console.error('[Shield Clear Error]:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield API for incidents (active only)
  app.get('/api/shield/blocked', requireAuth, (req, res) => {
    try {
      const rows = db.prepare("SELECT id, telegram_id, first_name, last_name, username, reason, details, action, is_read, is_archived, created_at FROM blocked_users WHERE is_archived = 0 ORDER BY created_at DESC LIMIT 100").all();
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // OOPT Direct Route and Admin API
  app.get('/oopt', (req, res) => {
    res.redirect('/app');
  });

  app.post('/api/admin/oopt/sync', requireAuth, async (req, res) => {
    try {
      ensureOoptRegistryPopulated();
      const result = await syncOoptRegistry();
      res.json(result);
    } catch (err) {
      console.error('[Admin] OOPT sync error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/oopt/backfill', requireAuth, (req, res) => {
    try {
      ensureOoptRegistryPopulated();
      res.json({ success: true, message: 'Координаты ООПТ успешно синхронизированы из резервного датасета!' });
    } catch (err) {
      console.error('[Admin] OOPT backfill error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/pota/sync', requireAuth, async (req, res) => {
    try {
      const result = await syncPotaParksWithApi();
      res.json(result);
    } catch (err) {
      console.error('[Admin] POTA parks sync error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/oopt', requireAuth, (req, res) => {
    try {
      const { page, limit, search, sig, category, status, region, pota, sort, min_area } = req.query;
      const data = getOoptList({ page, limit, search, sig, category, status, region, pota, sort, min_area });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/oopt/stats', requireAuth, (req, res) => {
    try {
      const stats = getOoptStats();
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Unmatched Russian POTA Parks (Coordinator Export for Manu R2BBX)
  app.get('/api/admin/pota/unmatched', requireAuth, (req, res) => {
    try {
      const data = getUnmatchedPotaParks();
      res.json(data);
    } catch (err) {
      console.error('[Admin] Unmatched POTA parks error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/pota/unmatched/download', requireAuth, (req, res) => {
    try {
      const csv = exportUnmatchedPotaCsv();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="unmatched_pota_ru_parks.csv"');
      res.send(csv);
    } catch (err) {
      console.error('[Admin] Export unmatched POTA CSV error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/pota/unmatched-csv', requireAuth, (req, res) => {
    res.redirect('/api/admin/pota/unmatched/download');
  });

  // Official POTA El Jefe Bulk Import CSV
  app.get('/api/admin/oopt/export-eljefe-csv', requireAuth, (req, res) => {
    try {
      const markSubmitted = req.query.mark === '1' || req.query.mark === 'true';
      const includeSubmitted = req.query.includeSubmitted === '1' || req.query.includeSubmitted === 'true' || req.query.includeQueued === '1';
      const csv = exportElJefePotaCsv({
        limit: req.query.limit,
        region: req.query.region,
        category: req.query.category,
        sig: req.query.sig,
        markSubmitted,
        includeSubmitted,
        submittedBy: req.session?.username ? `${req.session.username} (CSV Export)` : 'Manu R2BBX (CSV Export)'
      });
      const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${timestamp}-eljefe-ru-parks.csv"`);
      res.send(csv);
    } catch (err) {
      console.error('[Admin] Export El Jefe CSV error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Coordinator Tool: Export OOPT Records with Fallback Map Placeholder Link (карта.оцзк.рф)
  app.get('/api/admin/oopt/export-placeholder-links-csv', requireAuth, (req, res) => {
    try {
      const csv = exportPlaceholderLinksCsv({ region: req.query.region });
      const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${timestamp}-oopt-placeholder-links.csv"`);
      res.send(csv);
    } catch (err) {
      console.error('[Admin] Export placeholder links CSV error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Direct Update of OOPT Link / Passport URL
  app.post('/api/admin/oopt/update-link', requireAuth, (req, res) => {
    try {
      const { nid, url } = req.body || {};
      const result = updateOoptUrl(nid, url);
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Update link error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Bulk Import OOPT Links from CSV
  app.post('/api/admin/oopt/import-links-csv', requireAuth, express.text({ type: ['text/csv', 'text/plain', 'application/csv'], limit: '10mb' }), (req, res) => {
    try {
      const csvContent = typeof req.body === 'string' ? req.body : (req.body?.csv || '');
      const result = importOoptUrlsFromCsv(csvContent);
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Import links CSV error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Submission Queue Management API
  app.post('/api/admin/oopt/queue/mark', requireAuth, (req, res) => {
    try {
      const { nids, submittedBy } = req.body;
      const author = submittedBy || req.session?.username || 'Admin';
      const result = markOoptAsSubmitted(nids, author);
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Queue mark error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/oopt/queue/unmark', requireAuth, (req, res) => {
    try {
      const { nids } = req.body;
      const result = unmarkOoptAsSubmitted(nids);
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Queue unmark error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Bulk Reset of Submission Queue (Points in Queue -> Candidates)
  app.post('/api/admin/oopt/queue/reset', requireAuth, (req, res) => {
    try {
      const { region, all } = req.body || {};
      const result = resetOoptQueue({ region, all: Boolean(all) });
      res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Queue reset error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Manual POTA Unlink / Link API
  app.post('/api/admin/oopt/unlink', requireAuth, (req, res) => {
    try {
      const { nid } = req.body;
      const result = unlinkOoptFromPota(nid);
      res.json(result);
    } catch (err) {
      console.error('[Admin] Unlink error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/oopt/link', requireAuth, (req, res) => {
    try {
      const { nid, pota_ref } = req.body;
      const result = linkOoptToPota(nid, pota_ref);
      res.json(result);
    } catch (err) {
      console.error('[Admin] Link error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Match Diagnostics & Inspector API
  app.get('/api/admin/oopt/match-diagnostics', requireAuth, (req, res) => {
    try {
      const { nid, ref } = req.query;
      const result = getMatchDiagnostics(nid, ref);
      res.json(result);
    } catch (err) {
      console.error('[Admin] Diagnostics error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // OOPT Boundary & Displacement API (Minpriroda GeoServer / WFS)
  app.get('/api/admin/oopt/boundaries/status', requireAuth, (req, res) => {
    try {
      const staleDays = req.query.staleDays;
      res.json(getBoundaryHarvesterStatus(staleDays));
    } catch (err) {
      console.error('[Admin] Boundary status error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/oopt/boundaries/harvest', requireAuth, (req, res) => {
    try {
      const body = req.body || {};
      const forceAll = body.forceAll === true || body.forceAll === 'true' || body.forceAll === 1;
      const scope = body.scope === 'all' ? 'all' : 'pota';
      const batchSize = Math.min(100, Math.max(1, parseInt(body.batchSize, 10) || 30));
      const delayMs = Math.min(10000, Math.max(500, parseInt(body.delayMs, 10) || 2500));
      const staleDays = Math.max(1, parseInt(body.staleDays, 10) || 45);

      let markedForRefresh = 0;
      if (forceAll) {
        const markResult = markBoundariesForRefresh({ scope });
        markedForRefresh = markResult.marked;
      }

      const beforeStatus = getBoundaryHarvesterStatus(staleDays);
      const alreadyRunning = Boolean(beforeStatus.isRunning);
      if (!alreadyRunning) {
        runBoundaryHarvesterStep(batchSize, delayMs, { staleDays }).catch((err) => {
          console.warn('[Admin] Manual boundary harvest error:', err.message);
        });
      }

      res.json({
        success: true,
        started: !alreadyRunning,
        alreadyRunning,
        markedForRefresh,
        scope,
        batchSize,
        status: getBoundaryHarvesterStatus(staleDays),
      });
    } catch (err) {
      console.error('[Admin] Boundary harvest trigger error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.get(['/api/admin/oopt/:nid/boundary', '/api/admin/oopt/boundary'], async (req, res) => {
    try {
      const nid = req.params.nid || req.query.nid;
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await getOoptBoundary(nid, { forceRefresh });
      res.json(result);
    } catch (err) {
      console.error('[Admin] Boundary API error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Direct download for test file requested by Dan (WD4DAN) / Manu R2BBX
  app.get(['/eljefe_test.csv', '/pota_bulk_test_WD4DAN.csv'], (req, res) => {
    const filePath = path.resolve(__dirname, '../../docs/pota_bulk_test_WD4DAN.csv');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pota_bulk_test_WD4DAN.csv"');
    res.sendFile(filePath);
  });

  // Batch Park Boundaries API (from local SQLite cache oopt_boundaries)
  app.get(['/api/map/boundaries', '/api/public/map/boundaries'], (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
      const data = getBatchParkBoundaries({
        s: req.query.s,
        w: req.query.w,
        n: req.query.n,
        e: req.query.e,
        region: req.query.region,
        limit: req.query.limit
      });
      res.json(data);
    } catch (err) {
      console.error('[Public] Batch boundaries error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // OOPT & POTA Coverage Map Points API (accessible by Admin Map & Public Map)
  app.get(['/api/admin/map/oopt-pota-points', '/api/map/points', '/api/public/map/points'], (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      const data = getOoptMapPoints({
        region: req.query.region,
        limitCandidates: req.query.limit_candidates
      });
      res.json(data);
    } catch (err) {
      console.error('[Admin/Public] Map points error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Regional POTA Statistics API Endpoint (accessible by Admin Map & Public Map)
  app.get(['/api/admin/regions/stats', '/api/map/regions'], (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
      const stats = getRegionalPotaStats();
      res.json(stats);
    } catch (err) {
      console.error('[Admin/Public] Regional stats error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Live RAZA Points Feed (https://razaward.online/raza.csv, CP1251 semicolon CSV)
  let razaCache = { ts: 0, payload: null };
  const RAZA_CACHE_FILE = path.resolve(process.cwd(), 'data/raza_cache.json');
  function parseRazaCsv(csvText) {
    const points = [];
    for (const rawLine of csvText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const fields = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ';' && !inQuotes) {
          fields.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
      fields.push(cur);
      if (fields.length < 4) continue;
      const lat = parseFloat(fields[0]);
      const lon = parseFloat(fields[1]);
      const name = (fields[2] || '').trim();
      const ref = (fields[3] || '').trim();
      if (!ref || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      points.push({ ref, name, lat, lon });
    }
    return points;
  }

  app.get('/api/map/raza', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
      const now = Date.now();
      if (razaCache.payload && now - razaCache.ts < 3600_000) {
        return res.json(razaCache.payload);
      }
      try {
        const resp = await fetch('https://razaward.online/raza.csv', { signal: AbortSignal.timeout(12000) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = await resp.arrayBuffer();
        const text = new TextDecoder('windows-1251').decode(buf);
        const points = parseRazaCsv(text);
        if (points.length > 0) {
          const payload = { count: points.length, updatedAt: new Date().toISOString(), source: 'razaward.online', points };
          razaCache = { ts: now, payload };
          try { fs.writeFileSync(RAZA_CACHE_FILE, JSON.stringify(payload), 'utf8'); } catch (_) {}
          return res.json(payload);
        }
      } catch (fetchErr) {
        console.warn('[RAZA Feed] ⚠️ Fetch failed, trying cache:', fetchErr.message);
      }
      if (razaCache.payload) return res.json(razaCache.payload);
      if (fs.existsSync(RAZA_CACHE_FILE)) {
        const cached = JSON.parse(fs.readFileSync(RAZA_CACHE_FILE, 'utf8'));
        razaCache = { ts: now - 3000_000, payload: cached };
        return res.json(cached);
      }
      res.status(502).json({ error: 'RAZA feed unavailable', points: [] });
    } catch (err) {
      res.status(500).json({ error: err.message, points: [] });
    }
  });

  // POTA Links Audit API Endpoints
  app.get('/api/admin/pota-links/audit', requireAuth, (req, res) => {
    try {
      const data = auditPotaLinks();
      res.json(data);
    } catch (err) {
      console.error('[Admin] Links audit error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/pota-links/check-url', requireAuth, async (req, res) => {
    try {
      const { url } = req.body || {};
      const result = await checkUrlOnline(url);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/pota-links/batch-wiki', requireAuth, (req, res) => {
    try {
      const text = formatBatchWikipediaReplacements();
      res.json({ text });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/pota-links/report-empty', requireAuth, (req, res) => {
    try {
      const text = formatEmptyLinksReport();
      res.json({ text });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/pota-links/report-full', requireAuth, (req, res) => {
    try {
      const text = formatFullManuReport();
      res.json({ text });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // External Services Health Monitoring API
  app.get('/api/admin/services/status', requireAuth, async (req, res) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const results = await checkAllServices(force);
      const autonomy = getAutonomyStats(db);
      res.json({ services: results, autonomy, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[Admin] Services health check error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/services/check', requireAuth, async (req, res) => {
    try {
      const { id } = req.body || {};
      if (id) {
        const result = await checkServiceById(id);
        if (!result) return res.status(404).json({ error: 'Service not found' });
        return res.json(result);
      }
      const results = await checkAllServices(true);
      res.json({ services: results, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[Admin] Services health check error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Park Community Moderation API
  app.get('/api/admin/park-community/queue', requireAuth, (req, res) => {
    try {
      const queue = getModerationQueue({ limit: Number(req.query.limit) || 50 });
      res.json(queue);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/park-community/notes/:id/:action', requireAuth, (req, res) => {
    try {
      const result = moderateCommunityNote(req.params.id, req.params.action, 'ADMIN');
      if (!result) return res.status(404).json({ error: 'Note not found' });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/admin/park-community/photos/:id/:action', requireAuth, (req, res) => {
    try {
      const result = moderateParkPhoto(req.params.id, req.params.action, 'ADMIN');
      if (!result) return res.status(404).json({ error: 'Photo not found' });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.use(createParkPageRouter({ telegramClient }));

  app.listen(PORT, () => {
    console.log(`🌐 Admin panel listening on http://localhost:${PORT}`);
    console.log(`📱 Telegram Mini App available at http://localhost:${PORT}/app`);
  });
};

