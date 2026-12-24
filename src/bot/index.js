import { Telegraf, Scenes, session } from 'telegraf';
import dotenv from 'dotenv';
import { SocksProxyAgent } from 'socks-proxy-agent';
import pkgHttpsProxyAgent from 'https-proxy-agent';
const HttpsProxyAgent = pkgHttpsProxyAgent.HttpsProxyAgent || pkgHttpsProxyAgent;
import https from 'https';
import db from '../db/database.js';
import { moderateCommunityNote, moderateParkPhoto, resolveModeratorLabel } from '../services/parkCommunityService.js';


// Import middlewares
import { chatFilter, requireRegistration, deleteSystemMessages } from './middlewares/chatFilter.js';
import { rateLimit } from './middlewares/rateLimit.js';
import { 
  shieldMessageGuard, 
  handleNewChatMembers, 
  handleShieldVerify, 
  handleLeftChatMember 
} from './middlewares/antiSpam.js';

// Import command handlers
import { callsignHandler } from './commands/callsign.js';
import { statsHandler } from './commands/stats.js';
import { subHandler, getSubsKeyboard, getDeleteSubsKeyboard } from './commands/sub.js';
import { banHandler, muteHandler, kickHandler } from './commands/mod.js';
import { onairHandler, onairActionHandler } from './commands/onair.js';
import { handlePlansCommand, handlePlansCallback } from './commands/plans.js';
import { regionsHandler } from './commands/regions.js';
import { loginHandler } from './commands/login.js';

// Import scenes
import { spotWizard } from './scenes/spotWizard.js';
import { callsignWizard } from './scenes/callsignWizard.js';
import { parkWizard } from './scenes/parkWizard.js';
import { editSpotWizard } from './scenes/editSpotWizard.js';
import { subWizard } from './scenes/subWizard.js';
import { statsWizard } from './scenes/statsWizard.js';

import { startClusterWorker, extractRdaCode, forwardSpotToRdaChannel } from '../services/clusterWorker.js';
import { buildSpotTimeLine } from '../services/spotTime.js';
import { resolveRdaForPark } from '../services/rdaService.js';
import { locationService } from '../services/locationService.js';
import { startScheduleWorker } from '../services/scheduleWorker.js';
import { pinManager, isChannelChat } from '../services/pinManager.js';
import { syncPotaParksWithApi, ensureOoptRegistryPopulated, startBackgroundBoundaryHarvester, syncOoptRegistryIfStale } from '../services/ooptService.js';

// Import admin server
import { startAdminServer } from '../web/admin.js';
import { WELCOME_PINNED_POST } from './texts/welcomePost.js';
import { getMainMenu, getBaseCallsign } from './utils.js';

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config(); // fallback to cwd


const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error('FATAL: BOT_TOKEN is not defined in environment variables.');
  process.exit(1);
}

const telegrafOptions = {};

// 1. HTTP Proxy via apiRoot (Cloudflare Worker)
if (process.env.TG_API_ROOT) {
  console.log(`\x1b[35m[Proxy]\x1b[0m 🌐 Использование Telegram API Root (Cloudflare Worker): ${process.env.TG_API_ROOT}`);
  telegrafOptions.telegram = { 
    apiRoot: process.env.TG_API_ROOT,
    agent: new https.Agent({ keepAlive: true }) // Reuse TCP connection to bypass provider SYN throttling!
  };
} 
// 2. HTTP / HTTPS / SOCKS5 Proxy (v2rayA / Xray / VLESS / Tor / Shadowsocks)
else if (process.env.TG_PROXY) {
  let proxyUrl = process.env.TG_PROXY.trim();
  // Normalize localhost to 127.0.0.1 to prevent IPv6 (::1) connection drops on Node.js 18+
  proxyUrl = proxyUrl.replace('://localhost:', '://127.0.0.1:').replace('@localhost:', '@127.0.0.1:');

  const maskedProxy = proxyUrl.replace(/:([^@/]+)@/, ':****@');

  if (proxyUrl.startsWith('http://') || proxyUrl.startsWith('https://')) {
    console.log(`\x1b[35m[Proxy]\x1b[0m 🛡️ Использование HTTP-прокси: ${maskedProxy}`);
    telegrafOptions.telegram = { 
      agent: new HttpsProxyAgent(proxyUrl) 
    };
  } else {
    // Automatically upgrade socks5:// or socks:// to socks5h:// for remote DNS resolution on the proxy
    if (proxyUrl.startsWith('socks5://')) {
      proxyUrl = 'socks5h://' + proxyUrl.substring(9);
    } else if (proxyUrl.startsWith('socks://')) {
      proxyUrl = 'socks5h://' + proxyUrl.substring(8);
    }
    console.log(`\x1b[35m[Proxy]\x1b[0m 🛡️ Использование SOCKS5-прокси (remote DNS): ${maskedProxy}`);

    telegrafOptions.telegram = { 
      agent: new SocksProxyAgent(proxyUrl) 
    };
  }
} else {
  console.log(`\x1b[35m[Proxy]\x1b[0m ⚡ Прямое подключение к Telegram API (без прокси)`);
}

const bot = new Telegraf(BOT_TOKEN, telegrafOptions);

// Intercept Telegram callApi for resilience:
// 1. Cap getUpdates timeout to 20s ONLY if using Cloudflare Worker (TG_API_ROOT) to avoid 30s connection kills
// 2. Mark network/socket errors as 'FetchError' so Telegraf's polling loop retries instead of crashing
const originalCallApi = bot.telegram.callApi.bind(bot.telegram);
bot.telegram.callApi = async function (method, payload = {}, options) {
  if (method === 'getUpdates' && payload && typeof payload === 'object') {
    if (process.env.TG_API_ROOT && (!payload.timeout || payload.timeout > 25)) {
      payload.timeout = 20;
    }
  }

  try {
    return await originalCallApi(method, payload, options);
  } catch (error) {
    if (method === 'getUpdates' && error) {
      const isNetworkError = 
        error.name === 'TypeError' ||
        error.code === 'ECONNRESET' ||
        error.code === 'ETIMEDOUT' ||
        error.code === 'ECONNREFUSED' ||
        error.code === 'EAI_AGAIN' ||
        error.code === 'ENOTFOUND' ||
        (error.message && (
          error.message.includes('fetch failed') ||
          error.message.includes('socket hang up') ||
          error.message.includes('client network socket disconnected')
        ));

      if (isNetworkError) {
        error.name = 'FetchError'; // Let Telegraf internal polling loop retry gracefully!
      }
    }
    throw error;
  }
};

// Global middlewares BEFORE scenes
bot.use(chatFilter);
bot.use(deleteSystemMessages);
bot.use(shieldMessageGuard);

// Sync user profile info (name, username) with SQLite
bot.use((ctx, next) => {
  if (ctx.from && ctx.from.id) {
    const userId = ctx.from.id;
    const fn = ctx.from.first_name || null;
    const ln = ctx.from.last_name || null;
    const un = ctx.from.username || null;
    try {
      db.prepare(`
        UPDATE users 
        SET first_name = COALESCE(?, first_name),
            last_name = COALESCE(?, last_name),
            username = COALESCE(?, username)
        WHERE telegram_id = ?
      `).run(fn, ln, un, userId);
    } catch (e) {}
  }
  return next();
});

