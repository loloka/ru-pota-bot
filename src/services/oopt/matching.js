import fs from 'fs';
import path from 'path';
import axios from 'axios';
import db from '../../db/database.js';
import { potaApi } from '../../api/potaApi.js';
import {
  OOPT_BASE_URL,
  RUNTIME_PARKS_CACHE_PATH,
  ELJEFE_RU_CSV_PATH,
  getParksDatasetPath,
  invalidateStatsCache,
  getRussianPotaParks,
  cleanString,
  getDistanceKm,
  isPotaRestrictedAte,
  getDxEntity,
  getPotaLocationCode,
  POTA_LOCATION_CANONICAL,
  getRegionSqlCondition,
  isSameOrOverlappingRegion,
  REGION_HINT_MAP,
} from './shared.js';
import { reconcileOoptCoordinatesFromBoundaries } from './boundaries.js';
import { syncInactivePotaParks } from '../potaParkStatusService.js';

let activeSyncPromise = null;

export async function syncPotaParksWithApi() {
  if (activeSyncPromise) {
    console.log('[OOPT Service] ⏳ Sync already in progress, attaching to active operation...');
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    console.log('[OOPT Service] 🔄 Fetching latest POTA parks from official API...');
    const startTime = Date.now();
    const sourcePath = getParksDatasetPath();

    let existingFallback = [];
    if (fs.existsSync(sourcePath)) {
      try {
        existingFallback = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
      } catch (_) {}
    }

    const mapPark = (p) => ({
      reference: p.reference,
      name: p.name,
      lat: parseFloat(p.latitude) || 0,
      lon: parseFloat(p.longitude) || 0,
      grid: p.grid || '',
      region: p.locationDesc || '',
      website: p.website || '',
      activations: p.activations || 0,
      qsos: p.qsos || 0,
      notes: p.notes || '',
    });

    let updatedFromApi = false;
    let mappedRu = [];
    let mappedBy = [];
    let mappedKz = [];

    try {
      // 1. Fetch RU parks (with sequential non-blocking fallback)
      const ru = await potaApi.getProgramParks('RU').catch((err) => {
        console.warn('[OOPT Service] ⚠️ Could not fetch RU parks from API, using fallback:', err.message);
        return null;
      });
      if (Array.isArray(ru) && ru.length > 0) {
        mappedRu = ru.map(mapPark);
        updatedFromApi = true;
      }
    } catch (_) {}

    // Fallback for RU if network or API error
    if (mappedRu.length === 0) {
      mappedRu = existingFallback.filter(p => p.reference?.startsWith('RU-'));
    }

    try {
      // 2. Fetch BY parks
      const by = await potaApi.getProgramParks('BY').catch(() => null);
      if (Array.isArray(by) && by.length > 0) {
        mappedBy = by.map(mapPark);
      } else {
        mappedBy = existingFallback.filter(p => p.reference?.startsWith('BY-'));
      }
    } catch (_) {
      mappedBy = existingFallback.filter(p => p.reference?.startsWith('BY-'));
    }

    try {
      // 3. Fetch KZ parks
      const kz = await potaApi.getProgramParks('KZ').catch(() => null);
      if (Array.isArray(kz) && kz.length > 0) {
        mappedKz = kz.map(mapPark);
      } else {
        mappedKz = existingFallback.filter(p => p.reference?.startsWith('KZ-'));
      }
    } catch (_) {
      mappedKz = existingFallback.filter(p => p.reference?.startsWith('KZ-'));
    }

    const combined = [...mappedRu, ...mappedBy, ...mappedKz];

    if (combined.length === 0) {
      throw new Error('No POTA parks available in API or fallback file');
    }

    // Count regional entries (accounting for multi-region parks)
    let regionalEntries = 0;
    for (const p of mappedRu) {
      const locs = (p.region || '').split(',').map(s => s.trim()).filter(Boolean);
      regionalEntries += Math.max(1, locs.length);
    }

    // If updated from API, save to gitignored runtime cache file in data/
    if (updatedFromApi && combined.length > 0) {
      try {
        const cacheDir = path.dirname(RUNTIME_PARKS_CACHE_PATH);
        if (!fs.existsSync(cacheDir)) {
          fs.mkdirSync(cacheDir, { recursive: true });
        }
        fs.writeFileSync(RUNTIME_PARKS_CACHE_PATH, JSON.stringify(combined, null, 2), 'utf8');
      } catch (fsErr) {
        console.warn('[OOPT Service] ⚠️ Could not write parks cache file:', fsErr.message);
      }
    }

    // Run matching with oopt_registry
    const matchResult = syncPotaMatches();

    // Reconcile inactive POTA parks (active=0 / absent from active list) against known local refs.
    // If the main park list fell back to cache, still try a standalone inactive check (it skips safely if API is down).
    let inactiveSync = null;
    try {
      if (updatedFromApi) {
        const activeRefs = new Set(combined.map((p) => String(p.reference || '').trim().toUpperCase()).filter(Boolean));
        inactiveSync = await syncInactivePotaParks({ activeRefs });
      } else {
        inactiveSync = await syncInactivePotaParks();
      }
    } catch (inactiveErr) {
      console.warn('[OOPT Service] ⚠️ Inactive POTA park status sync error:', inactiveErr.message);
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[OOPT Service] ✅ POTA sync complete in ${duration}s: ${mappedRu.length} RU parks (${regionalEntries} regional entries), ${matchResult.matched} mapped to OOPT registry!`);

    return {
      success: true,
      ruCount: mappedRu.length,
      regionalEntries,
      totalCount: combined.length,
      matched: matchResult.matched,
      duration,
      updatedFromApi,
      inactiveSync
    };
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
}

const ruToEn = {
  'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
  'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
  'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
  'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
  'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
};

export function transliterateRuToEn(str) {
  return (str || '').split('').map(c => {
    const lower = c.toLowerCase();
    const mapped = ruToEn[lower];
    if (mapped === undefined) return c;
    return c === c.toUpperCase() ? (mapped.charAt(0).toUpperCase() + mapped.slice(1)) : mapped;
  }).join('');
}

const BUREAUCRATIC_PATTERNS = [
  /федерального государственного автономного образовательного учреждения высшего образования/gi,
  /федерального государственного автономного образовательного учреждения высшего профессионального образования/gi,
  /федерального государственного автономного образовательного учреждения/gi,
  /федерального государственного автономного научного учреждения/gi,
  /федерального государственного автономного учреждения/gi,
  /федерального государственного бюджетного образовательного учреждения высшего образования/gi,
  /федерального государственного бюджетного образовательного учреждения высшего профессионального образования/gi,
  /федерального государственного бюджетного образовательного учреждения/gi,
  /федерального государственного бюджетного научного учреждения/gi,
  /федерального государственного бюджетного учреждения науки/gi,
  /федерального государственного бюджетного учреждения/gi,
  /федерального государственного казенного учреждения/gi,
  /государственного бюджетного образовательного учреждения высшего образования/gi,
  /государственного бюджетного образовательного учреждения высшего профессионального образования/gi,
  /государственного бюджетного образовательного учреждения/gi,
  /государственного образовательного учреждения высшего профессионального образования/gi,
  /государственного образовательного учреждения/gi,
  /государственного бюджетного учреждения/gi,
  /государственного казенного учреждения/gi,
  /государственного автономного учреждения/gi,
  /федерального бюджетного учреждения/gi,
  /федерального автономного учреждения/gi,
  /федерального казенного учреждения/gi,
  /федерального государственного автономного/gi,
  /федерального государственного бюджетного/gi,
  /федерального государственного казенного/gi,
  /федерального государственного/gi,
  /государственного бюджетного/gi,
  /государственного автономного/gi,
  /государственного казенного/gi,
  /высшего профессионального образования/gi,
  /высшего образования/gi,
  /образовательного учреждения/gi,
  /научного учреждения/gi,
  /бюджетного учреждения/gi,
  /автономного учреждения/gi,
  /казенного учреждения/gi,
  /обособленного подразделения/gi,
  /структурного подразделения/gi,
  /федерального исследовательского центра/gi,
  /исследовательского центра/gi,
  /научного центра/gi,
  /Сибирского отделения Российской академии наук/gi,
  /Дальневосточного отделения Российской академии наук/gi,
  /Уральского отделения Российской академии наук/gi,
  /Российской академии наук/gi,
  /Российской академии медицинских наук/gi,
  /Российской академии сельскохозяйственных наук/gi,
];

const CATEGORY_PREFIXES = [
  'Государственный природный биосферный заповедник',
  'Государственный природный заповедник',
  'Государственный природный заказник',
  'Государственный ландшафтный заказник',
  'Национальный природный парк',
  'Национальный парк',
  'Природный парк',
  'Памятник природы',
  'Охраняемый природный ландшафт',
  'Учебный Ботанический сад',
  'Учебный ботанический сад',
  'Главный ботанический сад',
  'Главного ботанического сада',
  'Ботанический сад-институт',
  'Дендрологический парк и ботанический сад',
  'Дендрологический парк',
  'Дендрологический сад',
  'Ботанический сад',
  'Дендрарий',
  'Чебоксарский филиал'
];

export function deduceCategory(title, existingCategory) {
  if (existingCategory && existingCategory.trim()) return existingCategory.trim();
  const t = (title || '').toLowerCase();
  if (t.includes('ботанический сад') || t.includes('дендрологический')) return 'дендрологический парк и ботанический сад';
  if (t.includes('национальный парк')) return 'национальный парк';
  if (t.includes('биосферный заповедник')) return 'государственный природный биосферный заповедник';
  if (t.includes('заповедник')) return 'государственный природный заповедник';
  if (t.includes('заказник')) return 'государственный природный заказник';
  if (t.includes('памятник природы')) return 'памятник природы';
  if (t.includes('природный парк')) return 'природный парк';
  return 'ООПТ';
}

const RAW_GEOGRAPHIC_TERMS = [
  // 1. Specific multi-word landscape combinations
  ['лесная балка', 'Wooded Ravine'],
  ['степная балка', 'Steppe Ravine'],
  ['каменная балка', 'Rocky Ravine'],
  ['черная балка|чёрная балка', 'Black Ravine'],
  ['крутая балка', 'Steep Ravine'],
  ['глубокая балка', 'Deep Ravine'],
  ['сухая балка', 'Dry Ravine'],
  ['широкая балка', 'Broad Ravine'],
  ['долгая балка', 'Long Ravine'],
  ['сосновый бор', 'Pine Forest'],
  ['красный бор', 'Krasny Bor'],
  ['зеленый остров|зелёный остров', 'Green Island'],
  ['белое озеро', 'White Lake'],
  ['черное озеро|чёрное озеро', 'Black Lake'],
  ['святой источник', 'Holy Spring'],
  ['русский лес', 'Russian Forest'],
  ['три брата', 'Three Brothers'],
  ['дикое поле', 'Wild Field'],

  // 2. Prepositional phrases with settlements & locations
  ['у села|у с\\.', 'near the Village of'],
  ['у деревни|у д\\.', 'near the Village of'],
  ['у поселка|у посёлка|у пос\\.|у п\\.', 'near the Settlement of'],
  ['у города|у г\\.', 'near'],
  ['в окрестностях', 'in the Vicinity of'],
  ['в районе', 'in the Area of'],
  ['в пойме', 'in the Floodplain of'],
  ['в устье', 'at the Mouth of'],
  ['в истоке', 'at the Headwaters of'],
  ['в бухте', 'in Bay'],
  ['в губе', 'in Bay'],
  ['на реке|на р\\.', 'on the River'],
  ['на озере|на оз\\.', 'on Lake'],
  ['на острове|на о-ве|на о\\.', 'on Island'],
  ['на косе', 'on Spit'],
  ['на мысе', 'at Cape'],

  // 3. Known cities / urban forests / geographic adjectives
  ['химкинск(ом|ий|ого|ому|ая|ое|их)', 'Khimki'],
  ['битцевск(ом|ий|ого|ому|ая|ое|их)', 'Bitsevsky'],
  ['измайловск(ом|ий|ого|ому|ая|ое|их)', 'Izmaylovsky'],
  ['сокольническ(ом|ий|ого|ому|ая|ое|их)', 'Sokolniki'],
  ['авачинск(ой|ая|ую|ом|ий)', 'Avacha'],
  ['семеновск(ой|ая|ую|ом|ий|ое)', 'Semenovskaya'],
  ['ловозерск(ом|ий|ого|ому|ая|ое)', 'Lovozero'],
  ['никельск(ом|ий|ого|ому|ая|ое)', 'Nikel'],

  // 4. Prepositions (strictly Cyrillic-safe)
  ['вокруг', 'around'],
  ['между', 'between'],
  ['вблизи|возле|около|близ', 'near'],
  ['у(?=\\s+[а-яёА-ЯЁ])', 'near'],
  ['во|в(?=\\s+[а-яёА-ЯЁ])', 'in'],
  ['на(?=\\s+[а-яёА-ЯЁ])', 'on'],
  ['под(?=\\s+[а-яёА-ЯЁ])', 'near'],
  ['при(?=\\s+[а-яёА-ЯЁ])', 'at'],
  ['со|с(?=\\s+[а-яёА-ЯЁ])', 'with'],

  // 5. Parks and recreation
  ['лесопарк(а|е|ом|у)?', 'Forest Park'],
  ['парк(а|е|ом|у)?', 'Park'],
  ['сад(а|е|ом|у|ы)?', 'Garden'],
  ['дендрари(й|я|е|ем)', 'Arboretum'],
  ['ботаническ(ий|ая|ое|ого|ом)', 'Botanical'],

  // 6. Ravines, depressions, water bodies
  ['балк(а|и|е|у|ой)', 'Ravine'],
  ['овраг(а|е|ом|у|и)?', 'Ravine'],
  ['ложбин(а|ы|е|у)', 'Hollow'],
  ['пойм(а|ы|е|у)', 'Floodplain'],
  ['стариц(а|ы|е|у)', 'Oxbow Lake'],
  ['исток(а|е|ом|у)?', 'Headwaters'],
  ['усть(е|я|ем)', 'Mouth'],
  ['водопад(а|е|ом|у|ы)?', 'Waterfall'],
  ['родник(а|е|ом|у|и|ов)?', 'Spring'],
  ['источник(а|е|ом|у|и|ов)?', 'Spring'],
  ['ключ(а|е|ом|у|и|ей)?', 'Spring'],
  ['гейзер(а|е|ом|у|ы)?', 'Geyser'],
  ['водохранилищ(е|а|ем)', 'Reservoir'],
  ['пруд(а|е|ом|у|ы)?', 'Pond'],
  ['озер(о|а|е|ом|ёра)', 'Lake'],
  ['речк(а|и|е|у|ой)', 'Stream'],
  ['рек(а|и|е|у|ой)', 'River'],
  ['руче(й|я|е|ем|и)', 'Brook'],
  ['болот(о|а|е|ом)', 'Bog'],
  ['торфяник(а|е|ом|у)?', 'Peat Bog'],
  ['мох|мхи', 'Moss'],
  ['бухт(а|ы|е|у|ой)', 'Bay'],
  ['губ(а|ы|е|у|ой)', 'Bay'],
  ['залив(а|е|ом|у)?', 'Bay'],
  ['пролив(а|е|ом|у)?', 'Strait'],
  ['лиман(а|е|ом|у)?', 'Liman'],
  ['кос(а|ы|е|у|ой)', 'Spit'],
  ['мыс(а|е|ом|у)?', 'Cape'],
  ['остров(а|е|ом|у)?', 'Island'],
  ['полуостров(а|е|ом|у)?', 'Peninsula'],
  ['берег(а|у|е|ом)?', 'Shore'],
  ['побережь(е|я|ем)', 'Coast'],

  // 7. Mountains, rocks, geological
  ['гор(а|ы|е|у|ой)', 'Mountain'],
  ['хребет|хребта', 'Ridge'],
  ['гряд(а|ы|е|у)', 'Ridge'],
  ['увал(а|е|ом|у|ы)?', 'Ridge'],
  ['сопк(а|и|е|у)', 'Sopka'],
  ['скал(а|ы|е|у|ой)', 'Rock'],
  ['камень|камн(и|я|ем)', 'Stone'],
  ['пещер(а|ы|е|у)', 'Cave'],
  ['грот(а|е|ом|у|ы)?', 'Grotto'],
  ['утёс|утес(а|е|ом|у|ы)?', 'Cliff'],
  ['обнажени(е|я|ем)', 'Outcrop'],
  ['разрез(а|е|ом|у)?', 'Exposure'],
  ['каньон(а|е|ом|у)?', 'Canyon'],
  ['ущель(е|я|ем)', 'Gorge'],
  ['теснин(а|ы|е|у)', 'Gorge'],
  ['перевал(а|е|ом|у)?', 'Pass'],
  ['холм(а|е|ом|у|ы)?', 'Hill'],
  ['курган(а|е|ом|у|ы)?', 'Kurgan'],
  ['провал(а|е|ом|у)?', 'Sinkhole'],
  ['воронк(а|и|е|у)', 'Sinkhole'],

  // 8. Forest & Vegetation
  ['дубрав(а|ы|е|у)', 'Oak Grove'],
  ['дуб(а|е|ом|у|ы|ов)?', 'Oak'],
  ['сосн(а|ы|е|у|ой)', 'Pine'],
  ['берёз(а|ы|е|у)|берез(а|ы|е|у)', 'Birch'],
  ['лиственниц(а|ы|е|у)', 'Larch'],
  ['кедр(а|е|ом|у|ы|ов)?', 'Cedar'],
  ['кедровник(а|е|ом|у)?', 'Cedar Forest'],
  ['ель|ели|елью', 'Spruce'],
  ['ельник(а|е|ом|у)?', 'Spruce Forest'],
  ['пихт(а|ы|е|у)', 'Fir'],
  ['пихтарник(а|е|ом|у)?', 'Fir Forest'],
  ['лип(а|ы|е|у)', 'Linden'],
  ['липняк(а|е|ом|у)?', 'Linden Grove'],
  ['ольх(а|ы|е|у)', 'Alder'],
  ['ив(а|ы|е|у)', 'Willow'],
  ['можжевельник(а|е|ом|у)?', 'Juniper'],
  ['тисс?|тиссов(ый|ая|ое|ые|ом)', 'Yew'],
  ['рощ(а|и|е|у|ей)', 'Grove'],
  ['бор(а|е|ом|у)?', 'Pine Forest'],
  ['лес(а|е|ом|у)?', 'Forest'],
  ['массив(а|е|ом|у)?', 'Massif'],
  ['насаждени(я|й|ям)', 'Forest Stand'],
  ['посадк(и|ок|ам)', 'Plantations'],
  ['культур(ы|ах)', 'Plantations'],
  ['дач(а|и|е|у)', 'Forestry Estate'],
  ['лесничеств(о|а|е|ом)', 'Forestry'],
  ['лесхоз(а|е|ом)?', 'Forest Enterprise'],
  ['луг(а|е|ом|у|ов)?', 'Meadow'],
  ['степ(ь|и|ью)', 'Steppe'],
  ['дюн(а|ы|е|у)', 'Dune'],
  ['песк(и|ов|ам)', 'Sands'],
  ['урочищ(е|а|ем)', 'Tract'],
  ['участок|участка', 'Site'],
  ['пол(е|я|ем|ях|ей)', 'Field'],

  // 9. Common adjectives
  ['дик(ий|ая|ое|ие|ом|их)', 'Wild'],
  ['лесной|лесная|лесное|лесные|лесном', 'Forest'],
  ['горный|горная|горное|горные|горном', 'Mountain'],
  ['степной|степная|степное|степные|степном', 'Steppe'],
  ['приозерн(ый|ая|ое|ые|ом)', 'Lakeside'],
  ['приморск(ий|ая|ое|ие|ом)', 'Seaside'],
  ['приречн(ый|ая|ое|ые|ом)', 'Riverside'],
  ['заозерн(ый|ая|ое|ые|ом)', 'Zaozerny'],
  ['северн(ый|ая|ое|ые|ом)', 'Northern'],
  ['южн(ый|ая|ое|ые|ом)', 'Southern'],
  ['восточн(ый|ая|ое|ые|ом)', 'Eastern'],
  ['западн(ый|ая|ое|ые|ом)', 'Western'],
  ['центральн(ый|ая|ое|ые|ом)', 'Central'],
  ['верхн(ий|яя|ее|ие|ем)', 'Upper'],
  ['нижн(ий|яя|ее|ие|ем)', 'Lower'],
  ['средн(ий|яя|ее|ие|ем)', 'Middle'],
  ['больш(ой|ая|ое|ие|ом)', 'Great'],
  ['мал(ый|ая|ое|ые|ом)', 'Small'],
  ['бел(ый|ая|ое|ые|ом)', 'White'],
  ['черн(ый|ая|ое|ые|ом)|чёрн(ый|ая|ое|ые|ом)', 'Black'],
  ['красн(ый|ая|ое|ые|ом)', 'Red'],
  ['зелен(ый|ая|ое|ые|ом)|зелён(ый|ая|ое|ые|ом)', 'Green'],
  ['син(ий|яя|ее|ие|ем)', 'Blue'],
  ['голуб(ой|ая|ое|ые|ом)', 'Blue'],
  ['золот(ой|ая|ое|ые|ом)', 'Golden'],
  ['серебрян(ый|ая|ое|ые|ом)', 'Silver'],
  ['свят(ой|ая|ое|ые|ом)', 'Holy'],
  ['каменн(ый|ая|ое|ые|ом)', 'Stone'],
  ['песчан(ый|ая|ое|ые|ом)', 'Sandy'],
  ['торфян(ой|ая|ое|ые|ом)', 'Peat'],
  ['глубок(ий|ая|ое|ие|ом)', 'Deep'],
  ['крут(ой|ая|ое|ые|ом)', 'Steep'],
  ['широк(ий|ая|ое|ие|ом)', 'Broad'],
  ['долг(ий|ая|ое|ие|ом)', 'Long'],
  ['сух(ой|ая|ое|ые|ом)', 'Dry'],
  ['чист(ый|ая|ое|ые|ом)', 'Pure'],
  ['ясн(ый|ая|ое|ые|ом)', 'Bright'],
  ['тепл(ый|ая|ое|ые|ом)|тёпл(ый|ая|ое|ые|ом)', 'Warm'],
  ['холодн(ый|ая|ое|ые|ом)', 'Cold'],
  ['минеральн(ый|ая|ое|ые|ом|ых)', 'Mineral'],
  ['целебн(ый|ая|ое|ые|ом)', 'Healing'],
  ['древн(ий|яя|ее|ие|ем)', 'Ancient'],
  ['реликтов(ый|ая|ое|ые|ом)', 'Relict'],

  // 10. Academic & Institutional
  ['государственн(ый|ая|ое|ые|ого|ому|ом)', 'State'],
  ['федеральн(ый|ая|ое|ые|ого|ому|ом)', 'Federal'],
  ['университет(а|у|ом|е)?', 'University'],
  ['институт(а|у|ом|е)?', 'Institute'],
  ['академи(я|и|ю|ей)', 'Academy'],
  ['аграрн(ый|ая|ое|ые|ого|ому|ом)', 'Agrarian'],
  ['политехническ(ий|ая|ое|ие|ого|ому|ом)', 'Polytechnic'],
  ['медицинск(ий|ая|ое|ие|ого|ому|ом)', 'Medical'],
  ['педагогическ(ий|ая|ое|ие|ого|ому|ом)', 'Pedagogical'],
  ['технологическ(ий|ая|ое|ие|ого|ому|ом)', 'Technological'],
  ['приволжск(ий|ая|ое|ие|ого|ому|ом)', 'Volga Region']
];

// Compile with strictly Cyrillic-safe lookahead and lookbehind word boundaries
const GEOGRAPHIC_TERMS = RAW_GEOGRAPHIC_TERMS.map(([pat, repl]) => [
  new RegExp('(?<![а-яёА-ЯЁa-zA-Z0-9])(' + pat + ')(?![а-яёА-ЯЁa-zA-Z0-9])', 'gi'),
  repl
]);

export function getEnglishCategorySuffix(category) {
  const c = (category || '').toLowerCase();
  if (c.includes('морск')) return 'State Marine Reserve';
  if (c.includes('биосферн')) return 'UNESCO Biosphere Reserve';
  if (c.includes('памятник природы') || c.includes('памятные природные места')) return 'Natural Monument';
  if (c.includes('ботанический сад') || c.includes('дендрологический') || c.includes('дендрарий')) return 'Botanical Gardens';
  if (c.includes('национальный парк')) {
    if (c.includes('резерват') || c.includes('reserve')) return 'National Park Reserve';
    if (c.includes('абориген') || c.includes('aboriginal')) return 'National Park Aboriginal';
    return 'National Park';
  }
  if (c.includes('природно-исторический') || c.includes('исторический парк') || c.includes('историко-природный')) return 'National Historical Park';
  if (c.includes('ландшафтный заказник') || c.includes('особо охраняемый природный ландшафт')) return 'Landscape Reserve';
  if (c.includes('заповедник')) return 'State Nature Preserve';
  if (c.includes('заказник')) return 'State Natural Reserve';
  if (c.includes('охраняемый природный ландшафт')) return 'Protected Landscape Area';
  if (c.includes('охраняемый ландшафт')) return 'Protected Landscape';
  if (c.includes('ресурсный резерват')) return 'Reserve';
  if (c.includes('природный резерват')) return 'Nature Conservation Reserve';
  if (c.includes('резерват')) return 'Reserve';
  if (c.includes('садово-паркового искусства') || c.includes('ландшафтный парк')) return 'Landscape Park';
  if (c.includes('лесной парк')) return c.includes('государственный') ? 'State Forest Park' : 'Park';
  if (c.includes('природный парк') || c.includes('парковая зона')) return 'Nature Park';
  if (c.includes('рекреационная зона') || c.includes('природная рекреационная') || c.includes('ландшафтно-рекреационный') || c.includes('территория рекреационного')) return 'Nature Recreational Area';
  if (c.includes('туристско-рекреацион')) return 'Recreation Site';
  if (c.includes('уникальное озеро') || c.includes('озеро')) return 'National Lakeshore';
  if (c.includes('природный комплекс')) return 'Nature and Landscape Complex';
  if (c.includes('особо ценная территория')) return 'Area of Outstanding Natural Beauty';
  if (c.includes('экологический коридор')) return 'Ecological Site';
  if (c.includes('охраняемый природный объект')) return 'Protected Area';
  if (c.includes('зона покоя')) return 'Nature Reserve';
  if (c.includes('ландшафт')) return 'Protected Landscape';
  return 'State Natural Reserve';
}

export function cleanOoptName(rawTitle, category) {
  let name = (rawTitle || '').trim();

  // 1. Strip bureaucratic junk first
  for (const pat of BUREAUCRATIC_PATTERNS) {
    name = name.replace(pat, ' ');
  }
  name = name.replace(/\s+/g, ' ').trim();

  // 2. Category prefix stripping
  for (const p of CATEGORY_PREFIXES) {
    if (name.toLowerCase().startsWith(p.toLowerCase())) {
      const rem = name.substring(p.length).trim().replace(/^[-–—,: ]+/, '').trim();
      if (rem.length > 2) {
        name = rem;
        break;
      }
    }
  }

  // 3. Extract quotes if present
  const quoteMatch = name.match(/["«]([^"»]+)["»]/);
  if (quoteMatch && quoteMatch[1].length > 3) {
    const beforeQuote = name.substring(0, quoteMatch.index).trim().replace(/^[-–—,: ]+/, '').trim();
    const afterQuote = name.substring(quoteMatch.index + quoteMatch[0].length).trim().replace(/^[-–—,: ]+/, '').trim();

    if (afterQuote && (afterQuote.includes('им.') || afterQuote.toLowerCase().includes('имени') || afterQuote.toLowerCase().includes('в честь'))) {
      name = quoteMatch[1].trim() + ' ' + afterQuote;
    } else if (!beforeQuote || beforeQuote.length < 5 || /^(при|на|базе|отделения|института|центра)\b/i.test(beforeQuote)) {
      name = quoteMatch[1].trim();
    } else if (beforeQuote.includes('им.') || beforeQuote.toLowerCase().includes('имени')) {
      name = beforeQuote + ' (' + quoteMatch[1].trim() + ')';
    } else {
      name = quoteMatch[1].trim();
    }
  }

  // 4. Common institutional acronyms, initials normalization & cleanups
  name = name.replace(/["«]/g, '').replace(/["»]/g, '')
    .replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2 $3')
    .replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2')
    .replace(/Московского государственного университета/gi, 'МГУ')
    .replace(/Московский государственный университет/gi, 'МГУ')
    .replace(/имени М\.?В\.?\s*Ломоносова/gi, 'им. М. В. Ломоносова')
    .replace(/имени\s+/gi, 'им. ')
    .replace(/\s+/g, ' ')
    .trim();

  // 5. Repeat category prefix stripping if revealed after quote extraction
  for (const p of CATEGORY_PREFIXES) {
    if (name.toLowerCase().startsWith(p.toLowerCase())) {
      const rem = name.substring(p.length).trim().replace(/^[-–—,: ]+/, '').trim();
      if (rem.length > 2) {
        name = rem;
        break;
      }
    }
  }

  return name.replace(/^[-–—,: ]+/, '').trim();
}

export function translateNameToEnglish(cleanName, category) {
  let s = cleanName;

  // Institutional replacements
  s = s.replace(/Биологического факультета МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU Faculty of Biology')
       .replace(/МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU')
       .replace(/МГУ/g, 'MSU')
       .replace(/БИН РАН/g, 'BIN RAS')
       .replace(/РАН/g, 'RAS')
       .replace(/СО РАН/g, 'SB RAS')
       .replace(/Петра Великого/gi, 'Peter the Great');

  // Normalize initials spacing: В.А.Лебедева -> В. А. Лебедева
  s = s.replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2 $3');
  s = s.replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2');

  // Convert "имени ..." / "им. ..." to "named after ..." with nominative surname restoration
  s = s.replace(/(?:^|\s)(?:имени|им\.)\s+/gi, ' named after ');
  s = s.replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?(?:ов|ев|ёв|ин))а(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1');
  s = s.replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?)ского(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1ский');
  s = s.replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?)кого(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1кий');

  // Apply natural geographic terms translation
  for (const [pattern, repl] of GEOGRAPHIC_TERMS) {
    s = s.replace(pattern, repl);
  }

  let en = transliterateRuToEn(s);
  // Normalize Russian adjective endings
  en = en.replace(/skogo\b/gi, 'sky')
         .replace(/skoy\b/gi, 'skaya')
         .replace(/skom\b/gi, 'sky')
         .replace(/skogo gosudarstvennogo\b/gi, 'State')
         .replace(/gosudarstvennogo\b/gi, 'State')
         .replace(/pedagogicheskogo\b/gi, 'Pedagogical')
         .replace(/universiteta\b/gi, 'University')
         .replace(/instituta\b/gi, 'Institute');

  // Capitalize words into Title Case, keeping mid-phrase prepositions & "named after" lowercase
  const words = en.split(/\s+/).map((w, idx) => {
    if (!w) return '';
    const lower = w.toLowerCase();
    if (idx > 0 && ['in', 'on', 'near', 'at', 'with', 'between', 'around', 'of', 'the', 'and', 'a', 'an', 'named', 'after'].includes(lower)) {
      return lower;
    }
    return w.charAt(0).toUpperCase() + w.slice(1);
  });
  return words.join(' ').replace(/\s+/g, ' ').trim();
}

export function transliterateOnly(cleanName) {
  if (!cleanName) return '';
  let s = cleanName.replace(/["«]/g, '').replace(/["»]/g, '').trim();

  s = s.replace(/Биологического факультета МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU Faculty of Biology')
       .replace(/МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU')
       .replace(/МГУ/g, 'MSU')
       .replace(/БИН РАН/g, 'BIN RAS')
       .replace(/РАН/g, 'RAS')
       .replace(/СО РАН/g, 'SB RAS');

  let en = transliterateRuToEn(s);

  en = en.split(' ').map(w => w ? (w.charAt(0).toUpperCase() + w.slice(1)) : '').join(' ').trim();
  return en.replace(/\s+/g, ' ').trim();
}

export function levenshteinDistance(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function normalizeForSim(str) {
  if (!str) return '';
  return str.toLowerCase()
    .replace(/[-_'"’`]/g, ' ')
    .replace(/\b([a-z]+)(?:skiy|skij|skyy|sky|ski)\b/g, '$1ski')
    .replace(/\b([a-z]+)(?:yy|iy|ij|y|i)\b/g, '$1i')
    .replace(/shch/g, 'sh')
    .replace(/kh/g, 'h')
    .replace(/ts|tc/g, 'c')
    .replace(/ya|ia|ja/g, 'ya')
    .replace(/yu|iu|ju/g, 'yu')
    .replace(/zh/g, 'z')
    .replace(/ch/g, 'c')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * Checks if two English candidate names (e.g. Translation and Transliteration)
 * are practically identical (minor transliteration variants like Stanovlyansky vs Stanovlyanskiy).
 * Per Manu R2BBX: suppress redundant dual name and keep only the first variant.
 */
export function areNamesSubstantiallyIdentical(a, b) {
  if (!a || !b) return false;
  const lowA = a.toLowerCase().trim();
  const lowB = b.toLowerCase().trim();
  if (lowA === lowB) return true;
  const normA = normalizeForSim(lowA);
  const normB = normalizeForSim(lowB);
  if (normA === normB) return true;
  const maxLen = Math.max(lowA.length, lowB.length);
  if (maxLen > 0) {
    const dist = levenshteinDistance(lowA, lowB);
    const sim = 1 - (dist / maxLen);
    if (sim >= 0.75) return true;
  }
  const normMaxLen = Math.max(normA.length, normB.length);
  if (normMaxLen >= 4) {
    const normDist = levenshteinDistance(normA, normB);
    if (normDist <= 2) return true;
  }
  return false;
}

/**
 * Generates combined "Translation (Transliteration)" name for POTA coordinator
 * (per Manu R2BBX spec, e.g. "Lakeside (Priozernyy)", "Russian Forest (Russkiy Les)").
 * If translation equals or is practically identical to transliteration (like "Stanovlyansky" vs "Stanovlyanskiy"),
 * returns only the first variant per Manu R2BBX.
 */
export function formatDualParkName(cleanName, category) {
  if (!cleanName) return '';
  const translated = translateNameToEnglish(cleanName, category);
  const transliterated = transliterateOnly(cleanName);

  if (translated && transliterated && translated.toLowerCase() !== transliterated.toLowerCase()) {
    if (!translated.includes('(')) {
      if (areNamesSubstantiallyIdentical(translated, transliterated)) {
        return translated;
      }
      const words = translated.trim().split(/\s+/).filter(Boolean);
      // Per Manu R2BBX: if translated name is long (> 3 words or > 30 characters), use translation only
      if (words.length > 3 || translated.length > 30) {
        return translated;
      }
      return `${translated} (${transliterated})`;
    }
  }
  return translated || transliterated || '';
}

/**
 * Online neural translation of OOPT name using Google Translate with
 * landscape homonym pre-processing and fallback to smart local translation.
 */
export async function translateOoptNameOnline(cleanName, category) {
  // Pre-process landscape homonyms and name phrases
  let prep = cleanName;
  prep = prep.replace(/(?:^|\s)(?:имени|им\.)\s+/gi, ' named after ')
             .replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?(?:ов|ев|ёв|ин))а(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1')
             .replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?)ского(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1ский')
             .replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?)кого(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1кий')
             .replace(/(?<![а-яёА-ЯЁa-zA-Z0-9])(лесная балка)(?![а-яёА-ЯЁa-zA-Z0-9])/gi, 'лесной овраг')
             .replace(/(?<![а-яёА-ЯЁa-zA-Z0-9])(степная балка)(?![а-яёА-ЯЁa-zA-Z0-9])/gi, 'степной овраг')
             .replace(/(?<![а-яёА-ЯЁa-zA-Z0-9])(каменная балка)(?![а-яёА-ЯЁa-zA-Z0-9])/gi, 'каменистый овраг')
             .replace(/(?<![а-яёА-ЯЁa-zA-Z0-9])(балк[аиеу])(?![а-яёА-ЯЁa-zA-Z0-9])/gi, 'овраг')
             .replace(/(?<![а-яёА-ЯЁa-zA-Z0-9])дикое поле(?![а-яёА-ЯЁa-zA-Z0-9])/gi, 'Wild Field');

  let rawTrans = null;

  // 1. Google Translate API (client=gtx)
  try {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=ru&tl=en&dt=t&q=' + encodeURIComponent(prep);
    const res = await axios.get(url, {
      timeout: 3000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    if (res.data && Array.isArray(res.data[0])) {
      rawTrans = res.data[0].map(item => item[0]).join('').trim();
    }
  } catch (_) {}

  // 2. Fallback to MyMemory translation API
  if (!rawTrans) {
    try {
      const myMemoryUrl = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(prep) + '&langpair=ru|en';
      const mmRes = await axios.get(myMemoryUrl, { timeout: 3500 });
      if (mmRes.data?.responseData?.translatedText) {
        const mmText = mmRes.data.responseData.translatedText.trim();
        if (!mmText.toLowerCase().includes('mymemory') && !mmText.toLowerCase().includes('quota')) {
          rawTrans = mmText;
        }
      }
    } catch (_) {}
  }

  if (rawTrans) {
    const words = rawTrans.split(/\s+/).map((w, idx) => {
      if (!w) return '';
      const lower = w.toLowerCase();
      if (idx > 0 && ['in', 'on', 'near', 'at', 'with', 'between', 'around', 'of', 'the', 'and', 'a', 'an', 'named', 'after'].includes(lower)) {
        return lower;
      }
      return w.charAt(0).toUpperCase() + w.slice(1);
    });
    const cleanTranslated = words.join(' ').replace(/\s+/g, ' ').trim();
    const transliterated = transliterateOnly(cleanName);
    if (cleanTranslated && transliterated && cleanTranslated.toLowerCase() !== transliterated.toLowerCase()) {
      if (areNamesSubstantiallyIdentical(cleanTranslated, transliterated)) {
        return cleanTranslated;
      }
      const transWords = cleanTranslated.trim().split(/\s+/).filter(Boolean);
      // Per Manu R2BBX: if translated name is long (> 3 words or > 30 characters), use translation only
      if (transWords.length > 3 || cleanTranslated.length > 30) {
        return cleanTranslated;
      }
      return `${cleanTranslated} (${transliterated})`;
    }
    return cleanTranslated;
  }

  return formatDualParkName(cleanName, category);
}

/**
 * Cleans cluster name: decodes HTML entities (&quot;, &amp;), strips quotes,
 * and removes redundant generic prefixes ("Участок \"Плющань\"" -> "Плющань")
 */
export function cleanClusterName(name) {
  if (!name || typeof name !== 'string') return '';
  let s = name
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&laquo;|&raquo;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .trim();

  // Handle: Участок "Плющань" or Участок"Галичья Гора" or "Плющань"
  const quoteMatch = s.match(/^(?:участок|кластер|сектор|зона|часть|территория|отделение)?[ \t]*["«]([^"»]+)["»]$/i);
  if (quoteMatch && quoteMatch[1].trim()) {
    s = quoteMatch[1].trim();
  } else {
    // Strip leading generic descriptor if followed by a real name (not just a number)
    const stripped = s.replace(/^(?:участок|кластер|сектор|зона|часть|территория|отделение)[ \t]*(?:№|n|#|no\.?)?[ \t]*[-–—:]?[ \t]*/i, '').trim();
    if (stripped && !/^(?:\d+|[ivx]+|[a-zа-я](?:-\d+)?)$/i.test(stripped)) {
      s = stripped;
    }
  }

  // Strip trailing generic descriptor if preceded by a real name (e.g. "Южно-Ямальский участок" -> "Южно-Ямальский")
  const trailingStripped = s.replace(/[ \t]+(?:участок|кластер|сектор|зона|часть|территория|отделение)$/i, '').trim();
  if (trailingStripped && !/^(?:№|n|#|no\.?)?[ \t]*[-–—]?$/i.test(trailingStripped)) {
    s = trailingStripped;
  }

  // Strip remaining outer quotes
  s = s.replace(/^["'«]+|["'»]+$/g, '').trim();
  return s;
}

export function isGenericClusterName(name) {
  if (!name || typeof name !== 'string') return true;
  const cleaned = cleanClusterName(name);
  const s = cleaned.trim().toLowerCase();
  if (!s || s === 'название' || s === 'участок' || s === 'кластер' || s === 'сектор' || s === 'зона' || s === 'часть') return true;
  if (/^\d+$/.test(s)) return true;
  if (/^\d+-(?:й|ой|ий|ый)\s+(?:участок|кластер|сектор)$/i.test(s)) return true;
  if (/^(?:участок|кластер|сектор|зона|часть|территория|отделение)\s*(?:№|n|#|no\.?)?\s*[-–—]?\s*(?:\d+|[ivx]+|[a-zа-я](?:-\d+)?)?$/i.test(s)) {
    return true;
  }
  return false;
}

export function getUchastokWord(count) {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${count} участков`;
  if (mod10 === 1) return `${count} участок`;
  if (mod10 >= 2 && mod10 <= 4) return `${count} участка`;
  return `${count} участков`;
}

export function formatClusterItem(c, includeArea) {
  if (!c) return '';
  const name = cleanClusterName(c.name || '');
  if (!includeArea || !c.area) return name;
  const a = String(c.area).trim();
  if (!a) return name;
  const withGa = /га$/i.test(a) ? a : `${a} га`;
  return `${name} ${withGa}`;
}

export function formatClarification(item) {
  if (!item) return '';
  const parts = [];

  // 1. Status / Reorganization
  if (item.status && item.status !== 'действующий') {
    if (item.status === 'реорганизованный' || item.is_reorganized) {
      parts.push(`⚠️ Реорганизован${item.parent_pota && item.parent_pota.reference ? ` (в составе ${item.parent_pota.reference})` : ''}`);
    } else {
      parts.push(`Статус: ${item.status}`);
    }
  }

  // 2. Profile and Area of the OOPT being submitted (ALWAYS in first place per Manu R2BBX)
  if (item.profile) parts.push(`Профиль: ${item.profile}`);
  if (item.area) parts.push(`Площадь: ${Number(item.area).toLocaleString('ru-RU')} га`);

  // 3. Clusters (Priority 2 per Manu R2BBX: "Далее сверять кластерность - и если 2+ - тоже писать")
  const clusterCount = Number(item.cluster_count) || (Array.isArray(item.parsedClusters) ? item.parsedClusters.length : 0);
  let clusterList = [];
  if (Array.isArray(item.parsedClusters)) {
    clusterList = item.parsedClusters;
  } else if (Array.isArray(item.clusters)) {
    clusterList = item.clusters;
  } else if (typeof item.clusters === 'string' && item.clusters.trim()) {
    try {
      clusterList = JSON.parse(item.clusters);
    } catch (_) {}
  }

  if (clusterCount >= 2 || clusterList.length >= 2) {
    const effectiveCount = Math.max(clusterCount, clusterList.length);
    const validClusters = clusterList
      .map(c => ({ ...c, name: cleanClusterName(c.name || '') }))
      .filter(c => c && c.name && c.name.toLowerCase() !== 'название' && c.name.trim().length > 0);

    // Calculate available space for clusters
    const currentText = parts.join('. ');
    const maxClusterLen = Math.max(0, 255 - (currentText ? currentText.length + 2 : 0));

    const prefix = `Кластерность: ${getUchastokWord(effectiveCount)}`;
    let clusterPart = prefix;

    const hasDistinctNames = validClusters.some(c => !isGenericClusterName(c.name));

    if (hasDistinctNames && validClusters.length > 0) {
      // 1. Try with cluster names and areas (if all clusters fit within maxClusterLen)
      const candWithArea = `${prefix} (${validClusters.map(c => formatClusterItem(c, true)).join(', ')})`;
      if (candWithArea.length <= maxClusterLen) {
        clusterPart = candWithArea;
      } else {
        // 2. Try with cluster names only (if all clusters fit within maxClusterLen)
        const candNamesOnly = `${prefix} (${validClusters.map(c => (c.name || '').trim()).join(', ')})`;
        if (candNamesOnly.length <= maxClusterLen) {
          clusterPart = candNamesOnly;
        } else {
          // 3. If full list does not fit within 255 chars, IGNORE the list completely per Manu R2BBX!
          clusterPart = prefix;
        }
      }
    }
    parts.push(clusterPart);
  }

  // 4. Additional: Nested OOPTs (Priority 3 per Manu R2BBX: count of nested OOPTs, e.g. "В границах ООПТ: ## иных ООПТ")
  let nestedList = [];
  if (Array.isArray(item.nested_oopt)) {
    nestedList = item.nested_oopt;
  } else if (Array.isArray(item.parsedNestedOopt)) {
    nestedList = item.parsedNestedOopt;
  } else if (typeof item.nested_oopt === 'string' && item.nested_oopt.trim()) {
    try {
      nestedList = JSON.parse(item.nested_oopt);
    } catch (_) {
      nestedList = item.nested_oopt.split(/[,;\n]+/).map(s => ({ name: s.trim() })).filter(x => x.name);
    }
  }

  const selfTitle = (item.title || item.rawTitle || item.name || '').toLowerCase().trim();
  const selfClean = cleanOoptName(selfTitle).toLowerCase().trim();
  const selfNid = item.nid ? Number(item.nid) : null;

  // Filter out self-reference & empty items
  const validNested = (nestedList || []).filter(n => {
    const name = typeof n === 'string' ? n : (n.name || n.title || '');
    const cleanN = name.toLowerCase().trim();
    const nNid = typeof n === 'object' && n.nid ? Number(n.nid) : null;
    if (selfNid && nNid && selfNid === nNid) return false;
    if (cleanN && (cleanN === selfTitle || cleanN === selfClean)) return false;
    return !!cleanN;
  });

  if (validNested.length > 0) {
    const count = validNested.length;
    const mod10 = count % 10;
    const mod100 = count % 100;
    let countWord = `${count} иных ООПТ`;
    if (mod100 < 11 || mod100 > 14) {
      if (mod10 === 1) {
        countWord = `${count} иная ООПТ`;
      }
    }
    const currentText = parts.join('. ');
    const remainingSpace = 255 - (currentText ? currentText.length + 2 : 0);
    const nestedCand = `В границах ООПТ: ${countWord}`;
    if (nestedCand.length <= remainingSpace) {
      parts.push(nestedCand);
    }
  }

  let text = parts.join('. ');
  if (text.length > 255) {
    text = text.substring(0, 252).trim() + '...';
  }
  return text;
}

/**
 * Smartly parses raw title, category, significance, and regions per Manu R2BBX's rules:
 * - "Лосиный Остров" goes into Name, and "Национальный парк" goes into Status.
 * - Both regions (e.g. Москва и Московская область) must be included when cross-regional.
 * - Generates English name for POTA.
 * - Uses RU-POTA park page URL for parks already in POTA, or the official protected areas portal otherwise.
 */
export function parseSubmitterFields(item) {
  const rawTitle = (item.title || '').trim();
  const rawCat = deduceCategory(rawTitle, item.category);
  const cleanName = cleanOoptName(rawTitle, rawCat);
  const detectedCategory = rawCat.charAt(0).toUpperCase() + rawCat.slice(1);

  // English translation for POTA (dual Translation (Transliteration) per R2BBX request)
  const nameEn = formatDualParkName(cleanName, rawCat);
  let statusEn = getEnglishCategorySuffix(rawCat);
  const isBiosphere = Boolean(
    item.is_biosphere ||
    (item.international_status && /биосферн|юнеско|unesco/i.test(item.international_status)) ||
    (item.category && /биосферн/i.test(item.category)) ||
    (rawTitle && /биосферн/i.test(rawTitle))
  );
  if (isBiosphere) {
    statusEn = 'UNESCO Biosphere Reserve';
  }

  // Significance
  const sigDisplay = item.sig_display || (item.sig === 'federal' ? 'Федеральное' : item.sig === 'regional' ? 'Региональное' : 'Местное');
  const fullStatus = `${detectedCategory} (${sigDisplay} значение)`;

  // Region(s) - preserve multi-region like "Москва, Московская область"
  let region = item.rf_subjects || item.ate || '';
  if (region.includes('(')) {
    region = region.split('(')[0].trim();
  }

  // DX Entity and Location Code
  const dxEntity = getDxEntity(region, rawTitle);
  const locationCode = getPotaLocationCode(region);

  // Coordinates (4 decimal places as requested by Manu R2BBX)
  const lat = item.lat !== null && item.lat !== undefined && item.lat !== '' ? Number(item.lat).toFixed(4) : '';
  const lon = item.lon !== null && item.lon !== undefined && item.lon !== '' ? Number(item.lon).toFixed(4) : '';

  // Canonical park website resolution:
  // 1. Existing POTA park -> RU-POTA park page (NextGIS mirror is no longer used: expired certificate)
  // 2. Direct RusOIR/website link if valid and not a fallback map/NextGIS link
  // 3. Otherwise, official protected areas map portal https://карта.оцзк.рф/
  let siteUrl = 'https://карта.оцзк.рф/';
  if (item.pota_ref && /^[A-Z0-9]{1,4}-\d{4,5}$/i.test(String(item.pota_ref).trim())) {
    siteUrl = `https://rupota.ru/park/${String(item.pota_ref).trim().toUpperCase()}`;
  } else if (item.rusoir_url && !item.rusoir_url.includes('карта.оцзк') && !/nextgis/i.test(item.rusoir_url)) {
    siteUrl = item.rusoir_url;
  }
  const isPlaceholderLink = (siteUrl === 'https://карта.оцзк.рф/' || siteUrl.includes('карта.оцзк'));

  // Clarification strictly formatted <= 255 chars
  const clarification = formatClarification(item);

  return {
    nid: item.nid,
    rawTitle,
    name: cleanName,
    nameEn,
    statusEn,
    status: fullStatus,
    dxEntity,
    locationCode,
    lat,
    lon,
    region,
    siteUrl,
    isPlaceholderLink,
    clarification,
    pota_ref: item.pota_ref || null,
    pota_name: item.pota_name || null,
    nested_oopt: item.nested_oopt || null,
    rusoir_url: item.rusoir_url || null,
    rusoir_name: item.rusoir_name || null,
    cluster_count: item.cluster_count !== undefined ? item.cluster_count : null,
    clusters: item.clusters || null,
    international_status: item.international_status || null,
    is_biosphere: isBiosphere
  };
}

/**
 * Formats standard template for Ivan R2BBX (Russian POTA Coordinator)
 */
export function generateR2bbxTemplate(item) {
  const f = parseSubmitterFields(item);

  return [
    `Название парка/ООПТ: ${f.name}`,
    `Название для POTA (EN): ${f.nameEn}`,
    `Статус ООПТ для POTA (EN): ${f.statusEn}`,
    `Статус (парк/ООПТ и т.п.): ${f.status}`,
    `DX Entity: ${f.dxEntity}`,
    `Локация POTA: ${f.locationCode}`,
    `Регион России: ${f.region}`,
    `Координата первая с яндекс-карт: ${f.lat}`,
    `Координата вторая: ${f.lon}`,
    `Сайт объекта, ссылка: ${f.siteUrl}`,
    `Уточнение (не обязательно): ${f.clarification}`
  ].join('\n');
}

/**
 * Detects if a reorganized or nested OOPT has become part of an existing POTA park
 * (e.g. by checking POTA park notes, cluster descriptions, or nested relationships)
 */
export function findParentPotaPark(title, ate = '') {
  if (!title) return null;
  const clean = cleanOoptName(title).toLowerCase().replace(/['"«»]/g, '').trim();
  if (clean.length < 3) return null;

  const parks = getRussianPotaParks();
  for (const p of parks) {
    const notes = (p.notes || '').toLowerCase();
    if (!notes) continue;
    if (notes.includes(clean) || notes.includes(title.toLowerCase())) {
      return {
        reference: p.reference,
        name: p.name,
        notes: p.notes,
        relationship: 'упомянут в примечаниях парка POTA'
      };
    }
  }

  try {
    const foundParent = db.prepare(`
      SELECT nid, title, pota_ref, pota_name 
      FROM oopt_registry 
      WHERE nested_oopt LIKE ? AND pota_ref IS NOT NULL 
      LIMIT 1
    `).get(`%${clean}%`);
    if (foundParent) {
      return {
        reference: foundParent.pota_ref,
        name: foundParent.pota_name || foundParent.title,
        notes: `В границах ООПТ: ${foundParent.title} (${foundParent.pota_ref})`,
        relationship: 'в границах ООПТ'
      };
    }
  } catch (_) {}

  return null;
}

/**
 * Resolves GPS coordinates for a Russian Protected Area using RusOIR (rusoir.com)
 * as an automatic fallback when Minprirody/карта.оцзк.рф is unavailable or lacks coordinates.
 * @param {string} rawTitle - OOPT title
 * @param {string} ate - Administrative-territorial entity / Region name
 * @param {string} [category] - Optional category
 * @returns {Promise<{ lat: number, lon: number, rusoirUrl: string, groundName: string, region: string } | null>}
 */
export async function fetchCoordsFromRusoir(rawTitle, ate = '', category = '') {
  if (!rawTitle) return null;
  const cleanName = cleanOoptName(rawTitle, category);
  const query = (cleanName && cleanName.length >= 3) ? cleanName : rawTitle;

  try {
    const searchUrl = `https://rusoir.com/api/search?q=${encodeURIComponent(query)}`;
    const res = await axios.get(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
        'Accept': 'application/json',
      },
      timeout: 5000,
    });

    let grounds = res.data?.grounds;
    // Fallback search with rawTitle if cleanName yielded no grounds
    if ((!Array.isArray(grounds) || grounds.length === 0) && query !== rawTitle) {
      try {
        const rawRes = await axios.get(`https://rusoir.com/api/search?q=${encodeURIComponent(rawTitle)}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
            'Accept': 'application/json',
          },
          timeout: 4000,
        });
        if (Array.isArray(rawRes.data?.grounds) && rawRes.data.grounds.length > 0) {
          grounds = rawRes.data.grounds;
        }
      } catch (_) {}
    }

    if (!Array.isArray(grounds) || grounds.length === 0) {
      return null;
    }

    // Clean region stem for matching
    let cleanAte = (ate || '').split('(')[0].toLowerCase().trim();
    cleanAte = cleanAte.replace(/(республика|область|край|автономный|округ|город|федерального значения)/g, '').trim();
    const regionStem = cleanAte.length >= 4 ? cleanAte.substring(0, cleanAte.length - 1) : cleanAte;

    const lowerQuery = query.toLowerCase();
    const isBufferZoneQuery = lowerQuery.includes('охранная зона');

    let bestGround = null;
    let bestScore = -1;

    for (const g of grounds) {
      if (!g.href || !g.label) continue;
      const gLabel = g.label.toLowerCase();
      const gSublabel = (g.sublabel || '').toLowerCase();

      let score = 0;

      // Region match
      const regionMatch = regionStem && gSublabel.includes(regionStem);
      if (regionMatch) {
        score += 50;
      }

      // Exact title match or contains match
      if (gLabel === lowerQuery) {
        score += 60;
      } else if (gLabel.includes(lowerQuery)) {
        score += 40;
      }

      // Token overlap
      const queryTokens = lowerQuery.split(/\s+/).filter(t => t.length >= 3);
      for (const t of queryTokens) {
        if (gLabel.includes(t)) {
          score += 15;
        }
      }

      // Penalize buffer zones if original query is not a buffer zone
      if (!isBufferZoneQuery && (gLabel.includes('охранная зона') || gLabel.includes('охранной зоны'))) {
        score -= 25;
      }

      // If region stem was provided but not matched, penalize
      if (regionStem && !regionMatch) {
        score -= 30;
      }

      if (score > bestScore) {
        bestScore = score;
        bestGround = g;
      }
    }

    if (!bestGround || bestScore < 20) {
      return null;
    }

    // Fetch ground detail page
    const pageUrl = bestGround.href.startsWith('http') ? bestGround.href : `https://rusoir.com${bestGround.href}`;
    const pageRes = await axios.get(pageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
      },
      timeout: 5000,
    });

    const html = typeof pageRes.data === 'string' ? pageRes.data : '';
    const latM = html.match(/Широта:[^<]*<span[^>]*>([0-9.,]+)/i);
    const lonM = html.match(/Долгота:[^<]*<span[^>]*>([0-9.,]+)/i);

    if (latM && lonM) {
      const lat = parseFloat(latM[1].replace(',', '.'));
      const lon = parseFloat(lonM[1].replace(',', '.'));

      if (!isNaN(lat) && !isNaN(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return {
          lat: Number(lat.toFixed(4)),
          lon: Number(lon.toFixed(4)),
          rusoirUrl: pageUrl,
          groundName: bestGround.label,
          region: bestGround.sublabel,
        };
      }
    }

    return null;
  } catch (err) {
    return null;
  }
}

const EN_TO_RU_WORDS = {
  'southern': ['южн'],
  'northern': ['северн'],
  'eastern': ['восточн'],
  'western': ['западн'],
  'central': ['центральн'],
  'siberian': ['сибир'],
  'upper': ['верхн'],
  'lower': ['нижн'],
  'great': ['велик', 'больш'],
  'dendrological': ['дендролог'],
  'botanical': ['ботаническ'],
  'ladoga': ['ладож'],
  'skerries': ['шхер'],
  'river': ['рек'],
  'lake': ['озер'],
  'pond': ['пруд'],
  'island': ['остров'],
  'shore': ['берег'],
  'coast': ['побережь', 'берег'],
  'valley': ['долин'],
  'bog': ['болот'],
  'marsh': ['болот'],
  'swamp': ['болот'],
  'bay': ['залив', 'губ', 'бухт'],
  'gulf': ['залив', 'губ'],
  'spring': ['родник', 'источник', 'ключ'],
  'forest': ['лес', 'бор', 'лесотехн'],
  'wood': ['лес'],
  'woods': ['лес'],
  'grove': ['рощ', 'дубрав'],
  'mountain': ['гор'],
  'mount': ['гор'],
  'hill': ['холм', 'сопк'],
  'heights': ['высот'],
  'cape': ['мыс'],
  'spit': ['кос'],
  'waterfall': ['водопад'],
  'cave': ['пещер'],
  'tract': ['урочищ'],
  'peter': ['петр'],
  'kirov': ['киров'],
  'university': ['университет'],
  'technical': ['техническ', 'лесотехническ'],
  'academy': ['академи'],
  'forestry': ['лесничеств', 'лесотехн'],
  'beam': ['балк'],
  'field': ['пол'],
  'wild': ['дик'],
  'steppe': ['степ'],
  'ravine': ['овраг', 'балк'],
  'gully': ['балк', 'овраг'],
  'north': ['север'],
  'northern': ['север'],
  'south': ['юг', 'южн'],
  'southern': ['юг', 'южн'],
  'east': ['восток', 'восточн'],
  'eastern': ['восток', 'восточн'],
  'west': ['запад', 'западн'],
  'western': ['запад', 'западн'],
  'central': ['центральн'],
  'russian': ['русск'],
  'great': ['велик'],
  'white': ['бел'],
  'black': ['черн'],
  'red': ['красн'],
  'blue': ['син', 'голуб'],
  'wintering': ['зимовал'],
  'pit': ['ям'],
  'bird': ['птич', 'птиц'],
  'birds': ['птич', 'птиц'],
  'harbor': ['гаван', 'порт', 'пристан'],
  'harbour': ['гаван', 'порт', 'пристан'],
};

// Known manual / verified POTA-to-OOPT overrides (e.g. NextGIS URL typos on pota.app)
export const KNOWN_POTA_MATCHES = {
  'RU-0024': 6708,  // Meshchyora National Park (Владимирская обл.) -> Мещера
  'RU-0025': 6709,  // Meschyorsky National Park (Рязанская обл.) -> Мещерский
  'RU-0031': 6714,  // Pleshcheyevo Ozero National Park (Ярославская обл.) -> Плещеево озеро
  'RU-0324': 7091,  // Bird Harbor Nature Park (Омская обл.) -> Птичья гавань
  'RU-0756': 58135, // Wintering Pits N 3 (NextGIS URL on pota.app has typo node/5813 instead of node/58135)
};

const STOP_WORDS = new Set([
  'park', 'parks', 'national', 'natural', 'nature', 'reserve', 'reserves', 'sanctuary', 'sanctuaries', 
  'monument', 'monuments', 'area', 'areas', 'zone', 'zones', 'memorial', 'state', 'federal', 'regional', 
  'local', 'city', 'town', 'district', 'oblast', 'krai', 'republic', 'branch', 'complex', 'landscape', 'recreation',
  'historic', 'site', 'parkway',
  'парк', 'парки', 'национальный', 'природный', 'заповедник', 'заповедники', 'заказник', 'заказники', 
  'памятник', 'памятники', 'природы', 'государственный', 'федеральный', 'региональный', 'местный', 
  'отделение', 'филиал', 'институт', 'академия', 'наук', 'район', 'область', 'край', 'республика', 'округ'
]);

const RAW_DESCRIPTOR_WORDS = [
  // Hydro
  'dolina', 'reka', 'reki', 'reky', 'reke', 'reku', 'rekoi', 'rek', 'river', 'rivers', 'stream', 'creek', 'brook',
  'prud', 'pruda', 'prudy', 'pond', 'ponds', 'ozero', 'ozera', 'ozery', 'lake', 'lakes',
  'ostrov', 'ostrova', 'island', 'islands', 'isle',
  'bereg', 'berega', 'beregovoy', 'naberezhnaya', 'naberezhna', 'shore', 'coast', 'embankment',
  'ruchey', 'ruchi', 'istok', 'ustye', 'uste', 'ust', 'poima', 'source', 'mouth', 'channel', 'protoka',
  'vodopad', 'klyuch', 'rodnik', 'rodniki', 'spring', 'springs', 'waterfall',
  'boloto', 'bolota', 'bog', 'marsh', 'swamp', 'mokrid', 'torfyanik',
  'bay', 'gulf', 'zaliv', 'guba', 'bukhta',
  // Relief / Landscape
  'gora', 'gory', 'kamen', 'kamni', 'mys', 'kosa', 'balka', 'balki', 'yar', 'log',
  'kholm', 'sopka', 'sopki', 'mountain', 'mount', 'hill', 'heights', 'cape', 'spit', 'cave', 'tract',
  'beam', 'field', 'wild', 'gully', 'ravine', 'steppe', 'peski', 'duny', 'urochishche', 'urochishcha', 'pole', 'polya',
  // Flora / Forestry
  'lesopark', 'dacha', 'lesnichestvo', 'leskhoz', 'les', 'lesa', 'bor', 'bora', 'roshcha', 'dubrava',
  'sad', 'forest', 'wood', 'woods', 'grove', 'kvartal', 'uchastok', 'trakt',
  // Urban / Administrative
  'bulvar', 'boulevard', 'prospekt', 'avenue', 'ulitsa', 'street', 'ploshchad', 'square',
  // Common qualifiers/adjectives that falsely collide across languages (e.g. Star vs Старый)
  'star', 'stary', 'staryy', 'staraya', 'staroe', 'starye', 'starom', 'starogo', 'old', 'ancient',
  'nov', 'novy', 'novyy', 'novaya', 'novoe', 'novye', 'novom', 'novogo', 'new',
  'bolsh', 'bolshoy', 'bolshaya', 'bolshoe', 'bolshie', 'velik', 'velikiy', 'great', 'big', 'large',
  'mal', 'maly', 'malyy', 'malaya', 'maloe', 'malye', 'small', 'little',
  'verkh', 'verkhniy', 'verkhnyaya', 'nizh', 'nizhniy', 'nizhnyaya', 'sred', 'sredniy', 'upper', 'lower', 'middle'
];

export function normalizeStem(token) {
  if (!token) return '';
  let s = token.toLowerCase();
  s = s.replace(/sch/g, 'shch');
  s = s.replace(/yo|jo/g, 'e');
  s = s.replace(/y(?=[aeiou])/g, '');
  s = s.replace(/yy|iy/g, 'y').replace(/i/g, 'y');
  s = s.replace(/ts|tz|cz/g, 'c');
  s = s.replace(/(yevo|yovo|evo|ovo|ivo|skiy|sky|skoy|skaya|skoe|nyy|naya|noe|nyn|ov|ev|in|ye|oe|aya|ogo|omu|ey|oy|a|e|o|u|y)$/, '');
  return s;
}

const DESCRIPTOR_WORDS = new Set();
for (const w of RAW_DESCRIPTOR_WORDS) {
  const wl = w.toLowerCase();
  DESCRIPTOR_WORDS.add(wl);
  DESCRIPTOR_WORDS.add(normalizeStem(wl));
  DESCRIPTOR_WORDS.add(wl.replace(/i/g, 'y'));
  DESCRIPTOR_WORDS.add(normalizeStem(wl.replace(/i/g, 'y')));
}

export function isDescriptor(token, stem) {
  if (!token) return false;
  const t = token.toLowerCase();
  const s = (stem || normalizeStem(token)).toLowerCase();
  return DESCRIPTOR_WORDS.has(t) || DESCRIPTOR_WORDS.has(s);
}

export function cleanTokens(str) {
  const words = (str || '').toLowerCase().replace(/[-–—"«»()—–,.:;/]/g, ' ').split(/\s+/);
  const result = [];
  for (const w of words) {
    if (w.length < 3) continue;
    if (STOP_WORDS.has(w)) continue;
    let t = transliterateRuToEn(w).toLowerCase().replace(/yy|iy/g, 'y').replace(/i/g, 'y');
    if (!STOP_WORDS.has(t) && t.length >= 3) {
      result.push(t);
    }
  }
  return result;
}

export function syncPotaMatches() {
  const targetPath = getParksDatasetPath();
  if (!fs.existsSync(targetPath)) {
    console.warn('[OOPT Service] ⚠️ Parks dataset not found at:', targetPath);
    return { matched: 0 };
  }

  const fallback = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
  let ruPota = fallback.filter(p => p.reference && p.reference.startsWith('RU-'));

  // Load official El Jefe CSV data if present (provides direct NextGIS website URLs for 1,600+ Russian parks)
  const elJefeMap = new Map();
  if (fs.existsSync(ELJEFE_RU_CSV_PATH)) {
    try {
      const csvData = fs.readFileSync(ELJEFE_RU_CSV_PATH, 'utf8');
      const lines = csvData.split('\n').filter(Boolean);
      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split(',');
        const ref = parts[0]?.trim();
        const name = parts[1]?.trim();
        const lat = parseFloat(parts[5]) || 0;
        const lon = parseFloat(parts[6]) || 0;
        const website = parts[7]?.trim();
        if (ref && ref.startsWith('RU-')) {
          elJefeMap.set(ref, { reference: ref, name, website, lat, lon });
        }
      }
    } catch (_) {}
  }

  // Merge El Jefe parks into ruPota list
  const existingRefs = new Set(ruPota.map(p => p.reference));
  for (const [ref, elPark] of elJefeMap.entries()) {
    if (!existingRefs.has(ref)) {
      ruPota.push(elPark);
      existingRefs.add(ref);
    }
  }

  const ooptRows = db.prepare('SELECT nid, title, category, sig, ate, lat, lon FROM oopt_registry').all();

  const ooptPrepared = ooptRows.map(o => {
    const titleLower = (o.title || '').toLowerCase().trim();
    return {
      nid: o.nid,
      title: o.title,
      category: o.category,
      sig: o.sig,
      lat: o.lat ? parseFloat(o.lat) : null,
      lon: o.lon ? parseFloat(o.lon) : null,
      tokens: cleanTokens(o.title),
      titleLower,
      titleSlug: titleLower.replace(/[-_.,]/g, ' ').replace(/\s+/g, ' ').trim(),
      catLower: (o.category || '').toLowerCase(),
      ateLower: (o.ate || '').toLowerCase(),
    };
  });

  const potentialMatches = [];

  for (const p of ruPota) {
    const pTokens = cleanTokens(p.name);
    const pNameLower = (p.name || '').toLowerCase();
    const pLat = parseFloat(p.lat);
    const pLon = parseFloat(p.lon);

    // Direct URL hints from POTA website or El Jefe (NextGIS node or slug)
    const elJefeInfo = elJefeMap.get(p.reference);
    const parkWebsite = p.website || elJefeInfo?.website || '';
    if (!p.website && parkWebsite) {
      p.website = parkWebsite;
    }

    let targetNid = KNOWN_POTA_MATCHES[p.reference] || null;
    let targetSlug = null;
    if (!targetNid && parkWebsite) {
      try {
        const decoded = decodeURIComponent(parkWebsite);
        const nodeM = decoded.match(/node\/(\d+)/);
        if (nodeM) {
          targetNid = parseInt(nodeM[1], 10);
        }
        const slugM = decoded.match(/\/oopt\/([^/?#]+)/);
        if (slugM) {
          targetSlug = slugM[1].replace(/[-_.,]/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
        }
      } catch (_) {}
    }

    // Region hints
    const regionHints = [];
    const pRegion = p.region || p.locationDesc;
    if (pRegion) {
      const locs = pRegion.split(',');
      for (const l of locs) {
        const trimmed = l.trim().toUpperCase();
        if (REGION_HINT_MAP[trimmed]) {
          regionHints.push(REGION_HINT_MAP[trimmed]);
        }
      }
    }

    // Pre-find English translated roots
    const matchingRuRoots = [];
    for (const [enWord, ruRoots] of Object.entries(EN_TO_RU_WORDS)) {
      if (pNameLower.includes(enWord)) {
        matchingRuRoots.push(...ruRoots);
      }
    }

    let candidates = ooptPrepared;
    if (targetNid) {
      const exactObj = ooptPrepared.find(o => o.nid === targetNid);
      candidates = exactObj ? [exactObj] : ooptPrepared;
    } else if (regionHints.length > 0) {
      candidates = ooptPrepared.filter(o => regionHints.some(hint => o.ateLower.includes(hint)));
    }

    for (const o of candidates) {
      let score = 0;
      let properNameMatch = false;

      // Direct NextGIS URL / Node ID or OOPT Slug match
      if (targetNid && o.nid === targetNid) {
        score += 500;
        properNameMatch = true;
      } else if (targetSlug && (o.titleLower === targetSlug || o.titleSlug === targetSlug || o.titleLower.includes(targetSlug) || targetSlug.includes(o.titleLower) || o.titleSlug.includes(targetSlug) || targetSlug.includes(o.titleSlug))) {
        score += 100;
        properNameMatch = true;
      }

      // Coordinate distance check
      if (pLat && pLon && o.lat && o.lon) {
        const dist = getDistanceKm(pLat, pLon, o.lat, o.lon);
        if (dist !== null) {
          // Near-coordinate match (within 350m): identical or proximate reserve location
          if (dist <= 0.35) {
            score += 300;
            properNameMatch = true;
          }
          // Guard: If no direct NextGIS node/slug hint or exact coords, reject pairs further than 20 km to prevent cross-city false matches
          if (!targetNid && !targetSlug && dist > 20) continue;
          if (dist > 120) continue;
          if (dist < 1.5) score += 50;
          else if (dist < 5) score += 35;
          else if (dist < 15) score += 15;
          else if (dist > 30) score -= 30;
        }
      }

      // Token matching
      for (const pt of pTokens) {
        const pStem = normalizeStem(pt);
        const isDesc = isDescriptor(pt, pStem);

        for (const ot of o.tokens) {
          const oStem = normalizeStem(ot);
          const oIsDesc = isDescriptor(ot, oStem);

          if (pt === ot) {
            if (isDesc || oIsDesc) {
              score += 10;
            } else {
              score += 50;
              properNameMatch = true;
            }
            break;
          } else if (pStem.length >= 3 && oStem.length >= 3) {
            if (pStem === oStem) {
              if (isDesc || oIsDesc) {
                score += 8;
              } else {
                score += 45;
                properNameMatch = true;
              }
              break;
            } else if (pStem.startsWith(oStem) || oStem.startsWith(pStem)) {
              if (isDesc || oIsDesc) {
                score += 5;
              } else {
                score += 30;
                properNameMatch = true;
              }
              break;
            }
          }
        }
      }

      // Check English translation dictionary
      for (const root of matchingRuRoots) {
        if (o.titleLower.includes(root)) {
          score += 25;
          properNameMatch = true;
        }
      }

      // Number / Ordinal matching (e.g., № 2, N 3, No. 4)
      const pNumMatch = pNameLower.match(/(?:№|no\.?|n\b|номер|#|\s|^)(\d+)(?:\s|$|[^\w])/i);
      const oNumMatch = o.titleLower.match(/(?:№|no\.?|n\b|номер|#|\s|^)(\d+)(?:\s|$|[^\w])/i);
      if (pNumMatch && oNumMatch) {
        if (pNumMatch[1] === oNumMatch[1]) {
          score += 40;
          properNameMatch = true;
        } else {
          score -= 50; // Heavy penalty if numbers mismatch (e.g. 2 vs 3)
        }
      }

      // Strict requirement: must have at least one proper noun match
      if (!properNameMatch) continue;

      // Category bonus
      if (pNameLower.includes('national park') && o.catLower.includes('национальный парк')) score += 20;
      if (pNameLower.includes('reserve') && o.catLower.includes('заповедник')) score += 20;
      if ((pNameLower.includes('sanctuary') || pNameLower.includes('natural reserve')) && o.catLower.includes('заказник')) score += 20;
      if (pNameLower.includes('botanical') && (o.catLower.includes('ботанический') || o.titleLower.includes('ботанический'))) score += 25;
      if (pNameLower.includes('dendrological') && (o.catLower.includes('дендрологический') || o.titleLower.includes('дендрологический'))) score += 25;
      if ((pNameLower.includes('monument') || pNameLower.includes('natural monument')) && o.catLower.includes('памятник')) score += 15;

      if (score >= 45) {
        potentialMatches.push({
          pota: p,
          oopt: o,
          score
        });
      }
    }
  }

  // Greedy 1-to-1 bipartite assignment by highest score
  potentialMatches.sort((a, b) => b.score - a.score);

  // Pre-load verified manual links so auto-sync never overwrites or re-assigns them
  const manualRows = db.prepare('SELECT nid, pota_ref FROM oopt_registry WHERE pota_manual = 1 AND pota_ref IS NOT NULL').all();
  const assignedOopt = new Set(manualRows.map(r => r.nid));
  const assignedPota = new Set(manualRows.map(r => r.pota_ref));
  const finalMatches = [];

  for (const m of potentialMatches) {
    if (!assignedPota.has(m.pota.reference) && !assignedOopt.has(m.oopt.nid)) {
      assignedPota.add(m.pota.reference);
      assignedOopt.add(m.oopt.nid);
      finalMatches.push(m);
    }
  }

  // Update Database: reset automatic matches (preserving manual ones) then apply high-confidence matches and backfill missing coordinates
  const resetStmt = db.prepare('UPDATE oopt_registry SET pota_ref = NULL, pota_name = NULL WHERE pota_manual = 0 OR pota_manual IS NULL');
  const updateStmt = db.prepare(`
    UPDATE oopt_registry 
    SET pota_ref = ?, 
        pota_name = ?,
        lat = CASE WHEN (lat IS NULL OR lat = 0) AND ? IS NOT NULL THEN ? ELSE lat END,
        lon = CASE WHEN (lon IS NULL OR lon = 0) AND ? IS NOT NULL THEN ? ELSE lon END
    WHERE nid = ? AND (pota_manual = 0 OR pota_manual IS NULL)
  `);

  const transaction = db.transaction((list) => {
    resetStmt.run();
    for (const m of list) {
      updateStmt.run(
        m.pota.reference, 
        m.pota.name, 
        m.pota.lat, 
        m.pota.lat, 
        m.pota.lon, 
        m.pota.lon, 
        m.oopt.nid
      );
    }
  });

  transaction(finalMatches);

  // Reconcile any oopt_registry coordinates that sit outside their own Minprirody boundary bbox
  try {
    reconcileOoptCoordinatesFromBoundaries();
  } catch (coordErr) {
    console.warn('[OOPT Service] ⚠️ Coordinate reconciliation notice:', coordErr.message);
  }

  // Auto-deduplicate duplicate records (same title & proximate coords)
  try {
    deduplicateOoptRegistry();
  } catch (dupErr) {
    console.warn('[OOPT Service] ⚠️ Deduplication notice:', dupErr.message);
  }

  // Invalidate in-memory stats cache so UI counter updates immediately
  invalidateStatsCache();

  console.log(`[OOPT Service] 🌲 Synced POTA matches: ${finalMatches.length} / ${ruPota.length} Russian parks mapped to OOPT registry (plus ${manualRows.length} manual links preserved)!`);
  return { matched: finalMatches.length + manualRows.length };
}

/**
 * Deduplicates duplicate records in oopt_registry (e.g. re-imported objects with same title and coords).
 * Flags duplicate as is_duplicate = 1 and duplicate_of = keeper.nid.
 */
export function deduplicateOoptRegistry() {
  const duplicateTitles = db.prepare(`
    SELECT LOWER(TRIM(title)) as norm_title, COUNT(*) as cnt 
    FROM oopt_registry 
    WHERE title IS NOT NULL AND TRIM(title) != '' 
    GROUP BY LOWER(TRIM(title)) 
    HAVING cnt > 1
  `).all();

  const getRowsStmt = db.prepare(`
    SELECT nid, title, ate, lat, lon, pota_ref, pota_status, rusoir_url 
    FROM oopt_registry 
    WHERE LOWER(TRIM(title)) = ?
    ORDER BY nid ASC
  `);

  const markDupStmt = db.prepare(`
    UPDATE oopt_registry 
    SET is_duplicate = 1, duplicate_of = ? 
    WHERE nid = ?
  `);

  let markedCount = 0;
  const tx = db.transaction(() => {
    for (const group of duplicateTitles) {
      const rows = getRowsStmt.all(group.norm_title);
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          const a = rows[i];
          const b = rows[j];
          if (!a.lat || !a.lon || !b.lat || !b.lon) continue;
          const dLat = a.lat - b.lat;
          const dLon = a.lon - b.lon;
          const distSq = dLat * dLat + dLon * dLon;
          // Proximate distance (under ~5-7 km)
          if (distSq < 0.005) {
            let keeper = a;
            let dup = b;
            if (b.pota_ref && !a.pota_ref) {
              keeper = b;
              dup = a;
            } else if (b.pota_status === 'submitted' && a.pota_status !== 'submitted') {
              keeper = b;
              dup = a;
            } else if (!b.pota_ref && !a.pota_ref && a.nid > 66061 && b.nid <= 66061) {
              keeper = b;
              dup = a;
            }
            markDupStmt.run(keeper.nid, dup.nid);
            markedCount++;
          }
        }
      }
    }
  });

  tx();
  if (markedCount > 0) {
    console.log(`[OOPT Service] 🧹 Deduplicated oopt_registry: ${markedCount} duplicate twins flagged.`);
  }
  return { markedCount };
}

/**
 * Returns geo-points for the Interactive OOPT / POTA Coverage Map in Web Admin:
 * 1. matched (Green): POTA parks linked with OOPT records
 * 2. unmatchedPota (Orange): POTA parks in Russia not linked to OOPT
 * 3. queued (Blue): OOPT candidate records marked as submitted to POTA
 * 4. candidates (Grey): Active OOPT records not in POTA (candidates for El Jefe)
 *
 * @param {Object} options - { region: string, sig: string, limitCandidates: number }
 */
export function getOoptMapPoints(options = {}) {
  const restricted = "ate NOT LIKE '%Крым%' AND ate NOT LIKE '%Севастополь%' AND ate NOT LIKE '%Донецк%' AND ate NOT LIKE '%Луганск%' AND ate NOT LIKE '%Запорож%' AND ate NOT LIKE '%Херсон%'";
  const region = (options.region || '').trim();
  const regionCond = region ? getRegionSqlCondition(region) : null;

  // 1. Matched (Green): pota_ref IS NOT NULL
  let matchedSql = `
    SELECT nid, title, pota_ref, pota_name, category, sig, sig_display, ate, lat, lon, area, rusoir_url
    FROM oopt_registry
    WHERE pota_ref IS NOT NULL 
      AND (is_duplicate = 0 OR is_duplicate IS NULL)
      AND lat IS NOT NULL AND lat != 0 
      AND lon IS NOT NULL AND lon != 0
  `;
  const matchedParams = [];
  if (regionCond) {
    matchedSql += ` AND ${regionCond.sql}`;
    matchedParams.push(...regionCond.params);
  }
  const matchedRows = db.prepare(matchedSql).all(...matchedParams);
  const matched = matchedRows.map(r => ({
    nid: r.nid,
    title: r.title,
    ref: r.pota_ref,
    potaName: r.pota_name,
    category: r.category,
    sig: r.sig,
    sigDisplay: r.sig_display || (r.sig === 'federal' ? 'Федеральное' : 'Региональное'),
    ate: r.ate,
    lat: parseFloat(r.lat),
    lon: parseFloat(r.lon),
    area: r.area ? Number(r.area) : null,
    site: r.pota_ref
      ? `https://rupota.ru/park/${String(r.pota_ref).trim().toUpperCase()}`
      : ((r.rusoir_url && !r.rusoir_url.includes('карта.оцзк') && !/nextgis/i.test(r.rusoir_url)) ? r.rusoir_url : 'https://карта.оцзк.рф/')
  }));

  // 2. Unmatched POTA (Orange): from Russian POTA parks without match in oopt_registry
  const matchedRefs = new Set(db.prepare('SELECT DISTINCT pota_ref FROM oopt_registry WHERE pota_ref IS NOT NULL').all().map(r => r.pota_ref));
  const ruParks = getRussianPotaParks();
  let unmatchedPotaRaw = ruParks.filter(p => !matchedRefs.has(p.reference) && p.lat && p.lon);
  if (region) {
    const regCode = getPotaLocationCode(region);
    const regLower = region.toLowerCase();
    unmatchedPotaRaw = unmatchedPotaRaw.filter(p => {
      const loc = (p.locationDesc || p.region || '').toUpperCase();
      const name = (p.name || '').toLowerCase();
      const matchesCode = Boolean(regCode && loc.includes(regCode));
      const matchesName = loc.toLowerCase().includes(regLower) || name.includes(regLower);
      return matchesCode || matchesName;
    });
  }
  const unmatchedPota = unmatchedPotaRaw.map(p => ({
    ref: p.reference,
    name: p.name,
    lat: parseFloat(p.lat),
    lon: parseFloat(p.lon),
    location: p.locationDesc || p.region || '',
    website: p.website || ''
  }));

  // 3. Queued (Blue): pota_ref IS NULL AND pota_status = 'submitted'
  let queuedSql = `
    SELECT nid, title, category, sig, sig_display, ate, lat, lon, area, rusoir_url, pota_status, pota_submitted_at, pota_submitted_by
    FROM oopt_registry
    WHERE pota_ref IS NULL 
      AND pota_status = 'submitted'
      AND (is_duplicate = 0 OR is_duplicate IS NULL)
      AND lat IS NOT NULL AND lat != 0 
      AND lon IS NOT NULL AND lon != 0
  `;
  const queuedParams = [];
  if (regionCond) {
    queuedSql += ` AND ${regionCond.sql}`;
    queuedParams.push(...regionCond.params);
  }
  queuedSql += ` ORDER BY pota_submitted_at DESC, area DESC`;
  const queuedRows = db.prepare(queuedSql).all(...queuedParams);
  const queued = queuedRows.map(r => ({
    nid: r.nid,
    title: r.title,
    category: r.category,
    sig: r.sig,
    sigDisplay: r.sig_display || (r.sig === 'federal' ? 'Федеральное' : 'Региональное'),
    ate: r.ate,
    lat: parseFloat(r.lat),
    lon: parseFloat(r.lon),
    area: r.area ? Number(r.area) : null,
    potaStatus: r.pota_status,
    submittedAt: r.pota_submitted_at,
    submittedBy: r.pota_submitted_by,
    site: (r.rusoir_url && !r.rusoir_url.includes('карта.оцзк') && !/nextgis/i.test(r.rusoir_url)) ? r.rusoir_url : 'https://карта.оцзк.рф/'
  }));

  // 4. Candidates (Grey): pota_ref IS NULL AND (pota_status IS NULL OR pota_status != 'submitted'), active, valid coords
  // By default, exclude 'local' (местного значения) OOPTs from candidate pins and bulk proposals per POTA rules
  const allowLocal = Boolean(options.includeLocal || options.sig === 'local');
  const localFilter = allowLocal ? '' : "AND (sig IS NULL OR sig != 'local')";

  let candSql = '';
  const candParams = [];
  if (region) {
    // When a specific region is chosen, show all active unsubmitted candidates for that region
    candSql = `
      SELECT nid, title, category, sig, sig_display, ate, lat, lon, area, rusoir_url
      FROM oopt_registry
      WHERE pota_ref IS NULL 
        AND (pota_status IS NULL OR pota_status != 'submitted')
        AND (is_duplicate = 0 OR is_duplicate IS NULL)
        AND lat IS NOT NULL AND lat != 0 
        AND lon IS NOT NULL AND lon != 0
        AND LOWER(status) = 'действующий'
        AND ${restricted}
        ${localFilter}
        ${regionCond ? `AND ${regionCond.sql}` : ''}
      ORDER BY CASE sig WHEN 'federal' THEN 1 WHEN 'regional' THEN 2 ELSE 3 END, area DESC
    `;
    if (regionCond) {
      candParams.push(...regionCond.params);
    }
  } else {
    // When All Russia is viewed: distribute up to 25 candidates per region uniformly across entire country
    candSql = `
      SELECT nid, title, category, sig, sig_display, ate, lat, lon, area, rusoir_url
      FROM (
        SELECT nid, title, category, sig, sig_display, ate, lat, lon, area, rusoir_url,
               ROW_NUMBER() OVER(PARTITION BY ate ORDER BY CASE sig WHEN 'federal' THEN 1 WHEN 'regional' THEN 2 ELSE 3 END, area DESC) as rn
        FROM oopt_registry
        WHERE pota_ref IS NULL 
          AND (pota_status IS NULL OR pota_status != 'submitted')
          AND (is_duplicate = 0 OR is_duplicate IS NULL)
          AND lat IS NOT NULL AND lat != 0 
          AND lon IS NOT NULL AND lon != 0
          AND LOWER(status) = 'действующий'
          AND ${restricted}
          ${localFilter}
      )
      WHERE rn <= 25
    `;
  }
  const candRows = db.prepare(candSql).all(...candParams);
  const candidates = candRows.map(r => ({
    nid: r.nid,
    title: r.title,
    category: r.category,
    sig: r.sig,
    sigDisplay: r.sig_display || (r.sig === 'federal' ? 'Федеральное' : 'Региональное'),
    ate: r.ate,
    lat: parseFloat(r.lat),
    lon: parseFloat(r.lon),
    area: r.area ? Number(r.area) : null,
    site: r.pota_ref
      ? `https://rupota.ru/park/${String(r.pota_ref).trim().toUpperCase()}`
      : ((r.rusoir_url && !r.rusoir_url.includes('карта.оцзк') && !/nextgis/i.test(r.rusoir_url)) ? r.rusoir_url : 'https://карта.оцзк.рф/')
  }));

  return {
    matched,
    unmatchedPota,
    queued,
    candidates,
    counts: {
      matched: matched.length,
      unmatchedPota: unmatchedPota.length,
      queued: queued.length,
      candidates: candidates.length,
      total: matched.length + unmatchedPota.length + queued.length + candidates.length
    }
  };
}

export function unlinkOoptFromPota(nid) {
  const nidNum = parseInt(nid, 10);
  if (!nidNum) throw new Error('Некорректный NID объекта');
  const row = db.prepare('SELECT nid, title, pota_ref, pota_name FROM oopt_registry WHERE nid = ?').get(nidNum);
  if (!row) throw new Error(`Объект ООПТ с NID ${nidNum} не найден`);
  
  db.prepare('UPDATE oopt_registry SET pota_ref = NULL, pota_name = NULL, pota_manual = 0 WHERE nid = ?').run(nidNum);
  invalidateStatsCache();
  return { success: true, nid: nidNum, unlinked_ref: row.pota_ref, unlinked_name: row.pota_name };
}

export function linkOoptToPota(nid, potaRef) {
  const nidNum = parseInt(nid, 10);
  if (!nidNum) throw new Error('Некорректный NID объекта');
  const row = db.prepare('SELECT nid, title, ate, lat, lon FROM oopt_registry WHERE nid = ?').get(nidNum);
  if (!row) throw new Error(`Объект ООПТ с NID ${nidNum} не найден`);

  const cleanRef = (potaRef || '').trim().toUpperCase();
  if (!cleanRef.startsWith('RU-')) {
    throw new Error('Референс POTA должен начинаться с RU- (например, RU-0502)');
  }

  const ruParks = getRussianPotaParks();
  const potaPark = ruParks.find(p => p.reference === cleanRef);
  const potaName = potaPark ? potaPark.name : cleanRef;

  db.prepare('UPDATE oopt_registry SET pota_ref = ?, pota_name = ?, pota_manual = 1 WHERE nid = ?').run(cleanRef, potaName, nidNum);
  invalidateStatsCache();
  return { success: true, nid: nidNum, pota_ref: cleanRef, pota_name: potaName };
}

export function getMatchDiagnostics(nid, ref) {
  let oopt = null;
  if (nid) {
    const nidNum = parseInt(nid, 10);
    oopt = db.prepare('SELECT * FROM oopt_registry WHERE nid = ?').get(nidNum);
  }
  const ruParks = getRussianPotaParks();
  let pota = null;
  if (ref) {
    pota = ruParks.find(p => p.reference === ref.trim().toUpperCase());
  } else if (oopt && oopt.pota_ref) {
    pota = ruParks.find(p => p.reference === oopt.pota_ref);
  }

  if (!oopt && !pota) {
    throw new Error('Укажите NID объекта ООПТ или референс POTA');
  }

  // If only OOPT is given and it has no pota_ref, find the closest POTA park by coordinates
  if (oopt && !pota) {
    let bestDist = Infinity;
    let closestPota = null;
    for (const p of ruParks) {
      if (p.lat && p.lon && oopt.lat && oopt.lon) {
        const d = getDistanceKm(parseFloat(p.lat), parseFloat(p.lon), parseFloat(oopt.lat), parseFloat(oopt.lon));
        if (d !== null && d < bestDist) {
          bestDist = d;
          closestPota = p;
        }
      }
    }
    pota = closestPota;
  }

  // If only POTA is given, find currently matched OOPT or closest OOPT
  if (pota && !oopt) {
    oopt = db.prepare('SELECT * FROM oopt_registry WHERE pota_ref = ?').get(pota.reference);
    if (!oopt && pota.lat && pota.lon) {
      oopt = db.prepare(`
        SELECT *, ((lat - @lat)*(lat - @lat) + (lon - @lon)*(lon - @lon)) as d2
        FROM oopt_registry
        WHERE lat IS NOT NULL AND lat != 0
        ORDER BY d2 ASC
        LIMIT 1
      `).get({ lat: pota.lat, lon: pota.lon });
    }
  }

  const pLat = parseFloat(pota?.lat) || null;
  const pLon = parseFloat(pota?.lon) || null;
  const oLat = parseFloat(oopt?.lat) || null;
  const oLon = parseFloat(oopt?.lon) || null;

  let distanceKm = null;
  if (pLat && pLon && oLat && oLon) {
    distanceKm = getDistanceKm(pLat, pLon, oLat, oLon);
  }

  const pTokens = cleanTokens(pota?.name || '');
  const oTokens = cleanTokens(oopt?.title || '');
  const pTokensRaw = (pota?.name || '').toLowerCase().replace(/[-–—"«»()—–,.:;/]/g, ' ').split(/\s+/).filter(Boolean);
  const oTokensRaw = (oopt?.title || '').toLowerCase().replace(/[-–—"«»()—–,.:;/]/g, ' ').split(/\s+/).filter(Boolean);

  const tokenMatches = [];
  let nameScore = 0;
  let properNameMatch = false;

  for (const pt of pTokens) {
    const isDesc = isDescriptor(pt);
    const pStem = normalizeStem(pt);
    for (const ot of oTokens) {
      const isODesc = isDescriptor(ot);
      const oStem = normalizeStem(ot);
      if (pt === ot) {
        const pts = isDesc || isODesc ? 10 : 50;
        tokenMatches.push({
          potaToken: pt,
          ooptToken: ot,
          type: 'точное',
          isDescriptor: isDesc || isODesc,
          points: pts
        });
        nameScore += pts;
        if (!isDesc && !isODesc) properNameMatch = true;
      } else if (pStem.length >= 3 && oStem.length >= 3 && pStem === oStem) {
        const pts = isDesc || isODesc ? 8 : 45;
        tokenMatches.push({
          potaToken: pt,
          ooptToken: ot,
          type: 'корень',
          stem: pStem,
          isDescriptor: isDesc || isODesc,
          points: pts
        });
        nameScore += pts;
        if (!isDesc && !isODesc) properNameMatch = true;
      }
    }
  }

  // Direct NextGIS URL / Node ID / Slug
  let urlMatch = false;
  let urlPoints = 0;
  const parkWebsite = pota?.website || '';
  if (parkWebsite && oopt) {
    const decoded = decodeURIComponent(parkWebsite);
    const nodeM = decoded.match(/node\/(\d+)/);
    if (nodeM && parseInt(nodeM[1], 10) === oopt.nid) {
      urlMatch = true;
      urlPoints = 500;
      properNameMatch = true;
    }
    const slugM = decoded.match(/\/oopt\/([^/?#]+)/);
    if (slugM) {
      const targetSlug = slugM[1].replace(/[-_.,]/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
      const oSlug = (oopt.title || '').replace(/[-_.,]/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
      if (oSlug.includes(targetSlug) || targetSlug.includes(oSlug)) {
        urlMatch = true;
        urlPoints = 100;
        properNameMatch = true;
      }
    }
  }

  // Distance score
  let distancePoints = 0;
  if (distanceKm !== null) {
    if (distanceKm < 1.5) distancePoints = 50;
    else if (distanceKm < 5) distancePoints = 35;
    else if (distanceKm < 15) distancePoints = 15;
    else if (distanceKm > 30) distancePoints = -30;
  }

  // Category score
  let categoryPoints = 0;
  const pCatLower = (pota?.name || '').toLowerCase();
  const oCatLower = (oopt?.category || '').toLowerCase();
  if (pCatLower.includes('national park') && oCatLower.includes('национальный парк')) categoryPoints = 20;
  else if (pCatLower.includes('reserve') && oCatLower.includes('заповедник')) categoryPoints = 20;
  else if (pCatLower.includes('sanctuary') && oCatLower.includes('заказник')) categoryPoints = 20;
  else if (pCatLower.includes('monument') && oCatLower.includes('памятник')) categoryPoints = 15;

  const totalScore = urlPoints + nameScore + distancePoints + categoryPoints;
  const isCurrentlyMatched = oopt?.pota_ref === pota?.reference;
  const wouldAutoMatch = properNameMatch && totalScore >= 45 && (urlMatch || distanceKm === null || distanceKm <= 20);

  let verdict = '';
  if (isCurrentlyMatched) {
    verdict = `🟢 Сопоставлено: Объект привязан к парку ${pota.reference} (Итоговый скор: ${totalScore}).`;
  } else if (wouldAutoMatch) {
    const occupied = db.prepare('SELECT nid, title FROM oopt_registry WHERE pota_ref = ? AND nid != ?').get(pota.reference, oopt?.nid || 0);
    if (occupied) {
      verdict = `⚪ Не сопоставлено автоматически: Парк ${pota.reference} уже сопоставлен 1-к-1 с NID ${occupied.nid} («${occupied.title}»). Вы можете связать этот объект вручную кнопкой «Связать с POTA» (мульти-ООПТ).`;
    } else {
      verdict = `🟡 Кандидат на сопоставление (Скор: ${totalScore} >= 45, дистанция: ${distanceKm !== null ? distanceKm.toFixed(2) + ' км' : 'нет координат'}).`;
    }
  } else {
    const reasons = [];
    if (!properNameMatch) reasons.push('нет совпадений имени собственного (топонима)');
    if (distanceKm !== null && distanceKm > 20 && !urlMatch) reasons.push(`дистанция ${distanceKm.toFixed(1)} км превышает лимит 20 км`);
    if (totalScore < 45) reasons.push(`скор ${totalScore} ниже проходного 45`);
    verdict = `⚪ Разделено алгоритмом: ${reasons.join(', ')}.`;
  }

  const boundaryInfo = db.prepare('SELECT has_boundary FROM oopt_boundaries WHERE nid = ?').get(oopt?.nid || 0);
  const hasBoundary = boundaryInfo ? Boolean(boundaryInfo.has_boundary) : null;

  return {
    oopt: oopt ? {
      nid: oopt.nid,
      title: oopt.title,
      category: oopt.category,
      ate: oopt.ate,
      area: oopt.area,
      lat: oopt.lat,
      lon: oopt.lon,
      pota_ref: oopt.pota_ref,
      pota_name: oopt.pota_name,
      site: oopt.pota_ref
        ? `https://rupota.ru/park/${String(oopt.pota_ref).trim().toUpperCase()}`
        : ((oopt.rusoir_url && !/nextgis/i.test(oopt.rusoir_url)) ? oopt.rusoir_url : (oopt.nid ? 'https://карта.оцзк.рф/' : null))
    } : null,
    pota: pota ? {
      reference: pota.reference,
      name: pota.name,
      region: pota.region || pota.locationDesc,
      lat: pota.lat,
      lon: pota.lon,
      website: pota.website
    } : null,
    distanceKm: distanceKm !== null ? Number(distanceKm.toFixed(3)) : null,
    hasBoundary,
    tokens: {
      pota: pTokensRaw,
      oopt: oTokensRaw,
      matches: tokenMatches
    },
    scoring: {
      urlPoints,
      nameScore,
      distancePoints,
      categoryPoints,
      totalScore,
      properNameMatch
    },
    verdict,
    isCurrentlyMatched
  };
}
