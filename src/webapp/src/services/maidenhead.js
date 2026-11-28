/**
 * Maidenhead Grid Locator math & viewport cell generator
 * Supports 2-char fields (20°×10°), 4-char squares (2°×1°), and 6-char subsquares (5'×2.5').
 */

const UPPER_A = 65; // 'A'
const LOWER_A = 97; // 'a'

/**
 * Convert geographic coordinates to a 6-character Maidenhead locator.
 * @param {number} lat Latitude in degrees [-90, 90]
 * @param {number} lon Longitude in degrees [-180, 180]
 * @returns {string} 6-char Maidenhead locator (e.g. "KO85ss")
 */
export function latLonToMaidenhead(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
  const clampedLat = Math.max(-89.999999, Math.min(89.999999, lat));
  let normLon = ((lon + 180) % 360 + 360) % 360;
  if (normLon >= 360) normLon = 359.999999;
  const adjLat = clampedLat + 90;

  const fieldLon = Math.floor(normLon / 20);
  const fieldLat = Math.floor(adjLat / 10);

  const remLon1 = normLon - fieldLon * 20;
  const remLat1 = adjLat - fieldLat * 10;

  const sqLon = Math.floor(remLon1 / 2);
  const sqLat = Math.floor(remLat1);

  const remLon2 = remLon1 - sqLon * 2;
  const remLat2 = remLat1 - sqLat;

  const subLon = Math.min(23, Math.floor(remLon2 * 12));
  const subLat = Math.min(23, Math.floor(remLat2 * 24));

  return (
    String.fromCharCode(UPPER_A + fieldLon) +
    String.fromCharCode(UPPER_A + fieldLat) +
    String(sqLon) +
    String(sqLat) +
    String.fromCharCode(LOWER_A + subLon) +
    String.fromCharCode(LOWER_A + subLat)
  );
}

/**
 * Parse a 2-, 4-, or 6-character Maidenhead locator into center coordinates and bounds.
 * @param {string} raw
 * @returns {{ code: string, lat: number, lon: number, bounds: [[number, number], [number, number]], precision: number } | null}
 */
export function maidenheadToBounds(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase();
  const match = clean.match(/^([A-R]{2})(?:(\d{2})([A-X]{2})?)?$/);
  if (!match) return null;

  const [, field, square, sub] = match;
  let west = (field.charCodeAt(0) - UPPER_A) * 20 - 180;
  let south = (field.charCodeAt(1) - UPPER_A) * 10 - 90;
  let lonStep = 20;
  let latStep = 10;
  let precision = 2;
  let code = field;

  if (square) {
    west += Number(square[0]) * 2;
    south += Number(square[1]) * 1;
    lonStep = 2;
    latStep = 1;
    precision = 4;
    code += square;
  }

  if (sub) {
    west += (sub.charCodeAt(0) - UPPER_A) * (2 / 24);
    south += (sub.charCodeAt(1) - UPPER_A) * (1 / 24);
    lonStep = 2 / 24;
    latStep = 1 / 24;
    precision = 6;
    code += sub.toLowerCase();
  }

  const east = west + lonStep;
  const north = south + latStep;

  return {
    code,
    lat: south + latStep / 2,
    lon: west + lonStep / 2,
    bounds: [
      [south, west],
      [north, east],
    ],
    precision,
  };
}

/**
 * Generate Maidenhead cells visible in the current Leaflet bounds and zoom.
 * Automatically steps down precision if cell count would exceed maxCells.
 */
export function getMaidenheadCells(bounds, zoom, maxCells = 280) {
  if (!bounds) return { precision: 4, cells: [] };

  const south = Math.max(-85, bounds.getSouth());
  const north = Math.min(85, bounds.getNorth());
  const west = Math.max(-180, bounds.getWest());
  const east = Math.min(180, bounds.getEast());

  if (south >= north || west >= east) return { precision: 4, cells: [] };

  let precision = 4;
  if (zoom < 4) precision = 2;
  else if (zoom >= 9) precision = 6;

  const buildCells = (prec) => {
    const lonStep = prec === 2 ? 20 : prec === 4 ? 2 : 2 / 24;
    const latStep = prec === 2 ? 10 : prec === 4 ? 1 : 1 / 24;

    const minX = Math.floor((west + 180) / lonStep);
    const maxX = Math.floor((east + 180) / lonStep);
    const minY = Math.floor((south + 90) / latStep);
    const maxY = Math.floor((north + 90) / latStep);

    const total = (maxX - minX + 1) * (maxY - minY + 1);
    if (total > maxCells) return null;

    const cells = [];
    for (let ix = minX; ix <= maxX; ix++) {
      const cellWest = ix * lonStep - 180;
      const cellEast = cellWest + lonStep;
      if (cellWest >= 180 || cellEast <= -180) continue;

      for (let iy = minY; iy <= maxY; iy++) {
        const cellSouth = iy * latStep - 90;
        const cellNorth = cellSouth + latStep;
        if (cellSouth >= 90 || cellNorth <= -90) continue;

        const centerLat = cellSouth + latStep / 2;
        const centerLon = cellWest + lonStep / 2;
        const fullCode = latLonToMaidenhead(centerLat, centerLon);
        const label = fullCode.slice(0, prec);

        cells.push({
          label,
          bounds: [
            [cellSouth, cellWest],
            [cellNorth, cellEast],
          ],
          center: [centerLat, centerLon],
        });
      }
    }
    return cells;
  };

  let cells = buildCells(precision);
  while (!cells && precision > 2) {
    precision -= 2;
    cells = buildCells(precision);
  }

  return { precision, cells: cells || [] };
}

/**
 * Great-circle distance in kilometers (Haversine).
 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Initial bearing in degrees [0, 360) from point 1 to point 2.
 */
export function bearingDeg(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
}

