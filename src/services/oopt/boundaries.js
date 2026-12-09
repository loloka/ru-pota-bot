import axios from 'axios';
import db from '../../db/database.js';
import {
  OOPT_BASE_URL,
  BOT_USER_AGENT,
  getRussianPotaParks,
  getDistanceKm,
  getOoptChangeHistory,
  getRegionSqlCondition,
} from './shared.js';

let minprirodaSession = {
  csrfToken: null,
  cookie: null,
  expiresAt: 0
};

async function getMinprirodaSession() {
  const now = Date.now();
  if (minprirodaSession.csrfToken && minprirodaSession.cookie && minprirodaSession.expiresAt > now) {
    return minprirodaSession;
  }

  const res = await axios.get(OOPT_BASE_URL + '/', {
    timeout: 10000,
    headers: {
      'User-Agent': BOT_USER_AGENT
    }
  });

  const cookies = res.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ') || '';
  const m = res.data.match(/name="csrf-token" content="([^"]+)"/);
  const csrfToken = m ? m[1] : '';

  minprirodaSession = {
    csrfToken,
    cookie: cookies,
    expiresAt: now + 3600000
  };

  return minprirodaSession;
}

/**
 * Extracts polygons ([outerRing, ...holeRings]) from a GeoJSON geometry/feature.
 */
function extractPolygons(geom) {
  if (!geom || typeof geom !== 'object') return [];
  if (geom.type === 'Feature') return extractPolygons(geom.geometry);
  if (geom.type === 'FeatureCollection' && Array.isArray(geom.features)) {
    return geom.features.flatMap(extractPolygons);
  }
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0]) && geom.coordinates[0].length >= 3) {
    return [geom.coordinates];
  }
  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
    return geom.coordinates.filter(poly => Array.isArray(poly?.[0]) && poly[0].length >= 3);
  }
  if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) {
    return geom.geometries.flatMap(extractPolygons);
  }
  return [];
}

/**
 * Ray-casting point-in-ring test for WGS84 coordinates (lon=x, lat=y).
 */
function isPointInRing(lon, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = Number(ring[i]?.[0]);
    const yi = Number(ring[i]?.[1]);
    const xj = Number(ring[j]?.[0]);
    const yj = Number(ring[j]?.[1]);
    if (!Number.isFinite(xi) || !Number.isFinite(yi) || !Number.isFinite(xj) || !Number.isFinite(yj)) continue;
    const intersects = ((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Checks whether (lat, lon) lies strictly inside a polygon (inside outer ring and outside any holes).
 */
function isPointInPolygon(lat, lon, poly) {
  if (!Array.isArray(poly) || !poly.length) return false;
  if (!isPointInRing(lon, lat, poly[0])) return false;
  for (let h = 1; h < poly.length; h++) {
    if (isPointInRing(lon, lat, poly[h])) return false;
  }
  return true;
}

function isPointInPolygons(lat, lon, polygons) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !polygons.length) return false;
  for (const poly of polygons) {
    if (isPointInPolygon(lat, lon, poly)) return true;
  }
  return false;
}

export function isPointInGeometry(lat, lon, geom) {
  return isPointInPolygons(Number(lat), Number(lon), extractPolygons(geom));
}

/**
 * Computes shoelace signed area and area-weighted centroid of a ring.
 */
function ringAreaAndCentroid(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return { area: 0, lat: NaN, lon: NaN };
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  let sumLon = 0;
  let sumLat = 0;
  let validPts = 0;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x0 = Number(ring[j]?.[0]);
    const y0 = Number(ring[j]?.[1]);
    const x1 = Number(ring[i]?.[0]);
    const y1 = Number(ring[i]?.[1]);
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) continue;
    sumLon += x1;
    sumLat += y1;
    validPts++;
    const cross = x0 * y1 - x1 * y0;
    twiceArea += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }

  const absArea = Math.abs(twiceArea) / 2;
  if (absArea > 1e-12) {
    return { area: absArea, lon: cx / (3 * twiceArea), lat: cy / (3 * twiceArea) };
  }
  if (validPts > 0) {
    return { area: 0, lon: sumLon / validPts, lat: sumLat / validPts };
  }
  return { area: 0, lat: NaN, lon: NaN };
}

