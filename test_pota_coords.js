import assert from 'assert';
import db from './src/db/database.js';
import { parseCsv, serializeCsv } from './src/services/potaBulkLinksService.js';
import { analyzePotaCoordsCsv, generatePotaCoordsCsv } from './src/services/potaCoordFixService.js';

console.log('=== RUNNING POTA COORDINATE FIX TESTS ===\n');

const headers = [
  'reference', 'name', 'parktype', 'program', 'locations',
  'latitude', 'longitude', 'website', 'comments', 'accessMethods', 'activationMethods', 'active',
];

const target = db.prepare(`
  SELECT nid, title, lat, lon FROM oopt_registry
  WHERE UPPER(pota_ref) = 'RU-6720' ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC LIMIT 1
`).get();
assert.ok(target, 'RU-6720 must exist in local DB for coordinate test');
const boundary = db.prepare('SELECT geometry FROM oopt_boundaries WHERE nid = ? AND has_boundary = 1').get(target.nid);
assert.ok(boundary?.geometry, 'RU-6720 boundary geometry must exist in local DB');

const target1 = db.prepare(`
  SELECT nid, title, lat, lon FROM oopt_registry
  WHERE UPPER(pota_ref) = 'RU-0001' ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC LIMIT 1
`).get();
assert.ok(target1, 'RU-0001 must exist in local DB');
const insideLat = Number(target.lat).toFixed(4);
const insideLon = Number(target.lon).toFixed(4);
const insideLat1 = Number(target1.lat).toFixed(4);
const insideLon1 = Number(target1.lon).toFixed(4);

const sampleCsv = serializeCsv(headers, [
  {
    reference: 'RU-6720',
    name: 'Каменная Гора',
    parktype: 'State Natural Reserve',
    program: 'European Russia',
    locations: 'RU-ME',
    latitude: '56.9',
    longitude: '49.4',
    website: 'https://rupota.ru/park/RU-6720',
    comments: 'Test comment, with comma',
    accessMethods: 'Foot;Other',
    activationMethods: 'Pedestrian;Other',
    active: '1',
  },
  {
    reference: 'RU-0001',
    name: 'Алания',
    parktype: 'National Park',
    program: 'European Russia',
    locations: 'RU-NO',
    latitude: insideLat1,
    longitude: insideLon1,
    website: 'https://rupota.ru/park/RU-0001',
    comments: '',
    accessMethods: 'Foot',
    activationMethods: 'Pedestrian',
    active: '1',
  },
  {
    reference: 'RU-99991',
    name: 'No OOPT match',
    parktype: 'State Natural Reserve',
    program: 'European Russia',
    locations: 'RU-ME',
    latitude: '56.1',
    longitude: '49.1',
    website: 'https://rupota.ru/park/RU-99991',
    comments: '',
    accessMethods: 'Foot',
    activationMethods: 'Pedestrian',
    active: '1',
  },
  {
    reference: 'US-0001',
    name: 'Foreign Park',
    parktype: 'State Park',
    program: 'United States Of America',
    locations: 'US-FL',
    latitude: '30.1',
    longitude: '-84.1',
    website: 'https://example.org/us-park',
    comments: '',
    accessMethods: 'Foot',
    activationMethods: 'Pedestrian',
    active: '1',
  },
]);

const analysis = analyzePotaCoordsCsv(sampleCsv);
assert.strictEqual(analysis.stats.totalRows, 4);
assert.strictEqual(analysis.stats.ruRows, 3);
assert.strictEqual(analysis.stats.skippedNonRu, 1);
assert.strictEqual(analysis.stats.outsideBoundary, 1);
assert.strictEqual(analysis.stats.insideBoundary, 1);
assert.strictEqual(analysis.stats.buckets.over5km, 1);
assert.strictEqual(analysis.preview.length, 1);
assert.strictEqual(analysis.preview[0].reference, 'RU-6720');
assert.strictEqual(Number(analysis.preview[0].suggestedLat), Number(insideLat));
assert.strictEqual(Number(analysis.preview[0].suggestedLon), Number(insideLon));
console.log('✅ PASS: analyzePotaCoordsCsv detects points outside OOPT boundary');

const generated = generatePotaCoordsCsv(sampleCsv, { thresholdKm: 0.2 });
assert.strictEqual(generated.stats.selectedToFix, 1);
assert.strictEqual(generated.stats.chunksCount, 1);
assert.ok(generated.filename.endsWith('.csv'));
const out = parseCsv(generated.csv);
assert.strictEqual(out.records.length, 1);
assert.strictEqual(out.records[0].reference, 'RU-6720');
assert.strictEqual(out.records[0].latitude, insideLat);
assert.strictEqual(out.records[0].longitude, insideLon);
assert.strictEqual(out.records[0].comments, 'Test comment, with comma');
assert.strictEqual(out.records[0].website, 'https://rupota.ru/park/RU-6720');
console.log('✅ PASS: generatePotaCoordsCsv rewrites only latitude/longitude from validated OOPT point');

const none = generatePotaCoordsCsv(sampleCsv, { thresholdKm: 200 });
assert.strictEqual(none.stats.selectedToFix, 0);
assert.strictEqual(parseCsv(none.csv).records.length, 0);
console.log('✅ PASS: threshold filters out smaller discrepancies');

console.log('--- ALL POTA COORDINATE FIX TESTS PASSED! ---');
