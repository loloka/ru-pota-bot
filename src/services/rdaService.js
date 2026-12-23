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

function extractPolygons(geom) {
  if (!geom || typeof geom !== 'object') return [];
  if (geom.type === 'Feature') return extractPolygons(geom.geometry);
  if (geom.type === 'FeatureCollection' && Array.isArray(geom.features)) return geom.features.flatMap(extractPolygons);
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0]) && geom.coordinates[0].length >= 3) return [geom.coordinates];
  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) return geom.coordinates.filter((p) => Array.isArray(p?.[0]) && p[0].length >= 3);
  if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) return geom.geometries.flatMap(extractPolygons);
  return [];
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

function normalizeGeometryToWgs84(geom) {
  if (!geom || typeof geom !== 'object') return null;
  const polys = extractPolygons(geom);
  if (!polys.length) return null;
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const poly of polys) for (const ring of poly) for (const pt of ring) {
    const lon = Number(pt?.[0]); const lat = Number(pt?.[1]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
  }
  if (![minLon, maxLon, minLat, maxLat].every(Number.isFinite)) return null;
  if (minLon >= -180 && maxLon <= 180 && minLat >= -90 && maxLat <= 90) return geom;
  const converted = { ...geom, coordinates: convertCoords3857(geom.coordinates) };
  const cpolys = extractPolygons(converted);
  if (!cpolys.length) return null;
  let cMinLon = Infinity, cMaxLon = -Infinity, cMinLat = Infinity, cMaxLat = -Infinity;
  for (const poly of cpolys) for (const ring of poly) for (const pt of ring) {
    const lon = Number(pt?.[0]); const lat = Number(pt?.[1]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      if (lon < cMinLon) cMinLon = lon; if (lon > cMaxLon) cMaxLon = lon;
      if (lat < cMinLat) cMinLat = lat; if (lat > cMaxLat) cMaxLat = lat;
    }
  }
  if (![cMinLon, cMaxLon, cMinLat, cMaxLat].every(Number.isFinite)) return null;
  return (cMinLon >= -180 && cMaxLon <= 180 && cMinLat >= -90 && cMaxLat <= 90) ? converted : null;
}

