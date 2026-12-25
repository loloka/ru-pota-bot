import db from '../db/database.js';

export const RUPOTA_PARK_URL_BASE = 'https://rupota.ru/park/';

/**
 * Russian labels for English POTA park type suffixes.
 * Covers the types produced by getEnglishCategorySuffix() plus common POTA types
 * from the international cluster.
 */
const PARK_TYPE_RU_MAP = {
  'national park': 'Национальный парк',
  'national park reserve': 'Национальный парк',
  'national park aboriginal': 'Национальный парк',
  'national historical park': 'Национальный исторический парк',
  'state nature preserve': 'Государственный природный заповедник',
  'state nature reserve': 'Государственный природный заказник',
  'state natural reserve': 'Государственный природный заказник',
  'state natural area': 'Охраняемая природная территория',
  'state preserve': 'Природный заповедник штата',
  'state reserve': 'Заказник штата',
  'state park': 'Природный парк штата',
  'state forest park': 'Государственный лесной парк',
  'state marine reserve': 'Государственный морской заказник',
  'state beach': 'Пляж штата',
  'state wildlife area': 'Природная территория штата',
  'state wildlife management area': 'Охотничье-природная территория штата',
  'state forest': 'Лес штата',
  'state recreation area': 'Рекреационная зона штата',
  'national wildlife refuge': 'Национальный заповедник дикой природы',
  'national forest': 'Национальный лес',
  'national monument': 'Национальный памятник',
  'national preserve': 'Национальный заповедник',
  'national recreation area': 'Национальная рекреационная зона',
  'national lakeshore': 'Национальное побережье озера',
  'national scenic trail': 'Национальная живописная тропа',
  'national wild and scenic river': 'Национальная дикая и живописная река',
  'national seashore': 'Национальное морское побережье',
  'national battlefield': 'Национальное историческое поле',
  'national historic site': 'Национальный исторический объект',
  'national memorial': 'Национальный мемориал',
  'national river': 'Национальная река',
  'national park and preserve': 'Национальный парк и заповедник',
  'natural monument': 'Памятник природы',
  'nature park': 'Природный парк',
  'nature reserve': 'Природный заказник',
  'nature sanctuary': 'Природный заказник',
  'nature conservation reserve': 'Природный резерват',
  'nature area': 'Природная территория',
  'natural area': 'Природная территория',
  'landscape reserve': 'Ландшафтный заказник',
  'landscape park': 'Ландшафтный парк',
  'protected landscape area': 'Охраняемый природный ландшафт',
  'protected landscape': 'Охраняемый ландшафт',
  'protected area': 'Охраняемая природная территория',
  'protected natural area': 'Охраняемая природная территория',
  'conservation area': 'Природоохранная территория',
  'conservation reserve': 'Природоохранный резерват',
  'forest reserve': 'Лесной резерват',
  'scenic reserve': 'Пейзажный резерват',
  'wildlife management area': 'Охотничье-природная территория',
  'wildlife refuge': 'Заповедник дикой природы',
  'historic site': 'Историческое место',
  'reserve': 'Резерват',
  'botanical gardens': 'Ботанический сад',
  'botanical garden': 'Ботанический сад',
  'arboretum': 'Дендрарий',
  'nature recreational area': 'Природная рекреационная зона',
  'recreation site': 'Рекреационная территория',
  'nature and landscape complex': 'Природно-ландшафтный комплекс',
  'area of outstanding natural beauty': 'Особо ценная природная территория',
  'ecological site': 'Экологический участок',
  'unesco biosphere reserve': 'Биосферный заповедник ЮНЕСКО',
  'provincial park': 'Провинциальный парк',
  'provincial nature reserve': 'Провинциальный природный заказник',
  'regional park': 'Региональный парк',
  'regional nature park': 'Региональный природный парк',
  'country park': 'Сельский парк',
  'city park': 'Городской парк',
  'county park': 'Окружной парк',
  'community park': 'Общественный парк',
  'municipal park': 'Муниципальный парк',
  'park': 'Парк',
};

const PARK_TYPE_SUFFIXES = Object.keys(PARK_TYPE_RU_MAP).sort((a, b) => b.length - a.length);

