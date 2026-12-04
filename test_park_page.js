import assert from 'assert';
import express from 'express';
import http from 'http';
import fs from 'fs';
import db from './src/db/database.js';
import { createParkPageRouter } from './src/web/routes/parkPage.js';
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

// Minimal 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

async function run() {
  console.log('=== RUNNING PARK PAGE & COMMUNITY TESTS ===');

  const app = express();
  app.use(express.json());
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
    console.log('✅ PASS: GET /park/:ref rendered');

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
    const approvedNote = moderateCommunityNote(note.id, 'approve', 'ADMIN');
    assert.strictEqual(approvedNote.status, 'approved');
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

    console.log('--- ALL PARK PAGE TESTS PASSED! ---');
  } finally {
    if (createdNoteId) {
      try { moderateCommunityNote(createdNoteId, 'delete', 'ADMIN'); } catch (_) {}
    }
    if (createdPhotoId) {
      try { moderateParkPhoto(createdPhotoId, 'delete', 'ADMIN'); } catch (_) {}
    }
    server.close();
  }
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
