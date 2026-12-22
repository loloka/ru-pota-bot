import db from '../db/database.js';
import {
  parseCsv,
  serializeCsv,
  buildZipArchive,
  cleanReference,
  MAX_PARKS_PER_ELJEFE_FILE,
} from './potaBulkLinksService.js';
import {
  isPointInGeometry,
  calculateGeometryCentroid,
} from './oopt/boundaries.js';

function splitLocations(raw) {
  return String(raw ?? '').split(/[;,]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function round4(v) {
  return Number(Number(v).toFixed(4));
}

function mercatorToWgs84(x, y) {
  const lon = (Number(x) * 180) / 20037508.34;
  const latMeters = (Number(y) * 180) / 20037508.34;
  const lat = (180 / Math.PI) * (2 * Math.atan(Math.exp((latMeters * Math.PI) / 180)) - Math.PI / 2);
  return [lon, lat];
}

function convertCoords3857(coords) {
  if (!Array.isArray(coords)) return coords;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return mercatorToWgs84(coords[0], coords[1]);
  }
  return coords.map(convertCoords3857);
}

function geometryBounds(geom) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  const visit = (coords) => {
    if (!Array.isArray(coords)) return;
    if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const lon = coords[0], lat = coords[1];
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      return;
    }
    for (const item of coords) visit(item);
  };
  if (geom && (geom.type === 'Polygon' || geom.type === 'MultiPolygon')) visit(geom.coordinates);
  return { minLon, maxLon, minLat, maxLat };
}

/**
 * Normalizes a GeoJSON geometry to WGS84 degrees; converts legacy EPSG:3857 meter geometries.
 * Returns null if the geometry cannot be converted to valid lon/lat degrees.
 */
function normalizeGeometryToWgs84(geom) {
  if (!geom || typeof geom !== 'object') return null;
  if (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon') return null;
  const b = geometryBounds(geom);
  if (![b.minLon, b.maxLon, b.minLat, b.maxLat].every(Number.isFinite)) return null;
  if (b.minLon >= -180 && b.maxLon <= 180 && b.minLat >= -90 && b.maxLat <= 90) return geom;
  const converted = { ...geom, coordinates: convertCoords3857(geom.coordinates) };
  const cb = geometryBounds(converted);
  if (![cb.minLon, cb.maxLon, cb.minLat, cb.maxLat].every(Number.isFinite)) return null;
  if (cb.minLon >= -180 && cb.maxLon <= 180 && cb.minLat >= -90 && cb.maxLat <= 90) return converted;
  return null;
}

function getHeaderAccessor(headers) {
  const map = new Map();
  headers.forEach((h) => map.set(String(h).trim().toLowerCase(), h));
  return (name) => map.get(String(name).trim().toLowerCase()) || null;
}

function thresholdTag(thresholdKm) {
  if (thresholdKm >= 5) return 'ge5km';
  if (thresholdKm >= 1) return 'ge1km';
  if (thresholdKm >= 0.2) return 'ge200m';
  return 'all';
}

function evaluateRows(csvText) {
  const { headers, records } = parseCsv(csvText);
  if (!headers.length) {
    const err = new Error('CSV пустой или не распознан');
    err.statusCode = 400;
    throw err;
  }
  const getHeader = getHeaderAccessor(headers);
  const refHeader = getHeader('reference');
  const latHeader = getHeader('latitude');
  const lonHeader = getHeader('longitude');
  const locHeader = getHeader('locations');
  const missing = [];
  if (!refHeader) missing.push('reference');
  if (!latHeader) missing.push('latitude');
  if (!lonHeader) missing.push('longitude');
  if (!locHeader) missing.push('locations');
  if (missing.length) {
    const err = new Error(`В CSV не найдены обязательные колонки: ${missing.join(', ')}`);
    err.statusCode = 400;
    throw err;
  }

  const ooptByRef = new Map();
  const ooptRows = db.prepare(`
    SELECT nid, title, pota_ref, lat, lon, rf_subjects, ate, is_duplicate
    FROM oopt_registry
    WHERE pota_ref IS NOT NULL
    ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC
  `).all();
  for (const r of ooptRows) {
    const ref = String(r.pota_ref || '').trim().toUpperCase();
    if (!ref || r.is_duplicate) continue;
    if (!ooptByRef.has(ref)) ooptByRef.set(ref, r);
  }
  const getBoundaryStmt = db.prepare(`
    SELECT geometry FROM oopt_boundaries
    WHERE nid = ? AND has_boundary = 1 AND geometry IS NOT NULL
    LIMIT 1
  `);

  const stats = {
    totalRows: records.length,
    ruRows: 0,
    skippedWithoutRef: 0,
    skippedNonRu: 0,
    invalidCoordinates: 0,
    matchedOopt: 0,
    skippedNoBoundary: 0,
    skippedPointGeometry: 0,
    skippedInvalidGeometry: 0,
    insideBoundary: 0,
    outsideBoundary: 0,
    buckets: {
      lt200m: 0,
      m200To1km: 0,
      km1To5km: 0,
      over5km: 0,
    },
  };
  const entries = [];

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

    const pLat = Number(rec[latHeader]);
    const pLon = Number(rec[lonHeader]);
    if (!Number.isFinite(pLat) || !Number.isFinite(pLon) || pLat === 0 || pLon === 0) {
      stats.invalidCoordinates++;
      continue;
    }
    const oopt = ooptByRef.get(ref);
    if (!oopt) continue;
    stats.matchedOopt++;

    const bRow = getBoundaryStmt.get(oopt.nid);
    if (!bRow?.geometry) {
      stats.skippedNoBoundary++;
      continue;
    }
    let geom = null;
    try {
      geom = JSON.parse(bRow.geometry);
    } catch (_) {
      geom = null;
    }
    if (!geom || geom.type === 'Point' || geom.type === 'MultiPoint') {
      stats.skippedPointGeometry++;
      continue;
    }
    geom = normalizeGeometryToWgs84(geom);
    if (!geom) {
      stats.skippedInvalidGeometry++;
      continue;
    }
    if (isPointInGeometry(pLat, pLon, geom)) {
      stats.insideBoundary++;
      continue;
    }

    stats.outsideBoundary++;
    const oLat = Number(oopt.lat);
    const oLon = Number(oopt.lon);
    let suggested = null;
    if (Number.isFinite(oLat) && Number.isFinite(oLon) && oLat !== 0 && oLon !== 0 && isPointInGeometry(oLat, oLon, geom)) {
      suggested = { lat: round4(oLat), lon: round4(oLon) };
    } else {
      const candidate = calculateGeometryCentroid(geom);
      if (candidate && Number.isFinite(candidate.lat) && Number.isFinite(candidate.lon) && isPointInGeometry(candidate.lat, candidate.lon, geom)) {
        suggested = { lat: round4(candidate.lat), lon: round4(candidate.lon) };
      }
    }
    if (!suggested) continue;
    const distanceKm = haversineM(pLat, pLon, suggested.lat, suggested.lon) / 1000;
    if (distanceKm < 0.2) stats.buckets.lt200m++;
    else if (distanceKm < 1) stats.buckets.m200To1km++;
    else if (distanceKm <= 5) stats.buckets.km1To5km++;
    else stats.buckets.over5km++;

    entries.push({
      record: rec,
      reference: ref,
      name: rec[getHeader('name')] || '',
      ooptNid: oopt.nid,
      ooptTitle: oopt.title,
      region: oopt.rf_subjects || oopt.ate || '',
      current: [pLat, pLon],
      suggested: [suggested.lat, suggested.lon],
      distanceKm: Number(distanceKm.toFixed(2)),
    });
  }

  entries.sort((a, b) => b.distanceKm - a.distanceKm);
  return { headers, records, getHeader, latHeader, lonHeader, stats, entries };
}

