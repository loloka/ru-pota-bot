import express from 'express';
import db from '../../db/database.js';
import { requireAuth } from '../middleware/auth.js';

export function createAdminShieldRouter({ telegramClient = null } = {}) {
  const router = express.Router();

  // RU-POTA Shield Ban Route
  router.post('/api/shield/ban/:id', requireAuth, async (req, res) => {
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
      return res.json({ success: true });
    } catch (err) {
      console.error('[Shield Admin] Ошибка при бане пользователя:', err);
      return res.status(500).json({ error: 'Ошибка сервера' });
    }
  });

  // RU-POTA Shield Unban Route
  router.post('/api/shield/unban/:id', requireAuth, async (req, res) => {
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
      return res.json({ success: true });
    } catch (err) {
      console.error('[Shield Admin] Ошибка при разблокировке пользователя:', err);
      return res.status(500).json({ error: 'Ошибка сервера' });
    }
  });

  // RU-POTA Shield Toggle Read Status
  router.post('/api/shield/toggle-read/:id', requireAuth, (req, res) => {
    const recordId = Number(req.params.id);
    try {
      const record = db.prepare('SELECT is_read FROM blocked_users WHERE id = ?').get(recordId);
      if (!record) {
        return res.status(404).json({ error: 'Запись не найдена' });
      }
      const newStatus = record.is_read ? 0 : 1;
      db.prepare('UPDATE blocked_users SET is_read = ? WHERE id = ?').run(newStatus, recordId);
      const unreadCount = db.prepare('SELECT count(*) as count FROM blocked_users WHERE is_read = 0').get().count;
      return res.json({ success: true, is_read: newStatus, unreadCount });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield Mark All as Read
  router.post('/api/shield/read-all', requireAuth, (req, res) => {
    try {
      db.prepare('UPDATE blocked_users SET is_read = 1 WHERE is_read = 0 AND is_archived = 0').run();
      return res.json({ success: true, unreadCount: 0 });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield Archive All Incidents
  router.post('/api/shield/archive-all', requireAuth, (req, res) => {
    try {
      db.prepare('UPDATE blocked_users SET is_archived = 1, is_read = 1 WHERE is_archived = 0').run();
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
      return res.json({ success: true });
    } catch (err) {
      console.error('[Shield Archive Error]:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield Clear All Incidents
  router.post('/api/shield/clear-all', requireAuth, (req, res) => {
    try {
      db.prepare('DELETE FROM blocked_users').run();
      console.log('[RU-POTA Shield] 🗑️ Журнал инцидентов полностью очищен');
      return res.json({ success: true });
    } catch (err) {
      console.error('[Shield Clear Error]:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // RU-POTA Shield API for incidents (active only)
  router.get('/api/shield/blocked', requireAuth, (req, res) => {
    try {
      const rows = db.prepare("SELECT id, telegram_id, first_name, last_name, username, reason, details, action, is_read, is_archived, created_at FROM blocked_users WHERE is_archived = 0 ORDER BY created_at DESC LIMIT 100").all();
      return res.json(rows);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
}
