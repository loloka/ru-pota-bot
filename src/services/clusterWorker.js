import { potaApi } from '../api/potaApi.js';
import db from '../db/database.js';
import { pinManager } from './pinManager.js';
import { getBandFromKHz } from '../bot/commands/onair.js';
import { getBaseCallsign, isBroadcastMutedCallsign, getMutedBroadcastCallsigns } from '../bot/utils.js';
import { locationService } from './locationService.js';
import { formatSpotTimeUtc, buildSpotTimeLine } from './spotTime.js';
import { getParkDisplayInfo, getParkSpotTitleHtml } from './parkDisplayService.js';
import dotenv from 'dotenv';
dotenv.config();

const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_MS || '60000', 10);
const ACTIVITY_CHANNEL_ID = process.env.ACTIVITY_CHANNEL_ID;
const RDA_BROADCAST_CHAT_ID = process.env.RDA_BROADCAST_CHAT_ID;
const ALLOWED_PREFIXES = (process.env.ALLOWED_PREFIXES || 'RU-,BY-,KZ-').split(',').map(p => p.trim());
const CLUSTER_SPOT_COOLDOWN_MINUTES = parseInt(process.env.CLUSTER_SPOT_COOLDOWN_MINUTES || '30', 10);
const SPOT_COOLDOWN_MS = CLUSTER_SPOT_COOLDOWN_MINUTES * 60 * 1000;

/**
 * Whitelist of official Russian RDA region prefixes (85 federal subjects + 4 new regions)
 * Reference: https://rdaward.ru/?p=rda_top
 */
export const VALID_RDA_PREFIXES = new Set([
  'AB', 'AL', 'AM', 'AO', 'AR', 'BA', 'BL', 'BR', 'BU', 'CB', 'CH', 'CK', 'CT',
  'DA', 'DO', 'ER', 'GA', 'HE', 'HK', 'HM', 'IN', 'IR', 'IV', 'KB', 'KC', 'KD',
  'KE', 'KG', 'KI', 'KK', 'KL', 'KM', 'KN', 'KO', 'KP', 'KR', 'KS', 'KT', 'KU',
  'LG', 'LN', 'LP', 'LU', 'MA', 'MD', 'MG', 'MO', 'MS', 'MU', 'NN', 'NO', 'NS',
  'NV', 'OB', 'OM', 'OR', 'PE', 'PK', 'PM', 'PR', 'PS', 'RA', 'RO', 'SA', 'SE',
  'SL', 'SM', 'SO', 'SP', 'SR', 'ST', 'SV', 'TA', 'TB', 'TL', 'TM', 'TN', 'TO',
  'TS', 'TU', 'TV', 'TY', 'UD', 'UL', 'VG', 'VL', 'VN', 'VO', 'VR', 'YA', 'YN',
  'YR', 'ZP'
]);

/**
 * Extracts and formats RDA district code(s) from spot comments or dedicated RDA field.
 * Supports multiple districts (e.g. "RDA: MO-01, MO-02", "RDA MO-01/MO-02", "RDA MO-01/02", "РДА МО-01, МО-02").
 * Prevents false positives from RBN decibels (e.g. "6 dB 21 WPM") and strictly validates region prefixes.
 */