bot.use(requireRegistration);

// Configure scenes and sessions
const stage = new Scenes.Stage([spotWizard, callsignWizard, parkWizard, editSpotWizard, subWizard, statsWizard]);

const MAIN_MENU_BUTTONS = [
  '📡 Управление спотами',
  '📊 Моя статистика',
  '🏞 Инфо по парку',
  '🔍 Поиск позывного',
  '🔔 Мои подписки',
  '📻 Кто в эфире',
  '❓ Справка',
  '📝 Регистрация'
];

// Global scene escape handlers:
// If a user in ANY scene enters /cancel or "отмена", safely exit the scene and restore main menu
stage.command('cancel', async (ctx) => {
  await ctx.scene.leave();
  return ctx.reply('🚫 Действие отменено.', { reply_markup: getMainMenu(ctx) });
});

stage.hears(/^(отмена|отменить|cancel|\/cancel)$/i, async (ctx) => {
  await ctx.scene.leave();
  return ctx.reply('🚫 Действие отменено.', { reply_markup: getMainMenu(ctx) });
});

// If user clicks a main menu button while inside ANY scene, safely exit the scene and execute button handler
stage.hears(MAIN_MENU_BUTTONS, async (ctx, next) => {
  await ctx.scene.leave();
  return next();
});

stage.command('start', async (ctx, next) => {
  await ctx.scene.leave();
  return next();
});

bot.use(session());
bot.use(rateLimit({ window: 5000, limit: 4 }));

// RU-POTA Shield interactive captcha verification
bot.action(/^shield_verify:(\d+)$/, handleShieldVerify);
bot.action(/^park_(note|photo)_(appr|rej):(\d+)$/, async (ctx) => {
  if (String(ctx.from?.id) !== String(process.env.ADMIN_ID)) {
    return ctx.answerCbQuery('Только администратор');
  }
  const kind = ctx.match[1];
  const action = ctx.match[2] === 'appr' ? 'approve' : 'reject';
  const id = parseInt(ctx.match[3], 10);
  const moderatorLabel = resolveModeratorLabel({ telegramUser: ctx.from, telegramId: ctx.from?.id });
  try {
    const result = kind === 'note'
      ? moderateCommunityNote(id, action, moderatorLabel, { onlyIfPending: true })
      : moderateParkPhoto(id, action, moderatorLabel, { onlyIfPending: true });
    if (!result) {
      return ctx.answerCbQuery('Запись не найдена или была удалена');
    }
    const oldText = ctx.callbackQuery.message?.text || '';
    if (result.alreadyModerated) {
      const stText = result.item.status === 'approved' ? 'уже одобрена' : 'уже отклонена';
      const byPart = result.item.moderated_by ? ` (${result.item.moderated_by})` : '';
      await ctx.answerCbQuery(`Заявка ${stText}${byPart}!`, { show_alert: true });
      await ctx.editMessageText(`${oldText}\n\nℹ️ Заявка ${stText}${byPart}.`, { reply_markup: undefined });
      return;
    }
    const label = action === 'approve' ? '✅ Одобрено' : '❌ Отклонено';
    await ctx.answerCbQuery(`${label} (${moderatorLabel})`);
    await ctx.editMessageText(`${oldText}\n\n${label} (${moderatorLabel}).`, { reply_markup: undefined });
  } catch (err) {
    await ctx.answerCbQuery(`Ошибка: ${err.message}`);
  }
});
bot.action(/^admin_appr:(-?\d+)$/, async (ctx) => {
  if (ctx.from.id.toString() !== process.env.ADMIN_ID) return;
  const targetId = parseInt(ctx.match[1], 10);
  
  try {
    const db = (await import('../db/database.js')).default;
    const user = db.prepare('SELECT callsign, status FROM users WHERE telegram_id = ?').get(targetId);
    if (!user) return ctx.answerCbQuery('Пользователь не найден!');

    if (user.status !== 'pending') {
      await ctx.editMessageText(
        ctx.callbackQuery.message.text + `\n\nℹ️ <b>Уже обработано (статус: ${user.status})</b>`,
        { parse_mode: 'HTML', reply_markup: undefined }
      );
      return ctx.answerCbQuery('Заявка уже была обработана ранее!');
    }

    db.prepare('UPDATE users SET status = ? WHERE telegram_id = ?').run('approved', targetId);
    
    // Record web notification
    try {
      db.prepare(`
        INSERT INTO user_notifications (user_id, type, title, message)
        VALUES (?, 'system', 'Позывной одобрен ✅', 'Администратор подтвердил ваш позывной. Теперь вам доступна публикация спотов в эфир!')
      `).run(targetId);
    } catch (_) {}

    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n✅ <b>ОДОБРЕНО</b>`,
      { parse_mode: 'HTML', reply_markup: undefined }
    );
    
    if (targetId > 0) {
      try {
        await ctx.telegram.sendMessage(
          targetId,
          `🎉 Ваш аккаунт подтвержден. Спасибо что вы с нами :)\nТеперь у вас есть возможность отправлять споты в наш канал и кластер POTA!\n\nНажмите /start чтобы обновить меню.`,
          { parse_mode: 'HTML' }
        );
      } catch (tgErr) {
        console.warn('[Admin Appr] Could not send TG message to user:', tgErr.message);
      }
    }
    await ctx.answerCbQuery('Заявка успешно одобрена!');
  } catch (e) {
    console.error(e);
    await ctx.answerCbQuery('Ошибка', { show_alert: true });
  }
});

bot.action(/^admin_rej:(-?\d+)$/, async (ctx) => {
  if (ctx.from.id.toString() !== process.env.ADMIN_ID) return;
  const targetId = parseInt(ctx.match[1], 10);
  
  try {
    const db = (await import('../db/database.js')).default;
    const user = db.prepare('SELECT callsign, status FROM users WHERE telegram_id = ?').get(targetId);
    if (!user) return ctx.answerCbQuery('Пользователь не найден!');

    if (user.status !== 'pending') {
      await ctx.editMessageText(
        ctx.callbackQuery.message.text + `\n\nℹ️ <b>Уже обработано (статус: ${user.status})</b>`,
        { parse_mode: 'HTML', reply_markup: undefined }
      );
      return ctx.answerCbQuery('Заявка уже была обработана ранее!');
    }

    db.prepare('UPDATE users SET status = ?, reject_reason = ? WHERE telegram_id = ?').run('rejected', 'Отклонено администратором', targetId);
    
    // Record web notification
    try {
      db.prepare(`
        INSERT INTO user_notifications (user_id, type, title, message)
        VALUES (?, 'system', 'Заявка отклонена ❌', 'Заявка на позывной была отклонена администратором.')
      `).run(targetId);
    } catch (_) {}

    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n❌ <b>ОТКЛОНЕНО</b>`,
      { parse_mode: 'HTML', reply_markup: undefined }
    );
    
    if (targetId > 0) {
      try {
        await ctx.telegram.sendMessage(
          targetId,
          `❌ Ваша заявка (позывной ${user.callsign}) была отклонена.\n\n<b>Причина:</b> Отклонено администратором\n\nВы можете подать повторную заявку используя команду /callsign`,
          { parse_mode: 'HTML' }
        );
      } catch (tgErr) {
        console.warn('[Admin Rej] Could not send TG message to user:', tgErr.message);
      }
    }
    await ctx.answerCbQuery('Заявка отклонена');
  } catch (e) {
    console.error(e);
    await ctx.answerCbQuery('Ошибка', { show_alert: true });
  }
});