const OOPT_INFO_CACHE_TTL_MS = 5 * 60 * 1000;
const ooptInfoCache = new Map();

const escapeHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}[c]));

function capitalize(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatParkTypeRu(rawType = '') {
  const raw = String(rawType || '').trim();
  if (!raw) return '';
  if (/[А-Яа-яЁё]/.test(raw)) return capitalize(raw);
  return PARK_TYPE_RU_MAP[raw.toLowerCase()] || raw;
}

function getOoptParkInfoByRef(ref) {
  if (!ref) return null;
  const now = Date.now();
  const cached = ooptInfoCache.get(ref);
  if (cached && now - cached.timestamp < OOPT_INFO_CACHE_TTL_MS) {
    return cached.data;
  }

  let data = null;
  try {
    const row = db.prepare(`
      SELECT title, category
      FROM oopt_registry
      WHERE UPPER(pota_ref) = ?
        AND title IS NOT NULL
        AND TRIM(title) <> ''
      ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC
      LIMIT 1
    `).get(ref);
    if (row?.title) {
      data = { title: row.title.trim(), category: row.category || '' };
    }
  } catch (_) {}

  if (ooptInfoCache.size > 5000) ooptInfoCache.clear();
  ooptInfoCache.set(ref, { data, timestamp: now });
  return data;
}

/**
 * Splits a combined POTA name like "Красноярские Столбы National Park" into
 * clean name and translated type label.
 */
export function splitParkNameAndType(rawName = '', rawType = '') {
  let name = String(rawName || '').trim();
  const type = String(rawType || '').trim();

  if (!name) return { name: '', type: formatParkTypeRu(type) };

  if (type) {
    const suffix = ` ${type}`;
    if (name.toLowerCase().endsWith(suffix.toLowerCase())) {
      const stripped = name.slice(0, -suffix.length).trim();
      if (stripped) name = stripped;
    }
    return { name, type: formatParkTypeRu(type) };
  }

  for (const suffix of PARK_TYPE_SUFFIXES) {
    if (name.length <= suffix.length + 1) continue;
    if (!name.toLowerCase().endsWith(suffix.toLowerCase())) continue;

    const prefix = name.slice(0, -suffix.length);
    if (!/[\s\-–—(]$/.test(prefix)) continue;

    const stripped = prefix.replace(/[\s\-–—(]+$/, '').trim();
    if (!stripped) continue;

    return { name: stripped, type: formatParkTypeRu(suffix) };
  }

  return { name, type: '' };
}

/**
 * Returns clean Russian park name, translated park type and RU-POTA park URL.
 * Prefers official Russian OOPT registry title/category for linked parks,
 * otherwise parses the POTA spot name fallback.
 */
export function getParkDisplayInfo(parkRef = '', fallbackName = '', fallbackType = '') {
  const ref = String(parkRef || '').trim().toUpperCase();
  const oopt = ref ? getOoptParkInfoByRef(ref) : null;

  let name = oopt?.title || '';
  let type = oopt?.category ? formatParkTypeRu(oopt.category) : '';

  if (!name || !type) {
    const parsed = splitParkNameAndType(fallbackName, fallbackType);
    if (!name) name = parsed.name;
    if (!type) type = parsed.type;
  }

  const url = ref ? `${RUPOTA_PARK_URL_BASE}${encodeURIComponent(ref)}` : '';

  return { ref, name, type, url };
}

/**
 * HTML-safe spot title: linked Russian park name + translated park type.
 * Example: <i><a href="https://rupota.ru/park/RU-0017">Красноярские Столбы</a></i> (Национальный парк)
 */
export function getParkSpotTitleHtml(parkRef = '', fallbackName = '', fallbackType = '') {
  const info = getParkDisplayInfo(parkRef, fallbackName, fallbackType);
  if (!info.name) return { ...info, titleHtml: '' };

  const safeName = escapeHtml(info.name);
  const nameHtml = info.url
    ? `<a href="${escapeHtml(info.url)}">${safeName}</a>`
    : safeName;
  const typeHtml = info.type ? ` (${escapeHtml(info.type)})` : '';
  return {
    ...info,
    titleHtml: `<i>${nameHtml}</i>${typeHtml}`,
  };
}
