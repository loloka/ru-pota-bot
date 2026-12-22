#!/usr/bin/env node
/**
 * Read-only audit of RU POTA parks vs OOPT registry:
 *  - names: POTA name vs Russian OOPT title
 *  - coordinates: whether POTA point and our OOPT point lie inside official OOPT boundary
 *
 * Usage (run from repo root):
 *   node tools/audit_pota_names_coords.js [--out=/tmp/pota_audit.json] [--top=20]
 * Uses POTA API (via POTA_PROXY/TG_PROXY from .env) and local data/pota.db read-only.
 */
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import axios from 'axios';
import dotenv from 'dotenv';
import { SocksProxyAgent } from 'socks-proxy-agent';
import pkgHttpsProxyAgent from 'https-proxy-agent';

const HttpsProxyAgent = pkgHttpsProxyAgent.HttpsProxyAgent || pkgHttpsProxyAgent;
dotenv.config();

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)=(.*)$/);
  return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true];
}));
const TOP = Math.max(1, Number(args.top || 20));
const OUT = args.out ? String(args.out) : null;
const DB_PATH = path.resolve(process.env.POTA_DB_PATH || args.db || 'data/pota.db');

function buildPotaClient() {
  const cfg = { baseURL: process.env.POTA_API_BASE_URL || 'https://api.pota.app', timeout: 60000, headers: { 'User-Agent': 'RU-POTA-Audit/1.0 (Node.js)' } };
  const proxySetting = process.env.POTA_NO_PROXY !== 'true' && (process.env.POTA_PROXY || process.env.TG_PROXY);
  if (proxySetting) {
    let proxyUrl = proxySetting.trim().replace('://localhost:', '://127.0.0.1:').replace('@localhost:', '@127.0.0.1:');
    let agent;
    if (proxyUrl.startsWith('http://') || proxyUrl.startsWith('https://')) {
      agent = new HttpsProxyAgent(proxyUrl);
    } else {
      if (proxyUrl.startsWith('socks5://')) proxyUrl = 'socks5h://' + proxyUrl.substring(9);
      else if (proxyUrl.startsWith('socks://')) proxyUrl = 'socks5h://' + proxyUrl.substring(8);
      agent = new SocksProxyAgent(proxyUrl);
    }
    cfg.httpAgent = agent;
    cfg.httpsAgent = agent;
  }
  return axios.create(cfg);
}

function extractPolygons(geom) {
  if (!geom || typeof geom !== 'object') return [];
  if (geom.type === 'Feature') return extractPolygons(geom.geometry);
  if (geom.type === 'FeatureCollection' && Array.isArray(geom.features)) return geom.features.flatMap(extractPolygons);
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0]) && geom.coordinates[0].length >= 3) return [geom.coordinates];
  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) return geom.coordinates.filter((poly) => Array.isArray(poly?.[0]) && poly[0].length >= 3);
  if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) return geom.geometries.flatMap(extractPolygons);
  return [];
}

