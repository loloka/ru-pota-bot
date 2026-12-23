import {
  escapeHtml,
  safeJsonForScript,
  sanitizeExternalUrl,
} from '../../services/webAuthService.js';
import {
  PORTAL_THEME_CSS,
  PORTAL_FOOTER_CSS,
  renderPortalHeader,
  renderOutdoorModeScript,
  renderUnifiedAuthWidget,
  renderPortalFooter,
} from '../portalChrome.js';
import {
  getParkPageI18n,
  normalizeLang,
  localizeCategory,
  localizeSignificance,
  localizeStatus,
  localizeRegion,
} from '../parkPageI18n.js';

function formatArea(oopt, lang, t) {
  if (!oopt) return '—';
  const raw = oopt.area_ha ?? oopt.area ?? oopt.square;
  if (raw === null || raw === undefined || raw === '') return '—';
  const num = Number(raw);
  if (Number.isFinite(num)) {
    const locale = normalizeLang(lang) === 'en' ? 'en-US' : 'ru-RU';
    return `${num.toLocaleString(locale)} ${escapeHtml(t.areaUnit)}`;
  }
  return escapeHtml(String(raw));
}

function renderListItems(items, emptyText = 'Нет данных') {
  if (!items || (Array.isArray(items) && items.length === 0)) {
    return `<p class="muted">${escapeHtml(emptyText)}</p>`;
  }
  if (typeof items === 'string') {
    const trimmed = items.trim();
    if (!trimmed) return `<p class="muted">${escapeHtml(emptyText)}</p>`;
    return `<div class="prose-block">${escapeHtml(trimmed).replace(/\n/g, '<br>')}</div>`;
  }
  if (Array.isArray(items)) {
    return `<ul class="clean-list">${items
      .map((item) => `<li>${escapeHtml(typeof item === 'string' ? item : item?.text || item?.name || JSON.stringify(item))}</li>`)
      .join('')}</ul>`;
  }
  return `<p class="muted">${escapeHtml(emptyText)}</p>`;
}

function renderDocuments(documents, t) {
  if (!Array.isArray(documents) || documents.length === 0) {
    return `<p class="muted">${escapeHtml(t.noDocuments)}</p>`;
  }
  return `<ul class="doc-list">${documents
    .map((doc) => {
      const title = escapeHtml(doc?.title || doc?.name || t.documentFallback);
      const safeUrl = sanitizeExternalUrl(doc?.file_url || doc?.url || '');
      const meta = [doc?.category || doc?.doc_type, doc?.number || doc?.doc_number, doc?.date_accepted || doc?.doc_date].filter(Boolean).map(escapeHtml).join(' · ');
      const linkHtml = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="doc-link">${title} ↗</a>`
        : `<span>${title}</span>`;
      return `<li>${linkHtml}${meta ? `<span class="doc-meta">${meta}</span>` : ''}</li>`;
    })
    .join('')}</ul>`;
}

function isUsableSourceUrl(rawUrl, ref = null) {
  const value = String(rawUrl || '').trim();
  if (!value) return false;
  const lower = value.toLowerCase();
  if (lower.includes('nextgis.ru')) return false;
  if (lower.includes('rupota.ru/park/')) {
    // Never link the park page to itself via the old POTA website field
    return false;
  }
  return Boolean(sanitizeExternalUrl(value));
}

function renderSourceLinks({
  oopt,
  ooptNid,
  potaPark,
  potaRef,
  officialWebsite,
  t,
}) {
  const links = [];
  const addLink = (label, rawUrl) => {
    const safe = sanitizeExternalUrl(rawUrl);
    if (safe) {
      links.push(`<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer" class="source-pill">${escapeHtml(label)} ↗</a>`);
    }
  };

  if (potaRef) {
    addLink(t.potaApp, `https://pota.app/#/park/${encodeURIComponent(potaRef)}`);
  }

  // Official park website: snapshot captured before POTA website was switched to RU-POTA,
  // or legacy POTA website value if it is still a real external site.
  const officialCandidates = [
    officialWebsite,
    potaPark?.website,
    oopt?.site_url,
    oopt?.website,
    oopt?.url,
  ];
  for (const candidate of officialCandidates) {
    if (isUsableSourceUrl(candidate, potaRef)) {
      addLink(t.officialWebsite, candidate);
      break;
    }
  }

  // Note: ooptaari.nextgis.ru is dead (expired certificate), so it is intentionally not rendered.
  const ooptUrl = sanitizeExternalUrl(oopt?.oopt_url || '');
  addLink(t.ooptRegistry, ooptUrl || 'https://карта.оцзк.рф/');
  addLink(t.rusoir, oopt?.rusoir_url || oopt?.rusoir);

  if (links.length === 0) {
    return `<p class="muted">${escapeHtml(t.noSourceLinks)}</p>`;
  }
  return `<div class="source-links">${links.join('')}</div>`;
}

