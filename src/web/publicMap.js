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

  <style>
    :root {
      --header-height: 56px;
    }
    * {
      box-sizing: border-box;
    }
    body, html {
      height: 100%;
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      overflow: hidden;
      background: #0b0f19;
      color: #f8f9fa;
    }
    #public-header {
      height: var(--header-height);
      background: rgba(11, 15, 25, 0.95);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      z-index: 1000;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 16px;
    }
    .header-search-region-group {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: 1 1 auto;
      max-width: 580px;
      margin: 0 16px;
    }
    #region-select-wrapper {
      min-width: 190px;
      max-width: 260px;
      flex: 1 1 230px;
    }
    #search-box-wrapper {
      position: relative;
      min-width: 190px;
      flex: 1 1 280px;
    }
    #map-container {
      height: calc(100vh - var(--header-height));
      width: 100vw;
      position: relative;
    }
    #map {
      height: 100%;
      width: 100%;
      background: #0b0f19;
    }
    .brand-title {
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: #fff;
      text-decoration: none;
      letter-spacing: -0.3px;
      line-height: 1;
      flex-shrink: 0;
    }
    .brand-title:hover {
      color: #10b981;
    }
    .brand-title .logo-icon {
      font-size: 24px;
      line-height: 1;
    }
    .brand-title .logo-text {
      font-size: 18px;
      font-weight: 800;
      letter-spacing: -0.5px;
    }

    /* Floating Control Panels */
    .map-floating-panel {
      position: absolute;
      top: 14px;
      left: 14px;
      z-index: 999;
      background: rgba(15, 23, 42, 0.88);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 50px;
      padding: 6px 14px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
      max-width: calc(100vw - 28px);
    }
    .filter-chip {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 20px;
      padding: 3px 10px;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      user-select: none;
      transition: all 0.15s ease;
    }
    .filter-chip:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .filter-chip.active-pota {
      background: rgba(16, 185, 129, 0.15);
      border-color: rgba(16, 185, 129, 0.4);
      color: #34d399;
    }
    .filter-chip.active-candidates {
      background: rgba(148, 163, 184, 0.15);
      border-color: rgba(148, 163, 184, 0.4);
      color: #cbd5e1;
    }

    /* Search Dropdown Suggestions */
    #search-box-wrapper {
      position: relative;
    }
    #search-suggestions {
      position: absolute;
      top: 100%;
      left: 0;
      right: 0;
      background: #1e293b;
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 8px;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.6);
      max-height: 340px;
      overflow-y: auto;
      z-index: 1050;
      display: none;
      margin-top: 4px;
    }
    .suggestion-item {
      padding: 8px 12px;
      cursor: pointer;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      font-size: 12px;
      transition: background 0.15s;
    }
    .suggestion-item:last-child {
      border-bottom: none;
    }
    .suggestion-item:hover {
      background: rgba(16, 185, 129, 0.15);
    }

    /* Floating Legend */
    .map-floating-legend {
      position: absolute;
      bottom: 16px;
      left: 14px;
      z-index: 999;
      background: rgba(15, 23, 42, 0.9);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 30px;
      padding: 6px 16px;
      font-size: 11.5px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .legend-item {
      display: flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .legend-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
    }

    /* Restricted Region Warning Banner */
    #region-restricted-banner {
      position: absolute;
      top: 68px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 998;
      background: rgba(245, 158, 11, 0.95);
      color: #000;
      font-weight: 600;
      font-size: 12px;
      padding: 6px 16px;
      border-radius: 30px;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.4);
      display: none;
      align-items: center;
      gap: 8px;
      max-width: 90vw;
      text-align: center;
    }

    /* Leaflet Popup Styling */
    .leaflet-popup-content-wrapper {
      background: rgba(15, 23, 42, 0.96);
      backdrop-filter: blur(14px);
      color: #f1f5f9;
      border-radius: 14px;
      box-shadow: 0 20px 35px -5px rgba(0, 0, 0, 0.7);
      border: 1px solid rgba(148, 163, 184, 0.18);
      padding: 0;
    }
    .leaflet-popup-content {
      margin: 0 !important;
      width: auto !important;
    }
    .leaflet-popup-tip {
      background: rgba(15, 23, 42, 0.96);
    }
    .leaflet-container .leaflet-popup-close-button {
      top: 8px !important;
      right: 8px !important;
      width: 28px !important;
      height: 28px !important;
      border-radius: 50% !important;
      background: rgba(239, 68, 68, 0.22) !important;
      border: 1px solid rgba(239, 68, 68, 0.55) !important;
      color: #fca5a5 !important;
      font-size: 18px !important;
      font-weight: 800 !important;
      line-height: 25px !important;
      text-align: center !important;
      padding: 0 !important;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
      transition: all 0.15s ease !important;
    }
    .leaflet-container .leaflet-popup-close-button:hover {
      background: rgba(239, 68, 68, 0.42) !important;
      border-color: rgba(248, 113, 113, 0.85) !important;
      color: #ffffff !important;
    }
    .oopt-card-popup {
      font-family: inherit;
      min-width: 280px;
      max-width: 330px;
      font-size: 12px;
      padding: 12px 14px;
    }
    .popup-collapsed-bar {
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
      padding: 2px 0;
    }
    .park-stats-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
      background: rgba(30, 41, 59, 0.75);
      border: 1px solid rgba(148, 163, 184, 0.14);
      border-radius: 10px;
      padding: 7px 8px;
      margin: 8px 0;
      text-align: center;
    }
    .park-stat-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      font-weight: 800;
      font-size: 12.5px;
      color: #f8fafc;
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .park-stat-lbl {
      font-size: 9.5px;
      color: #94a3b8;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-top: 2px;
    }
    .park-actions-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 6px;
      margin-top: 8px;
    }
    .park-action-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      padding: 6px 8px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 600;
      text-decoration: none;
      border: 1px solid rgba(148, 163, 184, 0.22);
      background: rgba(30, 41, 59, 0.85);
      color: #e2e8f0;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .park-action-btn:hover {
      background: rgba(51, 65, 85, 0.95);
      color: #fff;
      border-color: rgba(148, 163, 184, 0.4);
    }
    .park-action-btn.primary {
      background: rgba(16, 185, 129, 0.14);
      border-color: rgba(16, 185, 129, 0.38);
      color: #34d399;
    }
    .park-action-btn.primary:hover {
      background: rgba(16, 185, 129, 0.25);
      color: #6ee7b7;
    }
    .park-action-btn.info {
      background: rgba(56, 189, 248, 0.12);
      border-color: rgba(56, 189, 248, 0.32);
      color: #38bdf8;
    }
    .park-action-btn.info:hover {
      background: rgba(56, 189, 248, 0.22);
    }
    .park-action-btn.parking {
      background: rgba(59, 130, 246, 0.14);
      border-color: rgba(59, 130, 246, 0.35);
      color: #60a5fa;
    }
    .park-action-btn.parking:hover {
      background: rgba(59, 130, 246, 0.25);
    }
    .park-action-btn.warn {
      background: rgba(245, 158, 11, 0.1);
      border-color: rgba(245, 158, 11, 0.28);
      color: #fbbf24;
    }
    .park-action-btn.warn:hover {
      background: rgba(245, 158, 11, 0.2);
      border-color: rgba(245, 158, 11, 0.5);
      color: #fde68a;
    }
    .park-open-btn {
      width: 100%;
      margin-top: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 8px 12px;
      border-radius: 9px;
      font-size: 12px;
      font-weight: 700;
      text-decoration: none;
      background: linear-gradient(135deg, rgba(16, 185, 129, 0.24), rgba(5, 150, 105, 0.34));
      border: 1px solid rgba(16, 185, 129, 0.55);
      color: #6ee7b7;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(16, 185, 129, 0.16);
      transition: all 0.15s ease;
    }
    .park-open-btn:hover {
      background: linear-gradient(135deg, rgba(16, 185, 129, 0.36), rgba(5, 150, 105, 0.48));
      border-color: rgba(52, 211, 153, 0.8);
      color: #ecfdf5;
    }
    }
    .swal2-popup input::placeholder,
    .swal2-popup textarea::placeholder,
    #search-input::placeholder {
      color: #94a3b8 !important;
      opacity: 1 !important;
    }
    .park-hover-tooltip {
      background: rgba(15, 23, 42, 0.94) !important;
      color: #f8fafc !important;
      border: 1px solid rgba(16, 185, 129, 0.45) !important;
      border-radius: 8px !important;
      padding: 4px 8px !important;
      font-size: 11.5px !important;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5) !important;
      white-space: nowrap;
      max-width: 280px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .park-hover-tooltip::before {
      border-top-color: rgba(16, 185, 129, 0.45) !important;
    }

    /* Leaflet zoom controls shifted to right */
    .leaflet-top.leaflet-right {
      margin-top: 10px;
      margin-right: 10px;
    }
    .leaflet-control-zoom {
      border: 1px solid rgba(255, 255, 255, 0.15) !important;
      border-radius: 10px !important;
      overflow: hidden;
      box-shadow: 0 4px 15px rgba(0, 0, 0, 0.4) !important;
    }
    .leaflet-control-zoom a {
      background: #1e293b !important;
      color: #f1f5f9 !important;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1) !important;
    }
    .leaflet-control-zoom a:hover {
      background: #334155 !important;
      color: #10b981 !important;
    }

    @media (max-width: 768px) {
      :root {
        --header-height: 94px;
      }
      .leaflet-top.leaflet-right {
        top: 56px !important;
        margin-top: 8px !important;
      }
      #public-header {
        height: var(--header-height);
        flex-direction: column;
        justify-content: center;
        padding: 6px 12px !important;
        gap: 6px;
      }
      .header-brand-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        width: 100%;
      }
      .header-search-region-group {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        margin: 0 !important;
        max-width: 100% !important;
      }
      #region-select-wrapper {
        flex: 1 1 45%;
        min-width: 0;
        max-width: none;
      }
      #search-box-wrapper {
        flex: 1 1 55%;
        min-width: 0;
      }
      #region-select {
        height: 32px;
        font-size: 12px;
        padding: 2px 22px 2px 8px;
        text-overflow: ellipsis;
      }
      #search-input {
        height: 32px;
        font-size: 12px;
        padding: 2px 6px;
      }
      #search-suggestions {
        position: fixed !important;
        top: 96px !important;
        left: 8px !important;
        right: 8px !important;
        max-height: 60vh !important;
        z-index: 2000 !important;
        box-shadow: 0 12px 30px rgba(0,0,0,0.8) !important;
      }
      .brand-title .logo-text {
        font-size: 16px;
      }
      .map-floating-panel {
        top: 8px !important;
        left: 8px !important;
        padding: 4px 10px !important;
        max-width: calc(100vw - 16px) !important;
        overflow-x: auto !important;
        white-space: nowrap !important;
        -webkit-overflow-scrolling: touch;
      }
      .filter-chip {
        padding: 3px 8px !important;
        font-size: 11px !important;
      }
      .map-floating-legend {
        display: none !important;
      }
    }
  </style>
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
    <div id="live-qth-bar" onclick="copyLiveQth()" title="Нажмите, чтобы скопировать QTH-локатор и координаты" style="position:absolute; bottom:14px; right:14px; z-index:998; background:rgba(15,23,42,0.88); backdrop-filter:blur(10px); border:1px solid rgba(255,255,255,0.14); border-radius:10px; padding:5px 10px; font-size:11px; font-family:monospace; color:#cbd5e1; cursor:pointer; display:flex; align-items:center; gap:6px; box-shadow:0 4px 16px rgba(0,0,0,0.4);">
      <span id="live-qth-grid" style="color:#60a5fa; font-weight:800;">KO85ts</span>
      <span style="color:#475569;">•</span>
      <span id="live-qth-coords">55.7558, 37.6173</span>
      <span style="color:#475569;">•</span>
      <span id="live-qth-zoom" style="color:#94a3b8;">z5</span>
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
    const BASE_MAPS = {
      twogis: {
        url: 'https://tile{s}.maps.2gis.com/tiles?x={x}&y={y}&z={z}',
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 18,
      },
      osm: {
        url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        subdomains: 'abc',
        maxZoom: 19,
      },
      google_map: {
        url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=ru',
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 19,
      },
      google_sat: {
        url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=ru',
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 19,
      },
      satellite: {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        subdomains: 'abc',
        maxZoom: 18,
      },
      dark: {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        subdomains: 'abc',
        maxZoom: 16,
      }
    };

    let map = null;
    let baseLayer = null;
    let fallbackOsmLayer = null;
    let rdaHighlightLayer = null;
    let potaGroup = null;
    let candidateGroup = null;
    let newRdaGroup = null;
    let maidenheadGroup = null;
    let facilitiesGroup = null;
    let batchBoundariesGroup = null;
    let gridHighlightLayer = null;
    let facilitiesCache = new Map();
    let facilitiesTimer = null;
    let batchBoundariesTimer = null;
    const batchBoundaryDrawnNids = new Set();
    let isQthEnabled = false;
    let isFacilitiesEnabled = false;
    let isAllBoundariesEnabled = false;
    let razaPointsGroup = null;
    let razaPointsCache = null;
    let pinnedCards = [];
    let activePinnedKey = null;
    const boundaryLayersMap = new Map();
    const boundaryGeoCache = new Map();
    const BOUNDARY_COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#ec4899', '#a855f7'];
    let wmsLayers = {};

    let showPota = true;
    let showCandidates = false;

    let allPointsData = { matched: [], unmatchedPota: [], candidates: [] };
    let allRegionsList = [];
    let currentRegion = '';
    let lastOverviewHidden = null;

    function initMap() {
      // Zoom controls explicitly positioned at topright to avoid overlapping filter panel
      map = L.map('map', {
        center: [55.75, 50.0],
        zoom: 5,
        minZoom: 3,
        maxZoom: 18,
        zoomControl: false,
        attributionControl: false,
        preferCanvas: true,
        closePopupOnClick: false
      });

      L.control.zoom({ position: 'topright' }).addTo(map);

      // GPS Live Tracking Control right below zoom buttons
      const GpsControl = L.Control.extend({
        options: { position: 'topright' },
        onAdd: function() {
          const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control');
          const btn = L.DomUtil.create('a', '', container);
          btn.id = 'btn-gps-track';
          btn.href = '#';
          btn.title = 'Отслеживать мою геолокацию (GPS)';
          btn.innerHTML = '📍';
          btn.style.cssText = 'background:#1e293b;color:#f1f5f9;font-size:15px;display:flex;align-items:center;justify-content:center;width:30px;height:30px;text-decoration:none;';
          L.DomEvent.disableClickPropagation(container);
          L.DomEvent.on(btn, 'click', function(e) {
            L.DomEvent.preventDefault(e);
            window.toggleGpsTracking();
          });
          return container;
        }
      });
      new GpsControl().addTo(map);

      window.addEventListener('resize', () => {
        if (map) map.invalidateSize();
      });
      window.addEventListener('orientationchange', () => {
        setTimeout(() => { if (map) map.invalidateSize(); }, 200);
      });

      // Saved settings in localStorage (all overlays OFF by default for clean map)
      const DEFAULT_PUBLIC_LAYERS = { rda: false, raza: false, qth: false, all_boundaries: false, sota: false, facilities: false };
      let savedLayers = { ...DEFAULT_PUBLIC_LAYERS };
      try {
        const raw = localStorage.getItem('rupota_public_layers_v3');
        if (raw) savedLayers = { ...DEFAULT_PUBLIC_LAYERS, ...JSON.parse(raw) };
      } catch (_) {}

      let savedBase = 'twogis';
      try {
        const b = localStorage.getItem('rupota_public_basemap');
        if (b && BASE_MAPS[b]) savedBase = b;
      } catch (_) {}

      function setBaseMap(key) {
        if (baseLayer) { map.removeLayer(baseLayer); baseLayer = null; }
        if (fallbackOsmLayer) { map.removeLayer(fallbackOsmLayer); fallbackOsmLayer = null; }

        // Always keep OSM underneath 2GIS so transparent/missing border tiles never show black squares
        if (key === 'twogis') {
          fallbackOsmLayer = L.tileLayer(BASE_MAPS.osm.url, {
            subdomains: BASE_MAPS.osm.subdomains || 'abc',
            maxZoom: BASE_MAPS.osm.maxZoom || 19,
            zIndex: 0
          }).addTo(map);
          fallbackOsmLayer.bringToBack();
        }

        const cfg = BASE_MAPS[key] || BASE_MAPS.twogis;
        baseLayer = L.tileLayer(cfg.url, {
          subdomains: cfg.subdomains || 'abc',
          maxZoom: cfg.maxZoom || 18,
          zIndex: 1
        }).addTo(map);
        if (key === 'twogis') {
          baseLayer.on('tileerror', (ev) => {
            if (ev.tile) ev.tile.style.display = 'none';
          });
        }
      }

      setBaseMap(savedBase);
      document.querySelectorAll('.base-map-opt').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-base') === savedBase);
      });

      // Create dedicated boundaryPane below overlayPane (400) for vector boundaries
      // pointer-events: none ensures boundaries never intercept clicks intended for markers
      map.createPane('boundaryPane');
      map.getPane('boundaryPane').style.zIndex = 350;
      map.getPane('boundaryPane').style.pointerEvents = 'none';

      potaGroup = L.layerGroup().addTo(map);
      candidateGroup = L.layerGroup();
      if (showCandidates) candidateGroup.addTo(map);
      newRdaGroup = L.layerGroup().addTo(map);
      maidenheadGroup = L.layerGroup().addTo(map);
      facilitiesGroup = L.layerGroup().addTo(map);
      batchBoundariesGroup = L.layerGroup().addTo(map);
      razaPointsGroup = L.layerGroup().addTo(map);

      function updateLiveQthBar(latlng) {
        if (!latlng) return;
        const grid = latLonToMaidenhead(latlng.lat, latlng.lng);
        const gridEl = document.getElementById('live-qth-grid');
        const coordsEl = document.getElementById('live-qth-coords');
        const zoomEl = document.getElementById('live-qth-zoom');
        if (gridEl) gridEl.textContent = grid;
        if (coordsEl) coordsEl.textContent = latlng.lat.toFixed(4) + ', ' + latlng.lng.toFixed(4);
        if (zoomEl) zoomEl.textContent = 'z' + map.getZoom();
      }
      map.on('mousemove', (e) => updateLiveQthBar(e.latlng));
      map.on('moveend zoomend', () => {
        updateLiveQthBar(map.getCenter());
        if (isQthEnabled) renderMaidenheadGrid();
        if (isFacilitiesEnabled) scheduleFacilitiesLoad();
        if (isAllBoundariesEnabled) scheduleBatchBoundariesLoad();
        if (!currentRegion && allPointsData && (allPointsData.matched?.length || allPointsData.unmatchedPota?.length)) {
          const shouldHide = map.getZoom() < 6;
          if (shouldHide !== lastOverviewHidden) {
            renderPoints(false);
          }
        }
      });
      updateLiveQthBar(map.getCenter());

      // Clean up boundaries when popup is dismissed/closed ONLY if fewer than 2 parks are pinned
      map.on('popupclose', () => {
        setTimeout(() => {
          const openPopup = document.querySelector('.leaflet-popup');
          if (!openPopup && pinnedCards.length < 2) {
            boundaryLayersMap.forEach(lyr => map.removeLayer(lyr));
            boundaryLayersMap.clear();
            window._lastBoundaryBounds = null;
          }
        }, 60);
      });

      // Initialize overlays from savedLayers (rda + raza + qth enabled by default)
      document.querySelectorAll('.wms-toggle').forEach(el => {
        const lyr = el.getAttribute('data-layer');
        const isOn = Boolean(savedLayers[lyr]);
        el.checked = isOn;
        if (isOn) toggleWms(lyr, true);
        if (lyr === 'rda' && !isOn) {
          map.removeLayer(newRdaGroup);
        }
      });
      loadNewRdaLayer();

      // Base map switchers
      document.querySelectorAll('.base-map-opt').forEach(el => {
        el.addEventListener('click', (e) => {
          e.preventDefault();
          const key = el.getAttribute('data-base');
          if (BASE_MAPS[key]) {
            setBaseMap(key);
            document.querySelectorAll('.base-map-opt').forEach(b => b.classList.remove('active'));
            el.classList.add('active');
            try { localStorage.setItem('rupota_public_basemap', key); } catch (_) {}
          }
        });
      });

      // WMS Overlays with localStorage persistence
      document.querySelectorAll('.wms-toggle').forEach(el => {
        el.addEventListener('change', () => {
          const lyr = el.getAttribute('data-layer');
          toggleWms(lyr, el.checked);
          if (lyr === 'rda') {
            if (el.checked) map.addLayer(newRdaGroup);
            else map.removeLayer(newRdaGroup);
          }
          savedLayers[lyr] = el.checked;
          try { localStorage.setItem('rupota_public_layers_v3', JSON.stringify(savedLayers)); } catch (_) {}
        });
      });

      // Region Dropdown with Groups
      document.getElementById('region-select').addEventListener('change', (e) => {
        const val = e.target.value;
        currentRegion = val;
        const selectedOpt = e.target.options[e.target.selectedIndex];
        const isRestricted = selectedOpt ? selectedOpt.getAttribute('data-restricted') === '1' : false;

        const banner = document.getElementById('region-restricted-banner');
        if (isRestricted) {
          banner.style.display = 'inline-flex';
        } else {
          banner.style.display = 'none';
        }

        loadPoints(currentRegion, true);
      });

      // Search Autocomplete
      initSearchAutocomplete();

      // Load initial data
      loadRegionsDropdown();
      loadPoints('', false);
      fetchLiveSpots();
      setInterval(fetchLiveSpots, 60000);
    }

    // Toggle layer chip filter
    window.toggleLayerFilter = function(type, forcedVal) {
      if (type === 'pota') {
        showPota = typeof forcedVal === 'boolean' ? forcedVal : !showPota;
        const chk = document.getElementById('chk-pota');
        if (chk) chk.checked = showPota;
        if (showPota) map.addLayer(potaGroup);
        else map.removeLayer(potaGroup);
        renderPoints(false);
      } else if (type === 'candidates') {
        showCandidates = typeof forcedVal === 'boolean' ? forcedVal : !showCandidates;
        const chk = document.getElementById('chk-candidates');
        if (chk) chk.checked = showCandidates;
        if (showCandidates) map.addLayer(candidateGroup);
        else map.removeLayer(candidateGroup);
      }
    };

    // Toggle WMS & Client Layers
    function toggleWms(id, enable) {
      if (id === 'qth') {
        isQthEnabled = Boolean(enable);
        if (isQthEnabled) renderMaidenheadGrid();
        else if (maidenheadGroup) maidenheadGroup.clearLayers();
        return;
      }

      if (id === 'all_boundaries') {
        isAllBoundariesEnabled = Boolean(enable);
        if (isAllBoundariesEnabled) scheduleBatchBoundariesLoad();
        else if (batchBoundariesGroup) {
          batchBoundariesGroup.clearLayers();
          batchBoundaryDrawnNids.clear();
        }
        return;
      }

      if (id === 'facilities') {
        isFacilitiesEnabled = Boolean(enable);
        if (isFacilitiesEnabled) scheduleFacilitiesLoad();
        else if (facilitiesGroup) facilitiesGroup.clearLayers();
        return;
      }

      if (id === 'raza') {
        loadRazaPoints(Boolean(enable));
      }

      const wmsConfig = {
        rda: { layer: 'RDA_2025X', style: 'rda_centroid_rx', minZoom: 3 },
        raza: { layer: 'RAZAX', style: 'razax', minZoom: 5 },
        sota: { layer: 'SOTAX', style: 'sotax', minZoom: 5 },
      };

      const cfg = wmsConfig[id];
      if (!cfg) return;

      if (enable && !wmsLayers[id]) {
        const wms = L.tileLayer.wms('https://map.r1cf.ru/geoserver/cite/wms', {
          layers: cfg.layer,
          styles: cfg.style,
          format: 'image/png',
          transparent: true,
          opacity: 0.85,
          zIndex: 15,
          minZoom: cfg.minZoom || 3,
          maxZoom: 19
        }).addTo(map);
        wmsLayers[id] = wms;
      } else if (!enable && wmsLayers[id]) {
        map.removeLayer(wmsLayers[id]);
        delete wmsLayers[id];
      }
    }

    async function loadRazaPoints(enable) {
      if (!razaPointsGroup) return;
      if (!enable) {
        razaPointsGroup.clearLayers();
        return;
      }
      try {
        if (!razaPointsCache) {
          const res = await fetch('/api/map/raza');
          const data = await res.json();
          razaPointsCache = Array.isArray(data?.points) ? data.points : [];
        }
        razaPointsGroup.clearLayers();
        razaPointsCache.forEach(pt => {
          const qth = latLonToMaidenhead(pt.lat, pt.lon);
          const safeName = (pt.name || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const popupHtml = \`
            <div class="oopt-card-popup">
              <div class="d-flex align-items-center gap-1.5 mb-2">
                <span style="background:#a855f7;color:#fff;font-family:monospace;font-size:13px;font-weight:900;padding:3px 9px;border-radius:8px;">⚡ \${pt.ref}</span>
                <span class="badge bg-primary bg-opacity-25 text-info border border-info border-opacity-35 font-monospace" style="font-size:11px;">\${qth}</span>
              </div>
              <div class="fw-bold text-light mb-1" style="font-size:14px;line-height:1.28;">\${safeName || pt.ref}</div>
              <div class="text-secondary small mb-2 font-monospace">📍 \${pt.lat.toFixed(5)}, \${pt.lon.toFixed(5)}</div>
              <div class="park-actions-grid">
                <a href="https://razaward.online/" target="_blank" class="park-action-btn primary">RAZAward.online ↗</a>
              </div>
            </div>
          \`;
          const marker = L.circleMarker([pt.lat, pt.lon], {
            radius: 5,
            color: '#7e22ce',
            fillColor: '#c084fc',
            fillOpacity: 0.9,
            weight: 1.5
          }).bindPopup(popupHtml).bindTooltip(
            \`<b style="color:#d8b4fe;font-family:monospace;">⚡ \${pt.ref}</b> • \${safeName}\`,
            { direction: 'top', offset: [0, -5], opacity: 0.96, className: 'park-hover-tooltip' }
          );
          razaPointsGroup.addLayer(marker);
        });
      } catch (e) {
        console.warn('RAZA points load error:', e);
      }
    }

    // Load New Regions RDA Overlay (DO, LU, ZP, HE) matching R1CF style
    async function loadNewRdaLayer() {
      try {
        const res = await fetch('/api/map/new-rda');
        const data = await res.json();
        newRdaGroup.clearLayers();

        // 1. Magenta outlines
        if (data.borders) {
          const borderLyr = L.geoJSON(data.borders, {
            style: {
              color: '#d90077',
              weight: 2,
              opacity: 0.9,
              fillColor: '#d90077',
              fillOpacity: 0.02
            },
            interactive: false
          });
          newRdaGroup.addLayer(borderLyr);
        }

        // 2. Yellow/Magenta RDA Centroid Badges
        if (Array.isArray(data.districts)) {
          data.districts.forEach(d => {
            const rdaHtml = \`
              <div style="background:#fff83b; color:#000000; border:1.5px solid #d90077; border-radius:3px; padding:1px 4px; font-weight:800; font-size:11px; font-family:monospace; box-shadow:0 1px 3px rgba(0,0,0,0.45); white-space:nowrap; cursor:pointer; text-align:center;">
                \${d.code}
              </div>
            \`;
            const icon = L.divIcon({
              html: rdaHtml,
              className: 'custom-rda-badge',
              iconSize: [44, 20],
              iconAnchor: [22, 10]
            });
            const marker = L.marker([d.lat, d.lon], { icon });
            marker.bindTooltip(\`<b>\${d.code}</b> — \${d.name} (\${d.region})\`, { direction: 'top' });
            marker.on('click', () => {
              map.flyTo([d.lat, d.lon], 13);
            });
            newRdaGroup.addLayer(marker);
          });
        }
      } catch (err) {
        console.warn('Error loading new RDA overlay:', err);
      }
    }

    // Load Regions Dropdown with Groups (Matches Admin Panel categorization)
    async function loadRegionsDropdown() {
      try {
        const res = await fetch('/api/map/regions');
        const data = await res.json();
        const sel = document.getElementById('region-select');
        if (!data || !data.regions || !sel) return;

        const list = data.regions.slice().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
        allRegionsList = list;

        const groupEurope = document.createElement('optgroup');
        groupEurope.label = '🇪🇺 Европейская Россия (R1, R2, R3, R4, R6)';

        const groupAsia = document.createElement('optgroup');
        groupAsia.label = '🌏 Азиатская Россия (R9, R0 — Урал, Сибирь, ДВ)';

        const groupRestricted = document.createElement('optgroup');
        groupRestricted.label = '⚠️ Новые субъекты РФ (ограничено POTA USA)';

        list.forEach(r => {
          const opt = document.createElement('option');
          opt.value = r.name;
          if (r.isRestricted) {
            opt.setAttribute('data-restricted', '1');
            opt.textContent = \`\${r.name} (\${r.code}) — [ ⚠️ POTA USA ]\`;
            groupRestricted.appendChild(opt);
          } else {
            opt.textContent = \`\${r.name} (\${r.code}) — \${r.matchedParks || 0} парков\`;
            if (r.entityGroup === 'asia' || r.zone === 'asia') {
              groupAsia.appendChild(opt);
            } else {
              groupEurope.appendChild(opt);
            }
          }
        });

        if (groupEurope.children.length > 0) sel.appendChild(groupEurope);
        if (groupAsia.children.length > 0) sel.appendChild(groupAsia);
        if (groupRestricted.children.length > 0) sel.appendChild(groupRestricted);
      } catch (err) {
        console.warn('Error loading regions:', err);
      }
    }

    // Load Points Data
    async function loadPoints(region, fitBounds) {
      try {
        let url = '/api/map/points';
        if (region) url += '?region=' + encodeURIComponent(region);
        const res = await fetch(url);
        allPointsData = await res.json();

        const potaTotal = (allPointsData.matched?.length || 0) + (allPointsData.unmatchedPota?.length || 0);
        document.getElementById('count-pota').textContent = potaTotal;
        document.getElementById('count-candidates').textContent = allPointsData.candidates?.length || 0;

        renderPoints(fitBounds);
      } catch (err) {
        console.error('Error loading points:', err);
      }
    }

    // Render Points on Map (hide all-Russia clutter at zoom < 6 unless a region is selected)
    function renderPoints(fitBounds = false) {
      potaGroup.clearLayers();
      candidateGroup.clearLayers();
      const bounds = [];

      const zoomHint = document.getElementById('zoom-hint-pill');
      const isOverviewHidden = !fitBounds && !currentRegion && map && map.getZoom() < 6;
      lastOverviewHidden = isOverviewHidden;
      if (zoomHint) {
        zoomHint.style.display = (isOverviewHidden && showPota) ? 'block' : 'none';
      }
      if (isOverviewHidden) {
        return;
      }

      // 1. Matched Official POTA Parks (Green)
      (allPointsData.matched || []).forEach(p => {
        if (!p.lat || !p.lon) return;

        const qthStr = latLonToMaidenhead(p.lat, p.lon);
        const safeRef = (p.ref || '').replace(/'/g, '');
        const safeTitle = (p.title || p.potaName || '').replace(/'/g, '');
        const areaStr = p.area ? \`📏 \${Number(p.area).toLocaleString('ru-RU')} га\` : '';
        const catParts = [p.category, p.sigDisplay ? (p.sigDisplay + ' значение') : ''].filter(Boolean);
        const catLine = catParts.length ? \`<div style="font-size:11px;color:#34d399;font-weight:600;margin-bottom:4px;">🏛️ \${catParts.join(' • ')}</div>\` : '';
        const statsId = 'park-stats-' + safeRef.replace(/[^A-Z0-9]/gi, '_');

        const popupHtml = \`
          <div class="oopt-card-popup" id="card-popup-\${p.nid}">
            <div class="popup-collapsed-bar" onclick="togglePopupCollapse(\${p.nid})" title="Нажмите, чтобы развернуть карточку">
              <span class="fw-bold text-success small">🌲 \${p.ref} • \${p.title || ''}</span>
              <button type="button" class="park-action-btn primary" style="padding:2px 8px;font-size:10px;">⤢ Развернуть</button>
            </div>
            <div class="popup-expanded-content">
              <div class="d-flex align-items-center justify-content-between gap-2 mb-2" style="padding-right: 28px;">
                <div class="d-flex align-items-center gap-1.5">
                  <span style="background:#10b981;color:#022c22;font-family:monospace;font-size:14px;font-weight:900;padding:3px 10px;border-radius:8px;letter-spacing:0.03em;box-shadow:0 2px 8px rgba(16,185,129,0.35);">\${p.ref}</span>
                  <span class="badge bg-primary bg-opacity-25 text-info border border-info border-opacity-35 font-monospace" style="font-size:11.5px;font-weight:700;padding:4px 7px;">\${qthStr}</span>
                </div>
                <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-2" style="font-size:10px;border-radius:6px;" onclick="togglePopupCollapse(\${p.nid})" title="Свернуть карточку, чтобы увидеть полигон">Свернуть ▾</button>
              </div>
              <div class="fw-bold text-light mb-1" style="font-size:14px;line-height:1.28;">\${p.title || p.potaName}</div>
              \${catLine}
              <div class="text-secondary mb-1" style="font-size:11px;">📍 \${p.ate || ''}\${areaStr ? ' • ' + areaStr : ''}</div>

              <div id="\${statsId}" class="park-stats-grid">
                <div><div class="park-stat-val text-secondary">···</div><div class="park-stat-lbl">Активаций</div></div>
                <div><div class="park-stat-val text-secondary">···</div><div class="park-stat-lbl">QSO</div></div>
                <div><div class="park-stat-val text-secondary">···</div><div class="park-stat-lbl">Лидер</div></div>
              </div>

              <div id="boundary-status-\${p.nid}" class="small mb-1"></div>

              <div class="park-actions-grid">
                <button type="button" class="park-action-btn info" onclick="zoomToBoundary()">📐 Границы</button>
                <a href="https://pota.app/#/park/\${p.ref}" target="_blank" class="park-action-btn">POTA.app ↗</a>
                \${p.site ? \`<a href="\${p.site}" target="_blank" class="park-action-btn">📄 Паспорт</a>\` : ''}
                <button type="button" class="park-action-btn warn" \${p.site ? '' : 'style="grid-column: span 2;"'} onclick="openParkReport('\${safeRef}', '\${safeTitle}', 'park', \${p.lat}, \${p.lon})">⚠️ Проблема</button>
              </div>
              <a href="/park/\${encodeURIComponent(p.ref)}" class="park-open-btn">
                <span>🌲</span>
                <span>Открыть страницу парка</span>
              </a>
            </div>
          </div>
        \`;

        const marker = L.circleMarker([p.lat, p.lon], {
          radius: 6,
          color: '#15803d',
          fillColor: '#22c55e',
          fillOpacity: 0.9,
          weight: 1.5
        }).bindPopup(popupHtml).bindTooltip(
          \`<b style="color:#34d399;font-family:monospace;">\${p.ref}</b> • \${p.title || p.potaName || ''}\`,
          { direction: 'top', offset: [0, -6], opacity: 0.96, className: 'park-hover-tooltip' }
        );

        marker.on('popupopen', () => {
          loadAndDrawBoundary(p.nid, p.title);
          loadParkStats(p.ref, statsId);
          pinCardItem({ key: 'pota:' + p.ref, label: p.ref, title: p.title || p.potaName, lat: p.lat, lon: p.lon, nid: p.nid, marker });
        });

        potaGroup.addLayer(marker);
        p._marker = marker;
        bounds.push([p.lat, p.lon]);
      });

      // 2. Unmatched POTA Parks (Yellow/Orange)
      (allPointsData.unmatchedPota || []).forEach(p => {
        if (!p.lat || !p.lon) return;

        const qthStr = latLonToMaidenhead(p.lat, p.lon);
        const safeRef = (p.ref || '').replace(/'/g, '');
        const safeName = (p.name || '').replace(/'/g, '');
        const statsId = 'park-stats-' + safeRef.replace(/[^A-Z0-9]/gi, '_');

        const popupHtml = \`
          <div class="oopt-card-popup">
            <div class="d-flex align-items-center justify-content-between gap-2 mb-2" style="padding-right: 28px;">
              <div class="d-flex align-items-center gap-1.5">
                <span style="background:#10b981;color:#022c22;font-family:monospace;font-size:14px;font-weight:900;padding:3px 10px;border-radius:8px;letter-spacing:0.03em;box-shadow:0 2px 8px rgba(16,185,129,0.35);">\${p.ref}</span>
                <span class="badge bg-primary bg-opacity-25 text-info border border-info border-opacity-35 font-monospace" style="font-size:11.5px;font-weight:700;padding:4px 7px;">\${qthStr}</span>
              </div>
              <small class="text-secondary">POTA Park</small>
            </div>
            <div class="fw-bold text-light mb-1" style="font-size:14px;line-height:1.28;">\${p.name}</div>
            <div class="text-secondary mb-1" style="font-size:11px;">📍 \${p.location || ''}</div>
            <div class="text-warning mb-1" style="font-size:11px;">ℹ️ Официальный парк POTA, паспорт ООПТ РФ пока не привязан.</div>

            <div id="\${statsId}" class="park-stats-grid">
              <div><div class="park-stat-val text-secondary">···</div><div class="park-stat-lbl">Активаций</div></div>
              <div><div class="park-stat-val text-secondary">···</div><div class="park-stat-lbl">QSO</div></div>
              <div><div class="park-stat-val text-secondary">···</div><div class="park-stat-lbl">Лидер</div></div>
            </div>

            <div class="park-actions-grid">
              <a href="https://pota.app/#/park/\${p.ref}" target="_blank" class="park-action-btn">POTA.app ↗</a>
              <button type="button" class="park-action-btn warn" onclick="openParkReport('\${safeRef}', '\${safeName}', 'park', \${p.lat}, \${p.lon})">⚠️ Проблема</button>
            </div>
            <a href="/park/\${encodeURIComponent(p.ref)}" class="park-open-btn">
              <span>🌲</span>
              <span>Открыть страницу парка</span>
            </a>
          </div>
        \`;

        const marker = L.circleMarker([p.lat, p.lon], {
          radius: 6,
          color: '#15803d',
          fillColor: '#22c55e',
          fillOpacity: 0.9,
          weight: 1.5
        }).bindPopup(popupHtml).bindTooltip(
          \`<b style="color:#34d399;font-family:monospace;">\${p.ref}</b> • \${p.name || ''}\`,
          { direction: 'top', offset: [0, -6], opacity: 0.96, className: 'park-hover-tooltip' }
        );

        marker.on('popupopen', () => {
          loadParkStats(p.ref, statsId);
          pinCardItem({ key: 'pota:' + p.ref, label: p.ref, title: p.name, lat: p.lat, lon: p.lon, marker });
        });

        potaGroup.addLayer(marker);
        p._marker = marker;
        bounds.push([p.lat, p.lon]);
      });

      // 3. Candidate OOPTs (Grey/Slate)
      (allPointsData.candidates || []).forEach(c => {
        if (!c.lat || !c.lon) return;

        const catParts = [c.category, c.sigDisplay ? (c.sigDisplay + ' значение') : ''].filter(Boolean);
        const catLine = catParts.length ? \`<div style="font-size:11px;color:#94a3b8;font-weight:600;margin-bottom:4px;">🏛️ \${catParts.join(' • ')}</div>\` : '';
        const areaStr = c.area ? \`📏 Площадь: <strong>\${Number(c.area).toLocaleString('ru-RU')} га</strong>\` : '';
        const popupHtml = \`
          <div class="oopt-card-popup" id="card-popup-\${c.nid}">
            <div class="popup-collapsed-bar" onclick="togglePopupCollapse(\${c.nid})" title="Нажмите, чтобы развернуть карточку">
              <span class="fw-bold text-secondary small">🌲 \${c.title || ''}</span>
              <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1.5" style="font-size:10px;">⤢ Развернуть</button>
            </div>
            <div class="popup-expanded-content">
              <div class="d-flex align-items-center justify-content-between mb-1" style="padding-right: 28px;">
                <span class="badge bg-secondary" style="font-size:11px;font-weight:700;">Кандидат ООПТ</span>
                <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1.5" style="font-size:10px;" onclick="togglePopupCollapse(\${c.nid})" title="Свернуть карточку">Свернуть ▾</button>
              </div>
              <div class="fw-bold fs-6 text-light mb-1">\${c.title}</div>
              \${catLine}
              <div class="text-secondary small mb-1">📍 \${c.ate || ''}</div>
              <div class="text-secondary small mb-2">\${areaStr}</div>
              <div id="boundary-status-\${c.nid}" class="small mb-2"></div>
              <div class="park-actions-grid">
                <button type="button" class="park-action-btn info" onclick="zoomToBoundary()">📐 Границы</button>
                \${c.site ? \`<a href="\${c.site}" target="_blank" class="park-action-btn">📄 Паспорт</a>\` : ''}
                <button type="button" class="park-action-btn warn" \${c.site ? 'style="grid-column: span 2;"' : ''} onclick="openParkReport('ООПТ #' + \${c.nid}, '\${(c.title || '').replace(/'/g, '')}', 'oopt', \${c.lat}, \${c.lon})">⚠️ Проблема</button>
              </div>
              <a href="/oopt/\${c.nid}" class="park-open-btn">
                <span>🌲</span>
                <span>Открыть страницу ООПТ</span>
              </a>
            </div>
          </div>
        \`;

        const marker = L.circleMarker([c.lat, c.lon], {
          radius: 4.5,
          color: '#475569',
          fillColor: '#94a3b8',
          fillOpacity: 0.85,
          weight: 1.5
        }).bindPopup(popupHtml).bindTooltip(
          \`🌲 \${c.title || ''}\`,
          { direction: 'top', offset: [0, -5], opacity: 0.95, className: 'park-hover-tooltip' }
        );

        marker.on('popupopen', () => {
          loadAndDrawBoundary(c.nid, c.title);
          pinCardItem({ key: 'oopt:' + c.nid, label: 'ООПТ #' + c.nid, title: c.title, lat: c.lat, lon: c.lon, nid: c.nid, marker });
        });

        candidateGroup.addLayer(marker);
        c._marker = marker;
        bounds.push([c.lat, c.lon]);
      });

      if (fitBounds && bounds.length > 0) {
        try {
          map.fitBounds(bounds, { padding: [50, 50], maxZoom: 10 });
        } catch (_) {}
      }
    }

    // Toggle card collapse in popup
    window.togglePopupCollapse = function(nid) {
      const card = document.getElementById('card-popup-' + nid);
      if (!card) return;
      const bar = card.querySelector('.popup-collapsed-bar');
      const content = card.querySelector('.popup-expanded-content');
      if (bar.style.display === 'none' || !bar.style.display) {
        bar.style.display = 'flex';
        content.style.display = 'none';
      } else {
        bar.style.display = 'none';
        content.style.display = 'block';
      }
    };

    // Load and draw vector GeoJSON boundary (supports multi-park overlay for 2-fer / 3-fer)
    async function loadAndDrawBoundary(nid, title) {
      if (!nid) return;
      const statusEl = document.getElementById('boundary-status-' + nid);

      if (boundaryLayersMap.has(nid)) {
        const existing = boundaryLayersMap.get(nid);
        window._lastBoundaryBounds = existing.getBounds();
        if (statusEl) {
          statusEl.innerHTML = '<span class="text-success"><i class="bi bi-check-circle-fill"></i> Официальные границы Минприроды</span>';
        }
        return;
      }

      if (statusEl) statusEl.innerHTML = '<span class="text-info spinner-border spinner-border-sm"></span> Загрузка границ...';

      try {
        let data = boundaryGeoCache.get(nid);
        if (!data) {
          const res = await fetch('/api/admin/oopt/' + nid + '/boundary');
          data = await res.json();
          if (data && data.geometry) boundaryGeoCache.set(nid, data);
        }

        if (data && data.geometry) {
          const color = BOUNDARY_COLORS[boundaryLayersMap.size % BOUNDARY_COLORS.length];
          const lyr = L.geoJSON(data.geometry, {
            pane: 'boundaryPane',
            interactive: false,
            style: {
              color,
              weight: 2.5,
              opacity: 0.92,
              fillColor: color,
              fillOpacity: 0.22,
              interactive: false
            }
          }).addTo(map);

          boundaryLayersMap.set(nid, lyr);
          window._lastBoundaryBounds = lyr.getBounds();

          if (statusEl) {
            statusEl.innerHTML = '<span class="text-success"><i class="bi bi-check-circle-fill"></i> Официальные границы Минприроды</span>';
          }
        } else if (data && data.isServiceUnavailable) {
          if (statusEl) {
            statusEl.innerHTML = '<span class="text-danger fw-semibold"><i class="bi bi-exclamation-triangle-fill"></i> Ресурс картографии Минприроды временно недоступен</span>';
          }
        } else {
          if (statusEl) {
            statusEl.innerHTML = '<span class="text-secondary"><i class="bi bi-info-circle"></i> Полигон границ отсутствует в базе</span>';
          }
        }
      } catch (e) {
        if (statusEl) statusEl.innerHTML = '<span class="text-danger fw-semibold"><i class="bi bi-exclamation-triangle-fill"></i> Ресурс картографии Минприроды временно недоступен</span>';
      }
    }

    window.zoomToBoundary = function() {
      if (window._lastBoundaryBounds) {
        map.fitBounds(window._lastBoundaryBounds, { padding: [40, 40] });
      }
    };

    // Search Autocomplete (Parks, RDA, Cities)
    function initSearchAutocomplete() {
      const input = document.getElementById('search-input');
      const suggestions = document.getElementById('search-suggestions');
      let debounce = null;

      input.addEventListener('input', (e) => {
        clearTimeout(debounce);
        const query = e.target.value.trim().toUpperCase();
        if (query.length < 2) {
          suggestions.style.display = 'none';
          return;
        }

        debounce = setTimeout(() => {
          showSearchSuggestions(query);
        }, 200);
      });

      document.addEventListener('click', (e) => {
        if (!input.contains(e.target) && !suggestions.contains(e.target)) {
          suggestions.style.display = 'none';
        }
      });
    }

    let lastRdaSearchSeq = 0;
    async function showSearchSuggestions(query) {
      const suggestions = document.getElementById('search-suggestions');
      const items = [];

      // 0. Maidenhead Grid Square Match (4 or 6 chars)
      if (query.length === 4 || query.length === 6) {
        const gm = maidenheadToBounds(query);
        if (gm) {
          items.push({
            type: 'grid',
            icon: '🌐',
            title: 'Квадрат ' + gm.code,
            subtitle: gm.lat.toFixed(3) + ', ' + gm.lon.toFixed(3),
            lat: gm.lat,
            lon: gm.lon,
            gridMatch: gm
          });
        }
      }

      // 0b. Region / Oblast Match (e.g. Новосибирская область)
      (allRegionsList || []).forEach(r => {
        if (items.length >= 4) return;
        const rName = (r.name || '').toUpperCase();
        const rCode = (r.code || '').toUpperCase();
        if (rName.includes(query) || rCode === query) {
          items.push({
            type: 'region',
            icon: '📍',
            title: r.name + ' (' + r.code + ')',
            subtitle: 'Регион • ' + (r.matchedParks || 0) + ' парков',
            regionName: r.name
          });
        }
      });

      // 1. Match POTA Parks (matched + unmatchedPota, up to 20 results so e.g. RU-337 shows all 10+)
      [...(allPointsData.matched || []), ...(allPointsData.unmatchedPota || [])].forEach(p => {
        if (items.length >= 20) return;
        const pName = p.title || p.name || p.potaName || '';
        const refMatch = p.ref && p.ref.toUpperCase().includes(query);
        const nameMatch = pName && pName.toUpperCase().includes(query);
        if (refMatch || nameMatch) {
          items.push({
            type: 'pota',
            icon: '⭐',
            title: \`\${p.ref} \${pName}\`,
            subtitle: p.ate || p.location || 'POTA',
            lat: p.lat,
            lon: p.lon,
            item: p
          });
        }
      });

      // 2. Match Candidates
      (allPointsData.candidates || []).forEach(c => {
        if (items.length >= 12) return;
        if (c.title && c.title.toUpperCase().includes(query)) {
          items.push({
            type: 'cand',
            icon: '🌲',
            title: c.title,
            subtitle: c.ate || 'Кандидат ООПТ',
            lat: c.lat,
            lon: c.lon,
            item: c
          });
        }
      });

      // 3. Known Top Russian Cities (checked first so exact/prefix city matches appear at top)
      const TOP_CITIES = [
        { name: 'Москва', lat: 55.7558, lon: 37.6173 },
        { name: 'Санкт-Петербург', lat: 59.9343, lon: 30.3351 },
        { name: 'Новосибирск', lat: 55.0084, lon: 82.9357 },
        { name: 'Екатеринбург', lat: 56.8389, lon: 60.6057 },
        { name: 'Казань', lat: 55.8304, lon: 49.0661 },
        { name: 'Нижний Новгород', lat: 56.3269, lon: 44.0059 },
        { name: 'Самара', lat: 53.1959, lon: 50.1002 },
        { name: 'Челябинск', lat: 55.1644, lon: 61.4368 },
        { name: 'Омск', lat: 54.9885, lon: 73.3242 },
        { name: 'Томск', lat: 56.4846, lon: 84.9482 },
        { name: 'Красноярск', lat: 56.0153, lon: 92.8932 },
        { name: 'Уфа', lat: 54.7388, lon: 55.9721 },
        { name: 'Ростов-на-Дону', lat: 47.2357, lon: 39.7015 },
        { name: 'Краснодар', lat: 45.0355, lon: 38.9753 },
        { name: 'Сочи', lat: 43.6028, lon: 39.7342 },
        { name: 'Воронеж', lat: 51.6608, lon: 39.2003 },
        { name: 'Пермь', lat: 58.0105, lon: 56.2502 },
        { name: 'Волгоград', lat: 48.7080, lon: 44.5133 },
        { name: 'Саратов', lat: 51.5336, lon: 46.0343 },
        { name: 'Тюмень', lat: 57.1522, lon: 65.5272 },
        { name: 'Тольятти', lat: 53.5078, lon: 49.4204 },
        { name: 'Ижевск', lat: 56.8526, lon: 53.2045 },
        { name: 'Барнаул', lat: 53.3474, lon: 83.7784 },
        { name: 'Ульяновск', lat: 54.3142, lon: 48.4031 },
        { name: 'Иркутск', lat: 52.2871, lon: 104.3050 },
        { name: 'Хабаровск', lat: 48.4827, lon: 135.0838 },
        { name: 'Ярославль', lat: 57.6261, lon: 39.8845 },
        { name: 'Владивосток', lat: 43.1198, lon: 131.8869 },
        { name: 'Махачкала', lat: 42.9849, lon: 47.5047 },
        { name: 'Оренбург', lat: 51.7682, lon: 55.0970 },
        { name: 'Кемерово', lat: 55.3547, lon: 86.0873 },
        { name: 'Новокузнецк', lat: 53.7575, lon: 87.1360 },
        { name: 'Рязань', lat: 54.6292, lon: 39.7364 },
        { name: 'Астрахань', lat: 46.3497, lon: 48.0408 },
        { name: 'Пенза', lat: 53.1951, lon: 45.0183 },
        { name: 'Липецк', lat: 52.6088, lon: 39.5992 },
        { name: 'Киров', lat: 58.6036, lon: 49.6680 },
        { name: 'Чебоксары', lat: 56.1463, lon: 47.2511 },
        { name: 'Калининград', lat: 54.7104, lon: 20.4522 },
        { name: 'Тула', lat: 54.1931, lon: 37.6173 },
        { name: 'Курск', lat: 51.7304, lon: 36.1926 },
        { name: 'Ставрополь', lat: 45.0428, lon: 41.9734 },
        { name: 'Улан-Удэ', lat: 51.8335, lon: 107.5841 },
        { name: 'Тверь', lat: 56.8587, lon: 35.9176 },
        { name: 'Магнитогорск', lat: 53.4071, lon: 58.9791 },
        { name: 'Иваново', lat: 57.0004, lon: 40.9739 },
        { name: 'Брянск', lat: 53.2436, lon: 34.3634 },
        { name: 'Белгород', lat: 50.5954, lon: 36.5873 },
        { name: 'Сургут', lat: 61.2540, lon: 73.3962 },
        { name: 'Владимир', lat: 56.1291, lon: 40.4066 },
        { name: 'Архангельск', lat: 64.5472, lon: 40.5601 },
        { name: 'Чита', lat: 52.0336, lon: 113.5010 },
        { name: 'Калуга', lat: 54.5138, lon: 36.2612 },
        { name: 'Смоленск', lat: 54.7826, lon: 32.0453 },
        { name: 'Курган', lat: 55.4410, lon: 65.3411 },
        { name: 'Вологда', lat: 59.2205, lon: 39.8915 },
        { name: 'Орёл', lat: 52.9708, lon: 36.0643 },
        { name: 'Якутск', lat: 62.0273, lon: 129.7322 },
        { name: 'Мурманск', lat: 68.9585, lon: 33.0827 },
        { name: 'Петрозаводск', lat: 61.7874, lon: 34.3543 },
        { name: 'Кострома', lat: 57.7679, lon: 40.9269 },
        { name: 'Сыктывкар', lat: 61.6688, lon: 50.8365 },
        { name: 'Йошкар-Ола', lat: 56.6344, lon: 47.8999 },
        { name: 'Псков', lat: 57.8193, lon: 28.3318 },
        { name: 'Великий Новгород', lat: 58.5228, lon: 31.2698 },
        { name: 'Благовещенск', lat: 50.2907, lon: 127.5272 },
        { name: 'Южно-Сахалинск', lat: 46.9591, lon: 142.7380 },
        { name: 'Петропавловск-Камчатский', lat: 53.0167, lon: 158.6500 },
        { name: 'Севастополь', lat: 44.6167, lon: 33.5254 },
        { name: 'Симферополь', lat: 44.9521, lon: 34.1024 },
        { name: 'Донецк', lat: 48.0159, lon: 37.8028 },
        { name: 'Луганск', lat: 48.5740, lon: 39.3078 }
      ];

      const cityMatches = [];
      TOP_CITIES.forEach(city => {
        const up = city.name.toUpperCase();
        if (up.includes(query)) {
          cityMatches.push({
            type: 'city',
            icon: '🏙️',
            title: city.name,
            subtitle: 'Город РФ',
            lat: city.lat,
            lon: city.lon,
            exact: up === query || up.startsWith(query)
          });
        }
      });

      // Exact/prefix city matches go to the very top of suggestions
      cityMatches.sort((a, b) => Number(b.exact) - Number(a.exact));
      const topCities = cityMatches.filter(c => c.exact);
      const otherCities = cityMatches.filter(c => !c.exact);
      const orderedItems = [...topCities, ...items, ...otherCities].slice(0, 25);

      const renderSuggestionList = (list) => {
        if (!list || list.length === 0) {
          suggestions.innerHTML = '<div class="p-2 text-secondary text-center small">Ничего не найдено</div>';
          suggestions.style.display = 'block';
          return;
        }
        window._currentSuggestions = list;
        suggestions.innerHTML = list.map((it, idx) => \`
          <div class="suggestion-item d-flex align-items-center justify-content-between" onclick="selectSuggestion(\${idx})">
            <div class="text-truncate">
              <span class="me-1">\${it.icon}</span>
              <strong class="text-light">\${it.title}</strong>
              <div class="text-secondary small">\${it.subtitle}</div>
            </div>
            <span class="badge bg-dark border border-secondary text-secondary small">Перейти</span>
          </div>
        \`).join('');
        suggestions.style.display = 'block';
      };

      if (orderedItems.length > 0) {
        renderSuggestionList(orderedItems);
      } else {
        suggestions.innerHTML = '<div class="p-2 text-secondary text-center small">Поиск RDA и городов...</div>';
        suggestions.style.display = 'block';
      }

      // 4. Async RDA district search (/api/tma/rda/search) + Nominatim fallback for smaller towns
      const seq = ++lastRdaSearchSeq;
      try {
        const [rdaRes, geoRes] = await Promise.allSettled([
          fetch('/api/tma/rda/search?q=' + encodeURIComponent(query)),
          cityMatches.length === 0 && query.length >= 3 ? fetch('/api/tma/geocode?q=' + encodeURIComponent(query)) : Promise.resolve(null)
        ]);
        if (seq !== lastRdaSearchSeq) return;

        let rdaItems = [];
        if (rdaRes.status === 'fulfilled' && rdaRes.value && rdaRes.value.ok) {
          const rdaData = await rdaRes.value.json();
          const rdaList = Array.isArray(rdaData?.results) ? rdaData.results : [];
          rdaItems = rdaList.slice(0, 4).map(r => ({
            type: 'rda',
            icon: '🗺️',
            title: 'RDA ' + r.code + ' • ' + r.name,
            subtitle: r.region || 'Район RDA',
            lat: r.lat,
            lon: r.lon,
            geometry: r.geometry || null,
            rdaCode: r.code
          }));
        }

        let geoItems = [];
        if (geoRes.status === 'fulfilled' && geoRes.value && geoRes.value.ok) {
          const geoData = await geoRes.value.json();
          const geoList = Array.isArray(geoData?.results) ? geoData.results : [];
          geoItems = geoList.slice(0, 3).map(g => ({
            type: 'city',
            icon: '🏙️',
            title: g.name,
            subtitle: 'Населённый пункт (OSM)',
            lat: g.lat,
            lon: g.lon
          }));
        }

        const merged = [...rdaItems, ...topCities, ...geoItems, ...items, ...otherCities].slice(0, 25);
        renderSuggestionList(merged);
      } catch (_) {
        if (orderedItems.length === 0) renderSuggestionList([]);
      }
    }

    window.selectSuggestion = function(idx) {
      const items = window._currentSuggestions || [];
      const it = items[idx];
      if (!it) return;

      document.getElementById('search-suggestions').style.display = 'none';
      document.getElementById('search-input').value = it.title;

      if (it.type === 'region' && it.regionName) {
        const sel = document.getElementById('region-select');
        if (sel) {
          sel.value = it.regionName;
          sel.dispatchEvent(new Event('change'));
        }
      } else if (it.type === 'rda') {
        if (rdaHighlightLayer) {
          map.removeLayer(rdaHighlightLayer);
          rdaHighlightLayer = null;
        }
        if (it.geometry) {
          rdaHighlightLayer = L.geoJSON(it.geometry, {
            pane: 'boundaryPane',
            interactive: false,
            style: { color: '#eab308', weight: 2.5, opacity: 0.95, fillColor: '#eab308', fillOpacity: 0.16 }
          }).addTo(map);
          map.fitBounds(rdaHighlightLayer.getBounds(), { padding: [30, 30], maxZoom: 11 });
        } else if (Number.isFinite(it.lat) && Number.isFinite(it.lon)) {
          map.flyTo([it.lat, it.lon], 11);
        }
      } else if (it.type === 'grid' && it.gridMatch) {
        if (gridHighlightLayer) {
          map.removeLayer(gridHighlightLayer);
          gridHighlightLayer = null;
        }
        gridHighlightLayer = L.rectangle(it.gridMatch.bounds, {
          color: '#3b82f6',
          weight: 2.5,
          opacity: 0.9,
          fillColor: '#3b82f6',
          fillOpacity: 0.12,
          interactive: false
        }).addTo(map);
        map.fitBounds(it.gridMatch.bounds, { padding: [30, 30], maxZoom: it.gridMatch.precision === 6 ? 13 : 9 });
      } else if (it.type === 'city') {
        map.flyTo([it.lat, it.lon], 11);
      } else if (it.item) {
        map.flyTo([it.lat, it.lon], 13);
        setTimeout(() => {
          if (it.item._marker) {
            it.item._marker.openPopup();
          }
          if (it.item.nid) {
            loadAndDrawBoundary(it.item.nid, it.item.title);
          }
        }, 500);
      }
    };

    // ========================================================
    // Client-Side Maidenhead Grid, Multi-Card, OSM & Report Helpers
    // ========================================================
    function latLonToMaidenhead(lat, lon) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
      const clampedLat = Math.max(-89.999999, Math.min(89.999999, lat));
      let normLon = ((lon + 180) % 360 + 360) % 360;
      if (normLon >= 360) normLon = 359.999999;
      const adjLat = clampedLat + 90;
      const fLon = Math.floor(normLon / 20);
      const fLat = Math.floor(adjLat / 10);
      const rLon1 = normLon - fLon * 20;
      const rLat1 = adjLat - fLat * 10;
      const sLon = Math.floor(rLon1 / 2);
      const sLat = Math.floor(rLat1);
      const rLon2 = rLon1 - sLon * 2;
      const rLat2 = rLat1 - sLat;
      const subLon = Math.min(23, Math.floor(rLon2 * 12));
      const subLat = Math.min(23, Math.floor(rLat2 * 24));
      return (
        String.fromCharCode(65 + fLon) +
        String.fromCharCode(65 + fLat) +
        String(sLon) +
        String(sLat) +
        String.fromCharCode(97 + subLon) +
        String.fromCharCode(97 + subLat)
      );
    }

    function maidenheadToBounds(raw) {
      if (!raw) return null;
      const clean = String(raw).trim().toUpperCase();
      const m = clean.match(/^([A-R]{2})(?:(\\d{2})([A-X]{2})?)?$/);
      if (!m) return null;
      let west = (m[1].charCodeAt(0) - 65) * 20 - 180;
      let south = (m[1].charCodeAt(1) - 65) * 10 - 90;
      let lonStep = 20, latStep = 10, precision = 2, code = m[1];
      if (m[2]) {
        west += Number(m[2][0]) * 2;
        south += Number(m[2][1]) * 1;
        lonStep = 2; latStep = 1; precision = 4; code += m[2];
      }
      if (m[3]) {
        west += (m[3].charCodeAt(0) - 65) * (2 / 24);
        south += (m[3].charCodeAt(1) - 65) * (1 / 24);
        lonStep = 2 / 24; latStep = 1 / 24; precision = 6; code += m[3].toLowerCase();
      }
      return { code, lat: south + latStep / 2, lon: west + lonStep / 2, bounds: [[south, west], [south + latStep, west + lonStep]], precision };
    }

    function renderMaidenheadGrid() {
      if (!map || !maidenheadGroup) return;
      maidenheadGroup.clearLayers();
      if (!isQthEnabled) return;

      const b = map.getBounds();
      const south = Math.max(-85, b.getSouth());
      const north = Math.min(85, b.getNorth());
      const west = Math.max(-180, b.getWest());
      const east = Math.min(180, b.getEast());
      if (south >= north || west >= east) return;

      const zoom = map.getZoom();
      let prec = zoom < 4 ? 2 : (zoom >= 9 ? 6 : 4);

      function build(p) {
        const lonStep = p === 2 ? 20 : (p === 4 ? 2 : 2 / 24);
        const latStep = p === 2 ? 10 : (p === 4 ? 1 : 1 / 24);
        const minX = Math.floor((west + 180) / lonStep);
        const maxX = Math.floor((east + 180) / lonStep);
        const minY = Math.floor((south + 90) / latStep);
        const maxY = Math.floor((north + 90) / latStep);
        if ((maxX - minX + 1) * (maxY - minY + 1) > 260) return null;
        const cells = [];
        for (let ix = minX; ix <= maxX; ix++) {
          const cw = ix * lonStep - 180, ce = cw + lonStep;
          if (cw >= 180 || ce <= -180) continue;
          for (let iy = minY; iy <= maxY; iy++) {
            const cs = iy * latStep - 90, cn = cs + latStep;
            if (cs >= 90 || cn <= -90) continue;
            const clat = cs + latStep / 2, clon = cw + lonStep / 2;
            cells.push({ label: latLonToMaidenhead(clat, clon).slice(0, p), bounds: [[cs, cw], [cn, ce]], center: [clat, clon] });
          }
        }
        return cells;
      }

      let cells = build(prec);
      while (!cells && prec > 2) { prec -= 2; cells = build(prec); }
      if (!cells) return;

      cells.forEach(c => {
        L.rectangle(c.bounds, {
          color: '#60a5fa',
          weight: prec === 6 ? 0.9 : 1.25,
          opacity: prec === 6 ? 0.45 : 0.55,
          dashArray: prec === 6 ? '3 3' : undefined,
          fill: false,
          interactive: false
        }).addTo(maidenheadGroup);

        L.marker(c.center, {
          interactive: false,
          icon: L.divIcon({
            className: 'maidenhead-label',
            html: '<div style="pointer-events:none;user-select:none;background:rgba(15,23,42,0.78);color:#93c5fd;border:1px solid rgba(96,165,250,0.35);border-radius:4px;padding:1px 4px;font-family:monospace;font-size:10px;font-weight:700;line-height:1.1;text-align:center;">' + c.label + '</div>',
            iconSize: [54, 16],
            iconAnchor: [27, 8]
          })
        }).addTo(maidenheadGroup);
      });
    }

    window.copyLiveQth = function() {
      const g = document.getElementById('live-qth-grid')?.textContent || '';
      const c = document.getElementById('live-qth-coords')?.textContent || '';
      if (!g) return;
      navigator.clipboard?.writeText(g + ' (' + c + ')').then(() => {
        const el = document.getElementById('live-qth-grid');
        if (el) {
          const orig = el.textContent;
          el.textContent = '✓ ' + orig;
          setTimeout(() => { el.textContent = orig; }, 1200);
        }
      }).catch(() => {});
    };

    function haversineKm(lat1, lon1, lat2, lon2) {
      const R = 6371, rad = d => d * Math.PI / 180;
      const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function bearingDeg(lat1, lon1, lat2, lon2) {
      const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
      const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
      const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
      return Math.round((deg(Math.atan2(y, x)) + 360) % 360);
    }

    function pinCardItem(item) {
      const idx = pinnedCards.findIndex(x => x.key === item.key);
      if (idx >= 0) pinnedCards[idx] = item;
      else {
        pinnedCards.push(item);
        if (pinnedCards.length > 5) {
          const evicted = pinnedCards.shift();
          if (evicted && evicted.nid && boundaryLayersMap.has(evicted.nid)) {
            map.removeLayer(boundaryLayersMap.get(evicted.nid));
            boundaryLayersMap.delete(evicted.nid);
          }
        }
      }
      activePinnedKey = item.key;
      renderPinnedCardsBar();
    }

    function renderPinnedCardsBar() {
      const bar = document.getElementById('pinned-cards-bar');
      const tabsEl = document.getElementById('pinned-cards-tabs');
      const distEl = document.getElementById('pinned-cards-dist');
      if (!bar || !tabsEl || !distEl) return;

      if (pinnedCards.length < 2) {
        bar.style.display = 'none';
        return;
      }

      bar.style.display = 'block';
      tabsEl.innerHTML = pinnedCards.map((it, i) => {
        const isAct = it.key === activePinnedKey;
        return '<div onclick="focusPinnedCard(' + i + ')" style="cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:8px;font-family:monospace;font-size:11px;font-weight:700;border:1px solid ' + (isAct ? '#34d399' : 'rgba(255,255,255,0.18)') + ';background:' + (isAct ? '#10b981' : 'rgba(30,41,59,0.9)') + ';color:' + (isAct ? '#020617' : '#e2e8f0') + ';">' +
          '<span>' + (it.label || it.title) + '</span>' +
          '<span onclick="event.stopPropagation();removePinnedCard(' + i + ')" style="opacity:0.75;padding-left:2px;">×</span>' +
        '</div>';
      }).join('');

      const curIdx = pinnedCards.findIndex(x => x.key === activePinnedKey);
      const safeIdx = curIdx >= 0 ? curIdx : pinnedCards.length - 1;
      const cur = pinnedCards[safeIdx];
      const pairIdx = safeIdx > 0 ? safeIdx - 1 : 1;
      const other = pinnedCards[pairIdx];
      if (cur && other && Number.isFinite(cur.lat) && Number.isFinite(cur.lon) && Number.isFinite(other.lat) && Number.isFinite(other.lon)) {
        const km = haversineKm(other.lat, other.lon, cur.lat, cur.lon);
        const deg = bearingDeg(other.lat, other.lon, cur.lat, cur.lon);
        distEl.textContent = (other.label || other.title) + ' → ' + (cur.label || cur.title) + ': ' + km.toFixed(1) + ' км • ' + deg + '°';
        distEl.style.display = 'inline-block';
      } else {
        distEl.style.display = 'none';
      }
    }

    window.focusPinnedCard = function(idx) {
      const it = pinnedCards[idx];
      if (!it) return;
      activePinnedKey = it.key;
      renderPinnedCardsBar();
      map.flyTo([it.lat, it.lon], Math.max(map.getZoom(), 12));
      setTimeout(() => {
        if (it.marker) it.marker.openPopup();
        if (it.nid) loadAndDrawBoundary(it.nid, it.title);
      }, 350);
    };

    window.removePinnedCard = function(idx) {
      const removed = pinnedCards.splice(idx, 1)[0];
      if (removed && removed.nid && boundaryLayersMap.has(removed.nid)) {
        map.removeLayer(boundaryLayersMap.get(removed.nid));
        boundaryLayersMap.delete(removed.nid);
      }
      if (removed && activePinnedKey === removed.key) {
        activePinnedKey = pinnedCards.length ? pinnedCards[pinnedCards.length - 1].key : null;
      }
      renderPinnedCardsBar();
    };

    window.clearPinnedCards = function() {
      pinnedCards = [];
      activePinnedKey = null;
      boundaryLayersMap.forEach(lyr => map.removeLayer(lyr));
      boundaryLayersMap.clear();
      window._lastBoundaryBounds = null;
      renderPinnedCardsBar();
    };

    function scheduleBatchBoundariesLoad() {
      if (!map || !batchBoundariesGroup) return;
      const minZ = currentRegion ? 7 : 9;
      if (!isAllBoundariesEnabled || map.getZoom() < minZ) {
        batchBoundariesGroup.clearLayers();
        batchBoundaryDrawnNids.clear();
        return;
      }
      clearTimeout(batchBoundariesTimer);
      batchBoundariesTimer = setTimeout(async () => {
        if (!isAllBoundariesEnabled || map.getZoom() < minZ) return;
        const b = map.getBounds();
        const url = '/api/map/boundaries?s=' + b.getSouth().toFixed(4) + '&w=' + b.getWest().toFixed(4) + '&n=' + b.getNorth().toFixed(4) + '&e=' + b.getEast().toFixed(4) + '&limit=50';
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const data = await res.json();
          const list = Array.isArray(data?.boundaries) ? data.boundaries : [];
          list.forEach(item => {
            if (!item.geometry || batchBoundaryDrawnNids.has(item.nid)) return;
            batchBoundaryDrawnNids.add(item.nid);
            if (!boundaryGeoCache.has(item.nid)) {
              boundaryGeoCache.set(item.nid, { nid: item.nid, hasBoundary: true, geometry: item.geometry });
            }
            L.geoJSON(item.geometry, {
              pane: 'boundaryPane',
              interactive: false,
              style: {
                color: '#10b981',
                weight: 1.8,
                opacity: 0.85,
                fillColor: '#10b981',
                fillOpacity: 0.16,
                interactive: false
              }
            }).addTo(batchBoundariesGroup);
          });
        } catch (_) {}
      }, 400);
    }

    function scheduleFacilitiesLoad() {
      if (!map || !facilitiesGroup) return;
      if (!isFacilitiesEnabled || map.getZoom() < 12) {
        facilitiesGroup.clearLayers();
        return;
      }
      const b = map.getBounds();
      const s = b.getSouth().toFixed(3), w = b.getWest().toFixed(3), n = b.getNorth().toFixed(3), e = b.getEast().toFixed(3);
      const key = s + ',' + w + ',' + n + ',' + e;
      if (facilitiesCache.has(key)) {
        renderFacilities(facilitiesCache.get(key));
        return;
      }
      clearTimeout(facilitiesTimer);
      facilitiesTimer = setTimeout(async () => {
        if (!isFacilitiesEnabled || map.getZoom() < 12) return;
        try {
          const q = '[out:json][timeout:10];(node["amenity"="parking"](' + s + ',' + w + ',' + n + ',' + e + ');way["amenity"="parking"](' + s + ',' + w + ',' + n + ',' + e + ');node["barrier"~"gate|lift_gate|bollard"](' + s + ',' + w + ',' + n + ',' + e + ');node["tourism"="information"](' + s + ',' + w + ',' + n + ',' + e + '););out center 80;';
          const r = await fetch('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: 'data=' + encodeURIComponent(q)
          });
          if (!r.ok) return;
          const d = await r.json();
          if (Array.isArray(d?.elements)) {
            facilitiesCache.set(key, d.elements);
            renderFacilities(d.elements);
          }
        } catch (_) {}
      }, 650);
    }

    function renderFacilities(elements) {
      facilitiesGroup.clearLayers();
      elements.forEach(el => {
        const lat = el.lat ?? el.center?.lat;
        const lon = el.lon ?? el.center?.lon;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const tags = el.tags || {};
        let html = '', title = '';
        if (tags.amenity === 'parking') {
          html = '<div style="width:20px;height:20px;border-radius:5px;background:#2563eb;color:#fff;border:1px solid #fff;font-family:monospace;font-weight:800;font-size:11px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.4);">P</div>';
          title = tags.name || 'Парковка';
        } else if (tags.barrier) {
          html = '<div style="width:20px;height:20px;border-radius:50%;background:#f59e0b;color:#020617;border:1px solid #fff;font-size:10px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.4);">🚧</div>';
          title = tags.name || ('Шлагбаум / преграда (' + tags.barrier + ')');
        } else {
          html = '<div style="width:20px;height:20px;border-radius:50%;background:#92400e;color:#fff;border:1px solid #fff;font-family:serif;font-weight:700;font-size:11px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.4);">i</div>';
          title = tags.name || 'Инфо-стенд / визит-центр';
        }
        const accessStr = tags.access ? '<br><span style="color:#94a3b8;">access: ' + tags.access + '</span>' : '';
        L.marker([lat, lon], {
          icon: L.divIcon({ html, className: 'osm-fac-pin', iconSize: [20, 20], iconAnchor: [10, 10] })
        }).bindPopup('<div style="font-size:12px;"><b>' + title + '</b>' + accessStr + '<br><span style="font-family:monospace;font-size:10px;color:#94a3b8;">' + lat.toFixed(5) + ', ' + lon.toFixed(5) + '</span></div>').addTo(facilitiesGroup);
      });
    }

    const parkStatsCache = new Map();
    async function loadParkStats(ref, domId) {
      if (!ref || !domId) return;
      const renderStats = (d) => {
        const el = document.getElementById(domId);
        if (!el) return;
        const acts = Number(d?.activations || 0);
        const qsos = Number(d?.qsos || 0);
        const topAct = d?.leaderboard?.activations?.[0];
        const leaderStr = topAct
          ? (topAct.callsign + ' (' + topAct.count + ')')
          : (d?.firstActivator ? d.firstActivator : '—');
        el.innerHTML =
          '<div><div class="park-stat-val text-emerald-400" style="color:#34d399;">' + acts.toLocaleString('ru-RU') + '</div><div class="park-stat-lbl">Активаций</div></div>' +
          '<div><div class="park-stat-val">' + qsos.toLocaleString('ru-RU') + '</div><div class="park-stat-lbl">QSO</div></div>' +
          '<div><div class="park-stat-val" style="color:#fbbf24;" title="' + leaderStr + '">' + leaderStr + '</div><div class="park-stat-lbl">' + (topAct ? 'Лидер' : 'Первый') + '</div></div>';
      };

      if (parkStatsCache.has(ref)) {
        setTimeout(() => renderStats(parkStatsCache.get(ref)), 30);
        return;
      }

      try {
        const res = await fetch('/api/tma/lookup/park/' + encodeURIComponent(ref));
        if (!res.ok) return;
        const data = await res.json();
        parkStatsCache.set(ref, data);
        renderStats(data);
      } catch (_) {}
    }

    window.enableFacilitiesAt = function(lat, lon) {
      const cb = document.getElementById('wms-facilities');
      if (cb && !cb.checked) {
        cb.checked = true;
        toggleWms('facilities', true);
      } else if (!isFacilitiesEnabled) {
        toggleWms('facilities', true);
      }
      try {
        const raw = localStorage.getItem('rupota_public_layers');
        const obj = raw ? JSON.parse(raw) : { rda: true, raza: true, qth: true };
        obj.facilities = true;
        localStorage.setItem('rupota_public_layers', JSON.stringify(obj));
      } catch (_) {}
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        map.flyTo([lat, lon], Math.max(map.getZoom(), 13));
      }
    };

    window.showNearbyParksModal = function() {
      const allPota = [...(allPointsData.matched || []), ...(allPointsData.unmatchedPota || [])];
      if (!map || allPota.length === 0) return;
      const c = map.getCenter();
      const cGrid = latLonToMaidenhead(c.lat, c.lng);
      const withDist = allPota
        .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon))
        .map(p => ({ ...p, distKm: haversineKm(c.lat, c.lng, p.lat, p.lon), azDeg: bearingDeg(c.lat, c.lng, p.lat, p.lon) }))
        .sort((a, b) => a.distKm - b.distKm);

      let radiusKm = 50; // default 50 km

      const renderNearbyBody = () => {
        const filtered = radiusKm === 0
          ? withDist.slice(0, 50)
          : withDist.filter(p => p.distKm <= radiusKm).slice(0, 100);

        const radiusBtns = [
          { r: 20, label: '20 км' },
          { r: 50, label: '50 км' },
          { r: 100, label: '100 км' },
          { r: 200, label: '200 км' },
          { r: 0, label: 'Все (топ-50)' }
        ].map(opt =>
          '<button type="button" onclick="window._setNearbyRadius(' + opt.r + ')" class="btn btn-xs ' + (radiusKm === opt.r ? 'btn-success text-dark fw-bold' : 'btn-outline-secondary text-light') + '" style="font-size:11px;padding:3px 9px;">' + opt.label + '</button>'
        ).join(' ');

        const centerSub = '<div style="font-size:11px;color:#94a3b8;margin-bottom:8px;font-family:monospace;">От перекрестия ⊕: <b style="color:#60a5fa;">' + cGrid + '</b> (' + c.lat.toFixed(4) + ', ' + c.lng.toFixed(4) + ') • показано: <b>' + filtered.length + '</b></div>';
        const listHtml = filtered.length === 0
          ? '<div style="padding:18px 10px;color:#94a3b8;font-size:12.5px;">В радиусе ' + radiusKm + ' км парков не найдено. Выберите больший радиус выше.</div>'
          : filtered.map((p, idx) =>
              '<div onclick="window._jumpNearby(' + idx + ')" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;padding:8px 10px;margin-bottom:6px;border-radius:10px;background:rgba(30,41,59,0.9);border:1px solid rgba(255,255,255,0.1);text-align:left;">' +
                '<div style="min-width:0;padding-right:8px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' +
                  '<span class="badge bg-success me-1">' + p.ref + '</span>' +
                  '<span style="font-size:12px;font-weight:600;color:#f8fafc;">' + (p.title || p.potaName || p.name || '') + '</span>' +
                '</div>' +
                '<div style="font-family:monospace;font-size:11px;text-align:right;flex-shrink:0;">' +
                  '<div style="color:#34d399;font-weight:700;">' + p.distKm.toFixed(1) + ' км</div>' +
                  '<div style="color:#94a3b8;">' + p.azDeg + '°</div>' +
                '</div>' +
              '</div>'
            ).join('');

        window._nearbyList = filtered;
        return centerSub + '<div style="display:flex;justify-content:center;flex-wrap:wrap;gap:4px;margin-bottom:10px;">' + radiusBtns + '</div><div style="max-height:310px;overflow-y:auto;">' + listHtml + '</div>';
      };

      window._setNearbyRadius = function(r) {
        radiusKm = r;
        const el = document.getElementById('swal-nearby-container');
        if (el) el.innerHTML = renderNearbyBody();
      };

      window._jumpNearby = function(idx) {
        const p = (window._nearbyList || [])[idx];
        if (!p) return;
        Swal.close();
        map.flyTo([p.lat, p.lon], 13);
        setTimeout(() => {
          if (p._marker) p._marker.openPopup();
          if (p.nid) loadAndDrawBoundary(p.nid, p.title);
        }, 450);
      };

      Swal.fire({
        title: '🧭 Ближайшие парки POTA',
        html: '<div id="swal-nearby-container">' + renderNearbyBody() + '</div>',
        background: '#0f172a',
        color: '#f8fafc',
        showConfirmButton: false,
        showCloseButton: true
      });
    };

    let cachedLiveSpots = [];
    async function fetchLiveSpots() {
      try {
        const res = await fetch('/api/tma/spots?scope=ru');
        if (!res.ok) return;
        const data = await res.json();
        cachedLiveSpots = Array.isArray(data?.spots) ? data.spots : [];
        const badge = document.getElementById('live-spots-badge');
        const btn = document.getElementById('btn-live-spots');
        if (badge) {
          badge.textContent = cachedLiveSpots.length;
          badge.className = 'badge rounded-pill font-monospace ' + (cachedLiveSpots.length > 0 ? 'bg-success text-dark' : 'bg-secondary text-light');
        }
        if (btn) {
          btn.style.borderColor = cachedLiveSpots.length > 0 ? 'rgba(16,185,129,0.8)' : 'rgba(255,255,255,0.25)';
        }
      } catch (_) {}
    }

    window.showLiveSpotsModal = async function() {
      await fetchLiveSpots();
      let activeMode = 'ALL';

      const renderModalBody = () => {
        const list = activeMode === 'ALL'
          ? cachedLiveSpots
          : cachedLiveSpots.filter(s => (s.mode || '').toUpperCase() === activeMode);

        const filtersHtml = ['ALL', 'SSB', 'CW', 'FT8', 'FT4'].map(m =>
          '<button type="button" data-mode="' + m + '" onclick="window._setSpotMode(this.dataset.mode)" class="btn btn-xs ' + (activeMode === m ? 'btn-success text-dark fw-bold' : 'btn-outline-secondary text-light') + '" style="font-size:11px;padding:2px 8px;">' + (m === 'ALL' ? 'Все' : m) + '</button>'
        ).join(' ');

        const rowsHtml = list.length === 0
          ? '<div style="padding:20px 10px;color:#94a3b8;font-size:12.5px;">Сейчас в эфире нет активных станций RU-POTA.<br><a href="https://pota.r9o.ru/app/?tab=cluster" target="_blank" style="color:#34d399;">Открыть мировой кластер в Mini App ↗</a></div>'
          : list.map((s, idx) =>
              '<div onclick="window._jumpToSpot(' + idx + ')" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;padding:8px 10px;margin-bottom:6px;border-radius:10px;background:rgba(30,41,59,0.9);border:1px solid rgba(16,185,129,0.25);text-align:left;">' +
                '<div style="min-width:0;padding-right:8px;">' +
                  '<div><b style="color:#34d399;font-family:monospace;">' + (s.activator || '—') + '</b> <span class="badge bg-success bg-opacity-25 text-success font-monospace ms-1">' + (s.reference || '') + '</span></div>' +
                  '<div style="font-size:11px;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (s.name || '') + '</div>' +
                '</div>' +
                '<div style="font-family:monospace;font-size:11px;text-align:right;flex-shrink:0;">' +
                  '<div style="color:#f8fafc;font-weight:700;">' + (s.frequency || '—') + '</div>' +
                  '<div style="color:#fbbf24;font-weight:700;">' + (s.mode || '—') + '</div>' +
                '</div>' +
              '</div>'
            ).join('');

        window._filteredSpots = list;
        return '<div style="display:flex;justify-content:center;gap:4px;margin-bottom:10px;">' + filtersHtml + '</div><div style="max-height:320px;overflow-y:auto;">' + rowsHtml + '</div>';
      };

      window._setSpotMode = function(m) {
        activeMode = m;
        const el = document.getElementById('swal-spots-container');
        if (el) el.innerHTML = renderModalBody();
      };

      window._jumpToSpot = function(idx) {
        const s = (window._filteredSpots || [])[idx];
        if (!s || !s.reference) return;
        const allPota = [...(allPointsData.matched || []), ...(allPointsData.unmatchedPota || [])];
        const found = allPota.find(p => (p.ref || '').toUpperCase() === s.reference.toUpperCase());
        Swal.close();
        if (found && Number.isFinite(found.lat) && Number.isFinite(found.lon)) {
          map.flyTo([found.lat, found.lon], 13);
          setTimeout(() => {
            if (found._marker) found._marker.openPopup();
          }, 450);
        }
      };

      Swal.fire({
        title: '📡 Кто сейчас в эфире',
        html: '<div id="swal-spots-container">' + renderModalBody() + '</div>',
        background: '#0f172a',
        color: '#f8fafc',
        showConfirmButton: false,
        showCloseButton: true
      });
    };

    window.openParkReport = async function(ref, name, itemType, lat, lon) {
      const inputStyle = 'background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:8px;padding:8px 10px;width:100%;font-size:12.5px;outline:none;';
      const { value: formValues } = await Swal.fire({
        title: '⚠️ Сообщить о проблеме',
        html:
          '<div style="text-align:left;font-size:12px;color:#94a3b8;margin-bottom:10px;"><b style="color:#f8fafc;">' + ref + '</b> • ' + name + '</div>' +
          '<select id="swal-rep-type" style="' + inputStyle + 'margin-bottom:8px;">' +
            '<option value="coords">📍 Неверные координаты</option>' +
            '<option value="access">🚧 Нет проезда / шлагбаум</option>' +
            '<option value="closed">⛔ Территория закрыта</option>' +
            '<option value="info">📝 Ошибка в названии/описании</option>' +
          '</select>' +
          '<input id="swal-rep-call" style="' + inputStyle + 'margin-bottom:8px;" placeholder="Ваше имя или позывной (например, R9OGL)" value="${displayName}">' +
          '<input id="swal-rep-contact" style="' + inputStyle + 'margin-bottom:8px;" placeholder="Email или @telegram для обратной связи (необязательно)">' +
          '<textarea id="swal-rep-comment" style="' + inputStyle + 'resize:vertical;" rows="3" placeholder="Опишите проблему подробнее (минимум 3 символа)..."></textarea>',
        background: '#0f172a',
        color: '#f8fafc',
        showCancelButton: true,
        confirmButtonText: 'Отправить',
        cancelButtonText: 'Отмена',
        confirmButtonColor: '#f59e0b',
        preConfirm: () => {
          const issueType = document.getElementById('swal-rep-type').value;
          const callsign = document.getElementById('swal-rep-call').value.trim();
          const contact = document.getElementById('swal-rep-contact').value.trim();
          const comment = document.getElementById('swal-rep-comment').value.trim();
          if (comment.length < 3) {
            Swal.showValidationMessage('Опишите проблему подробнее (минимум 3 символа)');
            return false;
          }
          return { issueType, callsign, contact, comment };
        }
      });

      if (!formValues) return;

      try {
        const res = await fetch('/api/tma/parks/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reference: ref,
            name,
            itemType,
            lat,
            lon,
            ...formValues
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Ошибка отправки');
        Swal.fire({ icon: 'success', title: 'Отправлено!', text: data.message, background: '#0f172a', color: '#f8fafc', timer: 2000, showConfirmButton: false });
      } catch (err) {
        Swal.fire({ icon: 'error', title: 'Ошибка', text: err.message, background: '#0f172a', color: '#f8fafc' });
      }
    };

    const layersBtnEl = document.getElementById('btn-layers-toggle');
    if (layersBtnEl) {
      layersBtnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pop = document.getElementById('layers-popover');
        if (!pop) return;
        if (pop.style.display === 'block') {
          pop.style.display = 'none';
          return;
        }
        const rect = layersBtnEl.getBoundingClientRect();
        pop.style.top = Math.min(rect.bottom + 6, window.innerHeight - 280) + 'px';
        pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 285)) + 'px';
        pop.style.display = 'block';
      });
    }

    window.closeAllPopovers = function() {
      const pop = document.getElementById('layers-popover');
      if (pop) pop.style.display = 'none';
    };

    document.addEventListener('click', (e) => {
      const pop = document.getElementById('layers-popover');
      const btnL = document.getElementById('btn-layers-toggle');
      if (pop && pop.style.display === 'block' && !pop.contains(e.target) && (!btnL || !btnL.contains(e.target))) {
        pop.style.display = 'none';
      }
    });

    let gpsWatchId = null;
    let gpsMarker = null;
    let gpsCircle = null;
    window.toggleGpsTracking = function() {
      const btn = document.getElementById('btn-gps-track');
      if (gpsWatchId !== null) {
        navigator.geolocation.clearWatch(gpsWatchId);
        gpsWatchId = null;
        if (gpsMarker) { map.removeLayer(gpsMarker); gpsMarker = null; }
        if (gpsCircle) { map.removeLayer(gpsCircle); gpsCircle = null; }
        if (btn) { btn.style.background = '#1e293b'; btn.style.color = '#f1f5f9'; }
        return;
      }

      if (!navigator.geolocation) {
        Swal.fire({ icon: 'error', title: 'GPS недоступен', text: 'Ваш браузер не поддерживает геолокацию.', background: '#0f172a', color: '#f8fafc' });
        return;
      }

      if (btn) { btn.style.background = '#2563eb'; btn.style.color = '#fff'; }
      let firstFix = true;

      gpsWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          const { latitude, longitude, accuracy } = pos.coords;
          const latlng = [latitude, longitude];
          if (!gpsMarker) {
            gpsMarker = L.marker(latlng, {
              icon: L.divIcon({
                className: 'user-gps-dot',
                html: '<div style="width:16px;height:16px;border-radius:50%;background:#3b82f6;border:2.5px solid #fff;box-shadow:0 0 12px rgba(59,130,246,0.9);"></div>',
                iconSize: [16, 16],
                iconAnchor: [8, 8]
              })
            }).addTo(map);
          } else {
            gpsMarker.setLatLng(latlng);
          }

          if (!gpsCircle) {
            gpsCircle = L.circle(latlng, { radius: accuracy || 30, color: '#3b82f6', weight: 1, fillColor: '#3b82f6', fillOpacity: 0.12, interactive: false }).addTo(map);
          } else {
            gpsCircle.setLatLng(latlng);
            gpsCircle.setRadius(accuracy || 30);
          }

          if (firstFix) {
            firstFix = false;
            map.flyTo(latlng, 13);
          }
        },
        (err) => {
          if (gpsWatchId !== null) {
            navigator.geolocation.clearWatch(gpsWatchId);
            gpsWatchId = null;
          }
          if (btn) { btn.style.background = '#1e293b'; btn.style.color = '#f1f5f9'; }
          Swal.fire({ icon: 'warning', title: 'Нет доступа к GPS', text: 'Разрешите геолокацию в настройках браузера (' + err.message + ').', background: '#0f172a', color: '#f8fafc' });
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
      );
    };

    document.addEventListener('DOMContentLoaded', initMap);
  </script>
</body>
</html>`;
}
