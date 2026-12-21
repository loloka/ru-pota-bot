import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import axios from 'axios';
import db from '../../db/database.js';
import {
  client,
  FALLBACK_OOPT_GZ_PATH,
  getCachedStats,
  setCachedStats,
  invalidateStatsCache,
  getRussianPotaParks,
  cleanString,
  normalizeSig,
  normalizeStatus,
  normalizeNumericField,
  areNumericFieldsEqual,
  epsg3857ToWgs84,
  getOoptChangeHistory,
  isPotaRestrictedAte,
  getDxEntity,
  getPotaLocationCode,
  POTA_LOCATION_CANONICAL,
  EXCLUDED_UNDER10_REGIONS,
} from './shared.js';
import {
  syncPotaMatches,
  cleanOoptName,
  cleanClusterName,
  findParentPotaPark,
  fetchCoordsFromRusoir,
  parseSubmitterFields,
  generateR2bbxTemplate,
} from './matching.js';

function normalizeOoptRegistryItem(item) {
  const { sig, display } = normalizeSig(item.sig, item.sig_display);
  const normalized = {
    nid: item.nid,
    title: cleanString(item.title),
    sig,
    sig_display: display,
    status: normalizeStatus(item.status),
    category: cleanString(item.category),
    agency: cleanString(item.agency),
    ate: cleanString(item.ate),
    start_date: item.start_date || null,
    area: normalizeNumericField(item.area),
    area_aquatory: normalizeNumericField(item.area_aquatory),
    area_protection_zone: normalizeNumericField(item.area_protection_zone),
  };
  normalized.registry_hash = computeOoptRegistryHash(normalized);
  return normalized;
}

export function computeOoptRegistryHash(item) {
  const payload = [
    cleanString(item.title),
    normalizeStatus(item.status),
    cleanString(item.category),
    normalizeNumericField(item.area),
    normalizeNumericField(item.area_aquatory),
    normalizeNumericField(item.area_protection_zone),
    cleanString(item.ate),
  ];
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
}

const OOPT_TRACKED_FIELDS = [
  { key: 'title', label: 'Название', type: 'text' },
  { key: 'status', label: 'Статус', type: 'status' },
  { key: 'category', label: 'Категория', type: 'text' },
  { key: 'ate', label: 'Регион', type: 'text' },
  { key: 'area', label: 'Площадь (га)', type: 'number' },
  { key: 'area_aquatory', label: 'Акватория (га)', type: 'number' },
  { key: 'area_protection_zone', label: 'Охранная зона (га)', type: 'number' },
];

export function getOoptKeyFieldDiffs(oldRow, newItem) {
  if (!oldRow) return [];
  const diffs = [];
  for (const field of OOPT_TRACKED_FIELDS) {
    if (field.type === 'number') {
      const oldVal = normalizeNumericField(oldRow[field.key]);
      const newVal = normalizeNumericField(newItem[field.key]);
      if (!areNumericFieldsEqual(oldVal, newVal)) {
        diffs.push({ field: field.key, label: field.label, oldValue: oldVal, newValue: newVal });
      }
    } else if (field.type === 'status') {
      const oldVal = normalizeStatus(oldRow[field.key]);
      const newVal = normalizeStatus(newItem[field.key]);
      if (oldVal !== newVal) {
        diffs.push({ field: field.key, label: field.label, oldValue: oldVal, newValue: newVal });
      }
    } else {
      const oldVal = cleanString(oldRow[field.key]);
      const newVal = cleanString(newItem[field.key]);
      if (oldVal !== newVal) {
        diffs.push({ field: field.key, label: field.label, oldValue: oldVal || null, newValue: newVal || null });
      }
    }
  }
  return diffs;
}

export function hasOoptKeyFieldsChanged(oldRow, newItem) {
  return getOoptKeyFieldDiffs(oldRow, newItem).length > 0;
}

export function applyOoptRegistrySyncRows(rows, { detectChanges = true } = {}) {
  const existingRows = db.prepare(`
    SELECT nid, title, status, category, area, area_aquatory, area_protection_zone, ate
    FROM oopt_registry
  `).all();
  const existingMap = new Map(existingRows.map(r => [r.nid, r]));

  const upsertStmt = db.prepare(`
    INSERT INTO oopt_registry (
      nid, title, sig, sig_display, status, category, agency, ate, start_date,
      area, area_aquatory, area_protection_zone, registry_hash, updated_at
    ) VALUES (
      @nid, @title, @sig, @sig_display, @status, @category, @agency, @ate, @start_date,
      @area, @area_aquatory, @area_protection_zone, @registry_hash, CURRENT_TIMESTAMP
    )
    ON CONFLICT(nid) DO UPDATE SET
      title = excluded.title,
      sig = excluded.sig,
      sig_display = excluded.sig_display,
      status = excluded.status,
      category = excluded.category,
      agency = excluded.agency,
      ate = excluded.ate,
      start_date = excluded.start_date,
      area = excluded.area,
      area_aquatory = excluded.area_aquatory,
      area_protection_zone = excluded.area_protection_zone,
      registry_hash = excluded.registry_hash,
      updated_at = CURRENT_TIMESTAMP
  `);

  const markBoundaryRefreshStmt = db.prepare(`
    UPDATE oopt_boundaries SET needs_refresh = 1 WHERE nid = ?
  `);

  const insertChangeLogStmt = db.prepare(`
    INSERT INTO oopt_change_log (nid, changed_fields, source)
    VALUES (?, ?, 'oopt_sync')
  `);

  let insertedCount = 0;
  let changedCount = 0;
  let boundariesMarkedForRefresh = 0;

  const transaction = db.transaction((items) => {
    for (const rawItem of items) {
      if (!rawItem || !rawItem.nid) continue;
      const item = normalizeOoptRegistryItem(rawItem);
      const oldRow = existingMap.get(item.nid);

      if (!oldRow) {
        insertedCount++;
      } else if (detectChanges) {
        const diffs = getOoptKeyFieldDiffs(oldRow, item);
        if (diffs.length > 0) {
          changedCount++;
          insertChangeLogStmt.run(item.nid, JSON.stringify(diffs));
          const markRes = markBoundaryRefreshStmt.run(item.nid);
          boundariesMarkedForRefresh += markRes.changes;
        }
      }

      upsertStmt.run(item);
    }
  });

  transaction(rows);
  return { insertedCount, changedCount, boundariesMarkedForRefresh };
}

let activeOoptRegistrySyncPromise = null;

/**
 * Synchronizes full Russian Protected Areas registry (11 341+ records)
 */
