import db from '../db/database.js';
import { potaApi } from '../api/potaApi.js';

export function normalizeParkRef(rawRef) {
  return String(rawRef || '').trim().toUpperCase();
}

export function getInactivePark(rawRef) {
  const ref = normalizeParkRef(rawRef);
  if (!ref) return null;
  try {
    return db.prepare('SELECT reference, name, reason, source, detected_at, updated_at FROM pota_inactive_parks WHERE reference = ?').get(ref) || null;
  } catch (_) {
    return null;
  }
}

export function isInactivePark(rawRef) {
  return Boolean(getInactivePark(rawRef));
}

export function isParkActiveFromApiData(park) {
  if (!park) return true;
  const active = park.active;
  if (active === undefined || active === null) return true;
  if (active === false || active === 0 || active === '0') return false;
  return true;
}

export function markParkInactive(rawRef, { name = null, reason = 'inactive_in_pota', source = 'pota_api' } = {}) {
  const ref = normalizeParkRef(rawRef);
  if (!ref) return false;
  try {
    db.prepare(`
      INSERT INTO pota_inactive_parks (reference, name, reason, source, detected_at, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(reference) DO UPDATE SET
        name = COALESCE(excluded.name, pota_inactive_parks.name),
        reason = excluded.reason,
        source = excluded.source,
        updated_at = CURRENT_TIMESTAMP
    `).run(ref, name ? String(name).slice(0, 300) : null, reason || null, source || null);
    return true;
  } catch (err) {
    console.warn('[ParkStatus] markParkInactive error:', err.message);
    return false;
  }
}

export function markParkActive(rawRef) {
  const ref = normalizeParkRef(rawRef);
  if (!ref) return false;
  try {
    const info = db.prepare('DELETE FROM pota_inactive_parks WHERE reference = ?').run(ref);
    return info.changes > 0;
  } catch (_) {
    return false;
  }
}

/**
 * Reconciles local inactive park marks with POTA:
 *  - parks from our DB that are absent from POTA active program lists are checked via /park/<ref>;
 *    active=0 or 404 -> marked inactive; active -> kept/restored active;
 *  - previously marked inactive parks that reappeared in active lists are unmarked.
 *
 * @param {{ activeRefs?: Set<string>|string[]|null, programs?: string[] }} options
 */
export async function syncInactivePotaParks({ activeRefs = null, programs = ['RU', 'BY', 'KZ'] } = {}) {
  let activeSet = null;
  if (activeRefs) {
    activeSet = new Set(Array.from(activeRefs).map(normalizeParkRef).filter(Boolean));
  } else {
    const set = new Set();
    let fetchedAny = false;
    for (const program of programs) {
      try {
        const list = await potaApi.getProgramParks(program);
        if (Array.isArray(list) && list.length > 0) {
          fetchedAny = true;
          for (const p of list) {
            const ref = normalizeParkRef(p?.reference);
            if (ref) set.add(ref);
          }
        }
      } catch (err) {
        console.warn(`[ParkStatus] Could not fetch POTA program ${program}:`, err.message);
      }
    }
    if (!fetchedAny) return { skipped: true, reason: 'pota_lists_unavailable' };
    activeSet = set;
  }

  if (!activeSet || activeSet.size === 0) {
    return { skipped: true, reason: 'empty_active_set' };
  }

  const knownFromOopt = db.prepare(`
    SELECT DISTINCT UPPER(TRIM(pota_ref)) AS ref
    FROM oopt_registry
    WHERE pota_ref IS NOT NULL AND TRIM(pota_ref) <> ''
  `).all().map((r) => normalizeParkRef(r.ref)).filter(Boolean);

  const existingInactive = db.prepare('SELECT reference, name FROM pota_inactive_parks').all();
  const existingMap = new Map(existingInactive.map((r) => [normalizeParkRef(r.reference), r]));

  const allKnown = new Set([...knownFromOopt, ...existingMap.keys()]);
  let restored = 0;
  let markedInactive = 0;
  let errors = 0;

  for (const ref of existingMap.keys()) {
    if (activeSet.has(ref)) {
      if (markParkActive(ref)) restored++;
    }
  }

  const allowedPrefixes = programs.map((p) => `${String(p).toUpperCase()}-`);
  const missingCandidates = Array.from(allKnown).filter((ref) => {
    if (!ref || activeSet.has(ref)) return false;
    return allowedPrefixes.length === 0 || allowedPrefixes.some((prefix) => ref.startsWith(prefix));
  });

  for (const ref of missingCandidates) {
    try {
      const park = await potaApi.getPark(ref);
      if (park && Number(park.active) === 0) {
        markParkInactive(ref, { name: park.name, reason: 'inactive_in_pota' });
        markedInactive++;
      } else if (park && Number(park.active) !== 0) {
        if (markParkActive(ref)) restored++;
      }
    } catch (err) {
      if (err?.response?.status === 404) {
        markParkInactive(ref, { name: existingMap.get(ref)?.name || null, reason: 'not_found_in_pota' });
        markedInactive++;
      } else {
        errors++;
      }
    }
  }

  if (markedInactive > 0 || restored > 0 || errors > 0) {
    console.log(`[ParkStatus] POTA inactive sync: known=${allKnown.size}, active=${activeSet.size}, markedInactive=${markedInactive}, restored=${restored}, errors=${errors}`);
  }
  return {
    known: allKnown.size,
    active: activeSet.size,
    markedInactive,
    restored,
    errors,
  };
}