bot.use(stage.middleware());

// Debug & Console user activity logger
bot.use((ctx, next) => {
  if (ctx.message?.text) {
    const fromUser = ctx.from?.username ? `@${ctx.from.username}` : (ctx.from?.first_name || ctx.from?.id);
    const chatType = ctx.chat?.type === 'private' ? 'ЛС' : `Чат (${ctx.chat?.title || ctx.chat?.id})`;
    console.log(`\x1b[36m[User Msg]\x1b[0m \x1b[33m${fromUser}\x1b[0m [${chatType}]: \x1b[1m${ctx.message.text}\x1b[0m`);
  } else if (ctx.callbackQuery?.data) {
    const fromUser = ctx.from?.username ? `@${ctx.from.username}` : (ctx.from?.first_name || ctx.from?.id);
    console.log(`\x1b[35m[Inline Action]\x1b[0m \x1b[33m${fromUser}\x1b[0m: клик \x1b[1m${ctx.callbackQuery.data}\x1b[0m`);
  }
  return next();
});

import { startHandler } from './commands/start.js';
// Start command
bot.start(startHandler);

// Interactive actions
bot.action('start_callsign', (ctx) => ctx.scene.enter('CALLSIGN_WIZARD'));
bot.action('sub_add_callsign', (ctx) => ctx.scene.enter('SUB_WIZARD', { subType: 'callsign' }));
bot.action('sub_add_park', (ctx) => ctx.scene.enter('SUB_WIZARD', { subType: 'park' }));

bot.action('sub_delete_menu', async (ctx) => {
  await ctx.answerCbQuery();
  const { text, reply_markup } = getDeleteSubsKeyboard(ctx.from.id);
  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup });
});

bot.action('sub_action_back', async (ctx) => {
  await ctx.answerCbQuery();
  const { text, reply_markup } = getSubsKeyboard(ctx.from.id);
  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup });
});

bot.action('sub_toggle_alerts', async (ctx) => {
  const userId = ctx.from.id;
  const userRecord = db.prepare('SELECT notifications_enabled FROM users WHERE telegram_id = ?').get(userId);
  const current = userRecord ? Boolean(userRecord.notifications_enabled ?? 1) : true;
  const next = current ? 0 : 1;
  db.prepare('UPDATE users SET notifications_enabled = ? WHERE telegram_id = ?').run(next, userId);

  await ctx.answerCbQuery(next === 1 ? '🔔 Оповещения в ЛС включены' : '🔕 Оповещения в ЛС отключены');
  const { text, reply_markup } = getSubsKeyboard(userId);
  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup });
});


bot.action(/^delete_msg(?::(\d+))?$/, async (ctx) => {
  const allowedUserId = ctx.match[1] ? parseInt(ctx.match[1], 10) : null;
  const clickerId = ctx.from?.id;
  const adminId = parseInt(process.env.ADMIN_ID, 10);
  
  let isChatAdmin = false;
  if (ctx.chat?.type !== 'private') {
    try {
      const member = await ctx.getChatMember(clickerId);
      isChatAdmin = ['creator', 'administrator'].includes(member.status);
    } catch (e) {}
  }

  if (!allowedUserId || clickerId === allowedUserId || clickerId === adminId || isChatAdmin) {
    try {
      await ctx.deleteMessage();
    } catch (e) {}
  } else {
    try {
      await ctx.answerCbQuery('⛔ Только автор запроса (или администратор) может удалить это сообщение.', { show_alert: true });
    } catch (e) {}
  }
});

bot.action(/^onair_(view|refresh|flt):(.+)$/, onairActionHandler);
bot.action(/^plans:(refresh|scope):(.+)$/, handlePlansCallback);

bot.action(/^delsub:(callsign|park):(.+)$/, async (ctx) => {
  const type = ctx.match[1];
  const target = ctx.match[2];
  const userId = ctx.from.id;
  
  try {
    const db = (await import('../db/database.js')).default;
    db.prepare('DELETE FROM subscriptions WHERE telegram_id = ? AND type = ? AND target = ?').run(userId, type, target);
    await ctx.answerCbQuery(`Удалена подписка: ${target}`);
    
    const { text, reply_markup } = getDeleteSubsKeyboard(userId);
    await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup });
  } catch (e) {
    console.error('Error deleting sub from inline button:', e);
    await ctx.answerCbQuery('Ошибка при удалении подписки.', { show_alert: true });
  }
});

// Command registration
bot.command('callsign', (ctx) => {
  const args = ctx.message.text.split(' ');
  if (args.length > 1) {
    return ctx.scene.enter('CALLSIGN_WIZARD', { directCallsign: args[1] });
  }
  return ctx.scene.enter('CALLSIGN_WIZARD');
});
bot.command('spot', async (ctx) => {
  if (ctx.chat?.type !== 'private') {
    const { deleteUserMessage, replyWithAutoDelete } = await import('./utils.js');
    await deleteUserMessage(ctx);
    await replyWithAutoDelete(ctx, 'ℹ️ Оформление спотов доступно только в личных сообщениях 👇', {
      reply_markup: {
        inline_keyboard: [[{ text: '👉 Открыть личные сообщения 👈', url: `https://t.me/${ctx.botInfo.username}` }]]
      }
    });
    return;
  }
  
  try {
    const db = (await import('../db/database.js')).default;
    const user = db.prepare('SELECT last_spot_msg_id, status, callsign, reject_reason FROM users WHERE telegram_id = ?').get(ctx.from.id);
    if (!user || !user.callsign) {
      return ctx.reply('⚠️ Позывной не найден. Для публикации спотов в канал зарегистрируйтесь с помощью команды /callsign');
    }
    if (user.status === 'pending') {
      return ctx.reply(`⏳ Ваш позывной <b>${user.callsign}</b> находится на проверке администратором. Публикация спотов в канал станет доступна сразу после одобрения заявки!`, { parse_mode: 'HTML' });
    }
    if (user.status === 'rejected') {
      const reason = user.reject_reason ? `\nПричина: <i>${user.reject_reason}</i>` : '';
      return ctx.reply(`❌ Ваша заявка на позывной <b>${user.callsign}</b> была отклонена.${reason}\n\nВы можете подать заявку повторно с помощью команды /callsign`, { parse_mode: 'HTML' });
    }
    if (user.status !== 'approved') {
      return ctx.reply('⚠️ Публикация спотов доступна только подтвержденным радиолюбителям.');
    }
    if (user.last_spot_msg_id) {
      return ctx.reply('У вас есть ранее опубликованный спот. Что вы хотите с ним сделать?', {
        reply_markup: {
          inline_keyboard: [
            [{ text: '✏️ Изменить пункт', callback_data: 'spot_action_edit' }],
            [{ text: '🛑 Завершить сессию (QRT)', callback_data: 'spot_action_delete' }],
            [{ text: '➕ Создать новый', callback_data: 'spot_action_new' }]
          ]
        }
      });
    }
  } catch(e) {}
  return ctx.scene.enter('SPOT_WIZARD');
});
// RU-POTA Shield: Gatekeeper, Face-Control & Interactive Captcha
bot.on('new_chat_members', handleNewChatMembers);
bot.on('left_chat_member', handleLeftChatMember);