function renderPotaStats(potaLookup, potaPark, t) {
  const stats = potaLookup?.stats || potaLookup || {};
  const activations = stats.activations ?? potaPark?.activations ?? null;
  const qsos = stats.qsos ?? stats.contacts ?? null;
  const attempts = stats.attempts ?? null;
  const firstActivator = stats.firstActivator || potaLookup?.firstActivator || '';
  const userActivations = potaLookup?.userActivations ?? null;
  const locale = t.langCode === 'en' ? 'en-US' : 'ru-RU';

  const cards = [
    { label: t.statActivations, value: activations !== null && activations !== undefined ? Number(activations).toLocaleString(locale) : '—' },
    { label: t.statQso, value: qsos !== null && qsos !== undefined ? Number(qsos).toLocaleString(locale) : '—' },
    { label: t.statAttempts, value: attempts !== null && attempts !== undefined ? Number(attempts).toLocaleString(locale) : '—' },
    { label: t.statFirstActivator, value: firstActivator ? escapeHtml(firstActivator) : '—' },
  ];

  if (userActivations !== null && userActivations !== undefined) {
    cards.push({ label: t.statUserActivations, value: Number(userActivations).toLocaleString(locale) });
  }

  return `<div class="stats-grid">${cards
    .map((c) => `<div class="stat-card"><div class="stat-label">${escapeHtml(c.label)}</div><div class="stat-value">${c.value}</div></div>`)
    .join('')}</div>`;
}

function renderCommunityNotes(notes = [], t) {
  if (!Array.isArray(notes) || notes.length === 0) {
    return `<p class="muted">${escapeHtml(t.noNotes)}</p>`;
  }
  return `<div class="notes-list">${notes
    .map((n) => {
      const author = escapeHtml(n.callsign || n.author_callsign || n.author_name || t.radioAmateur);
      const created = n.created_at ? escapeHtml(String(n.created_at).slice(0, 10)) : '';
      const pendingBadge = n.status === 'pending' ? `<span class="park-badge badge-soft">${escapeHtml(t.moderatedPending)}</span>` : '';
      const details = [
        n.access_info ? `<div><strong>${escapeHtml(t.noteAccess)}</strong> ${escapeHtml(n.access_info)}</div>` : '',
        n.road_info ? `<div><strong>${escapeHtml(t.noteRoad)}</strong> ${escapeHtml(n.road_info)}</div>` : '',
        n.comms_info ? `<div><strong>${escapeHtml(t.noteComms)}</strong> ${escapeHtml(n.comms_info)}</div>` : '',
        n.parking_info ? `<div><strong>${escapeHtml(t.noteParking)}</strong> ${escapeHtml(n.parking_info)}</div>` : '',
      ].filter(Boolean).join('');
      const comment = escapeHtml(n.comment || n.content || n.note_text || '').replace(/\n/g, '<br>');
      return `
        <article class="note-card">
          <div class="note-head">
            <strong>${author}</strong>
            <div class="note-meta">${pendingBadge}${created ? `<span class="muted">${created}</span>` : ''}</div>
          </div>
          ${details ? `<div class="note-body small mb-1">${details}</div>` : ''}
          ${comment ? `<div class="note-body">${comment}</div>` : ''}
        </article>
      `;
    })
    .join('')}</div>`;
}

