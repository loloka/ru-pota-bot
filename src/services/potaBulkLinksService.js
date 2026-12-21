import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCATIONS_PATH = path.resolve(__dirname, '../data/pota_locations.json');

export const RUPOTA_PARK_BASE_URL = 'https://rupota.ru/park/';

let locationNamesCache = null;

function loadLocationNames() {
  if (locationNamesCache) return locationNamesCache;
  const map = new Map();
  try {
    const list = JSON.parse(fs.readFileSync(LOCATIONS_PATH, 'utf8'));
    if (Array.isArray(list)) {
      for (const loc of list) {
        if (loc?.locationDesc) {
          map.set(String(loc.locationDesc).toUpperCase(), loc.locationName || loc.locationDesc);
        }
      }
    }
  } catch (err) {
    console.warn('[PotaBulkLinks] Could not load pota_locations.json:', err.message);
  }
  locationNamesCache = map;
  return map;
}

export function cleanReference(rawRef) {
  const ref = String(rawRef ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{1,4}-\d{4,5}$/.test(ref) ? ref : '';
}

export function buildRupotaParkUrl(ref) {
  const clean = cleanReference(ref);
  return clean ? `${RUPOTA_PARK_BASE_URL}${clean}` : '';
}

export function isNextgisUrl(rawUrl) {
  const value = String(rawUrl ?? '').trim().toLowerCase();
  return value.includes('nextgis.ru');
}

export function isRupotaParkUrl(rawUrl, ref = null) {
  const value = String(rawUrl ?? '').trim();
  try {
    const u = new URL(value);
    const host = u.hostname.toLowerCase();
    if (host !== 'rupota.ru' && host !== 'www.rupota.ru') return false;
    if (!/^\/park\//i.test(u.pathname)) return false;
    if (ref) {
      return u.pathname.toUpperCase() === `/PARK/${cleanReference(ref)}`;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns true when URL can be kept as a park's original/official website
 * (not empty, not NextGIS, not our own park page).
 */
export function isUsableOfficialWebsite(rawUrl, ref = null) {
  const value = String(rawUrl ?? '').trim();
  if (!value) return false;
  if (isNextgisUrl(value)) return false;
  if (isRupotaParkUrl(value, ref)) return false;
  try {
    const u = new URL(value);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

function splitLocations(rawLocations) {
  return String(rawLocations ?? '')
    .split(/[;,]/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

export function isRussianPotaRow(getValue) {
  const locations = splitLocations(getValue('locations'));
  return locations.some((loc) => loc.startsWith('RU-'));
}

/**
 * RFC 4180-compatible CSV parser (handles BOM, quoted cells, embedded commas/newlines, CRLF).
 */
export function parseCsv(text) {
  let src = String(text ?? '');
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }

  // Last cell / row (if file has no trailing newline)
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  // Drop trailing completely empty rows
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) {
    rows.pop();
  }

  if (rows.length === 0) {
    return { headers: [], rows: [], records: [] };
  }

  const headers = rows[0].map((h) => String(h ?? '').trim());
  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const raw = rows[r];
    if (raw.every((c) => String(c ?? '').trim() === '')) continue;
    const record = {};
    headers.forEach((h, idx) => {
      record[h] = raw[idx] ?? '';
    });
    records.push(record);
  }

  return { headers, rows: rows.slice(1), records };
}

function escapeCsvCell(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Serializes records back to El Jefe CSV (UTF-8 with BOM, CRLF, RFC 4180 quoting).
 */
export function serializeCsv(headers, records, { withBom = true } = {}) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const rec of records) {
    lines.push(headers.map((h) => escapeCsvCell(rec?.[h] ?? '')).join(','));
  }
  const body = lines.join('\r\n') + '\r\n';
  return withBom ? `\uFEFF${body}` : body;
}

function buildHeaderAccessor(headers) {
  const lookup = new Map();
  headers.forEach((h) => lookup.set(String(h).trim().toLowerCase(), h));
  return (name) => lookup.get(String(name).trim().toLowerCase()) || null;
}

function getRussianTitleByRef(ref) {
  const clean = cleanReference(ref);
  if (!clean) return null;
  try {
    const row = db.prepare(`
      SELECT title FROM oopt_registry
      WHERE UPPER(pota_ref) = ?
      ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC
      LIMIT 1
    `).get(clean);
    const title = String(row?.title || '').trim();
    return title || null;
  } catch {
    return null;
  }
}

function ensureHeaderMapping(headers, { requireName = false } = {}) {
  const getHeader = buildHeaderAccessor(headers);
  const required = ['reference', 'website', 'locations'];
  if (requireName) required.push('name');
  const missing = required.filter((name) => !getHeader(name));
  if (missing.length > 0) {
    const err = new Error(`В CSV не найдены обязательные колонки: ${missing.join(', ')}`);
    err.statusCode = 400;
    throw err;
  }
  return getHeader;
}

function summarizeRegions(records, getHeader) {
  const locNames = loadLocationNames();
  const locHeader = getHeader('locations');
  const webHeader = getHeader('website');
  const refHeader = getHeader('reference');
  const map = new Map();

  for (const rec of records) {
    const ref = cleanReference(rec[refHeader]);
    if (!ref) continue;
    const locations = splitLocations(rec[locHeader]);
    if (!locations.some((l) => l.startsWith('RU-'))) continue;
    const website = String(rec[webHeader] ?? '').trim();
    const target = buildRupotaParkUrl(ref);
    for (const loc of locations.filter((l) => l.startsWith('RU-'))) {
      if (!map.has(loc)) {
        map.set(loc, {
          code: loc,
          name: locNames.get(loc) || loc,
          total: 0,
          needsChange: 0,
          alreadyOnRupota: 0,
        });
      }
      const entry = map.get(loc);
      entry.total++;
      if (website === target || isRupotaParkUrl(website, ref)) {
        entry.alreadyOnRupota++;
      } else {
        entry.needsChange++;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Parses an El Jefe Park Bulk Management CSV and returns summary without touching the DB.
 */
export function analyzePotaBulkCsv(csvText) {
  const { headers, records } = parseCsv(csvText);
  if (headers.length === 0) {
    const err = new Error('CSV пустой или не распознан');
    err.statusCode = 400;
    throw err;
  }
  const getHeader = ensureHeaderMapping(headers);
  const refHeader = getHeader('reference');
  const nameHeader = getHeader('name');
  const webHeader = getHeader('website');
  const locHeader = getHeader('locations');

  const stats = {
    totalRows: records.length,
    ruRows: 0,
    nonRuRows: 0,
    newParksWithoutRef: 0,
    needsWebsiteChange: 0,
    alreadyOnRupota: 0,
    nextgisLinks: 0,
    officialWebsites: 0,
    emptyWebsites: 0,
    regionsCount: 0,
  };

  const preview = [];

  for (const rec of records) {
    const ref = cleanReference(rec[refHeader]);
    if (!ref) {
      stats.newParksWithoutRef++;
      continue;
    }
    if (!isRussianPotaRow((n) => rec[getHeader(n) || n])) {
      stats.nonRuRows++;
      continue;
    }
    stats.ruRows++;

    const website = String(rec[webHeader] ?? '').trim();
    const target = buildRupotaParkUrl(ref);
    if (isRupotaParkUrl(website, ref)) {
      stats.alreadyOnRupota++;
    } else {
      stats.needsWebsiteChange++;
      if (preview.length < 20) {
        preview.push({
          reference: ref,
          name: nameHeader ? String(rec[nameHeader] ?? '') : '',
          website,
          newWebsite: target,
          locations: String(rec[locHeader] ?? ''),
        });
      }
    }
    if (!website) stats.emptyWebsites++;
    else if (isNextgisUrl(website)) stats.nextgisLinks++;
    else if (isUsableOfficialWebsite(website, ref)) stats.officialWebsites++;
  }

  const regions = summarizeRegions(records, getHeader);
  stats.regionsCount = regions.length;

  return {
    headers,
    stats,
    regions,
    preview,
  };
}

function saveOfficialWebsiteSnapshot(potaRef, website) {
  const ref = cleanReference(potaRef);
  if (!ref || !isUsableOfficialWebsite(website, ref)) return false;
  db.prepare(`
    INSERT INTO pota_official_websites (pota_ref, official_website, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(pota_ref) DO UPDATE SET
      official_website = excluded.official_website,
      updated_at = CURRENT_TIMESTAMP
  `).run(ref, String(website).trim());
  return true;
}

/**
 * Builds an updated CSV for El Jefe bulk upload.
 * Only rows that actually change are included, preserving all other columns/values.
 *
 * options:
 *  - scope: 'region' | 'all'
 *  - region: location code (e.g. 'RU-ME') when scope === 'region'
 *  - renameRussian: also replace `name` with Russian OOPT title when matched
 */
export function generatePotaBulkCsv(csvText, options = {}) {
  const { scope = 'all', region = '', renameRussian = false } = options;
  const { headers, records } = parseCsv(csvText);
  if (headers.length === 0) {
    const err = new Error('CSV пустой или не распознан');
    err.statusCode = 400;
    throw err;
  }
  const getHeader = ensureHeaderMapping(headers, { requireName: renameRussian });
  const refHeader = getHeader('reference');
  const nameHeader = getHeader('name');
  const webHeader = getHeader('website');
  const locHeader = getHeader('locations');

  const selectedRegion = String(region || '').trim().toUpperCase();
  if (scope === 'region' && !selectedRegion) {
    const err = new Error('Выберите регион для тестовой выгрузки');
    err.statusCode = 400;
    throw err;
  }

  const stats = {
    totalRows: records.length,
    ruRows: 0,
    selectedRuRows: 0,
    changedRows: 0,
    websiteChanged: 0,
    renamed: 0,
    skippedUpToDate: 0,
    skippedNonRu: 0,
    skippedWithoutRef: 0,
    snapshotSaved: 0,
  };
  const preview = [];
  const changedRecords = [];

  const processRows = db.transaction(() => {
    for (const rec of records) {
      const ref = cleanReference(rec[refHeader]);
      if (!ref) {
        stats.skippedWithoutRef++;
        continue;
      }
      const locations = splitLocations(rec[locHeader]);
      if (!locations.some((l) => l.startsWith('RU-'))) {
        stats.skippedNonRu++;
        continue;
      }
      stats.ruRows++;

      if (scope === 'region' && !locations.includes(selectedRegion)) {
        continue;
      }
      stats.selectedRuRows++;

      const changed = { ...rec };
      const oldWebsite = String(rec[webHeader] ?? '').trim();
      const targetWebsite = buildRupotaParkUrl(ref);
      const oldName = nameHeader ? String(rec[nameHeader] ?? '') : '';
      const newName = renameRussian ? (getRussianTitleByRef(ref) || oldName) : oldName;

      let websiteChanged = false;
      if (oldWebsite !== targetWebsite) {
        changed[webHeader] = targetWebsite;
        websiteChanged = true;
        if (saveOfficialWebsiteSnapshot(ref, oldWebsite)) {
          stats.snapshotSaved++;
        }
      }

      let renamed = false;
      if (renameRussian && nameHeader && newName && newName !== oldName) {
        changed[nameHeader] = newName;
        renamed = true;
      }

      if (!websiteChanged && !renamed) {
        stats.skippedUpToDate++;
        continue;
      }

      changedRecords.push(changed);
      stats.changedRows++;
      if (websiteChanged) stats.websiteChanged++;
      if (renamed) stats.renamed++;

      if (preview.length < 50) {
        preview.push({
          reference: ref,
          name: oldName,
          newName,
          website: oldWebsite,
          newWebsite: targetWebsite,
          websiteChanged,
          renamed,
          locations: String(rec[locHeader] ?? ''),
        });
      }
    }
  });

  processRows();

  const csv = serializeCsv(headers, changedRecords, { withBom: true });
  const scopeTag = scope === 'region' ? selectedRegion.toLowerCase() : 'all-ru';
  const renameTag = renameRussian ? '-ru-names' : '';
  const filename = `eljefe-rupota-website-${scopeTag}${renameTag}.csv`;

  return {
    csv,
    filename,
    stats,
    preview,
  };
}

export function getOfficialWebsiteSnapshot(potaRef) {
  const ref = cleanReference(potaRef);
  if (!ref) return null;
  try {
    const row = db.prepare('SELECT official_website FROM pota_official_websites WHERE pota_ref = ?').get(ref);
    return row?.official_website || null;
  } catch {
    return null;
  }
}
