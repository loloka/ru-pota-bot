import express from 'express';
import db from '../../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { pinManager } from '../../services/pinManager.js';
import {
  getModerationQueue,
  getAdminCommunityItems,
  moderateCommunityNote,
  moderateParkPhoto,
  resolveModeratorLabel,
} from '../../services/parkCommunityService.js';

export function createAdminUsersRouter({ telegramClient = null } = {}) {
  const router = express.Router();
  const userCache = new Map();

  router.get('/api/user-info/:id', requireAuth, async (req, res) => {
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
      return res.json(info);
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
      return res.json(fallbackInfo);
    }
  });

  // User moderation actions
  router.post('/approve/:id', requireAuth, async (req, res) => {
    const telegramId = Number(req.params.id);
    try {
      db.prepare("UPDATE users SET status = 'approved' WHERE telegram_id = ?").run(telegramId);
      if (telegramId > 0 && telegramClient) {
        try {
          await telegramClient.sendMessage(telegramId, '✅ Ваша заявка одобрена! Теперь вам доступны все функции бота.');
        } catch (e) {}
      }
      return res.json({ success: true });
    } catch (err) {
      console.error('Error approving user:', err);
      return res.status(500).json({ error: 'Error approving user' });
    }
  });

  router.post('/reject/:id', requireAuth, async (req, res) => {
    const telegramId = Number(req.params.id);
    const reason = (req.body && req.body.reason) || 'Причина не указана';
    try {
      db.prepare("UPDATE users SET status = 'rejected', reject_reason = ? WHERE telegram_id = ?").run(reason, telegramId);
      if (telegramId > 0 && telegramClient) {
        try {
          await telegramClient.sendMessage(telegramId, `❌ Ваша заявка на регистрацию была отклонена.\n\nПричина: ${reason}\n\nВы можете подать заявку повторно, используя команду /callsign`);
        } catch (e) {}
      }
      return res.json({ success: true });
    } catch (err) {
      console.error('Error rejecting user:', err);
      return res.status(500).json({ error: 'Error rejecting user' });
    }
  });

  router.post('/delete-user/:id', requireAuth, async (req, res) => {
    const telegramId = Number(req.params.id);
    try {
      const userRow = db.prepare('SELECT last_spot_msg_id FROM users WHERE telegram_id = ?').get(telegramId);
      const activityChannelId = process.env.ACTIVITY_CHANNEL_ID;
      if (userRow && userRow.last_spot_msg_id && activityChannelId) {
        let channelId = activityChannelId;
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
      return res.json({ success: true });
    } catch (err) {
      console.error('Error deleting user:', err);
      return res.status(500).json({ error: 'Error deleting user' });
    }
  });

  // Donations moderation routes
  router.get('/api/admin/donations', requireAuth, (req, res) => {
    try {
      const donations = db.prepare("SELECT * FROM donations ORDER BY id DESC").all();
      return res.json(donations);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });

  router.post('/api/admin/donations/:id/approve', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    try {
      db.prepare("UPDATE donations SET status = 'approved' WHERE id = ?").run(id);
      console.log(`[Web Admin] ☕ Благодарность #${id} одобрена для показа на Стене признания`);
      return res.json({ success: true });
    } catch (e) {
      console.error('[Web Admin] Ошибка одобрения доната:', e);
      return res.status(500).json({ error: e.message });
    }
  });

  router.post('/api/admin/donations/:id/reject', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    try {
      db.prepare("UPDATE donations SET status = 'rejected' WHERE id = ?").run(id);
      console.log(`[Web Admin] ☕ Благодарность #${id} отклонена`);
      return res.json({ success: true });
    } catch (e) {
      console.error('[Web Admin] Ошибка отклонения доната:', e);
      return res.status(500).json({ error: e.message });
    }
  });

  router.post('/api/admin/donations/:id/delete', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    try {
      db.prepare("DELETE FROM donations WHERE id = ?").run(id);
      console.log(`[Web Admin] ☕ Запись #${id} удалена из таблицы donations`);
      return res.json({ success: true });
    } catch (e) {
      console.error('[Web Admin] Ошибка удаления доната:', e);
      return res.status(500).json({ error: e.message });
    }
  });

  // Park Community Moderation & Archive API
  router.get('/api/admin/park-community/queue', requireAuth, (req, res) => {
    try {
      const status = String(req.query.status || 'pending').trim().toLowerCase();
      const search = String(req.query.q || '').trim();
      const limit = Number(req.query.limit) || 80;
      const data = getAdminCommunityItems({ status, search, limit });
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/park-community/notes/:id/:action', requireAuth, (req, res) => {
    try {
      const moderatorLabel = resolveModeratorLabel({ telegramId: process.env.ADMIN_ID });
      const result = moderateCommunityNote(req.params.id, req.params.action, moderatorLabel);
      if (!result) return res.status(404).json({ error: 'Note not found' });
      return res.json({ ok: true, result });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/api/admin/park-community/photos/:id/:action', requireAuth, (req, res) => {
    try {
      const moderatorLabel = resolveModeratorLabel({ telegramId: process.env.ADMIN_ID });
      const result = moderateParkPhoto(req.params.id, req.params.action, moderatorLabel);
      if (!result) return res.status(404).json({ error: 'Photo not found' });
      return res.json({ ok: true, result });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  return router;
}
