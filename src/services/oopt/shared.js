import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../../db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const OOPT_BASE_URL = 'https://xn--80aa2azak.xn--g1agk6a.xn--p1ai'; // карта.оцзк.рф
export const BOT_USER_AGENT = 'RU-POTA-Bot/1.18.10 (Telegram Bot; Node.js)';

// Axios client with 25s timeout per GEMINI.md rule 2.3
export const client = axios.create({
  baseURL: OOPT_BASE_URL,
  timeout: 25000,
  proxy: false,
  headers: {
    'User-Agent': BOT_USER_AGENT,
    'Accept': 'application/json',
  },
});

export const FALLBACK_PARKS_PATH = path.resolve(__dirname, '../../data/parks_fallback.json');
export const RUNTIME_PARKS_CACHE_PATH = path.resolve(__dirname, '../../../data/parks_cache.json');
export const FALLBACK_OOPT_GZ_PATH = path.resolve(__dirname, '../../data/oopt_fallback.json.gz');
export const ELJEFE_RU_CSV_PATH = path.resolve(__dirname, '../../data/pota_eljefe_ru_latest.csv');

export function getParksDatasetPath() {
  if (fs.existsSync(RUNTIME_PARKS_CACHE_PATH)) {
    return RUNTIME_PARKS_CACHE_PATH;
  }
  return FALLBACK_PARKS_PATH;
}

// In-memory cache for statistics to make paginated requests instant (<2ms)
let cachedStats = null;
let lastStatsTime = 0;
export const STATS_TTL_MS = 60000; // 1 minute cache

export function getCachedStats() {
  const now = Date.now();
  if (cachedStats && (now - lastStatsTime < STATS_TTL_MS)) {
    return cachedStats;
  }
  return null;
}

export function setCachedStats(stats) {
  cachedStats = stats;
  lastStatsTime = Date.now();
}

export function invalidateStatsCache() {
  cachedStats = null;
}

/**
 * Loads Russian POTA parks from runtime cache or fallback dataset
 */
export function getRussianPotaParks() {
  const targetPath = getParksDatasetPath();
  let parks = [];
  try {
    if (fs.existsSync(targetPath)) {
      const content = fs.readFileSync(targetPath, 'utf8');
      parks = JSON.parse(content).filter(p => p.reference && p.reference.startsWith('RU-'));
    }
  } catch (err) {
    console.warn('[OOPT Service] ⚠️ Failed to load parks dataset:', err.message);
  }

  // Merge full official El Jefe CSV if present
  if (fs.existsSync(ELJEFE_RU_CSV_PATH)) {
    try {
      const csvData = fs.readFileSync(ELJEFE_RU_CSV_PATH, 'utf8');
      const lines = csvData.split('\n').filter(Boolean);
      const existingMap = new Map();
      parks.forEach(p => existingMap.set(p.reference, p));

      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split(',');
        const ref = parts[0]?.trim();
        const name = parts[1]?.trim();
        const locations = parts[4]?.trim() || '';
        const lat = parseFloat(parts[5]) || 0;
        const lon = parseFloat(parts[6]) || 0;
        const website = parts[7]?.trim() || '';

        if (ref && ref.startsWith('RU-')) {
          if (existingMap.has(ref)) {
            const existing = existingMap.get(ref);
            if (!existing.website && website) existing.website = website;
            if (!existing.region && locations) existing.region = locations;
            if (!existing.locationDesc && locations) existing.locationDesc = locations;
          } else {
            const newPark = {
              reference: ref,
              name,
              lat,
              lon,
              region: locations,
              locationDesc: locations,
              website,
              activations: 0,
              qsos: 0,
              notes: ''
            };
            parks.push(newPark);
            existingMap.set(ref, newPark);
          }
        }
      }
    } catch (_) {}
  }

  return parks;
}

/**
 * Normalizes encoding quirks and clean strings
 */
export function cleanString(str) {
  if (!str) return '';
  return String(str).trim();
}