// Clean up Telegram service messages "[User/Channel] pinned a message" in both groups AND channels
bot.use(async (ctx, next) => {
  const serviceMsg = ctx.message?.pinned_message 
    ? ctx.message 
    : (ctx.channelPost?.pinned_message ? ctx.channelPost : null);

  if (serviceMsg) {
    try {
      await ctx.deleteMessage();
      console.log(`\x1b[35m[Pin Manager]\x1b[0m 🧹 Удалено сервисное сообщение о закрепе (чат ${ctx.chat?.id}, msg ${serviceMsg.message_id})`);
    } catch (e) {}
  }
  return next();
});

// Automatic Spot Pinning & Timed Unpinning in Connected Discussion Group
bot.on('pinned_message', async (ctx) => {
  const pinned = ctx.message?.pinned_message;
  if (!pinned) return;

  // Check if pinned message is a spot or forwarded from the activity channel
  const isFromChannel = pinned.is_automatic_forward ||
    (pinned.sender_chat && isChannelChat(pinned.sender_chat)) ||
    (pinned.forward_from_chat && isChannelChat(pinned.forward_from_chat)) ||
    (pinned.text && (pinned.text.includes('POTA Cluster Spot') || pinned.text.includes('НОВЫЙ СПОТ') || pinned.text.includes('Freq:')));

  if (isFromChannel) {
    const origChannelMsgId = pinned.forward_from_message_id || null;
    pinManager.scheduleSpotUnpin(ctx.telegram, ctx.chat.id, pinned.message_id, undefined, origChannelMsgId);
  }
});

// Detect automatic forwards from activity channel into group and schedule 30-minute unpin
bot.use(async (ctx, next) => {
  if (ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup') {
    const msg = ctx.message;
    if (msg) {
      const isChannelForward = msg.is_automatic_forward ||
        (msg.sender_chat && isChannelChat(msg.sender_chat)) ||
        (msg.forward_from_chat && isChannelChat(msg.forward_from_chat));

      if (isChannelForward) {
        const origChannelMsgId = msg.forward_from_message_id || null;
        pinManager.scheduleSpotUnpin(ctx.telegram, ctx.chat.id, msg.message_id, undefined, origChannelMsgId);
      }
    }
  }
  return next();
});

bot.command('start', startHandler);
bot.command('login', loginHandler);
bot.command('web', loginHandler);
bot.command('onair', onairHandler);
bot.command(['plans', 'plan', 'schedule'], handlePlansCommand);
bot.command('stats', statsHandler);
bot.command('sub', subHandler);
bot.command('regions', regionsHandler);
bot.command('region', regionsHandler);
bot.command('ban', banHandler);
bot.command('kick', kickHandler);
bot.command('mute', muteHandler);