function polygonEffectiveArea(poly) {
  if (!Array.isArray(poly) || !poly.length) return 0;
  let area = ringAreaAndCentroid(poly[0]).area;
  for (let h = 1; h < poly.length; h++) {
    area -= ringAreaAndCentroid(poly[h]).area;
  }
  return Math.max(0, area);
}

/**
 * Finds a point guaranteed to lie inside a polygon (handling concave/river/ring-with-hole shapes).
 */
function findGuaranteedInteriorPoint(poly) {
  if (!Array.isArray(poly) || !Array.isArray(poly[0]) || poly[0].length < 3) return null;
  const outer = poly[0];

  // 1. Try area-weighted centroid first (fast path for convex / regular shapes)
  const ac = ringAreaAndCentroid(outer);
  if (Number.isFinite(ac.lat) && Number.isFinite(ac.lon) && isPointInPolygon(ac.lat, ac.lon, poly)) {
    return { lat: ac.lat, lon: ac.lon };
  }

  // 2. Scanline interior midpoint search across multiple latitude slices (handles U-shapes, rivers, holes)
  let minLat = Infinity, maxLat = -Infinity;
  for (const pt of outer) {
    const lat = Number(pt?.[1]);
    if (Number.isFinite(lat)) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }

  if (Number.isFinite(minLat) && Number.isFinite(maxLat) && maxLat > minLat) {
    const fractions = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9, 0.42, 0.58, 0.27, 0.73, 0.05, 0.95];
    let bestPt = null;
    let bestSpan = -1;

    for (const frac of fractions) {
      const y = minLat + (maxLat - minLat) * frac;
      const xs = [];
      for (const ring of poly) {
        if (!Array.isArray(ring) || ring.length < 3) continue;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const xi = Number(ring[i]?.[0]);
          const yi = Number(ring[i]?.[1]);
          const xj = Number(ring[j]?.[0]);
          const yj = Number(ring[j]?.[1]);
          if (!Number.isFinite(xi) || !Number.isFinite(yi) || !Number.isFinite(xj) || !Number.isFinite(yj)) continue;
          if ((yi > y) !== (yj > y)) {
            xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
          }
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const span = xs[k + 1] - xs[k];
        if (span <= bestSpan) continue;
        const midLon = (xs[k] + xs[k + 1]) / 2;
        if (isPointInPolygon(y, midLon, poly)) {
          bestSpan = span;
          bestPt = { lat: y, lon: midLon };
        }
      }
    }
    if (bestPt) return bestPt;
  }

  // 3. Fallback: first valid vertex of outer ring (degenerate/zero-area polygon)
  for (const pt of outer) {
    const lon = Number(pt?.[0]);
    const lat = Number(pt?.[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat, lon };
    }
  }
  return null;
}

/**
 * Repairs oopt_registry lat/lon when missing or outside the park's actual GeoJSON polygons
 * (using true point-in-polygon with hole support, not just outer bbox).
 */
