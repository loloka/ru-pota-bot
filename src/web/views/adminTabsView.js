/**
 * Lazy-loaded HTML partials for heavy /admin tabs.
 */
export function renderAdminTabPartial(tabName, { auditStats = { wikipedia: 10, empty: 16, insecure_http: 36 }, autonomyStats = {} } = {}) {
  switch (tabName) {
    case 'oopt':
      return `
                <div class="tab-pane fade" id="list-oopt" role="tabpanel" aria-labelledby="list-oopt-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-tree text-success"></i> Реестр ООПТ России</h3>
                      <p class="text-muted small mb-0">Официальная база данных охраняемых природных территорий (<span id="oopt-header-total-count">11 348 объектов</span>) с генерацией заявок для координатора POTA (R2BBX)</p>
                    </div>
                    <div class="d-flex gap-2 flex-wrap">
                      <a href="/app" target="_blank" class="btn btn-sm btn-outline-success"><i class="bi bi-phone"></i> Открыть в Mini App</a>
                      <a href="/api/admin/oopt/export-eljefe-csv?limit=50" class="btn btn-sm btn-outline-success" id="btn-export-eljefe-csv" title="Скачать CSV файл в официальном формате POTA El Jefe для пакетной загрузки новых парков (WD4DAN)"><i class="bi bi-file-earmark-spreadsheet"></i> 📥 Выгрузка для El Jefe (POTA)</a>
                      <a href="/api/admin/oopt/export-placeholder-links-csv" class="btn btn-sm btn-outline-warning" id="btn-export-placeholder-csv" title="Скачать CSV объектов ООПТ с заглушкой ссылки на карту (карта.оцзк.рф) для поиска и привязки официальных паспортов"><i class="bi bi-link-45deg"></i> ⚠️ ООПТ с заглушкой карты (<span id="placeholder-links-count-badge">...</span>)</a>
                      <button type="button" class="btn btn-sm btn-outline-danger" id="btn-header-reset-queue" title="Сбросить статус 'В очереди' (синие точки) обратно в кандидаты (серые)"><i class="bi bi-arrow-counterclockwise"></i> Сбросить очередь (<span id="header-queue-count-badge">...</span>)</button>
                      <a href="/api/admin/pota/unmatched/download" class="btn btn-sm btn-outline-warning" id="btn-export-unmatched-pota" title="Скачать CSV со списком парков POTA RU, которые не привязаны к реестру ООПТ (для координатора Manu R2BBX)"><i class="bi bi-file-earmark-arrow-down"></i> Выгрузка непривязанных (<span id="unmatched-pota-count-badge">...</span> POTA)</a>
                      <button type="button" class="btn btn-sm btn-outline-primary" id="btn-sync-oopt"><i class="bi bi-arrow-repeat"></i> Синхронизировать с карта.оцзк.рф</button>
                      <button type="button" class="btn btn-sm btn-outline-danger" id="btn-harvest-boundaries" title="Проверить и перекачать недостающие, изменившиеся и устаревшие границы ООПТ с карта.оцзк.рф"><i class="bi bi-bounding-box"></i> Пересбор границ</button>
                      <button type="button" class="btn btn-sm btn-success" id="btn-sync-pota-oopt" title="Обновить базу парков POTA с api.pota.app и привязать к ООПТ"><i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать парки POTA</button>
                    </div>
                  </div>

                  <!-- External Services Quick Status Alert for OOPT Coordinator -->
                  <div id="oopt-services-quickbar" class="d-flex flex-wrap align-items-center justify-content-between p-2 mb-3 bg-light rounded border small">
                    <div class="d-flex flex-wrap align-items-center gap-2">
                      <span class="fw-semibold text-secondary"><i class="bi bi-activity"></i> Сервисы & Источники:</span>
                      <span id="oopt-quick-bot_core" class="badge bg-secondary">Бот & TMA: проверка...</span>
                      <span id="oopt-quick-telegram_api" class="badge bg-secondary">TG API: проверка...</span>
                      <span id="oopt-quick-oopt_registry" class="badge bg-secondary">Минприроды: проверка...</span>
                      <span id="oopt-quick-oopt_nextgis" class="badge bg-secondary">NextGIS: проверка...</span>
                      <span id="oopt-quick-pota_api" class="badge bg-secondary">POTA API: проверка...</span>
                      <span id="oopt-quick-osm_tiles" class="badge bg-secondary">OSM: проверка...</span>
                      <span id="oopt-quick-rusoir_grounds" class="badge bg-secondary">RusOIR: проверка...</span>
                    </div>
                    <div class="d-flex align-items-center gap-2 mt-1 mt-md-0">
                      <a href="#list-services" class="btn btn-xs btn-outline-primary py-0 px-2 small" style="font-size: 11px;" onclick="document.getElementById('list-services-list')?.click()"><i class="bi bi-speedometer2"></i> Мониторинг доступности</a>
                    </div>
                  </div>
                  <div id="oopt-services-warning" class="alert alert-info border-info border-opacity-25 py-2 px-3 small mb-3 d-none">
                    <i class="bi bi-shield-check text-info me-1"></i>
                    <strong>Автономный режим:</strong> Внешний сервер Минприроды (<span class="font-monospace">карта.оцзк.рф</span>) временно не отвечает дата-центрам, но <strong>полная локальная копия (100% полигонов и 11 354 ООПТ) активна в SQLite</strong>. Карта и поиск работают автономно без задержек.
                  </div>

                  <!-- OOPT Statistics Summary Cards -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-2 col-6">
                      <div class="card bg-light border-0 shadow-sm h-100 p-2 text-center">
                        <div class="text-muted small">Всего в реестре</div>
                        <div class="fs-5 fw-bold text-dark" id="stat-oopt-total">11 342</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card border-0 shadow-sm h-100 p-2 text-center" style="background:#f3e8ff;">
                        <div class="small fw-semibold" style="color:#6f42c1;">🏛️ Федеральные</div>
                        <div class="fs-5 fw-bold" style="color:#5a2d9c;" id="stat-oopt-fed">361</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-success-subtle border-0 shadow-sm h-100 p-2 text-center">
                        <div class="small fw-semibold text-success">🌲 Региональные</div>
                        <div class="fs-5 fw-bold text-success" id="stat-oopt-reg">10 432</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-info-subtle border-0 shadow-sm h-100 p-2 text-center">
                        <div class="small fw-semibold text-info-emphasis">🏡 Местные</div>
                        <div class="fs-5 fw-bold text-dark" id="stat-oopt-loc">549</div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-warning-subtle border-0 shadow-sm h-100 p-2 text-center" id="card-filter-reorg" style="cursor: pointer;" title="Нажмите для фильтрации: только реорганизованные и утерянные ООПТ (для координатора)">
                        <div class="small fw-semibold text-warning-emphasis"><i class="bi bi-exclamation-triangle"></i> Реорганизованные</div>
                        <div class="fs-5 fw-bold text-warning-emphasis"><span id="stat-oopt-reorg">141</span> <small class="fw-normal fs-6 text-muted" id="reorg-filter-label">(все)</small></div>
                      </div>
                    </div>
                    <div class="col-md-2 col-6">
                      <div class="card bg-success border-0 shadow-sm h-100 p-2 text-center text-white" id="card-filter-pota" style="cursor: pointer;" title="Нажмите для фильтрации: только объекты в базе POTA">
                        <div class="small fw-semibold text-white-50"><i class="bi bi-funnel"></i> В базе POTA</div>
                        <div class="fs-5 fw-bold text-white"><span id="stat-oopt-pota">631</span> <small class="fw-normal fs-6" id="pota-filter-label">(все)</small></div>
                        <div class="small text-white-50 text-truncate" id="stat-oopt-pota-sub" style="font-size: 10px;" title="Привязано к реестру ООПТ">...</div>
                      </div>
                    </div>
                  </div>

                  <!-- OOPT Search and Filters -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-3">
                      <input type="text" class="form-control" id="oopt-search-input" placeholder="🔍 Поиск по названию или ключевым словам...">
                    </div>
                    <div class="col-md-2">
                      <select class="form-select" id="oopt-region-select">
                        <option value="">Все регионы России (89)</option>
                      </select>
                    </div>
                    <div class="col-md-2">
                      <select class="form-select" id="oopt-sig-select">
                        <option value="">Все уровни</option>
                        <option value="federal">🏛️ Федеральные</option>
                        <option value="regional">🌲 Региональные</option>
                        <option value="local">🏡 Местные</option>
                      </select>
                    </div>
                    <div class="col-md-2">
                      <select class="form-select" id="oopt-status-select">
                        <option value="">Все статусы</option>
                        <option value="active">✅ Только действующие</option>
                        <option value="placeholder_link">⚠️ Заглушка ссылки (карта.оцзк.рф)</option>
                        <option value="queued">🔵 В очереди подачи (синие)</option>
                        <option value="reorganized">⚠️ Реорганизованные / утерянные</option>
                        <option value="planned">🔮 Проектируемые / перспективные</option>
                      </select>
                    </div>
                    <div class="col-md-3 d-flex justify-content-between align-items-center gap-2">
                      <select class="form-select form-select-sm" id="oopt-sort-select" title="Сортировка объектов ООПТ">
                        <option value="default">Сортировка: По умолчанию</option>
                        <option value="area_desc">🌲 Сначала большие (по площади ↓)</option>
                        <option value="area_asc">🌿 Сначала малые (по площади ↑)</option>
                        <option value="name_asc">По названию (А → Я)</option>
                      </select>
                      <div class="d-flex align-items-center gap-1 flex-shrink-0">
                        <button type="button" class="btn btn-sm btn-outline-secondary px-2" id="oopt-prev-page" disabled>&laquo;</button>
                        <span class="small text-muted text-nowrap" id="oopt-pagination-info">...</span>
                        <button type="button" class="btn btn-sm btn-outline-secondary px-2" id="oopt-next-page" disabled>&raquo;</button>
                      </div>
                    </div>
                  </div>

                  <div class="table-responsive">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light">
                        <tr>
                          <th>ID</th>
                          <th>Название</th>
                          <th>Уровень</th>
                          <th>Категория</th>
                          <th>Регион</th>
                          <th style="width: 140px; cursor: pointer; user-select: none;" id="th-oopt-area" title="Нажмите для сортировки по площади">Площадь <i class="bi bi-arrow-down-up small text-muted" id="th-oopt-area-icon"></i></th>
                          <th>Действия</th>
                        </tr>
                      </thead>
                      <tbody id="oopt-table-body">
                        <tr><td colspan="7" class="text-center text-muted">Загрузка реестра ООПТ...</td></tr>
                      </tbody>
                    </table>
                  </div>
                </div>

<template class="lazy-tab-modals">
        <div class="modal fade" id="modal-pota-submitter" tabindex="-1" aria-labelledby="modalSubmitterLabel" aria-hidden="true">
          <div class="modal-dialog modal-lg modal-dialog-centered">
            <div class="modal-content shadow-lg border-0">
              <div class="modal-header bg-success text-white">
                <h5 class="modal-title" id="modalSubmitterLabel"><i class="bi bi-tree-fill"></i> 🌲 POTA Park Submitter — Подготовка заявки на новый парк</h5>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body p-3">
                <div id="subm-reorganized-alert-container"></div>
                <div class="alert alert-info py-2 px-3 small mb-3">
                  <i class="bi bi-info-circle-fill"></i> <strong>Правила подачи координатору POTA (Manu R2BBX):</strong> Название парка указывается чистым (без слов «Заказник», «Памятник природы»), а статус — в поле статуса. Если территория расположена на границе нескольких регионов — указываются все регионы через запятую.
                </div>
                <div id="subm-pota-badge-container"></div>
                <form id="form-pota-submitter">
                  <input type="hidden" id="subm-nid">
                  <div class="row g-2 mb-2">
                    <div class="col-md-7">
                      <label class="form-label small fw-bold mb-1">1. Название парка/ООПТ (RU):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace fw-bold" id="subm-name" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-name" title="Скопировать название (RU)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="form-text small text-muted">Собственное имя без бюрократических приставок и кавычек</div>
                    </div>
                    <div class="col-md-5">
                      <div class="d-flex justify-content-between align-items-center mb-1">
                        <label class="form-label small fw-bold mb-0">2. Название для POTA (EN):</label>
                        <button type="button" class="btn btn-xs btn-outline-success py-0 px-1" style="font-size:10px;" id="btn-ai-translate" onclick="runAiTranslateAdmin()"><i class="bi bi-stars"></i> AI перевод</button>
                      </div>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace text-success fw-bold" id="subm-name-en" placeholder="Lakeside (Priozernyy)" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-name-en" title="Скопировать название для POTA (EN)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="form-text small text-muted">Формат координатора POTA: Перевод (Транслитерация)</div>
                    </div>
                  </div>

                  <div class="row g-2 mb-2">
                    <div class="col-md-5">
                      <label class="form-label small fw-bold mb-1">3. Статус ООПТ для POTA (EN):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace text-success fw-bold" id="subm-status-en" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-status-en" title="Скопировать тип парка для POTA (EN)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="d-flex flex-wrap gap-1 mt-1">
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Natural Monument">Natural Monument</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="State Natural Reserve">State Natural Reserve</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="State Nature Preserve">State Nature Preserve</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="National Park">National Park</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Nature Park">Nature Park</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Botanical Gardens">Botanical Gardens</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="Reserve">Reserve</button>
                        <button type="button" class="btn btn-xs btn-outline-success py-0 px-1 quick-pota-type-btn" style="font-size:10px;" data-type="UNESCO Biosphere Reserve">🌿 UNESCO Biosphere Reserve</button>
                      </div>
                      <div id="subm-int-status-badge" class="mt-1.5" style="display:none;"></div>
                    </div>
                    <div class="col-md-7">
                      <label class="form-label small fw-bold mb-1">4. Статус (парк/ООПТ и т.п.) (RU):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control form-control-sm" id="subm-status" required>
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-status" title="Скопировать статус (RU)"><i class="bi bi-clipboard"></i></button>
                      </div>
                      <div class="form-text small text-muted">Официальная категория в РФ со значением</div>
                    </div>
                  </div>

                  <div class="row g-2 mb-2">
                    <div class="col-md-6">
                      <label class="form-label small fw-bold mb-1">5. DX Entity (POTA):</label>
                      <select class="form-select form-select-sm" id="subm-dx-entity">
                        <option value="European Russia (RU)">🇪🇺 European Russia (RU)</option>
                        <option value="Asiatic Russia (RU)">🌏 Asiatic Russia (RU)</option>
                        <option value="Kaliningrad (RU)">🏰 Kaliningrad (RU)</option>
                        <option value="Franz Josef Land (RU)">❄️ Franz Josef Land (RU)</option>
                      </select>
                    </div>
                    <div class="col-md-6">
                      <label class="form-label small fw-bold mb-1">6. Локация POTA (ISO): <span id="subm-location-badge"></span></label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace fw-bold" id="subm-location-code" placeholder="RU-ST или RU-MOS, RU-MOW">
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-location-code" title="Скопировать локацию POTA"><i class="bi bi-clipboard"></i></button>
                      </div>
                    </div>
                  </div>

                  <div class="row g-2 mb-2">
                    <div class="col-md-3">
                      <label class="form-label small fw-bold mb-1">7. Широта (Lat):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace" id="subm-lat" placeholder="например: 55.8821" onclick="this.select()" onfocus="this.select()" style="user-select: text !important; -webkit-user-select: text !important;">
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-lat" title="Скопировать широту"><i class="bi bi-clipboard"></i></button>
                      </div>
                    </div>
                    <div class="col-md-3">
                      <label class="form-label small fw-bold mb-1">8. Долгота (Lon):</label>
                      <div class="input-group input-group-sm">
                        <input type="text" class="form-control font-monospace" id="subm-lon" placeholder="например: 37.7812" onclick="this.select()" onfocus="this.select()" style="user-select: text !important; -webkit-user-select: text !important;">
                        <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-lon" title="Скопировать долготу"><i class="bi bi-clipboard"></i></button>
                      </div>
                    </div>
                    <div class="col-md-2 d-flex align-items-end">
                      <button type="button" id="btn-subm-open-map" class="btn btn-sm btn-outline-primary w-100" title="Интерактивный выбор и уточнение координат на карте">
                        <i class="bi bi-pin-map-fill"></i> На карте
                      </button>
                    </div>
                    <div class="col-md-2 d-flex align-items-end">
                      <a href="#" id="subm-yandex-link" target="_blank" class="btn btn-sm btn-outline-warning w-100">
                        <i class="bi bi-geo-alt"></i> <span id="subm-yandex-text">Яндекс.Карты</span>
                      </a>
                    </div>
                    <div class="col-md-2 d-flex align-items-end">
                      <a href="#" id="subm-rusoir-link" target="_blank" class="btn btn-sm btn-outline-success w-100" title="Открыть объект или поиск в базе RusOIR (rusoir.com)">
                        <i class="bi bi-tree"></i> <span id="subm-rusoir-text">RusOIR</span>
                      </a>
                    </div>
                  </div>
                  <div class="form-text small text-muted mb-2 mt-0" style="font-size:11px;">
                    <i class="bi bi-magic text-primary"></i> <b>Умная вставка:</b> скопируйте координаты в Яндекс.Картах (правой кнопкой ➔ «Скопировать координаты») и вставьте в любое поле — бот автоматически разделит их на Широту и Долготу.
                  </div>

                  <div class="mb-2">
                    <label class="form-label small fw-bold mb-1">9. Регион России:</label>
                    <div class="input-group input-group-sm">
                      <input type="text" class="form-control form-control-sm" id="subm-region" required>
                      <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-region" title="Скопировать регион"><i class="bi bi-clipboard"></i></button>
                    </div>
                    <div class="form-text small text-muted">Для межрегиональных объектов указываются все субъекты через запятую (например: <i>Москва, Московская область</i>)</div>
                  </div>

                  <div class="mb-2">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <label class="form-label small fw-bold mb-0">10. Сайт объекта, ссылка:</label>
                      <div class="d-flex gap-1">
                        <button type="button" class="btn btn-xs btn-outline-success py-0 px-1.5" style="font-size:11px;" id="btn-set-link-nextgis" title="Установить ссылку на страницу парка RU-POTA">RU-POTA</button>
                        <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1.5" style="font-size:11px;" id="btn-set-link-custom" title="Ввести собственный сайт парка или заповедника">Свой сайт</button>
                      </div>
                    </div>
                    <div class="input-group input-group-sm">
                      <input type="text" class="form-control" id="subm-site" placeholder="https://rupota.ru/park/RU-XXXX или сайт парка" required>
                      <button class="btn btn-outline-secondary btn-copy-coord" type="button" data-target="subm-site" title="Скопировать ссылку"><i class="bi bi-clipboard"></i></button>
                      <button class="btn btn-outline-primary" type="button" id="btn-save-subm-site" title="Сохранить ссылку в базу данных для этого ООПТ"><i class="bi bi-save"></i> Сохранить</button>
                    </div>
                    <div id="subm-site-notice" class="mt-1" style="display:none;"></div>
                    <div class="form-text small text-muted">Для парков в POTA — страница <code>rupota.ru/park/&lt;REF&gt;</code>, для новых — официальный сайт или <code>карта.оцзк.рф</code>. Википедия, VK и коммерческие ресурсы не принимаются.</div>
                  </div>

                  <div class="mb-3">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                      <label class="form-label small fw-bold mb-0">11. Уточнение / Comments (не обязательно):</label>
                      <span id="subm-clarify-counter" class="badge bg-light text-secondary border font-monospace" style="font-size: 11px;">0 / 255</span>
                    </div>
                    <div class="d-flex flex-wrap gap-1 mb-1.5">
                      <button type="button" class="btn btn-outline-info clarify-preset-btn" style="font-size: 11px; padding: 2px 7px;" data-text="Частично/полностью на частной территории: активация с ближайшей прилегающей парковки или места отдыха." title="Вставить шаблон">+ Частная территория</button>
                      <button type="button" class="btn btn-outline-secondary clarify-preset-btn" style="font-size: 11px; padding: 2px 7px;" data-text="Природный памятник / отдельный точечный объект." title="Вставить шаблон">+ Точечный объект</button>
                      <button type="button" class="btn btn-outline-secondary clarify-preset-btn" style="font-size: 11px; padding: 2px 7px;" data-text="Границы по материалам лесоустройства / кадастра." title="Вставить шаблон">+ Кадастр / Границы</button>
                    </div>
                    <div class="input-group input-group-sm">
                      <textarea class="form-control form-control-sm" id="subm-clarify" rows="3" placeholder="Границы, кластерные участки, вложенные ООПТ (строгий лимит 255 символов)"></textarea>
                      <button class="btn btn-outline-secondary btn-copy-coord d-flex align-items-center justify-content-center" type="button" data-target="subm-clarify" title="Скопировать уточнение / comments"><i class="bi bi-clipboard"></i></button>
                    </div>
                    <div class="form-text small text-muted">Строгий лимит админки координатора POTA: не более 255 символов на всё поле.</div>
                  </div>

                  <div class="card bg-light border-success">
                    <div class="card-header bg-success-subtle py-1.5 px-3 small fw-bold d-flex justify-content-between align-items-center">
                      <span>📋 Готовый текст заявки для отправки R2BBX:</span>
                      <button type="button" class="btn btn-sm btn-success" id="btn-copy-submitter">
                        <i class="bi bi-clipboard-check"></i> Скопировать в буфер
                      </button>
                    </div>
                    <div class="card-body p-2">
                      <pre class="mb-0 font-monospace small bg-white p-2.5 border rounded" id="subm-preview" style="white-space: pre-wrap; user-select: all; font-size: 12px;"></pre>
                    </div>
                  </div>
                </form>
              </div>
              <div class="modal-footer py-2 px-3 bg-light d-flex justify-content-between">
                <span class="text-muted small" id="subm-coords-status"></span>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Закрыть</button>
                  <button type="button" class="btn btn-outline-primary btn-sm" id="btn-email-submitter" title="Открыть почтовую программу с готовой заявкой для Manu R2BBX"><i class="bi bi-envelope-fill"></i> Отправить на Email</button>
                  <button type="button" class="btn btn-success btn-sm" id="btn-copy-submitter-bottom"><i class="bi bi-clipboard-check"></i> Скопировать готовую заявку</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Modal: Leaflet Interactive Coordinate Picker -->
        <div class="modal fade" id="modal-coord-picker" tabindex="-1" aria-labelledby="modalCoordPickerLabel" aria-hidden="true" style="z-index: 1060;">
          <div class="modal-dialog modal-lg modal-dialog-centered">
            <div class="modal-content shadow-lg border-0">
              <div class="modal-header bg-primary text-white py-2 px-3">
                <h6 class="modal-title mb-0" id="modalCoordPickerLabel"><i class="bi bi-pin-map-fill"></i> Интерактивный выбор координат для заявки</h6>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body p-2">
                <div class="d-flex justify-content-between align-items-center mb-2 px-1">
                  <small class="text-muted"><i class="bi bi-info-circle"></i> Перетащите маркер 📍 или кликните по карте в нужную точку парка (въезд, парковка, поляна для антенны).</small>
                  <div class="d-flex align-items-center gap-1.5 flex-shrink-0">
                    <div class="badge bg-dark font-monospace fs-6 px-2.5 py-1.5" id="picker-coords-display" style="user-select: text !important; -webkit-user-select: text !important; cursor: text;">Широта: 0.0000 | Долгота: 0.0000</div>
                    <button type="button" class="btn btn-sm btn-outline-secondary py-1 px-2" id="btn-copy-picker-coords" title="Скопировать координаты"><i class="bi bi-clipboard"></i></button>
                  </div>
                </div>
                  <div id="coord-picker-map" style="height: 440px; border-radius: 6px; border: 1px solid #ced4da;"></div>
              </div>
              <div class="modal-footer py-2 px-3 bg-light d-flex justify-content-between">
                <span class="text-muted small" id="picker-status-info">Кликните по карте для перемещения маркера</span>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Отмена</button>
                  <button type="button" class="btn btn-success btn-sm" id="btn-apply-coords"><i class="bi bi-check2-circle"></i> Применить координаты</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Modal: OOPT vs POTA Match Diagnostics & Inspector -->
        <div class="modal fade" id="modal-oopt-diagnostics" tabindex="-1" aria-labelledby="modalDiagnosticsLabel" aria-hidden="true" style="z-index: 1065;">
          <div class="modal-dialog modal-lg modal-dialog-centered">
            <div class="modal-content shadow-lg border-0">
              <div class="modal-header bg-dark text-white py-2 px-3">
                <h6 class="modal-title mb-0" id="modalDiagnosticsLabel">
                  <i class="bi bi-search"></i> 🔬 Инспектор сопоставления ООПТ и POTA
                </h6>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body p-3">
                <!-- Search / Select inputs -->
                <div class="card bg-light border-0 mb-3 p-2">
                  <div class="row g-2 align-items-center">
                    <div class="col-md-5">
                      <div class="input-group input-group-sm">
                        <span class="input-group-text bg-white fw-bold">NID ООПТ</span>
                        <input type="number" class="form-control font-monospace" id="diag-input-nid" placeholder="например, 23420">
                      </div>
                    </div>
                    <div class="col-md-5">
                      <div class="input-group input-group-sm">
                        <span class="input-group-text bg-white fw-bold">POTA Реф</span>
                        <input type="text" class="form-control font-monospace text-uppercase" id="diag-input-ref" placeholder="например, RU-0153">
                      </div>
                    </div>
                    <div class="col-md-2">
                      <button type="button" class="btn btn-primary btn-sm w-100" id="btn-run-diagnostics">
                        <i class="bi bi-play-fill"></i> Анализ
                      </button>
                    </div>
                  </div>
                </div>

                <div id="diag-loading" class="text-center py-4" style="display: none;">
                  <div class="spinner-border text-primary spinner-border-sm" role="status"></div>
                  <span class="ms-2 small text-muted">Анализ критериев сопоставления...</span>
                </div>

                <div id="diag-content" style="display: none;">
                  <!-- Verdict Banner -->
                  <div id="diag-verdict-alert" class="alert mb-3 py-2 px-3 small fw-bold"></div>

                  <!-- Two Columns Comparison -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-6">
                      <div class="card h-100 border-success-subtle bg-light-subtle">
                        <div class="card-header py-1 px-2 bg-success text-white small fw-bold d-flex justify-content-between align-items-center">
                          <span>🌲 Объект ООПТ РФ</span>
                          <span id="diag-oopt-nid-badge" class="badge bg-white text-success font-monospace"></span>
                        </div>
                        <div class="card-body p-2 small">
                          <div class="fw-bold mb-1 text-success" id="diag-oopt-title" style="font-size: 13px;"></div>
                          <div class="text-muted mb-1" id="diag-oopt-cat"></div>
                          <div class="text-muted mb-1" id="diag-oopt-ate"></div>
                          <div class="text-muted mb-1" id="diag-oopt-coords"></div>
                          <div class="mt-2" id="diag-oopt-links"></div>
                        </div>
                      </div>
                    </div>

                    <div class="col-md-6">
                      <div class="card h-100 border-primary-subtle bg-light-subtle">
                        <div class="card-header py-1 px-2 bg-primary text-white small fw-bold d-flex justify-content-between align-items-center">
                          <span>📡 Парк POTA</span>
                          <span id="diag-pota-ref-badge" class="badge bg-white text-primary font-monospace"></span>
                        </div>
                        <div class="card-body p-2 small">
                          <div class="fw-bold mb-1 text-primary" id="diag-pota-name" style="font-size: 13px;"></div>
                          <div class="text-muted mb-1" id="diag-pota-loc"></div>
                          <div class="text-muted mb-1" id="diag-pota-coords"></div>
                          <div class="mt-2" id="diag-pota-links"></div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Distance & Scoring Details -->
                  <div class="row g-2 mb-3">
                    <div class="col-md-5">
                      <div class="card h-100 border">
                        <div class="card-header py-1 px-2 bg-light small fw-bold">
                          📍 Дистанция между точками
                        </div>
                        <div class="card-body p-2 small" id="diag-distance-box"></div>
                      </div>
                    </div>
                    <div class="col-md-7">
                      <div class="card h-100 border">
                        <div class="card-header py-1 px-2 bg-light small fw-bold">
                          ⚖️ Детализация скоринга (Порог: 45)
                        </div>
                        <div class="card-body p-2 small" id="diag-scoring-box"></div>
                      </div>
                    </div>
                  </div>

                  <!-- Token Comparison Table -->
                  <div class="card border">
                    <div class="card-header py-1 px-2 bg-light small fw-bold">
                      🔤 Анализ токенов и совпадений слов
                    </div>
                    <div class="card-body p-2 small">
                      <div id="diag-tokens-matches"></div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="modal-footer py-2 px-3 bg-light d-flex justify-content-between">
                <div id="diag-action-buttons" class="d-flex gap-2"></div>
                <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Закрыть</button>
              </div>
            </div>
          </div>
        </div>
</template>
`;
    case 'park-community':
      return `
                <div class="tab-pane fade" id="list-park-community" role="tabpanel" aria-labelledby="list-park-community-list">
                  <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                    <div>
                      <h3 class="mb-0"><i class="bi bi-chat-square-text text-success"></i> «Народная база» парков</h3>
                      <div class="text-muted small">Модерация новых заявок и управление опубликованными заметками и фотографиями</div>
                    </div>
                    <button class="btn btn-sm btn-outline-primary" onclick="loadParkCommunityQueue()">
                      <i class="bi bi-arrow-clockwise"></i> Обновить
                    </button>
                  </div>

                  <div class="card shadow-sm border-0 bg-body-tertiary mb-3">
                    <div class="card-body py-2 px-3 d-flex flex-wrap align-items-center justify-content-between gap-2">
                      <div class="btn-group btn-group-sm" role="group" aria-label="Фильтр статуса">
                        <button type="button" class="btn btn-warning fw-semibold pc-status-btn" data-status="pending" onclick="setParkCommunityStatus('pending')">
                          <i class="bi bi-hourglass-split me-1"></i> На модерации
                          <span class="badge bg-dark text-white rounded-pill ms-1" id="pc-count-pending">0</span>
                        </button>
                        <button type="button" class="btn btn-outline-success fw-semibold pc-status-btn" data-status="approved" onclick="setParkCommunityStatus('approved')">
                          <i class="bi bi-check2-circle me-1"></i> Опубликованные
                          <span class="badge bg-success text-white rounded-pill ms-1" id="pc-count-approved">0</span>
                        </button>
                        <button type="button" class="btn btn-outline-secondary fw-semibold pc-status-btn" data-status="rejected" onclick="setParkCommunityStatus('rejected')">
                          <i class="bi bi-slash-circle me-1"></i> Отклонённые
                          <span class="badge bg-secondary text-white rounded-pill ms-1" id="pc-count-rejected">0</span>
                        </button>
                      </div>

                      <div class="input-group input-group-sm" style="max-width: 340px;">
                        <span class="input-group-text bg-white"><i class="bi bi-search text-muted"></i></span>
                        <input type="text" class="form-control" id="pc-search-input" placeholder="Парк (RU-xxxx), позывной или текст..." oninput="onParkCommunitySearchInput(this.value)">
                        <button class="btn btn-outline-secondary d-none" type="button" id="pc-search-clear" onclick="clearParkCommunitySearch()" title="Сбросить поиск">
                          <i class="bi bi-x-lg"></i>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div class="row g-3">
                    <div class="col-12 col-xl-7">
                      <div class="card shadow-sm h-100">
                        <div class="card-header bg-white d-flex justify-content-between align-items-center">
                          <span class="fw-bold"><i class="bi bi-card-text text-primary me-1"></i> <span id="pc-notes-heading">Заметки на модерации</span></span>
                          <span class="badge bg-light text-dark border" id="pc-notes-shown-count">0</span>
                        </div>
                        <div class="card-body" id="park-community-notes-list">
                          <div class="text-muted small">Загрузка...</div>
                        </div>
                      </div>
                    </div>
                    <div class="col-12 col-xl-5">
                      <div class="card shadow-sm h-100">
                        <div class="card-header bg-white d-flex justify-content-between align-items-center">
                          <span class="fw-bold"><i class="bi bi-images text-success me-1"></i> <span id="pc-photos-heading">Фотографии на модерации</span></span>
                          <span class="badge bg-light text-dark border" id="pc-photos-shown-count">0</span>
                        </div>
                        <div class="card-body" id="park-community-photos-list">
                          <div class="text-muted small">Загрузка...</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
`;
    case 'map-oopt':
      return `
                <div class="tab-pane fade" id="list-map-oopt" role="tabpanel" aria-labelledby="list-map-oopt-list">
                  <div class="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-map text-success"></i> Карта ООПТ и POTA РФ</h3>
                      <div class="text-muted small">
                        Интерактивная карта покрытия для кураторов POTA: сопоставленные парки, несопоставленные объекты и свободные кандидаты на добавление в базу.
                      </div>
                    </div>
                    <div class="d-flex align-items-center gap-2">
                      <div class="btn-group btn-group-sm" role="group" id="map-tile-switcher" title="Подложка карты">
                        <button type="button" class="btn btn-primary active" id="btn-tile-2gis" data-tile="2gis"><i class="bi bi-map"></i> 2ГИС</button>
                        <button type="button" class="btn btn-outline-primary" id="btn-tile-satellite" data-tile="satellite"><i class="bi bi-globe-americas"></i> Спутник</button>
                        <button type="button" class="btn btn-outline-primary" id="btn-tile-osm" data-tile="osm"><i class="bi bi-compass"></i> OSM</button>
                        <button type="button" class="btn btn-outline-primary" id="btn-tile-topo" data-tile="topo"><i class="bi bi-triangle"></i> Топо</button>
                      </div>
                      <button type="button" class="btn btn-sm btn-outline-secondary" id="btn-map-oopt-reload" title="Обновить точки">
                        <i class="bi bi-arrow-clockwise"></i> Обновить
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-primary" id="btn-map-reset-view" title="Показать всю Россию">
                        <i class="bi bi-arrows-fullscreen"></i> Вся Россия
                      </button>
                    </div>
                  </div>

                  <!-- Toolbar & Layer Filters -->
                  <div class="card shadow-sm border-0 mb-3 bg-light">
                    <div class="card-body p-3">
                      <div class="row g-2 align-items-center">
                        <div class="col-md-4 col-sm-12">
                          <label for="oopt-map-region-select" class="form-label small fw-bold mb-1"><i class="bi bi-geo-alt"></i> Регион РФ:</label>
                          <select id="oopt-map-region-select" class="form-select form-select-sm">
                            <option value="">🇷🇺 Все регионы России (обзор)</option>
                          </select>
                        </div>
                        <div class="col-md-5 col-sm-12">
                          <label class="form-label small fw-bold mb-1"><i class="bi bi-layers"></i> Отображаемые слои:</label>
                          <div class="d-flex flex-wrap gap-2 align-items-center">
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-matched-check" checked>
                              <label class="form-check-label small" for="layer-matched-check">
                                <span class="badge bg-success" id="count-matched-badge">...</span> POTA + ООПТ
                              </label>
                            </div>
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-unmatched-check" checked>
                              <label class="form-check-label small" for="layer-unmatched-check">
                                <span class="badge bg-warning text-dark" id="count-unmatched-badge">...</span> POTA без ООПТ
                              </label>
                            </div>
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-queued-check" checked>
                              <label class="form-check-label small" for="layer-queued-check">
                                <span class="badge bg-primary" id="count-queued-badge">0</span> В очереди подачи
                              </label>
                            </div>
                            <div class="form-check form-check-inline m-0">
                              <input class="form-check-input" type="checkbox" id="layer-candidates-check" checked>
                              <label class="form-check-label small" for="layer-candidates-check">
                                <span class="badge bg-secondary" id="count-candidates-badge">...</span> Кандидаты (свободные)
                              </label>
                            </div>
                          </div>
                        </div>
                        <div class="col-md-3 col-sm-12 text-md-end">
                          <label class="form-label small fw-bold mb-1 d-block">Пакетная выгрузка El Jefe:</label>
                          <div class="d-flex align-items-center justify-content-md-end gap-1 flex-wrap">
                            <div class="btn-group btn-group-sm w-100" role="group">
                              <button type="button" class="btn btn-success" id="btn-map-export-10" title="Скачать CSV из 10 кандидатов выбранного региона">
                                <i class="bi bi-file-earmark-spreadsheet"></i> 10 шт
                              </button>
                              <button type="button" class="btn btn-outline-success" id="btn-map-export-all" title="Скачать CSV со ВСЕМИ свободными кандидатами выбранного региона">
                                <i class="bi bi-download"></i> Все свободные
                              </button>
                            </div>
                            <div class="d-flex justify-content-between align-items-center w-100 mt-1">
                              <div class="form-check form-check-inline m-0 text-start" title="Автоматически пометить выгруженные объекты как находящиеся в очереди подачи">
                                <input class="form-check-input" type="checkbox" id="export-auto-queue-check" checked>
                                <label class="form-check-label small text-muted" for="export-auto-queue-check" style="font-size: 11px;">
                                  ☑️ В очередь
                                </label>
                              </div>
                              <div class="form-check form-check-inline m-0 text-start" title="Включать уже поданные (синие) объекты в CSV выгрузку (для повторной генерации)">
                                <input class="form-check-input" type="checkbox" id="export-include-submitted-check">
                                <label class="form-check-label small text-muted" for="export-include-submitted-check" style="font-size: 11px;">
                                  + Поданные
                                </label>
                              </div>
                            </div>
                            <button type="button" class="btn btn-xs btn-outline-primary w-100 mt-1 py-1" id="btn-map-reset-queue" title="Сбросить статус 'В очереди' (синие точки) обратно в кандидаты (серые точки)">
                              <i class="bi bi-arrow-counterclockwise"></i> Сбросить синие (в кандидаты)
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Restricted Region Disclaimer Alert -->
                  <div id="map-restricted-alert" class="alert alert-warning border-0 shadow-sm d-none mb-3 py-2 px-3 small">
                    <div class="d-flex align-items-start gap-2">
                      <i class="bi bi-exclamation-triangle-fill fs-5 text-warning flex-shrink-0 mt-1"></i>
                      <div>
                        <strong>⚠️ Внимание: Региональное ограничение координационного комитета POTA (США)</strong><br>
                        <span>Международная программа Parks on the Air (POTA) зарегистрирована в США и строго подчиняется нормам американского законодательства. Добавление новых парков и регистрация радиоэкспедиций на территории Республики Крым, г. Севастополя, ДНР, ЛНР, Запорожской и Херсонской областей временно заблокированы регламентом POTA. Реестр ООПТ данных регионов сохранен в локальной базе и будет активирован при снятии ограничений со стороны руководства программы.</span>
                      </div>
                    </div>
                  </div>

                  <!-- Map Canvas -->
                  <div class="position-relative">
                    <div id="admin-oopt-pota-map" style="height: 640px; width: 100%; border-radius: 8px; border: 1px solid #dee2e6; z-index: 1;"></div>
                    
                    <!-- Floating Legend -->
                    <div class="card shadow-sm border-0 position-absolute bg-white bg-opacity-95 p-2 small" style="bottom: 25px; left: 15px; z-index: 1000; border-radius: 6px; font-size: 11px; max-width: 270px;">
                      <div class="fw-bold mb-1 text-muted text-uppercase" style="font-size: 10px;">Легенда карты</div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#28a745; border:1.5px solid #198754; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Зелёный:</strong> Парк POTA сопоставлен с ООПТ</span>
                      </div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#ffc107; border:1.5px solid #d39e00; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Оранжевый:</strong> Парк POTA без привязки к ООПТ</span>
                      </div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#0d6efd; border:1.5px solid #0a58ca; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Синий:</strong> В очереди на добавление (подано в POTA)</span>
                      </div>
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#adb5bd; border:1.5px solid #495057; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Серый:</strong> Свободный кандидат ООПТ (не в POTA)</span>
                      </div>
                      <hr class="my-1 text-muted opacity-25">
                      <div class="d-flex align-items-center mb-1">
                        <span style="display:inline-block; width:12px; height:12px; background:#e0245e38; border:1.5px solid #d63384; border-radius:2px; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Малиновый:</strong> Границы ООПТ Минприроды</span>
                      </div>
                      <div class="d-flex align-items-center">
                        <span style="display:inline-block; width:12px; height:12px; background:#8957e5; border:1.5px solid #6f42c1; border-radius:50%; margin-right:6px; flex-shrink:0;"></span>
                        <span><strong>Фиолетовый:</strong> Минприроды (смещение)</span>
                      </div>
                    </div>
                  </div>
                </div>
`;
    case 'regions':
      return `
                <div class="tab-pane fade" id="list-regions" role="tabpanel" aria-labelledby="list-regions-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-geo-alt"></i> Статистика регионов POTA в РФ</h3>
                      <div class="text-muted small">
                        Анализ покрытия программы POTA по субъектам Российской Федерации: количество парков, уникальные активированные парки («заинтересованность»), активность радиосвязей и потенциальные кандидаты из реестра ООПТ.
                      </div>
                    </div>
                    <div class="d-flex gap-2">
                      <button type="button" class="btn btn-sm btn-outline-primary" id="btn-regions-refresh">
                        <i class="bi bi-arrow-clockwise"></i> Обновить
                      </button>
                      <button type="button" class="btn btn-sm btn-success" id="btn-regions-sync-pota" title="Скачать свежие парки с api.pota.app и обновить привязки">
                        <i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать с POTA
                      </button>
                    </div>
                  </div>

                  <!-- Regional KPI Cards -->
                  <div class="row g-2 mb-3">
                    <div class="col-6 col-md-2">
                      <div class="card bg-primary border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="all" title="Показать все регионы РФ">
                        <div class="small opacity-75"><i class="bi bi-geo-alt"></i> Всего парков POTA</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-total">...</div>
                        <div class="small opacity-75" style="font-size:11px;">в реестре РФ</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-success border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="mature" title="Фильтр: регионы с высоким покрытием (≥70% ООПТ — зрелый регион)">
                        <div class="small opacity-75"><i class="bi bi-award-fill"></i> Покрытие ООПТ (РФ)</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-coverage">...</div>
                        <div class="small opacity-75" style="font-size:11px;" id="reg-stat-mature-count">...</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-info border-0 shadow-sm h-100 p-2 text-center text-dark reg-kpi-card" data-filter="active" title="Фильтр: активные регионы (&ge;1 активации)">
                        <div class="small opacity-75"><i class="bi bi-broadcast-pin"></i> Активировано &ge;1 раз</div>
                        <div class="fs-4 fw-bold text-dark" id="reg-stat-activated">...</div>
                        <div class="small opacity-75" style="font-size:11px;" id="reg-stat-rate">...</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-secondary border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="unactivated" title="Фильтр: регионы с парками без активаций">
                        <div class="small opacity-75"><i class="bi bi-clock-history"></i> Не активировано</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-unactivated">...</div>
                        <div class="small opacity-75" style="font-size:11px;">ждут первой связи</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-danger border-0 shadow-sm h-100 p-2 text-center text-white reg-kpi-card" data-filter="under10" title="Фильтр: регионы где менее 10 парков POTA (исключены ЗФИ и Ингушетия — 100% покрытия)">
                        <div class="small opacity-75"><i class="bi bi-exclamation-triangle-fill"></i> Менее 10 POTA</div>
                        <div class="fs-4 fw-bold text-white" id="reg-stat-under10">...</div>
                        <div class="small opacity-75" style="font-size:11px;">приоритет развития</div>
                      </div>
                    </div>
                    <div class="col-6 col-md-2">
                      <div class="card bg-warning border-0 shadow-sm h-100 p-2 text-center text-dark reg-kpi-card" data-filter="all" data-sort="qsos_desc" title="Сортировка: регионы по общему числу QSO в эфире">
                        <div class="small opacity-75"><i class="bi bi-activity"></i> Всего связей (QSO)</div>
                        <div class="fs-4 fw-bold text-dark" id="reg-stat-qsos">...</div>
                        <div class="small opacity-75" style="font-size:11px;" id="reg-stat-activations-subtitle">...</div>
                      </div>
                    </div>
                  </div>

                  <!-- Filters & Search -->
                  <div class="card shadow-sm border-0 mb-3">
                    <div class="card-body p-2">
                      <div class="row g-2 align-items-center">
                        <div class="col-md-4">
                          <input type="text" class="form-control form-control-sm" id="reg-search-input" placeholder="🔍 Поиск региона или кода (RU-XX)...">
                        </div>
                        <div class="col-md-4">
                          <select class="form-select form-select-sm" id="reg-filter-select">
                            <option value="all">Все регионы РФ</option>
                            <option value="mature">🏆 Зрелый регион (≥70% покрытия ООПТ)</option>
                            <option value="low_coverage">⚠️ Низкое покрытие (&lt;20% ООПТ — молодой регион)</option>
                            <option value="under10">🔴 Менее 10 POTA (&lt;10 парков — приоритет)</option>
                            <option value="zero">⚪ Без парков (0 POTA)</option>
                            <option value="low">🟡 Мало парков (1–3 POTA)</option>
                            <option value="unactivated">⚪ Без активаций (0% связей)</option>
                            <option value="active">🟢 Активные регионы (&ge;1 активации)</option>
                          </select>
                        </div>
                        <div class="col-md-4">
                          <select class="form-select form-select-sm" id="reg-sort-select">
                            <option value="coverage_desc">Сортировка: Покрытие POTA (высокое &rarr; низкое, зрелые регионы)</option>
                            <option value="coverage_asc">Сортировка: Покрытие POTA (низкое &rarr; высокое, потенциал)</option>
                            <option value="parks_desc">Сортировка: Больше парков POTA</option>
                            <option value="parks_asc">Сортировка: Меньше парков POTA</option>
                            <option value="oopt_desc">Сортировка: Больше ООПТ в регионе</option>
                            <option value="rate_desc">Сортировка: По % активности (высокий &rarr; низкий)</option>
                            <option value="activations_desc">Сортировка: По числу активаций</option>
                            <option value="qsos_desc">Сортировка: По числу связей QSO</option>
                            <option value="name_asc">Сортировка: По названию (А &rarr; Я)</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Regions Table -->
                  <div class="table-responsive bg-white rounded shadow-sm">
                    <table class="table table-hover table-striped mb-0 align-middle">
                      <thead class="table-light">
                        <tr>
                          <th style="width: 85px;">Код POTA</th>
                          <th>Регион РФ</th>
                          <th class="text-center" style="width: 95px;">В POTA</th>
                          <th class="text-center" style="width: 95px;">В ООПТ</th>
                          <th style="width: 175px;">Покрытие POTA (Зрелость)</th>
                          <th class="text-center" style="width: 90px;">Активировано</th>
                          <th style="width: 140px;">Активность парков</th>
                          <th class="text-center" style="width: 85px;">Выездов</th>
                          <th class="text-center" style="width: 95px;">QSO</th>
                          <th class="text-end" style="width: 105px;">Действие</th>
                        </tr>
                      </thead>
                      <tbody id="regions-table-body">
                        <tr><td colspan="10" class="text-center text-muted py-4">Загрузка данных по регионам...</td></tr>
                      </tbody>
                    </table>
                  </div>
                </div>
`;
    case 'links':
      return `
                <div class="tab-pane fade" id="list-links" role="tabpanel" aria-labelledby="list-links-list">
                  <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-link-45deg text-success"></i> Ссылки парков POTA → rupota.ru</h3>
                      <div class="text-muted small">
                        Массовая замена поля <code>website</code> у парков POTA на страницы нашего портала <code>https://rupota.ru/park/&lt;REF&gt;</code>.
                        Работает через CSV из El Jefe — без прямого доступа к API POTA.
                      </div>
                    </div>
                    <div class="d-flex flex-wrap gap-2">
                      <a href="/api/admin/pota-bulk/names-report?scope=problems" class="btn btn-sm btn-warning" title="Короткий CSV только с парками, где имя в POTA не совпадает с ООПТ">
                        <i class="bi bi-file-earmark-arrow-down"></i> Скачать расхождения по именам (CSV)
                      </a>
                      <a href="https://pota.app/el-jefe/park-management/bulk" target="_blank" rel="noopener" class="btn btn-sm btn-outline-success">
                        <i class="bi bi-box-arrow-up-right"></i> Открыть Park Bulk Management в El Jefe
                      </a>
                    </div>
                  </div>

                  <div class="alert alert-info border-info border-opacity-25 py-2 px-3 small mb-3">
                    <strong>Порядок работы:</strong>
                    1. В El Jefe откройте <strong>Park Bulk Management → Download CSV</strong> и скачайте свежий список парков.
                    2. Загрузите этот CSV сюда и нажмите <strong>«Проверить CSV»</strong>.
                    3. Скачайте CSV для одного тестового региона, загрузите его в El Jefe и проверьте результат.
                    4. После проверки скачайте CSV для всех оставшихся RU-парков и загрузите его в El Jefe.
                    <br><strong>Лимит El Jefe — не более 1000 парков в одном CSV.</strong> Если строк больше, чекер автоматически разобьёт выгрузку на файлы до 1000 парков и упакует их в ZIP-архив.
                  </div>

                  <!-- Step 1: upload El Jefe CSV -->
                  <div class="card border-0 shadow-sm mb-3">
                    <div class="card-header bg-light fw-bold py-2">
                      <span class="badge bg-primary me-2">Шаг 1</span> Загрузить текущий CSV из El Jefe
                    </div>
                    <div class="card-body">
                      <div class="row g-2 align-items-end">
                        <div class="col-md-6">
                          <label class="form-label small fw-bold mb-1" for="pota-bulk-file">Файл CSV (UTF-8)</label>
                          <input type="file" class="form-control form-control-sm" id="pota-bulk-file" accept=".csv,text/csv">
                          <div class="form-text small">Файл, скачанный кнопкой <strong>Download CSV</strong> в El Jefe (не изменённый вручную).</div>
                        </div>
                        <div class="col-md-3">
                          <button type="button" class="btn btn-primary w-100" id="btn-pota-bulk-analyze" disabled>
                            <i class="bi bi-search"></i> Проверить CSV
                          </button>
                        </div>
                        <div class="col-md-3">
                          <div id="pota-bulk-status" class="small text-muted">Файл ещё не выбран.</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div id="pota-bulk-summary" class="d-none">
                    <!-- Summary statistics -->
                    <div class="row g-2 mb-3" id="pota-bulk-stats"></div>

                    <div class="card border-0 shadow-sm mb-3">
                      <div class="card-header bg-light fw-bold py-2 d-flex justify-content-between align-items-center flex-wrap gap-2">
                        <span><span class="badge bg-success me-2">Шаг 2</span> Подготовить CSV для загрузки в El Jefe</span>
                        <div class="form-check mb-0">
                          <input class="form-check-input" type="checkbox" id="pota-bulk-rename">
                          <label class="form-check-label small" for="pota-bulk-rename" title="Использовать русские названия из реестра ООПТ для сопоставленных парков">
                            Русифицировать названия <span class="text-muted">(по реестру ООПТ, по согласованию с Ману)</span>
                          </label>
                        </div>
                      </div>
                      <div class="card-body">
                        <div class="row g-3">
                          <!-- Test region -->
                          <div class="col-lg-6">
                            <div class="border rounded-3 p-3 h-100 bg-light bg-opacity-50">
                              <div class="fw-bold mb-1"><i class="bi bi-pin-map text-primary"></i> Тестовый регион</div>
                              <div class="text-muted small mb-2">Сначала меняем ссылки в одном регионе и проверяем результат на pota.app.</div>
                              <label class="form-label small fw-bold mb-1" for="pota-bulk-region">Выберите регион</label>
                              <select class="form-select form-select-sm mb-2" id="pota-bulk-region" disabled>
                                <option value="">Сначала загрузите и проверьте CSV</option>
                              </select>
                              <button type="button" class="btn btn-warning w-100" id="btn-pota-bulk-generate-region" disabled>
                                <i class="bi bi-download"></i> Подготовить CSV для тестового региона
                              </button>
                            </div>
                          </div>

                          <!-- All RU parks -->
                          <div class="col-lg-6">
                            <div class="border rounded-3 p-3 h-100 bg-light bg-opacity-50">
                              <div class="fw-bold mb-1"><i class="bi bi-globe2 text-success"></i> Все RU-парки</div>
                              <div class="text-muted small mb-2">
                                Все российские парки из файла, у которых <code>website</code> ещё не ведёт на <code>rupota.ru/park/&lt;REF&gt;</code>.
                                Уже обновлённые строки автоматически пропускаются. Если парков больше 1000, файлы автоматически разобьются на части по 1000 и скачаются одним ZIP-архивом.
                              </div>
                              <div class="mb-2 small" id="pota-bulk-all-info">—</div>
                              <button type="button" class="btn btn-success w-100" id="btn-pota-bulk-generate-all" disabled>
                                <i class="bi bi-download"></i> Подготовить CSV для всех RU-парков
                              </button>
                            </div>
                          </div>
                        </div>

                        <div id="pota-bulk-result" class="alert alert-success py-2 px-3 small mt-3 mb-0 d-none"></div>
                      </div>
                    </div>

                    <!-- Preview of rows to change -->
                    <div class="card border-0 shadow-sm">
                      <div class="card-header bg-light fw-bold py-2">
                        Предпросмотр изменений <span class="text-muted fw-normal small" id="pota-bulk-preview-count"></span>
                      </div>
                      <div class="card-body p-0">
                        <div class="table-responsive" style="max-height: 420px; overflow: auto;">
                          <table class="table table-sm table-bordered align-middle mb-0">
                            <thead class="table-light">
                              <tr>
                                <th style="width: 110px;">Референция</th>
                                <th>Название</th>
                                <th>Текущий website</th>
                                <th>Новый website</th>
                              </tr>
                            </thead>
                            <tbody id="pota-bulk-preview">
                              <tr><td colspan="4" class="text-center text-muted small py-3">Загрузите CSV для предпросмотра</td></tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- POTA names reconciliation -->
                  <div class="card border-0 shadow-sm mt-4" id="pota-names-card">
                    <div class="card-header bg-primary-subtle fw-bold py-2">
                      <i class="bi bi-card-text"></i> Имена парков POTA — сверка с ООПТ
                    </div>
                    <div class="card-body">
                      <div class="row g-3">
                        <div class="col-lg-6">
                          <div class="border rounded-3 p-3 h-100 bg-light bg-opacity-50">
                            <div class="fw-bold mb-1">Только расхождения <span class="badge bg-warning text-dark">короткий файл</span></div>
                            <div class="text-muted small mb-2">
                              Только парки, где название в POTA не совпадает с ООПТ. Простые колонки: референция, регион, «что сделать», «сейчас в POTA», «предлагаем по ООПТ», статус.
                            </div>
                            <a href="/api/admin/pota-bulk/names-report?scope=problems" class="btn btn-warning w-100">
                              <i class="bi bi-download"></i> Скачать расхождения (CSV)
                            </a>
                          </div>
                        </div>
                        <div class="col-lg-6">
                          <div class="border rounded-3 p-3 h-100 bg-light bg-opacity-50">
                            <div class="fw-bold mb-1">Полная сверка</div>
                            <div class="text-muted small mb-2">
                              Все RU-парки POTA и сопоставление с реестром ООПТ, включая строки <code>ok</code> — для детального разбора в Excel/Google Sheets.
                            </div>
                            <a href="/api/admin/pota-bulk/names-report" class="btn btn-outline-primary w-100">
                              <i class="bi bi-download"></i> Скачать полную сверку (CSV)
                            </a>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- POTA coordinates correction tool -->
                  <div class="card border-0 shadow-sm mt-4" id="pota-coords-card">
                    <div class="card-header bg-warning-subtle fw-bold py-2">
                      <i class="bi bi-geo-alt"></i> Исправление координат POTA по границам ООПТ (El Jefe CSV)
                    </div>
                    <div class="card-body">
                      <div class="text-muted small mb-3">
                        Для быстрого теста: загрузите свежий CSV из El Jefe → «Проверить координаты» → оставьте порог по умолчанию (от 200 м) → «Подготовить CSV координат» → загрузите полученный CSV в El Jefe.<br>
                        Сверяет координаты парков из CSV с официальными полигонами ООПТ. Где точка POTA вне границ — подставляет проверенную точку внутри границ
                        (координаты нашей базы ООПТ, а если она вне полигона — гарантированную внутреннюю точку полигона, 4 знака после запятой)
                        и готовит CSV для загрузки в El Jefe (≤1000 парков на файл, при нескольких файлах — ZIP).
                      </div>
                      <div class="row g-2 align-items-end mb-3">
                        <div class="col-md-5">
                          <label class="form-label small fw-bold mb-1" for="pota-coords-file">1. CSV из El Jefe</label>
                          <input type="file" class="form-control form-control-sm" id="pota-coords-file" accept=".csv,text/csv">
                        </div>
                        <div class="col-md-3">
                          <button type="button" class="btn btn-primary w-100" id="btn-pota-coords-analyze" disabled>
                            <i class="bi bi-search"></i> Проверить координаты
                          </button>
                        </div>
                        <div class="col-md-4">
                          <div id="pota-coords-status" class="small text-muted">Файл ещё не выбран.</div>
                        </div>
                      </div>

                      <div id="pota-coords-summary" class="d-none">
                        <div class="row g-2 mb-3" id="pota-coords-stats"></div>

                        <div class="row g-2 align-items-end mb-3">
                          <div class="col-md-5">
                            <label class="form-label small fw-bold mb-1" for="pota-coords-threshold">2. Какие расхождения исправлять</label>
                            <select class="form-select form-select-sm" id="pota-coords-threshold">
                              <option value="0.2" selected>Все вне границ от 200 м (рекомендуется)</option>
                              <option value="1">Грубые расхождения от 1 км</option>
                              <option value="5">Только очень грубые от 5 км</option>
                              <option value="0">Все вне границ, включая погрешность &lt;200 м</option>
                            </select>
                          </div>
                          <div class="col-md-3">
                            <button type="button" class="btn btn-warning w-100" id="btn-pota-coords-generate">
                              <i class="bi bi-download"></i> Подготовить CSV координат
                            </button>
                          </div>
                          <div class="col-md-4">
                            <div class="small text-muted" id="pota-coords-threshold-info">Выберите порог и скачайте CSV</div>
                          </div>
                        </div>

                        <div id="pota-coords-result" class="alert alert-success py-2 px-3 small d-none"></div>

                        <div class="table-responsive" style="max-height: 360px; overflow: auto;">
                          <table class="table table-sm table-bordered align-middle mb-0">
                            <thead class="table-light">
                              <tr>
                                <th style="width: 110px;">Референция</th>
                                <th>Парк</th>
                                <th>Точка POTA</th>
                                <th>Новая точка (внутри ООПТ)</th>
                                <th style="width: 90px;">Расхожд.</th>
                              </tr>
                            </thead>
                            <tbody id="pota-coords-preview">
                              <tr><td colspan="5" class="text-center text-muted small py-3">Загрузите CSV и нажмите «Проверить координаты»</td></tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
`;
    case 'services':
      return `
                <div class="tab-pane fade" id="list-services" role="tabpanel" aria-labelledby="list-services-list">
                  <div class="d-flex flex-wrap justify-content-between align-items-center mb-3">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-activity text-primary"></i> Доступность внешних сервисов</h3>
                      <p class="text-muted small mb-0">Мониторинг доступности и времени отклика внешних реестров ООПТ, API кластера POTA и картографических серверов</p>
                    </div>
                    <div class="d-flex align-items-center gap-2 mt-2 mt-sm-0">
                      <span class="text-muted small" id="services-last-check-text">—</span>
                      <button type="button" class="btn btn-sm btn-primary" id="btn-refresh-services" onclick="checkAllServicesUI(true)">
                        <i class="bi bi-arrow-repeat"></i> Проверить все сервисы
                      </button>
                    </div>
                  </div>

                  <div id="services-summary-alert" class="alert alert-light border shadow-sm py-2.5 px-3 mb-3 d-flex align-items-center justify-content-between">
                    <div class="d-flex align-items-center gap-2">
                      <span class="spinner-border spinner-border-sm text-primary" id="services-spinner" role="status"></span>
                      <span id="services-summary-text" class="fw-semibold">Загрузка статуса сервисов...</span>
                    </div>
                    <span class="badge bg-secondary font-monospace" id="services-summary-pill">Проверка...</span>
                  </div>

                  <!-- Local Data Autonomy Shield -->
                  <div class="card border-0 shadow-sm mb-3" style="background: linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, rgba(59, 130, 246, 0.05) 100%); border: 1.5px solid rgba(16, 185, 129, 0.3) !important; border-radius: 14px;">
                    <div class="card-body p-3">
                      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                        <div class="d-flex align-items-center gap-2">
                          <div class="bg-success text-white rounded-circle d-flex align-items-center justify-content-center shadow-xs" style="width: 32px; height: 32px;">
                            <i class="bi bi-shield-fill-check fs-6"></i>
                          </div>
                          <div>
                            <h6 class="mb-0 fw-bold text-dark">Автономность локальной базы (Local Data Shield)</h6>
                            <small class="text-muted">Интерактивная карта и бот работают на 100% автономно из локальной базы SQLite</small>
                          </div>
                        </div>
                        <span class="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-2.5 py-1.5 fw-semibold font-monospace">
                          <i class="bi bi-check2-all me-1"></i> 100% АВТОНОМИЯ
                        </span>
                      </div>
                      
                      <div class="row g-2 text-center pt-2 border-top border-secondary border-opacity-10">
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">Реестр ООПТ РФ</div>
                            <div class="fw-bold text-success fs-5 my-0.5" id="autonomy-oopt-count">${autonomyStats.totalOopt.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-success bg-opacity-10 text-success px-1.5 py-0.5" style="font-size: 10px;">100% в базе</span></div>
                          </div>
                        </div>
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">Векторные границы</div>
                            <div class="fw-bold text-success fs-5 my-0.5" id="autonomy-boundaries-count">${autonomyStats.potaBoundaries.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-success bg-opacity-10 text-success px-1.5 py-0.5" style="font-size: 10px;">${autonomyStats.boundariesPercent}% от POTA</span></div>
                          </div>
                        </div>
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">GPS-координаты</div>
                            <div class="fw-bold text-primary fs-5 my-0.5" id="autonomy-coords-count">${autonomyStats.withCoords.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-primary bg-opacity-10 text-primary px-1.5 py-0.5" style="font-size: 10px;">${autonomyStats.coordsPercent}% центроидов</span></div>
                          </div>
                        </div>
                        <div class="col-sm-3 col-6">
                          <div class="p-2 rounded bg-white shadow-xs border border-secondary border-opacity-10 h-100 d-flex flex-column justify-content-between">
                            <div class="text-secondary small" style="font-size: 11px;">Привязка к POTA</div>
                            <div class="fw-bold text-dark fs-5 my-0.5" id="autonomy-pota-count">${autonomyStats.potaParks.toLocaleString('ru-RU')}</div>
                            <div><span class="badge bg-dark bg-opacity-10 text-dark px-1.5 py-0.5" style="font-size: 10px;">Связано с парками</span></div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="row g-3" id="services-cards-grid">
                    <div class="col-12 text-center py-5 text-muted">
                      <div class="spinner-border text-primary mb-2" role="status"></div>
                      <div>Опрос внешних сервисов...</div>
                    </div>
                  </div>
                </div>
`;
    default:
      return null;
  }
}