// Admin-only command to manually forward a spot to RDA_BROADCAST_CHAT_ID (one-off, no DB tracking)
bot.command('rda', async (ctx) => {
  const adminId = process.env.ADMIN_ID;
  if (!ctx.from || !adminId || ctx.from.id.toString() !== String(adminId)) {
    return ctx.reply('⛔ Команда доступна только администратору бота.');
  }

  if (!process.env.RDA_BROADCAST_CHAT_ID) {
    return ctx.reply('❌ Переменная окружения RDA_BROADCAST_CHAT_ID не настроена.');
  }

  const escapeHtml = (s) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const rawText = (ctx.message?.text || '').trim();
  const parts = rawText.split(/\s+/).filter(Boolean);
  const args = parts.slice(1); // after /rda

  const replyMsg = ctx.message?.reply_to_message;
  let callsign = '';
  let potaRef = '';
  let freq = '';
  let mode = '';
  let parkName = '';
  let comment = '';
  let sourceText = '';
  let manualRdaArg = '';

  if (replyMsg) {
    sourceText = String(replyMsg.text || replyMsg.caption || '').trim();
    if (!sourceText) {
      return ctx.reply('❌ В исходном сообщении нет текста для разбора спота.');
    }

    manualRdaArg = args.join(' ').trim();

    const refMatch = sourceText.match(/\b([A-Z]{2}-\d{4,5})\b/i);
    if (refMatch) potaRef = refMatch[1].toUpperCase();

    const atCallMatch = sourceText.match(/([A-Z0-9]{1,4}\/)?([A-Z0-9]{1,3}[0-9][A-Z0-9]{1,5})(\/[A-Z0-9]{1,4})?(?=\s*@)/i);
    if (atCallMatch) {
      callsign = atCallMatch[0].toUpperCase();
    } else {
      const tokens = sourceText.split(/[\s,;()\[\]|]+/).filter(Boolean);
      const baseCallsignRegex = /^([A-Z0-9]{1,4}\/)?([A-Z0-9]{1,3}[0-9][A-Z0-9]{1,5})(\/[A-Z0-9]{1,4})?$/;
      for (const t of tokens) {
        const up = t.toUpperCase();
        if (up === potaRef || /^[A-Z]{2}-\d{2}/.test(up)) continue;
        if (baseCallsignRegex.test(up) && /[A-Z]/.test(up) && !/^(SSB|CW|FT8|FT4|FM|AM|DIGI|KHZ|MHZ|POTA|RDA)$/.test(up)) {
          callsign = up;
          break;
        }
      }
    }

    const freqMatch = sourceText.match(/(?:Freq[:\s]*)?(\d+(?:[.,]\d+)?)\s*(kHz|MHz)/i);
    if (freqMatch) {
      const num = parseFloat(freqMatch[1].replace(',', '.'));
      const unit = freqMatch[2].toLowerCase();
      if (Number.isFinite(num)) {
        freq = unit === 'mhz' ? String(Math.round(num * 1000 * 10) / 10) : String(num);
      }
    }

    const modeMatch = sourceText.match(/\b(SSB|CW|FT8|FT4|FM|AM|DIGI)\b/i);
    if (modeMatch) mode = modeMatch[1].toUpperCase();

    if (potaRef) {
      const titleRe = new RegExp(potaRef.replace('-', '\\-') + '\\s*[—–-]\\s*([^\\n]+)', 'i');
      const titleMatch = sourceText.match(titleRe);
      if (titleMatch) parkName = titleMatch[1].trim();
    }

    const commentMatch = sourceText.match(/📝\s*([^\n]+)/);
    if (commentMatch) comment = commentMatch[1].trim();

    if (!callsign || !potaRef) {
      return ctx.reply('❌ Не удалось извлечь позывной и референцию парка из сообщения. Убедитесь, что это спот POTA.');
    }
  } else {
    if (args.length === 0) {
      return ctx.reply(
        'ℹ️ Использование:\n' +
        '• Ответьте на сообщение со спотом: <code>/rda</code> или <code>/rda NS-03</code>\n' +
        '• Или по позывному: <code>/rda R9OGL</code> или <code>/rda R9OGL NS-03</code>',
        { parse_mode: 'HTML' }
      );
    }

    const targetCall = args[0].toUpperCase().trim();
    manualRdaArg = args.slice(1).join(' ').trim();

    const spotRow = db.prepare(`
      SELECT callsign, reference, frequency, mode, comment, created_at
      FROM spots
      WHERE (UPPER(callsign) = ? OR UPPER(callsign) LIKE ?)
        AND source != 'cluster_throttled'
        AND created_at >= datetime('now', '-2 hours')
      ORDER BY created_at DESC
      LIMIT 1
    `).get(targetCall, `${targetCall}/%`);

    if (!spotRow) {
      return ctx.reply(`❌ За последние 2 часа не найдено спотов для позывного ${targetCall}.`);
    }

    callsign = String(spotRow.callsign || targetCall).toUpperCase().trim();
    potaRef = String(spotRow.reference || '').toUpperCase().trim();
    freq = String(spotRow.frequency || '').trim();
    mode = String(spotRow.mode || '').toUpperCase().trim();
    comment = String(spotRow.comment || '').trim();
    sourceText = comment;
  }

  let rdaCode = null;
  let rdaName = '';

  if (manualRdaArg) {
    rdaCode = extractRdaCode(manualRdaArg, true);
    if (!rdaCode) {
      return ctx.reply(`❌ Некорректный код RDA: "${manualRdaArg}". Пример: /rda NS-03 или /rda NS-03/NS-04`);
    }
  } else {
    rdaCode = extractRdaCode(sourceText);
    if (!rdaCode && potaRef) {
      const resolvedRda = await resolveRdaForPark({ potaRef });
      if (resolvedRda?.code) {
        rdaCode = resolvedRda.code;
        rdaName = resolvedRda.name || '';
      }
    }
  }

  if (!rdaCode) {
    return ctx.reply(`❌ Не удалось определить RDA для ${potaRef || callsign}. Укажите вручную: /rda XX-00`);
  }

  const baseCall = getBaseCallsign(callsign) || callsign;
  const actLink = `<a href="https://next.pota.app/profile/${encodeURIComponent(baseCall)}">${escapeHtml(callsign)}</a>`;
  const refLink = `<a href="https://next.pota.app/park/${encodeURIComponent(potaRef)}">${escapeHtml(potaRef)}</a>`;
  const locResolved = locationService.resolveLocation('', potaRef);
  const locParts = [];
  if (locResolved.flag && locResolved.flag !== '🌐') locParts.push(locResolved.flag);
  if (locResolved.countryName) locParts.push(locResolved.countryName);
  if (locResolved.regionName) locParts.push(locResolved.regionName);
  const locLine = locParts.length > 0 ? `\n📍 <b>${escapeHtml(locParts.join(' • '))}</b>` : '';
  const parkTitleLine = parkName ? ` — <i>${escapeHtml(parkName)}</i>` : '';
  const freqModeParts = [];
  if (freq) freqModeParts.push(`Freq: ${escapeHtml(freq)} kHz`);
  if (mode) freqModeParts.push(escapeHtml(mode));
  const freqLine = freqModeParts.length > 0 ? `\n⚙️ ${freqModeParts.join(' | ')}` : '';
  const rdaLine = `\n🏷️ <b>RDA: ${escapeHtml(rdaCode)}</b>${rdaName ? ` (${escapeHtml(rdaName)})` : ''}`;
  const commentLine = comment ? `\n📝 ${escapeHtml(comment)}` : '';

  const sourceTime = ctx.message?.reply_to_message?.date
    ? ctx.message.reply_to_message.date * 1000
    : new Date();
  const msg =
    `🌐 <b>POTA Cluster Spot</b>\n` +
    `${buildSpotTimeLine(sourceTime)}\n` +
    `📻 <b>${actLink}</b> @ 🏞️ <b>${refLink}</b>${parkTitleLine}${locLine}${freqLine}${rdaLine}${commentLine}`;

  const sentOk = await forwardSpotToRdaChannel(ctx.telegram, msg, rdaCode, {
    callsign,
    reference: potaRef,
    freq,
    mode,
    skipThrottle: true,
    skipDbSave: true,
  });

  if (sentOk) {
    return ctx.reply(`✅ Спот ${callsign} (${potaRef}) отправлен в RDA-информер: ${rdaCode}`);
  }
  return ctx.reply('❌ Не удалось отправить спот в RDA-информер. Проверьте логи бота.');
});

// Admin-only command to update pinned welcome message in groups
bot.command('editwelcome', async (ctx) => {
  const adminId = process.env.ADMIN_ID;
  if (!ctx.from || ctx.from.id.toString() !== adminId) {
    return ctx.reply('⛔ Команда доступна только администратору бота.');
  }

  const args = ctx.message.text.split(' ').filter(Boolean);
  let targetChatId = ctx.chat.id;
  let targetMsgId = 474;

  if (args.length === 2) {
    // e.g. /editwelcome 474
    targetMsgId = parseInt(args[1], 10);
  } else if (args.length >= 3) {
    // e.g. /editwelcome -1004485477242 474
    targetChatId = args[1];
    targetMsgId = parseInt(args[2], 10);
  }

  try {
    await ctx.telegram.editMessageText(targetChatId, targetMsgId, undefined, WELCOME_PINNED_POST, {
      parse_mode: 'HTML',
      disable_web_page_preview: true
    });
    await ctx.reply(`✅ Закрепленное сообщение #${targetMsgId} успешно обновлено новыми данными!`);
  } catch (err) {
    console.error('Failed to edit welcome post via bot command:', err);
    await ctx.reply(`❌ Ошибка обновления: ${err.message}`);
  }
});

// Admin-only command to clean channel service messages and expired pins
bot.command('cleanchannel', async (ctx) => {
  const adminId = process.env.ADMIN_ID;
  if (!ctx.from || ctx.from.id.toString() !== adminId) {
    return ctx.reply('⛔ Команда доступна только администратору бота.');
  }

  const args = ctx.message.text.split(' ').filter(Boolean);
  let maxOverride = 0;
  if (args.length >= 2) {
    const parsed = parseInt(args[1], 10);
    if (!isNaN(parsed) && parsed > 0) maxOverride = parsed;
  }

  const statusMsg = await ctx.reply('🧹 Запущена очистка сервисных сообщений и старых закрепов в канале активности...');
  try {
    const res = await pinManager.cleanupChannelServiceMessages(ctx.telegram, maxOverride);
    await ctx.telegram.editMessageText(
      ctx.chat.id, 
      statusMsg.message_id, 
      undefined, 
      `✅ <b>Очистка канала активности завершена!</b>\n\n` +
      `🗑️ Удалено сервисных сообщений: <b>${res.deletedCount}</b>\n` +
      `📍 Снято устаревших закрепов: <b>${res.unpinnedCount}</b>`,
      { parse_mode: 'HTML' }
    );
  } catch (err) {
    await ctx.telegram.editMessageText(ctx.chat.id, statusMsg.message_id, undefined, `❌ Ошибка очистки: ${err.message}`);
  }
});

