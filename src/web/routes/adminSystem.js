import express from 'express';
import { createRequire } from 'module';
import db from '../../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { pinManager } from '../../services/pinManager.js';
import { checkAllServices, checkServiceById } from '../../services/serviceHealth.js';
import { auditPotaLinks } from '../../services/potaAuditService.js';
import { getModerationQueue } from '../../services/parkCommunityService.js';
import { renderAdminDashboardHtml } from '../views/adminDashboardView.js';
import { renderAdminTabPartial } from '../views/adminTabsView.js';

const require = createRequire(import.meta.url);
const { version: APP_VERSION } = require('../../../package.json');

let summaryCache = { ts: 0, auditStats: null };
const SUMMARY_TTL_MS = 60_000;

function getCachedAuditStats(force = false) {
  const now = Date.now();
  if (!force && summaryCache.auditStats && (now - summaryCache.ts < SUMMARY_TTL_MS)) {
    return summaryCache.auditStats;
  }
  let stats = { wikipedia: 0, empty: 0, insecure_http: 0 };
  try {
    const audit = auditPotaLinks();
    if (audit && audit.stats) stats = audit.stats;
  } catch (e) {}
  summaryCache = { ts: now, auditStats: stats };
  return stats;
}

export function createAdminSystemRouter({ telegramClient = null, logBuffer = [], getAutonomyStats = null } = {}) {
  const router = express.Router();

  // Admin Dashboard (/admin)
  router.get('/admin', requireAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    // 1. Users
    const allUsers = db.prepare("SELECT telegram_id, callsign, status, email, auth_type, first_name, last_name, username, avatar_url, created_at FROM users ORDER BY created_at DESC").all();
    const pending = allUsers.filter(u => u.status === 'pending');
    const approved = allUsers.filter(u => u.status === 'approved');
    const rejected = allUsers.filter(u => u.status === 'rejected');

    // 2. Spots & Muted Broadcast Callsigns
    const latestSpots = db.prepare("SELECT id, callsign, reference, frequency, mode, comment, source, ip_address, created_at, msg_id FROM spots WHERE source != 'cluster_throttled' ORDER BY created_at DESC LIMIT 100").all();

    let dbMuted = [];
    try {
      dbMuted = db.prepare('SELECT id, callsign, reason, created_at FROM muted_broadcast_callsigns ORDER BY id DESC').all();
    } catch (e) {}
    const envMuted = (process.env.IGNORED_BROADCAST_CALLSIGNS !== undefined ? process.env.IGNORED_BROADCAST_CALLSIGNS : 'RI1FJZ')
      .split(',').map(c => c.trim().toUpperCase()).filter(Boolean);

    // 3. RU-POTA Shield Blocked Users & Incidents
    const latestBlocked = db.prepare("SELECT id, telegram_id, first_name, last_name, username, reason, details, action, is_read, is_archived, created_at FROM blocked_users WHERE is_archived = 0 ORDER BY created_at DESC LIMIT 100").all();
    const archivedBlocked = db.prepare("SELECT id, telegram_id, first_name, last_name, username, reason, details, action, is_read, is_archived, created_at FROM blocked_users WHERE is_archived = 1 ORDER BY created_at DESC LIMIT 20").all();
    const totalBlocked = db.prepare("SELECT count(*) as count FROM blocked_users").get().count;
    const unreadBlockedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE is_read = 0 AND is_archived = 0").get().count;
    const bannedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE action = 'banned' AND is_archived = 0").get().count;
    const kickedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE action = 'kicked' AND is_archived = 0").get().count;
    const warnedCount = db.prepare("SELECT count(*) as count FROM blocked_users WHERE action = 'warned' AND is_archived = 0").get().count;

    // 4. Use cached audit stats if warm (never block initial /admin render; refreshed via /api/admin/summary)
    const auditStats = summaryCache.auditStats || { wikipedia: 0, empty: 0, insecure_http: 0 };

    // 5. Donations & Wall of Appreciation stats
    let allDonations = [];
    try {
      allDonations = db.prepare("SELECT * FROM donations ORDER BY id DESC").all();
    } catch (e) {}
    const pendingDonationsCount = allDonations.filter(d => d.status === 'pending').length;
    const approvedDonationsCount = allDonations.filter(d => d.status === 'approved').length;
    const totalDonationsSum = allDonations
      .filter(d => d.status === 'approved')
      .reduce((sum, d) => sum + (d.amount || 0), 0);

    return res.send(renderAdminDashboardHtml({
      pending,
      approved,
      rejected,
      latestSpots,
      dbMuted,
      envMuted,
      latestBlocked,
      archivedBlocked,
      totalBlocked,
      unreadBlockedCount,
      bannedCount,
      kickedCount,
      warnedCount,
      auditStats,
      allDonations,
      pendingDonationsCount,
      approvedDonationsCount,
      totalDonationsSum,
      appVersion: APP_VERSION,
    }));
  });

  // Cached lightweight summary for sidebar badges (links audit + park community pending)
  router.get('/api/admin/summary', requireAuth, (req, res) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const auditStats = getCachedAuditStats(force);
      let parkCommunityPending = 0;
      try {
        const q = getModerationQueue({ limit: 50 });
        parkCommunityPending = (Array.isArray(q?.notes) ? q.notes.length : 0) + (Array.isArray(q?.photos) ? q.photos.length : 0);
      } catch (e) {}
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.json({ auditStats, parkCommunityPending });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // Lazy-loaded heavy admin tab partials
  router.get('/api/admin/tab/:tabName', requireAuth, (req, res) => {
    const tabName = String(req.params.tabName || '').trim();
    const auditStats = tabName === 'links' ? getCachedAuditStats(false) : { wikipedia: 0, empty: 0, insecure_http: 0 };
    const autonomyStats = tabName === 'services' && typeof getAutonomyStats === 'function'
      ? getAutonomyStats(db)
      : {};

    const html = renderAdminTabPartial(tabName, { auditStats, autonomyStats });
    if (!html) {
      return res.status(404).send('Tab not found');
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.type('html').send(html);
  });

  // API for live console logs
  router.get('/api/logs', requireAuth, (req, res) => {
    return res.json(logBuffer);
  });

  // API for spots
  router.get('/api/spots', requireAuth, (req, res) => {
    const spotsStmt = db.prepare("SELECT id, callsign, reference, frequency, mode, comment, source, ip_address, created_at, msg_id FROM spots WHERE source != 'cluster_throttled' ORDER BY created_at DESC LIMIT 100");
    return res.json(spotsStmt.all());
  });

  // Clear all spots from SQLite DB
  router.post('/api/spots/clear-all', requireAuth, async (req, res) => {
    try {
      db.prepare('DELETE FROM spots').run();
      console.log('[Web Admin] 🗑️ База спотов полностью очищена администратором');
      return res.json({ success: true });
    } catch (err) {
      console.error('[Web Admin] Ошибка очистки спотов:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Spot deletion route
  router.post('/spots/delete/:id', requireAuth, async (req, res) => {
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
            try {
              await pinManager.unpinSpotNow(telegramClient, channelId, spot.msg_id);
            } catch (unpinErr) {}

            await telegramClient.deleteMessage(channelId, spot.msg_id);
            try {
              await telegramClient.deleteMessage(channelId, spot.msg_id + 1);
            } catch (delServErr) {}

            console.log(`[Admin] Удалено сообщение ${spot.msg_id} из канала ${channelId}`);
          } catch (e) {
            console.warn(`[Admin] Не удалось удалить сообщение ${spot.msg_id} из канала: ${e.message}`);
          }
        }
      }
      return res.json({ success: true });
    } catch (err) {
      console.error('Error deleting spot:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Add muted broadcast callsign
  router.post('/admin/muted-callsigns/add', requireAuth, (req, res) => {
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
    return res.redirect('/admin#list-spots');
  });

  // Add muted broadcast callsign via AJAX
  router.post('/admin/muted-callsigns/add-ajax', requireAuth, (req, res) => {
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
      return res.json({ success: true, callsign, reason });
    } catch (e) {
      console.error('[Web Admin] Ошибка добавления исключения:', e.message);
      return res.status(500).json({ error: e.message });
    }
  });

  // Delete muted broadcast callsign
  router.post('/admin/muted-callsigns/delete', requireAuth, (req, res) => {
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
    return res.redirect('/admin#list-spots');
  });

  // Broadcast message to group or channel
  router.post('/broadcast', requireAuth, async (req, res) => {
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
        console.log('[Broadcast] Message pinned successfully.');
      }
      return res.redirect('/admin#list-broadcast');
    } catch (err) {
      console.error('[Broadcast] Error sending message:', err);
      return res.status(500).send(`Ошибка отправки сообщения: ${err.message}`);
    }
  });

  // Edit pinned / welcome message in group or channel
  router.post('/api/edit-pinned', requireAuth, async (req, res) => {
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
      return res.json({ success: true, message: `Сообщение #${msgId} успешно обновлено в чате!` });
    } catch (err) {
      console.error('[Admin] Error editing pinned message:', err.message);
      return res.status(500).json({ error: err.message });
    }
  });

  // External Services Health Monitoring API
  router.get('/api/admin/services/status', requireAuth, async (req, res) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const results = await checkAllServices(force);
      const autonomy = typeof getAutonomyStats === 'function' ? getAutonomyStats(db) : null;
      return res.json({ services: results, autonomy, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[Admin] Services health check error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/services/check', requireAuth, async (req, res) => {
    try {
      const { id } = req.body || {};
      if (id) {
        const result = await checkServiceById(id);
        if (!result) return res.status(404).json({ error: 'Service not found' });
        return res.json(result);
      }
      const results = await checkAllServices(true);
      return res.json({ services: results, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[Admin] Services health check error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
}