export function reconcileOoptCoordinatesFromBoundaries() {
  const rows = db.prepare(`
    SELECT r.nid, r.lat, r.lon, b.geometry, b.minpriroda_lat, b.minpriroda_lon
    FROM oopt_registry r
    JOIN oopt_boundaries b ON r.nid = b.nid
    WHERE b.has_boundary = 1 AND b.geometry IS NOT NULL
  `).all();

  const updates = [];

  for (const row of rows) {
    let geom;
    try {
      geom = JSON.parse(row.geometry);
    } catch (_) {
      continue;
    }

    const polygons = extractPolygons(geom);
    if (!polygons.length) continue;

    // Ensure GeoJSON is valid WGS84 degrees (not EPSG:3857 meters)
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const poly of polygons) {
      for (const pt of poly[0]) {
        const lon = Number(pt?.[0]);
        const lat = Number(pt?.[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      }
    }
    if (!Number.isFinite(minLat) || minLat < -90 || maxLat > 90 || minLon < -180 || maxLon > 180) {
      continue;
    }

    const rLat = Number(row.lat);
    const rLon = Number(row.lon);
    const hasValidRegCoords = Number.isFinite(rLat) && Number.isFinite(rLon) && !(rLat === 0 && rLon === 0);
    if (hasValidRegCoords && isPointInPolygons(rLat, rLon, polygons)) {
      continue;
    }

    const mLat = Number(row.minpriroda_lat);
    const mLon = Number(row.minpriroda_lon);
    if (Number.isFinite(mLat) && Number.isFinite(mLon) && isPointInPolygons(mLat, mLon, polygons)) {
      updates.push({ nid: row.nid, lat: mLat, lon: mLon });
      continue;
    }

    const interior = calculateGeometryCentroid(geom);
    if (interior && Number.isFinite(interior.lat) && Number.isFinite(interior.lon)) {
      updates.push({ nid: row.nid, lat: interior.lat, lon: interior.lon });
    }
  }

  if (updates.length > 0) {
    const stmt = db.prepare('UPDATE oopt_registry SET lat = ?, lon = ? WHERE nid = ?');
    const tx = db.transaction((list) => {
      for (const u of list) stmt.run(u.lat, u.lon, u.nid);
    });
    tx(updates);
    console.log(`[OOPT Service] 📍 Reconciled ${updates.length} drifted OOPT coordinates from boundaries.`);
  }
  return updates.length;
}

/**
 * Calculates a guaranteed interior representative point [lat, lon] from GeoJSON Polygon, MultiPolygon or Point.
 * For MultiPolygon, selects the largest polygon tract by effective area (falling back to vertex count).
 * @param {object} geometry GeoJSON object
 * @returns {{lat: number, lon: number}|null}
 */
export function calculateGeometryCentroid(geometry) {
  if (!geometry || typeof geometry !== 'object') return null;

  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2) {
    const lon = Number(geometry.coordinates[0]);
    const lat = Number(geometry.coordinates[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat: parseFloat(lat.toFixed(5)), lon: parseFloat(lon.toFixed(5)) };
    }
    return null;
  }

  const polygons = extractPolygons(geometry);
  if (!polygons.length) return null;

  let bestPoly = polygons[0];
  let bestArea = polygonEffectiveArea(bestPoly);
  let bestPts = bestPoly[0].length;

  for (let i = 1; i < polygons.length; i++) {
    const poly = polygons[i];
    const area = polygonEffectiveArea(poly);
    const pts = poly[0].length;
    if (area > bestArea || (area === bestArea && pts > bestPts)) {
      bestArea = area;
      bestPts = pts;
      bestPoly = poly;
    }
  }

  const pt = findGuaranteedInteriorPoint(bestPoly);
  if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) return null;
  return { lat: parseFloat(pt.lat.toFixed(5)), lon: parseFloat(pt.lon.toFixed(5)) };
}

/**
 * Fetches boundary polygon (GeoJSON) and displacement analysis for an OOPT NID
 * @param {number} nid
 * @param {{ forceRefresh?: boolean }} [options]
 * @returns {Promise<object>}
 */