// Admin-only command to pin or re-pin a permanent message in the activity channel
bot.command('pinchannel', async (ctx) => {
  const adminId = process.env.ADMIN_ID;
  if (!ctx.from || ctx.from.id.toString() !== adminId) {
    return ctx.reply('⛔ Команда доступна только администратору бота.');
  }

  const rawChannel = process.env.ACTIVITY_CHANNEL_ID;
  if (!rawChannel) {
    return ctx.reply('❌ ACTIVITY_CHANNEL_ID не настроен в конфигурации.');
  }

  let channelId = rawChannel;
  if (channelId && !channelId.startsWith('-100') && !channelId.startsWith('@') && /^[0-9-]+$/.test(channelId)) {
    channelId = channelId.startsWith('-') ? `-100${channelId.substring(1)}` : `-100${channelId}`;
  } else if (channelId && channelId.includes('t.me/')) {
    channelId = `@${channelId.split('t.me/')[1].replace('/', '')}`;
  }

  const args = ctx.message.text.split(' ').filter(Boolean);
  let targetMsgId = 25;
  if (args.length >= 2) {
    const parsed = parseInt(args[1].replace(/.*\/([0-9]+)$/, '$1'), 10);
    if (!isNaN(parsed) && parsed > 0) targetMsgId = parsed;
  }

  const statusMsg = await ctx.reply(`📌 Закрепляю сообщение #${targetMsgId} в канале активности и удаляю сервисную плашку...`);

  try {
    await ctx.telegram.pinChatMessage(channelId, targetMsgId, { disable_notification: true });

    // Give Telegram 600ms to insert the service message into channel history
    await new Promise(r => setTimeout(r, 600));

    // Run channel cleanup to sweep and remove the newly generated service message
    const res = await pinManager.cleanupChannelServiceMessages(ctx.telegram);

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `✅ Сообщение <b>#${targetMsgId}</b> успешно закреплено в канале <code>${channelId}</code>!\n` +
      `🧹 Служебное сообщение «закрепил(а)» успешно удалено (всего очищено: <b>${res.deletedCount}</b>).`,
      { parse_mode: 'HTML' }
    );
  } catch (err) {
    await ctx.telegram.editMessageText(ctx.chat.id, statusMsg.message_id, undefined, `❌ Ошибка закрепления в канале: ${err.message}`);
  }
});

bot.command('park', (ctx) => {
  const args = ctx.message.text.split(' ');
  if (args.length > 1) {
    return ctx.scene.enter('PARK_WIZARD', { parkRef: args[1] });
  }
  return ctx.scene.enter('PARK_WIZARD');
});

// Spot Action Handlers
bot.action('spot_action_new', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.deleteMessage().catch(()=>{});
  const db = (await import('../db/database.js')).default;
  const user = db.prepare('SELECT status, callsign FROM users WHERE telegram_id = ?').get(ctx.from.id);
  if (!user || user.status !== 'approved' || !user.callsign) {
    return ctx.reply('⚠️ Публикация спотов доступна только подтвержденным радиолюбителям с позывным.');
  }
  db.prepare('UPDATE users SET last_spot_msg_id = NULL, last_spot_data = NULL WHERE telegram_id = ?').run(ctx.from.id);
  return ctx.scene.enter('SPOT_WIZARD');
});

bot.action('spot_action_stop_respot', async (ctx) => {
  await ctx.answerCbQuery();
  const db = (await import('../db/database.js')).default;
  const user = db.prepare('SELECT last_spot_data FROM users WHERE telegram_id = ?').get(ctx.from.id);
  if (user && user.last_spot_data) {
    try {
      const s = JSON.parse(user.last_spot_data);
      s.autoRespot = false;
      db.prepare('UPDATE users SET last_spot_data = ? WHERE telegram_id = ?').run(JSON.stringify(s), ctx.from.id);
      await ctx.editMessageText('🛑 Авто-респот остановлен.');
    } catch (e) {}
  }
});

bot.action('spot_action_delete', async (ctx) => {
  await ctx.answerCbQuery();
  const db = (await import('../db/database.js')).default;
  const user = db.prepare('SELECT last_spot_msg_id, last_spot_data, callsign FROM users WHERE telegram_id = ?').get(ctx.from.id);
  
  let channelId = process.env.ACTIVITY_CHANNEL_ID;
  if (channelId && !channelId.startsWith('-100') && !channelId.startsWith('@') && /^[0-9-]+$/.test(channelId)) {
    channelId = channelId.startsWith('-') ? `-100${channelId.substring(1)}` : `-100${channelId}`;
  } else if (channelId && channelId.includes('t.me/')) {
    channelId = `@${channelId.split('t.me/')[1].replace('/', '')}`;
  }

  let spotData = null;
  if (user && user.last_spot_data) {
    try {
      spotData = JSON.parse(user.last_spot_data);
    } catch(e) {}
  }

  // 1. Unpin active spot in channel and delete from discussion groups
  if (user && user.last_spot_msg_id && channelId) {
    try {
      const { pinManager } = await import('../services/pinManager.js');
      await pinManager.unpinSpotNow(ctx.telegram, channelId, user.last_spot_msg_id);
    } catch(e) {
      console.warn('[Spot QRT] Unpin error:', e.message);
    }
  }

  // 1b. Broadcast QRT notice to RDA community channel (replaces active spot)
  if (user && user.callsign) {
    try {
      const { forwardQrtToRdaChannel, extractRdaCode } = await import('../services/clusterWorker.js');
      const rdaCode = spotData?.rda || (spotData?.comment ? extractRdaCode(spotData.comment) : null);
      await forwardQrtToRdaChannel(ctx.telegram, user.callsign, {
        reference: spotData?.reference,
        parkName: spotData?.parkName,
        rdaCode,
        sourceTag: 'RU-POTA Bot'
      });
    } catch(e) {
      console.warn('[Spot QRT] RDA channel QRT broadcast error:', e.message);
    }
  }

  // 2. Post official QRT spot to POTA API cluster if we have spot data
  if (spotData && spotData.reference) {
    try {
      const { potaApi } = await import('../api/potaApi.js');
      await potaApi.postSpot({
        activator: user.callsign || spotData.callsign,
        spotter: user.callsign || spotData.callsign,
        reference: spotData.reference,
        frequency: String(spotData.frequency || spotData.freq || '14000'),
        mode: spotData.mode || 'SSB',
        comments: 'QRT 73!',
      });
      console.log(`[Spot QRT] Posted QRT spot to POTA API for ${spotData.reference}`);
    } catch(e) {
      console.warn('[Spot QRT] POTA postSpot error:', e.message);
    }
  }

  // 3. Broadcast unpinned QRT completion announcement to channel
  if (channelId && spotData && spotData.reference) {
    try {
      const parkInfo = spotData.parkName ? ` (${spotData.parkName})` : '';
      const actCall = user.callsign || spotData.callsign;
      const qrtMsg = `🛑 <b>СЕССИЯ В ЭФИРЕ ЗАВЕРШЕНА (QRT)</b>\n\n` +
                     `📻 Оператор: <b>${actCall}</b>\n` +
                     `🏞️ Парк: <b>${spotData.reference}</b>${parkInfo}\n` +
                     `🌲 <i>Спасибо за активацию! Всем 73 & 44!</i>\n\n` +
                     `📱 <i>RU-POTA Bot</i>`;
      await ctx.telegram.sendMessage(channelId, qrtMsg, { parse_mode: 'HTML', disable_web_page_preview: true });
    } catch(e) {
      console.warn('[Spot QRT] Channel QRT broadcast error:', e.message);
    }
  }

  db.prepare('UPDATE users SET last_spot_msg_id = NULL, last_spot_data = NULL WHERE telegram_id = ?').run(ctx.from.id);
  await ctx.editMessageText('🛑 <b>Сессия в эфире завершена (QRT).</b>\n\n✅ Официальный QRT спот отправлен на pota.app\n✅ Закреп в канале снят\n🌲 Спасибо за активацию! 73 & 44', { parse_mode: 'HTML' });
});

