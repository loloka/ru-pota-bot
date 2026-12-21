import { 
  checkProfile, 
  SCAM_PATTERNS, 
  isUserApproved, 
  logBlockedUser, 
  isUserBlockedInDb,
  pendingCaptchas,
  escapeHtml,
  formatDurationRu,
  getAllowedBridgeBots,
  isBridgeMessage
} from './src/bot/middlewares/antiSpam.js';
import { normalizeChatId } from './src/bot/middlewares/chatFilter.js';
import { detectMode, normalizeFreq, formatSpotComment } from './src/services/clusterWorker.js';
import db from './src/db/database.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`❌ FAIL: ${message}`);
    failed++;
  }
}

console.log('--- 🛡️ RUNNING RU-POTA SHIELD TESTS ---');

// 1. Echelon 1: Profile Face-Control Tests
console.log('\n[1] Testing Profile Face-Control (checkProfile)...');

// Arabic / Farsi / Urdu
const arabicUser = { first_name: 'محمد', last_name: 'علي' };
assert(checkProfile(arabicUser).isSpam === true, 'Blocks Arabic name');

// Asian glyphs (Chinese / Japanese / Korean)
const asianUser = { first_name: '币安', last_name: '客服' };
assert(checkProfile(asianUser).isSpam === true, 'Blocks Chinese/Asian glyphs');

// Links in name
const linkUser = { first_name: 'Join', last_name: 't.me/cryptopumps' };
assert(checkProfile(linkUser).isSpam === true, 'Blocks links in name');

const httpUser = { first_name: 'Earn https://free-money.xyz', last_name: '' };
assert(checkProfile(httpUser).isSpam === true, 'Blocks http links in name');

// Standalone @ handle in name
const atUser = { first_name: 'Subscribe @scamchannel', last_name: 'Now' };
assert(checkProfile(atUser).isSpam === true, 'Blocks @ handle in name');

// Commercial / spam stop-words in name
const cryptoUser = { first_name: 'Crypto King', last_name: 'Signals' };
assert(checkProfile(cryptoUser).isSpam === true, 'Blocks "crypto" in name');

const casinoUser = { first_name: 'Казино Вулкан', last_name: 'Бонус' };
assert(checkProfile(casinoUser).isSpam === true, 'Blocks "casino/казино" in name');

const earnUser = { first_name: 'Заработок Онлайн', last_name: '' };
assert(checkProfile(earnUser).isSpam === true, 'Blocks "заработок" in name');

// Legitimate radio amateur profiles
const hamUser1 = { first_name: 'Иван', last_name: 'Иванов', username: 'r9ogl' };
assert(checkProfile(hamUser1).isSpam === false, 'Allows regular Russian name');

const hamUser2 = { first_name: 'Michael', last_name: 'RA3AAA/P', username: 'mikhail_ham' };
assert(checkProfile(hamUser2).isSpam === false, 'Allows regular English/Callsign name');

// 2. Echelon 2: Interactive Smart Captcha logic
console.log('\n[2] Testing Smart Captcha & pendingCaptchas Map...');
const mockUserId = 12345678;
const mockTimer = setTimeout(() => {}, 100000);
pendingCaptchas.set(mockUserId, {
  timer: mockTimer,
  messageId: 42,
  chatId: -100123,
  member: { id: mockUserId, first_name: 'Newbie' }
});

assert(pendingCaptchas.has(mockUserId), 'Captcha timer registered in Map');
clearTimeout(mockTimer);
pendingCaptchas.delete(mockUserId);
assert(!pendingCaptchas.has(mockUserId), 'Captcha timer cleared from Map');

assert(formatDurationRu(180) === '3 минут', 'Formats 180 seconds to "3 минут"');
assert(formatDurationRu(60) === '1 минуты', 'Formats 60 seconds to "1 минуты"');
assert(formatDurationRu(120) === '2 минут', 'Formats 120 seconds to "2 минут"');
assert(formatDurationRu(45) === '45 сек.', 'Formats 45 seconds to "45 сек."');

// 3. Echelon 3: Sandbox Links Guard Tests
console.log('\n[3] Testing Sandbox Links Quarantine Logic...');
function checkNewbieLinks(text, entities = [], isForward = false) {
  const hasUrlEntity = entities.some(e => e.type === 'url' || e.type === 'text_link');
  const hasRawLink = /(?:https?:\/\/|t\.me\/|telegram\.me\/)/i.test(text);
  const hasChannelMention = entities.some(e => {
    if (e.type === 'mention') {
      const mentionText = text.substring(e.offset, e.offset + e.length).toLowerCase().replace('@', '');
      return mentionText !== 'ru_pota_bot';
    }
    return false;
  });
  return hasUrlEntity || hasRawLink || isForward || hasChannelMention;
}