export async function getOoptBoundary(nid, options = {}) {
  if (!nid) {
    return { nid: null, hasBoundary: false, geometry: null, message: 'NID не указан' };
  }

  const numNid = parseInt(nid, 10);
  if (!numNid) {
    return { nid: null, hasBoundary: false, geometry: null, message: 'Некорректный NID' };
  }

  // 1. Get OOPT record from SQLite
  const oopt = db.prepare('SELECT nid, title, category, ate, lat, lon, pota_ref, pota_name, bbox FROM oopt_registry WHERE nid = ?').get(numNid);
  if (!oopt) {
    return { nid: numNid, hasBoundary: false, geometry: null, message: 'Объект не найден в реестре ООПТ РФ' };
  }

  let hasBoundary = false;
  let geometry = null;
  let mpLat = oopt.lat;
  let mpLon = oopt.lon;

  // 2. Check local SQLite cache oopt_boundaries
  const cached = db.prepare('SELECT has_boundary, geometry, minpriroda_lat, minpriroda_lon, needs_refresh, fetched_at FROM oopt_boundaries WHERE nid = ?').get(numNid);
  if (cached && !options.forceRefresh) {
    hasBoundary = Boolean(cached.has_boundary);
    try {
      geometry = cached.geometry ? JSON.parse(cached.geometry) : null;
    } catch (_) {
      geometry = null;
    }
    if (geometry) {
      const centroid = calculateGeometryCentroid(geometry);
      if (centroid) {
        mpLat = centroid.lat;
        mpLon = centroid.lon;
      } else if (cached.minpriroda_lat && cached.minpriroda_lon) {
        mpLat = cached.minpriroda_lat;
        mpLon = cached.minpriroda_lon;
      }
    } else if (cached.minpriroda_lat && cached.minpriroda_lon) {
      mpLat = cached.minpriroda_lat;
      mpLon = cached.minpriroda_lon;
    }
  } else {
    // 3. Fetch from Minpriroda GeoServer proxy
    try {
      const session = await getMinprirodaSession();
      const proxyUrl = `${OOPT_BASE_URL}/proxy_geoserver_request/`;
      const wfsQuery = `ows?service=WFS&version=1.1.0&request=GetFeature&typeName=oopt:oopt_wth_details&outputFormat=application/json&srsName=EPSG:4326&CQL_FILTER=nid=${numNid}`;

      let res;
      try {
        res = await axios.post(proxyUrl, { url: wfsQuery }, {
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': session.csrfToken,
            'Cookie': session.cookie,
            'Referer': `${OOPT_BASE_URL}/`
          },
          timeout: 15000
        });
      } catch (postErr) {
        if (postErr.response?.status === 403 || postErr.response?.status === 401) {
          minprirodaSession.csrfToken = null;
          const freshSession = await getMinprirodaSession();
          res = await axios.post(proxyUrl, { url: wfsQuery }, {
            headers: {
              'Content-Type': 'application/json',
              'X-CSRFToken': freshSession.csrfToken,
              'Cookie': freshSession.cookie,
              'Referer': `${OOPT_BASE_URL}/`
            },
            timeout: 15000
          });
        } else {
          throw postErr;
        }
      }

      const features = res.data?.features || [];
      if (features.length > 0 && features[0].geometry) {
        hasBoundary = true;
        geometry = features[0].geometry;
        const centroid = calculateGeometryCentroid(geometry);
        if (centroid) {
          mpLat = centroid.lat;
          mpLon = centroid.lon;
        }
      }

      const geomJsonStr = geometry ? JSON.stringify(geometry) : null;

      // Record geometry change when force-refreshing an existing boundary
      if (cached && options.forceRefresh && (cached.geometry || null) !== geomJsonStr) {
        try {
          const oldLabel = cached.has_boundary ? 'прежний контур' : 'без контура';
          const newLabel = hasBoundary ? (geometry?.type || 'обновлён контур') : 'без контура';
          db.prepare(`
            INSERT INTO oopt_change_log (nid, changed_fields, source)
            VALUES (?, ?, 'boundary_refresh')
          `).run(numNid, JSON.stringify([{ field: 'boundary', label: 'Границы (GeoJSON)', oldValue: oldLabel, newValue: newLabel }]));
        } catch (_) {}
      }

      // Save to SQLite cache (clearing needs_refresh flag and updating fetched_at)
      db.prepare(`
        INSERT OR REPLACE INTO oopt_boundaries (nid, has_boundary, geometry, minpriroda_lat, minpriroda_lon, needs_refresh, fetched_at)
        VALUES (?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)
      `).run(numNid, hasBoundary ? 1 : 0, geomJsonStr, mpLat, mpLon);

    } catch (err) {
      console.warn(`[OOPT Service] ⚠️ Error fetching boundary for NID ${numNid} from Minpriroda:`, err.message);
      return {
        nid: numNid,
        title: oopt.title,
        pota_ref: oopt.pota_ref,
        pota_name: oopt.pota_name,
        hasBoundary: false,
        geometry: null,
        minprirodaCoords: (mpLat && mpLon) ? { lat: mpLat, lon: mpLon } : null,
        potaCoords: null,
        displacementMeters: 0,
        isDisplaced: false,
        isServiceUnavailable: true,
        changeHistory: getOoptChangeHistory(numNid, 5),
        message: 'Не удалось загрузить границы с карты Минприроды (' + err.message + ')'
      };
    }
  }

  // 4. Calculate POTA coordinates & displacement if matched
  let potaCoords = null;
  let displacementMeters = 0;
  let isDisplaced = false;

  if (oopt.pota_ref) {
    const parks = getRussianPotaParks() || [];
    const potaPark = parks.find(p => p.reference === oopt.pota_ref);
    if (potaPark && potaPark.lat && potaPark.lon) {
      potaCoords = { lat: Number(potaPark.lat), lon: Number(potaPark.lon) };
      if (mpLat && mpLon) {
        const distKm = getDistanceKm(potaCoords.lat, potaCoords.lon, mpLat, mpLon);
        if (distKm !== null) {
          displacementMeters = Math.round(distKm * 1000);
          if (displacementMeters > 30) {
            isDisplaced = true;
          }
        }
      }
    }
  }

  return {
    nid: numNid,
    title: oopt.title,
    pota_ref: oopt.pota_ref,
    pota_name: oopt.pota_name,
    hasBoundary,
    geometry,
    minprirodaCoords: (mpLat && mpLon) ? { lat: mpLat, lon: mpLon } : null,
    potaCoords,
    displacementMeters,
    isDisplaced,
    changeHistory: getOoptChangeHistory(numNid, 5),
    message: hasBoundary ? 'Границы ООПТ получены с Минприроды' : 'На карте Минприроды границы отсутствуют (только точечный объект)'
  };
}