function segmentIntersects(a, b, c, d) {
  const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const sgn = (v) => (v > 1e-12 ? 1 : v < -1e-12 ? -1 : 0);
  const o1 = sgn(orient(a, b, c));
  const o2 = sgn(orient(a, b, d));
  const o3 = sgn(orient(c, d, a));
  const o4 = sgn(orient(c, d, b));
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function polygonsIntersect(polys1, polys2) {
  for (const p1 of polys1) {
    for (const p2 of polys2) {
      const r1 = p1[0];
      const r2 = p2[0];
      if (!Array.isArray(r1) || !Array.isArray(r2)) continue;
      for (const pt of r1) {
        if (pointInPolygon(Number(pt?.[0]), Number(pt?.[1]), p2)) return true;
      }
      for (const pt of r2) {
        if (pointInPolygon(Number(pt?.[0]), Number(pt?.[1]), p1)) return true;
      }
      for (let i = 0; i + 1 < r1.length; i++) {
        const a = r1[i], b = r1[i + 1];
        if (!a || !b) continue;
        const minAx = Math.min(a[0], b[0]), maxAx = Math.max(a[0], b[0]);
        const minAy = Math.min(a[1], b[1]), maxAy = Math.max(a[1], b[1]);
        for (let j = 0; j + 1 < r2.length; j++) {
          const c = r2[j], d = r2[j + 1];
          if (!c || !d) continue;
          if (Math.max(c[0], d[0]) < minAx || Math.min(c[0], d[0]) > maxAx) continue;
          if (Math.max(c[1], d[1]) < minAy || Math.min(c[1], d[1]) > maxAy) continue;
          if (segmentIntersects(a, b, c, d)) return true;
        }
      }
    }
  }
  return false;
}

function geometryBbox(geom) {
  const polys = extractPolygons(geom);
  if (!polys.length) return null;
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const poly of polys) for (const ring of poly) for (const pt of ring) {
    const lon = Number(pt?.[0]); const lat = Number(pt?.[1]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
  }
  if (![minLon, maxLon, minLat, maxLat].every(Number.isFinite)) return null;
  return { minLon, maxLon, minLat, maxLat };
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
export async function resolveRdaByCoords(lat, lon, { potaRef = null, ooptNid = null, skipNetwork = false, geometry = null } = {}) {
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

  const collectDistricts = (features) => {
    const byCode = new Map();
    for (const f of features) {
      const code = normalizeRdaFeatureCode(f?.properties?.rda);
      if (!code) continue;
      const name = String(f?.properties?.name || f?.properties?.name_en || '').trim();
      if (!byCode.has(code) || (!byCode.get(code) && name)) byCode.set(code, name);
    }
    const sortedCodes = Array.from(byCode.keys()).sort();
    const rdaCode = sortedCodes.join('/');
    const rdaName = sortedCodes.map((code) => byCode.get(code)).filter(Boolean).join(' / ');
    return rdaCode ? { code: rdaCode, name: rdaName } : null;
  };

  // 3. R1CF GeoServer WFS spatial query.
  // For parks matched with an OOPT boundary polygon, find ALL RDA districts intersecting the polygon
  // (a park may span multiple districts, e.g. RU-0022 Losiny Ostrov: MA-01 + MO-01 and others).
  const parkGeom = geometry ? normalizeGeometryToWgs84(geometry) : null;
  const parkPolys = parkGeom ? extractPolygons(parkGeom) : [];
  const parkBbox = parkGeom ? geometryBbox(parkGeom) : null;

  try {
    if (parkPolys.length > 0 && parkBbox) {
      const cqlPoly = `BBOX(geom, ${parkBbox.minLon}, ${parkBbox.minLat}, ${parkBbox.maxLon}, ${parkBbox.maxLat})`;
      const urlPoly =
        `${R1CF_WFS_BASE}?service=WFS&version=1.0.0&request=GetFeature` +
        `&typeName=cite:RDA_2025X&maxFeatures=100&outputFormat=application/json` +
        `&CQL_FILTER=${encodeURIComponent(cqlPoly)}`;
      const resPoly = await axios.get(urlPoly, {
        timeout: 8000,
        proxy: false,
        headers: { 'User-Agent': 'RU-POTA-Bot/1.18.28 (Telegram Bot; Node.js)' },
      });
      const candidates = Array.isArray(resPoly.data?.features) ? resPoly.data.features : [];
      const intersecting = candidates.filter((f) => {
        const dPolys = extractPolygons(f?.geometry);
        if (!dPolys.length) return false;
        return polygonsIntersect(parkPolys, dPolys);
      });
      const district = collectDistricts(intersecting);
      if (district) {
        setCachedRda(cacheKeys, district.code, district.name, 'r1cf_wfs');
        return district;
      }
    }

    // Fallback / no polygon: single-point lookup
    const cql = `INTERSECTS(geom, POINT(${numLon} ${numLat}))`;
    const url =
      `${R1CF_WFS_BASE}?service=WFS&version=1.0.0&request=GetFeature` +
      `&typeName=cite:RDA_2025X&maxFeatures=10&propertyName=rda,name,name_en` +
      `&outputFormat=application/json&CQL_FILTER=${encodeURIComponent(cql)}`;

    const res = await axios.get(url, {
      timeout: 6000,
      proxy: false,
      headers: {
        'User-Agent': 'RU-POTA-Bot/1.18.28 (Telegram Bot; Node.js)',
      },
    });

    const features = Array.isArray(res.data?.features) ? res.data.features : [];
    const district = collectDistricts(features);
    if (!district) return null;

    setCachedRda(cacheKeys, district.code, district.name, 'r1cf_wfs');
    return district;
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

  // Always try to find the linked OOPT record (even when POTA coordinates were passed):
  // we need its NID to load the official boundary polygon for multi-district RDA resolution.
  let ooptRow = null;
  try {
    if (resolvedNid) {
      ooptRow = db.prepare('SELECT nid, lat, lon FROM oopt_registry WHERE nid = ?').get(resolvedNid);
    } else if (normalizedRef) {
      ooptRow = db.prepare(`
        SELECT nid, lat, lon FROM oopt_registry
        WHERE UPPER(pota_ref) = ?
        ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC
        LIMIT 1
      `).get(normalizedRef);
      if (ooptRow?.nid) resolvedNid = Number(ooptRow.nid);
    }
  } catch (_) {}

  if ((!Number.isFinite(resolvedLat) || !Number.isFinite(resolvedLon)) && ooptRow) {
    if (Number.isFinite(Number(ooptRow.lat)) && Number.isFinite(Number(ooptRow.lon))) {
      resolvedLat = Number(ooptRow.lat);
      resolvedLon = Number(ooptRow.lon);
    }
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

  let boundaryGeometry = null;
  if (resolvedNid) {
    try {
      const bRow = db.prepare(`
        SELECT geometry FROM oopt_boundaries
        WHERE nid = ? AND has_boundary = 1 AND geometry IS NOT NULL
        LIMIT 1
      `).get(resolvedNid);
      if (bRow?.geometry) {
        boundaryGeometry = JSON.parse(bRow.geometry);
      }
    } catch (_) {}
  }

  return resolveRdaByCoords(resolvedLat, resolvedLon, {
    potaRef: normalizedRef,
    ooptNid: resolvedNid,
    skipNetwork,
    geometry: boundaryGeometry,
  });
}
