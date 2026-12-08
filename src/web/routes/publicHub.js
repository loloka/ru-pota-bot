import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../../db/database.js';
import { getPotaParksStats } from '../tmaApi.js';
import { renderPublicMapHtml } from '../publicMap.js';
import { renderDonateHtml } from '../donatePage.js';
import { renderContactsHtml } from '../contactsPage.js';
import { renderHubHtml } from '../hubPage.js';
import { renderPlaceholderHtml } from '../placeholderPage.js';
import { renderMeHtml } from '../mePage.js';
import { getUserCommunityNotes } from '../../services/parkCommunityService.js';
import { resolveWebRequestAuth, sanitizeRedirectPath } from '../../services/webAuthService.js';
import { NEW_REGIONS_BORDERS } from '../../webapp/src/data/newRegionsBorders.js';
import { NEW_RDA_DISTRICTS } from '../../webapp/src/data/newRdaDistricts.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getSessionViewer(req) {
  const user = req.session && req.session.telegramUser ? req.session.telegramUser : null;
  const isAuthed = Boolean(user || (req.session && req.session.authed));
  const isAdmin = Boolean(
    req.session && (req.session.isAdmin || (user && String(user.id) === String(process.env.ADMIN_ID)) || req.session.authed)
  );
  return { user, isAuthed, isAdmin };
}

export function createPublicHubRouter() {
  const router = express.Router();
  const docsDir = path.resolve(__dirname, '../../../docs');

  // Public RU-POTA Handbook & Quick Guide (HTML & PDF)
  router.get(['/guide', '/memo', '/pamyatka', '/guide.html', '/memo.html', '/pamyatka.html', '/pamjatka'], (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(docsDir, 'RU-POTA_Quick_Guide.html'));
  });

  router.get(['/guide.pdf', '/memo.pdf', '/pamyatka.pdf', '/RU-POTA_Quick_Guide.pdf', '/pamjatka.pdf'], (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="RU-POTA_Quick_Guide.pdf"');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(docsDir, 'RU-POTA_Quick_Guide.pdf'));
  });

  // Central RU-POTA Hub Portal (rupota.ru/)
  router.get('/', (req, res) => {
    const hasMapParams = Boolean(
      req.query.ref || req.query.lat || req.query.lng || req.query.lon || req.query.zoom || req.query.oopt
    );
    if (hasMapParams) {
      const qs = new URLSearchParams(req.query).toString();
      return res.redirect(302, `/map${qs ? '?' + qs : ''}`);
    }

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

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

    const { user, isAuthed, isAdmin } = getSessionViewer(req);
    return res.send(renderHubHtml({ user, isAuthed, isAdmin, stats }));
  });

  // Dedicated Public Interactive Map Route
  router.get('/map', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const { user, isAuthed, isAdmin } = getSessionViewer(req);
    return res.send(renderPublicMapHtml({ isAuthed, isAdmin, user }));
  });

  // Live Spots Section (/spots) -> redirect to Mini App Cluster tab
  router.get('/spots', (req, res) => {
    return res.redirect(302, '/app/?tab=cluster');
  });

  // Activation Schedule Section (/schedule)
  router.get('/schedule', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const { user, isAuthed, isAdmin } = getSessionViewer(req);
    return res.send(renderPlaceholderHtml({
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

  // Reference Parks Registry Section (/parks)
  router.get('/parks', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const { user, isAuthed, isAdmin } = getSessionViewer(req);
    return res.send(renderPlaceholderHtml({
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

  // Community Chat Link (/chat)
  router.get('/chat', (req, res) => {
    return res.redirect(302, 'https://t.me/POTA_RU');
  });

  // OOPT Direct Route
  router.get('/oopt', (req, res) => {
    return res.redirect('/app');
  });

  // User Account & Unified Login (/me)
  router.get('/me', (req, res) => {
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
    let myNotes = [];
    if (isAuthed && user?.id) {
      try {
        myNotes = getUserCommunityNotes(user.id, { limit: 100 });
      } catch (err) {
        console.warn('[MePage] Failed to load user park notes:', err.message);
      }
    }
    return res.send(renderMeHtml({
      user,
      isAuthed,
      isAdmin,
      myNotes,
      redirectPath,
      errorMessage: errorMessages[errorCode] || errorCode,
      successMessage: successMessages[successCode] || '',
    }));
  });

  // Dedicated Support & Donate Page
  router.get('/donate', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    let approvedDonations = [];
    try {
      approvedDonations = db.prepare("SELECT * FROM donations WHERE status = 'approved' ORDER BY id DESC").all();
    } catch (e) {
      console.warn('[Web Donate] Error fetching approved donations:', e.message);
    }
    const { user, isAuthed, isAdmin } = getSessionViewer(req);
    return res.send(renderDonateHtml({ isAuthed, isAdmin, user, approvedDonations }));
  });

  // Public submission endpoint for donations & messages to Wall of Appreciation
  router.post('/api/donate/submit', (req, res) => {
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

      db.prepare(`
        INSERT INTO donations (name, callsign, role, amount, tier_title, message, is_anonymous, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
      `).run(cleanName, cleanCallsign, cleanRole, cleanAmount, cleanTier, cleanMessage, isAnon);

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
  router.get('/contacts', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const { user, isAuthed, isAdmin } = getSessionViewer(req);
    return res.send(renderContactsHtml({ isAuthed, isAdmin, user }));
  });

  // New RDA Overlay Layer Data Endpoint (Borders + Centroid Badges)
  router.get('/api/map/new-rda', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.json({ borders: NEW_REGIONS_BORDERS, districts: NEW_RDA_DISTRICTS });
  });

  return router;
}
