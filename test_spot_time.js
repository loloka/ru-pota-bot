import assert from 'assert';
import { formatSpotTimeUtc, buildSpotTimeLine, parseSpotTimeUtc } from './src/services/spotTime.js';

console.log('=== RUNNING SPOT TIME UTC FORMAT TESTS ===\n');

// POTA API returns UTC without timezone suffix; must not be shifted by server local TZ
assert.strictEqual(formatSpotTimeUtc('2026-12-24T07:58:46'), '24.12.2026 07:58 UTC');
assert.strictEqual(formatSpotTimeUtc('2026-12-24 07:58:46'), '24.12.2026 07:58 UTC');
assert.strictEqual(formatSpotTimeUtc('2026-12-24T07:58:46Z'), '24.12.2026 07:58 UTC');
assert.strictEqual(formatSpotTimeUtc('2026-12-24T07:58:46+03:00'), '24.12.2026 04:58 UTC');
assert.strictEqual(formatSpotTimeUtc(new Date(Date.UTC(2026, 11, 24, 23, 5))), '24.12.2026 23:05 UTC');
assert.strictEqual(parseSpotTimeUtc('2026-12-24T07:58:46').getUTCHours(), 7);
assert.strictEqual(buildSpotTimeLine('2026-12-24T07:58:46'), '🕒 24.12.2026 07:58 UTC');
console.log('✅ PASS: spot timestamps formatted in UTC (with/without timezone suffix, Date objects)');

console.log('--- ALL SPOT TIME TESTS PASSED! ---');