export async function syncOoptRegistry(options = {}) {
  if (activeOoptRegistrySyncPromise) {
    console.log('[OOPT Service] ⏳ OOPT registry sync already in progress, attaching to active operation...');
    return activeOoptRegistrySyncPromise;
  }

  activeOoptRegistrySyncPromise = (async () => {
    console.log('[OOPT Service] 🌲 Starting download of Russian Protected Areas registry from карта.оцзк.рф...');
    const startTime = Date.now();

    try {
      const res = await client.get('/api/v1/oopt-selection/');
      const data = res.data;

      if (!data || !Array.isArray(data.rows)) {
        throw new Error('Invalid response structure from oopt-selection API');
      }

      const rows = data.rows;
      console.log(`[OOPT Service] 📥 Downloaded ${rows.length} records in ${((Date.now() - startTime) / 1000).toFixed(1)}s. Writing to SQLite...`);

      // Backup json file for offline guarantee (preserve FALLBACK_OOPT_GZ_PATH which has geocoded coords)
      try {
        const backupDir = path.resolve('data');
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        fs.writeFileSync(path.join(backupDir, 'oopt_registry_backup.json'), JSON.stringify(data, null, 2), 'utf8');
      } catch (e) {
        console.warn('[OOPT Service] ⚠️ Backup file write warning:', e.message);
      }

      const { insertedCount, changedCount, boundariesMarkedForRefresh } = applyOoptRegistrySyncRows(rows, { detectChanges: true });
      invalidateStatsCache();

      try {
        db.prepare(`
          INSERT INTO sync_metadata (key, value, updated_at)
          VALUES ('last_oopt_registry_sync', ?, CURRENT_TIMESTAMP)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
        `).run(new Date().toISOString());
      } catch (_) {}

      const totalInDb = db.prepare("SELECT COUNT(*) as count FROM oopt_registry").get().count;
      console.log(
        `[OOPT Service] ✅ Synced ${rows.length} records (new: ${insertedCount}, changed: ${changedCount}, boundaries queued for refresh: ${boundariesMarkedForRefresh})! Total in local DB: ${totalInDb} in ${((Date.now() - startTime) / 1000).toFixed(1)}s.`
      );
      try {
        syncPotaMatches();
      } catch (e) {
        console.warn('[OOPT Service] ⚠️ Auto POTA match error:', e.message);
      }
      return {
        success: true,
        count: rows.length,
        total: totalInDb,
        insertedCount,
        changedCount,
        boundariesMarkedForRefresh,
      };
    } catch (err) {
      console.error('[OOPT Service] ❌ Sync failed:', err.message);

      const existingCount = db.prepare("SELECT COUNT(*) as count FROM oopt_registry").get()?.count || 0;
      if (options.skipBackupRestoreIfPopulated && existingCount > 0) {
        return { success: false, skippedBackup: true, total: existingCount, error: err.message };
      }

      // Fallback: check if we have offline backup file (or compressed git-shipped fallback)
      const backupFile = path.resolve('data/oopt_registry_backup.json');
      let raw = null;
      let gzRaw = null;

      if (fs.existsSync(backupFile)) {
        try {
          raw = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
        } catch (_) {}
      }

      if (fs.existsSync(FALLBACK_OOPT_GZ_PATH)) {
        try {
          const decompressed = zlib.gunzipSync(fs.readFileSync(FALLBACK_OOPT_GZ_PATH));
          gzRaw = JSON.parse(decompressed.toString('utf8'));
        } catch (_) {}
      }

      // Always prefer the dataset with more rows (e.g. fresh git gz fallback vs old server backup)
      if (gzRaw && gzRaw.rows && Array.isArray(gzRaw.rows)) {
        if (!raw || !raw.rows || !Array.isArray(raw.rows) || gzRaw.rows.length >= raw.rows.length) {
          raw = gzRaw;
        }
      }

      if (raw && raw.rows && Array.isArray(raw.rows)) {
        console.log(`[OOPT Service] 🔄 Restoring ${raw.rows.length} records from local offline backup...`);
        try {
          const backupDir = path.resolve('data');
          if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
          fs.writeFileSync(backupFile, JSON.stringify(raw, null, 2), 'utf8');
        } catch (_) {}

        const { insertedCount, changedCount, boundariesMarkedForRefresh } = applyOoptRegistrySyncRows(raw.rows, { detectChanges: false });
        invalidateStatsCache();
        const totalInDb = db.prepare("SELECT COUNT(*) as count FROM oopt_registry").get().count;
        try {
          syncPotaMatches();
        } catch (e) {
          console.warn('[OOPT Service] ⚠️ Auto POTA match error:', e.message);
        }
        return {
          success: true,
          count: raw.rows.length,
          total: totalInDb,
          insertedCount,
          changedCount,
          boundariesMarkedForRefresh,
          fromBackup: true,
        };
      }
      throw err;
    }
  })();

  try {
    return await activeOoptRegistrySyncPromise;
  } finally {
    activeOoptRegistrySyncPromise = null;
  }
}

/**
 * Runs syncOoptRegistry() only if the last online sync is older than maxAgeDays (or never recorded).
 */
