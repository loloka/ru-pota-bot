import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { requireAuth } from '../middleware/auth.js';
import {
  getOoptList,
  getOoptStats,
  getRegionalPotaStats,
  syncOoptRegistry,
  syncPotaParksWithApi,
  getUnmatchedPotaParks,
  exportUnmatchedPotaCsv,
  exportElJefePotaCsv,
  exportPlaceholderLinksCsv,
  getOoptMapPoints,
  markOoptAsSubmitted,
  unmarkOoptAsSubmitted,
  resetOoptQueue,
  updateOoptUrl,
  importOoptUrlsFromCsv,
  ensureOoptRegistryPopulated,
  unlinkOoptFromPota,
  linkOoptToPota,
  getMatchDiagnostics,
  getOoptBoundary,
  getBatchParkBoundaries,
  markBoundariesForRefresh,
  getBoundaryHarvesterStatus,
  runBoundaryHarvesterStep,
} from '../../services/ooptService.js';
import {
  auditPotaLinks,
  checkUrlOnline,
  formatBatchWikipediaReplacements,
  formatEmptyLinksReport,
  formatFullManuReport,
} from '../../services/potaAuditService.js';
import {
  analyzePotaBulkCsv,
  generatePotaBulkCsv,
} from '../../services/potaBulkLinksService.js';
import {
  analyzePotaCoordsCsv,
  generatePotaCoordsCsv,
} from '../../services/potaCoordFixService.js';
import { generateNamesReconciliationReport } from '../../services/potaNamesReportService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseRazaCsv(csvText) {
  const points = [];
  for (const rawLine of csvText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const fields = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ';' && !inQuotes) {
        fields.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    fields.push(cur);
    if (fields.length < 4) continue;
    const lat = parseFloat(fields[0]);
    const lon = parseFloat(fields[1]);
    const name = (fields[2] || '').trim();
    const ref = (fields[3] || '').trim();
    if (!ref || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    points.push({ ref, name, lat, lon });
  }
  return points;
}

