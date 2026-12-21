import assert from 'assert';
import db from './src/db/database.js';
import {
  parseCsv,
  serializeCsv,
  analyzePotaBulkCsv,
  generatePotaBulkCsv,
  buildRupotaParkUrl,
  getOfficialWebsiteSnapshot,
} from './src/services/potaBulkLinksService.js';

console.log('=== RUNNING POTA BULK LINKS CSV TESTS ===\n');

const headers = [
  'reference', 'name', 'parktype', 'program', 'locations',
  'latitude', 'longitude', 'website', 'comments', 'accessMethods', 'activationMethods', 'active',
];

function row(values) {
  return headers.map((h) => values[h] ?? '').join(',');
}

const sampleRecords = [
  {
    reference: 'RU-6720',
    name: 'Каменная Гора State Natural Reserve',
    parktype: 'State Natural Reserve',
    program: 'European Russia',
    locations: 'RU-ME',
    latitude: '56.6319',
    longitude: '49.0648',
    website: 'https://ooptaari.nextgis.ru/node/37267',
    comments: 'Площадь: 1 306,98 га',
    accessMethods: 'Foot;Other',
    activationMethods: 'Pedestrian;Other',
    active: '1',
  },
  {
    reference: 'RU-99991',
    name: 'Test Official Site Park',
    parktype: 'National Park',
    program: 'European Russia',
    locations: 'RU-ME',
    latitude: '56.1',
    longitude: '49.1',
    website: 'https://example.org/official-park',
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
  {
    reference: '',
    name: 'Brand New Park',
    parktype: 'State Natural Reserve',
    program: 'European Russia',
    locations: 'RU-ME',
    latitude: '56.2',
    longitude: '49.2',
    website: 'https://карта.оцзк.рф/',
    comments: '',
    accessMethods: 'Foot',
    activationMethods: 'Pedestrian',
    active: '1',
  },
];
const sampleCsv = serializeCsv(headers, sampleRecords, { withBom: true });

try {
  // 1. CSV parser: BOM, quoted comma cell, round-trip
  const parsed = parseCsv(sampleCsv);
  assert.strictEqual(parsed.headers.length, headers.length);
  assert.strictEqual(parsed.records.length, 4);
  assert.strictEqual(parsed.records[0].comments, 'Площадь: 1 306,98 га');
  const roundTrip = parseCsv(serializeCsv(headers, parsed.records));
  assert.strictEqual(roundTrip.records.length, 4);
  assert.strictEqual(roundTrip.records[1].name, 'Test Official Site Park');
  console.log('✅ PASS: CSV parser/serializer handles BOM, quotes and round-trip');

  const parsedQuoted = parseCsv('a,b\r\n"x, y","line1\nline2"\r\n"he said ""hi""",z\r\n');
  assert.strictEqual(parsedQuoted.records[0].a, 'x, y');
  assert.strictEqual(parsedQuoted.records[0].b, 'line1\nline2');
  assert.strictEqual(parsedQuoted.records[1].a, 'he said "hi"');
  console.log('✅ PASS: CSV parser handles embedded commas, newlines and escaped quotes');

  // 2. Analyze
  const analysis = analyzePotaBulkCsv(sampleCsv);
  assert.strictEqual(analysis.stats.totalRows, 4);
  assert.strictEqual(analysis.stats.newParksWithoutRef, 1);
  assert.strictEqual(analysis.stats.ruRows, 2);
  assert.strictEqual(analysis.stats.nonRuRows, 1);
  assert.strictEqual(analysis.stats.needsWebsiteChange, 2);
  assert.strictEqual(analysis.stats.nextgisLinks, 1);
  assert.strictEqual(analysis.stats.officialWebsites, 1);
  const meRegion = analysis.regions.find((r) => r.code === 'RU-ME');
  assert.ok(meRegion, 'RU-ME region must be detected');
  assert.strictEqual(meRegion.total, 2);
  assert.strictEqual(meRegion.needsChange, 2);
  assert.strictEqual(buildRupotaParkUrl('ru-6720'), 'https://rupota.ru/park/RU-6720');
  console.log('✅ PASS: analyzePotaBulkCsv summarizes RU rows and regions');

  // 3. Generate for a single test region
  const regionResult = generatePotaBulkCsv(sampleCsv, { scope: 'region', region: 'RU-ME' });
  assert.strictEqual(regionResult.stats.changedRows, 2);
  assert.strictEqual(regionResult.stats.websiteChanged, 2);
  assert.strictEqual(regionResult.stats.websiteChanged, 2);
  const regionParsed = parseCsv(regionResult.csv);
  assert.strictEqual(regionParsed.records.length, 2);
  const ru6720 = regionParsed.records.find((r) => r.reference === 'RU-6720');
  assert.strictEqual(ru6720.website, 'https://rupota.ru/park/RU-6720');
  assert.strictEqual(ru6720.name, 'Каменная Гора State Natural Reserve');
  assert.strictEqual(ru6720.comments, 'Площадь: 1 306,98 га');
  assert.strictEqual(ru6720.active, '1');
  const official = regionParsed.records.find((r) => r.reference === 'RU-99991');
  assert.strictEqual(official.website, 'https://rupota.ru/park/RU-99991');
  assert.strictEqual(getOfficialWebsiteSnapshot('RU-99991'), 'https://example.org/official-park');
  assert.strictEqual(getOfficialWebsiteSnapshot('RU-6720'), null, 'NextGIS link must not be saved as official website');
  console.log('✅ PASS: regional CSV updates only selected region and snapshots official websites');

  // 4. Generate for all RU parks + Russian names
  const allResult = generatePotaBulkCsv(sampleCsv, { scope: 'all', renameRussian: true });
  assert.strictEqual(allResult.stats.changedRows, 2);
  const allParsed = parseCsv(allResult.csv);
  assert.strictEqual(allParsed.records.length, 2);
  const ooptTitle = db.prepare(`
    SELECT title FROM oopt_registry WHERE UPPER(pota_ref) = 'RU-6720'
    ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC LIMIT 1
  `).get()?.title;
  if (ooptTitle) {
    const rec = allParsed.records.find((r) => r.reference === 'RU-6720');
    assert.strictEqual(rec.name, ooptTitle, 'renameRussian must use Russian OOPT title');
    assert.ok(allResult.stats.renamed >= 1);
  }
  console.log('✅ PASS: all-RU CSV supports Russian park names from OOPT registry');

  // 5. Second run on already-updated CSV yields no changes
  const second = generatePotaBulkCsv(allResult.csv, { scope: 'all' });
  assert.strictEqual(second.stats.changedRows, 0);
  assert.strictEqual(second.stats.skippedUpToDate, 2);
  console.log('✅ PASS: already-updated parks are skipped');

  // 6. Large export is split into <=1000 park CSV files and packed into ZIP
  const manyRecords = [];
  for (let i = 0; i < 2505; i++) {
    manyRecords.push({
      reference: `RU-${10000 + i}`,
      name: `Test Park ${i}`,
      parktype: 'State Natural Reserve',
      program: 'European Russia',
      locations: 'RU-ME',
      latitude: '56.1',
      longitude: '49.1',
      website: 'https://ooptaari.nextgis.ru/node/1',
      comments: '',
      accessMethods: 'Foot',
      activationMethods: 'Pedestrian',
      active: '1',
    });
  }
  const manyCsv = serializeCsv(headers, manyRecords, { withBom: true });
  const chunked = generatePotaBulkCsv(manyCsv, { scope: 'all' });
  assert.strictEqual(chunked.stats.changedRows, 2505);
  assert.strictEqual(chunked.chunksCount, 3);
  assert.strictEqual(chunked.stats.chunksCount, 3);
  assert.ok(chunked.zipBase64, 'Large export must return ZIP archive');
  assert.deepStrictEqual(chunked.chunkFiles.map((f) => f.rows), [1000, 1000, 505]);
  assert.ok(chunked.filename.endsWith('.zip'));
  const zipBuf = Buffer.from(chunked.zipBase64, 'base64');
  assert.strictEqual(zipBuf.slice(0, 4).toString('hex'), '504b0304', 'ZIP must start with PK signature');
  assert.ok(zipBuf.includes(Buffer.from('eljefe-rupota-website-all-ru-part01.csv')), 'ZIP must contain first chunk file');
  assert.ok(zipBuf.includes(Buffer.from('README.txt')), 'ZIP must contain README');
  const oneChunk = generatePotaBulkCsv(manyCsv, { scope: 'region', region: 'RU-ME' });
  assert.strictEqual(oneChunk.chunksCount, 3);
  console.log('✅ PASS: exports >1000 parks are split into <=1000-row CSV files inside ZIP');

  console.log('--- ALL POTA BULK LINKS TESTS PASSED! ---');
} finally {
  try {
    db.prepare("DELETE FROM pota_official_websites WHERE pota_ref = 'RU-99991'").run();
  } catch (_) {}
}