function renderParkPhotos(photos = [], t) {
  if (!Array.isArray(photos) || photos.length === 0) {
    return `<p class="muted">${escapeHtml(t.noPhotos)}</p>`;
  }
  return `<div class="photos-grid">${photos
    .map((p) => {
      const url = p.filename
        ? `/uploads/parks/${encodeURIComponent(p.filename)}`
        : sanitizeExternalUrl(p.photo_url || p.url || '');
      if (!url) return '';
      const caption = escapeHtml(p.caption || p.description || '');
      const author = escapeHtml(p.callsign || p.author_callsign || p.author_name || '');
      const pendingBadge = p.status === 'pending' ? ` <span class="park-badge badge-soft">${escapeHtml(t.moderatedPending)}</span>` : '';
      return `
        <figure class="photo-card">
          <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
            <img src="${escapeHtml(url)}" alt="${caption || escapeHtml(t.parkPhotoAlt)}" loading="lazy" />
          </a>
          ${(caption || author || pendingBadge) ? `<figcaption>${caption}${author ? ` <span class="muted">(${author})</span>` : ''}${pendingBadge}</figcaption>` : ''}
        </figure>
      `;
    })
    .filter(Boolean)
    .join('')}</div>`;
}

/**
 * Renders the full HTML page for a POTA park / RF OOPT passport.
 */