export async function syncOoptRegistryIfStale(maxAgeDays = 5) {
  try {
    const countRow = db.prepare("SELECT COUNT(*) as count FROM oopt_registry").get();
    if (!countRow || countRow.count === 0) {
      return syncOoptRegistry();
    }
    const meta = db.prepare("SELECT value, updated_at FROM sync_metadata WHERE key = 'last_oopt_registry_sync'").get();
    if (meta && (meta.value || meta.updated_at)) {
      const lastMs = Date.parse(meta.value || meta.updated_at);
      if (Number.isFinite(lastMs)) {
        const ageDays = (Date.now() - lastMs) / (24 * 60 * 60 * 1000);
        if (ageDays < maxAgeDays) {
          return { skipped: true, ageDays: Number(ageDays.toFixed(2)) };
        }
      }
    }
    return await syncOoptRegistry({ skipBackupRestoreIfPopulated: true });
  } catch (err) {
    console.warn('[OOPT Service] ⚠️ Periodic sync check failed:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Ensures OOPT registry has the complete dataset (at least 11 348 records).
 * Runs on bot startup if database is missing records or has fewer records than fallback gz.
 */
export function ensureOoptRegistryPopulated() {
  try {
    const countRow = db.prepare("SELECT COUNT(*) as count FROM oopt_registry").get();
    const currentCount = countRow ? countRow.count : 0;
    const coordsRow = db.prepare("SELECT COUNT(*) as count FROM oopt_registry WHERE lat IS NOT NULL AND lat != 0").get();
    const coordsCount = coordsRow ? coordsRow.count : 0;

    if (fs.existsSync(FALLBACK_OOPT_GZ_PATH)) {
      const decompressed = zlib.gunzipSync(fs.readFileSync(FALLBACK_OOPT_GZ_PATH));
      const gzRaw = JSON.parse(decompressed.toString('utf8'));
      const fallbackCount = (gzRaw && Array.isArray(gzRaw.rows)) ? gzRaw.rows.length : 0;

      if (fallbackCount > currentCount) {
        console.log(`[OOPT Service] 🔄 Upgrading OOPT registry from fallback dataset (${currentCount} -> ${fallbackCount} records)...`);
        
        const insertStmt = db.prepare(`
          INSERT INTO oopt_registry (
            nid, title, sig, sig_display, status, category, agency, ate, start_date, area, area_aquatory, area_protection_zone,
            lat, lon, bbox, profile, rf_subjects, rusoir_url, rusoir_name, cluster_count, clusters, details_fetched_at, updated_at
          ) VALUES (
            @nid, @title, @sig, @sig_display, @status, @category, @agency, @ate, @start_date, @area, @area_aquatory, @area_protection_zone,
            @lat, @lon, @bbox, @profile, @rf_subjects, @rusoir_url, @rusoir_name, @cluster_count, @clusters, @details_fetched_at, CURRENT_TIMESTAMP
          )
          ON CONFLICT(nid) DO UPDATE SET
            title = excluded.title,
            sig = excluded.sig,
            sig_display = excluded.sig_display,
            status = excluded.status,
            category = excluded.category,
            agency = excluded.agency,
            ate = excluded.ate,
            start_date = excluded.start_date,
            area = excluded.area,
            area_aquatory = excluded.area_aquatory,
            area_protection_zone = excluded.area_protection_zone,
            lat = CASE WHEN oopt_registry.lat IS NULL OR oopt_registry.lat = 0 THEN excluded.lat ELSE oopt_registry.lat END,
            lon = CASE WHEN oopt_registry.lon IS NULL OR oopt_registry.lon = 0 THEN excluded.lon ELSE oopt_registry.lon END,
            bbox = CASE WHEN oopt_registry.bbox IS NULL THEN excluded.bbox ELSE oopt_registry.bbox END,
            profile = CASE WHEN oopt_registry.profile IS NULL THEN excluded.profile ELSE oopt_registry.profile END,
            rf_subjects = CASE WHEN oopt_registry.rf_subjects IS NULL THEN excluded.rf_subjects ELSE oopt_registry.rf_subjects END,
            rusoir_url = CASE WHEN oopt_registry.rusoir_url IS NULL THEN excluded.rusoir_url ELSE oopt_registry.rusoir_url END,
            rusoir_name = CASE WHEN oopt_registry.rusoir_name IS NULL THEN excluded.rusoir_name ELSE oopt_registry.rusoir_name END,
            cluster_count = CASE WHEN oopt_registry.cluster_count IS NULL THEN excluded.cluster_count ELSE oopt_registry.cluster_count END,
            clusters = CASE WHEN oopt_registry.clusters IS NULL THEN excluded.clusters ELSE oopt_registry.clusters END,
            details_fetched_at = CASE WHEN oopt_registry.details_fetched_at IS NULL THEN excluded.details_fetched_at ELSE oopt_registry.details_fetched_at END
        `);

        const transaction = db.transaction((items) => {
          for (const item of items) {
            const { sig, display } = normalizeSig(item.sig, item.sig_display);
            insertStmt.run({
              nid: item.nid,
              title: cleanString(item.title),
              sig,
              sig_display: display,
              status: normalizeStatus(item.status),
              category: cleanString(item.category),
              agency: cleanString(item.agency),
              ate: cleanString(item.ate),
              start_date: item.start_date || null,
              area: typeof item.area === 'number' ? item.area : null,
              area_aquatory: typeof item.area_aquatory === 'number' ? item.area_aquatory : null,
              area_protection_zone: typeof item.area_protection_zone === 'number' ? item.area_protection_zone : null,
              lat: item.lat || null,
              lon: item.lon || null,
              bbox: item.bbox ? (typeof item.bbox === 'string' ? item.bbox : JSON.stringify(item.bbox)) : null,
              profile: item.profile || null,
              rf_subjects: item.rf_subjects || null,
              rusoir_url: item.rusoir_url || null,
              rusoir_name: item.rusoir_name || null,
              cluster_count: item.cluster_count || 0,
              clusters: item.clusters ? (typeof item.clusters === 'string' ? item.clusters : JSON.stringify(item.clusters)) : null,
              details_fetched_at: item.details_fetched_at || null
            });
          }
        });

        transaction(gzRaw.rows);

        // Also ensure data/oopt_registry_backup.json is updated
        try {
          const backupDir = path.resolve('data');
          if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
          fs.writeFileSync(path.join(backupDir, 'oopt_registry_backup.json'), JSON.stringify(gzRaw, null, 2), 'utf8');
        } catch (_) {}

        try {
          syncPotaMatches();
        } catch (e) {
          console.warn('[OOPT Service] ⚠️ Auto POTA match error on startup:', e.message);
        }

        const newCount = db.prepare("SELECT COUNT(*) as count FROM oopt_registry").get()?.count || 0;
        console.log(`[OOPT Service] ✅ OOPT registry successfully upgraded to ${newCount} records!`);
      } else if (coordsCount < 5000 && fallbackCount > 0) {
        console.log(`[OOPT Service] 🔄 Backfilling missing coordinates in OOPT registry (${coordsCount} / ${fallbackCount} have coords)...`);
        const updateCoordsStmt = db.prepare(`
          UPDATE oopt_registry
          SET lat = CASE WHEN lat IS NULL OR lat = 0 THEN @lat ELSE lat END,
              lon = CASE WHEN lon IS NULL OR lon = 0 THEN @lon ELSE lon END,
              bbox = CASE WHEN bbox IS NULL THEN @bbox ELSE bbox END,
              profile = CASE WHEN profile IS NULL THEN @profile ELSE profile END,
              rf_subjects = CASE WHEN rf_subjects IS NULL THEN @rf_subjects ELSE rf_subjects END,
              rusoir_url = CASE WHEN rusoir_url IS NULL THEN @rusoir_url ELSE rusoir_url END,
              rusoir_name = CASE WHEN rusoir_name IS NULL THEN @rusoir_name ELSE rusoir_name END,
              cluster_count = CASE WHEN cluster_count IS NULL THEN @cluster_count ELSE cluster_count END,
              clusters = CASE WHEN clusters IS NULL THEN @clusters ELSE clusters END,
              details_fetched_at = CASE WHEN details_fetched_at IS NULL THEN @details_fetched_at ELSE details_fetched_at END
          WHERE nid = @nid
        `);
        const tx = db.transaction((rows) => {
          for (const r of rows) {
            updateCoordsStmt.run({
              nid: r.nid,
              lat: r.lat || null,
              lon: r.lon || null,
              bbox: r.bbox ? (typeof r.bbox === 'string' ? r.bbox : JSON.stringify(r.bbox)) : null,
              profile: r.profile || null,
              rf_subjects: r.rf_subjects || null,
              rusoir_url: r.rusoir_url || null,
              rusoir_name: r.rusoir_name || null,
              cluster_count: r.cluster_count || 0,
              clusters: r.clusters ? (typeof r.clusters === 'string' ? r.clusters : JSON.stringify(r.clusters)) : null,
              details_fetched_at: r.details_fetched_at || null
            });
          }
        });
        tx(gzRaw.rows);
        const updatedCoords = db.prepare("SELECT COUNT(*) as count FROM oopt_registry WHERE lat IS NOT NULL AND lat != 0").get()?.count || 0;
        console.log(`[OOPT Service] ✅ Backfilled coordinates: ${updatedCoords} / ${fallbackCount} now have valid geo-points!`);
        try {
          syncPotaMatches();
        } catch (_) {}
      }
    }
    invalidateStatsCache();
  } catch (err) {
    console.warn('[OOPT Service] ⚠️ Could not auto-populate OOPT registry on startup:', err.message);
  }
}

const GENERIC_DESCRIPTORS = new Set([
  'заповедник', 'заказник', 'нацпарк', 'парк', 'памятник', 'природы', 'оопт',
  'природный', 'государственный', 'биосферный', 'комплексный', 'биологический',
  'лесопарк', 'урочище', 'ботанический', 'дендрологический'
]);

function getSearchStem(word) {
  const w = word.trim().toLowerCase();
  if (w.length <= 3) return w;
  return w
    .replace(/(ск(ий|ого|ому|им|ом|ая|ой|ую|ое|ие|их|ими)?)$/i, 'ск')
    .replace(/(н(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых|ыми)?)$/i, 'н')
    .replace(/(ов(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых|ыми)?)$/i, 'ов')
    .replace(/(ев(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых|ыми)?)$/i, 'ев')
    .replace(/(ин(ый|ого|ому|ым|ом|ая|ой|ую|ое|ые|ых|ыми)?)$/i, 'ин')
    .replace(/(ий|ый|ой|ей|ай|яя|ее|ое|ые|ие|ая|у|ю|е|о|а|я|ы|и|ом|ем|ам|ям|ами|ями|ах|ях)$/i, '');
}

/**
 * Paginated query for Russian Protected Areas
 */
export function getOoptList({
  page = 1,
  limit = 20,
  search = '',
  sig = '',
  category = '',
  status = '',
  region = '',
  pota = '',
  sort = '',
  min_area = '',
} = {}) {
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const offset = (pageNum - 1) * limitNum;

  const baseConditions = [];
  const baseParams = [];
  let searchOrderParams = [];
  let isSearchActive = false;

  if (search && search.trim()) {
    isSearchActive = true;
    const rawTokens = search.trim().split(/\s+/).filter(Boolean);
    const tokensInfo = rawTokens.map(t => {
      const isNum = /^\d+$/.test(t);
      const stem = getSearchStem(t);
      const isGeneric = GENERIC_DESCRIPTORS.has(t.toLowerCase()) || GENERIC_DESCRIPTORS.has(stem);
      return { token: t, stem, isNum, isGeneric };
    });

    const buildTokenConditions = (tokensList) => {
      const conds = [];
      const parms = [];
      for (const info of tokensList) {
        if (info.isNum) {
          conds.push(`(nid = ? OR title LIKE ? OR pota_ref LIKE ? OR pota_name LIKE ?)`);
          const term = `%${info.token}%`;
          parms.push(parseInt(info.token, 10), term, term, term);
        } else {
          conds.push(`(title LIKE ? OR category LIKE ? OR pota_ref LIKE ? OR pota_name LIKE ?)`);
          const term = `%${info.stem}%`;
          parms.push(term, term, term, term);
        }
      }
      return { conds, parms };
    };

    const { conds: allConds, parms: allParms } = buildTokenConditions(tokensInfo);
    let chosenConds = allConds;
    let chosenParms = allParms;

    if (tokensInfo.length > 1) {
      const testSql = `SELECT 1 FROM oopt_registry WHERE ${allConds.join(' AND ')} LIMIT 1`;
      const testMatch = db.prepare(testSql).get(...allParms);
      if (!testMatch) {
        const distinctTokens = tokensInfo.filter(t => !t.isGeneric);
        if (distinctTokens.length > 0 && distinctTokens.length < tokensInfo.length) {
          const { conds: fallbackConds, parms: fallbackParms } = buildTokenConditions(distinctTokens);
          chosenConds = fallbackConds;
          chosenParms = fallbackParms;
        }
      }
    }

    baseConditions.push(...chosenConds);
    baseParams.push(...chosenParms);
    searchOrderParams = [`${search.trim()}%`, `%${search.trim()}%`];
  }

  if (category && category.trim()) {
    baseConditions.push(`category = ?`);
    baseParams.push(category.trim());
  }

  if (status && status.trim()) {
    const st = status.trim().toLowerCase();
    if (st === 'active' || st === 'действующий') {
      baseConditions.push(`status = 'действующий'`);
    } else if (st === 'reorganized' || st === 'реорганизованный') {
      baseConditions.push(`status = 'реорганизованный'`);
    } else if (st === 'planned' || st === 'перспективный' || st === 'проектируемый') {
      baseConditions.push(`(status = 'перспективный' OR status = 'проектируемый')`);
    } else if (st === 'placeholder_link' || st === 'placeholder') {
      baseConditions.push(`(nid > 66061 OR rusoir_url LIKE '%карта.оцзк%') AND (rusoir_url IS NULL OR rusoir_url = '' OR rusoir_url LIKE '%карта.оцзк%')`);
    } else if (st === 'queued') {
      baseConditions.push(`pota_ref IS NULL AND pota_status = 'submitted'`);
    } else {
      baseConditions.push(`status = ?`);
      baseParams.push(st);
    }
  }

  if (region && region.trim()) {
    const regTrim = region.trim();
    const regLower = regTrim.toLowerCase();
    if (regLower.includes('ненецк') && !regLower.includes('ямал')) {
      baseConditions.push(`(ate LIKE ? AND ate NOT LIKE '%Ямало-Ненецк%')`);
      baseParams.push(`%${regTrim}%`);
    } else if (regLower.includes('омск') && !regLower.includes('томск') && !regLower.includes('костром')) {
      baseConditions.push(`(ate LIKE ? AND ate NOT LIKE '%Томск%' AND ate NOT LIKE '%Костром%')`);
      baseParams.push(`%${regTrim}%`);
    } else {
      baseConditions.push(`ate LIKE ?`);
      baseParams.push(`%${regTrim}%`);
    }
  } else if (!search || !search.trim()) {
    // When browsing the general POTA candidates pool (no specific search/region),
    // exclude conflict regions where POTA submissions are not accepted per coordinator request.
    baseConditions.push(`(ate NOT LIKE '%Крым%' AND ate NOT LIKE '%Севастополь%' AND ate NOT LIKE '%Донецк%' AND ate NOT LIKE '%Луганск%' AND ate NOT LIKE '%Запорож%' AND ate NOT LIKE '%Херсон%')`);
  }

  const conditions = [...baseConditions];
  const params = [...baseParams];

  if (sig && sig.trim()) {
    conditions.push(`sig = ?`);
    params.push(sig.trim().toLowerCase());
  }

  if (pota === 'in_pota' || pota === '1' || pota === 'true') {
    conditions.push(`pota_ref IS NOT NULL`);
  } else if (pota === 'not_in_pota' || pota === '0') {
    conditions.push(`pota_ref IS NULL`);
  } else if (pota === 'queued') {
    conditions.push(`pota_ref IS NULL AND pota_status = 'submitted'`);
  } else if (pota === 'candidate') {
    conditions.push(`pota_ref IS NULL AND (pota_status IS NULL OR pota_status != 'submitted') AND (is_duplicate = 0 OR is_duplicate IS NULL)`);
  } else if (pota === 'placeholder_link' || pota === 'placeholder') {
    conditions.push(`(nid > 66061 OR rusoir_url LIKE '%карта.оцзк%') AND (rusoir_url IS NULL OR rusoir_url = '' OR rusoir_url LIKE '%карта.оцзк%')`);
  }

  if (min_area && !isNaN(parseFloat(min_area))) {
    conditions.push(`area >= ?`);
    params.push(parseFloat(min_area));
  }

  const baseWhereClause = baseConditions.length > 0 ? `WHERE ${baseConditions.join(' AND ')}` : '';
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  // 1. Total count matching criteria
  const countSql = `SELECT COUNT(*) as total FROM oopt_registry ${whereClause}`;
  const total = db.prepare(countSql).get(...params).total;

  // Dynamic sorting (area_desc, area_asc, name_asc, name_desc, default)
  let orderByClause = '';
  let useSearchOrder = false;

  if (sort === 'area_desc' || sort === 'area') {
    orderByClause = 'ORDER BY (area IS NULL OR area <= 0), area DESC, title ASC';
  } else if (sort === 'area_asc') {
    orderByClause = 'ORDER BY (area IS NULL OR area <= 0), area ASC, title ASC';
  } else if (sort === 'name_desc' || sort === 'title_desc') {
    orderByClause = 'ORDER BY title DESC';
  } else if (sort === 'name_asc' || sort === 'title_asc') {
    orderByClause = 'ORDER BY title ASC';
  } else {
    // Default order: search relevance (if active), then federal/regional significance, then title
    useSearchOrder = isSearchActive;
    orderByClause = `
      ORDER BY 
        ${isSearchActive ? `CASE WHEN title LIKE ? THEN 1 WHEN title LIKE ? THEN 2 ELSE 3 END,` : ''}
        CASE sig WHEN 'federal' THEN 1 WHEN 'regional' THEN 2 ELSE 3 END,
        title ASC
    `;
  }

  // 2. Paginated rows
  const selectSql = `
    SELECT 
      nid, title, sig, sig_display, status, category, agency, ate, start_date, area,
      lat, lon, profile, pota_ref, pota_name, pota_status, pota_submitted_at, pota_submitted_by,
      rusoir_url, rusoir_name, cluster_count, clusters
    FROM oopt_registry
    ${whereClause}
    ${orderByClause}
    LIMIT ? OFFSET ?
  `;
  const queryParams = useSearchOrder
    ? [...params, ...searchOrderParams, limitNum, offset]
    : [...params, limitNum, offset];

  const rows = db.prepare(selectSql).all(...queryParams).map(r => {
    const isReorganized = r.status && r.status.toLowerCase() !== 'действующий';
    const parentPota = isReorganized ? findParentPotaPark(r.title, r.ate) : null;
    return {
      ...r,
      pota_restricted: isPotaRestrictedAte(r.ate),
      is_reorganized: isReorganized,
      parent_pota: parentPota
    };
  });

  // 3. Stats by significance (dynamic based on base filters)
  const globalStats = getOoptStats();
  
  const dynStatsSql = `
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN sig = 'federal' THEN 1 ELSE 0 END) as federal,
      SUM(CASE WHEN sig = 'regional' THEN 1 ELSE 0 END) as regional,
      SUM(CASE WHEN sig = 'local' THEN 1 ELSE 0 END) as local,
      SUM(CASE WHEN pota_ref IS NOT NULL THEN 1 ELSE 0 END) as inPota
    FROM oopt_registry
    ${baseWhereClause}
  `;
  const dynStats = db.prepare(dynStatsSql).get(...baseParams);

  const stats = {
    ...globalStats,
    total: dynStats.total || 0,
    federal: dynStats.federal || 0,
    regional: dynStats.regional || 0,
    local: dynStats.local || 0,
    inPota: dynStats.inPota || 0,
  };

  return {
    rows,
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum) || 1,
    stats,
  };
}

/**
 * Returns overall statistics, regions, and distinct categories
 */
export function getOoptStats() {
  const existingCached = getCachedStats();
  if (existingCached) {
    return existingCached;
  }

  const restrictedCondition = "(ate NOT LIKE '%Крым%' AND ate NOT LIKE '%Севастополь%' AND ate NOT LIKE '%Донецк%' AND ate NOT LIKE '%Луганск%' AND ate NOT LIKE '%Запорож%' AND ate NOT LIKE '%Херсон%')";

  const totalAll = db.prepare("SELECT COUNT(*) as count FROM oopt_registry").get()?.count || 0;
  const total = db.prepare(`SELECT COUNT(*) as count FROM oopt_registry WHERE ${restrictedCondition}`).get()?.count || 0;
  const federal = db.prepare(`SELECT COUNT(*) as count FROM oopt_registry WHERE sig = 'federal' AND ${restrictedCondition}`).get()?.count || 0;
  const regional = db.prepare(`SELECT COUNT(*) as count FROM oopt_registry WHERE sig = 'regional' AND ${restrictedCondition}`).get()?.count || 0;
  const local = db.prepare(`SELECT COUNT(*) as count FROM oopt_registry WHERE sig = 'local' AND ${restrictedCondition}`).get()?.count || 0;
  const inPota = db.prepare("SELECT COUNT(*) as count FROM oopt_registry WHERE pota_ref IS NOT NULL").get()?.count || 0;
  const queued = db.prepare(`SELECT COUNT(*) as count FROM oopt_registry WHERE pota_ref IS NULL AND pota_status = 'submitted' AND ${restrictedCondition}`).get()?.count || 0;
  const reorganized = db.prepare(`SELECT COUNT(*) as count FROM oopt_registry WHERE status = 'реорганизованный' AND ${restrictedCondition}`).get()?.count || 0;
  const restrictedCount = totalAll - total;

  const categories = db.prepare(`
    SELECT category, COUNT(*) as count 
    FROM oopt_registry 
    WHERE category IS NOT NULL AND category != '' AND ${restrictedCondition}
    GROUP BY category 
    ORDER BY count DESC
    LIMIT 25
  `).all();

  // Extract clean regions list for filter dropdowns
  const rawAte = db.prepare("SELECT DISTINCT ate FROM oopt_registry WHERE ate IS NOT NULL AND ate != ''").all();
  const regionSet = new Set();
  const restrictedSet = new Set();
  for (const row of rawAte) {
    let s = row.ate;
    if (s.includes('(')) {
      s = s.split('(')[0].trim();
    }
    const parts = s.split(/,\s*/);
    for (const p of parts) {
      const clean = p.trim();
      if (clean.length > 2) {
        if (isPotaRestrictedAte(clean)) {
          restrictedSet.add(clean);
        } else {
          regionSet.add(clean);
        }
      }
    }
  }
  const regions = Array.from(regionSet).sort((a, b) => a.localeCompare(b, 'ru'));
  const restrictedRegions = Array.from(restrictedSet).sort((a, b) => a.localeCompare(b, 'ru'));

  // Compute existing POTA park counts for each region (considering both POTA catalog and linked oopt_registry entries)
  const potaParks = getRussianPotaParks();
  let dbRegionMap = {};
  try {
    const dbPotaCounts = db.prepare(`
      SELECT ate, COUNT(DISTINCT pota_ref) as cnt 
      FROM oopt_registry 
      WHERE pota_ref IS NOT NULL AND pota_ref != '' 
      GROUP BY ate
    `).all();
    for (const row of dbPotaCounts) {
      if (!row.ate) continue;
      const parts = row.ate.split('(')[0].split(/,\s*/);
      for (const p of parts) {
        const clean = p.trim();
        if (clean.length > 2) {
          dbRegionMap[clean] = (dbRegionMap[clean] || 0) + row.cnt;
        }
      }
    }
  } catch (_) {}

  const regionPotaCounts = {};
  for (const r of regions) {
    const code = getPotaLocationCode(r);
    let fromPota = 0;
    if (code) {
      fromPota = potaParks.filter(p => {
        const pReg = (p.region || '').split(',').map(s => s.trim());
        return pReg.includes(code);
      }).length;
    }
    const fromDb = dbRegionMap[r] || 0;
    regionPotaCounts[r] = Math.max(fromPota, fromDb);
  }

  const potaRuTotal = potaParks.length;
  const uniqueMatchedPota = new Set(
    db.prepare("SELECT DISTINCT pota_ref FROM oopt_registry WHERE pota_ref IS NOT NULL").all().map(r => r.pota_ref)
  ).size;
  const unmatchedPotaCount = Math.max(0, potaRuTotal - uniqueMatchedPota);

  let placeholderLinksCount = 0;
  try {
    placeholderLinksCount = db.prepare("SELECT COUNT(*) as count FROM oopt_registry WHERE (nid > 66061 OR rusoir_url LIKE '%карта.оцзк%') AND (rusoir_url IS NULL OR rusoir_url = '' OR rusoir_url LIKE '%карта.оцзк%')").get()?.count || 0;
  } catch (_) {}

  const computedStats = {
    total,
    totalAll,
    restrictedCount,
    federal,
    regional,
    local,
    inPota,
    queued,
    placeholderLinksCount,
    potaRuTotal,
    unmatchedPotaCount,
    reorganized,
    categories,
    regions,
    restrictedRegions,
    regionPotaCounts,
  };
  setCachedStats(computedStats);
  return computedStats;
}

export function getRegionalPotaStats() {
  const parks = getRussianPotaParks();
  let ooptRows = [];
  try {
    ooptRows = db.prepare("SELECT ate, COUNT(*) as cnt FROM oopt_registry WHERE ate IS NOT NULL AND ate != '' GROUP BY ate").all();
  } catch (err) {
    console.warn('[OOPT Service] ⚠️ Failed to query oopt_registry counts:', err.message);
  }

  let candRows = [];
  try {
    candRows = db.prepare("SELECT ate, COUNT(*) as cnt FROM oopt_registry WHERE pota_ref IS NULL AND (pota_status IS NULL OR pota_status != 'submitted') AND (is_duplicate = 0 OR is_duplicate IS NULL) AND lat IS NOT NULL AND lat != 0 AND lon IS NOT NULL AND lon != 0 AND LOWER(status) = 'действующий' AND (sig IS NULL OR sig != 'local') GROUP BY ate").all();
  } catch (err) {
    console.warn('[OOPT Service] ⚠️ Failed to query candidate counts:', err.message);
  }

  let queuedRows = [];
  try {
    queuedRows = db.prepare("SELECT ate, COUNT(*) as cnt FROM oopt_registry WHERE pota_ref IS NULL AND pota_status = 'submitted' AND (is_duplicate = 0 OR is_duplicate IS NULL) AND lat IS NOT NULL AND lat != 0 AND lon IS NOT NULL AND lon != 0 GROUP BY ate").all();
  } catch (err) {
    console.warn('[OOPT Service] ⚠️ Failed to query queued counts:', err.message);
  }

  let matchedRefs = new Set();
  try {
    const mRows = db.prepare('SELECT DISTINCT pota_ref FROM oopt_registry WHERE pota_ref IS NOT NULL').all();
    matchedRefs = new Set(mRows.map(r => r.pota_ref));
  } catch (err) {
    console.warn('[OOPT Service] ⚠️ Failed to query matched pota_refs:', err.message);
  }

  const regionMap = new Map();
  for (const [code, name] of Object.entries(POTA_LOCATION_CANONICAL)) {
    const isRestricted = isPotaRestrictedAte(name) || ['RU-CR', 'RU-SE', 'RU-DN', 'RU-LN2', 'RU-ZP', 'RU-HR'].includes(code);
    const dx = getDxEntity(name);
    let entityGroup = 'europe';
    if (isRestricted) {
      entityGroup = 'restricted';
    } else if (dx.includes('Asiatic')) {
      entityGroup = 'asia';
    } else {
      entityGroup = 'europe';
    }

    regionMap.set(code, {
      code,
      name,
      dxEntity: dx,
      entityGroup,
      zone: entityGroup,
      totalParks: 0,
      matchedParks: 0,
      unmatchedParks: 0,
      candidatesCount: 0,
      queuedCount: 0,
      activatedParks: 0,
      unactivatedParks: 0,
      activationRate: 0,
      totalActivations: 0,
      totalQsos: 0,
      ooptCandidates: 0,
      coverageRate: 0,
      diplomaStatus: 'zero',
      diplomaStatusText: '0% (нет парков)',
      isRestricted
    });
  }

  let overallActivated = 0;
  let overallActivations = 0;
  let overallQsos = 0;

  for (const p of parks) {
    const isAct = (p.activations || 0) > 0;
    const isMatched = matchedRefs.has(p.reference);
    if (isAct) overallActivated++;
    overallActivations += (p.activations || 0);
    overallQsos += (p.qsos || 0);

    const codes = (p.region || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
    for (const c of codes) {
      const canonicalCode = (c === 'RU-BA' ? 'RU-BK' : (c === 'RU-CE' ? 'RU-CN' : (c === 'RU-IR' ? 'RU-IK' : c)));
      if (regionMap.has(canonicalCode)) {
        const item = regionMap.get(canonicalCode);
        item.totalParks += 1;
        if (isMatched) item.matchedParks += 1;
        else item.unmatchedParks += 1;
        if (isAct) item.activatedParks += 1;
        item.totalActivations += (p.activations || 0);
        item.totalQsos += (p.qsos || 0);
      }
    }
  }

  function isRegionAteMatch(code, item, a) {
    if (code === 'RU-MC') {
      return a.startsWith('москва') && !a.includes('московская');
    }
    if (code === 'RU-MS') {
      return a.includes('московская');
    }
    if (code === 'RU-SP') {
      return a.includes('санкт-петербург') && !a.includes('ленинградская');
    }
    if (code === 'RU-LN') {
      return a.includes('ленинградская');
    }
    if (code === 'RU-KM') {
      return a.includes('ханты-мансийский');
    }
    if (code === 'RU-NN') {
      return a.includes('ненецкий') && !a.includes('ямало-ненецкий');
    }
    if (code === 'RU-YN') {
      return a.includes('ямало-ненецкий') || a.includes('ямал');
    }
    if (code === 'RU-FJ') {
      return false; // Handled separately via direct title queries
    }
    if (code === 'RU-OM') {
      return a.includes('омская') && !a.includes('томская') && !a.includes('костромская');
    }
    if (code === 'RU-AL') {
      return a.includes('алтайский');
    }
    if (code === 'RU-GA') {
      return a.includes('алтай') && !a.includes('алтайский');
    }
    if (code === 'RU-SL') {
      return a.includes('сахалин');
    }
    if (code === 'RU-SK') {
      return (a.includes('якутия') || a.includes('саха')) && !a.includes('сахалин');
    }
    if (code === 'RU-NZ') {
      return a.includes('нижегородская');
    }
    if (code === 'RU-NG') {
      return a.includes('новгородская') && !a.includes('нижегородская');
    }
    if (code === 'RU-BL') {
      return a.includes('белгородская');
    }
    return a.includes(item.name.toLowerCase());
  }

  // Exact territorial matching against oopt_registry ATE
  for (const row of ooptRows) {
    const a = (row.ate || '').toLowerCase();
    for (const [code, item] of regionMap.entries()) {
      if (item.isRestricted) continue;
      if (isRegionAteMatch(code, item, a)) {
        item.ooptCandidates += row.cnt;
      }
    }
  }

  // Exact territorial matching for active candidate points (grey markers on map)
  for (const row of candRows) {
    const a = (row.ate || '').toLowerCase();
    for (const [code, item] of regionMap.entries()) {
      if (item.isRestricted) continue;
      if (isRegionAteMatch(code, item, a)) {
        item.candidatesCount += row.cnt;
      }
    }
  }

  // Exact territorial matching for queued points (blue markers on map)
  for (const row of queuedRows) {
    const a = (row.ate || '').toLowerCase();
    for (const [code, item] of regionMap.entries()) {
      if (item.isRestricted) continue;
      if (isRegionAteMatch(code, item, a)) {
        item.queuedCount += row.cnt;
      }
    }
  }

  // Handle Franz Josef Land (RU-FJ) whose OOPT records are listed under Arkhangelsk ATE but belong to RU-FJ
  const fjItem = regionMap.get('RU-FJ');
  if (fjItem) {
    const fjTotal = db.prepare("SELECT COUNT(*) as cnt FROM oopt_registry WHERE title LIKE '%Франца-Иосифа%' OR title LIKE '%Русская Арктика%'").get()?.cnt || 0;
    const fjCand = db.prepare("SELECT COUNT(*) as cnt FROM oopt_registry WHERE (title LIKE '%Франца-Иосифа%' OR title LIKE '%Русская Арктика%') AND pota_ref IS NULL AND (pota_status IS NULL OR pota_status != 'submitted') AND (is_duplicate = 0 OR is_duplicate IS NULL) AND LOWER(status) = 'действующий'").get()?.cnt || 0;
    const fjQueued = db.prepare("SELECT COUNT(*) as cnt FROM oopt_registry WHERE (title LIKE '%Франца-Иосифа%' OR title LIKE '%Русская Арктика%') AND pota_ref IS NULL AND pota_status = 'submitted' AND (is_duplicate = 0 OR is_duplicate IS NULL)").get()?.cnt || 0;
    fjItem.ooptCandidates = fjTotal;
    fjItem.candidatesCount = fjCand;
    fjItem.queuedCount = fjQueued;

    // Deduct from Arkhangelsk (RU-AR) to avoid double counting
    const arItem = regionMap.get('RU-AR');
    if (arItem) {
      arItem.ooptCandidates = Math.max(0, arItem.ooptCandidates - fjTotal);
      arItem.candidatesCount = Math.max(0, arItem.candidatesCount - fjCand);
      arItem.queuedCount = Math.max(0, arItem.queuedCount - fjQueued);
    }
  }

  // Special case: Franz Josef Land (RU-FJ) is covered by 1 mega-reserve (RU-0065 Russian Arctic)
  if (regionMap.has('RU-FJ')) {
    const fj = regionMap.get('RU-FJ');
    if (fj.ooptCandidates === 0) fj.ooptCandidates = 1;
  }

  const regionsList = [];
  let zeroParkCount = 0;
  let under10ParksCount = 0;
  let totalPotentialParks = 0;
  let matureRegionsCount = 0;
  let lowCoverageCount = 0;

  for (const item of regionMap.values()) {
    item.unactivatedParks = item.totalParks - item.activatedParks;
    item.activationRate = item.totalParks > 0 ? Math.round((item.activatedParks / item.totalParks) * 100) : 0;
    
    // POTA Coverage of Region's Nature Reserves
    const totalPotential = Math.max(item.totalParks, item.ooptCandidates);
    item.coverageRate = totalPotential > 0 ? Number(Math.min(100, Math.round((item.totalParks / totalPotential) * 100))) : 0;

    // Diploma Maturity / Completeness Status (per coordinator Manu R2BBX)
    if (item.isRestricted) {
      item.diplomaStatus = 'restricted';
      item.diplomaStatusText = 'Недоступно';
    } else if (item.totalParks === 0) {
      item.diplomaStatus = 'zero';
      item.diplomaStatusText = '0 парков (требует создания)';
    } else if (item.coverageRate >= 80) {
      item.diplomaStatus = 'mature';
      item.diplomaStatusText = 'Зрелый регион (≥80% ООПТ)';
    } else if (item.coverageRate >= 40) {
      item.diplomaStatus = 'medium';
      item.diplomaStatusText = 'Среднее покрытие (40–79%)';
    } else if (item.coverageRate >= 10) {
      item.diplomaStatus = 'growing';
      item.diplomaStatusText = 'Начальное покрытие (10–39%)';
    } else {
      item.diplomaStatus = 'initial';
      item.diplomaStatusText = 'Слабое (<10%) — ранняя стадия';
    }

    const isUnder10 = !item.isRestricted && item.totalParks < 10 && !EXCLUDED_UNDER10_REGIONS.includes(item.code) && item.coverageRate < 100;
    item.isUnder10 = isUnder10;

    if (!item.isRestricted) {
      totalPotentialParks += totalPotential;
      if (item.totalParks === 0) zeroParkCount++;
      if (isUnder10) under10ParksCount++;
      if (item.coverageRate >= 70) matureRegionsCount++;
      if (item.totalParks > 0 && item.coverageRate < 20) lowCoverageCount++;
    }

    regionsList.push(item);
  }

  regionsList.sort((a, b) => {
    if (a.isRestricted !== b.isRestricted) return a.isRestricted ? 1 : -1;
    if (a.totalParks !== b.totalParks) return a.totalParks - b.totalParks;
    return a.name.localeCompare(b.name, 'ru');
  });

  const overallCoverageRate = totalPotentialParks > 0 ? Number(((parks.length / totalPotentialParks) * 100).toFixed(1)) : 0;

  return {
    summary: {
      totalParks: parks.length,
      activatedParks: overallActivated,
      unactivatedParks: parks.length - overallActivated,
      activationRate: parks.length > 0 ? Number(((overallActivated / parks.length) * 100).toFixed(1)) : 0,
      totalActivations: overallActivations,
      totalQsos: overallQsos,
      zeroParkCount,
      under10ParksCount,
      totalRegions: regionsList.filter(r => !r.isRestricted).length,
      totalPotentialParks,
      totalQueued: regionsList.reduce((acc, r) => acc + (r.queuedCount || 0), 0),
      totalCandidates: regionsList.reduce((acc, r) => acc + (r.candidatesCount || 0), 0),
      overallCoverageRate,
      matureRegionsCount,
      lowCoverageCount
    },
    regions: regionsList
  };
}

/**
 * Fetches and caches full detail card for a specific ООПТ (coordinates, documents, legal acts)
 */
export async function getOoptDetails(nid) {
  const numNid = parseInt(nid, 10);
  if (!numNid) throw new Error('Invalid NID');

  const row = db.prepare("SELECT * FROM oopt_registry WHERE nid = ?").get(numNid);
  if (!row) throw new Error('ООПТ не найдено в базе');

  let details = { ...row };

  // Normalize any Spherical Mercator meters coordinates
  if (details.lat !== null && details.lon !== null && (Math.abs(details.lat) > 90 || Math.abs(details.lon) > 180)) {
    const wgs = epsg3857ToWgs84(details.lon, details.lat);
    details.lat = wgs.lat;
    details.lon = wgs.lon;
    try {
      db.prepare('UPDATE oopt_registry SET lat = ?, lon = ? WHERE nid = ?').run(wgs.lat, wgs.lon, numNid);
    } catch (_) {}
  }

  // Fetch live detail from API if coordinates/bbox are missing OR documents/regimes are not yet cached in SQLite
  const needsCoordsOrBbox = details.lat === null || details.lon === null || details.lat === 0 || details.lon === 0 || !details.bbox;
  const needsDocsOrRegime = row.documents === null || row.documents === undefined;

  if (needsCoordsOrBbox || needsDocsOrRegime) {
    try {
      const res = await client.get(`/api/v1/oopt/${numNid}/`, { timeout: 5000 });
      const ext = res.data;
      if (ext) {
        let extLat = null;
        let extLon = null;
        if (Array.isArray(ext.center) && ext.center.length === 2) {
          // In center: [lon, lat]
          extLon = Number(ext.center[0]) || null;
          extLat = Number(ext.center[1]) || null;
          if (extLon !== null && extLat !== null && (Math.abs(extLon) > 180 || Math.abs(extLat) > 90)) {
            const wgs = epsg3857ToWgs84(extLon, extLat);
            extLat = wgs.lat;
            extLon = wgs.lon;
          }
        }

        let bboxArr = ext.bbox;
        if (Array.isArray(bboxArr) && bboxArr.length === 4 && (Math.abs(bboxArr[0]) > 180 || Math.abs(bboxArr[1]) > 90)) {
          const sw = epsg3857ToWgs84(bboxArr[0], bboxArr[1]);
          const ne = epsg3857ToWgs84(bboxArr[2], bboxArr[3]);
          bboxArr = [sw.lon, sw.lat, ne.lon, ne.lat];
        }
        const extBboxStr = bboxArr ? JSON.stringify(bboxArr) : null;
        const extRfSubjStr = Array.isArray(ext.rf_subjects) && ext.rf_subjects.length > 0 ? ext.rf_subjects.join(', ') : null;

        // Preserve already validated/reconciled coordinates and bbox when only backfilling documents/regimes
        const finalLat = (details.lat !== null && details.lat !== 0) ? details.lat : extLat;
        const finalLon = (details.lon !== null && details.lon !== 0) ? details.lon : extLon;
        const finalBbox = row.bbox || extBboxStr;
        const finalProfile = ext.profile || row.profile || null;
        const finalRfSubj = extRfSubjStr || row.rf_subjects || null;

        const docsArray = Array.isArray(ext.documents) ? ext.documents : [];
        const docsJson = JSON.stringify(docsArray);
        const regimeAllowed = ext.regime_allowed == null
          ? null
          : (typeof ext.regime_allowed === 'string' ? (ext.regime_allowed.trim() || null) : JSON.stringify(ext.regime_allowed));
        const regimeForbidden = ext.regime_forbidden == null
          ? null
          : (typeof ext.regime_forbidden === 'string' ? (ext.regime_forbidden.trim() || null) : JSON.stringify(ext.regime_forbidden));

        db.prepare(`
          UPDATE oopt_registry 
          SET lat = ?, lon = ?, bbox = ?, profile = ?, rf_subjects = ?,
              documents = ?, regime_allowed = ?, regime_forbidden = ?,
              details_fetched_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
          WHERE nid = ?
        `).run(finalLat, finalLon, finalBbox, finalProfile, finalRfSubj, docsJson, regimeAllowed, regimeForbidden, numNid);

        details.lat = finalLat;
        details.lon = finalLon;
        details.bbox = finalBbox;
        details.profile = finalProfile;
        details.rf_subjects = finalRfSubj;
        details.documents = docsArray;
        details.regime_allowed = regimeAllowed;
        details.regime_forbidden = regimeForbidden;
      }
    } catch (e) {
      console.warn(`[OOPT Service] ⚠️ Could not fetch live details for NID ${numNid} from карта.оцзк.рф:`, e.message);
    }
  }

  // Automatic coordinate fallback & direct RusOIR ground enrichment
  if (!details.rusoir_url) {
    try {
      const rusoir = await fetchCoordsFromRusoir(row.title, row.ate, row.category);
      if (rusoir && rusoir.rusoirUrl) {
        const needCoords = (details.lat === null || details.lon === null || details.lat === 0 || details.lon === 0) && rusoir.lat && rusoir.lon;
        if (needCoords) {
          db.prepare(`
            UPDATE oopt_registry 
            SET lat = ?, lon = ?, rusoir_url = ?, rusoir_name = ?, updated_at = CURRENT_TIMESTAMP
            WHERE nid = ?
          `).run(rusoir.lat, rusoir.lon, rusoir.rusoirUrl, rusoir.groundName, numNid);
          details.lat = rusoir.lat;
          details.lon = rusoir.lon;
          console.log(`[OOPT Service] 🌲 Coordinates & URL resolved from RusOIR for "${row.title}" (NID ${numNid}): ${rusoir.lat}, ${rusoir.lon} -> ${rusoir.rusoirUrl}`);
        } else {
          db.prepare(`
            UPDATE oopt_registry 
            SET rusoir_url = ?, rusoir_name = ?, updated_at = CURRENT_TIMESTAMP
            WHERE nid = ?
          `).run(rusoir.rusoirUrl, rusoir.groundName, numNid);
          console.log(`[OOPT Service] 🌲 RusOIR URL matched for "${row.title}" (NID ${numNid}): ${rusoir.rusoirUrl}`);
        }
        details.rusoir_url = rusoir.rusoirUrl;
        details.rusoir_name = rusoir.groundName;
      }
    } catch (err) {
      console.warn(`[OOPT Service] ⚠️ RusOIR lookup error for NID ${numNid}:`, err.message);
    }
  }

  // NextGIS node scraping is disabled by default: ooptaari.nextgis.ru has an expired TLS certificate.
  // Set OOPT_ENABLE_NEXTGIS=true to re-enable this optional enrichment when the mirror is back online.
  const nextgisEnabled = String(process.env.OOPT_ENABLE_NEXTGIS || '').toLowerCase() === 'true';
  if (nextgisEnabled && (row.nested_oopt === null || row.clusters === null || row.international_status === null)) {
    try {
      const nextgisRes = await axios.get(`https://ooptaari.nextgis.ru/node/${numNid}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        timeout: 6000
      });
      const html = typeof nextgisRes.data === 'string' ? nextgisRes.data : '';
      const match = html.match(/Наличие в границах ООПТ иных ООПТ:[\s\S]*?<\/div>\s*<\/div>/i);
      const extracted = [];
      if (match) {
        const items = [];
        const linkRegex = /<a[^>]*>([^<]+)<\/a>/g;
        let m;
        while ((m = linkRegex.exec(match[0])) !== null) {
          const cleanItem = m[1].trim();
          if (cleanItem && !items.includes(cleanItem)) items.push(cleanItem);
        }
        if (items.length === 0) {
          const textContent = match[0].replace(/<[^>]+>/g, ' ').replace('Наличие в границах ООПТ иных ООПТ:', '').trim();
          const rawParts = textContent.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
          items.push(...rawParts);
        }

        const selfTitle = (row.title || '').toLowerCase().trim();
        const selfClean = cleanOoptName(selfTitle).toLowerCase().trim();

        // Extract region tokens from parent OOPT (ate & rf_subjects)
        const regionText = `${row.ate || ''} ${row.rf_subjects || ''}`.toLowerCase();
        const regionParts = regionText.split(/[,;\n()]+/).map(s => s.trim()).filter(Boolean);
        const regionTokens = [];
        for (const part of regionParts) {
          const clean = part.replace(/(республика|край|область|автономный|округ|город|федеральный|значения)/g, '').trim();
          if (clean.length >= 3) regionTokens.push(clean);
        }
        const uniqueTokens = [...new Set(regionTokens)];

        for (const itemTitle of items) {
          const cleanItem = itemTitle.trim();
          const itemClean = cleanOoptName(cleanItem).toLowerCase().trim();
          if (cleanItem.toLowerCase() === selfTitle || itemClean === selfClean) continue;

          let found = null;
          if (uniqueTokens.length > 0) {
            for (const tok of uniqueTokens) {
              found = db.prepare(`
                SELECT nid, title, ate, pota_ref, pota_name 
                FROM oopt_registry 
                WHERE (title = ? OR title LIKE ?) 
                  AND (ate LIKE ? OR rf_subjects LIKE ?)
                ORDER BY (pota_ref IS NOT NULL) DESC
                LIMIT 1
              `).get(cleanItem, `%${cleanItem}%`, `%${tok}%`, `%${tok}%`);
              if (found) break;
            }
          }

          if (found && found.nid === numNid) continue;

          extracted.push({
            name: cleanItem,
            pota_ref: found?.pota_ref || null,
            pota_name: found?.pota_name || null,
            nid: found?.nid || null,
            ate: found?.ate || null
          });
        }
      }
      const jsonStr = JSON.stringify(extracted);

      // Extract clusters (Кластерность / Количество участков)
      let clusterCount = null;
      let clusterItems = [];
      const countMatch = html.match(/Количество участков:[\s\S]*?(\d+)/i);
      if (countMatch) {
        clusterCount = parseInt(countMatch[1], 10);
      }

      const clusterTableIdx = html.indexOf('view-cluster-list');
      if (clusterTableIdx !== -1) {
        const tableEnd = html.indexOf('</table>', clusterTableIdx);
        const tableHtml = html.substring(clusterTableIdx, tableEnd !== -1 ? tableEnd : clusterTableIdx + 8000);
        const tbodyM = tableHtml.match(/<tbody>([\s\S]*?)<\/tbody>/i);
        const targetHtml = tbodyM ? tbodyM[1] : tableHtml;
        const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
        let rM;
        while ((rM = rowRegex.exec(targetHtml)) !== null) {
          const rowContent = rM[1];
          const titleM = rowContent.match(/views-field-title[^>]*>[\s\S]*?<a[^>]*>([^<]+)<\/a>/i) ||
                         rowContent.match(/views-field-title[^>]*>\s*([^<\s][^<]*)/i);
          const areaTd = rowContent.match(/views-field-field-cluster-area-value[^>]*>([\s\S]*?)(?:<\/td>|$)/i);
          let areaStr = '';
          if (areaTd) {
            const cleanArea = areaTd[1].replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
            const valMatch = cleanArea.match(/([0-9][0-9\s\u00a0.,]*(?:\s*га)?)/i);
            if (valMatch) areaStr = valMatch[1].trim();
          }
          if (titleM) {
            const rawName = titleM[1].trim();
            const cName = cleanClusterName(rawName);
            if (cName && cName.toLowerCase() !== 'название') {
              clusterItems.push({
                name: cName,
                area: areaStr
              });
            }
          }
        }
      }

      if (clusterCount === null && clusterItems.length > 0) {
        clusterCount = clusterItems.length;
      }
      if (clusterCount === null) {
        clusterCount = 1;
      }

      const clustersJson = JSON.stringify(clusterItems);

      // Multi-region administrative hierarchy extraction from NextGIS lineage (e.g. Caucasian Reserve spanning 3 regions)
      const lineageMatches = [...html.matchAll(/<span class="lineage-item lineage-item-level-1">\s*<a[^>]*>([^<]+)<\/a>\s*<\/span>/gi)];
      const nextgisSubjects = lineageMatches.map(m => m[1].trim()).filter(Boolean);
      const uniqueSubjects = [...new Set(nextgisSubjects)];
      let finalRfSubjects = row.rf_subjects || null;
      if (uniqueSubjects.length > 1) {
        finalRfSubjects = uniqueSubjects.join(', ');
      }

      // International Status extraction (e.g. "Биосферный резерват", "Объект всемирного наследия ЮНЕСКО")
      const intStatusMatches = [...html.matchAll(/Международный статус ООПТ:[\s\S]*?<a[^>]*>([^<]+)<\/a>/gi)];
      const rawIntStatuses = intStatusMatches.map(m => m[1].trim()).filter(Boolean);
      const uniqueIntStatuses = [...new Set(rawIntStatuses)];
      let intStatusStr = uniqueIntStatuses.length > 0 ? uniqueIntStatuses.join(', ') : null;
      if (!intStatusStr) {
        const intBlockMatch = html.match(/Международный статус ООПТ:[\s\S]*?<\/div>\s*<\/div>/i);
        if (intBlockMatch) {
          const cleanText = intBlockMatch[0].replace(/<[^>]+>/g, ' ').replace('Международный статус ООПТ:', '').trim();
          if (cleanText) intStatusStr = cleanText;
        }
      }

      db.prepare("UPDATE oopt_registry SET nested_oopt = ?, clusters = ?, cluster_count = ?, international_status = ?, rf_subjects = ? WHERE nid = ?").run(
        jsonStr,
        clustersJson,
        clusterCount,
        intStatusStr,
        finalRfSubjects,
        numNid
      );
      details.nested_oopt = jsonStr;
      details.clusters = clustersJson;
      details.cluster_count = clusterCount;
      details.international_status = intStatusStr;
      details.rf_subjects = finalRfSubjects;
    } catch (e) {
      // Non-critical network warning
    }
  }

  // Parse nested OOPTs if available
  let parsedNestedOopt = [];
  if (details.nested_oopt) {
    try {
      parsedNestedOopt = typeof details.nested_oopt === 'string' ? JSON.parse(details.nested_oopt) : details.nested_oopt;
    } catch (_) {}
  }
  details.parsedNestedOopt = parsedNestedOopt;

  // Parse clusters if available
  let parsedClusters = [];
  if (details.clusters) {
    try {
      parsedClusters = typeof details.clusters === 'string' ? JSON.parse(details.clusters) : details.clusters;
    } catch (_) {}
  }
  details.parsedClusters = parsedClusters;

  // Parse bbox if present
  let parsedBbox = null;
  if (details.bbox) {
    try {
      parsedBbox = typeof details.bbox === 'string' ? JSON.parse(details.bbox) : details.bbox;
    } catch (_) {}
  }
  details.parsedBbox = parsedBbox;

  // Parse cached documents JSON if stored as string in SQLite
  if (typeof details.documents === 'string') {
    try {
      const parsedDocs = JSON.parse(details.documents);
      details.documents = Array.isArray(parsedDocs) ? parsedDocs : [];
    } catch (_) {
      details.documents = [];
    }
  } else if (!Array.isArray(details.documents)) {
    details.documents = [];
  }
  details.regime_allowed = details.regime_allowed || null;
  details.regime_forbidden = details.regime_forbidden || null;

  // Determine UNESCO / Biosphere status
  const isBiosphere = Boolean(
    (details.international_status && /биосферн|юнеско|unesco/i.test(details.international_status)) ||
    (details.category && /биосферн/i.test(details.category)) ||
    (details.title && /биосферн/i.test(details.title))
  );
  details.is_biosphere = isBiosphere;

  // Format R2BBX Coordinator Application Template and Submitter Fields
  const isReorganized = details.status && details.status.toLowerCase() !== 'действующий';
  details.is_reorganized = isReorganized;
  details.parent_pota = isReorganized ? findParentPotaPark(details.title, details.ate) : null;
  details.submitterFields = parseSubmitterFields(details);
  details.applicationTemplate = generateR2bbxTemplate(details);
  details.changeHistory = getOoptChangeHistory(numNid, 5);

  return details;
}