function isPointInRing(lon, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = Number(ring[i]?.[0]); const yi = Number(ring[i]?.[1]);
    const xj = Number(ring[j]?.[0]); const yj = Number(ring[j]?.[1]);
    if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
    const intersects = ((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function isPointInPolygon(lat, lon, poly) {
  if (!Array.isArray(poly) || !poly.length) return false;
  if (!isPointInRing(lon, lat, poly[0])) return false;
  for (let h = 1; h < poly.length; h++) {
    if (isPointInRing(lon, lat, poly[h])) return false;
  }
  return true;
}

function isPointInGeometry(lat, lon, geom) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const polys = extractPolygons(geom);
  return polys.some((poly) => isPointInPolygon(lat, lon, poly));
}

function ringAreaAndCentroid(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return { area: 0, lat: NaN, lon: NaN };
  let twiceArea = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x0 = Number(ring[j]?.[0]); const y0 = Number(ring[j]?.[1]);
    const x1 = Number(ring[i]?.[0]); const y1 = Number(ring[i]?.[1]);
    if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
    const cross = x0 * y1 - x1 * y0;
    twiceArea += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  const absArea = Math.abs(twiceArea) / 2;
  if (absArea > 1e-12) return { area: absArea, lon: cx / (3 * twiceArea), lat: cy / (3 * twiceArea) };
  return { area: 0, lat: NaN, lon: NaN };
}

function polygonEffectiveArea(poly) {
  if (!Array.isArray(poly) || !poly.length) return 0;
  let area = ringAreaAndCentroid(poly[0]).area;
  for (let h = 1; h < poly.length; h++) area -= ringAreaAndCentroid(poly[h]).area;
  return Math.max(0, area);
}

function findGuaranteedInteriorPoint(poly) {
  if (!Array.isArray(poly) || !Array.isArray(poly[0]) || poly[0].length < 3) return null;
  const outer = poly[0];
  const ac = ringAreaAndCentroid(outer);
  if (Number.isFinite(ac.lat) && Number.isFinite(ac.lon) && isPointInPolygon(ac.lat, ac.lon, poly)) {
    return { lat: ac.lat, lon: ac.lon };
  }
  let minLat = Infinity, maxLat = -Infinity;
  for (const pt of outer) {
    const lat = Number(pt?.[1]);
    if (Number.isFinite(lat)) { if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat; }
  }
  if (Number.isFinite(minLat) && Number.isFinite(maxLat) && maxLat > minLat) {
    const fractions = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9, 0.42, 0.58, 0.27, 0.73, 0.05, 0.95];
    let bestPt = null, bestSpan = -1;
    for (const frac of fractions) {
      const y = minLat + (maxLat - minLat) * frac;
      const xs = [];
      for (const ring of poly) {
        if (!Array.isArray(ring) || ring.length < 3) continue;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const xi = Number(ring[i]?.[0]); const yi = Number(ring[i]?.[1]);
          const xj = Number(ring[j]?.[0]); const yj = Number(ring[j]?.[1]);
          if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
          if ((yi > y) !== (yj > y)) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const span = xs[k + 1] - xs[k];
        if (span <= bestSpan) continue;
        const midLon = (xs[k] + xs[k + 1]) / 2;
        if (isPointInPolygon(y, midLon, poly)) { bestSpan = span; bestPt = { lat: y, lon: midLon }; }
      }
    }
    if (bestPt) return bestPt;
  }
  for (const pt of outer) {
    const lon = Number(pt?.[0]); const lat = Number(pt?.[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon };
  }
  return null;
}

function representativePoint(geom) {
  const polygons = extractPolygons(geom);
  if (!polygons.length) return null;
  let best = polygons[0], bestArea = polygonEffectiveArea(best), bestPts = best[0].length;
  for (let i = 1; i < polygons.length; i++) {
    const area = polygonEffectiveArea(polygons[i]);
    const pts = polygons[i][0].length;
    if (area > bestArea || (area === bestArea && pts > bestPts)) { best = polygons[i]; bestArea = area; bestPts = pts; }
  }
  const pt = findGuaranteedInteriorPoint(best);
  if (!pt) return null;
  return { lat: Number(pt.lat.toFixed(5)), lon: Number(pt.lon.toFixed(5)) };
}

function mercatorToWgs84(x, y) {
  const lon = (Number(x) * 180) / 20037508.34;
  const latMeters = (Number(y) * 180) / 20037508.34;
  const lat = (180 / Math.PI) * (2 * Math.atan(Math.exp((latMeters * Math.PI) / 180)) - Math.PI / 2);
  return [lon, lat];
}

function convertCoords3857(coords) {
  if (!Array.isArray(coords)) return coords;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') return mercatorToWgs84(coords[0], coords[1]);
  return coords.map(convertCoords3857);
}

function normalizeGeometryToWgs84(geom) {
  if (!geom || typeof geom !== 'object') return null;
  if (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon') return geom;
  const polys = extractPolygons(geom);
  if (!polys.length) return geom;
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

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasCyrillic(s) { return /[А-Яа-яЁё]/.test(String(s || '')); }
function hasLatin(s) { return /[A-Za-z]/.test(String(s || '')); }

async function main() {
  const db = new Database(DB_PATH, { readonly: true });
  const client = buildPotaClient();
  console.log(`[Audit] DB: ${DB_PATH}`);
  console.log('[Audit] Fetching POTA RU park list...');
  const res = await client.get('/program/parks/RU');
  const potaParks = Array.isArray(res.data) ? res.data : [];
  const potaByRef = new Map(potaParks.map((p) => [String(p.reference || '').toUpperCase(), p]));
  console.log(`[Audit] POTA RU parks: ${potaParks.length}`);

  const rows = db.prepare(`
    SELECT nid, title, pota_ref, pota_name, lat, lon, rf_subjects, ate, is_duplicate
    FROM oopt_registry
    WHERE pota_ref IS NOT NULL
    ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC
  `).all();
  const matchedByRef = new Map();
  for (const r of rows) {
    const ref = String(r.pota_ref || '').trim().toUpperCase();
    if (!ref || r.is_duplicate) continue;
    if (!matchedByRef.has(ref)) matchedByRef.set(ref, r);
  }
  const matchedRows = [...matchedByRef.entries()];
  console.log(`[Audit] Matched unique OOPT records: ${matchedRows.length}`);

  const boundaryStmt = db.prepare('SELECT geometry FROM oopt_boundaries WHERE nid = ? AND has_boundary = 1 AND geometry IS NOT NULL');

  // ---------- Names ----------
  const nameStats = {
    matchedTotal: 0,
    matchedSameAsOoptTitle: 0,
    matchedDiffers: 0,
    matchedDiffersPotaNoCyrillic: 0,
    matchedDiffersPotaHasCyrillic: 0,
    missingInPotaList: 0,
    potaHasCyrillic: 0,
    potaHasLatin: 0,
    potaMixed: 0,
    potaOnlyTotal: 0,
    potaOnlyCyrillic: 0,
    potaOnlyLatin: 0,
    potaOnlyMixed: 0,
  };
  const nameMismatches = [];
  const potaOnlyLatinSamples = [];
  const potaOnlyCyrillicSamples = [];

  for (const p of potaParks) {
    const ref = String(p.reference || '').toUpperCase();
    const name = String(p.name || '').trim();
    const cyr = hasCyrillic(name);
    const lat = hasLatin(name);
    const row = matchedByRef.get(ref);
    if (row) {
      nameStats.matchedTotal++;
      if (cyr) nameStats.potaHasCyrillic++;
      if (lat) nameStats.potaHasLatin++;
      if (cyr && lat) nameStats.potaMixed++;
      const titleNorm = normName(row.title);
      const nameNorm = normName(name);
      const same = titleNorm && (nameNorm === titleNorm || nameNorm.startsWith(titleNorm + ' '));
      if (same) {
        nameStats.matchedSameAsOoptTitle++;
      } else {
        nameStats.matchedDiffers++;
        if (cyr) nameStats.matchedDiffersPotaHasCyrillic++;
        else nameStats.matchedDiffersPotaNoCyrillic++;
        nameMismatches.push({
          reference: ref,
          ooptTitle: row.title,
          potaName: name,
          region: row.rf_subjects || row.ate || '',
          potaCyrillic: cyr,
          potaLatin: lat,
        });
      }
    } else {
      nameStats.potaOnlyTotal++;
      if (cyr && lat) nameStats.potaOnlyMixed++;
      else if (cyr) nameStats.potaOnlyCyrillic++;
      else { nameStats.potaOnlyLatin++; if (potaOnlyLatinSamples.length < TOP) potaOnlyLatinSamples.push({ reference: ref, name, region: p.region || p.locationDesc || '' }); }
      if (cyr && potaOnlyCyrillicSamples.length < 5) potaOnlyCyrillicSamples.push({ reference: ref, name });
    }
  }

  const missingInPotaList = [];
  for (const [ref, row] of matchedRows) {
    if (!potaByRef.has(ref)) {
      missingInPotaList.push({ reference: ref, ooptTitle: row.title, region: row.rf_subjects || row.ate || '' });
    }
  }
  nameStats.missingInPotaList = missingInPotaList.length;

  const nameReport = {
    stats: nameStats,
    topMismatches: nameMismatches.slice(0, TOP),
    allMismatches: nameMismatches,
    missingInPotaList,
    potaOnlyLatinSamples,
    potaOnlyCyrillicSamples,
  };

  // ---------- Coordinates ----------
  const coordStats = {
    checkedWithBoundary: 0,
    pointGeometryBoundaries: 0,
    pointGeometryDistOver2km: 0,
    noBoundary: 0,
    invalidGeometry: 0,
    bothInside: 0,
    potaOutsideOursInside: 0,
    potaOutsideLt200m: 0,
    potaOutside200mTo1km: 0,
    potaOutside1kmTo5km: 0,
    potaOutsideOver5km: 0,
    potaInsideOursOutside: 0,
    bothOutside: 0,
    distOver500m: 0,
    distOver2km: 0,
    distOver10km: 0,
    maxDistanceKm: 0,
  };
  const potaOutsideAll = [];
  const oursOutsideAll = [];
  const bigDistanceSamples = [];
  const pointGeometrySamples = [];

  for (const [ref, row] of matchedRows) {
    const p = potaByRef.get(ref);
    if (!p) continue;
    const pLat = Number(p.latitude);
    const pLon = Number(p.longitude);
    const oLat = Number(row.lat);
    const oLon = Number(row.lon);
    if (![pLat, pLon, oLat, oLon].every(Number.isFinite)) continue;

    const distM = haversineM(pLat, pLon, oLat, oLon);
    const distKm = distM / 1000;
    if (distM > 500) coordStats.distOver500m++;
    if (distM > 2000) coordStats.distOver2km++;
    if (distM > 10000) coordStats.distOver10km++;
    if (distKm > coordStats.maxDistanceKm) coordStats.maxDistanceKm = distKm;
    if (distM > 2000 && bigDistanceSamples.length < TOP) {
      bigDistanceSamples.push({
        reference: ref, ooptTitle: row.title, potaName: p.name,
        oopt: [Number(oLat.toFixed(4)), Number(oLon.toFixed(4))],
        pota: [pLat, pLon], distanceKm: Number(distKm.toFixed(1)),
        region: row.rf_subjects || row.ate || '',
      });
    }

    const bRow = boundaryStmt.get(row.nid);
    if (!bRow?.geometry) {
      coordStats.noBoundary++;
      continue;
    }
    let geom;
    try { geom = JSON.parse(bRow.geometry); } catch (_) { coordStats.invalidGeometry++; continue; }
    geom = normalizeGeometryToWgs84(geom);
    if (!geom) { coordStats.invalidGeometry++; continue; }
    const polys = extractPolygons(geom);
    if (!polys.length && geom?.type === 'Point') {
      coordStats.pointGeometryBoundaries++;
      if (distM > 2000) {
        coordStats.pointGeometryDistOver2km++;
        if (pointGeometrySamples.length < TOP) {
          pointGeometrySamples.push({
            reference: ref, ooptTitle: row.title, potaName: p.name,
            oopt: [Number(oLat.toFixed(4)), Number(oLon.toFixed(4))],
            pota: [pLat, pLon],
            distanceKm: Number(distKm.toFixed(2)),
            region: row.rf_subjects || row.ate || '',
          });
        }
      }
      continue;
    }
    if (!polys.length) { coordStats.invalidGeometry++; continue; }
    coordStats.checkedWithBoundary++;

    const potaInside = isPointInGeometry(pLat, pLon, geom);
    const oursInside = isPointInGeometry(oLat, oLon, geom);
    if (potaInside && oursInside) coordStats.bothInside++;
    else if (!potaInside && oursInside) {
      coordStats.potaOutsideOursInside++;
      if (distKm < 0.2) coordStats.potaOutsideLt200m++;
      else if (distKm < 1) coordStats.potaOutside200mTo1km++;
      else if (distKm <= 5) coordStats.potaOutside1kmTo5km++;
      else coordStats.potaOutsideOver5km++;
      const suggested = representativePoint(geom);
      potaOutsideAll.push({
        reference: ref, ooptTitle: row.title, potaName: p.name,
        oopt: [Number(oLat.toFixed(4)), Number(oLon.toFixed(4))],
        pota: [pLat, pLon],
        suggested: suggested ? [Number(suggested.lat.toFixed(4)), Number(suggested.lon.toFixed(4))] : null,
        distanceFromOursKm: Number(distKm.toFixed(2)),
        region: row.rf_subjects || row.ate || '',
      });
    } else if (potaInside && !oursInside) {
      coordStats.potaInsideOursOutside++;
      const suggested = representativePoint(geom);
      oursOutsideAll.push({
        reference: ref, ooptTitle: row.title,
        oopt: [Number(oLat.toFixed(4)), Number(oLon.toFixed(4))],
        pota: [pLat, pLon],
        suggested: suggested ? [Number(suggested.lat.toFixed(4)), Number(suggested.lon.toFixed(4))] : null,
        distanceFromPotaKm: Number(distKm.toFixed(2)),
        region: row.rf_subjects || row.ate || '',
      });
    } else {
      coordStats.bothOutside++;
      if (distKm < 0.2) coordStats.potaOutsideLt200m++;
      else if (distKm < 1) coordStats.potaOutside200mTo1km++;
      else if (distKm <= 5) coordStats.potaOutside1kmTo5km++;
      else coordStats.potaOutsideOver5km++;
      const suggested = representativePoint(geom);
      potaOutsideAll.push({
        reference: ref, ooptTitle: row.title, potaName: p.name,
        oopt: [Number(oLat.toFixed(4)), Number(oLon.toFixed(4))],
        pota: [pLat, pLon],
        suggested: suggested ? [Number(suggested.lat.toFixed(4)), Number(suggested.lon.toFixed(4))] : null,
        distanceFromOursKm: Number(distKm.toFixed(2)),
        region: row.rf_subjects || row.ate || '',
        bothOutside: true,
      });
    }
  }

  potaOutsideAll.sort((a, b) => b.distanceFromOursKm - a.distanceFromOursKm);
  oursOutsideAll.sort((a, b) => b.distanceFromPotaKm - a.distanceFromPotaKm);
  bigDistanceSamples.sort((a, b) => b.distanceKm - a.distanceKm);
  const potaOutsideSamples = potaOutsideAll.slice(0, TOP);
  const oursOutsideSamples = oursOutsideAll.slice(0, TOP);

  const report = {
    generatedAt: new Date().toISOString(),
    dbPath: DB_PATH,
    potaParksTotal: potaParks.length,
    matchedUniqueOopt: matchedRows.length,
    names: nameReport,
    coordinates: {
      stats: coordStats,
      topPotaOutside: potaOutsideSamples,
      allPotaOutside: potaOutsideAll,
      topOursOutside: oursOutsideSamples,
      topBigDistances: bigDistanceSamples,
      topPointGeometryDistances: pointGeometrySamples,
    },
  };

  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[Audit] Full report saved: ${OUT}`);
  }

  console.log('\n=== NAMES ===');
  console.log(JSON.stringify(nameReport.stats, null, 2));
  console.log('Top name mismatches:', JSON.stringify(nameReport.topMismatches.slice(0, 10), null, 2));

  console.log('\n=== COORDINATES ===');
  console.log(JSON.stringify(coordStats, null, 2));
  console.log('Top POTA point outside boundary:', JSON.stringify(potaOutsideSamples.slice(0, 10), null, 2));
  console.log('Top our point outside boundary:', JSON.stringify(oursOutsideSamples.slice(0, 10), null, 2));
  console.log('Top big distances:', JSON.stringify(bigDistanceSamples.slice(0, 10), null, 2));

  db.close();
}

main().catch((err) => {
  console.error('[Audit] FAILED:', err.message);
  process.exit(1);
});
