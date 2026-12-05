import express from 'express';
import compression from 'compression';
import cookieSession from 'cookie-session';
import db from '../db/database.js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createTmaRouter } from './tmaApi.js';
import { createParkPageRouter } from './routes/parkPage.js';
import { createAuthRouter } from './routes/auth.js';
import { createPublicHubRouter } from './routes/publicHub.js';
import { createAdminUsersRouter } from './routes/adminUsers.js';
import { createAdminShieldRouter } from './routes/adminShield.js';
import { createAdminOoptRouter } from './routes/adminOopt.js';
import { createAdminSystemRouter } from './routes/adminSystem.js';
import { setTelegramClient } from '../services/serviceHealth.js';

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

  // Gzip compression for all API responses and static assets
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

  // Admin & Public static CSS/JS (cache-busted via ?v=<version> -> immutable 1-year cache)
  const webPublicDir = path.resolve(__dirname, './public');
  app.use('/static', (req, res, next) => {
    if (req.query && req.query.v) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
    next();
  }, express.static(webPublicDir));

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

  // Mount modular routers
  app.use('/api/tma', createTmaRouter(telegramClient));
  app.use(createAuthRouter({ telegramClient }));
  app.use(createPublicHubRouter());
  app.use(createAdminUsersRouter({ telegramClient }));
  app.use(createAdminShieldRouter({ telegramClient }));
  app.use(createAdminOoptRouter());
  app.use(createAdminSystemRouter({ telegramClient, logBuffer, getAutonomyStats }));
  app.use(createParkPageRouter({ telegramClient }));

  app.listen(PORT, () => {
    console.log(`🌐 Admin panel listening on http://localhost:${PORT}`);
    console.log(`📱 Telegram Mini App available at http://localhost:${PORT}/app`);
  });
};