let isHarvesterRunning = false;
let lastHarvesterRunAt = null;
let lastHarvesterResult = null;
const DEFAULT_BOUNDARY_STALE_DAYS = 45;

/**
 * Marks cached boundaries in oopt_boundaries for re-harvesting (needs_refresh = 1)
 */
export function markBoundariesForRefresh({ scope = 'pota' } = {}) {
  const normalizedScope = scope === 'all' ? 'all' : 'pota';
  let result;
  if (normalizedScope === 'all') {
    result = db.prepare(`UPDATE oopt_boundaries SET needs_refresh = 1`).run();
  } else {
    result = db.prepare(`
      UPDATE oopt_boundaries
      SET needs_refresh = 1
      WHERE nid IN (SELECT nid FROM oopt_registry WHERE pota_ref IS NOT NULL)
    `).run();
  }
  return { marked: result.changes || 0, scope: normalizedScope };
}

/**
 * Returns boundary harvester queue statistics and runtime state
 */
export function getBoundaryHarvesterStatus(staleDays = DEFAULT_BOUNDARY_STALE_DAYS) {
  const days = Math.max(1, parseInt(staleDays, 10) || DEFAULT_BOUNDARY_STALE_DAYS);
  const staleModifier = `-${days} days`;

  const totalCached = db.prepare('SELECT COUNT(*) as c FROM oopt_boundaries').get()?.c || 0;
  const withGeometry = db.prepare('SELECT COUNT(*) as c FROM oopt_boundaries WHERE has_boundary = 1 AND geometry IS NOT NULL').get()?.c || 0;
  const missingPota = db.prepare(`
    SELECT COUNT(*) as c
    FROM oopt_registry r
    LEFT JOIN oopt_boundaries b ON b.nid = r.nid
    WHERE r.pota_ref IS NOT NULL AND b.nid IS NULL
  `).get()?.c || 0;
  const needsRefresh = db.prepare('SELECT COUNT(*) as c FROM oopt_boundaries WHERE needs_refresh = 1').get()?.c || 0;
  const staleCount = db.prepare(`
    SELECT COUNT(*) as c
    FROM oopt_boundaries
    WHERE needs_refresh = 0
      AND (fetched_at IS NULL OR fetched_at < datetime('now', ?))
  `).get(staleModifier)?.c || 0;

  return {
    totalCached,
    withGeometry,
    missingPota,
    needsRefresh,
    staleCount,
    staleDays: days,
    isRunning: isHarvesterRunning,
    lastRunAt: lastHarvesterRunAt,
    lastRunResult: lastHarvesterResult,
  };
}