export function normalizeSig(sig, sigDisplay) {
  const s = (sig || '').toLowerCase();
  if (s.includes('fed') || (sigDisplay && sigDisplay.includes('Фед'))) return { sig: 'federal', display: 'Федеральное' };
  if (s.includes('reg') || (sigDisplay && sigDisplay.includes('Рег'))) return { sig: 'regional', display: 'Региональное' };
  if (s.includes('loc') || (sigDisplay && sigDisplay.includes('Мест'))) return { sig: 'local', display: 'Местное' };
  return { sig: sig || 'regional', display: sigDisplay || 'Региональное' };
}

export function normalizeStatus(status) {
  const s = (status || '').toLowerCase();
  if (s.includes('действ')) return 'действующий';
  if (s.includes('реорг')) return 'реорганизованный';
  if (s.includes('ликвид')) return 'ликвидированный';
  if (s.includes('утрат')) return 'утративший силу';
  return status || 'действующий';
}

export function normalizeNumericField(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

export function areNumericFieldsEqual(a, b) {
  const na = normalizeNumericField(a);
  const nb = normalizeNumericField(b);
  if (na === null && nb === null) return true;
  if (na === null || nb === null) return false;
  return Math.abs(na - nb) <= 1e-6;
}

export function epsg3857ToWgs84(x, y) {
  const numX = Number(x);
  const numY = Number(y);
  if (isNaN(numX) || isNaN(numY)) return { lat: null, lon: null };
  const lon = Number(((numX / 20037508.34) * 180).toFixed(4));
  let lat = (numY / 20037508.34) * 180;
  lat = Number(((180 / Math.PI) * (2 * Math.atan(Math.exp((lat * Math.PI) / 180)) - Math.PI / 2)).toFixed(4));
  return { lat, lon };
}

export function getDistanceKm(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return null;
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function getOoptChangeHistory(nid, limit = 5) {
  const numNid = parseInt(nid, 10);
  if (!numNid) return [];
  const lim = Math.min(20, Math.max(1, parseInt(limit, 10) || 5));
  try {
    const rows = db.prepare(`
      SELECT id, nid, changed_fields, source, created_at
      FROM oopt_change_log
      WHERE nid = ?
      ORDER BY id DESC
      LIMIT ?
    `).all(numNid, lim);
    return rows.map((r) => {
      let changes = [];
      try {
        const parsed = JSON.parse(r.changed_fields);
        if (Array.isArray(parsed)) changes = parsed;
      } catch (_) {}
      return {
        id: r.id,
        nid: r.nid,
        source: r.source || 'oopt_sync',
        createdAt: r.created_at,
        changes,
      };
    });
  } catch (_) {
    return [];
  }
}

export function isPotaRestrictedAte(ate = '') {
  if (!ate) return false;
  return /крым|севастопол|донецк|луганск|запорож|херсон/i.test(ate);
}

export function getDxEntity(regionName = '', title = '') {
  const r = (regionName || '').toLowerCase();
  const t = (title || '').toLowerCase();

  if (r.includes('калининград') || t.includes('калининград')) {
    return 'Kaliningrad (RU)';
  }
  if (t.includes('франца-иосифа') || t.includes('франца иосифа') || t.includes('земля франца') || r.includes('франца-иосифа')) {
    return 'Franz Josef Land (RU)';
  }

  // Asiatic Russia regions (per ITU/CQ radio amateur zones: Ural R9A-C-F-Q-S-W, Siberia R9H-M-O-U-Y, Far East R0)
  const asiaticPatterns = [
    /(?<![а-яёa-z0-9])свердловск/i,
    /(?<![а-яёa-z0-9])челябинск/i,
    /(?<![а-яёa-z0-9])курганск/i,
    /(?<![а-яёa-z0-9])тюмен/i,
    /(?<![а-яёa-z0-9])башкир/i,
    /(?<![а-яёa-z0-9])башкортостан/i,
    /(?<![а-яёa-z0-9])оренбург/i,
    /(?<![а-яёa-z0-9])перм/i,
    /(?<![а-яёa-z0-9])ханты-мансий/i,
    /(?<![а-яёa-z0-9])югр/i,
    /(?<![а-яёa-z0-9])ямало-ненец/i,
    /(?<![а-яёa-z0-9])томск/i,
    /(?<![а-яёa-z0-9])омск/i,
    /(?<![а-яёa-z0-9])новосибирск/i,
    /(?<![а-яёa-z0-9])кемеров/i,
    /(?<![а-яёa-z0-9])алтай/i,
    /(?<![а-яёa-z0-9])красноярск/i,
    /(?<![а-яёa-z0-9])хакас/i,
    /(?<![а-яёa-z0-9])тыв/i,
    /(?<![а-яёa-z0-9])тув/i,
    /(?<![а-яёa-z0-9])иркутск/i,
    /(?<![а-яёa-z0-9])бурят/i,
    /(?<![а-яёa-z0-9])забайкал/i,
    /(?<![а-яёa-z0-9])якут/i,
    /(?<![а-яёa-z0-9])саха(?![а-яёa-z0-9]*лин)/i,
    /(?<![а-яёa-z0-9])амурск/i,
    /(?<![а-яёa-z0-9])хабаровск/i,
    /(?<![а-яёa-z0-9])приморск/i,
    /(?<![а-яёa-z0-9])еврейск/i,
    /(?<![а-яёa-z0-9])магадан/i,
    /(?<![а-яёa-z0-9])чукот/i,
    /(?<![а-яёa-z0-9])камчат/i,
    /(?<![а-яёa-z0-9])сахалин/i,
  ];

  for (const pat of asiaticPatterns) {
    if (pat.test(r)) {
      return 'Asiatic Russia (RU)';
    }
  }

  return 'European Russia (RU)';
}

export const REGION_TO_POTA_LOCATION = {
  'ставрополь': 'RU-ST',
  'москва': 'RU-MC',
  'московская': 'RU-MS',
  'санкт-петербург': 'RU-SP',
  'ленинградская': 'RU-LN',
  'краснодарский': 'RU-KD',
  'калининградская': 'RU-KN',
  'ростовская': 'RU-RO',
  'волгоградская': 'RU-VG',
  'воронежская': 'RU-VR',
  'самарская': 'RU-SA',
  'саратовская': 'RU-SR',
  'нижегородская': 'RU-NZ',
  'татарстан': 'RU-TT',
  'башкортостан': 'RU-BK',
  'крым': 'RU-CR',
  'севастополь': 'RU-SE',
  'дагестан': 'RU-DA',
  'чечен': 'RU-CN',
  'ингушет': 'RU-IN',
  'кабардино-балкар': 'RU-KB',
  'карачаево-черкес': 'RU-KC',
  'северная осетия': 'RU-NO',
  'адыгея': 'RU-AD',
  'калмыкия': 'RU-KL',
  'астраханская': 'RU-AS',
  'архангельская': 'RU-AR',
  'мурманская': 'RU-MM',
  'вологодская': 'RU-VO',
  'карелия': 'RU-KI',
  'коми': 'RU-KO',
  'новгородская': 'RU-NG',
  'псковская': 'RU-PS',
  'тверская': 'RU-TV',
  'ярославская': 'RU-YS',
  'костромская': 'RU-KT',
  'ивановская': 'RU-IV',
  'владимирская': 'RU-VL',
  'рязанская': 'RU-RZ',
  'тульская': 'RU-TL',
  'калужская': 'RU-KG',
  'смоленская': 'RU-SM',
  'брянская': 'RU-BR',
  'орловская': 'RU-OL',
  'липецкая': 'RU-LP',
  'тамбовская': 'RU-TB',
  'белгородская': 'RU-BL',
  'курская': 'RU-KS',
  'пензенская': 'RU-PZ',
  'ульяновская': 'RU-UL',
  'кировская': 'RU-KV',
  'чуваш': 'RU-CV',
  'марий эл': 'RU-ME',
  'мордовия': 'RU-MR',
  'удмурт': 'RU-UD',
  'пермский': 'RU-PE',
  'оренбургская': 'RU-OB',
  'свердловская': 'RU-SV',
  'челябинская': 'RU-CL',
  'курганская': 'RU-KU',
  'тюменская': 'RU-TY',
  'ханты-мансийский': 'RU-KM',
  'ямало-ненецкий': 'RU-YN',
  'ненецкий': 'RU-NN',
  'франца-иосифа': 'RU-FJ',
  'новосибирская': 'RU-NS',
  'омская': 'RU-OM',
  'томская': 'RU-TO',
  'кемеровская': 'RU-KE',
  'алтайский': 'RU-AL',
  'алтай': 'RU-GA',
  'красноярский': 'RU-KX',
  'хакасия': 'RU-KK',
  'тыва': 'RU-TU',
  'иркутская': 'RU-IK',
  'бурятия': 'RU-BU',
  'забайкальский': 'RU-ZB',
  'сахалинская': 'RU-SL',
  'сахалин': 'RU-SL',
  'саха': 'RU-SK',
  'якутия': 'RU-SK',
  'еврейская': 'RU-YV',
  'амурская': 'RU-AM',
  'хабаровский': 'RU-KH',
  'приморский': 'RU-PR',
  'магаданская': 'RU-MG',
  'чукотский': 'RU-CK',
  'камчатский': 'RU-KQ',
};

const REGION_LOCATION_ENTRIES = Object.entries(REGION_TO_POTA_LOCATION).sort((a, b) => b[0].length - a[0].length);

export function getPotaLocationCode(regionStr = '') {
  if (!regionStr) return '';
  const parts = regionStr.split(/[,;\/]+/).map(s => s.trim().toLowerCase());
  const foundCodes = [];

  for (const part of parts) {
    for (const [kw, code] of REGION_LOCATION_ENTRIES) {
      const regex = new RegExp('(^|[^а-яёa-z0-9])' + kw, 'i');
      if (regex.test(part)) {
        if (!foundCodes.includes(code)) foundCodes.push(code);
        break;
      }
    }
  }

  return foundCodes.join(', ');
}

export const POTA_LOCATION_CANONICAL = {
  'RU-AD': 'Республика Адыгея',
  'RU-AL': 'Алтайский край',
  'RU-AM': 'Амурская область',
  'RU-AR': 'Архангельская область',
  'RU-AS': 'Астраханская область',
  'RU-BK': 'Республика Башкортостан',
  'RU-BL': 'Белгородская область',
  'RU-BR': 'Брянская область',
  'RU-BU': 'Республика Бурятия',
  'RU-CN': 'Чеченская Республика',
  'RU-CL': 'Челябинская область',
  'RU-CK': 'Чукотский автономный округ',
  'RU-CV': 'Чувашская Республика',
  'RU-DA': 'Республика Дагестан',
  'RU-FJ': 'Земля Франца-Иосифа',
  'RU-GA': 'Республика Алтай',
  'RU-IN': 'Республика Ингушетия',
  'RU-IK': 'Иркутская область',
  'RU-IV': 'Ивановская область',
  'RU-KB': 'Кабардино-Балкарская Республика',
  'RU-KC': 'Карачаево-Черкесская Республика',
  'RU-KD': 'Краснодарский край',
  'RU-KE': 'Кемеровская область',
  'RU-KG': 'Калужская область',
  'RU-KH': 'Хабаровский край',
  'RU-KI': 'Республика Карелия',
  'RU-KK': 'Республика Хакасия',
  'RU-KL': 'Республика Калмыкия',
  'RU-KM': 'Ханты-Мансийский АО - Югра',
  'RU-KN': 'Калининградская область',
  'RU-KO': 'Республика Коми',
  'RU-KQ': 'Камчатский край',
  'RU-KS': 'Курская область',
  'RU-KT': 'Костромская область',
  'RU-KU': 'Курганская область',
  'RU-KV': 'Кировская область',
  'RU-KX': 'Красноярский край',
  'RU-LN': 'Ленинградская область',
  'RU-LP': 'Липецкая область',
  'RU-MC': 'Москва',
  'RU-ME': 'Республика Марий Эл',
  'RU-MG': 'Магаданская область',
  'RU-MM': 'Мурманская область',
  'RU-MR': 'Республика Мордовия',
  'RU-MS': 'Московская область',
  'RU-NG': 'Новгородская область',
  'RU-NN': 'Ненецкий автономный округ',
  'RU-NO': 'Республика Северная Осетия - Алания',
  'RU-NS': 'Новосибирская область',
  'RU-NZ': 'Нижегородская область',
  'RU-OB': 'Оренбургская область',
  'RU-OL': 'Орловская область',
  'RU-OM': 'Омская область',
  'RU-PE': 'Пермский край',
  'RU-PR': 'Приморский край',
  'RU-PS': 'Псковская область',
  'RU-PZ': 'Пензенская область',
  'RU-RO': 'Ростовская область',
  'RU-RZ': 'Рязанская область',
  'RU-SA': 'Самарская область',
  'RU-SK': 'Республика Саха (Якутия)',
  'RU-SL': 'Сахалинская область',
  'RU-SM': 'Смоленская область',
  'RU-SP': 'Санкт-Петербург',
  'RU-SR': 'Саратовская область',
  'RU-ST': 'Ставропольский край',
  'RU-SV': 'Свердловская область',
  'RU-TB': 'Тамбовская область',
  'RU-TL': 'Тульская область',
  'RU-TO': 'Томская область',
  'RU-TT': 'Республика Татарстан',
  'RU-TU': 'Республика Тыва',
  'RU-TV': 'Тверская область',
  'RU-TY': 'Тюменская область',
  'RU-UD': 'Удмуртская Республика',
  'RU-UL': 'Ульяновская область',
  'RU-VG': 'Волгоградская область',
  'RU-VL': 'Владимирская область',
  'RU-VO': 'Вологодская область',
  'RU-VR': 'Воронежская область',
  'RU-YN': 'Ямало-Ненецкий автономный округ',
  'RU-YS': 'Ярославская область',
  'RU-YV': 'Еврейская автономная область',
  'RU-ZB': 'Забайкальский край',
  // Restricted territories:
  'RU-CR': 'Республика Крым',
  'RU-SE': 'Севастополь',
  'RU-DN': 'Донецкая Народная Республика',
  'RU-LN2': 'Луганская Народная Республика',
  'RU-ZP': 'Запорожская область',
  'RU-HR': 'Херсонская область',
};

/**
 * Regions excluded from "Under 10 POTA" target list because their nature reserve
 * inventory is fully exhausted / 100% covered (e.g. Franz Josef Land RU-FJ and Ingushetia RU-IN)
 * as requested by POTA coordinator Manu R2BBX.
 */
export const EXCLUDED_UNDER10_REGIONS = ['RU-FJ', 'RU-IN'];

/**
 * Builds resilient SQL condition for regional filtering across ate and rf_subjects columns.
 * Supports canonical names, codes (RU-XX), and handles regional boundary nuances.
 */
export function getRegionSqlCondition(regionStr, alias = '') {
  if (!regionStr || !regionStr.trim()) return null;
  const colAte = alias ? `${alias}.ate` : 'ate';
  const colRf = alias ? `${alias}.rf_subjects` : 'rf_subjects';
  const colTitle = alias ? `${alias}.title` : 'title';
  const reg = regionStr.trim();
  const canonicalName = POTA_LOCATION_CANONICAL[reg.toUpperCase()] || reg;
  const lower = canonicalName.toLowerCase();
  const code = reg.toUpperCase();

  // 1. Special DXCC / Island entity: Franz Josef Land (RU-FJ)
  if (lower.includes('франца-иосифа') || lower.includes('русская арктика') || code === 'RU-FJ') {
    return {
      sql: `(${colTitle} LIKE '%Франца-Иосифа%' OR ${colTitle} LIKE '%Русская Арктика%' OR ${colAte} LIKE '%Франца-Иосифа%' OR ${colRf} LIKE '%Франца-Иосифа%')`,
      params: []
    };
  }

  // 2. Altai Krai vs Altai Republic collision protection
  if (lower.includes('алтайский') || code === 'RU-AL') {
    return { sql: `${colAte} LIKE '%Алтайский%'`, params: [] };
  }
  if (lower.includes('республика алтай') || lower === 'алтай' || code === 'RU-GA') {
    return {
      sql: `(${colAte} LIKE '%Республика Алтай%' OR ${colAte} LIKE '%Алтай Респ%' OR (${colAte} LIKE '%Алтай%' AND ${colAte} NOT LIKE '%Алтайский%'))`,
      params: []
    };
  }

  // 3. Sakhalin vs Sakha (Yakutia) substring collision protection
  if (lower.includes('сахалин') || code === 'RU-SL') {
    return { sql: `${colAte} LIKE '%Сахалин%'`, params: [] };
  }
  if (lower.includes('якутия') || lower.includes('саха') || code === 'RU-SK') {
    return {
      sql: `(${colAte} LIKE '%Якутия%' OR (${colAte} LIKE '%Саха%' AND ${colAte} NOT LIKE '%Сахалин%'))`,
      params: []
    };
  }

  // 4. Novgorod vs Nizhny Novgorod collision & "город" stripping protection
  if (lower.includes('нижегород') || code === 'RU-NZ') {
    return { sql: `${colAte} LIKE '%Нижегород%'`, params: [] };
  }
  if (lower.includes('новгород') || code === 'RU-NG') {
    return { sql: `(${colAte} LIKE '%Новгород%' AND ${colAte} NOT LIKE '%Нижегород%')`, params: [] };
  }
  if (lower.includes('белгород') || code === 'RU-BL') {
    return { sql: `${colAte} LIKE '%Белгород%'`, params: [] };
  }

  // 5. Nenets vs Yamalo-Nenets
  if (lower.includes('ненецк') && !lower.includes('ямал')) {
    return { sql: `(${colAte} LIKE '%Ненецк%' AND ${colAte} NOT LIKE '%Ямал%')`, params: [] };
  }
  if (lower.includes('ямал')) {
    return { sql: `(${colAte} LIKE '%Ямал%' OR ${colAte} LIKE '%Ямало-Ненецк%')`, params: [] };
  }

  // 6. Khanty-Mansiysk
  if (lower.includes('ханты-мансийск') || code === 'RU-KM') {
    return { sql: `${colAte} LIKE '%Ханты-Мансийск%'`, params: [] };
  }

  // 7. Omsk vs Tomsk vs Kostroma
  if (lower.includes('омск') && !lower.includes('томск') && !lower.includes('костром')) {
    return { sql: `(${colAte} LIKE '%Омск%' AND ${colAte} NOT LIKE '%Томск%' AND ${colAte} NOT LIKE '%Костром%')`, params: [] };
  }

  // 8. Moscow vs Moscow Oblast
  if (lower.startsWith('москва') && !lower.includes('московская')) {
    return { sql: `(${colAte} LIKE '%Москва%' AND ${colAte} NOT LIKE '%Московская%')`, params: [] };
  }
  if (lower.includes('московская')) {
    return { sql: `${colAte} LIKE '%Московская%'`, params: [] };
  }

  // 9. St. Petersburg vs Leningrad Oblast
  if (lower.includes('санкт-петербург') && !lower.includes('ленинградская')) {
    return { sql: `(${colAte} LIKE '%Санкт-Петербург%' AND ${colAte} NOT LIKE '%Ленинградская%')`, params: [] };
  }
  if (lower.includes('ленинградская')) {
    return { sql: `${colAte} LIKE '%Ленинградская%'`, params: [] };
  }

  // Strip generic administrative words with word boundaries or leading/trailing position:
  // NEVER match "город" inside "Белгородская", "Нижегородская", etc.
  const clean = canonicalName
    .replace(/(^|\s)(республика|край|область|автономный|округ|город|федеральный|значения|АО)(\s|$)/gi, ' ')
    .replace(/\(.*\)/g, '')
    .trim();

  if (clean.length >= 3) {
    return { sql: `(${colAte} LIKE ? OR ${colRf} LIKE ?)`, params: [`%${clean}%`, `%${clean}%`] };
  }
  return { sql: `(${colAte} LIKE ? OR ${colRf} LIKE ?)`, params: [`%${reg}%`, `%${reg}%`] };
}

export function isSameOrOverlappingRegion(regionA, regionB) {
  if (!regionA || !regionB) return false;
  const getStems = (str) => {
    return String(str).toLowerCase()
      .replace(/(?:^|\s)г\.?\s+/g, ' ')
      .split(/[,;\n()]+/)
      .map(s => s.replace(/(республика|край|область|автономный|округ|город|федеральный|значения)/g, '').trim())
      .filter(s => s.length >= 3);
  };
  const stemsA = getStems(regionA);
  const stemsB = getStems(regionB);
  for (const a of stemsA) {
    for (const b of stemsB) {
      if ((a.includes('омск') || b.includes('омск')) && (a.includes('томск') || b.includes('томск') || a.includes('костром') || b.includes('костром'))) {
        continue;
      }
      const isYamalA = a.includes('ямал') || a.includes('долган');
      const isYamalB = b.includes('ямал') || b.includes('долган');
      if (isYamalA !== isYamalB && (a.includes('ненец') || b.includes('ненец'))) {
        continue;
      }
      if (a.includes(b) || b.includes(a)) return true;
    }
  }
  return false;
}

// Canonical region lookup derived from POTA_LOCATION_CANONICAL
export const REGION_HINT_MAP = {};
for (const [code, name] of Object.entries(POTA_LOCATION_CANONICAL)) {
  let clean = name.toLowerCase().replace(/(республика|край|область|автономный|округ|город|федерального значения)/g, '').trim();
  if (clean.includes('(')) clean = clean.split('(')[0].trim();
  if (code === 'RU-BL') clean = 'белгород';
  if (code === 'RU-YV') clean = 'еврейск';
  if (code === 'RU-KM') clean = 'ханты-мансийск';
  if (code === 'RU-PE') clean = 'перм';
  if (code === 'RU-SK') clean = 'саха';
  if (code === 'RU-SL') clean = 'сахалин';
  if (code === 'RU-NN') clean = 'ненецк';
  if (code === 'RU-SM') clean = 'смоленск';
  if (code === 'RU-SA') clean = 'самар';
  if (code === 'RU-SR') clean = 'саратов';
  if (code === 'RU-PZ') clean = 'пензен';
  REGION_HINT_MAP[code] = clean;
}

// Aliases & alternative 3-letter codes used in POTA
REGION_HINT_MAP['RU-MOW'] = 'москва';
REGION_HINT_MAP['RU-MO'] = 'москва';
REGION_HINT_MAP['RU-MC'] = 'москва';
REGION_HINT_MAP['RU-MOS'] = 'московск';
REGION_HINT_MAP['RU-MS'] = 'московск';
REGION_HINT_MAP['RU-SPE'] = 'петербург';
REGION_HINT_MAP['RU-SP'] = 'петербург';
REGION_HINT_MAP['RU-LEN'] = 'ленинградск';
REGION_HINT_MAP['RU-LN'] = 'ленинградск';
REGION_HINT_MAP['RU-KDA'] = 'краснодарск';
REGION_HINT_MAP['RU-KD'] = 'краснодарск';
REGION_HINT_MAP['RU-PRI'] = 'приморск';
REGION_HINT_MAP['RU-PR'] = 'приморск';
REGION_HINT_MAP['RU-KHA'] = 'хабаровск';
REGION_HINT_MAP['RU-KH'] = 'хабаровск';
REGION_HINT_MAP['RU-HB'] = 'хабаровск';
REGION_HINT_MAP['RU-KYA'] = 'красноярск';
REGION_HINT_MAP['RU-KY'] = 'красноярск';
REGION_HINT_MAP['RU-KX'] = 'красноярск';
REGION_HINT_MAP['RU-SVE'] = 'свердловск';
REGION_HINT_MAP['RU-SV'] = 'свердловск';
REGION_HINT_MAP['RU-CHE'] = 'челябинск';
REGION_HINT_MAP['RU-CL'] = 'челябинск';
REGION_HINT_MAP['RU-CH'] = 'челябинск';
REGION_HINT_MAP['RU-NIZ'] = 'нижегородск';
REGION_HINT_MAP['RU-NZ'] = 'нижегородск';
REGION_HINT_MAP['RU-SAM'] = 'самарск';
REGION_HINT_MAP['RU-SA'] = 'самарск';
REGION_HINT_MAP['RU-SM'] = 'смоленск';
REGION_HINT_MAP['RU-SMO'] = 'смоленск';
REGION_HINT_MAP['RU-KGD'] = 'калининградск';
REGION_HINT_MAP['RU-KN'] = 'калининградск';
REGION_HINT_MAP['RU-KAREL'] = 'карели';
REGION_HINT_MAP['RU-KR'] = 'карели';
REGION_HINT_MAP['RU-KI'] = 'карели';
REGION_HINT_MAP['RU-BA'] = 'башкортостан';
REGION_HINT_MAP['RU-BAS'] = 'башкортостан';
REGION_HINT_MAP['RU-BK'] = 'башкортостан';
REGION_HINT_MAP['RU-TA'] = 'татарстан';
REGION_HINT_MAP['RU-TAT'] = 'татарстан';
REGION_HINT_MAP['RU-TT'] = 'татарстан';
REGION_HINT_MAP['RU-MUR'] = 'мурманск';
REGION_HINT_MAP['RU-MU'] = 'мурманск';
REGION_HINT_MAP['RU-MM'] = 'мурманск';
REGION_HINT_MAP['RU-ORL'] = 'орловск';
REGION_HINT_MAP['RU-OR'] = 'орловск';
REGION_HINT_MAP['RU-OL'] = 'орловск';
REGION_HINT_MAP['RU-YAR'] = 'ярославск';
REGION_HINT_MAP['RU-YR'] = 'ярославск';
REGION_HINT_MAP['RU-YS'] = 'ярославск';
REGION_HINT_MAP['RU-KEM'] = 'кемеровск';
REGION_HINT_MAP['RU-KE'] = 'кемеровск';
REGION_HINT_MAP['RU-KM'] = 'ханты-мансийск';
REGION_HINT_MAP['RU-KHM'] = 'ханты-мансийск';
REGION_HINT_MAP['RU-NGR'] = 'новгородск';
REGION_HINT_MAP['RU-NV'] = 'новгородск';
REGION_HINT_MAP['RU-NG'] = 'новгородск';
REGION_HINT_MAP['RU-NN'] = 'ненецк';
REGION_HINT_MAP['RU-NEN'] = 'ненецк';
REGION_HINT_MAP['RU-PNZ'] = 'пензенск';
REGION_HINT_MAP['RU-PZ'] = 'пензенск';
REGION_HINT_MAP['RU-PE'] = 'пермск';
REGION_HINT_MAP['RU-PER'] = 'пермск';
REGION_HINT_MAP['RU-IRK'] = 'иркутск';
REGION_HINT_MAP['RU-IR'] = 'иркутск';
REGION_HINT_MAP['RU-IK'] = 'иркутск';
REGION_HINT_MAP['RU-SAR'] = 'саратовск';
REGION_HINT_MAP['RU-SL'] = 'сахалинск';
REGION_HINT_MAP['RU-SK'] = 'саха';
REGION_HINT_MAP['RU-YAK'] = 'якут';
REGION_HINT_MAP['RU-SAK'] = 'саха';
REGION_HINT_MAP['RU-ULY'] = 'ульяновск';
REGION_HINT_MAP['RU-UL'] = 'ульяновск';
REGION_HINT_MAP['RU-YV'] = 'еврейск';
REGION_HINT_MAP['RU-YEV'] = 'еврейск';
REGION_HINT_MAP['RU-ARK'] = 'архангельск';
REGION_HINT_MAP['RU-AR'] = 'архангельск';
REGION_HINT_MAP['RU-FJ'] = 'архангельск';