export function renderParkPageHtml({
  resolved,
  adminNote = null,
  communityNotes = [],
  photos = [],
  viewer = {},
  botUsername = '',
  rda = null,
  lang = 'ru',
} = {}) {
  const activeLang = normalizeLang(lang);
  const t = getParkPageI18n(activeLang);
  const {
    potaRef = null,
    ooptNid = null,
    hasOopt = false,
    hasPota = false,
    title = '',
    region = '',
    lat = null,
    lon = null,
    potaPark = null,
    potaLookup = null,
    oopt = null,
    boundary = null,
    officialWebsite = null,
    inactive = false,
  } = resolved || {};

  const rdaInfo = rda || potaLookup?.rda || null;
  const ruTitle = oopt?.title || title || potaRef || `${t.ooptBadge} #${ooptNid}`;
  const enTitle = potaLookup?.name || potaPark?.name || '';
  const showEnTitle = enTitle && enTitle.trim().toLowerCase() !== ruTitle.trim().toLowerCase();

  const categoryDisplay = localizeCategory(
    oopt?.category,
    activeLang,
    potaLookup?.parktypeDesc || potaPark?.parktypeDesc || '',
  );
  const significanceDisplay = localizeSignificance(oopt?.sig_display || oopt?.sig || oopt?.significance, oopt?.sig, activeLang);
  const statusDisplay = localizeStatus(oopt?.status, activeLang);
  const regionDisplay = localizeRegion({ oopt, potaLookup, potaPark, region, lang: activeLang });

  const parkKey = potaRef || (ooptNid ? `oopt-${ooptNid}` : '');
  const redirectPath = potaRef ? `/park/${encodeURIComponent(potaRef)}` : `/oopt/${encodeURIComponent(String(ooptNid || ''))}`;
  const isAdmin = Boolean(viewer?.isAdmin);
  const isAuthed = Boolean(viewer?.isAuthed);
  const isAuthenticated = Boolean(viewer?.isAuthed && viewer?.user?.id);
  const isApprovedUser = Boolean(isAuthenticated && (isAdmin || viewer?.user?.status === 'approved'));
  const userStatus = viewer?.user?.status || 'guest';
  const isAdminWithoutProfile = Boolean(viewer?.isAuthed && !viewer?.user?.id);

  const mapPayload = {
    lat: lat !== null && lat !== undefined ? Number(lat) : null,
    lon: lon !== null && lon !== undefined ? Number(lon) : null,
    title: ruTitle,
    potaRef: potaRef || '',
    geometry: boundary?.geometry || null,
  };

  const pageTitle = potaRef ? `${potaRef} — ${ruTitle} | ${t.pageTitleSuffix}` : `${ruTitle} | ${t.pageTitleSuffix}`;
  const pageDescription = `${potaRef ? `${potaRef} — ` : ''}${ruTitle}${regionDisplay && regionDisplay !== '—' ? `, ${regionDisplay}` : ''} — ${t.sectionPotaStats}, ${t.sectionMap}, ${t.sectionDocs.toLowerCase()} (RU-POTA).`;

  const jsI18n = {
    adminSaved: t.adminNoteSaved,
    adminSaveError: t.adminNoteSaveError,
    notePublished: t.notePublished,
    noteSentModeration: t.noteSentModeration,
    noteSendError: t.noteSendError,
    chooseFile: t.chooseFile,
    photoPublished: t.photoPublished,
    photoSentModeration: t.photoSentModeration,
    photoUploadError: t.photoUploadError,
    pendingGenerated: t.pendingGenerated,
    mapAttribution: t.mapAttribution,
  };

  return `<!DOCTYPE html>
<html lang="${escapeHtml(t.langCode)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(pageDescription)}" />
  <link rel="alternate" hreflang="ru" href="${escapeHtml(redirectPath)}?lang=ru" />
  <link rel="alternate" hreflang="en" href="${escapeHtml(redirectPath)}?lang=en" />
  <link rel="icon" type="image/svg+xml" href="/app/favicon.svg">
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.css">
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="" />
  <style>
    ${PORTAL_THEME_CSS}
    ${PORTAL_FOOTER_CSS}
    .park-wrap { max-width: 1120px; margin: 0 auto; padding: 24px 16px 48px; position: relative; z-index: 1; width: 100%; }
    .hero-card { padding: 24px; margin-bottom: 20px; }
    .ref-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
    .park-badge { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--pota-green); color: #fff; }
    .badge-soft { background: rgba(255, 255, 255, 0.08); color: var(--text-main); border: 1px solid var(--card-border); }
    .lang-switch { margin-left: auto; text-decoration: none; font-weight: 700; letter-spacing: 0.03em; }
    .lang-switch:hover { border-color: var(--pota-green); color: var(--pota-green); }
    .hero-title { margin: 0 0 6px; font-size: 28px; line-height: 1.2; color: var(--text-main); }
    .hero-subtitle { margin: 0 0 16px; font-size: 16px; color: var(--text-muted); }
    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-top: 16px; }
    .meta-item { background: rgba(255, 255, 255, 0.04); border: 1px solid var(--card-border); border-radius: 12px; padding: 10px 12px; }
    .meta-label { font-size: 12px; color: var(--text-muted); margin-bottom: 4px; }
    .meta-value { font-size: 14px; font-weight: 600; color: var(--text-main); }
    .banner-warn { background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.4); color: #fcd34d; border-radius: 14px; padding: 14px 16px; margin-bottom: 20px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .section-card { padding: 20px; margin-bottom: 20px; }
    .section-title { margin: 0 0 14px; font-size: 18px; color: var(--text-main); }
    .section-card h3 { font-size: 15px; font-weight: 600; color: var(--text-main); margin: 12px 0 8px; }
    #park-map { width: 100%; height: 380px; border-radius: 14px; background: rgba(15, 23, 42, 0.5); border: 1px solid var(--card-border); }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
    .stat-card { background: rgba(255, 255, 255, 0.04); border: 1px solid var(--card-border); border-radius: 12px; padding: 12px; }
    .stat-label { font-size: 12px; color: var(--text-muted); }
    .stat-value { font-size: 20px; font-weight: 700; margin-top: 4px; color: var(--text-main); }
    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
    .clean-list, .doc-list { margin: 0; padding-left: 18px; display: grid; gap: 8px; color: var(--text-main); }
    .doc-link { color: var(--pota-green); text-decoration: underline; text-underline-offset: 3px; font-weight: 500; transition: color 0.15s ease; }
    .doc-link:hover { color: var(--pota-green-hover); }
    .doc-meta { display: block; font-size: 12px; color: var(--text-muted); }
    .source-links { display: flex; flex-wrap: wrap; gap: 8px; }
    .source-pill { display: inline-flex; align-items: center; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--card-border); background: rgba(255, 255, 255, 0.04); text-decoration: none; font-size: 13px; color: var(--text-main); transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease; }
    .source-pill:hover { border-color: var(--pota-green); color: var(--pota-green); background: rgba(16, 185, 129, 0.1); }
    .notes-list { display: grid; gap: 12px; margin-bottom: 16px; }
    .note-card { background: rgba(255, 255, 255, 0.04); border: 1px solid var(--card-border); border-radius: 12px; padding: 12px 14px; }
    .note-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
    .note-meta { display: flex; align-items: center; gap: 8px; font-size: 12px; }
    .photos-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; margin-bottom: 16px; }
    .photo-card { margin: 0; border-radius: 12px; overflow: hidden; border: 1px solid var(--card-border); background: rgba(255, 255, 255, 0.03); }
    .photo-card img { width: 100%; height: 150px; object-fit: cover; display: block; }
    .photo-card figcaption { padding: 8px; font-size: 12px; color: var(--text-main); }
    .form-stack { display: grid; gap: 10px; margin-top: 12px; }
    .form-stack textarea, .form-stack input, .form-stack select { width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--input-border); background: var(--input-bg); color: var(--text-main); font: inherit; box-sizing: border-box; }
    .form-stack textarea::placeholder, .form-stack input::placeholder { color: var(--text-muted); }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; }
    .park-btn { padding: 9px 16px; border-radius: 10px; border: none; background: var(--pota-green); color: #fff; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; transition: background 0.15s ease; }
    .park-btn:hover { background: var(--pota-green-hover); color: #fff; }
    .park-btn-danger { background: #dc2626; }
    .park-btn-danger:hover { background: #b91c1c; }
    .park-btn-secondary { background: rgba(255, 255, 255, 0.08); color: var(--text-main); border: 1px solid var(--card-border); }
    .park-btn-secondary:hover { background: rgba(255, 255, 255, 0.14); color: var(--text-main); }
    .muted { color: var(--text-muted); }

    body.outdoor-mode .badge-soft,
    body.outdoor-mode .meta-item,
    body.outdoor-mode .stat-card,
    body.outdoor-mode .note-card,
    body.outdoor-mode .photo-card,
    body.outdoor-mode .source-pill { background: rgba(15, 23, 42, 0.04); }
    body.outdoor-mode .banner-warn { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
    body.outdoor-mode .doc-link { color: #047857; }
    body.outdoor-mode .doc-link:hover { color: #065f46; }
    body.outdoor-mode .source-pill:hover { background: rgba(4, 120, 87, 0.08); color: #047857; border-color: #047857; }
    body.outdoor-mode .park-btn-secondary { background: #e2e8f0; color: #0f172a; }
    body.outdoor-mode .park-btn-secondary:hover { background: #cbd5e1; color: #0f172a; }
  </style>
</head>
<body>
  <div class="ambient-glow"></div>
  ${renderPortalHeader({
    user: viewer?.user || null,
    isAuthed,
    isAdmin,
    activePage: 'parks',
    loginHref: `/me?redirect=${encodeURIComponent(redirectPath)}`,
    lang: activeLang,
  })}
  <main class="park-wrap">
    <section class="hero-card glass-card">
      <div class="ref-row">
        ${potaRef ? `<span class="park-badge">${escapeHtml(potaRef)}</span>` : ''}
        ${ooptNid ? `<span class="park-badge badge-soft">${escapeHtml(t.ooptBadge)} #${escapeHtml(String(ooptNid))}</span>` : ''}
        ${statusDisplay ? `<span class="park-badge badge-soft">${escapeHtml(statusDisplay)}</span>` : ''}
        ${inactive ? `<span class="park-badge" style="background:#dc2626;">${escapeHtml(t.inactiveBadge)}</span>` : ''}
        ${rdaInfo?.code ? `<span class="park-badge badge-soft" title="${escapeHtml(rdaInfo.name || '')}">${escapeHtml(t.heroBadgeRda)} ${escapeHtml(rdaInfo.code)}</span>` : ''}
        <a href="${escapeHtml(t.switchLangHref)}" class="park-badge badge-soft lang-switch" title="${escapeHtml(t.switchLangTitle)}">${escapeHtml(t.switchLangLabel)}</a>
      </div>
      <h1 class="hero-title">${escapeHtml(ruTitle)}</h1>
      ${showEnTitle ? `<p class="hero-subtitle">${escapeHtml(enTitle)}</p>` : ''}

      <div class="meta-grid">
        <div class="meta-item">
          <div class="meta-label">${escapeHtml(t.metaRegion)}</div>
          <div class="meta-value">${escapeHtml(regionDisplay)}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">${escapeHtml(t.metaCategory)}</div>
          <div class="meta-value">${escapeHtml(categoryDisplay || '—')}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">${escapeHtml(t.metaSignificance)}</div>
          <div class="meta-value">${escapeHtml(significanceDisplay || '—')}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">${escapeHtml(t.metaArea)}</div>
          <div class="meta-value">${formatArea(oopt, activeLang, t)}</div>
        </div>
        ${rdaInfo?.code ? `
        <div class="meta-item">
          <div class="meta-label">${escapeHtml(t.metaRda)}</div>
          <div class="meta-value">${escapeHtml(rdaInfo.code)}${rdaInfo.name ? ` — ${escapeHtml(rdaInfo.name)}` : ''}</div>
        </div>
        ` : ''}
      </div>
    </section>

    ${inactive ? `
      <div class="banner-warn" style="background:rgba(220,38,38,0.12);border-color:rgba(220,38,38,0.45);color:#fca5a5;">
        <div>
          <strong>${escapeHtml(t.inactiveBannerTitle)}</strong>
          <div>${escapeHtml(t.inactiveBannerText)}</div>
        </div>
      </div>
    ` : ''}

    ${(hasPota && !hasOopt) ? `
      <div class="banner-warn">
        <div>
          <strong>${escapeHtml(t.potaOnlyBannerTitle)}</strong>
          <div>${escapeHtml(t.potaOnlyBannerText)}</div>
        </div>
        ${isAdmin ? `<a class="park-btn park-btn-secondary" href="/admin#list-map-oopt">${escapeHtml(t.matchInAdmin)}</a>` : ''}
      </div>
    ` : ''}

    <section class="section-card glass-card">
      <h2 class="section-title">${escapeHtml(t.sectionPotaStats)}</h2>
      ${renderPotaStats(potaLookup, potaPark, t)}
    </section>

    <section class="section-card glass-card">
      <h2 class="section-title">${escapeHtml(t.sectionMap)}</h2>
      <div id="park-map"></div>
    </section>

    ${hasOopt ? `
      <section class="section-card glass-card">
        <h2 class="section-title">${escapeHtml(t.sectionRegime)}</h2>
        ${activeLang === 'en' && t.legalTextNotice ? `<p class="muted small">${escapeHtml(t.legalTextNotice)}</p>` : ''}
        <div class="two-col">
          <div>
            <h3>${escapeHtml(t.sectionAllowed)}</h3>
            ${renderListItems(oopt?.regime_allowed, t.regimeAllowedEmpty)}
          </div>
          <div>
            <h3>${escapeHtml(t.sectionForbidden)}</h3>
            ${renderListItems(oopt?.regime_forbidden, t.regimeForbiddenEmpty)}
          </div>
        </div>
      </section>

      <section class="section-card glass-card">
        <h2 class="section-title">${escapeHtml(t.sectionDocs)}</h2>
        <div class="two-col">
          <div>
            <h3>${escapeHtml(t.sectionDocuments)}</h3>
            ${renderDocuments(oopt?.documents, t)}
          </div>
          <div>
            <h3>${escapeHtml(t.sectionSources)}</h3>
            ${renderSourceLinks({ oopt, ooptNid, potaPark, potaRef, officialWebsite, t })}
          </div>
        </div>
      </section>
    ` : `
      <section class="section-card glass-card">
        <h2 class="section-title">${escapeHtml(t.sectionSourcesOnly)}</h2>
        ${renderSourceLinks({ oopt, ooptNid, potaPark, potaRef, officialWebsite, t })}
      </section>
    `}

    ${(adminNote || isAdmin) ? `
      <section class="section-card glass-card">
        <h2 class="section-title">${escapeHtml(t.adminNoteTitle)}</h2>
        ${adminNote?.note
          ? `<div class="note-card"><div class="note-body">${escapeHtml(adminNote.note).replace(/\n/g, '<br>')}</div></div>`
          : `<p class="muted">${escapeHtml(t.adminNoteEmpty)}</p>`}
        ${isAdmin ? `
          <form id="admin-note-form" class="form-stack">
            <textarea name="note_text" rows="3" placeholder="${escapeHtml(t.adminNotePlaceholder)}">${escapeHtml(adminNote?.note || '')}</textarea>
            <div class="btn-row">
              <button type="submit" class="park-btn">${escapeHtml(t.adminNoteSave)}</button>
              ${adminNote?.note ? `<button type="button" id="admin-note-delete" class="park-btn park-btn-danger">${escapeHtml(t.adminNoteDelete)}</button>` : ''}
            </div>
            <div id="admin-note-status" class="muted"></div>
          </form>
        ` : ''}
      </section>
    ` : ''}

    <section class="section-card glass-card">
      <h2 class="section-title">${escapeHtml(t.sectionCommunity)}</h2>
      <h3>${escapeHtml(t.communityNotes)}</h3>
      ${renderCommunityNotes(communityNotes, t)}

      <h3>${escapeHtml(t.communityPhotos)}</h3>
      ${renderParkPhotos(photos, t)}

      ${isApprovedUser ? `
        <div class="two-col" style="margin-top: 16px;">
          <form id="community-note-form" class="form-stack">
            <h3>${escapeHtml(t.addNoteTitle)}</h3>
            <input type="text" name="accessInfo" maxlength="300" placeholder="${escapeHtml(t.phAccess)}" />
            <input type="text" name="roadInfo" maxlength="300" placeholder="${escapeHtml(t.phRoad)}" />
            <input type="text" name="commsInfo" maxlength="300" placeholder="${escapeHtml(t.phComms)}" />
            <input type="text" name="parkingInfo" maxlength="300" placeholder="${escapeHtml(t.phParking)}" />
            <textarea name="comment" rows="3" required placeholder="${escapeHtml(t.phComment)}"></textarea>
            <button type="submit" class="park-btn">${escapeHtml(t.submitModeration)}</button>
            <div id="community-note-status" class="muted"></div>
          </form>

          <form id="community-photo-form" class="form-stack">
            <h3>${escapeHtml(t.uploadPhotoTitle)}</h3>
            <input type="file" name="photo" accept="image/*" required />
            <input type="text" name="caption" maxlength="200" placeholder="${escapeHtml(t.phCaption)}" />
            <button type="submit" class="park-btn">${escapeHtml(t.uploadPhoto)}</button>
            <div id="community-photo-status" class="muted"></div>
          </form>
        </div>
      ` : isAuthenticated ? `
        <div class="banner-warn" style="margin-top: 16px; margin-bottom: 0;">
          <div>
            ${userStatus === 'rejected' ? `
              <strong>${escapeHtml(t.rejectedTitle)} ${escapeHtml(viewer?.user?.callsign || '')}</strong>
              <div>${escapeHtml(t.rejectedText)}</div>
            ` : `
              <strong>⏳ ${escapeHtml(t.pendingPrefix)} ${escapeHtml(viewer?.user?.callsign || '')} ${escapeHtml(t.pendingSuffix)}</strong>
              <div>${escapeHtml(t.pendingText2)}</div>
            `}
          </div>
          <a class="park-btn" href="/me">${escapeHtml(t.cabinetBtn)}</a>
        </div>
      ` : isAdminWithoutProfile ? `
        <div class="banner-warn" style="margin-top: 16px; margin-bottom: 0;">
          <div>
            <strong>${escapeHtml(t.adminNoProfileTitle)}</strong>
            <div>${escapeHtml(t.adminNoProfileText)}</div>
          </div>
          <a class="park-btn" href="/me?redirect=${encodeURIComponent(redirectPath)}">${escapeHtml(t.loginByCallsign)}</a>
        </div>
      ` : `
        <div style="margin-top: 16px;">
          <h3>${escapeHtml(t.loginToAddTitle)}</h3>
          ${renderUnifiedAuthWidget({
            botUsername: botUsername || 'ru_pota_bot',
            redirectPath,
            sourceLabel: redirectPath,
            idPrefix: 'parkAuth',
            lang: activeLang,
          })}
        </div>
      `}
    </section>
  </main>
  ${renderPortalFooter({ lang: activeLang })}
  <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/js/bootstrap.bundle.min.js"></script>
  ${renderOutdoorModeScript(activeLang)}
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
  <script>
    (function () {
      const mapData = ${safeJsonForScript(mapPayload)};
      const parkKey = ${safeJsonForScript(parkKey)};
      const I18N = ${safeJsonForScript(jsI18n)};
      const mapEl = document.getElementById('park-map');
      if (mapEl && window.L) {
        const hasCoords = Number.isFinite(mapData.lat) && Number.isFinite(mapData.lon);
        const map = L.map(mapEl, { attributionControl: false }).setView(hasCoords ? [mapData.lat, mapData.lon] : [55.75, 37.61], hasCoords ? 11 : 4);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 18,
          attribution: I18N.mapAttribution
        }).addTo(map);
        if (hasCoords) {
          L.marker([mapData.lat, mapData.lon]).addTo(map).bindPopup(mapData.title || mapData.potaRef || '');
        }
        if (mapData.geometry) {
          try {
            const layer = L.geoJSON(mapData.geometry, {
              style: { color: '#a855f7', weight: 2.8, opacity: 0.95, fillColor: '#a855f7', fillOpacity: 0.24 }
            }).addTo(map);
            const bounds = layer.getBounds();
            if (bounds && bounds.isValid()) {
              map.fitBounds(bounds, { padding: [20, 20] });
            }
          } catch (e) {
            console.warn('GeoJSON render error:', e);
          }
        }
      }

      const adminForm = document.getElementById('admin-note-form');
      if (adminForm) {
        adminForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const status = document.getElementById('admin-note-status');
          const noteText = adminForm.querySelector('[name="note_text"]').value;
          const res = await fetch('/api/parks/' + encodeURIComponent(parkKey) + '/admin-note', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ note_text: noteText })
          });
          status.textContent = res.ok ? I18N.adminSaved : I18N.adminSaveError;
          if (res.ok) location.reload();
        });
      }

      const adminDel = document.getElementById('admin-note-delete');
      if (adminDel) {
        adminDel.addEventListener('click', async () => {
          const res = await fetch('/api/parks/' + encodeURIComponent(parkKey) + '/admin-note', { method: 'DELETE' });
          if (res.ok) location.reload();
        });
      }

      const noteForm = document.getElementById('community-note-form');
      if (noteForm) {
        noteForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const status = document.getElementById('community-note-status');
          const payload = {
            accessInfo: noteForm.querySelector('[name="accessInfo"]').value,
            roadInfo: noteForm.querySelector('[name="roadInfo"]').value,
            commsInfo: noteForm.querySelector('[name="commsInfo"]').value,
            parkingInfo: noteForm.querySelector('[name="parkingInfo"]').value,
            comment: noteForm.querySelector('[name="comment"]').value
          };
          const headers = { 'Content-Type': 'application/json' };
          try {
            const wt = localStorage.getItem('rupota_web_token');
            if (wt) headers['x-web-token'] = wt;
          } catch (_) {}
          const res = await fetch('/api/parks/' + encodeURIComponent(parkKey) + '/notes', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload)
          });
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            status.textContent = data?.note?.status === 'approved'
              ? I18N.notePublished
              : I18N.noteSentModeration;
            noteForm.reset();
            setTimeout(() => location.reload(), 600);
          } else {
            const errData = await res.json().catch(() => ({}));
            status.textContent = errData?.error || I18N.noteSendError;
          }
        });
      }

      const photoForm = document.getElementById('community-photo-form');
      if (photoForm) {
        photoForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const status = document.getElementById('community-photo-status');
          const fileInput = photoForm.querySelector('[name="photo"]');
          const captionInput = photoForm.querySelector('[name="caption"]');
          const file = fileInput && fileInput.files && fileInput.files[0];
          if (!file) {
            status.textContent = I18N.chooseFile;
            return;
          }
          const headers = {
            'Content-Type': file.type || 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name || 'photo.jpg')
          };
          const caption = captionInput ? captionInput.value.trim() : '';
          if (caption) {
            headers['X-Photo-Caption'] = encodeURIComponent(caption);
          }
          try {
            const wt = localStorage.getItem('rupota_web_token');
            if (wt) headers['x-web-token'] = wt;
          } catch (_) {}
          const res = await fetch('/api/parks/' + encodeURIComponent(parkKey) + '/photos', {
            method: 'POST',
            headers,
            body: file
          });
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            status.textContent = data?.photo?.status === 'approved'
              ? I18N.photoPublished
              : I18N.photoSentModeration;
            photoForm.reset();
            setTimeout(() => location.reload(), 600);
          } else {
            const errData = await res.json().catch(() => ({}));
            status.textContent = errData?.error || I18N.photoUploadError;
          }
        });
      }
    })();
  </script>
</body>
</html>`;
}
