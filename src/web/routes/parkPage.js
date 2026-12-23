import express from 'express';
import db from '../../db/database.js';
import {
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
  getParkPhotoFilePath,
  saveParkPhoto,
  getParkPhotos,
  notifyAdminNewSubmission,
} from '../../services/parkCommunityService.js';
import {
  resolveWebRequestAuth,
  isSameOriginRequest,
  checkRateLimit,
} from '../../services/webAuthService.js';
import { renderParkPageHtml } from '../views/parkPageView.js';
import { normalizeLang } from '../parkPageI18n.js';
import { resolveRdaForPark } from '../../services/rdaService.js';

function parseParkKey(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) return { potaRef: null, ooptNid: null };
  const ooptMatch = key.match(/^oopt-(\d+)$/i);
  if (ooptMatch) {
    return resolveCanonicalIdentifiers({ ooptNid: Number.parseInt(ooptMatch[1], 10) });
  }
  return resolveCanonicalIdentifiers({ potaRef: key });
}

export function createParkPageRouter({ telegramClient = null, getCachedParks = null, getCachedSpots = null } = {}) {
  const router = express.Router();

  // GET /park/:ref
  router.get('/park/:ref', async (req, res) => {
    try {
      const { potaRef } = resolveCanonicalIdentifiers({ potaRef: req.params.ref });
      if (!potaRef) {
        return res.status(404).send('Парк не найден');
      }

      const viewer = resolveWebRequestAuth(req);
      const viewerUserId = viewer?.user?.id || null;
      const resolved = await resolveParkAndOopt({
        potaRef,
        userCallsign: viewer?.user?.callsign || '',
        tgUserId: viewer?.user?.telegram_id || null,
      });

      if (!resolved) {
        return res.status(404).send('Парк не найден');
      }

      const adminNote = getAdminNote({ potaRef: resolved.potaRef, ooptNid: resolved.ooptNid });
      const communityNotes = getCommunityNotes({
        potaRef: resolved.potaRef,
        ooptNid: resolved.ooptNid,
        status: 'approved',
        viewerUserId,
        includeOwnPending: Boolean(viewerUserId),
      });
      const photos = getParkPhotos({
        potaRef: resolved.potaRef,
        ooptNid: resolved.ooptNid,
        status: 'approved',
        viewerUserId,
        includeOwnPending: Boolean(viewerUserId),
      });

      let rda = resolved.potaLookup?.rda || null;
      if (!rda && (resolved.potaRef || (resolved.lat && resolved.lon))) {
        try {
          rda = await Promise.race([
            resolveRdaForPark({
              potaRef: resolved.potaRef,
              ooptNid: resolved.ooptNid,
              lat: resolved.lat,
              lon: resolved.lon,
            }),
            new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
          ]);
        } catch (_) {}
      }

      const html = renderParkPageHtml({
        resolved,
        adminNote,
        communityNotes,
        photos,
        viewer,
        botUsername: process.env.BOT_USERNAME || 'ru_pota_bot',
        rda,
        lang: normalizeLang(req.query?.lang),
      });
      return res.type('html').send(html);
    } catch (err) {
      console.error('[ParkPage] GET /park/:ref error:', err);
      return res.status(500).send('Внутренняя ошибка сервера');
    }
  });

  // GET /oopt/:nid
  router.get('/oopt/:nid', async (req, res) => {
    try {
      const nid = Number.parseInt(String(req.params.nid || ''), 10);
      if (!Number.isInteger(nid) || nid <= 0) {
        return res.status(404).send('ООПТ не найдена');
      }

      const row = db.prepare('SELECT pota_ref FROM oopt_registry WHERE nid = ?').get(nid);
      if (row?.pota_ref) {
        const ref = String(row.pota_ref).trim().toUpperCase();
        return res.redirect(302, `/park/${encodeURIComponent(ref)}`);
      }

      const viewer = resolveWebRequestAuth(req);
      const viewerUserId = viewer?.user?.id || null;
      const resolved = await resolveParkAndOopt({
        ooptNid: nid,
        userCallsign: viewer?.user?.callsign || '',
        tgUserId: viewer?.user?.telegram_id || null,
      });

      if (!resolved) {
        return res.status(404).send('ООПТ не найдена');
      }

      const adminNote = getAdminNote({ potaRef: resolved.potaRef, ooptNid: resolved.ooptNid });
      const communityNotes = getCommunityNotes({
        potaRef: resolved.potaRef,
        ooptNid: resolved.ooptNid,
        status: 'approved',
        viewerUserId,
        includeOwnPending: Boolean(viewerUserId),
      });
      const photos = getParkPhotos({
        potaRef: resolved.potaRef,
        ooptNid: resolved.ooptNid,
        status: 'approved',
        viewerUserId,
        includeOwnPending: Boolean(viewerUserId),
      });

      let rda = null;
      if (resolved.lat && resolved.lon) {
        try {
          rda = await Promise.race([
            resolveRdaForPark({
              ooptNid: resolved.ooptNid,
              lat: resolved.lat,
              lon: resolved.lon,
            }),
            new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
          ]);
        } catch (_) {}
      }

      const html = renderParkPageHtml({
        resolved,
        adminNote,
        communityNotes,
        photos,
        viewer,
        botUsername: process.env.BOT_USERNAME || 'ru_pota_bot',
        rda,
        lang: normalizeLang(req.query?.lang),
      });
      return res.type('html').send(html);
    } catch (err) {
      console.error('[ParkPage] GET /oopt/:nid error:', err);
      return res.status(500).send('Внутренняя ошибка сервера');
    }
  });

  // POST /api/parks/:key/admin-note
  router.post('/api/parks/:key/admin-note', (req, res) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    const viewer = resolveWebRequestAuth(req);
    if (!viewer?.isAdmin) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    const { potaRef, ooptNid } = parseParkKey(req.params.key);
    if (!potaRef && !ooptNid) {
      return res.status(400).json({ error: 'Invalid park key' });
    }

    try {
      const saved = upsertAdminNote({
        potaRef,
        ooptNid,
        note: req.body?.note_text ?? req.body?.note ?? '',
        authorCallsign: viewer?.user?.callsign || 'ADMIN',
      });
      return res.json({ ok: true, adminNote: saved });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  // DELETE /api/parks/:key/admin-note
  router.delete('/api/parks/:key/admin-note', (req, res) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    const viewer = resolveWebRequestAuth(req);
    if (!viewer?.isAdmin) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    const { potaRef, ooptNid } = parseParkKey(req.params.key);
    if (!potaRef && !ooptNid) {
      return res.status(400).json({ error: 'Invalid park key' });
    }

    const deleted = deleteAdminNote({ potaRef, ooptNid });
    return res.json({ ok: true, deleted });
  });

  // POST /api/parks/:key/notes
  router.post('/api/parks/:key/notes', (req, res) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    const viewer = resolveWebRequestAuth(req);
    const viewerUserId = viewer?.user?.id || null;
    if (!viewer?.isAuthed || !viewerUserId) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!viewer.isAdmin && viewer.user?.status !== 'approved') {
      return res.status(403).json({
        error: viewer.user?.status === 'rejected'
          ? 'Регистрация вашего позывного отклонена координатором. Добавление заметок недоступно.'
          : 'Ваш позывной ещё ожидает подтверждения координатором. После одобрения вы сможете добавлять заметки.',
      });
    }

    const rl = checkRateLimit(`park_note:${viewerUserId}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ error: 'Too many requests, please try again later', retryAfterSec: rl.retryAfterSec });
    }

    const { potaRef, ooptNid } = parseParkKey(req.params.key);
    if (!potaRef && !ooptNid) {
      return res.status(400).json({ error: 'Invalid park key' });
    }

    try {
      const note = createCommunityNote({
        potaRef,
        ooptNid,
        userId: viewerUserId,
        callsign: viewer.user.callsign || viewer.user.first_name || 'USER',
        accessInfo: req.body?.accessInfo || null,
        roadInfo: req.body?.roadInfo || null,
        commsInfo: req.body?.commsInfo || null,
        parkingInfo: req.body?.parkingInfo || null,
        comment: req.body?.content || req.body?.comment || '',
        status: 'pending',
        moderatedBy: null,
      });

      if (note.status === 'pending') {
        notifyAdminNewSubmission({
          telegramClient,
          type: 'note',
          item: note,
          parkTitle: potaRef || `ООПТ #${ooptNid}`,
        }).catch(() => {});
      }

      return res.status(201).json({ ok: true, note });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  // POST /api/parks/:key/photos
  router.post(
    '/api/parks/:key/photos',
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: MAX_PHOTO_BYTES }),
    (req, res) => {
      if (!isSameOriginRequest(req)) {
        return res.status(403).json({ error: 'Forbidden origin' });
      }
      const viewer = resolveWebRequestAuth(req);
      const viewerUserId = viewer?.user?.id || null;
      if (!viewer?.isAuthed || !viewerUserId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (!viewer.isAdmin && viewer.user?.status !== 'approved') {
        return res.status(403).json({
          error: viewer.user?.status === 'rejected'
            ? 'Регистрация вашего позывного отклонена координатором. Загрузка фотографий недоступна.'
            : 'Ваш позывной ещё ожидает подтверждения координатором. После одобрения вы сможете загружать фотографии.',
        });
      }

      const rl = checkRateLimit(`park_photo:${viewerUserId}`, 10, 15 * 60 * 1000);
      if (!rl.allowed) {
        return res.status(429).json({ error: 'Too many requests, please try again later', retryAfterSec: rl.retryAfterSec });
      }

      const { potaRef, ooptNid } = parseParkKey(req.params.key);
      if (!potaRef && !ooptNid) {
        return res.status(400).json({ error: 'Invalid park key' });
      }

      try {
        const decodeHeader = (val) => {
          if (!val) return null;
          try { return decodeURIComponent(String(val)); } catch { return String(val); }
        };
        const photo = saveParkPhoto({
          buffer: req.body,
          originalName: decodeHeader(req.headers['x-file-name']),
          potaRef,
          ooptNid,
          userId: viewerUserId,
          callsign: viewer.user.callsign || viewer.user.first_name || 'USER',
          caption: req.query?.caption || decodeHeader(req.headers['x-photo-caption']),
          status: 'pending',
          moderatedBy: null,
        });

        if (photo.status === 'pending') {
          notifyAdminNewSubmission({
            telegramClient,
            type: 'photo',
            item: photo,
            parkTitle: potaRef || `ООПТ #${ooptNid}`,
          }).catch(() => {});
        }

        return res.status(201).json({ ok: true, photo });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }
  );

  // GET /api/me/park-notes — own community notes for /me dashboard
  router.get('/api/me/park-notes', (req, res) => {
    const viewer = resolveWebRequestAuth(req);
    const viewerUserId = viewer?.user?.id || null;
    if (!viewer?.isAuthed || !viewerUserId) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    try {
      const notes = getUserCommunityNotes(viewerUserId, { limit: Number(req.query.limit) || 100 });
      return res.json({ ok: true, notes });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // PATCH /api/me/park-notes/:id — edit own community note
  router.patch('/api/me/park-notes/:id', (req, res) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    const viewer = resolveWebRequestAuth(req);
    const viewerUserId = viewer?.user?.id || null;
    if (!viewer?.isAuthed || !viewerUserId) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!viewer.isAdmin && viewer.user?.status !== 'approved') {
      return res.status(403).json({ error: 'Редактирование доступно только после подтверждения позывного.' });
    }

    const rl = checkRateLimit(`park_note_edit:${viewerUserId}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ error: 'Слишком много запросов, попробуйте позже', retryAfterSec: rl.retryAfterSec });
    }

    try {
      const updated = updateOwnCommunityNote({
        noteId: req.params.id,
        userId: viewerUserId,
        isAdmin: Boolean(viewer.isAdmin),
        accessInfo: req.body?.accessInfo ?? null,
        roadInfo: req.body?.roadInfo ?? null,
        commsInfo: req.body?.commsInfo ?? null,
        parkingInfo: req.body?.parkingInfo ?? null,
        comment: req.body?.comment ?? req.body?.content ?? '',
      });

      if (updated?.status === 'pending') {
        notifyAdminNewSubmission({
          telegramClient,
          type: 'note',
          item: updated,
          parkTitle: updated.park_title || updated.pota_ref || `ООПТ #${updated.oopt_nid}`,
        }).catch(() => {});
      }

      return res.json({ ok: true, note: updated });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
  });

  // DELETE /api/me/park-notes/:id — delete own community note
  router.delete('/api/me/park-notes/:id', (req, res) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    const viewer = resolveWebRequestAuth(req);
    const viewerUserId = viewer?.user?.id || null;
    if (!viewer?.isAuthed || !viewerUserId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const result = deleteOwnCommunityNote({
        noteId: req.params.id,
        userId: viewerUserId,
        isAdmin: Boolean(viewer.isAdmin),
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
  });

  // GET /uploads/parks/:filename
  router.get('/uploads/parks/:filename', (req, res) => {
    const filePath = getParkPhotoFilePath(req.params.filename);
    if (!filePath) {
      return res.status(404).send('Not found');
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).send('Not found');
      }
    });
  });

  return router;
}
