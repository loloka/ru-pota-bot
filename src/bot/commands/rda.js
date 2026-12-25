import crypto from 'crypto';
import db from '../../db/database.js';
import { extractRdaCode, forwardSpotToRdaChannel } from '../../services/clusterWorker.js';
import { resolveRdaForPark } from '../../services/rdaService.js';
import { locationService } from '../../services/locationService.js';
import { buildSpotTimeLine } from '../../services/spotTime.js';
import { getParkSpotTitleHtml } from '../../services/parkDisplayService.js';
import { getBaseCallsign } from '../utils.js';

const PENDING_PICK_TTL_MS = 15 * 60 * 1000;
const pendingRdaPicks = new Map();

const escapeHtml = (s) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/**
 * Parses a single or combined RDA value into an ordered list of distinct codes.
 * Supports "MA-01/MO-01", "MA-01, MO-01", "NS-03/04" and "NS-03/NS-04".
 */
export function parseRdaCodeList(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    const merged = [];
    for (const item of value) {
      for (const code of parseRdaCodeList(item)) {
        if (!merged.includes(code)) merged.push(code);
      }
    }
    return merged;
  }

  const raw = String(value).trim();
  if (!raw) return [];

  const extracted = extractRdaCode(raw, true);
  if (!extracted) return [];

  const codes = [];
  for (const chunk of extracted.split(',')) {
    const token = chunk.trim();
    if (!token) continue;

    const match = token.match(/^([A-Z]{2})-(\d{2})((?:\/\d{2})*)$/);
    if (match) {
      const prefix = match[1];
      const numbers = [match[2], ...match[3].split('/').filter(Boolean)];
      for (const num of numbers) {
        const code = `${prefix}-${num}`;
        if (!codes.includes(code)) codes.push(code);
      }
    } else if (!codes.includes(token)) {
      codes.push(token);
    }
  }

  return codes;
}

/**
 * Converts resolver output { code, name } into selectable RDA options.
 * Resolver names are joined in the same order as codes via " / ".
 */
export function buildRdaOptions(resolvedRda) {
  if (!resolvedRda) return [];
  const codes = parseRdaCodeList(resolvedRda.code);
  const names = resolvedRda.name ? String(resolvedRda.name).split(/\s+\/\s+/) : [];
  const namesAligned = names.length === codes.length;

  return codes.map((code, index) => ({
    code,
    name: namesAligned ? names[index] : (codes.length === 1 ? names.join(' / ') : ''),
  }));
}

function truncateButtonText(text, maxLength = 60) {
  const str = String(text || '');
  return str.length > maxLength ? `${str.slice(0, maxLength - 1)}…` : str;
}

export function buildRdaPickKeyboard(token, options = []) {
  const keyboard = options.map((option) => [{
    text: truncateButtonText(option.name ? `${option.code} — ${option.name}` : option.code),
    callback_data: `rda_pick:${token}:${option.code}`,
  }]);
  keyboard.push([{ text: '❌ Отмена', callback_data: `rda_pick:${token}:cancel` }]);
  return { inline_keyboard: keyboard };
}

export function buildRdaPickMessage(spot, options = []) {
  const parkTitleHtml = getParkSpotTitleHtml(spot.potaRef, spot.parkName || '').titleHtml;
  const title = parkTitleHtml ? ` — ${parkTitleHtml}` : '';
  const lines = [
    '🏷️ <b>Выберите район RDA</b>',
    '',
    `📻 <b>${escapeHtml(spot.callsign)}</b> @ 🏞️ <b>${escapeHtml(spot.potaRef)}</b>${title}`,
    'У парка несколько районов RDA. Выберите именно тот, в котором работает активатор:',
    '',
  ];
  for (const option of options) {
    lines.push(`• <code>${escapeHtml(option.code)}</code>${option.name ? ` — ${escapeHtml(option.name)}` : ''}`);
  }
  return lines.join('\n');
}

export function buildRdaSpotMessage(spot, rdaCode, rdaName = '') {
  const baseCall = getBaseCallsign(spot.callsign) || spot.callsign;
  const actLink = `<a href="https://next.pota.app/profile/${encodeURIComponent(baseCall)}">${escapeHtml(spot.callsign)}</a>`;
  const refLink = `<a href="https://next.pota.app/park/${encodeURIComponent(spot.potaRef)}">${escapeHtml(spot.potaRef)}</a>`;

  const locResolved = locationService.resolveLocation('', spot.potaRef);
  const locParts = [];
  if (locResolved.flag && locResolved.flag !== '🌐') locParts.push(locResolved.flag);
  if (locResolved.countryName) locParts.push(locResolved.countryName);
  if (locResolved.regionName) locParts.push(locResolved.regionName);
  const locLine = locParts.length > 0 ? `\n📍 <b>${escapeHtml(locParts.join(' • '))}</b>` : '';

  const parkTitleHtml = getParkSpotTitleHtml(spot.potaRef, spot.parkName || '').titleHtml;
  const parkTitleLine = parkTitleHtml ? ` — ${parkTitleHtml}` : '';
  const freqModeParts = [];
  if (spot.freq) freqModeParts.push(`Freq: ${escapeHtml(spot.freq)} kHz`);
  if (spot.mode) freqModeParts.push(escapeHtml(spot.mode));
  const freqLine = freqModeParts.length > 0 ? `\n⚙️ ${freqModeParts.join(' | ')}` : '';
  const rdaLine = `\n🏷️ <b>RDA: ${escapeHtml(rdaCode)}</b>${rdaName ? ` (${escapeHtml(rdaName)})` : ''}`;
  const commentLine = spot.comment ? `\n📝 ${escapeHtml(spot.comment)}` : '';

  return (
    `🌐 <b>POTA Cluster Spot</b>\n` +
    `${buildSpotTimeLine(spot.sourceTimeMs)}\n` +
    `📻 <b>${actLink}</b> @ 🏞️ <b>${refLink}</b>${parkTitleLine}${locLine}${freqLine}${rdaLine}${commentLine}`
  );
}

