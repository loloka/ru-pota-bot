import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import db from '../db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCATIONS_PATH = path.resolve(__dirname, '../data/pota_locations.json');

export const RUPOTA_PARK_BASE_URL = 'https://rupota.ru/park/';
export const MAX_PARKS_PER_ELJEFE_FILE = 1000;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Minimal ZIP archive builder (deflate, UTF-8 names) for packaging multiple El Jefe CSV chunks.
 */
export function buildZipArchive(entries = []) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = String(entry.name || 'file.txt');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const nameBuf = Buffer.from(name, 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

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

  const baseName = `eljefe-rupota-website-${scope === 'region' ? selectedRegion.toLowerCase() : 'all-ru'}${renameRussian ? '-ru-names' : ''}`;
  const chunkSize = MAX_PARKS_PER_ELJEFE_FILE;
  const chunks = [];
  for (let i = 0; i < changedRecords.length; i += chunkSize) {
    const records = changedRecords.slice(i, i + chunkSize);
    chunks.push({
      records,
      csv: serializeCsv(headers, records, { withBom: true }),
    });
  }

  stats.maxPerFile = chunkSize;
  stats.chunksCount = chunks.length;

  if (chunks.length <= 1) {
    const csv = chunks.length === 1 ? chunks[0].csv : serializeCsv(headers, [], { withBom: true });
    return {
      csv,
      filename: `${baseName}.csv`,
      stats,
      preview,
    };
  }

  // El Jefe accepts at most 1000 parks per CSV file. Package chunks into a single ZIP archive.
  const padWidth = Math.max(2, String(chunks.length).length);
  const chunkFiles = chunks.map((chunk, idx) => ({
    filename: `${baseName}-part${String(idx + 1).padStart(padWidth, '0')}.csv`,
    rows: chunk.records.length,
    csv: chunk.csv,
  }));
  const readme = [
    'Файлы для загрузки в POTA El Jefe (Park Bulk Management).',
    `Всего файлов: ${chunkFiles.length}, строк: ${changedRecords.length} (не более ${chunkSize} парков в каждом файле).`,
    'Загружайте CSV-файлы по очереди: Upload CSV → проверьте список изменений → Submit CSV.',
    'Каждый файл содержит только свою часть парков, поэтому порядок загрузки не важен.',
    '',
  ].join('\r\n');
  const zipEntries = [
    ...chunkFiles.map((c) => ({ name: c.filename, data: c.csv })),
    { name: 'README.txt', data: readme },
  ];
  const zip = buildZipArchive(zipEntries);

  return {
    csv: '',
    filename: `${baseName}.zip`,
    zipBase64: zip.toString('base64'),
    chunksCount: chunkFiles.length,
    chunkFiles: chunkFiles.map((c) => ({ filename: c.filename, rows: c.rows })),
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