export function createAdminOoptRouter() {
  const router = express.Router();
  let razaCache = { ts: 0, payload: null };
  const RAZA_CACHE_FILE = path.resolve(process.cwd(), 'data/raza_cache.json');

  router.post('/api/admin/oopt/sync', requireAuth, async (req, res) => {
    try {
      ensureOoptRegistryPopulated();
      const result = await syncOoptRegistry();
      return res.json(result);
    } catch (err) {
      console.error('[Admin] OOPT sync error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/oopt/backfill', requireAuth, (req, res) => {
    try {
      ensureOoptRegistryPopulated();
      return res.json({ success: true, message: 'Координаты ООПТ успешно синхронизированы из резервного датасета!' });
    } catch (err) {
      console.error('[Admin] OOPT backfill error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/pota/sync', requireAuth, async (req, res) => {
    try {
      const result = await syncPotaParksWithApi();
      return res.json(result);
    } catch (err) {
      console.error('[Admin] POTA parks sync error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/admin/oopt', requireAuth, (req, res) => {
    try {
      const { page, limit, search, sig, category, status, region, pota, sort, min_area } = req.query;
      const data = getOoptList({ page, limit, search, sig, category, status, region, pota, sort, min_area });
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/admin/oopt/stats', requireAuth, (req, res) => {
    try {
      const stats = getOoptStats();
      return res.json(stats);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // Unmatched Russian POTA Parks (Coordinator Export for Manu R2BBX)
  router.get('/api/admin/pota/unmatched', requireAuth, (req, res) => {
    try {
      const data = getUnmatchedPotaParks();
      return res.json(data);
    } catch (err) {
      console.error('[Admin] Unmatched POTA parks error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/admin/pota/unmatched/download', requireAuth, (req, res) => {
    try {
      const csv = exportUnmatchedPotaCsv();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="unmatched_pota_ru_parks.csv"');
      return res.send(csv);
    } catch (err) {
      console.error('[Admin] Export unmatched POTA CSV error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/admin/pota/unmatched-csv', requireAuth, (req, res) => {
    return res.redirect('/api/admin/pota/unmatched/download');
  });

  // Official POTA El Jefe Bulk Import CSV
  router.get('/api/admin/oopt/export-eljefe-csv', requireAuth, (req, res) => {
    try {
      const markSubmitted = req.query.mark === '1' || req.query.mark === 'true';
      const includeSubmitted = req.query.includeSubmitted === '1' || req.query.includeSubmitted === 'true' || req.query.includeQueued === '1';
      const csv = exportElJefePotaCsv({
        limit: req.query.limit,
        region: req.query.region,
        category: req.query.category,
        sig: req.query.sig,
        markSubmitted,
        includeSubmitted,
        submittedBy: req.session?.username ? `${req.session.username} (CSV Export)` : 'Manu R2BBX (CSV Export)'
      });
      const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${timestamp}-eljefe-ru-parks.csv"`);
      return res.send(csv);
    } catch (err) {
      console.error('[Admin] Export El Jefe CSV error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Coordinator Tool: Export OOPT Records with Fallback Map Placeholder Link
  router.get('/api/admin/oopt/export-placeholder-links-csv', requireAuth, (req, res) => {
    try {
      const csv = exportPlaceholderLinksCsv({ region: req.query.region });
      const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${timestamp}-oopt-placeholder-links.csv"`);
      return res.send(csv);
    } catch (err) {
      console.error('[Admin] Export placeholder links CSV error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Direct Update of OOPT Link / Passport URL
  router.post('/api/admin/oopt/update-link', requireAuth, (req, res) => {
    try {
      const { nid, url } = req.body || {};
      const result = updateOoptUrl(nid, url);
      return res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Update link error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Bulk Import OOPT Links from CSV
  router.post('/api/admin/oopt/import-links-csv', requireAuth, express.text({ type: ['text/csv', 'text/plain', 'application/csv'], limit: '10mb' }), (req, res) => {
    try {
      const csvContent = typeof req.body === 'string' ? req.body : (req.body?.csv || '');
      const result = importOoptUrlsFromCsv(csvContent);
      return res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Import links CSV error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Submission Queue Management API
  router.post('/api/admin/oopt/queue/mark', requireAuth, (req, res) => {
    try {
      const { nids, submittedBy } = req.body;
      const author = submittedBy || req.session?.username || 'Admin';
      const result = markOoptAsSubmitted(nids, author);
      return res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Queue mark error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/oopt/queue/unmark', requireAuth, (req, res) => {
    try {
      const { nids } = req.body;
      const result = unmarkOoptAsSubmitted(nids);
      return res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Queue unmark error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/oopt/queue/reset', requireAuth, (req, res) => {
    try {
      const { region, all } = req.body || {};
      const result = resetOoptQueue({ region, all: Boolean(all) });
      return res.json({ success: true, ...result });
    } catch (err) {
      console.error('[Admin] Queue reset error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Manual POTA Unlink / Link API
  router.post('/api/admin/oopt/unlink', requireAuth, (req, res) => {
    try {
      const { nid } = req.body;
      const result = unlinkOoptFromPota(nid);
      return res.json(result);
    } catch (err) {
      console.error('[Admin] Unlink error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/oopt/link', requireAuth, (req, res) => {
    try {
      const { nid, pota_ref } = req.body;
      const result = linkOoptToPota(nid, pota_ref);
      return res.json(result);
    } catch (err) {
      console.error('[Admin] Link error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Match Diagnostics & Inspector API
  router.get('/api/admin/oopt/match-diagnostics', requireAuth, (req, res) => {
    try {
      const { nid, ref } = req.query;
      const result = getMatchDiagnostics(nid, ref);
      return res.json(result);
    } catch (err) {
      console.error('[Admin] Diagnostics error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // OOPT Boundary & Displacement API
  router.get('/api/admin/oopt/boundaries/status', requireAuth, (req, res) => {
    try {
      const staleDays = req.query.staleDays;
      return res.json(getBoundaryHarvesterStatus(staleDays));
    } catch (err) {
      console.error('[Admin] Boundary status error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/oopt/boundaries/harvest', requireAuth, (req, res) => {
    try {
      const body = req.body || {};
      const forceAll = body.forceAll === true || body.forceAll === 'true' || body.forceAll === 1;
      const scope = body.scope === 'all' ? 'all' : 'pota';
      const batchSize = Math.min(100, Math.max(1, parseInt(body.batchSize, 10) || 30));
      const delayMs = Math.min(10000, Math.max(500, parseInt(body.delayMs, 10) || 2500));
      const staleDays = Math.max(1, parseInt(body.staleDays, 10) || 45);

      let markedForRefresh = 0;
      if (forceAll) {
        const markResult = markBoundariesForRefresh({ scope });
        markedForRefresh = markResult.marked;
      }

      const beforeStatus = getBoundaryHarvesterStatus(staleDays);
      const alreadyRunning = Boolean(beforeStatus.isRunning);
      if (!alreadyRunning) {
        runBoundaryHarvesterStep(batchSize, delayMs, { staleDays }).catch((err) => {
          console.warn('[Admin] Manual boundary harvest error:', err.message);
        });
      }

      return res.json({
        success: true,
        started: !alreadyRunning,
        alreadyRunning,
        markedForRefresh,
        scope,
        batchSize,
        status: getBoundaryHarvesterStatus(staleDays),
      });
    } catch (err) {
      console.error('[Admin] Boundary harvest trigger error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.get(['/api/admin/oopt/:nid/boundary', '/api/admin/oopt/boundary'], async (req, res) => {
    try {
      const nid = req.params.nid || req.query.nid;
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await getOoptBoundary(nid, { forceRefresh });
      return res.json(result);
    } catch (err) {
      console.error('[Admin] Boundary API error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Direct download for test file
  router.get(['/eljefe_test.csv', '/pota_bulk_test_WD4DAN.csv'], (req, res) => {
    const filePath = path.resolve(__dirname, '../../../docs/pota_bulk_test_WD4DAN.csv');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pota_bulk_test_WD4DAN.csv"');
    return res.sendFile(filePath);
  });

  // Batch Park Boundaries API (from local SQLite cache)
  router.get(['/api/map/boundaries', '/api/public/map/boundaries'], (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
      const data = getBatchParkBoundaries({
        s: req.query.s,
        w: req.query.w,
        n: req.query.n,
        e: req.query.e,
        region: req.query.region,
        limit: req.query.limit
      });
      return res.json(data);
    } catch (err) {
      console.error('[Public] Batch boundaries error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // OOPT & POTA Coverage Map Points API
  router.get(['/api/admin/map/oopt-pota-points', '/api/map/points', '/api/public/map/points'], (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      const data = getOoptMapPoints({
        region: req.query.region,
        limitCandidates: req.query.limit_candidates
      });
      return res.json(data);
    } catch (err) {
      console.error('[Admin/Public] Map points error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Regional POTA Statistics API Endpoint
  router.get(['/api/admin/regions/stats', '/api/map/regions'], (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
      const stats = getRegionalPotaStats();
      return res.json(stats);
    } catch (err) {
      console.error('[Admin/Public] Regional stats error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // Live RAZA Points Feed
  router.get('/api/map/raza', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800');
      const now = Date.now();
      if (razaCache.payload && now - razaCache.ts < 3600_000) {
        return res.json(razaCache.payload);
      }
      try {
        const resp = await fetch('https://razaward.online/raza.csv', { signal: AbortSignal.timeout(12000) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = await resp.arrayBuffer();
        const text = new TextDecoder('windows-1251').decode(buf);
        const points = parseRazaCsv(text);
        if (points.length > 0) {
          const payload = { count: points.length, updatedAt: new Date().toISOString(), source: 'razaward.online', points };
          razaCache = { ts: now, payload };
          try { fs.writeFileSync(RAZA_CACHE_FILE, JSON.stringify(payload), 'utf8'); } catch (_) {}
          return res.json(payload);
        }
      } catch (fetchErr) {
        console.warn('[RAZA Feed] ⚠️ Fetch failed, trying cache:', fetchErr.message);
      }
      if (razaCache.payload) return res.json(razaCache.payload);
      if (fs.existsSync(RAZA_CACHE_FILE)) {
        const cached = JSON.parse(fs.readFileSync(RAZA_CACHE_FILE, 'utf8'));
        razaCache = { ts: now - 3000_000, payload: cached };
        return res.json(cached);
      }
      return res.status(502).json({ error: 'RAZA feed unavailable', points: [] });
    } catch (err) {
      return res.status(500).json({ error: err.message, points: [] });
    }
  });

  // POTA Links Audit API Endpoints
  router.get('/api/admin/pota-links/audit', requireAuth, (req, res) => {
    try {
      const data = auditPotaLinks();
      return res.json(data);
    } catch (err) {
      console.error('[Admin] Links audit error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/admin/pota-links/check-url', requireAuth, async (req, res) => {
    try {
      const { url } = req.body || {};
      const result = await checkUrlOnline(url);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/admin/pota-links/batch-wiki', requireAuth, (req, res) => {
    try {
      const text = formatBatchWikipediaReplacements();
      return res.json({ text });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/admin/pota-links/report-empty', requireAuth, (req, res) => {
    try {
      const text = formatEmptyLinksReport();
      return res.json({ text });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/admin/pota-links/report-full', requireAuth, (req, res) => {
    try {
      const text = formatFullManuReport();
      return res.json({ text });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // POTA Bulk Management: transform El Jefe CSV (website -> rupota.ru/park/<ref>)
  const csvBodyParser = express.text({
    type: ['text/csv', 'text/plain', 'application/csv', 'application/octet-stream'],
    limit: '100mb',
  });

  router.post('/api/admin/pota-bulk/analyze', requireAuth, csvBodyParser, (req, res) => {
    try {
      const csvText = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
      if (!csvText.trim()) return res.status(400).json({ error: 'CSV не передан' });
      const data = analyzePotaBulkCsv(csvText);
      return res.json({ ok: true, ...data });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
  });

  router.post('/api/admin/pota-bulk/generate', requireAuth, csvBodyParser, (req, res) => {
    try {
      const csvText = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
      if (!csvText.trim()) return res.status(400).json({ error: 'CSV не передан' });
      const scope = String(req.query.scope || req.body?.scope || 'all');
      const region = String(req.query.region || req.body?.region || '');
      const renameRussian = String(req.query.renameRussian || req.query.rename || req.body?.renameRussian || '') === 'true'
        || String(req.query.renameRussian || req.query.rename || req.body?.renameRussian || '') === '1';
      const data = generatePotaBulkCsv(csvText, { scope, region, renameRussian });
      return res.json({ ok: true, ...data });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
  });

  // Names reconciliation CSV for Manu R2BBX (POTA names vs Russian OOPT registry)
  router.get('/api/admin/pota-bulk/names-report', requireAuth, async (req, res) => {
    try {
      const onlyProblems = String(req.query.scope || '') === 'problems' || String(req.query.problems || '') === '1';
      const report = await generateNamesReconciliationReport({ onlyProblems });
      const asJson = String(req.query.format || '') === 'json';
      if (asJson) return res.json({ ok: true, filename: report.filename, stats: report.stats, csv: report.csv });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${report.filename}"`);
      return res.send(report.csv);
    } catch (err) {
      console.error('[Admin] Names report error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // POTA coordinate correction: compare uploaded El Jefe CSV points with official OOPT boundaries
  router.post('/api/admin/pota-bulk/coords/analyze', requireAuth, csvBodyParser, (req, res) => {
    try {
      const csvText = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
      if (!csvText.trim()) return res.status(400).json({ error: 'CSV не передан' });
      const data = analyzePotaCoordsCsv(csvText);
      return res.json({ ok: true, ...data });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
  });

  router.post('/api/admin/pota-bulk/coords/generate', requireAuth, csvBodyParser, (req, res) => {
    try {
      const csvText = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
      if (!csvText.trim()) return res.status(400).json({ error: 'CSV не передан' });
      const thresholdKm = Number(req.query.thresholdKm ?? req.query.threshold ?? 0.2);
      const data = generatePotaCoordsCsv(csvText, { thresholdKm });
      return res.json({ ok: true, ...data });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
  });

  return router;
}