assert(checkNewbieLinks('Подписывайтесь на https://t.me/channel') === true, 'Catches raw t.me link');
assert(checkNewbieLinks('Посетите наш сайт', [{ type: 'text_link', offset: 0, length: 17 }]) === true, 'Catches entity text_link');
assert(checkNewbieLinks('Привет всем!', [], true) === true, 'Catches forwarded post');
assert(checkNewbieLinks('Вопрос к @scambot', [{ type: 'mention', offset: 9, length: 8 }]) === true, 'Catches external @mention');
assert(checkNewbieLinks('Бот доступен тут: @ru_pota_bot', [{ type: 'mention', offset: 18, length: 12 }]) === false, 'Allows official @ru_pota_bot mention');
assert(checkNewbieLinks('Всем привет, я начинающий радиолюбитель!') === false, 'Allows clean newcomer message');

// 3b. Bridge Bots Exemption Tests (MaxTelegramBridgeBot)
console.log('\n[3b] Testing Bridge Bot Exemptions (MaxTelegramBridgeBot)...');
assert(getAllowedBridgeBots().includes('maxtelegrambridgebot'), 'Default allowed bridges contains maxtelegrambridgebot');

const bridgeMsgDirect = { from: { username: 'MaxTelegramBridgeBot' }, message: { text: 'Hello from Max with link https://example.com' } };
assert(isBridgeMessage(bridgeMsgDirect) === true, 'Recognizes direct message from MaxTelegramBridgeBot');

const bridgeMsgViaBot = { from: { id: 12345, username: 'someuser' }, message: { via_bot: { username: 'MaxTelegramBridgeBot' }, text: 'Look at https://pota.app' } };
assert(isBridgeMessage(bridgeMsgViaBot) === true, 'Recognizes message sent via inline MaxTelegramBridgeBot');

const bridgeMsgForward = { from: { id: 12345 }, message: { forward_from: { username: 'MaxTelegramBridgeBot' }, text: 'Forwarded link https://example.com' } };
assert(isBridgeMessage(bridgeMsgForward) === true, 'Recognizes message forwarded from MaxTelegramBridgeBot');

const bridgeMsgTag = { from: { id: 12345 }, message: { text: '[Max] User: Check this link https://pota.app via @MaxTelegramBridgeBot' } };
assert(isBridgeMessage(bridgeMsgTag) === true, 'Recognizes bridge signature via @MaxTelegramBridgeBot');

const regularUserMsg = { from: { id: 12345, username: 'regular_ham' }, message: { text: 'Just a normal link https://example.com' } };
assert(isBridgeMessage(regularUserMsg) === false, 'Does not exempt regular user messages');

// Mentioning @MaxTelegramBridgeBot should not be treated as spam channel mention
function checkMentionExemption(text, entities = []) {
  const botUsername = 'ru_pota_bot';
  const bridges = getAllowedBridgeBots();
  return entities.some(e => {
    if (e.type === 'mention') {
      const mentionText = text.substring(e.offset, e.offset + e.length).toLowerCase().replace('@', '');
      return mentionText !== botUsername && !bridges.includes(mentionText);
    }
    return false;
  });
}
assert(checkMentionExemption('Привет @MaxTelegramBridgeBot', [{ type: 'mention', offset: 7, length: 21 }]) === false, 'Allows @MaxTelegramBridgeBot mention without penalty');
assert(checkMentionExemption('Заходи на @spammer_channel', [{ type: 'mention', offset: 10, length: 16 }]) === true, 'Still catches real spam channel mention');

// 4. Echelon 4: Scam Stop-Phrases Regex Tests
console.log('\n[4] Testing Scam Text Patterns...');

const scamText1 = 'Срочно требуются сотрудники на удаленную работу';
assert(SCAM_PATTERNS.some(p => p.test(scamText1)), 'Matches "требуются сотрудники"');

const scamText2 = 'Ежедневный пассивный доход и криптовалюта для всех';
assert(SCAM_PATTERNS.some(p => p.test(scamText2)), 'Matches "пассивный доход"');

const scamText3 = 'Выплата от 50000 руб в день, пиши в лс';
assert(SCAM_PATTERNS.some(p => p.test(scamText3)), 'Matches "выплата от \\d" and "пиши в лс"');

const cleanRadioText = 'Всем 73! Сегодня активировал RU-0001 на 7120 SSB, спасибо за споты!';
assert(!SCAM_PATTERNS.some(p => p.test(cleanRadioText)), 'Clean radio ham message is not flagged');