export async function forwardManualRdaSpot(telegram, spot, rdaCode, rdaName = '') {
  const msg = buildRdaSpotMessage(spot, rdaCode, rdaName);
  return forwardSpotToRdaChannel(telegram, msg, rdaCode, {
    callsign: spot.callsign,
    reference: spot.potaRef,
    freq: spot.freq,
    mode: spot.mode,
    skipThrottle: true,
    skipDbSave: true,
  });
}

function cleanupExpiredPicks(now = Date.now()) {
  for (const [key, entry] of pendingRdaPicks.entries()) {
    if (!entry || now - entry.createdAt > PENDING_PICK_TTL_MS) {
      pendingRdaPicks.delete(key);
    }
  }
}

function isAdmin(ctx) {
  const adminId = process.env.ADMIN_ID;
  return Boolean(ctx.from && adminId && ctx.from.id.toString() === String(adminId));
}

// Admin-only command to manually forward a spot to RDA_BROADCAST_CHAT_ID (one-off, no DB tracking)
export async function rdaHandler(ctx) {
  if (!isAdmin(ctx)) {
    return ctx.reply('⛔ Команда доступна только администратору бота.');
  }

  if (!process.env.RDA_BROADCAST_CHAT_ID) {
    return ctx.reply('❌ Переменная окружения RDA_BROADCAST_CHAT_ID не настроена.');
  }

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

  const sourceTimeMs = ctx.message?.reply_to_message?.date
    ? ctx.message.reply_to_message.date * 1000
    : Date.now();

  const spot = { callsign, potaRef, freq, mode, parkName, comment, sourceTimeMs };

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
      const options = buildRdaOptions(resolvedRda);

      if (options.length === 0) {
        return ctx.reply(`❌ Не удалось определить RDA для ${potaRef || callsign}. Укажите вручную: /rda XX-00`);
      }

      if (options.length > 1) {
        cleanupExpiredPicks();
        let token = crypto.randomBytes(4).toString('hex');
        while (pendingRdaPicks.has(`${ctx.from.id}:${token}`)) {
          token = crypto.randomBytes(4).toString('hex');
        }
        pendingRdaPicks.set(`${ctx.from.id}:${token}`, {
          spot,
          options,
          createdAt: Date.now(),
        });

        return ctx.reply(buildRdaPickMessage(spot, options), {
          parse_mode: 'HTML',
          reply_markup: buildRdaPickKeyboard(token, options),
        });
      }

      rdaCode = options[0].code;
      rdaName = options[0].name || '';
    }
  }

  if (!rdaCode) {
    return ctx.reply(`❌ Не удалось определить RDA для ${potaRef || callsign}. Укажите вручную: /rda XX-00`);
  }

  const sentOk = await forwardManualRdaSpot(ctx.telegram, spot, rdaCode, rdaName);

  if (sentOk) {
    return ctx.reply(`✅ Спот ${callsign} (${potaRef}) отправлен в RDA-информер: ${rdaCode}`);
  }
  return ctx.reply('❌ Не удалось отправить спот в RDA-информер. Проверьте логи бота.');
}

// Handles inline selection of the specific RDA district for a multi-RDA park.
export async function rdaPickHandler(ctx) {
  if (!isAdmin(ctx)) {
    return ctx.answerCbQuery('Только администратор');
  }

  const token = ctx.match?.[1];
  const choice = ctx.match?.[2];
  const key = `${ctx.from.id}:${token}`;
  const pending = pendingRdaPicks.get(key);
  const originalText = ctx.callbackQuery?.message?.text || '';

  if (!pending || Date.now() - pending.createdAt > PENDING_PICK_TTL_MS) {
    pendingRdaPicks.delete(key);
    await ctx.answerCbQuery('Выбор устарел');
    try {
      await ctx.editMessageText(`${originalText}\n\n⌛ Сессия выбора RDA истекла. Повторите команду /rda.`, {
        parse_mode: 'HTML',
        reply_markup: undefined,
      });
    } catch (_) {}
    return;
  }

  if (choice === 'cancel') {
    pendingRdaPicks.delete(key);
    await ctx.answerCbQuery('Отменено');
    try {
      await ctx.editMessageText(`${originalText}\n\n🚫 Отправка в RDA-информер отменена.`, {
        parse_mode: 'HTML',
        reply_markup: undefined,
      });
    } catch (_) {}
    return;
  }

  const option = pending.options.find((item) => item.code === choice);
  if (!option) {
    return ctx.answerCbQuery('Некорректный район RDA');
  }

  pendingRdaPicks.delete(key);

  try {
    await ctx.answerCbQuery(`Выбран ${option.code}`);
    const sentOk = await forwardManualRdaSpot(ctx.telegram, pending.spot, option.code, option.name);
    const resultLine = sentOk
      ? `✅ Спот ${escapeHtml(pending.spot.callsign)} (${escapeHtml(pending.spot.potaRef)}) отправлен в RDA-информер: ${escapeHtml(option.code)}`
      : '❌ Не удалось отправить спот в RDA-информер. Проверьте логи бота.';
    await ctx.editMessageText(`${originalText}\n\n${resultLine}`, {
      parse_mode: 'HTML',
      reply_markup: undefined,
    });
  } catch (err) {
    console.error('[RDA Pick] error:', err.message);
    try { await ctx.answerCbQuery(`Ошибка: ${err.message}`); } catch (_) {}
  }
}
