import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db/database.js';
import { getOoptBoundary, getOoptDetails, getRussianPotaParks } from './ooptService.js';
import { lookupParkDetails } from './parkLookupService.js';
import { getOfficialWebsiteSnapshot } from './potaBulkLinksService.js';
import { getInactivePark } from './potaParkStatusService.js';
import { escapeHtml } from './webAuthService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PARKS_UPLOAD_DIR = path.resolve(__dirname, '../../data/uploads/parks');
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB

const POTA_REF_REGEX = /^[A-Z0-9]{1,4}-\d{4,5}$/;
const VALID_STATUSES = new Set(['pending', 'approved', 'rejected']);
const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]+$/;

function ensureUploadDir() {
  if (!fs.existsSync(PARKS_UPLOAD_DIR)) {
    fs.mkdirSync(PARKS_UPLOAD_DIR, { recursive: true });
  }
}

function normalizePotaRef(rawRef) {
  if (rawRef === null || rawRef === undefined) return null;
  const cleaned = String(rawRef).trim().toUpperCase();
  if (!cleaned) return null;
  return POTA_REF_REGEX.test(cleaned) ? cleaned : null;
}

function normalizeOoptNid(rawNid) {
  if (rawNid === null || rawNid === undefined || rawNid === '') return null;
  const num = Number.parseInt(String(rawNid).trim(), 10);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function normalizeCallsign(rawCallsign) {
  return String(rawCallsign || '').trim().toUpperCase();
}

function cleanOptionalText(value, maxLen = 1000) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function safeJsonParse(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function normalizeOoptRecord(row) {
  if (!row) return null;
  return {
    ...row,
    bbox: safeJsonParse(row.bbox, null),
    documents: safeJsonParse(row.documents, []),
    nested_oopt: safeJsonParse(row.nested_oopt, null),
    clusters: safeJsonParse(row.clusters, null),
    international_status: safeJsonParse(row.international_status, row.international_status || null),
  };
}

/**
 * Resolves canonical (potaRef, ooptNid) pair using oopt_registry when one side is given.
 */
export function resolveCanonicalIdentifiers({ potaRef = null, ooptNid = null } = {}) {
  let ref = normalizePotaRef(potaRef);
  let nid = normalizeOoptNid(ooptNid);

  if (nid && !ref) {
    const row = db.prepare('SELECT pota_ref FROM oopt_registry WHERE nid = ?').get(nid);
    if (row?.pota_ref) {
      ref = normalizePotaRef(row.pota_ref);
    }
  } else if (ref && !nid) {
    const row = db.prepare(`
      SELECT nid FROM oopt_registry
      WHERE UPPER(pota_ref) = ?
      ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC
      LIMIT 1
    `).get(ref);
    if (row?.nid) {
      nid = row.nid;
    }
  }

  return { potaRef: ref, ooptNid: nid };
}

/**
 * Resolves combined Park (POTA) + OOPT data by potaRef or ooptNid.
 * Lazily fetches OOPT details if documents IS NULL and falls back cleanly for unmatched POTA parks.
 */
export async function resolveParkAndOopt(params = {}) {
  const {
    potaRef: rawPotaRef = null,
    ooptNid: rawOoptNid = null,
    includeLookup = true,
    includeDetails = true,
    includeBoundary = true,
    userCallsign = '',
    tgUserId = null,
    lookupTimeoutMs = 7000,
  } = params;

  const { potaRef, ooptNid } = resolveCanonicalIdentifiers({
    potaRef: rawPotaRef,
    ooptNid: rawOoptNid,
  });

  if (!potaRef && !ooptNid) {
    return null;
  }

  // 1. Load OOPT base record
  let ooptRow = null;
  if (ooptNid) {
    ooptRow = db.prepare('SELECT * FROM oopt_registry WHERE nid = ?').get(ooptNid) || null;
  }

  // 2. Load local POTA parks dataset match
  let russianParks = null;
  let potaPark = null;
  if (potaRef) {
    try {
      russianParks = getRussianPotaParks();
      potaPark = russianParks.find(p => String(p.reference || '').toUpperCase() === potaRef) || null;
    } catch (err) {
      console.warn('[ParkCommunity] Failed to load Russian POTA parks dataset:', err.message);
    }
  }

  // 3. Parallel live/cached lookups (POTA API + OOPT lazy details + OOPT boundary)
  const lookupPromise = (includeLookup && potaRef)
    ? lookupParkDetails(potaRef, {
        cachedParks: russianParks,
        userCallsign,
        tgUserId,
        timeoutMs: lookupTimeoutMs,
      }).catch((err) => {
        console.warn(`[ParkCommunity] lookupParkDetails(${potaRef}) failed:`, err.message);
        return null;
      })
    : Promise.resolve(null);

  const shouldFetchDetails = Boolean(ooptRow && includeDetails);
  const detailsPromise = shouldFetchDetails
    ? (ooptRow.documents === null || ooptRow.documents === undefined || !ooptRow.lat || !ooptRow.lon || !ooptRow.bbox
        ? getOoptDetails(ooptRow.nid).catch((err) => {
            console.warn(`[ParkCommunity] getOoptDetails(${ooptRow.nid}) failed:`, err.message);
            return ooptRow;
          })
        : Promise.resolve(ooptRow))
    : Promise.resolve(ooptRow);

  const boundaryPromise = (ooptRow && includeBoundary)
    ? getOoptBoundary(ooptRow.nid).catch((err) => {
        console.warn(`[ParkCommunity] getOoptBoundary(${ooptRow.nid}) failed:`, err.message);
        return null;
      })
    : Promise.resolve(null);

  const [potaLookup, rawOoptDetails, boundary] = await Promise.all([
    lookupPromise,
    detailsPromise,
    boundaryPromise,
  ]);

  const oopt = normalizeOoptRecord(rawOoptDetails);
  const hasOopt = Boolean(oopt);
  const hasPota = Boolean(potaPark || potaLookup);

  if (!hasOopt && !hasPota) {
    return null;
  }

  // For parks matched with the Russian OOPT registry, prefer the validated OOPT point
  // (it is checked against the official boundary polygon); POTA coordinates are only a fallback.
  const pickValidCoord = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n !== 0 ? n : null;
  };
  const lat = pickValidCoord(oopt?.lat) ?? pickValidCoord(potaLookup?.lat) ?? pickValidCoord(potaPark?.lat) ?? boundary?.minprirodaLat ?? null;
  const lon = pickValidCoord(oopt?.lon) ?? pickValidCoord(potaLookup?.lon) ?? pickValidCoord(potaPark?.lon) ?? boundary?.minprirodaLon ?? null;
  const title = potaLookup?.name || potaPark?.name || oopt?.title || potaRef || `ООПТ #${ooptNid}`;
  const region = potaLookup?.region || potaPark?.region || oopt?.rf_subjects || oopt?.ate || '';
  const officialWebsite = potaRef ? getOfficialWebsiteSnapshot(potaRef) : null;
  const inactiveRow = potaRef ? getInactivePark(potaRef) : null;
  const inactiveFromPota = potaLookup && potaLookup.potaActive === false;
  const inactive = Boolean(inactiveRow || inactiveFromPota);
  const inactiveReason = inactiveRow?.reason || (inactiveFromPota ? 'inactive_in_pota' : null);

  return {
    potaRef,
    ooptNid,
    hasOopt,
    hasPota,
    title,
    region,
    officialWebsite,
    inactive,
    inactiveReason,
    lat,
    lon,
    potaPark,
    potaLookup,
    oopt,
    boundary,
  };
}

// ============================================================================
// Pinned Admin Notes (park_admin_notes)
// ============================================================================

export function getAdminNote({ potaRef = null, ooptNid = null } = {}) {
  const { potaRef: ref, ooptNid: nid } = resolveCanonicalIdentifiers({ potaRef, ooptNid });
  if (!ref && !nid) return null;

  if (ref && nid) {
    return db.prepare(`
      SELECT * FROM park_admin_notes
      WHERE UPPER(pota_ref) = ? OR oopt_nid = ?
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `).get(ref, nid) || null;
  }
  if (ref) {
    return db.prepare('SELECT * FROM park_admin_notes WHERE UPPER(pota_ref) = ? LIMIT 1').get(ref) || null;
  }
  return db.prepare('SELECT * FROM park_admin_notes WHERE oopt_nid = ? LIMIT 1').get(nid) || null;
}

export function upsertAdminNote({ potaRef = null, ooptNid = null, note, authorCallsign = null } = {}) {
  const { potaRef: ref, ooptNid: nid } = resolveCanonicalIdentifiers({ potaRef, ooptNid });
  if (!ref && !nid) {
    throw new Error('Не указан potaRef или ooptNid');
  }

  const cleanNote = cleanOptionalText(note, 10000);
  if (!cleanNote) {
    throw new Error('Текст заметки администратора не может быть пустым');
  }
  const cleanAuthor = authorCallsign ? normalizeCallsign(authorCallsign) : null;

  const upsertTx = db.transaction(() => {
    const byRef = ref ? db.prepare('SELECT * FROM park_admin_notes WHERE UPPER(pota_ref) = ?').get(ref) : null;
    const byNid = nid ? db.prepare('SELECT * FROM park_admin_notes WHERE oopt_nid = ?').get(nid) : null;

    if (byRef && byNid && byRef.id !== byNid.id) {
      db.prepare('DELETE FROM park_admin_notes WHERE id = ?').run(byNid.id);
    }

    const existing = byRef || byNid;
    if (existing) {
      db.prepare(`
        UPDATE park_admin_notes
        SET pota_ref = COALESCE(?, pota_ref),
            oopt_nid = COALESCE(?, oopt_nid),
            note = ?,
            author_callsign = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(ref, nid, cleanNote, cleanAuthor, existing.id);
      return db.prepare('SELECT * FROM park_admin_notes WHERE id = ?').get(existing.id);
    }

    const info = db.prepare(`
      INSERT INTO park_admin_notes (pota_ref, oopt_nid, note, author_callsign, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(ref, nid, cleanNote, cleanAuthor);

    return db.prepare('SELECT * FROM park_admin_notes WHERE id = ?').get(info.lastInsertRowid);
  });

  return upsertTx();
}

export function deleteAdminNote({ id = null, potaRef = null, ooptNid = null } = {}) {
  if (id) {
    const res = db.prepare('DELETE FROM park_admin_notes WHERE id = ?').run(Number(id));
    return res.changes > 0;
  }

  const { potaRef: ref, ooptNid: nid } = resolveCanonicalIdentifiers({ potaRef, ooptNid });
  if (!ref && !nid) return false;

  if (ref && nid) {
    const res = db.prepare('DELETE FROM park_admin_notes WHERE UPPER(pota_ref) = ? OR oopt_nid = ?').run(ref, nid);
    return res.changes > 0;
  }
  if (ref) {
    const res = db.prepare('DELETE FROM park_admin_notes WHERE UPPER(pota_ref) = ?').run(ref);
    return res.changes > 0;
  }
  const res = db.prepare('DELETE FROM park_admin_notes WHERE oopt_nid = ?').run(nid);
  return res.changes > 0;
}

// ============================================================================
// Community Notes (park_community_notes)
// ============================================================================

function buildTargetFilter({ potaRef, ooptNid }) {
  const clauses = [];
  const params = [];
  if (potaRef) {
    clauses.push('UPPER(pota_ref) = ?');
    params.push(potaRef);
  }
  if (ooptNid) {
    clauses.push('oopt_nid = ?');
    params.push(ooptNid);
  }
  return {
    sql: clauses.length > 0 ? `(${clauses.join(' OR ')})` : '1=0',
    params,
  };
}

export function createCommunityNote({
  potaRef = null,
  ooptNid = null,
  userId,
  callsign,
  accessInfo = null,
  roadInfo = null,
  commsInfo = null,
  parkingInfo = null,
  comment,
  status = 'pending',
  moderatedBy = null,
} = {}) {
  const { potaRef: ref, ooptNid: nid } = resolveCanonicalIdentifiers({ potaRef, ooptNid });
  if (!ref && !nid) {
    throw new Error('Не указан potaRef или ooptNid');
  }

  const numUserId = Number(userId);
  if (!Number.isInteger(numUserId) || numUserId === 0) {
    throw new Error('Некорректный userId');
  }

  const cleanCallsign = normalizeCallsign(callsign);
  if (!cleanCallsign) {
    throw new Error('Не указан позывной');
  }

  const cleanComment = cleanOptionalText(comment, 4000);
  if (!cleanComment) {
    throw new Error('Комментарий не может быть пустым');
  }

  const normalizedStatus = VALID_STATUSES.has(status) ? status : 'pending';
  const isAutoModerated = normalizedStatus !== 'pending';
  const modBy = isAutoModerated && moderatedBy ? normalizeCallsign(moderatedBy) : null;

  const info = db.prepare(`
    INSERT INTO park_community_notes (
      pota_ref, oopt_nid, user_id, callsign,
      access_info, road_info, comms_info, parking_info,
      comment, status, moderated_by, moderated_at, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${isAutoModerated ? 'CURRENT_TIMESTAMP' : 'NULL'}, CURRENT_TIMESTAMP)
  `).run(
    ref,
    nid,
    numUserId,
    cleanCallsign,
    cleanOptionalText(accessInfo, 500),
    cleanOptionalText(roadInfo, 500),
    cleanOptionalText(commsInfo, 500),
    cleanOptionalText(parkingInfo, 500),
    cleanComment,
    normalizedStatus,
    modBy
  );

  return db.prepare('SELECT * FROM park_community_notes WHERE id = ?').get(info.lastInsertRowid);
}

export function getCommunityNotes({
  potaRef = null,
  ooptNid = null,
  status = 'approved',
  viewerUserId = null,
  includeOwnPending = false,
  includePhotos = false,
  limit = 50,
  offset = 0,
} = {}) {
  const { potaRef: ref, ooptNid: nid } = resolveCanonicalIdentifiers({ potaRef, ooptNid });
  if (!ref && !nid) return [];

  const target = buildTargetFilter({ potaRef: ref, ooptNid: nid });
  const whereParts = [target.sql];
  const params = [...target.params];

  if (status && status !== 'all') {
    if (includeOwnPending && viewerUserId) {
      whereParts.push('(status = ? OR (status = \'pending\' AND user_id = ?))');
      params.push(status, Number(viewerUserId));
    } else {
      whereParts.push('status = ?');
      params.push(status);
    }
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  const notes = db.prepare(`
    SELECT * FROM park_community_notes
    WHERE ${whereParts.join(' AND ')}
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `).all(...params, safeLimit, safeOffset);

  if (!includePhotos || notes.length === 0) {
    return notes;
  }

  const noteIds = notes.map(n => n.id);
  const placeholders = noteIds.map(() => '?').join(',');
  const photoStatusFilter = status && status !== 'all' ? 'AND status = ?' : '';
  const photoParams = status && status !== 'all' ? [...noteIds, status] : noteIds;

  const photos = db.prepare(`
    SELECT * FROM park_photos
    WHERE note_id IN (${placeholders}) ${photoStatusFilter}
    ORDER BY created_at ASC, id ASC
  `).all(...photoParams);

  const photosByNote = new Map();
  for (const photo of photos) {
    if (!photosByNote.has(photo.note_id)) {
      photosByNote.set(photo.note_id, []);
    }
    photosByNote.get(photo.note_id).push(photo);
  }

  return notes.map(note => ({
    ...note,
    photos: photosByNote.get(note.id) || [],
  }));
}

// ============================================================================
// Park Photos (park_photos + magic-byte validation)
// ============================================================================

/**
 * Validates image buffer by magic bytes (JPEG, PNG, WebP).
 */
export function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return { mimeType: 'image/jpeg', ext: '.jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4E &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0D &&
    buffer[5] === 0x0A &&
    buffer[6] === 0x1A &&
    buffer[7] === 0x0A
  ) {
    return { mimeType: 'image/png', ext: '.png' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: '.webp' };
  }

  return null;
}

export function getParkPhotoFilePath(filename) {
  if (!filename || typeof filename !== 'string') return null;
  const base = path.basename(filename);
  if (base !== filename || !SAFE_FILENAME_REGEX.test(base)) {
    return null;
  }
  const fullPath = path.resolve(PARKS_UPLOAD_DIR, base);
  if (!fullPath.startsWith(PARKS_UPLOAD_DIR + path.sep)) {
    return null;
  }
  return fullPath;
}

export function saveParkPhoto({
  buffer,
  originalName = null,
  noteId = null,
  potaRef = null,
  ooptNid = null,
  userId,
  callsign,
  caption = null,
  status = 'pending',
  moderatedBy = null,
  maxBytes = MAX_PHOTO_BYTES,
} = {}) {
  const { potaRef: ref, ooptNid: nid } = resolveCanonicalIdentifiers({ potaRef, ooptNid });
  if (!ref && !nid) {
    throw new Error('Не указан potaRef или ooptNid');
  }

  const numUserId = Number(userId);
  if (!Number.isInteger(numUserId) || numUserId === 0) {
    throw new Error('Некорректный userId');
  }

  const cleanCallsign = normalizeCallsign(callsign);
  if (!cleanCallsign) {
    throw new Error('Не указан позывной');
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Файл изображения пуст');
  }
  if (buffer.length > maxBytes) {
    throw new Error(`Размер файла превышает допустимый лимит (${Math.round(maxBytes / (1024 * 1024))} МБ)`);
  }

  const detected = detectImageFormat(buffer);
  if (!detected) {
    throw new Error('Неподдерживаемый формат изображения. Разрешены только JPG, PNG и WebP');
  }

  ensureUploadDir();

  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${detected.ext}`;
  const targetPath = getParkPhotoFilePath(filename);
  if (!targetPath) {
    throw new Error('Ошибка генерации пути файла');
  }

  const cleanOriginalName = originalName
    ? path.basename(String(originalName)).slice(0, 200)
    : null;
  const normalizedStatus = VALID_STATUSES.has(status) ? status : 'pending';
  const isAutoModerated = normalizedStatus !== 'pending';
  const modBy = isAutoModerated && moderatedBy ? normalizeCallsign(moderatedBy) : null;
  const cleanNoteId = noteId ? Number.parseInt(String(noteId), 10) || null : null;

  fs.writeFileSync(targetPath, buffer);

  try {
    const info = db.prepare(`
      INSERT INTO park_photos (
        note_id, pota_ref, oopt_nid, user_id, callsign,
        filename, original_name, mime_type, size_bytes, caption,
        status, moderated_by, moderated_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${isAutoModerated ? 'CURRENT_TIMESTAMP' : 'NULL'}, CURRENT_TIMESTAMP)
    `).run(
      cleanNoteId,
      ref,
      nid,
      numUserId,
      cleanCallsign,
      filename,
      cleanOriginalName,
      detected.mimeType,
      buffer.length,
      cleanOptionalText(caption, 500),
      normalizedStatus,
      modBy
    );

    return db.prepare('SELECT * FROM park_photos WHERE id = ?').get(info.lastInsertRowid);
  } catch (err) {
    try {
      fs.unlinkSync(targetPath);
    } catch (_) {}
    throw err;
  }
}

export function getParkPhotos({
  potaRef = null,
  ooptNid = null,
  noteId = null,
  status = 'approved',
  viewerUserId = null,
  includeOwnPending = false,
  limit = 50,
  offset = 0,
} = {}) {
  const whereParts = [];
  const params = [];

  if (noteId) {
    whereParts.push('note_id = ?');
    params.push(Number(noteId));
  } else {
    const { potaRef: ref, ooptNid: nid } = resolveCanonicalIdentifiers({ potaRef, ooptNid });
    if (!ref && !nid) return [];
    const target = buildTargetFilter({ potaRef: ref, ooptNid: nid });
    whereParts.push(target.sql);
    params.push(...target.params);
  }

  if (status && status !== 'all') {
    if (includeOwnPending && viewerUserId) {
      whereParts.push('(status = ? OR (status = \'pending\' AND user_id = ?))');
      params.push(status, Number(viewerUserId));
    } else {
      whereParts.push('status = ?');
      params.push(status);
    }
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  return db.prepare(`
    SELECT * FROM park_photos
    WHERE ${whereParts.join(' AND ')}
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `).all(...params, safeLimit, safeOffset);
}

// ============================================================================
// Moderation & Admin Notifications
// ============================================================================

export function resolveModeratorLabel({ telegramUser = null, telegramId = null } = {}) {
  const lookupId = telegramId ?? telegramUser?.id ?? process.env.ADMIN_ID ?? null;
  if (lookupId) {
    try {
      const row = db.prepare('SELECT callsign, username, first_name FROM users WHERE telegram_id = ?').get(lookupId);
      if (row?.callsign && String(row.callsign).trim()) {
        return normalizeCallsign(row.callsign);
      }
      if (row?.username && String(row.username).trim()) {
        return '@' + String(row.username).trim().replace(/^@+/, '');
      }
      if (row?.first_name && String(row.first_name).trim()) {
        return String(row.first_name).trim().slice(0, 64);
      }
    } catch (_) {}
  }
  if (telegramUser?.username) {
    return '@' + String(telegramUser.username).trim().replace(/^@+/, '');
  }
  if (telegramUser?.first_name) {
    return String(telegramUser.first_name).trim().slice(0, 64);
  }
  return 'ADMIN';
}

export function moderateCommunityNote(noteId, action, moderatedBy = null, { onlyIfPending = false } = {}) {
  const id = Number.parseInt(String(noteId), 10);
  if (!id) throw new Error('Некорректный ID заметки');

  const existing = db.prepare('SELECT * FROM park_community_notes WHERE id = ?').get(id);
  if (!existing) return null;

  if (action === 'delete') {
    const deleteTx = db.transaction(() => {
      db.prepare('UPDATE park_photos SET note_id = NULL WHERE note_id = ?').run(id);
      db.prepare('DELETE FROM park_community_notes WHERE id = ?').run(id);
    });
    deleteTx();
    return { deleted: true, id, item: existing };
  }

  if (action !== 'approve' && action !== 'reject') {
    throw new Error('Неизвестное действие модерации');
  }

  if (onlyIfPending && existing.status !== 'pending') {
    return { alreadyModerated: true, item: existing };
  }

  const newStatus = action === 'approve' ? 'approved' : 'rejected';
  const modBy = cleanOptionalText(moderatedBy, 64);

  db.prepare(`
    UPDATE park_community_notes
    SET status = ?, moderated_by = ?, moderated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(newStatus, modBy, id);

  return db.prepare('SELECT * FROM park_community_notes WHERE id = ?').get(id);
}

export function moderateParkPhoto(photoId, action, moderatedBy = null, { onlyIfPending = false } = {}) {
  const id = Number.parseInt(String(photoId), 10);
  if (!id) throw new Error('Некорректный ID фотографии');

  const existing = db.prepare('SELECT * FROM park_photos WHERE id = ?').get(id);
  if (!existing) return null;

  if (action === 'delete') {
    db.prepare('DELETE FROM park_photos WHERE id = ?').run(id);
    const filePath = getParkPhotoFilePath(existing.filename);
    if (filePath && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (err) {
        console.warn(`[ParkCommunity] Failed to remove photo file ${existing.filename}:`, err.message);
      }
    }
    return { deleted: true, id, item: existing };
  }

  if (action !== 'approve' && action !== 'reject') {
    throw new Error('Неизвестное действие модерации');
  }

  if (onlyIfPending && existing.status !== 'pending') {
    return { alreadyModerated: true, item: existing };
  }

  const newStatus = action === 'approve' ? 'approved' : 'rejected';
  const modBy = cleanOptionalText(moderatedBy, 64);

  db.prepare(`
    UPDATE park_photos
    SET status = ?, moderated_by = ?, moderated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(newStatus, modBy, id);

  return db.prepare('SELECT * FROM park_photos WHERE id = ?').get(id);
}

export function getUserCommunityNotes(userId, { limit = 100 } = {}) {
  const uid = Number(userId);
  if (!Number.isFinite(uid)) return [];
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  return db.prepare(`
    SELECT t.*, o.title AS park_title
    FROM park_community_notes t
    LEFT JOIN oopt_registry o ON (
      (t.oopt_nid IS NOT NULL AND o.nid = t.oopt_nid)
      OR (t.oopt_nid IS NULL AND t.pota_ref IS NOT NULL AND UPPER(o.pota_ref) = UPPER(t.pota_ref))
    )
    WHERE t.user_id = ?
    GROUP BY t.id
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT ?
  `).all(uid, safeLimit);
}

export function updateOwnCommunityNote({
  noteId,
  userId,
  isAdmin = false,
  accessInfo = null,
  roadInfo = null,
  commsInfo = null,
  parkingInfo = null,
  comment = '',
  moderatedBy = null,
} = {}) {
  const id = Number.parseInt(String(noteId), 10);
  if (!id) {
    const err = new Error('Некорректный ID заметки');
    err.statusCode = 400;
    throw err;
  }

  const existing = db.prepare('SELECT * FROM park_community_notes WHERE id = ?').get(id);
  if (!existing) {
    const err = new Error('Заметка не найдена');
    err.statusCode = 404;
    throw err;
  }

  if (!isAdmin && Number(existing.user_id) !== Number(userId)) {
    const err = new Error('Вы можете редактировать только собственные заметки');
    err.statusCode = 403;
    throw err;
  }

  const cleanComment = cleanOptionalText(comment, 4000);
  if (!cleanComment) {
    const err = new Error('Комментарий не может быть пустым');
    err.statusCode = 400;
    throw err;
  }

  const cleanAccess = cleanOptionalText(accessInfo, 500);
  const cleanRoad = cleanOptionalText(roadInfo, 500);
  const cleanComms = cleanOptionalText(commsInfo, 500);
  const cleanParking = cleanOptionalText(parkingInfo, 500);

  db.prepare(`
    UPDATE park_community_notes
    SET access_info = ?, road_info = ?, comms_info = ?, parking_info = ?, comment = ?,
        status = 'pending', moderated_by = NULL, moderated_at = NULL
    WHERE id = ?
  `).run(cleanAccess, cleanRoad, cleanComms, cleanParking, cleanComment, id);

  return db.prepare(`
    SELECT t.*, o.title AS park_title
    FROM park_community_notes t
    LEFT JOIN oopt_registry o ON (
      (t.oopt_nid IS NOT NULL AND o.nid = t.oopt_nid)
      OR (t.oopt_nid IS NULL AND t.pota_ref IS NOT NULL AND UPPER(o.pota_ref) = UPPER(t.pota_ref))
    )
    WHERE t.id = ?
    GROUP BY t.id
  `).get(id);
}

export function deleteOwnCommunityNote({ noteId, userId, isAdmin = false } = {}) {
  const id = Number.parseInt(String(noteId), 10);
  if (!id) {
    const err = new Error('Некорректный ID заметки');
    err.statusCode = 400;
    throw err;
  }

  const existing = db.prepare('SELECT * FROM park_community_notes WHERE id = ?').get(id);
  if (!existing) {
    const err = new Error('Заметка не найдена');
    err.statusCode = 404;
    throw err;
  }

  if (!isAdmin && Number(existing.user_id) !== Number(userId)) {
    const err = new Error('Вы можете удалять только собственные заметки');
    err.statusCode = 403;
    throw err;
  }

  const deleteTx = db.transaction(() => {
    db.prepare('UPDATE park_photos SET note_id = NULL WHERE note_id = ?').run(id);
    db.prepare('DELETE FROM park_community_notes WHERE id = ?').run(id);
  });
  deleteTx();
  return { deleted: true, id };
}

export function getModerationQueue({ limit = 50 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const notes = db.prepare(`
    SELECT * FROM park_community_notes
    WHERE status = 'pending'
    ORDER BY created_at ASC, id ASC
    LIMIT ?
  `).all(safeLimit);

  const photos = db.prepare(`
    SELECT * FROM park_photos
    WHERE status = 'pending'
    ORDER BY created_at ASC, id ASC
    LIMIT ?
  `).all(safeLimit);

  return { notes, photos };
}

export function getAdminCommunityItems({ status = 'pending', search = '', limit = 80 } = {}) {
  const safeStatus = VALID_STATUSES.has(status) ? status : 'pending';
  const safeLimit = Math.min(Math.max(Number(limit) || 80, 1), 200);
  const q = String(search || '').trim();
  const hasSearch = q.length > 0;
  const like = `%${q}%`;

  const noteCountRows = db.prepare(`
    SELECT status, COUNT(*) AS cnt
    FROM park_community_notes
    GROUP BY status
  `).all();
  const photoCountRows = db.prepare(`
    SELECT status, COUNT(*) AS cnt
    FROM park_photos
    GROUP BY status
  `).all();

  const counts = {
    pendingNotes: 0,
    approvedNotes: 0,
    rejectedNotes: 0,
    pendingPhotos: 0,
    approvedPhotos: 0,
    rejectedPhotos: 0,
  };
  for (const r of noteCountRows) {
    if (r.status === 'pending') counts.pendingNotes = Number(r.cnt) || 0;
    else if (r.status === 'approved') counts.approvedNotes = Number(r.cnt) || 0;
    else if (r.status === 'rejected') counts.rejectedNotes = Number(r.cnt) || 0;
  }
  for (const r of photoCountRows) {
    if (r.status === 'pending') counts.pendingPhotos = Number(r.cnt) || 0;
    else if (r.status === 'approved') counts.approvedPhotos = Number(r.cnt) || 0;
    else if (r.status === 'rejected') counts.rejectedPhotos = Number(r.cnt) || 0;
  }

  const orderSql = safeStatus === 'pending'
    ? 'ORDER BY t.created_at ASC, t.id ASC'
    : 'ORDER BY COALESCE(t.moderated_at, t.created_at) DESC, t.id DESC';

  const noteWhere = ['t.status = ?'];
  const noteParams = [safeStatus];
  if (hasSearch) {
    noteWhere.push(`(
      COALESCE(t.pota_ref, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.callsign, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.comment, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.access_info, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.road_info, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.comms_info, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.parking_info, '') LIKE ? COLLATE NOCASE
      OR COALESCE(o.title, '') LIKE ? COLLATE NOCASE
      OR CAST(COALESCE(t.oopt_nid, '') AS TEXT) LIKE ?
    )`);
    noteParams.push(like, like, like, like, like, like, like, like, like);
  }

  const notes = db.prepare(`
    SELECT t.*, o.title AS park_title
    FROM park_community_notes t
    LEFT JOIN oopt_registry o ON (
      (t.oopt_nid IS NOT NULL AND o.nid = t.oopt_nid)
      OR (t.oopt_nid IS NULL AND t.pota_ref IS NOT NULL AND UPPER(o.pota_ref) = UPPER(t.pota_ref))
    )
    WHERE ${noteWhere.join(' AND ')}
    GROUP BY t.id
    ${orderSql}
    LIMIT ?
  `).all(...noteParams, safeLimit);

  const photoWhere = ['t.status = ?'];
  const photoParams = [safeStatus];
  if (hasSearch) {
    photoWhere.push(`(
      COALESCE(t.pota_ref, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.callsign, '') LIKE ? COLLATE NOCASE
      OR COALESCE(t.caption, '') LIKE ? COLLATE NOCASE
      OR COALESCE(o.title, '') LIKE ? COLLATE NOCASE
      OR CAST(COALESCE(t.oopt_nid, '') AS TEXT) LIKE ?
    )`);
    photoParams.push(like, like, like, like, like);
  }

  const photos = db.prepare(`
    SELECT t.*, o.title AS park_title
    FROM park_photos t
    LEFT JOIN oopt_registry o ON (
      (t.oopt_nid IS NOT NULL AND o.nid = t.oopt_nid)
      OR (t.oopt_nid IS NULL AND t.pota_ref IS NOT NULL AND UPPER(o.pota_ref) = UPPER(t.pota_ref))
    )
    WHERE ${photoWhere.join(' AND ')}
    GROUP BY t.id
    ${orderSql}
    LIMIT ?
  `).all(...photoParams, safeLimit);

  return { status: safeStatus, counts, notes, photos };
}

export async function notifyAdminNewSubmission({
  telegramClient,
  type,
  item,
  parkTitle = '',
} = {}) {
  const adminId = process.env.ADMIN_ID;
  if (!telegramClient || !adminId || !item) {
    return { sent: false, reason: 'missing_client_or_admin' };
  }

  const targetLabel = [
    item.pota_ref ? escapeHtml(item.pota_ref) : null,
    item.oopt_nid ? `ООПТ #${item.oopt_nid}` : null,
  ].filter(Boolean).join(' / ');

  const titlePart = parkTitle ? ` — <b>${escapeHtml(parkTitle)}</b>` : '';
  const callsignPart = escapeHtml(item.callsign || 'Unknown');

  let text = '';
  let callbackPrefix = '';

  if (type === 'note') {
    callbackPrefix = 'park_note';
    const preview = escapeHtml(String(item.comment || '').slice(0, 300));
    text =
      `📝 <b>Новая заметка в Народную базу</b>\n\n` +
      `🌲 Объект: <b>${targetLabel}</b>${titlePart}\n` +
      `📡 Позывной: <b>${callsignPart}</b>\n` +
      `💬 Комментарий: ${preview}\n` +
      `🆔 ID заметки: <code>${item.id}</code>`;
  } else if (type === 'photo') {
    callbackPrefix = 'park_photo';
    const captionPart = item.caption ? `\n🏷 Подпись: ${escapeHtml(String(item.caption).slice(0, 200))}` : '';
    text =
      `📷 <b>Новое фото парка на модерацию</b>\n\n` +
      `🌲 Объект: <b>${targetLabel}</b>${titlePart}\n` +
      `📡 Позывной: <b>${callsignPart}</b>${captionPart}\n` +
      `📦 Размер: ${Math.round((item.size_bytes || 0) / 1024)} КБ (${escapeHtml(item.mime_type || '')})\n` +
      `🆔 ID фото: <code>${item.id}</code>`;
  } else {
    return { sent: false, reason: 'unknown_type' };
  }

  try {
    await telegramClient.sendMessage(adminId, text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Одобрить', callback_data: `${callbackPrefix}_appr:${item.id}` },
            { text: '❌ Отклонить', callback_data: `${callbackPrefix}_rej:${item.id}` },
          ],
        ],
      },
    });
    return { sent: true };
  } catch (err) {
    console.warn('[ParkCommunity] Failed to notify ADMIN_ID:', err.message);
    return { sent: false, reason: err.message };
  }
}

export default {
  PARKS_UPLOAD_DIR,
  MAX_PHOTO_BYTES,
  resolveCanonicalIdentifiers,
  resolveParkAndOopt,
  getAdminNote,
  upsertAdminNote,
  deleteAdminNote,
  createCommunityNote,
  getCommunityNotes,
  getUserCommunityNotes,
  updateOwnCommunityNote,
  deleteOwnCommunityNote,
  detectImageFormat,
  getParkPhotoFilePath,
  saveParkPhoto,
  getParkPhotos,
  moderateCommunityNote,
  moderateParkPhoto,
  resolveModeratorLabel,
  getModerationQueue,
  getAdminCommunityItems,
  notifyAdminNewSubmission,
};
