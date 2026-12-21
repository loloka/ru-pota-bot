import assert from 'assert';
import express from 'express';
import http from 'http';
import fs from 'fs';
import db from './src/db/database.js';
import { createParkPageRouter } from './src/web/routes/parkPage.js';
import { setWebSessionUser } from './src/services/webAuthService.js';
import {
  upsertAdminNote,
  getAdminNote,
  deleteAdminNote,
  createCommunityNote,
  getCommunityNotes,
  moderateCommunityNote,
  saveParkPhoto,
  getParkPhotos,
  getParkPhotoFilePath,
  moderateParkPhoto,
} from './src/services/parkCommunityService.js';
import { setCachedRda, getCachedRda, resolveRdaByCoords, resolveRdaForPark } from './src/services/rdaService.js';

// Minimal 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

async function run() {
  console.log('=== RUNNING PARK PAGE & COMMUNITY TESTS ===');

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.headers['x-test-auth'] === '1') {
      req.session = {
        telegramUser: {
          id: -999999,
          telegram_id: -999999,
          callsign: 'R9TEST',
          status: 'approved',
        },
      };
    } else if (req.headers['x-test-auth'] === 'pending') {
      req.session = {
        telegramUser: {
          id: -999998,
          telegram_id: -999998,
          callsign: 'R9PEND',
          status: 'pending',
        },
      };
    }
    next();
  });
  app.use(createParkPageRouter({}));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const testRef = 'RU-0001';
  let createdNoteId = null;
  let createdPhotoId = null;

  try {
    // 1. GET /park/:ref
    const parkRes = await fetch(`${baseUrl}/park/${testRef}`);
    assert.strictEqual(parkRes.status, 200, 'GET /park/RU-0001 should return 200');
    const parkHtml = await parkRes.text();
    assert(parkHtml.includes('RU-0001'), 'Park page should include RU-0001');
    assert(parkHtml.includes('park-map'), 'Park page should include Leaflet map container');
    assert(parkHtml.includes('bootstrap@5.3.2'), 'Park page should include Bootstrap 5.3.2');
    assert(parkHtml.includes('attributionControl: false'), 'Park page map should disable attributionControl');
    assert(!parkHtml.includes('ooptaari.nextgis.ru/node/'), 'Park page must not render dead NextGIS links');
    assert(parkHtml.includes('?lang=en'), 'Park page must include EN language switcher');
    console.log('✅ PASS: GET /park/:ref rendered');

    // 1b. English localization
    const enParkRes = await fetch(`${baseUrl}/park/${testRef}?lang=en`);
    assert.strictEqual(enParkRes.status, 200, 'GET /park/RU-0001?lang=en should return 200');
    const enParkHtml = await enParkRes.text();
    assert(enParkHtml.includes('<html lang="en">'), 'EN park page must set html lang="en"');
    assert(enParkHtml.includes('POTA statistics'), 'EN park page must translate section titles');
    assert(enParkHtml.includes('Documents and sources'), 'EN park page must translate document section');
    assert(enParkHtml.includes('?lang=ru'), 'EN park page must include RU language switcher');
    assert(!enParkHtml.includes('Статистика POTA'), 'EN park page must not contain RU interface heading');
    console.log('✅ PASS: Park page EN localization rendered');

    // 2. GET /oopt/:nid (redirect if linked, or 200/404)
    const linked = db.prepare('SELECT nid, pota_ref FROM oopt_registry WHERE pota_ref IS NOT NULL LIMIT 1').get();
    if (linked) {
      const redirRes = await fetch(`${baseUrl}/oopt/${linked.nid}`, { redirect: 'manual' });
      assert.strictEqual(redirRes.status, 302, 'Linked OOPT should 302 redirect to /park/:ref');
      console.log(`✅ PASS: GET /oopt/${linked.nid} redirected to ${redirRes.headers.get('location')}`);
    }

    const candidate = db.prepare('SELECT nid FROM oopt_registry WHERE pota_ref IS NULL LIMIT 1').get();
    if (candidate) {
      const candRes = await fetch(`${baseUrl}/oopt/${candidate.nid}`);
      assert.strictEqual(candRes.status, 200, 'Candidate OOPT should return 200');
      console.log(`✅ PASS: GET /oopt/${candidate.nid} rendered candidate page`);
    }

    // 3. Admin Note CRUD
    const savedAdmin = upsertAdminNote({ potaRef: testRef, note: 'Test admin note', authorCallsign: 'R9OGL' });
    assert(savedAdmin && savedAdmin.note === 'Test admin note', 'Admin note should be saved');
    const fetchedAdmin = getAdminNote({ potaRef: testRef });
    assert.strictEqual(fetchedAdmin.note, 'Test admin note');
    deleteAdminNote({ potaRef: testRef });
    assert.strictEqual(getAdminNote({ potaRef: testRef }), null);
    console.log('✅ PASS: Admin note CRUD');

    // 4. Community Note + Moderation
    const note = createCommunityNote({
      potaRef: testRef,
      userId: 999999,
      callsign: 'R9TEST',
      comment: 'Хороший подъезд с юга',
      status: 'pending',
    });
    createdNoteId = note.id;
    assert.strictEqual(note.status, 'pending');
    const approvedNote = moderateCommunityNote(note.id, 'approve', 'R9OGL');
    assert.strictEqual(approvedNote.status, 'approved');
    assert.strictEqual(approvedNote.moderated_by, 'R9OGL');
    const duplicateRej = moderateCommunityNote(note.id, 'reject', 'R9OGL', { onlyIfPending: true });
    assert.strictEqual(duplicateRej.alreadyModerated, true, 'onlyIfPending must prevent overwriting already approved note');
    assert.strictEqual(duplicateRej.item.status, 'approved', 'Already approved note must stay approved');
    const notesList = getCommunityNotes({ potaRef: testRef, status: 'approved' });
    assert(notesList.some((n) => n.id === note.id), 'Approved note should appear in list');
    moderateCommunityNote(note.id, 'delete', 'ADMIN');
    createdNoteId = null;
    console.log('✅ PASS: Community note creation, moderation & cleanup');

    // 5. Park Photo upload, serving & moderation
    const photo = saveParkPhoto({
      buffer: TINY_PNG,
      originalName: 'test.png',
      potaRef: testRef,
      userId: 999999,
      callsign: 'R9TEST',
      caption: 'Тестовое фото',
      status: 'pending',
    });
    createdPhotoId = photo.id;
    assert.strictEqual(photo.status, 'pending');
    const filePath = getParkPhotoFilePath(photo.filename);
    assert(filePath && fs.existsSync(filePath), 'Photo file should exist on disk');

    const serveRes = await fetch(`${baseUrl}/uploads/parks/${encodeURIComponent(photo.filename)}`);
    assert.strictEqual(serveRes.status, 200, 'Photo should be served via /uploads/parks/:filename');

    const approvedPhoto = moderateParkPhoto(photo.id, 'approve', 'ADMIN');
    assert.strictEqual(approvedPhoto.status, 'approved');
    const photosList = getParkPhotos({ potaRef: testRef, status: 'approved' });
    assert(photosList.some((p) => p.id === photo.id), 'Approved photo should appear in list');

    moderateParkPhoto(photo.id, 'delete', 'ADMIN');
    createdPhotoId = null;
    assert(!fs.existsSync(filePath), 'Deleted photo file should be removed from disk');
    console.log('✅ PASS: Park photo upload, serving, moderation & cleanup');

    // 6. HTML rendering with adminNote.note, communityNote.comment, and /uploads/parks/...
    upsertAdminNote({ potaRef: testRef, note: 'HTML_ADMIN_NOTE_CHECK', authorCallsign: 'R9OGL' });
    const htmlNote = createCommunityNote({
      potaRef: testRef,
      userId: 999999,
      callsign: 'R9HTML',
      comment: 'HTML_COMMUNITY_COMMENT_CHECK',
      status: 'approved',
    });
    const htmlPhoto = saveParkPhoto({
      buffer: TINY_PNG,
      originalName: 'html_check.png',
      potaRef: testRef,
      userId: 999999,
      callsign: 'R9HTML',
      caption: 'HTML_PHOTO_CHECK',
      status: 'approved',
    });
    const renderedRes = await fetch(`${baseUrl}/park/${testRef}`);
    assert.strictEqual(renderedRes.status, 200);
    const renderedHtml = await renderedRes.text();
    assert(renderedHtml.includes('HTML_ADMIN_NOTE_CHECK'), 'Rendered HTML should include adminNote.note');
    assert(renderedHtml.includes('HTML_COMMUNITY_COMMENT_CHECK'), 'Rendered HTML should include communityNote.comment');
    assert(renderedHtml.includes(`/uploads/parks/${encodeURIComponent(htmlPhoto.filename)}`), 'Rendered HTML should include /uploads/parks/ photo URL');

    // Approved user GET /park/:ref should render community form and callsign prefix avatar
    const authedParkRes = await fetch(`${baseUrl}/park/${testRef}`, {
      headers: { 'x-test-auth': '1' },
    });
    assert.strictEqual(authedParkRes.status, 200);
    const authedParkHtml = await authedParkRes.text();
    assert(authedParkHtml.includes('id="community-note-form"'), 'Approved user HTML must render community note form');
    assert(!authedParkHtml.includes('id="parkAuthTabs"'), 'Approved user HTML must not render guest login tabs');
    assert(authedParkHtml.includes('R9TEST'), 'Authenticated header must display operator callsign');
    assert(authedParkHtml.includes('portal-avatar-badge') && authedParkHtml.includes('>R9T<'), 'Authenticated header must display callsign prefix avatar');

    // Pending user GET /park/:ref must NOT see community form and must see pending notice
    const pendingParkRes = await fetch(`${baseUrl}/park/${testRef}`, {
      headers: { 'x-test-auth': 'pending' },
    });
    assert.strictEqual(pendingParkRes.status, 200);
    const pendingParkHtml = await pendingParkRes.text();
    assert(!pendingParkHtml.includes('id="community-note-form"'), 'Pending user HTML must not render community note form');
    assert(pendingParkHtml.includes('ожидает подтверждения'), 'Pending user HTML must show moderation notice');

    deleteAdminNote({ potaRef: testRef });
    moderateCommunityNote(htmlNote.id, 'delete', 'ADMIN');
    moderateParkPhoto(htmlPhoto.id, 'delete', 'ADMIN');
    console.log('✅ PASS: HTML rendering of adminNote, communityNote, and /uploads/parks/');

    // 7. HTTP POST /api/parks/:key/notes and POST /api/parks/:key/photos (pending -> 403, approved -> 201)
    db.prepare(`
      INSERT OR REPLACE INTO users (telegram_id, callsign, status, web_token)
      VALUES (-999998, 'R9PEND', 'pending', 'test_park_token_pending')
    `).run();
    const pendingNoteRes = await fetch(`${baseUrl}/api/parks/${testRef}/notes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-web-token': 'test_park_token_pending',
      },
      body: JSON.stringify({ comment: 'Should be blocked for pending user' }),
    });
    assert.strictEqual(pendingNoteRes.status, 403, 'Pending user POST /notes must return 403');

    const pendingPhotoRes = await fetch(`${baseUrl}/api/parks/${testRef}/photos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-File-Name': 'pending.png',
        'x-web-token': 'test_park_token_pending',
      },
      body: TINY_PNG,
    });
    assert.strictEqual(pendingPhotoRes.status, 403, 'Pending user POST /photos must return 403');
    db.prepare('DELETE FROM users WHERE telegram_id = -999998').run();

    db.prepare(`
      INSERT OR REPLACE INTO users (telegram_id, callsign, status, web_token)
      VALUES (-999999, 'R9TEST', 'approved', 'test_park_token_999')
    `).run();
    const postNoteRes = await fetch(`${baseUrl}/api/parks/${testRef}/notes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-web-token': 'test_park_token_999',
      },
      body: JSON.stringify({
        accessInfo: 'Через КПП',
        roadInfo: 'Асфальт',
        commsInfo: '4G',
        parkingInfo: 'У входа',
        comment: 'HTTP POST note test',
      }),
    });
    assert.strictEqual(postNoteRes.status, 201, 'POST /api/parks/:key/notes should return 201');
    const postNoteJson = await postNoteRes.json();
    assert(postNoteJson.ok && postNoteJson.note?.id, 'POST note should return created note');
    const myNoteId = postNoteJson.note.id;

    // 7b. Own notes management (/api/me/park-notes GET, PATCH, DELETE + ownership check)
    const myNotesRes = await fetch(`${baseUrl}/api/me/park-notes`, {
      headers: { 'x-web-token': 'test_park_token_999' },
    });
    assert.strictEqual(myNotesRes.status, 200, 'GET /api/me/park-notes should return 200');
    const myNotesJson = await myNotesRes.json();
    assert(myNotesJson.ok && myNotesJson.notes.some((n) => n.id === myNoteId), 'GET /api/me/park-notes should include own note');

    // Approve first, then edit -> must revert to pending
    moderateCommunityNote(myNoteId, 'approve', 'ADMIN');
    db.prepare(`
      INSERT OR REPLACE INTO users (telegram_id, callsign, status, web_token)
      VALUES (-999997, 'R9OTHR', 'approved', 'test_park_token_other')
    `).run();
    const foreignPatchRes = await fetch(`${baseUrl}/api/me/park-notes/${myNoteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-web-token': 'test_park_token_other' },
      body: JSON.stringify({ comment: 'Foreign edit attempt' }),
    });
    assert.strictEqual(foreignPatchRes.status, 403, 'Foreign user PATCH /api/me/park-notes/:id must return 403');

    const ownPatchRes = await fetch(`${baseUrl}/api/me/park-notes/${myNoteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-web-token': 'test_park_token_999' },
      body: JSON.stringify({ accessInfo: 'Через северный въезд', comment: 'Обновлённый комментарий' }),
    });
    assert.strictEqual(ownPatchRes.status, 200, 'Owner PATCH /api/me/park-notes/:id should return 200');
    const ownPatchJson = await ownPatchRes.json();
    assert.strictEqual(ownPatchJson.note?.comment, 'Обновлённый комментарий');
    assert.strictEqual(ownPatchJson.note?.status, 'pending', 'Edited note by non-admin must return to pending');

    const foreignDelRes = await fetch(`${baseUrl}/api/me/park-notes/${myNoteId}`, {
      method: 'DELETE',
      headers: { 'x-web-token': 'test_park_token_other' },
    });
    assert.strictEqual(foreignDelRes.status, 403, 'Foreign user DELETE /api/me/park-notes/:id must return 403');

    const ownDelRes = await fetch(`${baseUrl}/api/me/park-notes/${myNoteId}`, {
      method: 'DELETE',
      headers: { 'x-web-token': 'test_park_token_999' },
    });
    assert.strictEqual(ownDelRes.status, 200, 'Owner DELETE /api/me/park-notes/:id should return 200');
    db.prepare('DELETE FROM users WHERE telegram_id = -999997').run();

    const postPhotoRes = await fetch(`${baseUrl}/api/parks/${testRef}/photos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-File-Name': encodeURIComponent('тест фото.png'),
        'X-Photo-Caption': encodeURIComponent('Подпись к фото'),
        'x-web-token': 'test_park_token_999',
      },
      body: TINY_PNG,
    });
    assert.strictEqual(postPhotoRes.status, 201, 'POST /api/parks/:key/photos should return 201');
    const postPhotoJson = await postPhotoRes.json();
    assert(postPhotoJson.ok && postPhotoJson.photo?.id, 'POST photo should return created photo');
    moderateParkPhoto(postPhotoJson.photo.id, 'delete', 'ADMIN');
    console.log('✅ PASS: HTTP POST /notes and /photos (raw binary)');

    // 8. RDA service cache, offline New Regions point-in-polygon, and /park/:ref RDA badge rendering
    const syntheticKey = 'ref:RU-99999';
    setCachedRda(syntheticKey, 'NS-10', 'Новосибирский район', 'test');
    const cachedHit = getCachedRda([syntheticKey]);
    assert.strictEqual(cachedHit?.code, 'NS-10', 'SQLite RDA cache should return stored code');
    assert.strictEqual(cachedHit?.name, 'Новосибирский район', 'SQLite RDA cache should return stored name');
    const resolvedFromCache = await resolveRdaForPark({ potaRef: 'RU-99999', skipNetwork: true });
    assert.strictEqual(resolvedFromCache?.code, 'NS-10', 'resolveRdaForPark should hit SQLite cache without network');

    // Offline New Regions polygon check (Donetsk center: 48.003, 37.805 -> DO-02)
    const doRda = await resolveRdaByCoords(48.003, 37.805, { skipNetwork: true });
    assert(doRda && doRda.code.startsWith('DO-'), `Expected DO-* RDA for Donetsk coords, got ${JSON.stringify(doRda)}`);

    // Verify /park/:ref renders cached RDA badge
    const prevRdaRow = db.prepare('SELECT rda_code, rda_name, source, updated_at FROM park_rda_cache WHERE cache_key = ?').get(`ref:${testRef}`);
    setCachedRda(`ref:${testRef}`, 'MO-01', 'Тестовый район RDA', 'test');
    try {
      const rdaParkRes = await fetch(`${baseUrl}/park/${testRef}`);
      assert.strictEqual(rdaParkRes.status, 200);
      const rdaParkHtml = await rdaParkRes.text();
      assert(rdaParkHtml.includes('RDA: MO-01'), 'Park page should render RDA badge in ref-row');
      assert(rdaParkHtml.includes('Тестовый район RDA'), 'Park page should render RDA name in meta-grid');
    } finally {
      if (prevRdaRow) {
        db.prepare('INSERT OR REPLACE INTO park_rda_cache (cache_key, rda_code, rda_name, source, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(`ref:${testRef}`, prevRdaRow.rda_code, prevRdaRow.rda_name, prevRdaRow.source, prevRdaRow.updated_at);
      } else {
        db.prepare('DELETE FROM park_rda_cache WHERE cache_key = ?').run(`ref:${testRef}`);
      }
      db.prepare('DELETE FROM park_rda_cache WHERE cache_key IN (?, ?)').run(syntheticKey, 'coord:48.003,37.805');
    }
    console.log('✅ PASS: RDA cache, New Regions offline lookup & /park/:ref RDA rendering');

    console.log('--- ALL PARK PAGE TESTS PASSED! ---');
  } finally {
    if (createdNoteId) {
      try { moderateCommunityNote(createdNoteId, 'delete', 'ADMIN'); } catch (_) {}
    }
    if (createdPhotoId) {
      try { moderateParkPhoto(createdPhotoId, 'delete', 'ADMIN'); } catch (_) {}
    }
    try { db.prepare('DELETE FROM users WHERE telegram_id = -999999').run(); } catch (_) {}
    server.close();
  }
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