// 5. Database & Blocked Users Logging Tests
console.log('\n[5] Testing Database Blocked Users Table & Whitelist...');

const testTgId = 999888777;
// Clean test record if exists
db.prepare('DELETE FROM blocked_users WHERE telegram_id = ?').run(testTgId);

logBlockedUser({
  telegramId: testTgId,
  firstName: 'Spam',
  lastName: 'Bot',
  username: 'spambot999',
  reason: 'profile_face_control',
  details: 'Арабская вязь в профиле',
  action: 'banned'
});

const isBlocked = isUserBlockedInDb(testTgId);
assert(isBlocked === true, 'User is recognized as blocked in DB');

const blockedRow = db.prepare('SELECT * FROM blocked_users WHERE telegram_id = ?').get(testTgId);
assert(blockedRow !== undefined && blockedRow.reason === 'profile_face_control', 'Record correctly stored in blocked_users');

// Clean up test record
db.prepare('DELETE FROM blocked_users WHERE telegram_id = ?').run(testTgId);
assert(isUserBlockedInDb(testTgId) === false, 'User cleaned up from blocked_users');

// Test escapeHtml
assert(escapeHtml('<script>alert("xss")</script>') === '&lt;script&gt;alert("xss")&lt;/script&gt;', 'HTML properly escaped');

// 6. Chat ID Normalization Tests
console.log('\n[6] Testing Chat ID Normalization (normalizeChatId)...');
assert(normalizeChatId('-3462574175') === '-1003462574175', 'Normalizes -3462574175 to -1003462574175');
assert(normalizeChatId('-1003462574175') === '-1003462574175', 'Preserves already normalized -100 ID');
assert(normalizeChatId('3462574175') === '-1003462574175', 'Prepends -100 to positive chat ID string');
assert(normalizeChatId('@rupota_chat') === '@rupota_chat', 'Leaves @usernames intact');

// 7. Cluster Worker Smart Mode & Frequency Normalization Tests
console.log('\n[7] Testing Cluster Spot Mode & Frequency Detection...');
assert(normalizeFreq('14074.0') === 14074, 'Normalizes 14074.0 kHz to 14074');
assert(normalizeFreq('14074,0') === 14074, 'Normalizes comma frequency 14074,0 to 14074');
assert(normalizeFreq('7120') === 7120, 'Preserves integer frequency');

// Mode detection from comments
assert(detectMode('', 'ft-8', 14074) === 'FT8', 'Detects FT8 from "ft-8" in comments when mode is empty');
assert(detectMode('DIGI', 'FT8 via WSJT-X', 14074) === 'FT8', 'Overwrites generic DIGI mode with FT8 from comments');
assert(detectMode('', 'QSO 7020 cw', 7020) === 'CW', 'Detects CW from comments');
assert(detectMode('', 'ssb 59', 7120) === 'SSB', 'Detects SSB from comments');

// Mode detection from dial frequencies
assert(detectMode('', '', 14074) === 'FT8', 'Detects FT8 from standard 14074 kHz dial frequency');
assert(detectMode('', '', 7074) === 'FT8', 'Detects FT8 from standard 7074 kHz dial frequency');
assert(detectMode('', '', 14080) === 'FT4', 'Detects FT4 from standard 14080 kHz dial frequency');
assert(detectMode('', '', 7025) === 'CW', 'Detects CW from 7025 kHz band segment');
assert(detectMode('', '', 14200) === 'SSB', 'Detects SSB from 14200 kHz band segment');
assert(detectMode('FT-8', '', 14074) === 'FT8', 'Normalizes FT-8 to FT8');

// Spotter attribution in comment line
assert(
  formatSpotComment({ comments: 'RBN -11 dB via W5ZN-#', spotter: 'W5ZN-#' }) === '📝 RBN -11 dB via W5ZN-#',
  'Does not duplicate spotter already mentioned in RBN comment'
);
assert(
  formatSpotComment({ comments: 'FT8  Sent: -17  Rcvd: -12  Distance: 4151 km', spotter: 'KE0RVP' }) === '📝 FT8  Sent: -17  Rcvd: -12  Distance: 4151 km [KE0RVP]',
  'Appends spotter callsign to GridTracker comment without "via"'
);
assert(
  formatSpotComment({ comments: '', spotter: 'M0KDZ' }) === '👤 Споттер: M0KDZ',
  'Shows spotter line when comment is empty'
);
assert(formatSpotComment({ comments: 'FT8', spotter: '' }) === '📝 FT8', 'Leaves comment unchanged without spotter');
assert(formatSpotComment({}) === '', 'Returns empty string without comment and spotter');
assert(
  formatSpotComment({ comments: 'CW <test> & QRM', spotter: 'R9OGL' }) === '📝 CW &lt;test&gt; &amp; QRM [R9OGL]',
  'Escapes HTML special chars in comment and spotter tag'
);

