import db from '../db/database.js';
import { apiClient } from '../api/potaApi.js';
import { getRussianPotaParks } from './ooptService.js';

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasCyrillic(s) {
  return /[А-Яа-яЁё]/.test(String(s || ''));
}

function isRussianRef(ref) {
  return /^RU-\d{4,5}$/i.test(String(ref || '').trim());
}

function escapeSemi(value) {
  const s = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/[";\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const STATUS_LABELS = {
  missing_in_pota: 'Есть в ООПТ, нет в списке POTA',
  old_english_matched: 'Старое английское название (сопоставлено с ООПТ)',
  cyrillic_differs_from_oopt: 'Кириллица, но отличается от ООПТ',
  pota_only_latin: 'POTA без привязки к ООПТ (латиница)',
  pota_only_cyrillic: 'POTA без привязки к ООПТ (есть кириллица)',
  ok: 'OK',
};

const STATUS_PRIORITY = {
  missing_in_pota: 1,
  old_english_matched: 2,
  cyrillic_differs_from_oopt: 3,
  pota_only_latin: 4,
  pota_only_cyrillic: 5,
  ok: 6,
};

function getWhatToDo(status) {
  switch (status) {
    case 'old_english_matched':
      return 'Заменить в POTA на русское название из ООПТ';
    case 'cyrillic_differs_from_oopt':
      return 'Проверить вручную: название отличается от ООПТ';
    case 'pota_only_latin':
      return 'Нет привязки к ООПТ: перевести/проверить название вручную';
    case 'pota_only_cyrillic':
      return 'Нет привязки к ООПТ: проверить написание';
    case 'missing_in_pota':
      return 'Парка нет в списке POTA (возможно inactive/удалён)';
    default:
      return '';
  }
}

export async function generateNamesReconciliationReport(options = {}) {
  const onlyProblems = Boolean(options.onlyProblems);
  let potaParks = null;
  try {
    const res = await apiClient.get('/program/parks/RU');
    potaParks = Array.isArray(res.data) ? res.data : null;
  } catch (err) {
    console.warn('[NamesReport] POTA API fetch failed, using cached parks:', err.message);
  }
  if (!potaParks) {
    potaParks = getRussianPotaParks()
      .filter((p) => String(p.reference || '').toUpperCase().startsWith('RU-'))
      .map((p) => ({
        reference: p.reference,
        name: p.name,
        latitude: p.lat,
        longitude: p.lon,
        website: p.website,
        locationDesc: p.region || p.locationDesc || '',
        notes: p.notes || '',
      }));
  }

  const ooptRows = db.prepare(`
    SELECT nid, title, pota_ref, pota_name, category, sig_display, rf_subjects, ate, is_duplicate
    FROM oopt_registry
    WHERE pota_ref IS NOT NULL
    ORDER BY COALESCE(is_duplicate, 0) ASC, nid ASC
  `).all();
  const ooptByRef = new Map();
  for (const r of ooptRows) {
    const ref = String(r.pota_ref || '').trim().toUpperCase();
    if (!ref || r.is_duplicate) continue;
    if (!ooptByRef.has(ref)) ooptByRef.set(ref, r);
  }

  const potaRefs = new Set();
  const stats = {
    totalRows: 0,
    ok: 0,
    old_english_matched: 0,
    cyrillic_differs_from_oopt: 0,
    pota_only_latin: 0,
    pota_only_cyrillic: 0,
    missing_in_pota: 0,
  };
  const rows = [];

  for (const p of potaParks) {
    const ref = String(p.reference || '').trim().toUpperCase();
    if (!isRussianRef(ref)) continue;
    potaRefs.add(ref);
    const potaName = String(p.name || '').trim();
    const row = ooptByRef.get(ref);
    const cyr = hasCyrillic(potaName);

    if (row) {
      const titleNorm = normName(row.title);
      const nameNorm = normName(potaName);
      const matchesTitle = titleNorm && (nameNorm === titleNorm || nameNorm.startsWith(titleNorm + ' '));
      let status;
      let note;
      if (matchesTitle) {
        status = 'ok';
        note = '';
      } else if (!cyr) {
        status = 'old_english_matched';
        note = 'Заменить name на русское название из ООПТ (без типа парка)';
      } else {
        status = 'cyrillic_differs_from_oopt';
        note = 'Сверить вручную: сокращение/полное название/возможна ошибочная привязка ООПТ';
      }
      stats[status]++;
      rows.push({
        reference: ref,
        region: row.rf_subjects || row.ate || p.region || p.locationDesc || '',
        status,
        statusLabel: STATUS_LABELS[status],
        potaName,
        ooptTitle: row.title || '',
        ooptCategory: row.category || '',
        suggestedName: status === 'ok' ? '' : (row.title || ''),
        note,
      });
    } else {
      const status = cyr ? 'pota_only_cyrillic' : 'pota_only_latin';
      stats[status]++;
      rows.push({
        reference: ref,
        region: p.region || p.locationDesc || '',
        status,
        statusLabel: STATUS_LABELS[status],
        potaName,
        ooptTitle: '',
        ooptCategory: '',
        suggestedName: '',
        note: 'Нет сопоставления с реестром ООПТ — название нужно проверить вручную',
      });
    }
  }

  for (const [ref, row] of ooptByRef.entries()) {
    if (potaRefs.has(ref)) continue;
    stats.missing_in_pota++;
    rows.push({
      reference: ref,
      region: row.rf_subjects || row.ate || '',
      status: 'missing_in_pota',
      statusLabel: STATUS_LABELS.missing_in_pota,
      potaName: '',
      ooptTitle: row.title || '',
      ooptCategory: row.category || '',
      suggestedName: row.title || '',
      note: 'Есть привязка в ООПТ, но референса нет в списке POTA (возможно inactive/удалён)',
    });
  }

  rows.sort((a, b) => {
    const pa = STATUS_PRIORITY[a.status] || 99;
    const pb = STATUS_PRIORITY[b.status] || 99;
    if (pa !== pb) return pa - pb;
    return a.reference.localeCompare(b.reference);
  });
  stats.totalRows = rows.length;
  stats.problemsTotal = rows.filter((r) => r.status !== 'ok').length;

  const outputRows = onlyProblems ? rows.filter((r) => r.status !== 'ok') : rows;

  if (onlyProblems) {
    const headers = ['Референция', 'Регион', 'Что сделать', 'Сейчас в POTA', 'Предлагаем по ООПТ', 'Статус'];
    const lines = [headers.join(';')];
    for (const r of outputRows) {
      lines.push([
        r.reference,
        r.region,
        getWhatToDo(r.status),
        r.potaName,
        r.suggestedName || r.ooptTitle || '',
        r.statusLabel,
      ].map(escapeSemi).join(';'));
    }
    const csv = '\uFEFF' + lines.join('\r\n') + '\r\n';
    return {
      csv,
      filename: 'pota_names_problems.csv',
      stats,
    };
  }

  const headers = [
    'reference',
    'region',
    'status',
    'status_label',
    'pota_name',
    'oopt_title',
    'oopt_category',
    'suggested_name',
    'note',
  ];
  const lines = [headers.join(';')];
  for (const r of outputRows) {
    lines.push([
      r.reference,
      r.region,
      r.status,
      r.statusLabel,
      r.potaName,
      r.ooptTitle,
      r.ooptCategory,
      r.suggestedName,
      r.note,
    ].map(escapeSemi).join(';'));
  }
  const csv = '\uFEFF' + lines.join('\r\n') + '\r\n';

  return {
    csv,
    filename: 'pota_names_reconciliation.csv',
    stats,
  };
}