export const extractRdaCode = (comments = '', isDedicatedRdaField = false) => {
  if (!comments) return null;
  const str = String(comments).trim();
  if (!str) return null;

  // Check if RDA marker is present OR if this is an explicit dedicated RDA field
  const hasRdaMarker = /(?:^|[\s,.\(\[\/#])(?:RDA|РДА)[:\s#=\-\/]/i.test(str) || /(?:^|[\s,.\(\[\/#])(?:RDA|РДА)$/i.test(str);
  if (!hasRdaMarker && !isDedicatedRdaField) {
    // If not from dedicated field, require at least one RDA/РДА mention
    return null;
  }

  const cyrToLat = {
    'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'У': 'Y', 'Х': 'X'
  };
  const normalized = str.toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, ch => cyrToLat[ch] || ch);

  // Match all RDA district patterns (single, multiple via commas, slashes, spaces: "MO-01", "MO-01, MO-02", "MO-01/02", "MO-01/MO-02")
  const regex = /\b([A-Z]{2})[-_\s]?([0-9]{2}(?:\/[0-9]{2})*)\b/g;
  const found = [];
  let m;
  while ((m = regex.exec(normalized)) !== null) {
    const prefix = m[1];
    const distNum = m[2];
    if (VALID_RDA_PREFIXES.has(prefix)) {
      const code = prefix + '-' + distNum;
      if (!found.includes(code)) {
        found.push(code);
      }
    }
  }

  if (found.length === 0) return null;
  return found.join(', ');
};

/**
 * Forwards spot to official RDA community group/channel if RDA_BROADCAST_CHAT_ID is set.
 * Automatically deletes previous spot of the same activator to avoid clutter and throttles rapid duplicates.
 */
export const forwardSpotToRdaChannel = async (telegramClient, msg, rdaCode, meta = {}) => {
  if (!rdaCode || !RDA_BROADCAST_CHAT_ID || !telegramClient) return false;
  try {
    let rdaTarget = RDA_BROADCAST_CHAT_ID;
    if (rdaTarget && !rdaTarget.startsWith('-100') && !rdaTarget.startsWith('@') && /^[0-9-]+$/.test(rdaTarget)) {
      rdaTarget = rdaTarget.startsWith('-') ? '-100' + rdaTarget.substring(1) : '-100' + rdaTarget;
    } else if (rdaTarget && rdaTarget.includes('t.me/')) {
      rdaTarget = '@' + rdaTarget.split('t.me/')[1].replace('/', '');
    }

    let callsign = meta.callsign || meta.activatorCall || '';
    if (!callsign) {
      const match = msg.match(/(?:profile\/|<b>)([A-Z0-9/]+)(?:<\/a>|<\/b>)/i);
      if (match) callsign = match[1];
    }
    if (callsign) {
      callsign = callsign.toUpperCase().trim();
    }

    const now = Date.now();

    // Check existing spot in RDA channel for this activator
    if (callsign) {
      try {
        const prevSpot = db.prepare('SELECT message_id, chat_id, reference, frequency, mode, created_at FROM rda_broadcast_spots WHERE callsign = ?').get(callsign);
        if (prevSpot) {
          const isSameFreq = !meta.freq || String(meta.freq) === String(prevSpot.frequency);
          const isSameMode = !meta.mode || String(meta.mode).toUpperCase() === String(prevSpot.mode).toUpperCase();
          const isSameRef = !meta.reference || String(meta.reference).toUpperCase() === String(prevSpot.reference).toUpperCase();
          const ageMs = now - prevSpot.created_at;

          // Duplicate throttle: if exact same frequency, mode and park within 2.5 minutes (150s), skip duplicate (never throttle QRT announcements or manual skipThrottle)
          if (!meta.skipThrottle && !meta.isQrt && isSameFreq && isSameMode && isSameRef && ageMs < 150000) {
            console.log(`\x1b[33m[RDA Broadcast]\x1b[0m ⏸️ Пропуск дублирующего спота ${callsign} в RDA-канал (кулдаун: прошло ${Math.round(ageMs/1000)}с)`);
            return false;
          }

          // Activator changed frequency, mode, or renewed after cooldown -> Delete previous spot from RDA channel!
          if (prevSpot.message_id) {
            try {
              await telegramClient.deleteMessage(prevSpot.chat_id || rdaTarget, prevSpot.message_id);
              console.log(`\x1b[35m[RDA Broadcast]\x1b[0m 🧹 Удален предыдущий спот ${callsign} из RDA-канала (msg ${prevSpot.message_id})`);
            } catch (delErr) {
              // Message might have already been deleted
            }
          }
        }
      } catch (dbErr) {
        console.warn('[RDA Broadcast] DB check error:', dbErr.message);
      }
    }

    const sent = await telegramClient.sendMessage(rdaTarget, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
    console.log(`\x1b[34m[Broadcast]\x1b[0m 🏷️ Спот с RDA ${rdaCode} ретранслирован в RDA-канал (${rdaTarget}, msg ${sent.message_id})`);

    // Record active post in SQLite (skipped for one-off manual /rda sends)
    if (!meta.skipDbSave && callsign && sent?.message_id) {
      try {
        db.prepare(`
          INSERT INTO rda_broadcast_spots (callsign, message_id, chat_id, reference, frequency, mode, rda_code, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(callsign) DO UPDATE SET
            message_id = excluded.message_id,
            chat_id = excluded.chat_id,
            reference = excluded.reference,
            frequency = excluded.frequency,
            mode = excluded.mode,
            rda_code = excluded.rda_code,
            created_at = excluded.created_at
        `).run(callsign, sent.message_id, String(rdaTarget), meta.reference || '', String(meta.freq || ''), meta.mode || '', rdaCode || meta.rda || '', now);
      } catch (saveErr) {
        console.warn('[RDA Broadcast] DB save error:', saveErr.message);
      }
    }

    return true;
  } catch (rdaErr) {
    console.warn('[Broadcast Warning] ⚠️ Ошибка отправки в RDA-канал:', rdaErr.message);
    return false;
  }
};

/**
 * Broadcast QRT notice to RDA community channel, replacing previous active spot
 */
export const forwardQrtToRdaChannel = async (telegramClient, callsign, details = {}) => {
  if (!callsign || !telegramClient) return false;
  let rdaTarget = RDA_BROADCAST_CHAT_ID;
  if (!rdaTarget) return false;

  if (rdaTarget && !rdaTarget.startsWith('-100') && !rdaTarget.startsWith('@') && /^[0-9-]+$/.test(rdaTarget)) {
    rdaTarget = rdaTarget.startsWith('-') ? '-100' + rdaTarget.substring(1) : '-100' + rdaTarget;
  } else if (rdaTarget && rdaTarget.includes('t.me/')) {
    rdaTarget = '@' + rdaTarget.split('t.me/')[1].replace('/', '');
  }

  const cleanCall = callsign.toUpperCase().trim();
  let prevSpot = null;
  try {
    prevSpot = db.prepare('SELECT message_id, chat_id, reference, frequency, mode, rda_code FROM rda_broadcast_spots WHERE callsign = ?').get(cleanCall);
  } catch (dbErr) {
    console.warn('[RDA QRT] DB error:', dbErr.message);
  }

  const rda = details.rdaCode || details.rda || prevSpot?.rda_code || '';
  // Only broadcast QRT to RDA channel if station was actually spotted in RDA channel or has an explicit RDA code
  if (!prevSpot && !rda) {
    return false;
  }

  const targetChatId = prevSpot?.chat_id || rdaTarget;

  // 1. Delete previous active spot from RDA channel so only the QRT announcement remains
  if (prevSpot && prevSpot.message_id) {
    try {
      await telegramClient.deleteMessage(targetChatId, prevSpot.message_id);
      console.log(`\x1b[35m[RDA Broadcast]\x1b[0m 🧹 Удален активный спот ${cleanCall} из RDA-канала перед QRT (msg ${prevSpot.message_id})`);
    } catch (delErr) {
      // Message might have already been deleted
    }
  }

  // 2. Format QRT announcement for RDA channel
  const parkRef = details.reference || prevSpot?.reference || '';
  const parkTitleHtml = getParkSpotTitleHtml(parkRef, details.parkName || '').titleHtml;
  const parkInfo = parkTitleHtml ? ` — ${parkTitleHtml}` : '';
  const rdaBadge = rda ? ` | 🏷️ <b>RDA: ${rda}</b>` : '';
  const sourceTag = details.sourceTag || 'RU-POTA Hub';

  const qrtMsg = `🛑 <b>СЕССИЯ В ЭФИРЕ ЗАВЕРШЕНА (QRT)</b>\n\n` +
                 `📻 Оператор: <b>${cleanCall}</b>\n` +
                 (parkRef ? `🏞️ Парк: <b>${parkRef}</b>${parkInfo}${rdaBadge}\n` : '') +
                 `🌲 <i>Спасибо за активацию! Всем 73 & 44!</i>\n\n` +
                 `📱 <i>Отправлено через ${sourceTag}</i>`;

  // 3. Send QRT message to RDA channel
  try {
    const sent = await telegramClient.sendMessage(targetChatId, qrtMsg, { parse_mode: 'HTML', disable_web_page_preview: true });
    console.log(`\x1b[35m[RDA Broadcast]\x1b[0m 🛑 Спот QRT для ${cleanCall} опубликован в RDA-канал (${targetChatId}, msg ${sent.message_id})`);

    // 4. Update rda_broadcast_spots with the QRT message ID
    db.prepare(`
      INSERT INTO rda_broadcast_spots (callsign, message_id, chat_id, reference, frequency, mode, rda_code, created_at)
      VALUES (?, ?, ?, ?, 'QRT', 'QRT', ?, ?)
      ON CONFLICT(callsign) DO UPDATE SET
        message_id = excluded.message_id,
        chat_id = excluded.chat_id,
        reference = excluded.reference,
        frequency = 'QRT',
        mode = 'QRT',
        rda_code = excluded.rda_code,
        created_at = excluded.created_at
    `).run(cleanCall, sent.message_id, String(targetChatId), parkRef, rda, Date.now());

    return true;
  } catch (sendErr) {
    console.warn('[RDA QRT Warning] ⚠️ Не удалось отправить QRT в RDA-канал:', sendErr.message);
    return false;
  }
};

/**
 * Clean up spot from RDA community channel when station goes QRT
 */
export const deleteSpotFromRdaChannel = async (telegramClient, callsign) => {
  if (!callsign || !RDA_BROADCAST_CHAT_ID || !telegramClient) return false;
  try {
    const cleanCall = callsign.toUpperCase().trim();
    const prevSpot = db.prepare('SELECT message_id, chat_id FROM rda_broadcast_spots WHERE callsign = ?').get(cleanCall);
    if (prevSpot && prevSpot.message_id) {
      try {
        await telegramClient.deleteMessage(prevSpot.chat_id, prevSpot.message_id);
        console.log(`\x1b[35m[RDA Broadcast]\x1b[0m 🛑 Спот ${cleanCall} удален из RDA-канала при QRT (msg ${prevSpot.message_id})`);
      } catch (delErr) {}
      db.prepare('DELETE FROM rda_broadcast_spots WHERE callsign = ?').run(cleanCall);
      return true;
    }
  } catch (err) {
    console.warn('[RDA Broadcast] QRT deletion error:', err.message);
  }
  return false;
};

// In-memory cache of recent broadcasts to throttle repetitive RBN skimmers
// Keys stored:
// - `${callKey}@${ref}:${band}:${mode}` -> timestamp in ms
// - `${callKey}@${ref}:${roundedFreq}`   -> timestamp in ms
// - `${callKey}@${ref}:${band}:ANY`     -> timestamp in ms (for automated RBN skimmers)
const recentBroadcasts = new Map();

/**
 * Normalizes frequency string to float with 1 decimal place
 */
export const normalizeFreq = (freq) => {
  if (!freq) return 0;
  const num = parseFloat(String(freq).replace(',', '.'));
  return isNaN(num) ? 0 : Math.round(num * 10) / 10;
};

const escapeHtml = (str = '') => String(str)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

/**
 * Formats the spot comment line and adds the POTA API `spotter` callsign when it is
 * not already present in the comment. RBN spots include "via <skimmer>-#" in the
 * comment itself, while human spots (pota.app, GridTracker, web) store the callsign
 * only in the separate `spotter` field; without it the post has no attribution.
 */
export const formatSpotComment = (spot = {}) => {
  const comment = String(spot.comments || '').trim();
  const spotter = String(spot.spotter || '').trim();

  if (!comment) {
    return spotter ? `👤 Споттер: ${escapeHtml(spotter)}` : '';
  }

  const spotterInComment = spotter && comment.toLowerCase().includes(spotter.toLowerCase());
  const spotterTag = spotter && !spotterInComment ? ` [${escapeHtml(spotter)}]` : '';
  return `📝 ${escapeHtml(comment)}${spotterTag}`;
};

/**
 * Intelligent mode detector for spots with missing, generic or comment-specified modes
 */
export const detectMode = (rawMode, comments = '', freqKHz = 0) => {
  let mode = (rawMode || '').toUpperCase().trim();
  const comm = (comments || '').toLowerCase();

  // 1. Detect from comments if mode is empty, generic or contradicts
  if (!mode || mode === 'DIGI' || mode === 'OTHER') {
    if (/\bft[-_]?8\b/i.test(comm)) return 'FT8';
    if (/\bft[-_]?4\b/i.test(comm)) return 'FT4';
    if (/\b(cw|телеграф)\b/i.test(comm)) return 'CW';
    if (/\b(ssb|usb|lsb|телефон)\b/i.test(comm)) return 'SSB';
    if (/\b(fm|чм)\b/i.test(comm)) return 'FM';
    if (/\b(am|ам)\b/i.test(comm)) return 'AM';
    if (/\b(rtty|psk|jt65|js8)\b/i.test(comm)) return 'DIGI';
  }

  // 2. Detect from standard dial frequency if mode is still missing
  if (!mode) {
    const roundedFreq = Math.round(Number(freqKHz));
    // Standard FT8 frequencies (kHz)
    const ft8Freqs = [1840, 3573, 5357, 7074, 10136, 14074, 18100, 21074, 24915, 28074, 50313, 70154, 144174];
    if (ft8Freqs.includes(roundedFreq)) return 'FT8';

    // Standard FT4 frequencies (kHz)
    const ft4Freqs = [3575, 7047, 10140, 14080, 18104, 21140, 24919, 28180, 50318];
    if (ft4Freqs.includes(roundedFreq)) return 'FT4';

    // CW segments vs SSB segments
    if (roundedFreq >= 7000 && roundedFreq <= 7040) return 'CW';
    if (roundedFreq >= 14000 && roundedFreq <= 14070) return 'CW';
    if (roundedFreq >= 10100 && roundedFreq <= 10130) return 'CW';
    if (roundedFreq >= 21000 && roundedFreq <= 21070) return 'CW';
    if (roundedFreq >= 28000 && roundedFreq <= 28070) return 'CW';

    return 'SSB';
  }

  // Normalize formatting
  if (mode === 'FT-8') return 'FT8';
  if (mode === 'FT-4') return 'FT4';

  return mode;
};

/**
 * Dispatch notification to both Telegram bot DM and SQLite user_notifications for TMA Live Feed
 */
function dispatchSubscriberNotification(telegramClient, userId, spot, notifType, title, htmlMsg) {
  // 1. Record to SQLite user_notifications for TMA Live Feed & Web inbox (clean text without HTML tags)
  try {
    const locResolved = locationService.resolveLocation(spot.locationDesc || '', spot.reference || '');
    const locParts = [];
    if (locResolved.flag && locResolved.flag !== '🌐') locParts.push(locResolved.flag);
    if (locResolved.countryName) locParts.push(locResolved.countryName);
    if (locResolved.regionName) locParts.push(locResolved.regionName);
    const cleanLoc = locParts.length > 0 ? locParts.join(' • ') : '';

    const parkDisplay = getParkDisplayInfo(spot.reference, spot.name);
    const parkLabel = parkDisplay.name
      ? `${parkDisplay.name}${parkDisplay.type ? ` (${parkDisplay.type})` : ''}`
      : '';
    const cleanMsg = [
      parkLabel,
      cleanLoc,
      spot.spotTime ? formatSpotTimeUtc(spot.spotTime) : '',
      formatSpotComment(spot)
    ].filter(Boolean).join(' • ') || (htmlMsg ? htmlMsg.replace(/<[^>]+>/g, '').replace(/🌐\s*POTA Cluster Spot\s*/i, '').trim() : '');

    db.prepare(`
      INSERT INTO user_notifications (user_id, type, title, message, callsign, reference, frequency, mode, spot_time)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      notifType,
      title,
      cleanMsg,
      spot.activator || '',
      spot.reference || '',
      String(spot.frequency || ''),
      spot.mode || '',
      spot.spotTime || new Date().toISOString()
    );

    // Keep last 100 notifications per user
    db.prepare(`
      DELETE FROM user_notifications 
      WHERE id NOT IN (
        SELECT id FROM user_notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100
      ) AND user_id = ?
    `).run(userId, userId);
  } catch (err) {
    // Non-critical if DB write fails
  }

  // 2. Dispatch Telegram DM if telegramClient is provided and valid user
  if (telegramClient && userId > 0) {
    telegramClient.sendMessage(userId, `${title}\n\n${htmlMsg}`, { parse_mode: 'HTML', disable_web_page_preview: true })
      .then(() => {
        console.log(`\x1b[35m[Notification]\x1b[0m 🔔 Уведомление отправлено пользователю ${userId}`);
      })
      .catch((e) => {
        console.warn(`\x1b[31m[Notification Warning]\x1b[0m Ошибка отправки подписчику ${userId}:`, e.message);
      });
  }
}

export const startClusterWorker = (telegramClient) => {
  const intervalSec = Math.round(POLL_INTERVAL_MS / 1000);
  console.log(`\x1b[36m[Cluster Worker]\x1b[0m 🚀 Запущен воркер кластера (опрос каждые ${intervalSec}с, кулдаун RBN: ${CLUSTER_SPOT_COOLDOWN_MINUTES}м, фильтр: \x1b[33m${ALLOWED_PREFIXES.join(', ')}\x1b[0m)`);

  const mutedList = getMutedBroadcastCallsigns();
  if (mutedList.length > 0) {
    console.log(`\x1b[36m[Cluster Worker]\x1b[0m 🔇 Исключены из трансляции в канал/группу: \x1b[35m${mutedList.join(', ')}\x1b[0m`);
  }

  if (RDA_BROADCAST_CHAT_ID) {
    console.log(`\x1b[36m[Cluster Worker]\x1b[0m 🏷️ Ретрансляция RDA-спотов включена в чат: \x1b[32m${RDA_BROADCAST_CHAT_ID}\x1b[0m`);
  }

  const pollCluster = async () => {
    try {
      // Memory cleanup: purge entries older than 2 hours
      const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
      for (const [key, time] of recentBroadcasts.entries()) {
        if (time < twoHoursAgo) {
          recentBroadcasts.delete(key);
        }
      }

      const spots = await potaApi.getSpots();
      if (!Array.isArray(spots) || spots.length === 0) return;
      
      let processedCount = 0;

      for (const spot of spots) {
        // 1. GEO Filter (Check reference prefix)
        const ref = (spot.reference || '').toUpperCase().trim();
        const isAllowed = ALLOWED_PREFIXES.some(prefix => ref.startsWith(prefix));
        if (!isAllowed) continue;

        // 2. Deduplication Check by spotId
        if (!spot.spotId) continue; 
        
        const checkStmt = db.prepare('SELECT id FROM spots WHERE spot_id = ?');
        if (checkStmt.get(spot.spotId)) {
          continue; // Already processed this spot
        }

        // 3. Normalization & Anti-Spam Throttling (RBN skimmer flood protection)
        const rawActivator = (spot.activator || '').toUpperCase().trim();
        const baseActivator = rawActivator.replace(/\/(P|M|MM|AM|[0-9])$/i, '');
        const callKey = baseActivator || rawActivator;

        const freq = spot.frequency || '';
        const numFreq = normalizeFreq(freq);
        const roundedFreq = Math.round(numFreq);
        const band = getBandFromKHz(freq);
        const mode = detectMode(spot.mode, spot.comments, numFreq);
        const isQrt = /\bQRT\b/i.test(spot.comments || '');
        const isRbn = /RBN|skimmer/i.test(spot.comments || '') || /RBN/i.test(spot.spotter || '');

        // 3. Check if callsign is muted from public channel and group broadcast (e.g. active Arctic expeditions)
        const baseCall = getBaseCallsign(spot.activator);
        const isMuted = isBroadcastMutedCallsign(spot.activator) || isBroadcastMutedCallsign(callKey) || isBroadcastMutedCallsign(baseCall);

        if (isMuted) {
          console.log(`\x1b[33m[Cluster Spot]\x1b[0m 🔇 Пропуск трансляции в канал/группу для экспедиции \x1b[1m${rawActivator}\x1b[0m @ \x1b[33m${ref}\x1b[0m (${band} ${mode}, ${spot.frequency} kHz) [в списке исключений]`);

          // Save to DB so we don't reprocess this spotId on subsequent cycles
          try {
            db.prepare(`
              INSERT INTO spots (spot_id, callsign, reference, frequency, mode, comment, source, msg_id)
              VALUES (?, ?, ?, ?, ?, ?, 'cluster_muted', NULL)
            `).run(spot.spotId, rawActivator, ref, spot.frequency || '', mode, spot.comments || '', null);
          } catch (e) {}

          // Notify personal subscribers (if any user specifically subscribed to this callsign or park in PM)
          const actLink = `<a href="https://next.pota.app/profile/${encodeURIComponent(baseCall)}">${spot.activator}</a>`;
          const refLink = `<a href="https://next.pota.app/park/${ref}">${ref}</a>`;
          const parkTitleHtml = getParkSpotTitleHtml(ref, spot.name).titleHtml;
          const parkTitleLine = parkTitleHtml ? ` — ${parkTitleHtml}` : '';
          const msg = `🌐 <b>POTA Cluster Spot</b>\n` +
                      `${buildSpotTimeLine(spot.spotTime)}\n` +
                      `📻 <b>${actLink}</b> @ 🏞️ <b>${refLink}</b>${parkTitleLine}\n` +
                      `⚙️ Freq: ${spot.frequency} kHz | ${mode}\n` +
                      formatSpotComment(spot);

          const callsignSubscribers = db.prepare(`
            SELECT s.telegram_id 
            FROM subscriptions s
            LEFT JOIN users u ON u.telegram_id = s.telegram_id
            WHERE s.type = ? AND (s.target = ? OR s.target = ?) AND (u.notifications_enabled IS NULL OR u.notifications_enabled = 1)
          `).all('callsign', rawActivator, callKey);
          const parkSubscribers = db.prepare(`
            SELECT s.telegram_id 
            FROM subscriptions s
            LEFT JOIN users u ON u.telegram_id = s.telegram_id
            WHERE s.type = ? AND s.target = ? AND (u.notifications_enabled IS NULL OR u.notifications_enabled = 1)
          `).all('park', ref.toUpperCase());

          const notificationsMap = new Map();
          for (const sub of callsignSubscribers) {
            notificationsMap.set(sub.telegram_id, {
              type: 'callsign_spotted',
              title: `🚨 Ваш отслеживаемый позывной ${spot.activator} в эфире!`,
              msg
            });
          }
          for (const sub of parkSubscribers) {
            if (!notificationsMap.has(sub.telegram_id)) {
              notificationsMap.set(sub.telegram_id, {
                type: 'park_spotted',
                title: `🏞 Новая активность в отслеживаемом парке ${ref}!`,
                msg
              });
            }
          }
          for (const [userId, item] of notificationsMap.entries()) {
            dispatchSubscriberNotification(telegramClient, userId, spot, item.type, item.title, item.msg);
          }

          continue; // Complete skip from public broadcast and RBN skimmer throttling logs
        }

        // 4. Anti-Spam Throttling (RBN skimmer flood protection for broadcasted stations)
        const throttleKey = `${callKey}@${ref}:${band}:${mode}`;
        const freqKey = roundedFreq > 0 ? `${callKey}@${ref}:${roundedFreq}` : null;
        const anyBandKey = `${callKey}@${ref}:${band}:ANY`;

        const now = Date.now();
        let lastBroadcastTime = Math.max(
          recentBroadcasts.get(throttleKey) || 0,
          freqKey ? (recentBroadcasts.get(freqKey) || 0) : 0,
          isRbn ? (recentBroadcasts.get(anyBandKey) || 0) : 0
        );

        // If not found in-memory (e.g. after bot restart), check recent spots in SQLite
        if (!lastBroadcastTime) {
          try {
            const recentRows = db.prepare(`
              SELECT created_at, frequency, mode, source 
              FROM spots 
              WHERE (callsign = ? OR callsign = ? OR callsign LIKE ?)
                AND reference = ? 
                AND source NOT IN ('cluster_muted', 'cluster_throttled')
                AND msg_id IS NOT NULL
              ORDER BY id DESC 
              LIMIT 10
            `).all(rawActivator, callKey, `${callKey}/%`, ref);

            for (const row of recentRows) {
              const rowBand = getBandFromKHz(row.frequency);
              const rowFreqNum = normalizeFreq(row.frequency);
              const rowRoundedFreq = Math.round(rowFreqNum);
              const rowMode = detectMode(row.mode, '', rowFreqNum);

              const isSameMode = (rowBand === band && rowMode === mode);
              const isSameFreq = (roundedFreq > 0 && Math.abs(rowRoundedFreq - roundedFreq) <= 5);
              const isSameBandRbn = (isRbn && rowBand === band);
              const isLocalOrigin = (row.source !== 'cluster');

              if (isSameMode || isSameFreq || isSameBandRbn || (isLocalOrigin && rowBand === band)) {
                const dateStr = (row.created_at || '').includes('T') ? row.created_at : (row.created_at || '').replace(' ', 'T') + 'Z';
                const rowTime = new Date(dateStr).getTime();
                if (!isNaN(rowTime) && rowTime > lastBroadcastTime) {
                  lastBroadcastTime = rowTime;
                }
              }
            }
          } catch (e) {
            // Non-critical fallback
          }
        }

        const elapsedMs = now - lastBroadcastTime;
        if (!isQrt && lastBroadcastTime > 0 && elapsedMs < SPOT_COOLDOWN_MS) {
          // Throttled! Repetitive skimmer spot on same band & mode or echo of our own local spot
          const minsAgo = Math.max(1, Math.round(elapsedMs / 60000));
          console.log(`\x1b[33m[Cluster Spot]\x1b[0m ⏳ Пропуск повторного/эхо-спота для \x1b[1m${rawActivator}\x1b[0m @ \x1b[33m${ref}\x1b[0m (${band} ${mode}, ${roundedFreq} kHz, через ${minsAgo}м при кулдауне ${CLUSTER_SPOT_COOLDOWN_MINUTES}м)`);

          // Record into SQLite as cluster_throttled so we never reprocess this spotId
          try {
            db.prepare(`
              INSERT INTO spots (spot_id, callsign, reference, frequency, mode, comment, source, msg_id)
              VALUES (?, ?, ?, ?, ?, ?, 'cluster_throttled', NULL)
            `).run(spot.spotId, rawActivator, ref, freq, mode, spot.comments || '', null);
          } catch (e) {}

          continue; // Suppress broadcast and notifications
        }

        processedCount++;
        console.log(`\x1b[32m[Cluster Spot]\x1b[0m 📻 Новый спот: \x1b[1m${spot.activator}\x1b[0m @ \x1b[33m${ref}\x1b[0m (${band} ${mode}, ${spot.frequency} kHz)`);

        // 5. Format and Broadcast to Activity Channel
        const actLink = `<a href="https://next.pota.app/profile/${encodeURIComponent(baseCall)}">${spot.activator}</a>`;
        const refLink = `<a href="https://next.pota.app/park/${ref}">${ref}</a>`;
        const locResolved = locationService.resolveLocation(spot.locationDesc || '', ref);
        const locParts = [];
        if (locResolved.flag && locResolved.flag !== '🌐') locParts.push(locResolved.flag);
        if (locResolved.countryName) locParts.push(locResolved.countryName);
        if (locResolved.regionName) locParts.push(locResolved.regionName);
        const locLine = locParts.length > 0 ? `\n📍 <b>${locParts.join(' • ')}</b>` : '';
        const parkTitleHtml = getParkSpotTitleHtml(ref, spot.name).titleHtml;
        const parkTitle = parkTitleHtml ? ` — ${parkTitleHtml}` : '';
        const rdaCode = extractRdaCode(spot.comments);
        const rdaBadge = rdaCode ? ` | 🏷️ <b>RDA: ${rdaCode}</b>` : '';

        const msg = `🌐 <b>POTA Cluster Spot</b>\n` +
                    `${buildSpotTimeLine(spot.spotTime)}\n` +
                    `📻 <b>${actLink}</b> @ 🏞️ <b>${refLink}</b>${parkTitle}${locLine}\n` +
                    `⚙️ Freq: ${spot.frequency} kHz | ${mode}${rdaBadge}\n` +
                    formatSpotComment(spot);

        let msgId = null;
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
          const sentMsg = await telegramClient.sendMessage(channelId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
          msgId = sentMsg.message_id;
          console.log(`\x1b[34m[Broadcast]\x1b[0m 📢 Спот ${spot.activator} опубликован в канал`);

          // Optional RDA group/channel forwarding
          let targetRdaCode = rdaCode;
          let isAlreadyQrtInRda = false;
          if (isQrt) {
            try {
              const prev = db.prepare('SELECT frequency, rda_code FROM rda_broadcast_spots WHERE callsign = ?').get(spot.activator);
              if (prev) {
                if (prev.frequency === 'QRT') isAlreadyQrtInRda = true;
                if (!targetRdaCode && prev.rda_code) targetRdaCode = prev.rda_code;
              }
            } catch (e) {}
          }

          if (targetRdaCode && !isAlreadyQrtInRda) {
            await forwardSpotToRdaChannel(telegramClient, msg, targetRdaCode, {
              callsign: spot.activator,
              reference: spot.reference,
              freq: spot.frequency,
              mode,
              isQrt
            });
          }

          // Unpin earlier pinned spots for this station in channel so pins don't stack up
          try {
            const prevPinned = db.prepare(`
              SELECT p.message_id 
              FROM pinned_spots p
              JOIN spots s ON s.msg_id = p.message_id
              WHERE p.chat_id = ? AND p.status = 'pinned' AND (s.callsign = ? OR s.callsign = ? OR s.callsign LIKE ?)
            `).all(String(channelId), rawActivator, callKey, `${callKey}/%`);

            for (const row of prevPinned) {
              await pinManager.unpinSpotNow(telegramClient, channelId, row.message_id);
            }
          } catch (pinErr) {}

          if (!isQrt) {
            // Pin spot silently in channel, schedule auto-unpin, and clean up Telegram's pin service message
            await pinManager.pinSpotInChannel(telegramClient, channelId, msgId);
          }
        } catch (e) {
          console.error(`\x1b[31m[Broadcast Error]\x1b[0m Не удалось отправить спот в канал:`, e.message);
        }

        // 5. Save to DB to prevent duplicate processing (and save msgId for web panel deletion)
        const insertStmt = db.prepare(`
          INSERT INTO spots (spot_id, callsign, reference, frequency, mode, comment, source, msg_id)
          VALUES (?, ?, ?, ?, ?, ?, 'cluster', ?)
        `);
        insertStmt.run(spot.spotId, rawActivator, ref, spot.frequency || '', mode, spot.comments || '', msgId);
        
        // Update last broadcast timestamps (by band+mode, exact frequency, and any-band for RBN)
        const broadcastTime = Date.now();
        recentBroadcasts.set(throttleKey, broadcastTime);
        if (freqKey) {
          recentBroadcasts.set(freqKey, broadcastTime);
        }
        recentBroadcasts.set(anyBandKey, broadcastTime);

        // 6. Notify Subscribed Users (Callsigns and Parks, matching base callsign too)
        const callsignSubscribers = db.prepare(`
          SELECT s.telegram_id 
          FROM subscriptions s
          LEFT JOIN users u ON u.telegram_id = s.telegram_id
          WHERE s.type = ? AND (s.target = ? OR s.target = ?) AND (u.notifications_enabled IS NULL OR u.notifications_enabled = 1)
        `).all('callsign', rawActivator, callKey);
        const parkSubscribers = db.prepare(`
          SELECT s.telegram_id 
          FROM subscriptions s
          LEFT JOIN users u ON u.telegram_id = s.telegram_id
          WHERE s.type = ? AND s.target = ? AND (u.notifications_enabled IS NULL OR u.notifications_enabled = 1)
        `).all('park', ref.toUpperCase());

        // Merge subscribers and track the reasons for notification
        const notificationsMap = new Map();

        for (const sub of callsignSubscribers) {
          notificationsMap.set(sub.telegram_id, {
            type: 'callsign_spotted',
            title: `🚨 Ваш отслеживаемый позывной ${spot.activator} в эфире!`,
            msg
          });
        }

        for (const sub of parkSubscribers) {
          if (!notificationsMap.has(sub.telegram_id)) {
            notificationsMap.set(sub.telegram_id, {
              type: 'park_spotted',
              title: `🏞 Новая активность в отслеживаемом парке ${ref}!`,
              msg
            });
          }
        }

        for (const [userId, item] of notificationsMap.entries()) {
          dispatchSubscriberNotification(telegramClient, userId, spot, item.type, item.title, item.msg);
        }
      }
    } catch (error) {
      console.warn(`\x1b[33m[Cluster Worker]\x1b[0m ⚠️ Ошибка цикла опроса: ${error.message}`);
    }
  };

  // Run immediately on start
  pollCluster();
  
  // Then schedule loop
  setInterval(pollCluster, POLL_INTERVAL_MS);
};