// 8. Spot Pinning & Group Auto-Deletion (pinManager)
console.log('\n[8] Testing Spot Pinning & Group Auto-Deletion (pinManager)...');
const { isChannelChat, pinManager } = await import('./src/services/pinManager.js');

const originalChannelId = process.env.ACTIVITY_CHANNEL_ID;
process.env.ACTIVITY_CHANNEL_ID = '-1003954691719';

assert(isChannelChat('-1003954691719') === true, 'isChannelChat identifies channel by exact -100 ID');
assert(isChannelChat('3954691719') === true, 'isChannelChat identifies channel without -100 prefix');
assert(isChannelChat('-1004485477242') === false, 'isChannelChat identifies discussion/main group as non-channel');

const unpinnedCalls = [];
const deletedCalls = [];
const mockTelegramClient = {
  unpinChatMessage: async (chatId, messageId) => {
    unpinnedCalls.push({ chatId: String(chatId), messageId: Number(messageId) });
  },
  deleteMessage: async (chatId, messageId) => {
    deletedCalls.push({ chatId: String(chatId), messageId: Number(messageId) });
  }
};

// Test unpin in channel: must UNPIN, but NEVER DELETE
await pinManager.unpinSpotNow(mockTelegramClient, '-1003954691719', 101);
assert(unpinnedCalls.some(c => c.chatId === '-1003954691719' && c.messageId === 101), 'Unpins spot in activity channel');
assert(!deletedCalls.some(c => c.chatId === '-1003954691719'), 'Does NOT delete spot in activity channel (preserved in channel history)');

// Test unpin in discussion/main group: must UNPIN AND DELETE
await pinManager.unpinSpotNow(mockTelegramClient, '-1004485477242', 202);
assert(unpinnedCalls.some(c => c.chatId === '-1004485477242' && c.messageId === 202), 'Unpins spot in group');
assert(deletedCalls.some(c => c.chatId === '-1004485477242' && c.messageId === 202), 'Deletes spot message in group to keep chat clean');

// Test linked forwarded spot cleanup in discussion group when channel spot is unpinned
pinManager.scheduleSpotUnpin(mockTelegramClient, '-1003954691719', 301, 60000, 301); // Channel spot
pinManager.scheduleSpotUnpin(mockTelegramClient, '-1004485477242', 302, 60000, 301); // Linked group forward
await pinManager.unpinSpotNow(mockTelegramClient, '-1003954691719', 301);

assert(unpinnedCalls.some(c => c.chatId === '-1004485477242' && c.messageId === 302), 'Unpins linked forwarded spot in group when channel spot unpins');
assert(deletedCalls.some(c => c.chatId === '-1004485477242' && c.messageId === 302), 'Deletes linked forwarded spot in group when channel spot unpins');

// Test cleanupChannelServiceMessages: NEVER send dummy messages to channel
let sentMessagesCount = 0;
const mockChannelClient = {
  sendMessage: async (chatId, text) => {
    sentMessagesCount++;
    return { message_id: 999 };
  },
  getChat: async () => ({ pinned_message: { message_id: 301 } }),
  deleteMessage: async (chatId, messageId) => {
    deletedCalls.push({ chatId: String(chatId), messageId: Number(messageId) });
  },
  unpinChatMessage: async () => {},
  unpinAllChatMessages: async () => {}
};

await pinManager.cleanupChannelServiceMessages(mockChannelClient);
assert(sentMessagesCount === 0, 'cleanupChannelServiceMessages NEVER sends dummy probe messages (no broom emoji in channel)');

// Test permanent pin (msg 25) protection and restore
const { getPermanentChannelPinId } = await import('./src/services/pinManager.js');
assert(getPermanentChannelPinId() === 25, 'getPermanentChannelPinId resolves permanent post 25 for activity channel');

const pinnedCalls = [];
const mockRestoreClient = {
  getChat: async () => ({ pinned_message: null }), // nothing pinned currently!
  pinChatMessage: async (chatId, messageId) => {
    pinnedCalls.push({ chatId: String(chatId), messageId: Number(messageId) });
  },
  deleteMessage: async () => {}
};

