import assert from 'assert';
import db from './src/db/database.js';
import {
  markParkInactive,
  markParkActive,
  getInactivePark,
  isInactivePark,
  isParkActiveFromApiData,
} from './src/services/potaParkStatusService.js';
import { renderParkPageHtml } from './src/web/views/parkPageView.js';

console.log('=== RUNNING INACTIVE POTA PARK STATUS TESTS ===\n');

const testRef = 'RU-99998';
try {
  db.prepare('DELETE FROM pota_inactive_parks WHERE reference = ?').run(testRef);

  assert.strictEqual(isInactivePark(testRef), false, 'Unknown park is not inactive');
  assert.strictEqual(isParkActiveFromApiData({ active: 0 }), false, 'POTA active=0 must be inactive');
  assert.strictEqual(isParkActiveFromApiData({ active: '0' }), false, 'POTA active="0" must be inactive');
  assert.strictEqual(isParkActiveFromApiData({ active: 1 }), true, 'POTA active=1 must be active');
  assert.strictEqual(isParkActiveFromApiData({}), true, 'Missing active field defaults to active');
  console.log('✅ PASS: API active flag interpretation');

  assert.strictEqual(markParkInactive(testRef, { name: 'Test Inactive Park', reason: 'inactive_in_pota' }), true);
  assert.strictEqual(isInactivePark(testRef), true, 'Park must be marked inactive in DB');
  const row = getInactivePark(testRef);
  assert.strictEqual(row.reference, testRef);
  assert.strictEqual(row.name, 'Test Inactive Park');
  assert.strictEqual(row.reason, 'inactive_in_pota');
  console.log('✅ PASS: markParkInactive / isInactivePark / getInactivePark');

  const ruHtml = renderParkPageHtml({
    resolved: { potaRef: testRef, hasPota: true, hasOopt: false, title: 'Тестовый парк', inactive: true },
    lang: 'ru',
  });
  assert.ok(ruHtml.includes('Неактивен в POTA'), 'RU park page must show inactive badge');
  assert.ok(ruHtml.includes('Споты и активации по этой референции заблокированы'), 'RU park page must show inactive warning');

  const enHtml = renderParkPageHtml({
    resolved: { potaRef: testRef, hasPota: true, hasOopt: false, title: 'Test park', inactive: true },
    lang: 'en',
  });
  assert.ok(enHtml.includes('Inactive in POTA'), 'EN park page must show inactive badge');
  assert.ok(enHtml.includes('Spots and activations for this reference are blocked'), 'EN park page must show inactive warning');
  console.log('✅ PASS: Park page displays inactive badge and warning in RU and EN');

  assert.strictEqual(markParkActive(testRef), true);
  assert.strictEqual(isInactivePark(testRef), false, 'markParkActive must unmark park');
  console.log('✅ PASS: markParkActive removes inactive mark');

  console.log('--- ALL INACTIVE POTA PARK STATUS TESTS PASSED! ---');
} finally {
  db.prepare('DELETE FROM pota_inactive_parks WHERE reference = ?').run(testRef);
}
