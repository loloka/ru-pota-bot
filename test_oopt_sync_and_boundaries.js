import assert from 'assert';
import db from './src/db/database.js';
import {
  applyOoptRegistrySyncRows,
  computeOoptRegistryHash,
  hasOoptKeyFieldsChanged,
  getOoptChangeHistory,
  getOoptBoundary,
  getOoptDetails,
  markBoundariesForRefresh,
  getBoundaryHarvesterStatus,
  runBoundaryHarvesterStep,
} from './src/services/ooptService.js';
import {
  calculateGeometryCentroid,
  isPointInGeometry,
  reconcileOoptCoordinatesFromBoundaries,
} from './src/services/oopt/boundaries.js';

console.log('=== RUNNING OOPT SYNC, DOCUMENTS & BOUNDARY REFRESH TESTS ===\n');

const TEST_NID_1 = 999999901;
const TEST_NID_2 = 999999902;

const preExistingRefreshNids = db
  .prepare('SELECT nid FROM oopt_boundaries WHERE needs_refresh = 1')
  .all()
  .map(r => r.nid);

function cleanup() {
  db.prepare('DELETE FROM oopt_change_log WHERE nid IN (?, ?)').run(TEST_NID_1, TEST_NID_2);
  db.prepare('DELETE FROM oopt_boundaries WHERE nid IN (?, ?)').run(TEST_NID_1, TEST_NID_2);
  db.prepare('DELETE FROM oopt_registry WHERE nid IN (?, ?)').run(TEST_NID_1, TEST_NID_2);
  db.prepare('UPDATE oopt_boundaries SET needs_refresh = 0 WHERE needs_refresh = 1').run();
  if (preExistingRefreshNids.length > 0) {
    const restoreStmt = db.prepare('UPDATE oopt_boundaries SET needs_refresh = 1 WHERE nid = ?');
    for (const nid of preExistingRefreshNids) restoreStmt.run(nid);
  }
}

