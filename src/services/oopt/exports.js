import db from '../../db/database.js';
import {
  invalidateStatsCache,
  getRussianPotaParks,
  isPotaRestrictedAte,
  getDxEntity,
  getPotaLocationCode,
  getRegionSqlCondition,
  REGION_HINT_MAP,
} from './shared.js';
import {
  deduceCategory,
  getEnglishCategorySuffix,
  cleanOoptName,
  translateNameToEnglish,
  formatDualParkName,
  parseSubmitterFields,
  KNOWN_POTA_MATCHES,
  normalizeStem,
  isDescriptor,
  cleanTokens,
} from './matching.js';

/**
 * Retrieves Russian POTA parks that are not linked to any entry in oopt_registry.
 * Includes potential fuzzy candidate suggestions from oopt_registry where possible.
 */
export function getUnmatchedPotaParks() {
  const ruParks = getRussianPotaParks();
  const matchedRows = db.prepare('SELECT DISTINCT pota_ref FROM oopt_registry WHERE pota_ref IS NOT NULL').all();
  const matchedSet = new Set(matchedRows.map(r => r.pota_ref));
  const unmatched = ruParks.filter(p => !matchedSet.has(p.reference));

  // Load basic OOPT data for smart candidate matching
  const ooptRows = db.prepare('SELECT nid, title, category, sig, ate, lat, lon FROM oopt_registry').all();

  const enriched = unmatched.map(p => {
    let candidate = null;
    const pName = p.name || '';
    const pWeb = p.website || '';

    // 1. If NextGIS URL with slug or node
    if (pWeb.includes('oopt')) {
      try {
        const decoded = decodeURIComponent(pWeb);
        const slugM = decoded.match(/\/oopt\/([^/?#]+)/);
        if (slugM) {
          const rawSlug = slugM[1].replace(/[-_.,]/g, ' ').trim().toLowerCase();
          const cand = ooptRows.find(o => {
            const t = (o.title || '').toLowerCase().trim();
            return t === rawSlug || t.includes(rawSlug) || rawSlug.includes(t);
          });
          if (cand) {
            candidate = {
              nid: cand.nid,
              title: cand.title,
              category: cand.category,
              sig: cand.sig,
              ate: cand.ate,
              reason: 'Совпадение по NextGIS слагу'
            };
          }
        }
      } catch (_) {}
    }

    // 2. Keyword & root transliteration matching
    if (!candidate) {
      const pLower = pName.toLowerCase();
      const commonStems = [
        ['gydansky', 'гыданск'],
        ['kytalyk', 'кыталык'],
        ['lena pillars', 'ленские столбы'],
        ['russian arctic', 'русская арктика'],
        ['tula abatis', 'тульские засеки'],
        ['dudergof', 'дудергоф'],
        ['kaluga zaseki', 'калужские засеки'],
        ['biryulev', 'бирюлев'],
        ['prioratsky', 'приорат'],
        ['zverinets', 'зверинец'],
        ['petrovskiy', 'петровск'],
        ['sosnovka', 'сосновка'],
        ['vyazniki', 'вязниковск'],
        ['vasilyevsky bor', 'васильевский бор'],
        ['smorodinka', 'смородинка'],
        ['poganaya lohan', 'поганая лохань'],
        ['tipchakovyj lug', 'типчаковый луг'],
        ['oleniy pereval', 'олений перевал'],
        ['parkkhak', 'хакас'],
      ];

      for (const [stemEn, stemRu] of commonStems) {
        if (pLower.includes(stemEn) || pWeb.toLowerCase().includes(stemEn)) {
          const cand = ooptRows.find(o => (o.title || '').toLowerCase().includes(stemRu));
          if (cand) {
            candidate = {
              nid: cand.nid,
              title: cand.title,
              category: cand.category,
              sig: cand.sig,
              ate: cand.ate,
              reason: 'Совпадение по корню названия'
            };
            break;
          }
        }
      }
    }

    return {
      reference: p.reference,
      name: p.name,
      region: p.region || '',
      website: p.website || '',
      grid: p.grid || '',
      lat: p.lat || '',
      lon: p.lon || '',
      activations: p.activations || 0,
      qsos: p.qsos || 0,
      candidate
    };
  });

  return {
    totalPotaRu: ruParks.length,
    matchedCount: matchedSet.size,
    unmatchedCount: enriched.length,
    parks: enriched
  };
}

/**
 * Generates CSV string for unmatched Russian POTA parks with UTF-8 BOM
 */
export function exportUnmatchedPotaCsv() {
  const { totalPotaRu, matchedCount, unmatchedCount, parks } = getUnmatchedPotaParks();
  const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;

  const headers = [
    'POTA_REF',
    'POTA_NAME',
    'REGION',
    'WEBSITE',
    'GRID',
    'LAT',
    'LON',
    'ACTIVATIONS',
    'QSOS',
    'CANDIDATE_OOPT_NID',
    'CANDIDATE_OOPT_TITLE',
    'CANDIDATE_OOPT_CAT',
    'CANDIDATE_OOPT_SIG',
    'CANDIDATE_MATCH_REASON'
  ];

  const lines = [headers.join(';')];

  for (const p of parks) {
    const c = p.candidate || {};
    lines.push([
      escapeCsv(p.reference),
      escapeCsv(p.name),
      escapeCsv(p.region),
      escapeCsv(p.website),
      escapeCsv(p.grid),
      escapeCsv(p.lat),
      escapeCsv(p.lon),
      escapeCsv(p.activations),
      escapeCsv(p.qsos),
      escapeCsv(c.nid || ''),
      escapeCsv(c.title || ''),
      escapeCsv(c.category || ''),
      escapeCsv(c.sig || ''),
      escapeCsv(c.reason || '')
    ].join(';'));
  }

  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Marks OOPT records as submitted to POTA committee (Queue status)
 * @param {number|number[]} nids 
 * @param {string} submittedBy 
 * @returns {{ updated: number, nids: number[] }}
 */
export function markOoptAsSubmitted(nids, submittedBy = 'Manu R2BBX') {
  if (!nids) return { updated: 0, nids: [] };
  const rawList = Array.isArray(nids) ? nids : [nids];
  const nidList = rawList.map(n => parseInt(n, 10)).filter(n => !isNaN(n) && n > 0);
  if (nidList.length === 0) return { updated: 0, nids: [] };

  const now = new Date().toISOString();
  const placeholders = nidList.map(() => '?').join(',');
  const stmt = db.prepare(`
    UPDATE oopt_registry
    SET pota_status = 'submitted', pota_submitted_at = ?, pota_submitted_by = ?
    WHERE nid IN (${placeholders}) AND pota_ref IS NULL
  `);
  const result = stmt.run(now, submittedBy, ...nidList);
  invalidateStatsCache();
  return { updated: result.changes, nids: nidList };
}

/**
 * Removes OOPT records from submission queue (returns them to candidates)
 * @param {number|number[]} nids 
 * @returns {{ updated: number, nids: number[] }}
 */
export function unmarkOoptAsSubmitted(nids) {
  if (!nids) return { updated: 0, nids: [] };
  const rawList = Array.isArray(nids) ? nids : [nids];
  const nidList = rawList.map(n => parseInt(n, 10)).filter(n => !isNaN(n) && n > 0);
  if (nidList.length === 0) return { updated: 0, nids: [] };

  const placeholders = nidList.map(() => '?').join(',');
  const stmt = db.prepare(`
    UPDATE oopt_registry
    SET pota_status = NULL, pota_submitted_at = NULL, pota_submitted_by = NULL
    WHERE nid IN (${placeholders})
  `);
  const result = stmt.run(...nidList);
  invalidateStatsCache();
  return { updated: result.changes, nids: nidList };
}

/**
 * Bulk resets OOPT records from submission queue ('submitted') back to candidates (NULL)
 * @param {Object} options - { region?: string, all?: boolean }
 * @returns {{ updated: number }}
 */
export function resetOoptQueue(options = {}) {
  let sql = "UPDATE oopt_registry SET pota_status = NULL, pota_submitted_at = NULL, pota_submitted_by = NULL WHERE pota_status = 'submitted'";
  const params = [];
  if (options.region && !options.all) {
    const regCond = getRegionSqlCondition(options.region);
    if (regCond) {
      sql += ` AND ${regCond.sql}`;
      params.push(...regCond.params);
    }
  }
  const result = db.prepare(sql).run(...params);
  invalidateStatsCache();
  return { updated: result.changes };
}

/**
 * Updates direct URL / passport website for an OOPT record (stored in rusoir_url)
 * @param {number|string} nid
 * @param {string} url
 * @returns {{ success: boolean, nid: number, url: string }}
 */
export function updateOoptUrl(nid, url) {
  const nidNum = parseInt(nid, 10);
  if (!nidNum) throw new Error('Некорректный NID');
  const cleanUrl = (url || '').trim();
  db.prepare("UPDATE oopt_registry SET rusoir_url = ?, updated_at = CURRENT_TIMESTAMP WHERE nid = ?").run(cleanUrl || null, nidNum);
  invalidateStatsCache();
  return { success: true, nid: nidNum, url: cleanUrl };
}

/**
 * Bulk updates OOPT passport URLs from a CSV file (e.g. edited by coordinator)
 * @param {string} csvContent
 * @returns {{ updated: number, totalRows: number }}
 */
export function importOoptUrlsFromCsv(csvContent) {
  if (!csvContent) return { updated: 0, totalRows: 0 };
  const lines = csvContent.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) return { updated: 0, totalRows: 0 };

  const header = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/"/g, ''));
  const nidIdx = header.indexOf('nid');
  let urlIdx = header.indexOf('new_passport_url');
  if (urlIdx === -1) urlIdx = header.indexOf('new_url');
  if (urlIdx === -1) urlIdx = header.indexOf('website');
  if (urlIdx === -1) urlIdx = header.indexOf('url');
  if (urlIdx === -1) urlIdx = header.indexOf('link');
  if (nidIdx === -1 || urlIdx === -1) {
    throw new Error('В CSV должны присутствовать колонки "nid" и "new_passport_url" (или "new_url")');
  }

  let updated = 0;
  const updateStmt = db.prepare("UPDATE oopt_registry SET rusoir_url = ?, updated_at = CURRENT_TIMESTAMP WHERE nid = ?");

  db.transaction(() => {
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const cells = [];
      let inQuotes = false;
      let curr = '';
      for (let c = 0; c < line.length; c++) {
        const char = line[c];
        if (char === '"') {
          if (inQuotes && line[c + 1] === '"') {
            curr += '"';
            c++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (char === ',' && !inQuotes) {
          cells.push(curr.trim());
          curr = '';
        } else {
          curr += char;
        }
      }
      cells.push(curr.trim());

      const nid = parseInt(cells[nidIdx], 10);
      const url = (cells[urlIdx] || '').trim().replace(/^"|"$/g, '');
      if (nid && url && url.startsWith('http') && !url.includes('карта.оцзк')) {
        updateStmt.run(url, nid);
        updated++;
      }
    }
  })();

  invalidateStatsCache();
  return { updated, totalRows: lines.length - 1 };
}

/**
 * Generates official POTA El Jefe bulk import CSV for candidate OOPT parks
 * @param {Object} options - { limit: number|string, region: string, category: string, sig: string, markSubmitted: boolean, submittedBy: string, includeSubmitted: boolean }
 * @returns {string} CSV content
 */
export function exportElJefePotaCsv(options = {}) {
  const isAll = options.limit === 'all' || options.limit === 0 || options.limit === '0';
  const limit = isAll ? 5000 : Math.min(1000, Math.max(1, parseInt(options.limit, 10) || 50));
  const restricted = "ate NOT LIKE '%Крым%' AND ate NOT LIKE '%Севастополь%' AND ate NOT LIKE '%Донецк%' AND ate NOT LIKE '%Луганск%' AND ate NOT LIKE '%Запорож%' AND ate NOT LIKE '%Херсон%'";

  let sql = `
    SELECT nid, title, category, sig, sig_display, status, ate, rf_subjects, lat, lon, area, rusoir_url
    FROM oopt_registry
    WHERE pota_ref IS NULL 
      AND (is_duplicate = 0 OR is_duplicate IS NULL)
      ${options.includeSubmitted ? '' : "AND (pota_status IS NULL OR pota_status != 'submitted')"}
      AND lat IS NOT NULL AND lat != 0 
      AND lon IS NOT NULL AND lon != 0
      AND LOWER(status) = 'действующий' 
      AND ${restricted}
  `;
  const params = [];

  if (options.region) {
    const regCond = getRegionSqlCondition(options.region);
    if (regCond) {
      sql += ` AND ${regCond.sql}`;
      params.push(...regCond.params);
    }
  }
  if (options.category) {
    sql += ' AND category LIKE ?';
    params.push(`%${options.category}%`);
  }
  if (options.sig) {
    sql += ' AND sig = ?';
    params.push(options.sig);
  } else if (!options.includeLocal) {
    // Exclude 'local' (местного значения) from bulk El Jefe CSV exports per POTA rules
    sql += " AND (sig IS NULL OR sig != 'local')";
  }

  sql += ' ORDER BY CASE sig WHEN \'federal\' THEN 1 WHEN \'regional\' THEN 2 ELSE 3 END, area DESC LIMIT ?';
  params.push(limit);

  const rows = db.prepare(sql).all(...params);

  // If markSubmitted is requested, mark exported records in DB as submitted to queue
  if (options.markSubmitted && rows.length > 0) {
    const nids = rows.map(r => r.nid);
    markOoptAsSubmitted(nids, options.submittedBy || 'Manu R2BBX (El Jefe Export)');
  }

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '';
    const str = String(val).replace(/[\r\n]+/g, ' ').trim();
    if (str.includes(',') || str.includes('"') || str.includes(';') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'reference',
    'name',
    'parktype',
    'program',
    'locations',
    'latitude',
    'longitude',
    'website',
    'comments',
    'accessMethods',
    'activationMethods',
    'active'
  ];

  const lines = [headers.join(',')];

  for (const r of rows) {
    const p = parseSubmitterFields(r);
    let program = p.dxEntity || 'European Russia';
    program = program.replace(/\s*\(RU\)\s*$/, '').trim();

    const record = [
      '', // Blank for new park
      escapeCsv(p.name), // Russian name per official POTA guidelines!
      escapeCsv(p.statusEn || 'State Natural Reserve'),
      escapeCsv(program),
      escapeCsv(p.locationCode),
      p.lat,
      p.lon,
      escapeCsv(p.siteUrl || p.site),
      escapeCsv(p.clarification || (r.area ? `Площадь: ${Number(r.area).toLocaleString('ru-RU')} га` : '')),
      'Foot;Other',
      'Other;Pedestrian',
      '1'
    ];
    lines.push(record.join(','));
  }

  return lines.join('\n');
}

/**
 * Generates CSV export of OOPT records that currently have the fallback map landing link (https://карта.оцзк.рф/)
 * instead of a dedicated passport URL, to help coordinators find and update direct links.
 * Includes both active POTA parks, submitted in queue, and candidates.
 * @param {Object} options - { region?: string }
 * @returns {string} CSV content
 */
export function exportPlaceholderLinksCsv(options = {}) {
  let sql = `
    SELECT nid, title, category, sig, sig_display, status, ate, rf_subjects, lat, lon, area, rusoir_url, pota_ref, pota_name, pota_status, pota_submitted_at, pota_submitted_by
    FROM oopt_registry
    WHERE (nid > 66061 OR rusoir_url LIKE '%карта.оцзк%')
      AND (rusoir_url IS NULL OR rusoir_url = '' OR rusoir_url LIKE '%карта.оцзк%')
  `;
  const params = [];
  if (options.region) {
    const regCond = getRegionSqlCondition(options.region);
    if (regCond) {
      sql += ` AND ${regCond.sql}`;
      params.push(...regCond.params);
    }
  }

  sql += `
    ORDER BY 
      CASE WHEN pota_ref IS NOT NULL THEN 1 WHEN pota_status = 'submitted' THEN 2 ELSE 3 END,
      ate ASC,
      title ASC
  `;

  const rows = db.prepare(sql).all(...params);

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '';
    const str = String(val).replace(/[\r\n]+/g, ' ').trim();
    if (str.includes(',') || str.includes('"') || str.includes(';') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'nid',
    'pota_ref',
    'pota_name',
    'title',
    'name_en',
    'category',
    'sig_display',
    'region',
    'dx_entity',
    'location_code',
    'system_status',
    'latitude',
    'longitude',
    'area_ha',
    'current_url',
    'yandex_search_url',
    'new_passport_url'
  ];

  const lines = [headers.join(',')];

  for (const r of rows) {
    const p = parseSubmitterFields(r);
    let systemStatus = 'Свободный кандидат';
    if (r.pota_ref) {
      systemStatus = `Активен в POTA (${r.pota_ref})`;
    } else if (r.pota_status === 'submitted') {
      systemStatus = `В очереди подачи (${r.pota_submitted_by || 'Заявлен'})`;
    }

    const searchQuery = `${r.title} ${r.ate || ''} ООПТ`;
    const yandexUrl = `https://yandex.ru/search/?text=${encodeURIComponent(searchQuery)}`;

    const record = [
      r.nid,
      escapeCsv(r.pota_ref || ''),
      escapeCsv(r.pota_name || ''),
      escapeCsv(r.title || ''),
      escapeCsv(p.nameEn || ''),
      escapeCsv(r.category || ''),
      escapeCsv(r.sig_display || (r.sig === 'federal' ? 'Федеральное' : 'Региональное')),
      escapeCsv(p.region || r.ate || ''),
      escapeCsv(p.dxEntity || ''),
      escapeCsv(p.locationCode || ''),
      escapeCsv(systemStatus),
      p.lat,
      p.lon,
      r.area ? Number(r.area) : '',
      'https://карта.оцзк.рф/',
      escapeCsv(yandexUrl),
      '' // new_passport_url empty for filling
    ];
    lines.push(record.join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}