/**
 * Gentle background step to harvest missing, marked (needs_refresh=1), or stale POTA boundaries from Minpriroda
 */
export async function runBoundaryHarvesterStep(batchSize = 25, delayMs = 3000, options = {}) {
  if (isHarvesterRunning) {
    return { skipped: true, reason: 'already_running' };
  }
  isHarvesterRunning = true;

  const limit = Math.max(1, parseInt(batchSize, 10) || 25);
  const pauseMs = Math.max(0, parseInt(delayMs, 10) ?? 3000);
  const staleDays = Math.max(1, parseInt(options.staleDays, 10) || DEFAULT_BOUNDARY_STALE_DAYS);
  const staleModifier = `-${staleDays} days`;
  const fetchBoundary = options.fetcher || ((targetNid) => getOoptBoundary(targetNid, { forceRefresh: true }));

  try {
    const candidates = db.prepare(`
      SELECT r.nid, r.title, r.pota_ref,
        CASE
          WHEN b.nid IS NULL THEN 1
          WHEN b.needs_refresh = 1 THEN 2
          ELSE 3
        END AS priority
      FROM oopt_registry r
      LEFT JOIN oopt_boundaries b ON b.nid = r.nid
      WHERE (r.pota_ref IS NOT NULL AND b.nid IS NULL)
         OR (b.nid IS NOT NULL AND b.needs_refresh = 1)
         OR (b.nid IS NOT NULL AND (b.fetched_at IS NULL OR b.fetched_at < datetime('now', ?)))
      ORDER BY priority ASC, (r.pota_ref IS NULL) ASC, b.fetched_at ASC, r.pota_ref ASC, r.nid ASC
      LIMIT ?
    `).all(staleModifier, limit);

    if (!candidates || candidates.length === 0) {
      const emptyRes = { processed: 0, savedCount: 0, emptyCount: 0, refreshedCount: 0, errors: 0 };
      lastHarvesterRunAt = new Date().toISOString();
      lastHarvesterResult = emptyRes;
      return emptyRes;
    }

    let consecutiveErrors = 0;
    let savedCount = 0;
    let emptyCount = 0;
    let refreshedCount = 0;
    let errors = 0;
    let processed = 0;

    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      processed++;
      try {
        const res = await fetchBoundary(item.nid);
        if (res && res.isServiceUnavailable) {
          consecutiveErrors++;
          errors++;
        } else {
          consecutiveErrors = 0;
          if (item.priority >= 2) refreshedCount++;
          if (res && res.hasBoundary && res.geometry) {
            savedCount++;
          } else {
            emptyCount++;
          }
        }
      } catch (e) {
        consecutiveErrors++;
        errors++;
      }

      if (consecutiveErrors >= 3) {
        // Minpriroda down, stop early to avoid unnecessary network pressure
        break;
      }

      if (i < candidates.length - 1 && pauseMs > 0) {
        await new Promise(r => setTimeout(r, pauseMs));
      }
    }

    if (savedCount > 0) {
      try {
        reconcileOoptCoordinatesFromBoundaries();
      } catch (_) {}
      console.log(
        `\x1b[32m[Boundary Harvester]\x1b[0m 🌲 Фоновая выкачка: сохранено ${savedCount} полигонов ООПТ (обновлено существующих: ${refreshedCount}, точечных: ${emptyCount})`
      );
    } else if (refreshedCount > 0) {
      console.log(
        `\x1b[32m[Boundary Harvester]\x1b[0m 🌲 Фоновое обновление границ: проверено ${refreshedCount} объектов (точечных: ${emptyCount})`
      );
    }

    const summary = { processed, savedCount, emptyCount, refreshedCount, errors, consecutiveErrors };
    lastHarvesterRunAt = new Date().toISOString();
    lastHarvesterResult = summary;
    return summary;
  } catch (err) {
    console.warn('[Boundary Harvester] ⚠️ Step error:', err.message);
    return { processed: 0, savedCount: 0, emptyCount: 0, refreshedCount: 0, errors: 1, error: err.message };
  } finally {
    isHarvesterRunning = false;
  }
}