bot.action('spot_action_edit', async (ctx) => {
  await ctx.answerCbQuery();
  const db = (await import('../db/database.js')).default;
  const user = db.prepare('SELECT status, callsign FROM users WHERE telegram_id = ?').get(ctx.from.id);
  if (!user || user.status !== 'approved' || !user.callsign) {
    return ctx.reply('⚠️ Публикация спотов доступна только подтвержденным радиолюбителям с позывным.');
  }
  await ctx.editMessageText('Какой пункт вы хотите изменить?', {
    reply_markup: {
      inline_keyboard: [
        [{ text: 'Частоту', callback_data: 'edit_field_freq' }, { text: 'Модуляцию', callback_data: 'edit_field_mode' }],
        [{ text: 'Мощность', callback_data: 'edit_field_pwr' }, { text: 'RDA', callback_data: 'edit_field_rda' }],
        [{ text: 'Комментарий', callback_data: 'edit_field_comment' }],
        [{ text: '🔙 Отмена', callback_data: 'cancel_edit_field' }]
      ]
    }
  });
});

bot.hears('📡 Управление спотами', async (ctx) => {
  ctx.message.text = '/spot'; // simulate command
  try {
    const db = (await import('../db/database.js')).default;
    const user = db.prepare('SELECT last_spot_msg_id, last_spot_data, status, callsign, reject_reason FROM users WHERE telegram_id = ?').get(ctx.from.id);
    if (!user || !user.callsign) {
      return ctx.reply('⚠️ Позывной не найден. Для публикации спотов в канал зарегистрируйтесь с помощью команды /callsign');
    }
    if (user.status === 'pending') {
      return ctx.reply(`⏳ Ваш позывной <b>${user.callsign}</b> находится на проверке администратором. Публикация спотов в канал станет доступна сразу после одобрения заявки!`, { parse_mode: 'HTML' });
    }
    if (user.status === 'rejected') {
      const reason = user.reject_reason ? `\nПричина: <i>${user.reject_reason}</i>` : '';
      return ctx.reply(`❌ Ваша заявка на позывной <b>${user.callsign}</b> была отклонена.${reason}\n\nВы можете подать заявку повторно с помощью команды /callsign`, { parse_mode: 'HTML' });
    }
    if (user.status !== 'approved') {
      return ctx.reply('⚠️ Публикация спотов доступна только подтвержденным радиолюбителям.');
    }
    if (user.last_spot_msg_id) {
      let isAutoRespot = false;
      try {
        if (user.last_spot_data) {
          const s = JSON.parse(user.last_spot_data);
          isAutoRespot = !!s.autoRespot;
        }
      } catch(e) {}

      let keyboard = [
        [{ text: '✏️ Изменить пункт', callback_data: 'spot_action_edit' }],
        [{ text: '🛑 Завершить сессию (QRT)', callback_data: 'spot_action_delete' }]
      ];
      if (isAutoRespot) {
        keyboard.push([{ text: '🛑 Стоп авто-респот', callback_data: 'spot_action_stop_respot' }]);
      }
      keyboard.push([{ text: '➕ Создать новый', callback_data: 'spot_action_new' }]);

      return ctx.reply('У вас есть ранее опубликованный активный спот. Вы можете отредактировать его, и изменения моментально отобразятся в канале и на сайте POTA.', {
        reply_markup: {
          inline_keyboard: keyboard
        }
      });
    }
  } catch(e) {}
  return ctx.scene.enter('SPOT_WIZARD');
});

bot.hears(['📻 Кто в эфире', '📻 В эфире'], onairHandler);
bot.hears(['📅 Планы активаций', '📅 Планы', '📅 План'], handlePlansCommand);
bot.hears('📊 Моя статистика', (ctx) => { ctx.message.text='/stats'; return import('./commands/stats.js').then(m=>m.statsHandler(ctx)); });
bot.hears('🏞 Инфо по парку', (ctx) => { ctx.message.text='/park'; return ctx.scene.enter('PARK_WIZARD'); });
bot.hears('🔍 Поиск позывного', (ctx) => { return ctx.scene.enter('STATS_WIZARD'); });
bot.hears('🔔 Мои подписки', (ctx) => { ctx.message.text='/sub'; return import('./commands/sub.js').then(m=>m.subHandler(ctx)); });
bot.hears('📝 Регистрация', (ctx) => { ctx.message.text='/callsign'; return ctx.scene.enter('CALLSIGN_WIZARD'); });
bot.hears(/^(🗺️?\s*регионы|статистика\s+регионов|\/regions|\/region)$/i, regionsHandler);

// Help handlers
const helpText = `📚 *Справка по боту RU-POTA*

*Основные команды:*
/start — Главное меню и клавиатура
/spot — Отправить спот в кластер (только для одобренных)
/onair — Кто в эфире прямо сейчас (активные активаторы)
/plans — Запланированные выезды и активации POTA (Scheduled)
/stats — Узнать свою статистику
/stats ПОЗЫВНОЙ — Узнать статистику другого радиолюбителя
/park [референция] — Узнать информацию о парке (например, RU-0065)
/sub — Открыть меню управления подписками\n/sub [ПОЗЫВНОЙ] — Быстрая подписка/отписка на позывной\n/sub [ПАРК] — Быстрая подписка/отписка на парк (напр. /sub RU-0065)
/callsign — Сменить или зарегистрировать позывной (при необходимости)
/regions — Статистика покрытия регионов РФ и готовность дипломов «Вся область»
/regions [КОД/НАЗВАНИЕ] — Покрытие конкретного региона (напр. /regions RU-NZ)

*Как отправить спот?*
1. Пройдите регистрацию (кнопка в меню).
2. Дождитесь одобрения администратора.
3. Нажмите "Управление спотами" или введите /spot.

*Ошибки и зависания?*
Если бот не отвечает, попробуйте отправить /cancel или /start.

🛠 *Бот работает в режиме бета-тестирования.*
По всем вопросам, багам и предложениям пишите: @r9ogl`;

