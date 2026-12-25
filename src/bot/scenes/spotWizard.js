import { Scenes } from 'telegraf';
import dotenv from 'dotenv';
import db from '../../db/database.js';
import { potaApi } from '../../api/potaApi.js';
import { deleteUserMessage, replyWithAutoDelete, getMainMenu, getBaseCallsign, isBroadcastMutedCallsign } from '../utils.js';
import { pinManager } from '../../services/pinManager.js';
import { extractRdaCode, forwardSpotToRdaChannel } from '../../services/clusterWorker.js';
import { isInactivePark, markParkInactive } from '../../services/potaParkStatusService.js';
import { buildSpotTimeLine } from '../../services/spotTime.js';
import { getParkDisplayInfo, getParkSpotTitleHtml } from '../../services/parkDisplayService.js';
import axios from 'axios';
dotenv.config();

const ACTIVITY_CHANNEL_ID = process.env.ACTIVITY_CHANNEL_ID;

export const spotWizard = new Scenes.WizardScene(
  'SPOT_WIZARD',
  // Step 1: Operating / QRT time
  async (ctx) => {
    if (ctx.chat?.type !== 'private') {
      await deleteUserMessage(ctx);
      await replyWithAutoDelete(ctx, 
        `ℹ️ Оформление спотов доступно только в личных сообщениях 👇`, 
        {
          reply_markup: {
            inline_keyboard: [[{ text: '👉 Открыть личные сообщения 👈', url: `https://t.me/${ctx.botInfo.username}` }]]
          }
        }
      );
      return ctx.scene.leave();
    }

    const user = ctx.state.user;
    if (!user) {
      await ctx.reply('⚠️ Позывной не найден. Зарегистрируйтесь командой /callsign');
      return ctx.scene.leave();
    }
    if (user.status !== 'approved') {
      await ctx.reply('⏳ Ваш позывной еще не прошел модерацию. Вы пока не можете отправлять споты.');
      return ctx.scene.leave();
    }
    
    ctx.wizard.state.spot = { callsign: user.callsign, status: 'СЕЙЧАС НА СВЯЗИ' };
    
    await ctx.reply(
      '🚀 <b>Оформление спота в эфире</b>\n\n' +
      '⏳ До какого времени вы планируете работать в UTC?\n\n' +
      '<i>(Например: <code>17:00</code> — бот сам добавит "до". Либо отправьте <code>-</code>, чтобы пропустить этот шаг)\n\n' +
      'или введите /cancel для отмены</i>', 
      {
        parse_mode: 'HTML',
        reply_markup: { remove_keyboard: true }
      }
    );
    return ctx.wizard.next();
  },
  // Step 2: Time input & ask Freq
  async (ctx) => {
    if (!ctx.message?.text) return;
    const raw = ctx.message.text.trim();

    if (raw.startsWith('/')) {
      await ctx.scene.leave();
      if (raw.toUpperCase() === '/CANCEL') {
        await ctx.reply('🚫 Оформление спота отменено.', { reply_markup: getMainMenu(ctx) });
      } else {
        await ctx.reply('🚫 Оформление спота отменено. Пожалуйста, повторите вашу команду.', { reply_markup: getMainMenu(ctx) });
      }
      return;
    }

    ctx.wizard.state.spot.timeStr = raw !== '-' ? raw : '';
    await ctx.reply('📡 Введите точную частоту (например, 7.175, 7.175 MHz или 7175):\n\n<i>или /cancel для отмены</i>', { parse_mode: 'HTML' });
    return ctx.wizard.next();
  },
  // Step 3: Freq
  async (ctx) => {
    if (!ctx.message?.text) return;
    ctx.wizard.state.spot.timeStr = ctx.message.text !== '-' ? ctx.message.text : '';
    await ctx.reply('📡 Введите точную частоту (например, 7.175, 7.175 MHz или 7175):\n\n<i>или /cancel для отмены</i>', { parse_mode: 'HTML' });
    return ctx.wizard.next();
  },
  // Step 4: Park Reference
  async (ctx) => {
    if (!ctx.message?.text) return;
    ctx.wizard.state.spot.freq = ctx.message.text;
    await ctx.reply('🏞️ Введите референцию парка POTA (например, RU-0073). Название парка подгрузится автоматически:\n\n<i>или /cancel для отмены</i>', { parse_mode: 'HTML' });
    return ctx.wizard.next();
  },
  // Step 5: Park Fetch & RDA
  async (ctx) => {
    if (!ctx.message?.text) return;
    const ref = ctx.message.text.toUpperCase().trim();
    
    if (!/^[A-Z0-9]{1,4}-\d{4}$/.test(ref)) {
      await ctx.reply('❌ Неверный формат. Пожалуйста, введите референцию в формате RU-1234:\n\n<i>или /cancel для отмены</i>', { parse_mode: 'HTML' });
      return;
    }

    if (isInactivePark(ref)) {
      await ctx.reply(`🚫 Парк <b>${ref}</b> неактивен в POTA (снят с программы). Споты по нему заблокированы. Введите другую референцию или /cancel для отмены.`, { parse_mode: 'HTML' });
      return;
    }

    try {
      const res = await axios.get(`https://api.pota.app/park/${ref}`);
      if (res.data && res.data.name) {
        if (Number(res.data.active) === 0) {
          markParkInactive(res.data.reference || ref, { name: res.data.name, reason: 'inactive_in_pota' });
          await ctx.reply(`🚫 Парк <b>${ref}</b> неактивен в POTA (снят с программы). Споты по нему заблокированы. Введите другую референцию или /cancel для отмены.`, { parse_mode: 'HTML' });
          return;
        }
        const parkDisplay = getParkDisplayInfo(ref, res.data.name, res.data.parktypeDesc || '');
        ctx.wizard.state.spot.reference = res.data.reference;
        ctx.wizard.state.spot.parkName = parkDisplay.name || res.data.name;
        ctx.wizard.state.spot.parkType = res.data.parktypeDesc || '';

        const fullParkName = getParkSpotTitleHtml(ref, res.data.name, res.data.parktypeDesc || '').titleHtml || res.data.name;
        
        await ctx.reply(
          `✅ Найден парк: <b>${fullParkName}</b>\n\n` +
          `📍 Введите RDA (например, MA-01). Если это граница районов, укажите через дробь (например, NS-03/NS-04).\n\n` +
          `<i>Отправьте "-", чтобы пропустить.\n\nили /cancel для отмены</i>`, 
          { parse_mode: 'HTML' }
        );
        return ctx.wizard.next();
      }
    } catch (err) {
      await ctx.reply(`❌ Парк ${ref} не найден в базе POTA.\nПожалуйста, проверьте номер и введите заново:\n\n<i>или /cancel для отмены</i>`, { parse_mode: 'HTML' });
      return;
    }
  },
  // Step 6: Mode
  async (ctx) => {
    if (!ctx.message?.text) return;
    ctx.wizard.state.spot.rda = ctx.message.text !== '-' ? ctx.message.text.toUpperCase() : '';
    
    await ctx.reply('⚙️ Введите модуляцию (выберите на клавиатуре внизу 👇 или введите вручную, например CW/SSB):\n\n<i>или /cancel для отмены</i>', {
      parse_mode: 'HTML',
      reply_markup: {
        keyboard: [
          [{ text: 'CW' }, { text: 'SSB' }, { text: 'FT8' }],
          [{ text: 'FM' }, { text: 'CW/SSB' }, { text: 'DIGI' }]
        ],
        one_time_keyboard: true,
        resize_keyboard: true
      }
    });
    return ctx.wizard.next();
  },
  // Step 7: Power
  async (ctx) => {
    if (!ctx.message?.text) return;
    ctx.wizard.state.spot.mode = ctx.message.text.toUpperCase();
    await ctx.reply('⚡ Введите мощность (например, 100W или 5W QRP):\n\n<i>или /cancel для отмены</i>', { 
      parse_mode: 'HTML',
      reply_markup: { remove_keyboard: true }
    });
    return ctx.wizard.next();
  },
  // Step 8: Comment
  async (ctx) => {
    if (!ctx.message?.text) return;
    ctx.wizard.state.spot.pwr = ctx.message.text;
    await ctx.reply('📝 Введите любой комментарий (например, информация об антенне).\n\n<i>Отправьте "-", чтобы пропустить.\n\nили /cancel для отмены</i>', {
      parse_mode: 'HTML'
    });
    return ctx.wizard.next();
  },
  // Step 9: Ask auto-respot
  async (ctx) => {
    if (!ctx.message?.text) return;
    ctx.wizard.state.spot.baseComment = ctx.message.text !== '-' ? ctx.message.text : '';

    if (ctx.wizard.state.spot.status === 'СЕЙЧАС НА СВЯЗИ') {
      await ctx.reply('🔄 Включить авто-респот на сайт POTA?\n\n(Бот будет автоматически отправлять этот же спот еще 3 раза, каждые 10 минут)', {
        reply_markup: {
          keyboard: [
            [{ text: '✅ Да (3 раза каждые 10 мин)' }, { text: '❌ Нет' }]
          ],
          one_time_keyboard: true,
          resize_keyboard: true
        }
      });
      return ctx.wizard.next();
    } else {
      ctx.wizard.state.spot.autoRespot = false;
      return ctx.wizard.steps[ctx.wizard.cursor + 1](ctx);
    }
  },
  // Step 10: Finish
  async (ctx) => {
    if (ctx.wizard.state.spot.status === 'СЕЙЧАС НА СВЯЗИ') {
      if (!ctx.message?.text) return;
      ctx.wizard.state.spot.autoRespot = ctx.message.text.includes('Да');
    }
    
    let baseComment = ctx.wizard.state.spot.baseComment;
    const s = ctx.wizard.state.spot;
    const rdaStr = s.rda ? ` (RDA: ${s.rda})` : '';
    
    let dateStr = new Date().toLocaleDateString('ru-RU');
    let statusLine = `📅 ${dateStr} [${s.status}]`;
    let timeInfo = '';
    if (s.status === 'ПЛАНИРУЮ') {
      statusLine = `📅 План: ${s.timeStr}`;
      if (s.timeStr) timeInfo = `QSO planned ${s.timeStr}`;
    } else if (s.timeStr) {
      const cleanTime = s.timeStr.replace(/^до\s*/i, '');
      statusLine += ` (до ${cleanTime})`;
      timeInfo = `QRT ~${cleanTime}`;
    }
    
    let commentParts = [];
    if (timeInfo) commentParts.push(timeInfo);
    if (baseComment) commentParts.push(baseComment);
    if (s.pwr && s.pwr !== '-') commentParts.push(s.pwr);
    if (s.rda && s.rda !== '-') commentParts.push(`RDA: ${s.rda}`);
    
    let comment = commentParts.join(' | ');
    
    const parkTitleHtml = getParkSpotTitleHtml(s.reference, s.parkName, s.parkType).titleHtml;
    const parkTitleLine = parkTitleHtml ? ` — ${parkTitleHtml}` : '';
    
    const baseCall = getBaseCallsign(s.callsign);
    const actLink = `<a href="https://next.pota.app/profile/${encodeURIComponent(baseCall)}">${s.callsign}</a>`;
    const refLink = `<a href="https://next.pota.app/park/${s.reference}">${s.reference}</a>`;

    const formattedSpot = `${statusLine}\n` +
                          `${buildSpotTimeLine(new Date())}\n` +
                          `📻 <b>${actLink}</b>\n` +
                          `🏞️ <b>${refLink}</b>${parkTitleLine}${rdaStr}\n` +
                          `⚙️ Freq: ${s.freq} | ${s.mode} | ${s.pwr}\n` +
                          (comment ? `📝 ${comment}` : '');

    let channelId = ACTIVITY_CHANNEL_ID;
    if (channelId && !channelId.startsWith('-100') && !channelId.startsWith('@') && /^[0-9-]+$/.test(channelId)) {
      if (channelId.startsWith('-')) {
        channelId = '-100' + channelId.substring(1);
      } else {
        channelId = '-100' + channelId;
      }
    } else if (channelId && channelId.includes('t.me/')) {
      channelId = '@' + channelId.split('t.me/')[1].replace('/', '');
    }

    try {
      // If user had previous spot message, unpin it from channel and delete from discussion group
      const prevUser = db.prepare('SELECT last_spot_msg_id FROM users WHERE telegram_id = ?').get(ctx.from.id);
      if (prevUser && prevUser.last_spot_msg_id) {
        try {
          await pinManager.unpinSpotNow(ctx.telegram, channelId, prevUser.last_spot_msg_id);
        } catch (unpinErr) {}
      }

      let msgId = null;
      if (isBroadcastMutedCallsign(s.callsign)) {
        console.log(`\x1b[33m[Spot Wizard]\x1b[0m 🔇 Пропуск трансляции в канал для ${s.callsign} (в списке исключений)`);
        await ctx.reply('✅ Спот успешно сохранен (вещание в канал pota_activity для данного позывного ограничено).', { reply_markup: getMainMenu(ctx) });
      } else {
        const msg = await ctx.telegram.sendMessage(channelId, formattedSpot, { parse_mode: 'HTML', disable_web_page_preview: true });
        msgId = msg.message_id;
        await ctx.reply('✅ Спот успешно опубликован в канале активности!', { reply_markup: getMainMenu(ctx) });
        
        // Pin spot silently in channel, schedule auto-unpin, and clean up Telegram's pin service message
        await pinManager.pinSpotInChannel(ctx.telegram, channelId, msgId);

        // Forward to RDA community channel if RDA is specified
        const rdaCode = (s.rda && s.rda !== '-') ? extractRdaCode(s.rda, true) : extractRdaCode(comment, false);
        if (rdaCode) {
          await forwardSpotToRdaChannel(ctx.telegram, formattedSpot, rdaCode, {
            callsign: s.callsign,
            reference: s.reference,
            freq: s.freqMHz || s.freq,
            mode: s.mode
          });
        }
      }

      // Normalize frequency data for full bot & TMA compatibility
      const freqNumber = String(s.freq).replace(/[^0-9.]/g, '');
      let numVal = parseFloat(freqNumber.replace(',', '.'));
      if (!isNaN(numVal) && numVal > 0) {
        if (numVal < 1000) {
          s.freqMHz = numVal.toFixed(3);
          s.frequency = String(Math.round(numVal * 1000));
        } else {
          s.freqMHz = (numVal / 1000).toFixed(3);
          s.frequency = String(Math.round(numVal));
        }
      }

      // Save spot to DB for editing later
      s.baseComment = baseComment;
      s.comment = comment; // full comment
      db.prepare('UPDATE users SET last_spot_msg_id = ?, last_spot_data = ? WHERE telegram_id = ?').run(msgId, JSON.stringify(s), ctx.from.id);
      
      // Post to POTA API
      const spotter = ctx.state.user?.callsign || 'UNKNOWN';
      const spotId = await potaApi.postSpot({
        activator: s.callsign,
        frequency: freqNumber,
        mode: s.mode,
        reference: s.reference,
        spotter: spotter,
        comments: comment
      });
      
      if (spotId !== null) {
        console.log(`[POTA API] Successfully posted spot: ${s.callsign} @ ${s.reference}, ID: ${spotId}`);
        if (spotId > 0) {
          // Add to DB so clusterWorker ignores it
          const insertStmt = db.prepare(`
            INSERT INTO spots (spot_id, callsign, reference, frequency, mode, comment, source, msg_id)
            VALUES (?, ?, ?, ?, ?, ?, 'bot', ?)
          `);
          insertStmt.run(spotId, s.callsign, s.reference, freqNumber, s.mode, comment, msgId);
        }
        
        // Auto-respot logic
        if (s.autoRespot) {
          await ctx.reply('⏱ Авто-респот включен. Бот отправит этот спот на сайт POTA еще 3 раза (каждые 10 минут).');
          let respotCount = 0;
          const interval = setInterval(async () => {
            respotCount++;
            if (respotCount > 3) {
              clearInterval(interval);
              return;
            }
            try {
              // Read latest spot data from DB
              const u = db.prepare('SELECT last_spot_data FROM users WHERE telegram_id = ?').get(ctx.from.id);
              if (!u || !u.last_spot_data) {
                clearInterval(interval); // Spot was deleted
                return;
              }
              const latestSpot = JSON.parse(u.last_spot_data);
              if (!latestSpot.autoRespot) {
                clearInterval(interval); // Auto-respot cancelled manually
                return;
              }
              
              const latestFreq = String(latestSpot.freq).replace(/[^0-9.]/g, '');
              const newSpotId = await potaApi.postSpot({
                activator: latestSpot.callsign,
                frequency: latestFreq,
                mode: latestSpot.mode,
                reference: latestSpot.reference,
                spotter: spotter,
                comments: latestSpot.comment
              });
              if (newSpotId && newSpotId > 0) {
                db.prepare(`
                  INSERT INTO spots (spot_id, callsign, reference, frequency, mode, comment, source, msg_id)
                  VALUES (?, ?, ?, ?, ?, ?, 'bot_respot', ?)
                `).run(newSpotId, latestSpot.callsign, latestSpot.reference, latestFreq, latestSpot.mode, latestSpot.comment, msg.message_id);
              }
            } catch(e) {
              console.error('Auto-respot error:', e.message);
            }
          }, 10 * 60 * 1000);
        }
      } else {
        console.error(`[POTA API] Failed to post spot: ${s.callsign} @ ${s.reference}`);
      }
      
    } catch (err) {
      console.error('Failed to send spot to channel', err.message);
      await ctx.reply(`❌ Ошибка при публикации спота: ${err.message}`, { reply_markup: getMainMenu(ctx) });
    }
    
    return ctx.scene.leave();
  }
);

spotWizard.command('cancel', async (ctx) => {
  await ctx.scene.leave();
  return ctx.reply('🚫 Оформление спота отменено.', { reply_markup: getMainMenu(ctx) });
});

spotWizard.hears(/^(отмена|отменить|cancel|\/cancel)$/i, async (ctx) => {
  await ctx.scene.leave();
  return ctx.reply('🚫 Оформление спота отменено.', { reply_markup: getMainMenu(ctx) });
});