/**
 * Periodic background task that gradually populates missing, changed, and stale boundaries into SQLite
 */
export function startBackgroundBoundaryHarvester() {
  // First run after 2 minutes on startup
  setTimeout(() => {
    runBoundaryHarvesterStep(20, 3000).catch(() => {});
  }, 120000);

  // Then run every 60 minutes
  setInterval(() => {
    runBoundaryHarvesterStep(30, 3000).catch(() => {});
  }, 60 * 60 * 1000);
}

/**
 * Batch-load cached GeoJSON park boundaries from SQLite within a viewport bbox (or region)
 */
export function getBatchParkBoundaries(options = {}) {
  const s = parseFloat(options.s);
  const w = parseFloat(options.w);
  const n = parseFloat(options.n);
  const e = parseFloat(options.e);
  const region = (options.region || '').trim();
  const limit = Math.min(60, Math.max(1, parseInt(options.limit, 10) || 45));

  const conditions = [
    'r.pota_ref IS NOT NULL',
    '(r.is_duplicate = 0 OR r.is_duplicate IS NULL)',
    'b.has_boundary = 1',
    'b.geometry IS NOT NULL',
  ];
  const params = [];

  if (Number.isFinite(s) && Number.isFinite(w) && Number.isFinite(n) && Number.isFinite(e)) {
    conditions.push('r.lat BETWEEN ? AND ?');
    conditions.push('r.lon BETWEEN ? AND ?');
    params.push(s, n, w, e);
  } else if (region) {
    const regionCond = getRegionSqlCondition(region);
    if (regionCond) {
      conditions.push(regionCond.sql);
      params.push(...regionCond.params);
    }
  } else {
    return { boundaries: [] };
  }

  const sql = `
    SELECT r.nid, r.pota_ref AS ref, r.title, b.geometry
    FROM oopt_registry r
    INNER JOIN oopt_boundaries b ON b.nid = r.nid
    WHERE ${conditions.join(' AND ')}
    LIMIT ?
  `;
  params.push(limit);

  const rows = db.prepare(sql).all(...params);
  const boundaries = [];
  for (const row of rows) {
    try {
      const geometry = JSON.parse(row.geometry);
      if (geometry) {
        boundaries.push({ nid: row.nid, ref: row.ref, title: row.title, geometry });
      }
    } catch (_) {}
  }
  return { boundaries };
}