try {
  cleanup();

  // 1. Verify SQLite schema migrations
  const regCols = db.pragma('table_info(oopt_registry)').map(c => c.name);
  assert.ok(regCols.includes('documents'), 'oopt_registry must have documents column');
  assert.ok(regCols.includes('regime_allowed'), 'oopt_registry must have regime_allowed column');
  assert.ok(regCols.includes('regime_forbidden'), 'oopt_registry must have regime_forbidden column');
  assert.ok(regCols.includes('registry_hash'), 'oopt_registry must have registry_hash column');

  const bndCols = db.pragma('table_info(oopt_boundaries)').map(c => c.name);
  assert.ok(bndCols.includes('needs_refresh'), 'oopt_boundaries must have needs_refresh column');

  const metaTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sync_metadata'").get();
  assert.ok(metaTable, 'sync_metadata table must exist');
  const changeLogTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='oopt_change_log'").get();
  assert.ok(changeLogTable, 'oopt_change_log table must exist');
  console.log('✅ PASS: SQLite schema columns, sync_metadata, and oopt_change_log verified');

  // 2. Verify applyOoptRegistrySyncRows change detection & boundary marking
  const baseRow = {
    nid: TEST_NID_1,
    title: 'Тестовый Заказник Альфа',
    sig: 'regional',
    sig_display: 'Региональное',
    status: 'действующий',
    category: 'государственный природный заказник',
    agency: 'Минприроды',
    ate: 'Новосибирская область',
    start_date: '2001-05-10',
    area: 1500.5,
    area_aquatory: 120.0,
    area_protection_zone: 300.0,
  };

  const firstSync = applyOoptRegistrySyncRows([baseRow], { detectChanges: true });
  assert.strictEqual(firstSync.insertedCount, 1, 'First sync should insert 1 record');
  assert.strictEqual(firstSync.changedCount, 0, 'First sync should have 0 changed records');

  // Enrich with cached docs, regime, coords, and boundary
  const sampleDocs = [{ id: 1, title: 'Постановление №123', number: '123', date_accepted: '2020-01-15', file_url: 'https://example.com/doc.pdf' }];
  db.prepare(`
    UPDATE oopt_registry
    SET lat = 55.1234, lon = 82.5678, bbox = '[82.4,55.0,82.7,55.2]',
        documents = ?, regime_allowed = ?, regime_forbidden = ?,
        nested_oopt = '[]', clusters = '[]', international_status = ''
    WHERE nid = ?
  `).run(JSON.stringify(sampleDocs), 'Разрешен туризм', 'Запрещена рубка леса', TEST_NID_1);

  db.prepare(`
    INSERT INTO oopt_boundaries (nid, has_boundary, geometry, minpriroda_lat, minpriroda_lon, needs_refresh, fetched_at)
    VALUES (?, 1, '{"type":"Point","coordinates":[82.5678,55.1234]}', 55.1234, 82.5678, 0, CURRENT_TIMESTAMP)
  `).run(TEST_NID_1);

  // Re-sync identical record -> must NOT mark boundary for refresh and must preserve docs/coords
  const sameSync = applyOoptRegistrySyncRows([baseRow], { detectChanges: true });
  assert.strictEqual(sameSync.insertedCount, 0);
  assert.strictEqual(sameSync.changedCount, 0, 'Identical record must not be flagged as changed');
  assert.strictEqual(sameSync.boundariesMarkedForRefresh, 0);

  const bndAfterSame = db.prepare('SELECT needs_refresh FROM oopt_boundaries WHERE nid = ?').get(TEST_NID_1);
  assert.strictEqual(bndAfterSame.needs_refresh, 0, 'needs_refresh must remain 0 when fields are unchanged');

  // Re-sync with changed area -> MUST mark boundary needs_refresh = 1 and preserve enriched columns
  const updatedRow = { ...baseRow, area: 1750.25 };
  assert.strictEqual(hasOoptKeyFieldsChanged(baseRow, updatedRow), true);
  assert.notStrictEqual(computeOoptRegistryHash(baseRow), computeOoptRegistryHash(updatedRow));

  const changedSync = applyOoptRegistrySyncRows([updatedRow], { detectChanges: true });
  assert.strictEqual(changedSync.changedCount, 1, 'Changed area must increment changedCount');
  assert.strictEqual(changedSync.boundariesMarkedForRefresh, 1, 'Changed area must mark 1 boundary for refresh');

  const bndAfterChange = db.prepare('SELECT needs_refresh FROM oopt_boundaries WHERE nid = ?').get(TEST_NID_1);
  assert.strictEqual(bndAfterChange.needs_refresh, 1, 'needs_refresh must be set to 1 on change');

  const regAfterChange = db.prepare('SELECT area, lat, lon, documents, regime_allowed, regime_forbidden, registry_hash FROM oopt_registry WHERE nid = ?').get(TEST_NID_1);
  assert.strictEqual(regAfterChange.area, 1750.25);
  assert.strictEqual(regAfterChange.lat, 55.1234, 'Existing lat must be preserved across registry sync');
  assert.strictEqual(regAfterChange.regime_allowed, 'Разрешен туризм', 'Existing regime_allowed must be preserved');
  assert.strictEqual(regAfterChange.registry_hash, computeOoptRegistryHash(updatedRow));

  const history = getOoptChangeHistory(TEST_NID_1, 5);
  assert.strictEqual(history.length, 1, 'Change log must contain 1 entry');
  assert.strictEqual(history[0].changes[0].field, 'area');
  assert.strictEqual(history[0].changes[0].oldValue, 1500.5);
  assert.strictEqual(history[0].changes[0].newValue, 1750.25);

  const bndResponse = await getOoptBoundary(TEST_NID_1);
  assert.ok(Array.isArray(bndResponse.changeHistory) && bndResponse.changeHistory.length === 1, 'getOoptBoundary must include changeHistory');
  console.log('✅ PASS: syncOoptRegistry change detection, hash update, boundary needs_refresh flagging, and oopt_change_log verified');

  // 3. Verify getOoptDetails parses cached documents JSON & regime fields from SQLite without overwriting coords
  const details = await getOoptDetails(TEST_NID_1);
  assert.ok(Array.isArray(details.documents), 'getOoptDetails must return documents as an Array');
  assert.strictEqual(details.documents.length, 1);
  assert.strictEqual(details.documents[0].title, 'Постановление №123');
  assert.strictEqual(details.regime_allowed, 'Разрешен туризм');
  assert.strictEqual(details.regime_forbidden, 'Запрещена рубка леса');
  console.log('✅ PASS: getOoptDetails returns parsed documents and regime fields from SQLite cache');

  // 4. Verify runBoundaryHarvesterStep picks up needs_refresh=1 and stale boundaries (>45 days)
  applyOoptRegistrySyncRows([{ ...baseRow, nid: TEST_NID_2, title: 'Тестовый Заказник Бета' }], { detectChanges: true });
  db.prepare(`
    INSERT INTO oopt_boundaries (nid, has_boundary, geometry, minpriroda_lat, minpriroda_lon, needs_refresh, fetched_at)
    VALUES (?, 1, '{"type":"Point","coordinates":[83.0,55.0]}', 55.0, 83.0, 0, datetime('now', '-60 days'))
  `).run(TEST_NID_2);

  const statusBefore = getBoundaryHarvesterStatus(45);
  assert.ok(statusBefore.needsRefresh >= 1, 'Status must report at least 1 boundary needing refresh');
  assert.ok(statusBefore.staleCount >= 1, 'Status must report at least 1 stale boundary (>45 days)');

  const fetchedNids = [];
  const batchLimit = statusBefore.missingPota + statusBefore.needsRefresh + statusBefore.staleCount + 10;
  const harvestRes = await runBoundaryHarvesterStep(batchLimit, 0, {
    staleDays: 45,
    fetcher: async (nid) => {
      fetchedNids.push(nid);
      if (nid === TEST_NID_1 || nid === TEST_NID_2) {
        db.prepare(`UPDATE oopt_boundaries SET needs_refresh = 0, fetched_at = CURRENT_TIMESTAMP WHERE nid = ?`).run(nid);
        return { nid, hasBoundary: true, geometry: { type: 'Point', coordinates: [82.5, 55.1] } };
      }
      return { nid, hasBoundary: false, geometry: null };
    }
  });
  assert.ok(fetchedNids.includes(TEST_NID_1), 'Harvester must process needs_refresh=1 boundary');
  assert.ok(fetchedNids.includes(TEST_NID_2), 'Harvester must process stale (>45 days) boundary');
  assert.ok(harvestRes.refreshedCount >= 2, 'Harvester summary must count refreshed boundaries');

  const bnd1Cleared = db.prepare('SELECT needs_refresh FROM oopt_boundaries WHERE nid = ?').get(TEST_NID_1);
  assert.strictEqual(bnd1Cleared.needs_refresh, 0, 'needs_refresh must be cleared after successful harvest');

  // 5. Verify markBoundariesForRefresh
  const markRes = markBoundariesForRefresh({ scope: 'all' });
  assert.ok(markRes.marked >= 2);
  console.log('✅ PASS: Harvester priority queue (needs_refresh + stale > 45d) and markBoundariesForRefresh verified');

  // 6. Verify guaranteed interior point (U-shape, donut hole, and MultiPolygon cluster reconcile)
  const uShape = {
    type: 'Polygon',
    coordinates: [[
      [82.0, 55.0], [83.0, 55.0], [83.0, 56.0], [82.8, 56.0],
      [82.8, 55.2], [82.2, 55.2], [82.2, 56.0], [82.0, 56.0], [82.0, 55.0]
    ]],
  };
  const uCenter = calculateGeometryCentroid(uShape);
  assert.ok(uCenter && isPointInGeometry(uCenter.lat, uCenter.lon, uShape), `U-shape centroid must lie strictly inside polygon, got ${JSON.stringify(uCenter)}`);

  const donut = {
    type: 'Polygon',
    coordinates: [
      [[82.0, 55.0], [83.0, 55.0], [83.0, 56.0], [82.0, 56.0], [82.0, 55.0]],
      [[82.2, 55.2], [82.8, 55.2], [82.8, 55.8], [82.2, 55.8], [82.2, 55.2]],
    ],
  };
  const donutCenter = calculateGeometryCentroid(donut);
  assert.ok(donutCenter && isPointInGeometry(donutCenter.lat, donutCenter.lon, donut), `Donut centroid must lie inside ring and outside hole, got ${JSON.stringify(donutCenter)}`);

  const multiCluster = {
    type: 'MultiPolygon',
    coordinates: [
      [[[92.0, 55.5], [92.1, 55.5], [92.1, 55.6], [92.0, 55.6], [92.0, 55.5]]], // small cluster
      [[[93.0, 56.0], [93.6, 56.0], [93.6, 56.4], [93.0, 56.4], [93.0, 56.0]]], // large cluster
    ],
  };
  // Place oopt_registry point in the empty gap between clusters (inside outer bbox, but outside both polygons!)
  db.prepare('UPDATE oopt_registry SET lat = 55.8, lon = 92.5 WHERE nid = ?').run(TEST_NID_1);
  db.prepare(`
    UPDATE oopt_boundaries
    SET has_boundary = 1, geometry = ?, minpriroda_lat = 55.8, minpriroda_lon = 92.5
    WHERE nid = ?
  `).run(JSON.stringify(multiCluster), TEST_NID_1);

  assert.strictEqual(isPointInGeometry(55.8, 92.5, multiCluster), false, 'Gap point must be outside MultiPolygon');
  reconcileOoptCoordinatesFromBoundaries();
  const fixedReg = db.prepare('SELECT lat, lon FROM oopt_registry WHERE nid = ?').get(TEST_NID_1);
  assert.ok(isPointInGeometry(fixedReg.lat, fixedReg.lon, multiCluster), `Reconciled cluster point must lie strictly inside MultiPolygon, got ${JSON.stringify(fixedReg)}`);
  assert.ok(fixedReg.lon >= 93.0 && fixedReg.lon <= 93.6 && fixedReg.lat >= 56.0 && fixedReg.lat <= 56.4, `Reconciled point must land inside the largest cluster by area, got ${JSON.stringify(fixedReg)}`);
  console.log('✅ PASS: Guaranteed interior point (U-shape, hole, MultiPolygon cluster reconcile) verified');

  console.log('\n🎉 ALL OOPT SYNC, DOCUMENTS & BOUNDARY REFRESH TESTS PASSED!');
} finally {
  cleanup();
}