await pinManager.ensurePermanentChannelPin(mockRestoreClient);
assert(pinnedCalls.some(c => c.chatId === '-1003954691719' && c.messageId === 25), 'ensurePermanentChannelPin automatically restores permanent post 25 when unpinned');

// 7. Testing Muted Broadcast Callsigns (Expedition Spam Prevention)
console.log('\n[7] Testing Muted Broadcast Callsigns (isBroadcastMutedCallsign)...');
const { isBroadcastMutedCallsign } = await import('./src/bot/utils.js');

// Save original env
const origMutedEnv = process.env.IGNORED_BROADCAST_CALLSIGNS;
delete process.env.IGNORED_BROADCAST_CALLSIGNS;

// Default tests (RI1FJZ)
assert(isBroadcastMutedCallsign('RI1FJZ') === true, 'Default mutes exact RI1FJZ');
assert(isBroadcastMutedCallsign('ri1fjz') === true, 'Case-insensitive: mutes ri1fjz');
assert(isBroadcastMutedCallsign('RI1FJZ/P') === true, 'Mutes portable slash RI1FJZ/P');
assert(isBroadcastMutedCallsign('RI1FJZ/M') === true, 'Mutes mobile slash RI1FJZ/M');
assert(isBroadcastMutedCallsign('RI1FJZ/1') === true, 'Mutes district slash RI1FJZ/1');
assert(isBroadcastMutedCallsign('R1/RI1FJZ') === true, 'Mutes prefix slash R1/RI1FJZ');
assert(isBroadcastMutedCallsign('R1/RI1FJZ/P') === true, 'Mutes complex slash R1/RI1FJZ/P');
assert(isBroadcastMutedCallsign('R2BBX') === false, 'Allows regular station R2BBX');
assert(isBroadcastMutedCallsign('UN7ECA/P') === false, 'Allows regular portable UN7ECA/P');
assert(isBroadcastMutedCallsign('') === false, 'Handles empty callsign gracefully');
assert(isBroadcastMutedCallsign(null) === false, 'Handles null callsign gracefully');

// Custom comma-separated env
process.env.IGNORED_BROADCAST_CALLSIGNS = 'DP0GVN, RI1FJZ, R9OGL/TEST';
assert(isBroadcastMutedCallsign('DP0GVN') === true, 'Mutes custom configured DP0GVN');
assert(isBroadcastMutedCallsign('DP0GVN/MM') === true, 'Mutes custom configured DP0GVN/MM');
assert(isBroadcastMutedCallsign('RI1FJZ') === true, 'Still mutes RI1FJZ in custom list');
assert(isBroadcastMutedCallsign('R2BBX') === false, 'Still allows unmuted R2BBX');

// Empty env explicitly disables env mute (tests DB persistence)
process.env.IGNORED_BROADCAST_CALLSIGNS = '';
assert(isBroadcastMutedCallsign('RI1FJZ') === false, 'Empty IGNORED_BROADCAST_CALLSIGNS disables env mute');

// 8. Database-backed Muted Callsigns (Web Admin integration)
console.log('\n[8] Testing Database-backed Muted Callsigns (SQLite)...');
try {
  db.prepare('DELETE FROM muted_broadcast_callsigns WHERE callsign = ?').run('R0TEST');
  db.prepare('INSERT INTO muted_broadcast_callsigns (callsign, reason) VALUES (?, ?)').run('R0TEST', 'Web Admin Test');
  assert(isBroadcastMutedCallsign('R0TEST') === true, 'Mutes callsign added to SQLite table');
  assert(isBroadcastMutedCallsign('R0TEST/P') === true, 'Mutes slashed variation of SQLite callsign');
  assert(isBroadcastMutedCallsign('r0test') === true, 'Case-insensitive match for SQLite callsign');
  
  db.prepare('DELETE FROM muted_broadcast_callsigns WHERE callsign = ?').run('R0TEST');
  assert(isBroadcastMutedCallsign('R0TEST') === false, 'Unmutes after deletion from SQLite table');
} catch (e) {
  assert(false, `SQLite muted test error: ${e.message}`);
}

// Restore env
if (originalChannelId) {
  process.env.ACTIVITY_CHANNEL_ID = originalChannelId;
} else {
  delete process.env.ACTIVITY_CHANNEL_ID;
}

if (origMutedEnv !== undefined) {
  process.env.IGNORED_BROADCAST_CALLSIGNS = origMutedEnv;
} else {
  delete process.env.IGNORED_BROADCAST_CALLSIGNS;
}

console.log(`\n--- TEST RESULTS: ${passed} PASSED, ${failed} FAILED ---`);
process.exit(failed > 0 ? 1 : 0);