export function analyzePotaCoordsCsv(csvText) {
  const { stats, entries } = evaluateRows(csvText);
  return {
    stats,
    preview: entries.slice(0, 50).map((e) => ({
      reference: e.reference,
      ooptTitle: e.ooptTitle,
      name: e.name,
      currentLat: e.current[0],
      currentLon: e.current[1],
      suggestedLat: e.suggested[0],
      suggestedLon: e.suggested[1],
      distanceKm: e.distanceKm,
      region: e.region,
    })),
  };
}

export function generatePotaCoordsCsv(csvText, options = {}) {
  const thresholdKm = Math.max(0, Number(options.thresholdKm ?? 0.2) || 0);
  const { headers, getHeader, latHeader, lonHeader, stats, entries } = evaluateRows(csvText);

  const selected = entries.filter((e) => e.distanceKm + 1e-9 >= thresholdKm);
  const changedRecords = selected.map((e) => {
    const rec = { ...e.record };
    rec[latHeader] = Number(e.suggested[0]).toFixed(4);
    rec[lonHeader] = Number(e.suggested[1]).toFixed(4);
    return rec;
  });

  stats.selectedToFix = changedRecords.length;
  stats.thresholdKm = thresholdKm;
  stats.maxPerFile = MAX_PARKS_PER_ELJEFE_FILE;

  const baseName = `eljefe-pota-coords-${thresholdTag(thresholdKm)}`;
  const chunks = [];
  for (let i = 0; i < changedRecords.length; i += MAX_PARKS_PER_ELJEFE_FILE) {
    const records = changedRecords.slice(i, i + MAX_PARKS_PER_ELJEFE_FILE);
    chunks.push({
      records,
      csv: serializeCsv(headers, records, { withBom: true }),
    });
  }
  stats.chunksCount = chunks.length;

  const preview = selected.slice(0, 100).map((e) => ({
    reference: e.reference,
    ooptTitle: e.ooptTitle,
    name: e.name,
    currentLat: e.current[0],
    currentLon: e.current[1],
    suggestedLat: e.suggested[0],
    suggestedLon: e.suggested[1],
    distanceKm: e.distanceKm,
    region: e.region,
  }));

  if (chunks.length <= 1) {
    return {
      csv: chunks.length === 1 ? chunks[0].csv : serializeCsv(headers, [], { withBom: true }),
      filename: `${baseName}.csv`,
      stats,
      preview,
    };
  }

  const padWidth = Math.max(2, String(chunks.length).length);
  const chunkFiles = chunks.map((chunk, idx) => ({
    filename: `${baseName}-part${String(idx + 1).padStart(padWidth, '0')}.csv`,
    rows: chunk.records.length,
    csv: chunk.csv,
  }));
  const readme = [
    'Файлы исправления координат POTA (Park Bulk Management).',
    `Всего файлов: ${chunkFiles.length}, строк: ${changedRecords.length} (не более ${MAX_PARKS_PER_ELJEFE_FILE} парков в каждом файле).`,
    'Координаты заменены на проверенные точки внутри официальных границ ООПТ РФ (4 знака после запятой).',
    'Загружайте CSV-файлы в El Jefe по очереди: Upload CSV → проверьте список изменений → Submit CSV.',
    '',
  ].join('\r\n');
  const zip = buildZipArchive([
    ...chunkFiles.map((c) => ({ name: c.filename, data: c.csv })),
    { name: 'README.txt', data: readme },
  ]);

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
