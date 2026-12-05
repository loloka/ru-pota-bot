import axios from 'axios';
import db from '../db/database.js';
import { extractRdaCode, VALID_RDA_PREFIXES } from './clusterWorker.js';
import { getRussianPotaParks } from './oopt/shared.js';
import { NEW_RDA_DISTRICTS } from '../webapp/src/data/newRdaDistricts.js';
import { NEW_REGIONS_BORDERS } from '../webapp/src/data/newRegionsBorders.js';

const RDA_CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const R1CF_WFS_BASE = 'https://map.r1cf.ru/geoserver/cite/ows';

function pointInRing(lon, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = ((yi > lat) !== (yj > lat)) &&
      (lon < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon, lat, rings) {
  if (!Array.isArray(rings) || rings.length === 0) return false;
  if (!pointInRing(lon, lat, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (pointInRing(lon, lat, rings[i])) return false;
  }
  return true;
}

function pointInGeometry(lon, lat, geometry) {
  if (!geometry || !geometry.type || !geometry.coordinates) return false;
  if (geometry.type === 'Polygon') {
    return pointInPolygon(lon, lat, geometry.coordinates);
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((poly) => pointInPolygon(lon, lat, poly));
  }
  return false;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function resolveFromNewRegions(lat, lon) {
  const features = NEW_REGIONS_BORDERS?.features;
  if (!Array.isArray(features) || features.length === 0) return null;

  let matchedRegionCode = null;
  for (const feat of features) {
    if (pointInGeometry(lon, lat, feat.geometry)) {
      matchedRegionCode = feat.properties?.code || null;
      break;
    }
  }
  if (!matchedRegionCode) return null;

  const prefix = `${matchedRegionCode}-`;
  let nearest = null;
  let minDist = Infinity;
  for (const dist of NEW_RDA_DISTRICTS) {
    if (!dist.code || !dist.code.startsWith(prefix)) continue;
    const d = haversineKm(lat, lon, dist.lat, dist.lon);
    if (d < minDist) {
      minDist = d;
      nearest = dist;
    }
  }
  if (!nearest) return null;
  return {
    code: nearest.code,
    name: nearest.name || '',
    source: 'new_regions',
  };
}

export function getCachedRda(cacheKeys = []) {
  const now = Date.now();
  const stmt = db.prepare('SELECT rda_code, rda_name, source, updated_at FROM park_rda_cache WHERE cache_key = ?');
  for (const key of cacheKeys) {
    if (!key) continue;
    try {
      const row = stmt.get(key);
      if (row && row.rda_code && (now - Number(row.updated_at || 0)) < RDA_CACHE_TTL_MS) {
        return {
          code: row.rda_code,
          name: row.rda_name || '',
        };
      }
    } catch (_) {}
  }
  return null;
}

export function setCachedRda(cacheKeys, rdaCode, rdaName = '', source = 'r1cf_wfs') {
  if (!rdaCode) return;
  const keys = Array.isArray(cacheKeys) ? cacheKeys : [cacheKeys];
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO park_rda_cache (cache_key, rda_code, rda_name, source, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      rda_code = excluded.rda_code,
      rda_name = excluded.rda_name,
      source = excluded.source,
      updated_at = excluded.updated_at
  `);
  for (const key of keys) {
    if (!key) continue;
    try {
      stmt.run(key, rdaCode, rdaName || '', source, now);
    } catch (_) {}
  }
}

function normalizeRdaFeatureCode(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim().toUpperCase();
  const direct = trimmed.match(/^([A-Z]{2})-(\d{2})$/);
  if (direct && VALID_RDA_PREFIXES.has(direct[1])) {
    return `${direct[1]}-${direct[2]}`;
  }
  return extractRdaCode(trimmed, true);
}

/**
 * Resolves RDA district code and name by geographic coordinates.
 * Checks SQLite cache -> local New Regions GeoJSON -> R1CF GeoServer WFS.
 */
export async function resolveRdaByCoords(lat, lon, { potaRef = null, ooptNid = null, skipNetwork = false } = {}) {
  const numLat = Number(lat);
  const numLon = Number(lon);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) return null;

  const refKey = potaRef ? `ref:${String(potaRef).trim().toUpperCase()}` : null;
  const ooptKey = Number.isInteger(Number(ooptNid)) && Number(ooptNid) > 0 ? `oopt:${Number(ooptNid)}` : null;
  const coordKey = `coord:${numLat.toFixed(3)},${numLon.toFixed(3)}`;
  const cacheKeys = [refKey, ooptKey, coordKey].filter(Boolean);

  // 1. Local SQLite cache
  const cached = getCachedRda(cacheKeys);
  if (cached) return cached;

  // 2. Local New Regions (DO, LU, ZP, HE)
  const newRegionMatch = resolveFromNewRegions(numLat, numLon);
  if (newRegionMatch) {
    setCachedRda(cacheKeys, newRegionMatch.code, newRegionMatch.name, newRegionMatch.source);
    return { code: newRegionMatch.code, name: newRegionMatch.name };
  }

  if (skipNetwork) return null;

  // 3. R1CF GeoServer WFS spatial query
  try {
    const cql = `INTERSECTS(geom, POINT(${numLon} ${numLat}))`;
    const url =
      `${R1CF_WFS_BASE}?service=WFS&version=1.0.0&request=GetFeature` +
      `&typeName=cite:RDA_2025X&maxFeatures=3&propertyName=rda,name,name_en` +
      `&outputFormat=application/json&CQL_FILTER=${encodeURIComponent(cql)}`;

    const res = await axios.get(url, {
      timeout: 6000,
      proxy: false,
      headers: {
        'User-Agent': 'RU-POTA-Bot/1.18.11 (Telegram Bot; Node.js)',
      },
    });

    const features = Array.isArray(res.data?.features) ? res.data.features : [];
    if (features.length === 0) return null;

    const codes = [];
    const names = [];
    for (const f of features) {
      const code = normalizeRdaFeatureCode(f?.properties?.rda);
      if (code && !codes.includes(code)) {
        codes.push(code);
      }
      const name = String(f?.properties?.name || f?.properties?.name_en || '').trim();
      if (name && !names.includes(name)) {
        names.push(name);
      }
    }

    if (codes.length === 0) return null;

    const rdaCode = codes.join('/');
    const rdaName = names.join(' / ');
    setCachedRda(cacheKeys, rdaCode, rdaName, 'r1cf_wfs');
    return { code: rdaCode, name: rdaName };
  } catch (err) {
    console.warn(`[RDA Service] WFS lookup failed (${numLat.toFixed(4)}, ${numLon.toFixed(4)}):`, err.message);
    return null;
  }
}

/**
 * Resolves RDA for a park by POTA ref, OOPT nid, and/or coordinates.
 * Automatically fills missing coordinates from oopt_registry or Russian POTA dataset.
 */
export async function resolveRdaForPark({ potaRef = null, ooptNid = null, lat = null, lon = null, skipNetwork = false } = {}) {
  const normalizedRef = potaRef ? String(potaRef).trim().toUpperCase() : null;
  const normalizedNid = Number.isInteger(Number(ooptNid)) && Number(ooptNid) > 0 ? Number(ooptNid) : null;

  // Fast cache check by ref / ooptNid before looking up coordinates
  const directKeys = [
    normalizedRef ? `ref:${normalizedRef}` : null,
    normalizedNid ? `oopt:${normalizedNid}` : null,
  ].filter(Boolean);
  if (directKeys.length > 0) {
    const cached = getCachedRda(directKeys);
    if (cached) return cached;
  }

  let resolvedLat = Number(lat);
  let resolvedLon = Number(lon);
  let resolvedNid = normalizedNid;

  if (!Number.isFinite(resolvedLat) || !Number.isFinite(resolvedLon)) {
    try {
      let row = null;
      if (normalizedNid) {
        row = db.prepare('SELECT nid, lat, lon FROM oopt_registry WHERE nid = ?').get(normalizedNid);
      } else if (normalizedRef) {
        row = db.prepare('SELECT nid, lat, lon FROM oopt_registry WHERE UPPER(pota_ref) = ?').get(normalizedRef);
      }
      if (row && Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lon))) {
        resolvedLat = Number(row.lat);
        resolvedLon = Number(row.lon);
        if (!resolvedNid && row.nid) resolvedNid = row.nid;
      }
    } catch (_) {}
  }

  if ((!Number.isFinite(resolvedLat) || !Number.isFinite(resolvedLon)) && normalizedRef) {
    try {
      const parks = getRussianPotaParks();
      const found = parks.find((p) => String(p.reference || '').toUpperCase() === normalizedRef);
      if (found && Number.isFinite(Number(found.lat)) && Number.isFinite(Number(found.lon))) {
        resolvedLat = Number(found.lat);
        resolvedLon = Number(found.lon);
      }
    } catch (_) {}
  }

  if (!Number.isFinite(resolvedLat) || !Number.isFinite(resolvedLon)) {
    return null;
  }

  return resolveRdaByCoords(resolvedLat, resolvedLon, {
    potaRef: normalizedRef,
    ooptNid: resolvedNid,
    skipNetwork,
  });
}
