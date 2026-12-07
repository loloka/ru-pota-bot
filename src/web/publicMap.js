import { createRequire } from 'module';
import { safeJsonForScript } from '../services/webAuthService.js';

const require = createRequire(import.meta.url);
const { version: APP_VERSION } = require('../../package.json');

/**
 * RU-POTA Public Map Page (HTML & Leaflet Web Application)
 * Accessible publicly at pota.r9o.ru/ and pota.r9o.ru/map without authentication.
 * Provides radio amateurs with full-screen interactive boundaries and RDA overlays.
 */

export function renderPublicMapHtml(options = {}) {
  const isAuthed = Boolean(options.isAuthed);
  const isAdmin = Boolean(options.isAdmin);
  const user = options.user || null;
  const displayName = user?.callsign || user?.first_name || '';

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>Карта парков POTA и ООПТ России | RU-POTA Hub</title>
  <meta name="description" content="Интерактивная карта ООПТ России, парков дипломной программы Parks on the Air (POTA), границ заповедников и районов RDA.">
  <link rel="icon" type="image/svg+xml" href="/app/favicon.svg">
  
  <!-- Bootstrap 5 & Icons -->
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.css">
  
  <!-- Leaflet 1.9.4 -->
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  
  <!-- SweetAlert2 -->
  <script src="https://cdn.jsdelivr.net/npm/sweetalert2@11"></script>

  <link rel="stylesheet" href="/static/public-map.css?v=${encodeURIComponent(APP_VERSION)}">
</head>
<body>

  <!-- Top Navigation Header -->
  <header id="public-header">
    
    <!-- Top Row (On desktop: aligned left with brand; On mobile: top row across screen) -->
    <div class="header-brand-actions d-flex align-items-center justify-content-between">
      
      <!-- Brand & Home Link -->
      <div class="d-flex align-items-center">
        <a href="/" class="brand-title" title="RU-POTA Главная">
          <img src="/assets/pota-logo.png" alt="POTA" style="width: 20px; height: 20px; object-fit: contain; margin-right: 4px;" />
          <span class="logo-text">RU-POTA</span>
        </a>
      </div>

      <!-- Mobile Right Quick Actions & Menu (<= 768px) -->
      <div class="d-flex d-md-none align-items-center gap-1.5">
        <a href="/donate" class="btn btn-sm btn-warning fw-semibold d-inline-flex align-items-center gap-1 shadow-sm text-dark py-1 px-2" style="font-size: 12px;" title="Поддержать проект">
          <i class="bi bi-heart-fill text-danger"></i>
          <span>Поддержать</span>
        </a>

        <!-- Mobile More Menu Dropdown -->
        <div class="dropdown">
          <button class="btn btn-sm btn-outline-secondary py-1 px-2" type="button" data-bs-toggle="dropdown" aria-expanded="false" title="Меню">
            <i class="bi bi-three-dots-vertical"></i>
          </button>
          <ul class="dropdown-menu dropdown-menu-dark dropdown-menu-end shadow-lg" style="min-width: 210px; z-index: 2005;">
            <li><a class="dropdown-item" href="/"><i class="bi bi-grid-fill text-success me-2"></i>Хаб RU-POTA</a></li>
            <li><a class="dropdown-item" href="/guide"><i class="bi bi-journal-text text-info me-2"></i>Гайд и регламент</a></li>
            <li><a class="dropdown-item" href="https://pota.r9o.ru/app/" target="_blank"><i class="bi bi-phone text-success me-2"></i>Mini App</a></li>
            <li><a class="dropdown-item" href="/donate"><i class="bi bi-heart-fill text-danger me-2"></i>Поддержать проект</a></li>
            <li><a class="dropdown-item" href="/contacts"><i class="bi bi-info-circle text-secondary me-2"></i>Контакты</a></li>
            <li><a class="dropdown-item" href="/chat"><i class="bi bi-chat-dots text-primary me-2"></i>Чат сообщества</a></li>
            <li><hr class="dropdown-divider"></li>
            ${(user || isAuthed) ? `
              <li><a class="dropdown-item" href="/me"><i class="bi bi-person-fill text-success me-2"></i>Кабинет (${displayName})</a></li>
            ` : `
              <li><a class="dropdown-item" href="/me?redirect=/map"><i class="bi bi-box-arrow-in-right text-success me-2"></i>Войти в кабинет</a></li>
            `}
            ${isAdmin ? `
              <li><a class="dropdown-item text-primary" href="/admin"><i class="bi bi-gear-fill me-2"></i>Панель координатора</a></li>
            ` : ''}
          </ul>
        </div>
      </div>

    </div>

    <!-- Center Group: Region Selector & Live Search (Inline on desktop, full-width 2nd row on mobile) -->
    <div class="header-search-region-group">
      <!-- Region Dropdown with Groups -->
      <div id="region-select-wrapper">
        <select id="region-select" class="form-select form-select-sm bg-dark text-light border-secondary">
          <option value="">🇷🇺 Вся Россия (обзор)</option>
        </select>
      </div>

      <!-- Live Search Input with Autocomplete -->
      <div id="search-box-wrapper">
        <div class="input-group input-group-sm">
          <span class="input-group-text bg-dark border-secondary text-secondary"><i class="bi bi-search"></i></span>
          <input type="text" id="search-input" class="form-control bg-dark text-light border-secondary" placeholder="RU-0001, город РФ, KO85, RDA (MO-01)..." autocomplete="off">
        </div>
        <div id="search-suggestions"></div>
      </div>
    </div>

    <!-- Desktop Right Navigation Buttons (Hidden on mobile) -->
    <div class="d-none d-md-flex align-items-center gap-2">
      <!-- Direct Mini App link -->
      <a href="https://pota.r9o.ru/app/" target="_blank" class="btn btn-sm btn-outline-success d-flex align-items-center gap-1.5" title="Запустить Telegram Mini App">
        <i class="bi bi-phone"></i>
        <span>Mini App</span>
      </a>

      <!-- Guide / Handbook -->
      <a href="/guide" class="btn btn-sm btn-outline-info d-flex align-items-center gap-1.5" title="Памятка участника и регламент программы POTA">
        <i class="bi bi-journal-text"></i>
        <span>Гайд</span>
      </a>

      <!-- Contacts Page -->
      <a href="/contacts" class="btn btn-sm btn-outline-secondary d-none d-md-inline-flex align-items-center gap-1" title="Контакты и координаторы">
        <i class="bi bi-info-circle"></i>
        <span>Контакты</span>
      </a>

      <!-- Standalone Donate Page -->
      <a href="/donate" class="btn btn-sm btn-warning fw-semibold d-flex align-items-center gap-1.5 shadow-sm text-dark">
        <i class="bi bi-heart-fill text-danger"></i>
        <span>Поддержать</span>
      </a>

      <!-- Reps & Admin link only when admin -->
      ${isAdmin ? `
        <a href="/admin" class="btn btn-sm btn-primary d-flex align-items-center gap-1" title="Панель управления координатора">
          <i class="bi bi-speedometer2"></i>
          <span>Админка</span>
        </a>
      ` : user ? `
        <a href="/me" class="btn btn-sm btn-outline-success d-flex align-items-center gap-1" title="Личный кабинет">
          <i class="bi bi-person-fill"></i>
          <span>${displayName}</span>
        </a>
      ` : `
        <a href="/me?redirect=/map" class="btn btn-sm btn-outline-success d-flex align-items-center gap-1" title="Войти в личный кабинет">
          <i class="bi bi-box-arrow-in-right"></i>
          <span>Войти</span>
        </a>
      `}
    </div>

  </header>

  <!-- Main Map Container -->
  <main id="map-container">
    <div id="map"></div>

    <!-- Restricted Region Alert Banner -->
    <div id="region-restricted-banner">
      <i class="bi bi-exclamation-triangle-fill"></i>
      <span id="region-restricted-text">Добавление новых парков временно ограничено правилами POTA USA. Границы ООПТ и районы RDA доступны для ознакомления.</span>
    </div>

    <!-- Floating Top-Left Compact Toolbar: Layers, Nearby, Live Spots -->
    <div class="map-floating-panel">
      <div class="d-flex align-items-center gap-1.5">
        <!-- Layers Button -->
        <button id="btn-layers-toggle" class="btn btn-xs btn-outline-light rounded-pill px-2.5 py-1 fw-semibold d-flex align-items-center gap-1.5 shadow-sm" type="button" style="font-size: 11.5px; border-color: rgba(255,255,255,0.25);">
          <i class="bi bi-stack text-success"></i>
          <span>Слои</span>
          <i class="bi bi-chevron-down" style="font-size:9px;"></i>
        </button>

        <!-- Nearby Parks Button -->
        <button class="btn btn-xs btn-outline-light rounded-pill px-2.5 py-1 fw-semibold d-flex align-items-center gap-1 shadow-sm" type="button" onclick="showNearbyParksModal()" style="font-size: 11.5px; border-color: rgba(255,255,255,0.25);" title="Ближайшие парки POTA к перекрестию в центре карты">
          <span>🧭</span>
          <span>Рядом</span>
        </button>

        <!-- Live Spots Button -->
        <button id="btn-live-spots" class="btn btn-xs btn-outline-light rounded-pill px-2.5 py-1 fw-semibold d-flex align-items-center gap-1 shadow-sm" type="button" onclick="showLiveSpotsModal()" style="font-size: 11.5px; border-color: rgba(16,185,129,0.45);" title="Кто сейчас в эфире (RU-POTA)">
          <span>📡</span>
          <span class="d-none d-md-inline">В эфире</span>
          <span id="live-spots-badge" class="badge rounded-pill bg-secondary text-light font-monospace" style="font-size:10px;padding:2px 5px;">0</span>
        </button>
      </div>
    </div>

    <!-- Unified Floating Layers & Basemap Panel -->
    <div id="layers-popover" class="map-floating-popover" style="display:none; position:fixed; top:146px; left:12px; width:275px; max-height:72vh; overflow-y:auto; z-index:9999; background:rgba(15,23,42,0.98); backdrop-filter:blur(14px); border:1px solid rgba(148,163,184,0.25); border-radius:14px; padding:12px 14px; box-shadow:0 16px 40px rgba(0,0,0,0.8); color:#f1f5f9;">
      <div class="d-flex align-items-center justify-content-between mb-2">
        <span class="text-uppercase text-secondary font-monospace" style="font-size:10px;font-weight:700;">Карта-основа</span>
        <button type="button" class="btn-close btn-close-white" style="font-size:10px;" onclick="closeAllPopovers()"></button>
      </div>
      <div class="d-grid gap-1 mb-2">
        <a class="dropdown-item rounded px-2 py-1 active base-map-opt" href="#" data-base="twogis">🇷🇺 2ГИС (Россия)</a>
        <a class="dropdown-item rounded px-2 py-1 base-map-opt" href="#" data-base="osm">🌍 OpenStreetMap</a>
        <a class="dropdown-item rounded px-2 py-1 base-map-opt" href="#" data-base="google_map">🗺️ Google Карта</a>
        <a class="dropdown-item rounded px-2 py-1 base-map-opt" href="#" data-base="google_sat">🛰️ Google Спутник</a>
        <a class="dropdown-item rounded px-2 py-1 base-map-opt" href="#" data-base="satellite">🛰️ Спутник (Esri)</a>
        <a class="dropdown-item rounded px-2 py-1 base-map-opt" href="#" data-base="dark">🌑 Тёмная карта</a>
      </div>
      <hr class="border-secondary border-opacity-25 my-2">
      <div class="text-uppercase text-secondary font-monospace mb-1.5" style="font-size:10px;font-weight:700;">Объекты и слои</div>
      <div class="d-flex flex-column gap-1.5">
        <div class="form-check form-switch m-0">
          <input class="form-check-input" type="checkbox" id="chk-pota" checked onchange="toggleLayerFilter('pota', this.checked)">
          <label class="form-check-label small fw-semibold text-success" for="chk-pota">⭐ Парки POTA (<span id="count-pota">...</span>)</label>
        </div>
        <div class="form-check form-switch m-0">
          <input class="form-check-input" type="checkbox" id="chk-candidates" onchange="toggleLayerFilter('candidates', this.checked)">
          <label class="form-check-label small text-secondary" for="chk-candidates">🌲 Кандидаты ООПТ (<span id="count-candidates">...</span>)</label>
        </div>
        <hr class="border-secondary border-opacity-25 my-1">
        <div class="form-check form-switch m-0">
          <input class="form-check-input wms-toggle" type="checkbox" id="wms-rda" data-layer="rda">
          <label class="form-check-label small" for="wms-rda">🗺️ Районы RDA (2025)</label>
        </div>
        <div class="form-check form-switch m-0">
          <input class="form-check-input wms-toggle" type="checkbox" id="wms-raza" data-layer="raza">
          <label class="form-check-label small" for="wms-raza">⚡ Зоны RAZA</label>
        </div>
        <div class="form-check form-switch m-0">
          <input class="form-check-input wms-toggle" type="checkbox" id="wms-qth" data-layer="qth">
          <label class="form-check-label small" for="wms-qth">🌐 Сетка GRID</label>
        </div>
        <div class="form-check form-switch m-0">
          <input class="form-check-input wms-toggle" type="checkbox" id="wms-all-boundaries" data-layer="all_boundaries">
          <label class="form-check-label small" for="wms-all-boundaries">📐 Границы парков (зум 9+)</label>
        </div>
      </div>
    </div>

    <!-- Zoom Hint Pill when viewing all of Russia at zoom < 6 -->
    <div id="zoom-hint-pill" style="display:none; position:absolute; top:62px; left:50%; transform:translateX(-50%); z-index:990; background:rgba(15,23,42,0.88); backdrop-filter:blur(10px); border:1px solid rgba(16,185,129,0.35); border-radius:999px; padding:4px 12px; font-size:11px; color:#cbd5e1; white-space:nowrap; pointer-events:none; box-shadow:0 4px 14px rgba(0,0,0,0.4);">
      🔍 Приблизьте карту (зум 6+) или выберите регион для показа парков
    </div>

    <!-- Subtle Map Center Crosshair (for Nearby Parks distance/bearing) -->
    <div id="map-crosshair" style="position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); z-index:450; pointer-events:none; opacity:0.45;" title="Центр карты">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <line x1="12" y1="2" x2="12" y2="8" stroke="#0f172a" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="12" y1="16" x2="12" y2="22" stroke="#0f172a" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="2" y1="12" x2="8" y2="12" stroke="#0f172a" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="16" y1="12" x2="22" y2="12" stroke="#0f172a" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="12" y1="2" x2="12" y2="8" stroke="#34d399" stroke-width="1.2" stroke-linecap="round"/>
        <line x1="12" y1="16" x2="12" y2="22" stroke="#34d399" stroke-width="1.2" stroke-linecap="round"/>
        <line x1="2" y1="12" x2="8" y2="12" stroke="#34d399" stroke-width="1.2" stroke-linecap="round"/>
        <line x1="16" y1="12" x2="22" y2="12" stroke="#34d399" stroke-width="1.2" stroke-linecap="round"/>
        <circle cx="12" cy="12" r="2" fill="#10b981" stroke="#0f172a" stroke-width="1"/>
      </svg>
    </div>

    <!-- Live Maidenhead & Coordinates Bar (Bottom-Right) -->
    <div id="live-qth-bar" onclick="copyLiveQth()" title="Центр карты (перекрестие): нажмите, чтобы скопировать QTH и координаты" style="position:absolute; bottom:14px; right:14px; z-index:998; background:rgba(15,23,42,0.88); backdrop-filter:blur(10px); border:1px solid rgba(255,255,255,0.14); border-radius:10px; padding:5px 10px; font-size:11px; font-family:monospace; color:#cbd5e1; cursor:pointer; display:flex; align-items:center; gap:6px; box-shadow:0 4px 16px rgba(0,0,0,0.4);">
      <span style="color:#34d399; font-size:13px; line-height:1;" aria-hidden="true">⌖</span>
      <span id="live-qth-grid" style="color:#60a5fa; font-weight:800;">KO85ts</span>
      <span style="color:#475569;">•</span>
      <span id="live-qth-coords">55.7558, 37.6173</span>
    </div>

    <!-- Multi-Card Comparison Bar (Bottom-Left above legend) -->
    <div id="pinned-cards-bar" style="display:none; position:absolute; bottom:54px; left:14px; right:14px; max-width:560px; z-index:998; background:rgba(15,23,42,0.92); backdrop-filter:blur(12px); border:1px solid rgba(16,185,129,0.4); border-radius:12px; padding:6px 10px; box-shadow:0 8px 24px rgba(0,0,0,0.45);">
      <div class="d-flex align-items-center justify-content-between gap-2 flex-wrap">
        <div id="pinned-cards-tabs" class="d-flex align-items-center gap-1 flex-wrap"></div>
        <div class="d-flex align-items-center gap-2 ms-auto">
          <span id="pinned-cards-dist" class="badge bg-primary bg-opacity-25 text-info border border-info border-opacity-25 font-monospace" style="display:none; font-size:10.5px;"></span>
          <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1.5" style="font-size:10px;" onclick="clearPinnedCards()" title="Закрыть все вкладки">Все ✕</button>
        </div>
      </div>
    </div>

    <!-- Floating Bottom Legend -->
    <div class="map-floating-legend hide-mobile">
      <div class="legend-item">
        <span class="legend-dot" style="background: #10b981; border: 1.5px solid #fff;"></span>
        <span>Официальный парк POTA</span>
      </div>
      <div class="legend-item">
        <span class="legend-dot" style="background: #64748b;"></span>
        <span>Кандидат ООПТ</span>
      </div>
      <div class="legend-item text-secondary">
        <span>Клик по точке загружает векторные границы ООПТ</span>
      </div>
    </div>
  </main>

  <!-- Scripts -->
  <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/js/bootstrap.bundle.min.js"></script>
  <script>
    window.__PUBLIC_MAP_CONFIG__ = ${safeJsonForScript({ displayName, version: APP_VERSION })};
  </script>
  <script src="/static/public-map.js?v=${encodeURIComponent(APP_VERSION)}"></script>
</body>
</html>`;
}
