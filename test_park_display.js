import assert from 'assert';
import {
  RUPOTA_PARK_URL_BASE,
  formatParkTypeRu,
  splitParkNameAndType,
  getParkDisplayInfo,
  getParkSpotTitleHtml,
} from './src/services/parkDisplayService.js';

console.log('=== RUNNING PARK DISPLAY / LOCALIZATION TESTS ===\n');

// 1. Russian OOPT registry lookup takes priority for linked RU parks
const ru0017 = getParkDisplayInfo('RU-0017', 'Красноярские Столбы National Park');
assert.strictEqual(ru0017.name, 'Красноярские Столбы');
assert.strictEqual(ru0017.type, 'Национальный парк');
assert.strictEqual(ru0017.url, `${RUPOTA_PARK_URL_BASE}RU-0017`);
assert.strictEqual(ru0017.url, 'https://rupota.ru/park/RU-0017');
console.log('✅ PASS: RU-0017 resolves to Russian title, translated type and RU-POTA URL');

// 2. Spot title HTML links Russian park name to our site and shows translated type
const title = getParkSpotTitleHtml('RU-0017', 'Красноярские Столбы National Park');
assert.strictEqual(
  title.titleHtml,
  '<i><a href="https://rupota.ru/park/RU-0017">Красноярские Столбы</a></i> (Национальный парк)',
);
console.log('✅ PASS: Spot title HTML contains linked Russian name and translated type');

// 3. Splitting combined POTA names and translating common types
const parsed = splitParkNameAndType('Красноярские Столбы National Park');
assert.strictEqual(parsed.name, 'Красноярские Столбы');
assert.strictEqual(parsed.type, 'Национальный парк');

const monument = splitParkNameAndType('Some Area Natural Monument');
assert.strictEqual(monument.name, 'Some Area');
assert.strictEqual(monument.type, 'Памятник природы');

const preserve = splitParkNameAndType('Spring Creek Forest State Preserve');
assert.strictEqual(preserve.name, 'Spring Creek Forest');
assert.strictEqual(preserve.type, 'Природный заповедник штата');

const withExplicitType = splitParkNameAndType('Красноярские Столбы', 'National Park');
assert.deepStrictEqual(withExplicitType, { name: 'Красноярские Столбы', type: 'Национальный парк' });
console.log('✅ PASS: Combined POTA names split and park types translate to Russian');

// 4. Foreign / unmatched park falls back to clean English name with translated suffix
const foreign = getParkDisplayInfo('US-4423', 'Spring Creek Forest State Preserve');
assert.strictEqual(foreign.name, 'Spring Creek Forest');
assert.strictEqual(foreign.type, 'Природный заповедник штата');
assert.strictEqual(foreign.url, 'https://rupota.ru/park/US-4423');

const escaped = getParkSpotTitleHtml('ZZ-9999', 'Test <Park> National Park');
assert(escaped.titleHtml.includes('Test &lt;Park&gt;'), 'Fallback park name must be HTML-escaped');
assert(!escaped.titleHtml.includes('<Park>'), 'Raw HTML from fallback name must not leak');
console.log('✅ PASS: Fallback names, URLs and HTML escaping work');

// 5. Russian category labels are human-readable
assert.strictEqual(formatParkTypeRu('национальный парк'), 'Национальный парк');
assert.strictEqual(formatParkTypeRu('памятник природы'), 'Памятник природы');
assert.strictEqual(formatParkTypeRu('государственный природный заказник'), 'Государственный природный заказник');
console.log('✅ PASS: Russian OOPT categories are formatted for display');

console.log('\n--- ALL PARK DISPLAY TESTS PASSED! ---');