const helpHandler = async (ctx) => {
  if (ctx.chat?.type !== 'private') {
    const { deleteUserMessage, replyWithAutoDelete } = await import('./utils.js');
    await deleteUserMessage(ctx);
    await replyWithAutoDelete(ctx, helpText, { parse_mode: 'Markdown' });
  } else {
    await ctx.reply(helpText, { parse_mode: 'Markdown' });
  }
};

bot.command('help', helpHandler);
bot.hears('❓ Справка', helpHandler);

// Handle keyboard buttons if pressed out of context
bot.hears(['СЕЙЧАС НА СВЯЗИ', 'ПЛАНИРУЮ'], (ctx) => {
  return ctx.reply('⚠️ Пожалуйста, начните создание спота заново с помощью команды /spot', {
    reply_markup: getMainMenu(ctx)
  });
});

bot.hears(['CW', 'SSB', 'FT8', 'FT4', 'FM', 'CW/SSB', 'DIGI', '✅ Да (3 раза каждые 10 мин)', '❌ Нет'], (ctx) => {
  return ctx.reply('⚠️ Кнопка нажата вне контекста. Открываю главное меню 👇', {
    reply_markup: getMainMenu(ctx)
  });
});

bot.command('cancel', (ctx) => {
  return ctx.reply('ℹ️ Нет активных действий для отмены.', { reply_markup: getMainMenu(ctx) });
});

bot.hears(/^(отмена|отменить|cancel)$/i, (ctx) => {
  if (ctx.chat?.type === 'private') {
    return ctx.reply('ℹ️ Нет активных действий для отмены.', { reply_markup: getMainMenu(ctx) });
  }
});

bot.action('cancel_edit_field', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.editMessageText('Редактирование отменено.');
});

bot.action(/^edit_field_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.deleteMessage().catch(()=>{});
  const field = ctx.match[1];
  return ctx.scene.enter('EDIT_SPOT_WIZARD', { field });
});



bot.catch((err, ctx) => {
  console.error(`Ooops, encountered an error for ${ctx.updateType}`, err);
});

console.log(`
\x1b[32m╔════════════════════════════════════════════════════╗\x1b[0m
\x1b[32m║\x1b[0m   🌲 \x1b[1mRU-POTA Telegram Bot v1.18.18\x1b[0m 📡            \x1b[32m║\x1b[0m
\x1b[32m║\x1b[0m   Сообщество: \x1b[33mParks on the Air (RU-POTA)\x1b[0m          \x1b[32m║\x1b[0m
\x1b[32m╚════════════════════════════════════════════════════╝\x1b[0m
`);

let isShuttingDown = false;

// Resilient polling launcher with supervisor
async function startBotWithSupervisor() {
  let retryDelay = 2000;
  while (!isShuttingDown) {
    try {
      console.log('\x1b[36m[Telegram Bot]\x1b[0m 🔄 Подключение к Telegram API (Long Polling)...');
      await bot.launch(
        { dropPendingUpdates: true },
        () => {
          console.log('\x1b[32m[Telegram Bot]\x1b[0m ✅ Бот успешно подключен к Telegram и принимает команды!');
          retryDelay = 2000;
        }
      );

      if (isShuttingDown) break;
      console.warn('\x1b[33m[Telegram Bot]\x1b[0m ⚠️ Цикл Long Polling завершился. Перезапуск через 3 сек...');
      await new Promise(r => setTimeout(r, 3000));
    } catch (err) {
      if (isShuttingDown) break;

      console.error('\x1b[31m[Telegram Bot]\x1b[0m ❌ Ошибка Long Polling:', err.message);

      // If token is invalid (401), exit process so PM2 or admin can fix .env
      if (err.response?.error_code === 401 || err.message?.includes('401')) {
        console.error('\x1b[31m[Telegram Bot]\x1b[0m 🛑 Фатальная ошибка авторизации (401 Unauthorized). Проверьте BOT_TOKEN!');
        process.exit(1);
      }

      console.log(`\x1b[33m[Telegram Bot]\x1b[0m ⏳ Переподключение через ${retryDelay / 1000} сек...`);
      await new Promise(r => setTimeout(r, retryDelay));
      retryDelay = Math.min(retryDelay * 1.5, 30000);
    }
  }
}

// Start bot polling
startBotWithSupervisor();

// Start the background cluster worker
startClusterWorker(bot.telegram);

// Start the background scheduled activations worker
startScheduleWorker(bot.telegram);

// Start the spot auto-unpin worker (checks every 30s)
pinManager.startPinWorker(bot.telegram);

// Ensure permanent welcome/navigation message (msg 25) is pinned in channel on startup
pinManager.ensurePermanentChannelPin(bot.telegram).catch(() => {});

// Ensure OOPT registry has complete dataset (11 348 records) on startup
try {
  ensureOoptRegistryPopulated();
} catch (e) {
  console.warn('[OOPT Service] ⚠️ Initial OOPT population error:', e.message);
}

// Start the admin web panel
startAdminServer(bot.telegram);

// Auto-sync POTA parks with official API on startup (delayed 20s) and every 24h
setTimeout(() => {
  syncPotaParksWithApi().catch(err => {
    console.warn('\x1b[33m[POTA Sync]\x1b[0m ⚠️ Ошибка начальной фоновой синхронизации парков POTA:', err.message);
  });
}, 20000);

setInterval(() => {
  syncPotaParksWithApi().catch(err => {
    console.warn('\x1b[33m[POTA Sync]\x1b[0m ⚠️ Ошибка суточной синхронизации парков POTA:', err.message);
  });
}, 24 * 60 * 60 * 1000);

// Auto-sync OOPT registry from карта.оцзк.рф if stale on startup (delayed 60s) and every 5 days
const OOPT_SYNC_INTERVAL_MS = 5 * 24 * 60 * 60 * 1000;
setTimeout(() => {
  syncOoptRegistryIfStale(5).catch(err => {
    console.warn('\x1b[33m[OOPT Sync]\x1b[0m ⚠️ Ошибка фоновой проверки реестра ООПТ:', err.message);
  });
}, 60000);

setInterval(() => {
  syncOoptRegistryIfStale(5).catch(err => {
    console.warn('\x1b[33m[OOPT Sync]\x1b[0m ⚠️ Ошибка периодической синхронизации реестра ООПТ:', err.message);
  });
}, OOPT_SYNC_INTERVAL_MS);

// Start gentle background harvester for OOPT boundaries (checks hourly if Minpriroda is up)
startBackgroundBoundaryHarvester();

// Enable graceful stop
process.once('SIGINT', () => {
  isShuttingDown = true;
  console.log('\n\x1b[33m[Shutdown]\x1b[0m Остановка бота по сигналу SIGINT...');
  try { bot.stop('SIGINT'); } catch(e) {}
});
process.once('SIGTERM', () => {
  isShuttingDown = true;
  console.log('\n\x1b[33m[Shutdown]\x1b[0m Остановка бота по сигналу SIGTERM...');
  try { bot.stop('SIGTERM'); } catch(e) {}
});
