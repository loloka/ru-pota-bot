import assert from 'assert';
import {
  parseRdaCodeList,
  buildRdaOptions,
  buildRdaPickKeyboard,
  buildRdaPickMessage,
  buildRdaSpotMessage,
} from './src/bot/commands/rda.js';
import { extractRdaCode } from './src/services/clusterWorker.js';

console.log('=== RUNNING RDA MULTI-DISTRICT SELECTION TESTS ===\n');

// 1. Explicit RDA in comments (auto-forward flow) remains intact
assert.strictEqual(extractRdaCode('RDA: NS-03'), 'NS-03', 'Comment RDA should still be extracted');
assert.strictEqual(extractRdaCode('RDA: NS-03/NS-04'), 'NS-03, NS-04', 'Multiple comment RDA should still be extracted');
console.log('✅ PASS: Explicit comment RDA extraction is unchanged');

// 2. Parsing combined resolver codes into distinct candidates
assert.deepStrictEqual(parseRdaCodeList('MA-01/MO-01'), ['MA-01', 'MO-01']);
assert.deepStrictEqual(parseRdaCodeList('NS-03/04'), ['NS-03', 'NS-04']);
assert.deepStrictEqual(parseRdaCodeList('MA-01, MO-01'), ['MA-01', 'MO-01']);
assert.deepStrictEqual(parseRdaCodeList('NS-03/NS-04'), ['NS-03', 'NS-04']);
assert.deepStrictEqual(parseRdaCodeList('MA-01/MO-01/MA-01'), ['MA-01', 'MO-01'], 'Duplicates should be removed');
assert.deepStrictEqual(parseRdaCodeList(''), []);
console.log('✅ PASS: Combined RDA codes parse into distinct candidates');

// 3. Resolver options align names with codes
const options = buildRdaOptions({
  code: 'MA-01/MO-01',
  name: 'Москва / Московская область',
});
assert.deepStrictEqual(options, [
  { code: 'MA-01', name: 'Москва' },
  { code: 'MO-01', name: 'Московская область' },
]);

const singleOption = buildRdaOptions({
  code: 'NS-10',
  name: 'Новосибирский район',
});
assert.deepStrictEqual(singleOption, [{ code: 'NS-10', name: 'Новосибирский район' }]);
assert.strictEqual(buildRdaOptions(null).length, 0);
console.log('✅ PASS: Resolver options preserve district names');

// 4. Inline keyboard forces a specific RDA choice or cancel
const keyboard = buildRdaPickKeyboard('abc123', options);
assert.strictEqual(keyboard.inline_keyboard.length, 3, 'Two RDA buttons + cancel row');
assert.strictEqual(keyboard.inline_keyboard[0][0].callback_data, 'rda_pick:abc123:MA-01');
assert.strictEqual(keyboard.inline_keyboard[1][0].callback_data, 'rda_pick:abc123:MO-01');
assert.strictEqual(keyboard.inline_keyboard[2][0].callback_data, 'rda_pick:abc123:cancel');
assert(keyboard.inline_keyboard[0][0].text.includes('MA-01'), 'Button text should include RDA code');
assert(keyboard.inline_keyboard[0][0].text.includes('Москва'), 'Button text should include district name');
console.log('✅ PASS: Inline keyboard offers each specific RDA and cancel');

// 5. Prompt and spot message formatting
const spot = {
  callsign: 'UA0A',
  potaRef: 'RU-0017',
  parkName: 'Красноярские Столбы <NP>',
  freq: '14150',
  mode: 'SSB',
  comment: 'Test <comment>',
  sourceTimeMs: Date.UTC(2026, 11, 25, 6, 33),
};

const pickMsg = buildRdaPickMessage(spot, options);
assert(pickMsg.includes('Выберите район RDA'), 'Prompt should explain selection');
assert(pickMsg.includes('MA-01') && pickMsg.includes('MO-01'), 'Prompt should list candidates');
assert(pickMsg.includes('https://rupota.ru/park/RU-0017'), 'Prompt should link park name to RU-POTA');
assert(pickMsg.includes('Красноярские Столбы'), 'Prompt should use Russian park name from OOPT registry');
assert(pickMsg.includes('Национальный парк'), 'Prompt should use translated park type');

const spotMsg = buildRdaSpotMessage(spot, 'MA-01', 'Москва');
assert(spotMsg.includes('RDA: MA-01'), 'Spot message should include selected RDA');
assert(spotMsg.includes('(Москва)'), 'Spot message should include selected RDA name');
assert(spotMsg.includes('UA0A') && spotMsg.includes('RU-0017'), 'Spot message should include callsign and park');
assert(spotMsg.includes('<a href="https://rupota.ru/park/RU-0017">Красноярские Столбы</a>'), 'Spot message should link Russian park name to RU-POTA');
assert(spotMsg.includes('(Национальный парк)'), 'Spot message should show translated park type');
assert(spotMsg.includes('Test &lt;comment&gt;'), 'Spot message must escape HTML in comment');
console.log('✅ PASS: Selection prompt and spot message formats are valid');

console.log('\n--- ALL RDA SELECTION TESTS PASSED! ---');
