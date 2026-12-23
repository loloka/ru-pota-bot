import db from '../db/database.js';
import { potaApi } from '../api/potaApi.js';
import { getBaseCallsign } from '../bot/utils.js';
import { getRussianPotaParks } from './ooptService.js';
import { resolveRdaForPark } from './rdaService.js';

const parkDetailsCache = new Map();
const PARK_DETAILS_CACHE_TTL_MS = 5 * 60 * 1000;

function parseSpotTimestamp(dateString) {
  if (!dateString) return 0;
  const str = (dateString.endsWith('Z') || dateString.includes('+') || (dateString.length > 10 && dateString.substring(10).includes('-')))
    ? dateString
    : `${dateString}Z`;
  const t = new Date(str).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export function getSpotDiffMinutes(dateString) {
  if (!dateString) return 99999;
  const t = parseSpotTimestamp(dateString);
  if (!t) return 99999;
  return Math.max(0, Math.floor((Date.now() - t) / (60 * 1000)));
}

/**
 * Shared POTA Park lookup service (reused by /api/tma/lookup/park/:ref and /park/:ref).
 * Fetches live stats, leaderboards, recent activations from api.pota.app with caching
 * and local dataset fallback.
 */
export async function lookupParkDetails(rawRef, options = {}) {
  const ref = String(rawRef || '').trim().toUpperCase();
  if (!ref) return null;

  const {
    cachedParks = null,
    cachedSpots = null,
    userCallsign = '',
    tgUserId = null,
    timeoutMs = 7000,
  } = options;

  let parkDetails = null;
  const now = Date.now();
  const cached = parkDetailsCache.get(ref);

  if (cached && (now - cached.timestamp) < PARK_DETAILS_CACHE_TTL_MS) {
    parkDetails = cached.data;
  } else {
    try {
      const fetchPromise = Promise.allSettled([
        potaApi.getPark(ref),
        potaApi.getParkLeaderboard(ref),
        potaApi.getParkActivations(ref),
      ]);

      const [parkRes, leaderboardRes, activationsRes] = await Promise.race([
        fetchPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('POTA lookup timeout')), timeoutMs)),
      ]);

      if (parkRes.status === 'fulfilled' && parkRes.value && (parkRes.value.name || parkRes.value.reference)) {
        const p = parkRes.value;
        const lb = leaderboardRes.status === 'fulfilled' && leaderboardRes.value ? leaderboardRes.value : {};
        const actList = activationsRes.status === 'fulfilled' && Array.isArray(activationsRes.value) ? activationsRes.value : [];

        const activationsLb = Array.isArray(lb.activations) ? lb.activations.map((item, idx) => ({
          rank: idx + 1,
          callsign: (item.callsign || '').toUpperCase(),
          count: parseInt(item.count, 10) || 0,
        })) : [];

        const activatorQsosLb = Array.isArray(lb.activator_qsos) ? lb.activator_qsos.map((item, idx) => ({
          rank: idx + 1,
          callsign: (item.callsign || '').toUpperCase(),
          count: parseInt(item.count, 10) || 0,
        })) : [];

        const hunterQsosLb = Array.isArray(lb.hunter_qsos) ? lb.hunter_qsos.map((item, idx) => ({
          rank: idx + 1,
          callsign: (item.callsign || '').toUpperCase(),
          count: parseInt(item.count, 10) || 0,
        })) : [];

        const recentActs = actList.slice(0, 30).map(a => ({
          callsign: (a.activeCallsign || '').toUpperCase(),
          date: a.qso_date ? `${a.qso_date.substring(0, 4)}-${a.qso_date.substring(4, 6)}-${a.qso_date.substring(6, 8)}` : '',
          totalQSOs: a.totalQSOs || 0,
          cw: a.qsosCW || 0,
          data: a.qsosDATA || 0,
          phone: a.qsosPHONE || 0,
          location: a.locationDesc || '',
        }));

        const computedActs = Math.max(
          p.activations || 0,
          activationsLb.reduce((sum, item) => sum + item.count, 0),
          recentActs.length
        );
        const computedQsos = Math.max(
          p.qsos || 0,
          activatorQsosLb.reduce((sum, item) => sum + item.count, 0),
          recentActs.reduce((sum, a) => sum + (a.totalQSOs || 0), 0)
        );

        parkDetails = {
          reference: p.reference || ref,
          name: p.name || 'Парк POTA',
          lat: parseFloat(p.latitude) || 0,
          lon: parseFloat(p.longitude) || 0,
          grid: p.grid6 || p.grid4 || p.grid || '',
          grid4: p.grid4 || '',
          grid6: p.grid6 || '',
          region: p.locationDesc || '',
          locationName: p.locationName || '',
          entityName: p.entityName || '',
          parktypeDesc: p.parktypeDesc || 'Park',
          activations: computedActs,
          qsos: computedQsos,
          attempts: p.attempts || computedActs,
          firstActivator: p.firstActivator ? p.firstActivator.toUpperCase() : null,
          firstActivationDate: p.firstActivationDate || null,
          accessMethods: p.accessMethods || null,
          activationMethods: p.activationMethods || null,
          website: p.website || null,
          parkComments: p.parkComments || null,
          potaActive: p.active === undefined || p.active === null ? true : Number(p.active) !== 0,
          leaderboard: {
            activations: activationsLb,
            activator_qsos: activatorQsosLb,
            hunter_qsos: hunterQsosLb,
          },
          recentActivations: recentActs,
        };

        parkDetailsCache.set(ref, { data: parkDetails, timestamp: now });
      }
    } catch (e) {
      console.warn(`[ParkLookup] Warning fetching park details for ${ref}:`, e.message);
    }
  }

  // Fallback to cachedParks or local Russian POTA catalog
  if (!parkDetails) {
    let found = null;
    if (Array.isArray(cachedParks) && cachedParks.length > 0) {
      found = cachedParks.find(p => p.reference && p.reference.toUpperCase() === ref);
    }
    if (!found && ref.startsWith('RU-')) {
      const ruParks = getRussianPotaParks();
      found = ruParks.find(p => p.reference && p.reference.toUpperCase() === ref) || null;
    }
    if (found) {
      parkDetails = {
        ...found,
        reference: found.reference || ref,
        region: found.region || found.locationDesc || '',
        grid4: found.grid ? found.grid.substring(0, 4) : '',
        grid6: found.grid || '',
        potaActive: true,
        leaderboard: { activations: [], activator_qsos: [], hunter_qsos: [] },
        recentActivations: [],
      };
    }
  }

  if (!parkDetails) return null;

  // Personalized operator matching
  const cleanUserCall = userCallsign ? getBaseCallsign(userCallsign) : null;
  let myStats = null;
  if (cleanUserCall) {
    const actEntry = parkDetails.leaderboard?.activations?.find(i => getBaseCallsign(i.callsign) === cleanUserCall);
    const qsoEntry = parkDetails.leaderboard?.activator_qsos?.find(i => getBaseCallsign(i.callsign) === cleanUserCall);
    const huntEntry = parkDetails.leaderboard?.hunter_qsos?.find(i => getBaseCallsign(i.callsign) === cleanUserCall);
    const isFirst = Boolean(parkDetails.firstActivator && getBaseCallsign(parkDetails.firstActivator) === cleanUserCall);
    const myActivations = (parkDetails.recentActivations || []).filter(a => getBaseCallsign(a.callsign) === cleanUserCall);

    myStats = {
      callsign: userCallsign,
      cleanCallsign: cleanUserCall,
      hasActivity: Boolean(actEntry || qsoEntry || huntEntry || isFirst || myActivations.length > 0),
      isFirstActivator: isFirst,
      activations: actEntry ? { count: actEntry.count, rank: actEntry.rank } : { count: 0, rank: null },
      activatorQsos: qsoEntry ? { count: qsoEntry.count, rank: qsoEntry.rank } : { count: 0, rank: null },
      hunterQsos: huntEntry ? { count: huntEntry.count, rank: huntEntry.rank } : { count: 0, rank: null },
      myActivationsCount: myActivations.length,
    };
  }

  const topAct = parkDetails.leaderboard?.activations?.[0];
  const topActivator = topAct ? `${topAct.callsign} (${topAct.count})` : null;

  let activeSpot = null;
  if (Array.isArray(cachedSpots)) {
    activeSpot = cachedSpots.find(s => s.reference?.toUpperCase() === ref && getSpotDiffMinutes(s.spotTime) <= 45);
  }
  if (!activeSpot) {
    const local = db.prepare(`
      SELECT callsign, frequency, mode, comment, created_at
      FROM spots
      WHERE reference = ? AND source != 'cluster_throttled' AND created_at >= datetime('now', '-45 minutes')
      ORDER BY created_at DESC LIMIT 1
    `).get(ref);
    if (local && getSpotDiffMinutes(local.created_at) <= 45) {
      activeSpot = {
        activator: local.callsign,
        frequency: local.frequency,
        mode: local.mode,
        comments: local.comment,
      };
    }
  }

  const isSubscribed = Boolean(tgUserId && db.prepare(
    'SELECT 1 FROM subscriptions WHERE telegram_id = ? AND type = ? AND target = ?'
  ).get(tgUserId, 'park', ref));

  let rda = null;
  try {
    const rdaRes = await Promise.race([
      resolveRdaForPark({ potaRef: ref, lat: parkDetails.lat, lon: parkDetails.lon }),
      new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    if (rdaRes?.code) {
      rda = { code: rdaRes.code, name: rdaRes.name || '' };
    }
  } catch (_) {}

  return {
    ...parkDetails,
    topActivator,
    myStats,
    isActive: Boolean(activeSpot),
    activeSpot: activeSpot ? {
      callsign: activeSpot.activator,
      freq: (parseFloat(activeSpot.frequency) > 1000 ? (parseFloat(activeSpot.frequency) / 1000).toFixed(3) : activeSpot.frequency),
      mode: activeSpot.mode,
      comments: activeSpot.comments || '',
    } : null,
    isSubscribed,
    rda,
  };
}
