# История изменений (Changelog)

> Более ранние версии (до `v1.16.x`) вынесены в архив: [CHANGELOG-old.md](./CHANGELOG-old.md).

## [1.18.32] - 2026-12-25 (Russian Park Names, Type Translation & RU-POTA Links in Spots)
### Улучшения
- **Отображение парков в спотах (`src/services/parkDisplayService.js`, `src/services/clusterWorker.js`, `src/bot/scenes/spotWizard.js`, `src/bot/scenes/editSpotWizard.js`, `src/web/tmaApi.js`, `src/bot/commands/rda.js`):**
  - Название парка в спотах и QRT-уведомлениях теперь берётся из русского реестра ООПТ (`oopt_registry.title`) и оформляется ссылкой на страницу парка на нашем портале: например, `RU-0017 — Красноярские Столбы` ведёт на `https://rupota.ru/park/RU-0017`.
  - Английские типы парков переводятся на русский: `National Park` → `Национальный парк`, `Natural Monument` → `Памятник природы`, `State Nature Preserve` → `Государственный природный заповедник` и т.д. Для связанных парков тип берётся из русской категории ООПТ.
  - Mini App/список спотов `/api/tma/spots` также отдаёт очищенное русское название парка, переведённый тип и ссылку на портал.
  - Добавлены тесты `test_park_display.js`.

## [1.18.31] - 2026-12-25 (Multi-RDA Choice for Manual `/rda` Forwarding)
### Улучшения
- **Выбор конкретного RDA для ручной команды `/rda` (`src/bot/commands/rda.js`, `src/bot/index.js`):**
  - Если споттер явно указал RDA в комментарии или через Mini App, авторетрансляция в RDA-информер продолжает работать без изменений.
  - При ручной отправке `/rda` без явного кода и наличии у парка нескольких районов RDA (например, `MA-01/MO-01`) бот показывает inline-кнопки с конкретными районами и их названиями. Отправка возможна только после выбора одного района (либо отмены); комбинированный код больше не уходит автоматически.
  - Для парков с единственным RDA поведение осталось прежним — спот сразу отправляется в RDA-информер.
  - Добавлена очистка устаревших сессий выбора (15 минут) и тесты `test_rda_selection.js`.

## [1.18.18] - 2026-12-21 (Fix Missing `path` Import in OOPT Matching)
### Исправления
- **Запись runtime-кэша парков в OOPT (`src/services/oopt/matching.js`):**
  - Добавлен отсутствовавший импорт `path from 'path'`, из-за которого `path.dirname(RUNTIME_PARKS_CACHE_PATH)` бросал `ReferenceError: path is not defined`, а `syncPotaParksWithApi()` не мог сохранить свежий `data/parks_cache.json` (ошибка тихо перехватывалась и писалась в лог как предупреждение). Проблема появилась при модуляризации `ooptService.js` в v1.18.4.

## [1.18.17] - 2026-12-21 (Spotter Callsign in Cluster Spot Messages)
### Исправления
- **Атрибуция споттера в сообщениях `POTA Cluster Spot` (`src/services/clusterWorker.js`):**
  - В пост канала, уведомления подписчикам, RDA-ретрансляцию и ленту уведомлений добавлено поле `spotter` из POTA API, если его ещё нет в комментарии. Для RBN-спотов (`RBN ... via W5ZN-#`) дублирования нет; для пользовательских спотов (pota.app, GridTracker, веб) выводится `[KE0RVP]`, а при пустом комментарии — отдельная строка `👤 Споттер: KE0RVP`.
  - Комментарии и позывной споттера экранируются для Telegram HTML.
- **Тесты (`test_shield.js`):** добавлены проверки форматирования комментария и споттера (RBN, GridTracker, пустой комментарий, экранирование HTML).

## [1.18.16] - 2026-12-10 (High-Contrast Boundary Palette & Cluster Segment Counter)
### Улучшения карты `/map` и страниц парков `/park/:ref`
- **Высококонтрастный основной цвет границ ООПТ (`src/web/public/public-map.js`, `src/web/views/parkPageView.js`):**
  - Основной (первый) цвет полигона выбранного парка изменён с зелёного на ярко-фиолетовый (`#a855f7`, `weight: 2.8`, `fillOpacity: 0.24`), чтобы контуры всех сегментов кластера не сливались с зелёными лесами подложки 2ГИС/OSM.
- **Счётчик сегментов кластера в попапе (`src/web/public/public-map.js`):**
  - Для многосегментных `MultiPolygon` в статусе границ теперь отображается цветной маркер и количество сегментов (например, `Официальные границы Минприроды (64 сегмента)`).

## [1.18.15] - 2026-12-10 (Guaranteed Interior OOPT Coordinates & Point-in-Polygon Reconcile)
### Улучшения геометрии и координат ООПТ (`src/services/oopt/boundaries.js`)
- **Проверка попадания точки строго внутрь полигона (`isPointInGeometry`):**
  - `reconcileOoptCoordinatesFromBoundaries()` теперь проверяет реальное попадание `oopt_registry.lat/lon` внутрь полигонов `oopt_boundaries` (с учётом дырок/вырезов), а не просто в общий `bbox`. Это исправляет кластерные ООПТ (например, `RU-3328`), у которых исходная точка лежала в пустом пространстве между сегментами.
- **Гарантированно внутренняя точка для нестандартных полигонов (`calculateGeometryCentroid`):**
  - Для `MultiPolygon` выбирается сегмент с наибольшей эффективной площадью (по формуле Гаусса за вычетом дырок), а не только по числу вершин.
  - Если площадной центроид выпадает за пределы контура (вогнутые/речные/подковообразные полигоны или кольца с вырезом), используется scanline-поиск самой широкой внутренней точки.
- **Тесты (`test_oopt_sync_and_boundaries.js`):** добавлены проверки U-образного полигона, кольца с дыркой и кластерного `MultiPolygon`.

## [1.18.14] - 2026-12-08 (My Park Notes Management, Strict Moderation & Moderator Callsign)
### Новые возможности и исправления
- **Раздел «Мои заметки о парках» в личном кабинете `/me` (`src/web/mePage.js`, `src/web/routes/publicHub.js`, `src/web/routes/parkPage.js`, `src/services/parkCommunityService.js`):**
  - Отображается список всех заметок пользователя со статусами (`Опубликована`, `На модерации`, `Отклонена`), ссылками на парки и структурированными полями (`Подъезд`, `Дорога`, `Связь`, `Стоянка`).
  - Добавлены API-эндпоинты `GET /api/me/park-notes`, `PATCH /api/me/park-notes/:id` и `DELETE /api/me/park-notes/:id` с проверкой авторства и повторной отправкой на модерацию после редактирования.
  - Добавлена модалка редактирования и кнопка удаления заметки прямо на странице `/me`.
- **Единая модерация и защита от повторного нажатия (`src/web/routes/parkPage.js`, `src/bot/index.js`, `src/web/routes/adminUsers.js`, `src/services/parkCommunityService.js`):**
  - Все новые заметки, правки заметок и фотографии всегда уходят в очередь `pending` (убран авто-апрув при активной админ-сессии в браузере).
  - В Telegram-кнопках модерации `park_note_*` / `park_photo_*` добавлена защита `onlyIfPending`: если заявка уже одобрена или отклонена (например, через веб-админку), статус не перезаписывается, а бот сообщает об этом и убирает кнопки.
  - В поле `moderated_by` теперь записывается реальный позывной/ник координатора (`resolveModeratorLabel`, например `R9OGL`) вместо безликого `ADMIN`.

## [1.18.13] - 2026-12-08 (Park Community Approval Gate, Callsign Prefix Avatars & Admin Archive)
### Безопасность, профиль и админ-панель
- **Ограничение «Народной базы» для неподтверждённых пользователей (`src/web/routes/parkPage.js`, `src/web/views/parkPageView.js`):**
  - `POST /api/parks/:key/notes` и `POST /api/parks/:key/photos` теперь требуют `status === 'approved'` (или прав администратора); для `pending`/`rejected` возвращается `403`.
  - На странице парка вместо форм добавления для `pending`/`rejected` отображается информационный баннер со ссылкой на `/me`.
- **Личный кабинет `/me` и префикс-аватарки (`src/web/mePage.js`, `src/web/portalChrome.js`):**
  - Заменены внешние Telegram-аватарки (которые часто не загружались) на стильные круглые бейджи с префиксом позывного (`getCallsignPrefix`, например `R9O` для `R9OGL`) в шапке портала и профиле `/me`.
  - Уточнён баннер ожидания подтверждения позывного на `/me` и добавлен баннер для отклонённых заявок.
- **Просмотр опубликованных и отклонённых записей в `/admin#list-park-community` (`src/services/parkCommunityService.js`, `src/web/routes/adminUsers.js`, `src/web/views/adminTabsView.js`, `src/web/public/admin-analytics.js`, `src/web/public/admin.css`):**
  - Добавлены фильтры **«На модерации» / «Опубликованные» / «Отклонённые»** со счётчиками и быстрым поиском по парку, позывному или тексту.
  - Карточки заметок теперь отображают структурированные поля (подъезд, дорога, связь, стоянка), название парка и контекстные действия (одобрить, скрыть, опубликовать, удалить).

## [1.18.12] - 2026-12-07 (Map Zoom Indicator & Crosshair-Locked QTH Bar)
### Улучшения публичной карты (`/map`)
- **Индикатор масштаба в блоке кнопок Zoom (`src/web/public/public-map.js`, `src/web/public/public-map.css`):**
  - В контрол `L.control.zoom` между `+` и `−` добавлен элемент `#map-zoom-indicator` (`z5` и т.д.) с защитой от пробрасывания кликов и обновлением на `zoom zoomend`.
- **Привязка плашки QTH/координат строго к перекрестию центра карты (`src/web/public/public-map.js`, `src/web/publicMap.js`):**
  - Удалён обработчик `mousemove` — плашка `#live-qth-bar` больше не прыгает при движении курсора и всегда показывает координаты и Maidenhead-локатор перекрестия (`move zoom moveend zoomend`).
  - `window.copyLiveQth()` вычисляет свежие QTH и координаты по `map.getCenter()`.
  - Из `#live-qth-bar` убран дублирующий `#live-qth-zoom`, добавлена иконка перекрестия `⌖` и уточнён `title`.

## [1.18.11] - 2026-12-05 (Live Spots Modal Fix, Auto-RDA Service & Admin `/rda` Command)
### Исправления и новые возможности
- **Исправлена модалка «Кто сейчас в эфире» на `/map` (`src/web/public/public-map.js`):**
  - Добавлена поддержка реальных полей ответа `/api/tma/spots` (`callsign`, `park`, `parkName`, `freq`, `freqKHz`, `mode`) с безопасным HTML-экранированием (`escapeHtml`).
  - Исправлен переход `_jumpToSpot`: перелёт карты к парку, открытие попапа и подгрузка границ ООПТ (`loadAndDrawBoundary`).
- **Автоопределение районов RDA с SQLite-кэшем (`src/services/rdaService.js`, `src/db/database.js`):**
  - Добавлена таблица кэша `park_rda_cache` (TTL 90 дней).
  - Реализовано определение RDA по координатам через локальную геометрию новых регионов (`NEW_REGIONS_BORDERS` / `NEW_RDA_DISTRICTS`) и пространственный WFS-запрос к R1CF GeoServer (`cite:RDA_2025X`).
- **Админ-команда `/rda` в Telegram-боте (`src/bot/index.js`, `src/services/clusterWorker.js`):**
  - Разовая отправка спота в `RDA_BROADCAST_CHAT_ID` (в reply на спот или по позывному из свежих спотов) с автоопределением RDA или ручным кодом (`/rda NS-03`) без записи в `rda_broadcast_spots` (`skipThrottle`, `skipDbSave`).
- **Отображение RDA в карточке парка на `/map` и странице `/park/:ref` (`/oopt/:nid`):**
  - `lookupParkDetails` возвращает поле `rda: { code, name }`, бейдж `🏷️ RDA` выводится в попапах карты и на страницах парков/ООПТ.

## [1.18.10] - 2026-12-05 (Admin JS Code-Splitting, Public Map Static Assets & CSRF Guard)
### Оптимизация `/admin` и `/map` + безопасность
- **Code-splitting клиентского JS админки и ленивый Leaflet:**
  - Монолитный `src/web/public/admin.js` (258 КБ) разделён на стартовый `admin-core.js` (~40 КБ) и лениво подгружаемые чанки `admin-oopt.js`, `admin-map.js`, `admin-analytics.js`.
  - `leaflet.css` / `leaflet.js` убраны из стартового HTML `/admin` и подгружаются по требованию (`ensureLeafletLoaded()`) только при открытии карты покрытия или координатного пикера.
- **Ускорение TTFB `GET /admin` и immutable-кэш статики:**
  - Синхронный `auditPotaLinks()` убран из SSR-рендера `/admin`; счётчики сайдбара отдаются через кэшируемый `GET /api/admin/summary` (TTL 60 сек) и подгружаются асинхронно.
  - Для `/static/*` с версионным `?v=` установлен заголовок `Cache-Control: public, max-age=31536000, immutable`.
- **Вынос статики публичной карты (`/map`):**
  - CSS и JS из `src/web/publicMap.js` (~112 КБ -> ~19 КБ) вынесены в кэшируемые `src/web/public/public-map.css` и `src/web/public/public-map.js`.
- **Безопасность и исправления:**
  - В `requireAuth` (`src/web/middleware/auth.js`) добавлена same-origin CSRF-проверка (`isSameOriginRequest`) для всех мутирующих запросов админки.
  - Исправлены редиректы после POST-форм (`/admin/muted-callsigns/*`, `/broadcast`) на `/admin#list-spots` и `/admin#list-broadcast`.
  - Обновлён `test_admin_html.js` (проверка `vm.Script` всех 5 статических JS-файлов, `immutable` заголовков, `/api/admin/summary`, ленивого Leaflet и CSRF 403).

## [1.18.9] - 2026-12-04 (Email Login First + Telegram Widget Fallback)
### Улучшения виджета авторизации (`src/web/portalChrome.js`)
- **Email-авторизация вынесена на первое место:** вкладка «Email» в `renderUnifiedAuthWidget` (`/me`, `/park/:ref`, `/oopt/:nid`) теперь идёт первой и активна по умолчанию.
- **Фоллбек и диагностика виджета Telegram:** добавлена нормализация имени бота (удаление ведущего `@` из `BOT_USERNAME`), индикатор загрузки кнопки Telegram и автоматический показ блока с переходом на вход по 6-значному коду из бота (`/login`) или открытием `@ru_pota_bot`, если `telegram.org` заблокирован провайдером или AdBlock.

## [1.18.8] - 2026-12-04 (Fix Park Auth State, Unified Hub Login & Mobile Map Popup UX)
### Исправления авторизации и интерфейса портала (`src/web/routes/parkPage.js`, `src/web/views/parkPageView.js`, `src/web/publicMap.js`, `src/web/hubPage.js`)
- **Исправлена передача авторизованного пользователя на `/park/:ref` и `/oopt/:nid`:**
  - В `parkPage.js` и `parkPageView.js` исправлено чтение полей `resolveWebRequestAuth(req)` (`viewer.isAuthed`, `viewer.user.id`, `viewer.user.callsign`, `viewer.user.telegram_id`), благодаря чему у авторизованного пользователя корректно скрывается кнопка «Войти» в шапке и открываются формы добавления заметок и фото в «Народной базе».
  - Добавлен понятный баннер для входа по паролю админки без привязанного профиля (`isAdminWithoutProfile`) со ссылкой на вход по позывному (`/me`).
- **Единый вход на главной `rupota.ru/` и карте `rupota.ru/map`:**
  - Кнопка «Войти» на главной странице (`hubPage.js`) переведена со старой заглушки `#loginModal` на единую страницу входа `/me?redirect=/`; на `/map` добавлен `?redirect=/map` и учёт `isAuthed` в мобильном меню.
- **Улучшения карточки парка на публичной карте (`publicMap.js`):**
  - Кнопка закрытия попапа `.leaflet-popup-close-button` сделана крупной (`28×28`) и заметной в красном стиле для удобного нажатия на смартфонах, с безопасным отступом от кнопки «Свернуть».
  - Кнопка **«🌲 Открыть страницу парка»** вынесена на главное место (полная ширина), а **«⚠️ Проблема»** перенесена в компактную сетку действий.

## [1.18.7] - 2026-12-04 (Modular Web Admin & Lazy-Loaded Tabs)
### Декомпозиция `src/web/admin.js` и оптимизация `/admin`
- **Модульная архитектура Express (`src/web/middleware/`, `src/web/routes/`):**
  - `src/web/middleware/auth.js` — `requireAuth` и `isAdminAuthenticated` (проверка cookie-сессий и `ADMIN_ID`).
  - `src/web/routes/auth.js` — `/login`, `/logout`, `/auth/telegram/callback`, `/auth/code-login`, `/auth/email/*`.
  - `src/web/routes/publicHub.js` — `/`, `/map`, `/spots`, `/schedule`, `/parks`, `/me`, `/chat`, `/donate`, `/api/donate/submit`, `/contacts`, `/api/map/new-rda`, `/guide*`, `/oopt`.
  - `src/web/routes/adminUsers.js` — модерация пользователей, донатов и «Народной базы парков» (`/api/admin/park-community/*`).
  - `src/web/routes/adminShield.js` — маршруты RU-POTA Shield (`/api/shield/*`).
  - `src/web/routes/adminOopt.js` — реестр ООПТ, парки POTA, границы, карта, статистика регионов, RAZA, аудит ссылок.
  - `src/web/routes/adminSystem.js` — `/admin`, `/api/admin/tab/:tabName`, `/api/logs`, споты, рассылка, закреплённый пост, здоровье сервисов.
- **Вынос статики и ленивая подгрузка вкладок `/admin`:**
  - HTML-шаблон дашборда и тяжёлые вкладки вынесены в `src/web/views/adminDashboardView.js` и `src/web/views/adminTabsView.js`.
  - CSS и JS админки вынесены в статические файлы `src/web/public/admin.css` и `src/web/public/admin.js` (раздаются по `/static/*` с cache-busting `?v=1.18.7`).
  - Тяжёлые вкладки (`oopt`, `park-community`, `map-oopt`, `regions`, `links`, `services`) подгружаются лениво по `fetch('/api/admin/tab/:tabName')` только при открытии вкладки.
- **Тесты (`test_admin_html.js`)**: добавлена проверка статических JS/CSS с `vm.Script`, всех 6 ленивых вкладок и защиты роутов.

## [1.18.6] - 2026-12-04 (Park Page Fixes & Admin Moderation UI)
- **Страницы парков (`/park/:ref` и `/oopt/:nid`)**: подключены Bootstrap 5.3.2 CSS/JS и Bootstrap Icons, карточки переведены на `.glass-card` и CSS-переменные `PORTAL_THEME_CSS` (поддержка тёмной темы и Outdoor Mode), отключён `attributionControl` на карте Leaflet, исправлен `renderUnifiedAuthWidget` и fallback `BOT_USERNAME`.
- **Данные и формы**: исправлены поля `adminNote.note`, `n.callsign`/`n.comment`/`access_info`/`road_info`/`comms_info`/`parking_info`, URL фото `/uploads/parks/:filename`, raw-бинарная загрузка фото, проверка `checkRateLimit(...).allowed`, а также отображение `oopt.sig_display`, документов (`category`, `number`, `date_accepted`) и ссылок первоисточников (NextGIS, POTA.app).
- **Админка (`/admin`)**: добавлена вкладка **Народная база** для модерации заметок и фотографий (Одобрить / Отклонить / Удалить).

## [1.18.5] - 2026-12-04 (Park Pages & Community Base)
- **Страницы парков (`/park/:ref` и `/oopt/:nid`)**: добавлен рендер паспорта парка и ООПТ РФ (`src/web/views/parkPageView.js`) с интерактивной картой Leaflet, режимами охраны, документами, первоисточниками, заметкой администратора и блоком «Народной базы» (заметки и фото).
- **Роутер и модерация**: добавлен Express-роутер `src/web/routes/parkPage.js`, API модерации в `src/web/admin.js`, callback-обработчики `park_note_*` / `park_photo_*` в `src/bot/index.js` и тест `test_park_page.js`.
- **Публичная карта (`/map`)**: добавлены кнопки «🌲 Открыть парк» в попапах и приведён зелёный стиль маркеров для несопоставленных парков POTA.

## [1.18.4] - 2026-12-04 (Modularize OOPT Service into src/services/oopt/)
### Рефакторинг архитектуры (`src/services/ooptService.js`, `src/services/oopt/*`)
- Монолит `src/services/ooptService.js` (~5 500 строк) разделён по зонам ответственности без нарушения обратной совместимости:
  - [`shared.js`](src/services/oopt/shared.js) — общие константы, HTTP-клиент (`карта.оцзк.рф`), кэш статистики, гео-хелперы, история изменений и региональные маппинги;
  - [`registry.js`](src/services/oopt/registry.js) — синхронизация реестра ООПТ, дифф-логирование, поиск, фильтры, региональная статистика и детальные карточки `getOoptDetails`;
  - [`matching.js`](src/services/oopt/matching.js) — синхронизация парков POTA, транслитерация/перевод названий, шаблоны R2BBX, сопоставление с ООПТ, диагностика, точки карты и RusOIR;
  - [`boundaries.js`](src/services/oopt/boundaries.js) — загрузка и пересбор границ GeoServer WFS (`oopt_boundaries`), выравнивание координат и пакетная выдача полигонов;
  - [`exports.js`](src/services/oopt/exports.js) — выгрузки CSV для El Jefe / непривязанных / заглушек ссылок и управление очередью заявок.
- `src/services/ooptService.js` сохранён как чистый barrel-фасад со всеми именованными и `default` экспортами.

## [1.18.3] - 2026-12-04 (Mini App Code Splitting via React.lazy)
### Оптимизация Telegram Mini App (`src/webapp/src/App.jsx`)
- **Ленивая загрузка вкладок и модальных окон (`React.lazy` + `Suspense`):**
  - Вкладки `ClusterTab`, `MapTab`, `OoptTab`, `SubscriptionsTab`, `ProfileTab` и глобальные модалки `OsmAndModal`, `TelegramAuthModal`, `WebAuthModal` переведены на динамический импорт.
  - Стартовый JS-бандл Mini App уменьшен почти в 3 раза (с `895.23 kB` / `240.02 kB` gzip до `303.64 kB` / `83.61 kB` gzip); Leaflet, границы регионов (`MapTab`, `364.42 kB`) и каталог ООПТ (`OoptTab`, `101.06 kB`) подгружаются только при открытии соответствующих разделов.

## [1.18.2] - 2026-12-04 (Auto-Sync OOPT Registry, Cached Docs/Regimes & Smart Boundary Re-Harvesting)
### Хранение, автообновление и отображение данных ООПТ (`src/db/database.js`, `src/services/ooptService.js`, `src/bot/index.js`, `src/web/admin.js`, `src/webapp/src/components/modals/OoptModal.jsx`)
- **Расширение схемы SQLite и безопасная автомиграция (`src/db/database.js`):**
  - В таблицу `oopt_registry` добавлены колонки `documents` (JSON), `regime_allowed`, `regime_forbidden` и `registry_hash`.
  - В таблицу `oopt_boundaries` добавлен флаг `needs_refresh` и индекс `idx_oopt_boundaries_refresh (needs_refresh, fetched_at)`, а также таблица `sync_metadata` для отслеживания времени последней синхронизации реестра.
- **Кэширование документов и режимов охраны (`getOoptDetails`, `OoptModal.jsx`):**
  - `getOoptDetails(nid)` сохраняет `documents`, `regime_allowed` и `regime_forbidden` с `карта.оцзк.рф` в SQLite и умеет дотягивать их для уже существующих записей с координатами, если они ещё не были закешированы (`documents IS NULL`), без перезаписи выверенных координат.
  - Во вкладке «Паспорт» карточки ООПТ (`OoptModal.jsx`) добавлено отображение разрешённой и запрещённой деятельности (`regime_allowed`, `regime_forbidden`).
- **Отслеживание изменений и плановая перекачка границ (`syncOoptRegistry`, `runBoundaryHarvesterStep`):**
  - `syncOoptRegistry()` до обновления сравнивает ключевые поля (`title`, `status`, `category`, `area`, `area_aquatory`, `area_protection_zone`, `ate`) и при изменении помечает соответствующую границу в `oopt_boundaries` (`needs_refresh = 1`).
  - Исправлен оффлайн-фоллбек в `syncOoptRegistry()`: используется безопасный `ON CONFLICT(nid) DO UPDATE` вместо `INSERT OR REPLACE`, чтобы не терять закешированные координаты, документы и привязки POTA.
  - В `src/bot/index.js` добавлена фоновая периодическая синхронизация `syncOoptRegistryIfStale(5)` (раз в 5 дней), а `runBoundaryHarvesterStep()` / `startBackgroundBoundaryHarvester()` теперь бережно обновляют не только недостающие границы, но и помеченные (`needs_refresh = 1`) и устаревшие (старше 45 дней) батчами с паузами.
- **Управление пересбором границ и история изменений в Web Admin 2.0 (`src/web/admin.js`, `src/db/database.js`):**
  - Добавлена таблица `oopt_change_log` для фиксации диффов по ключевым полям и обновлениям контура GeoJSON (`getOoptChangeHistory`).
  - В карточках парков/ООПТ на карте админки (`/admin#list-map-oopt`) при наличии изменений выводится сворачиваемый блок `📜 Изменения в реестре` с датой и старыми/новыми значениями.
  - Добавлены эндпоинты `GET /api/admin/oopt/boundaries/status` и `POST /api/admin/oopt/boundaries/harvest`, а также кнопка `Пересбор границ` с выбором режима (только недостающие/изменившиеся/устаревшие или принудительное обновление уже закешированных границ).

## [1.18.1] - 2026-12-01 (Hover Tooltips, Persistent Park Card, Boundary Coord Reconciliation & Live RAZA Feed)
### Улучшения публичной карты (`rupota.ru/map`, `src/web/publicMap.js`)
- **Тултипы при наведении (`.park-hover-tooltip`):** при наведении курсора на маркер парка или кандидата ООПТ всплывает компактная подсказка с референцией и названием объекта, исчезающая при уводе мыши.
- **Удобная работа с карточкой парка на телефоне и ПК:**
  - Отключено авто-закрытие попапа при клике/тапе мимо карточки (`closePopupOnClick: false`).
  - Убрана лишняя перерисовка всех маркеров на `moveend`/`zoomend` в режиме «Вся Россия» (перерисовка теперь срабатывает только при пересечении порога `zoom < 6`) — открытая или свёрнутая карточка больше не закрывается при перетаскивании карты.
- **Живые точки RAZA (`GET /api/map/raza`, `src/web/admin.js`, `src/web/publicMap.js`):**
  - Подключён прямой импорт 769 референций из `https://razaward.online/raza.csv` (декодирование `windows-1251`, кэш 1 час + резервный `data/raza_cache.json`).
  - При включении слоя `⚡ Зоны RAZA` на карту добавляются фиолетовые маркеры с тултипами и карточкой (QTH-квадрат, координаты, ссылка на `razaward.online`).

### Исправления базы ООПТ (`src/services/ooptService.js`)
- **Авто-выравнивание уплывших координат (`reconcileOoptCoordinatesFromBoundaries`):** после каждого `syncPotaMatches()` координаты в `oopt_registry`, вылетающие за пределы bounding box собственного GeoJSON-полигона в `oopt_boundaries`, автоматически восстанавливаются по валидным `minpriroda_lat/lon` (или центроиду крупнейшего контура). Исправлено 40 записей, включая `RU-10534`, `RU-3146` и `RU-0135`.

## [1.18.0] - 2026-11-30 (Map Upgrades: Client Maidenhead Grid, Multi-Cards, OSM Facilities, Park Stats, RDA & City Search)
### Улучшения публичной карты (`rupota.ru/map`, `src/web/publicMap.js`) и карты Telegram Mini App (`src/webapp/src/components/tabs/MapTab.jsx`)
- **Клиентская сетка Maidenhead (`src/webapp/src/services/maidenhead.js`, `src/web/publicMap.js`):**
  - Слой `QTH Локаторы (WW Grid)` переведён на локальную математическую отрисовку прямо в браузере (2/4/6 знаков в зависимости от зума) — работает на любом масштабе (`minZoom: 3`) и не зависит от внешнего GeoServer `map.r1cf.ru`.
  - Включены по умолчанию на публичной карте слои **RDA**, **RAZA** и **QTH (Maidenhead)**; выбранные слои и подложка карты сохраняются в `localStorage` (`rupota_public_layers`, `rupota_public_basemap`).
  - Добавлена живая плашка `Grid · Lat, Lon · Zoom`, обновляющаяся по курсору/центру карты и копирующаяся в буфер обмена по клику.
  - В поиск добавлен переход по 4- и 6-значным Maidenhead-локаторам (например, `KO85`, `KO85ss`) с подсветкой границ квадрата.
- **Фикс чёрных квадратов подложки 2ГИС (`src/web/publicMap.js`):**
  - Под слой `2ГИС` (`zIndex: 1`) добавлен фоновый слой `OpenStreetMap` (`zIndex: 0`), благодаря чему отсутствующие/прозрачные тайлы 2ГИС на границе и в новых регионах автоматически заполняются картой OSM.
- **Редизайн карточки парка и живая статистика из POTA API (`src/web/publicMap.js`, `src/web/tmaApi.js`):**
  - Крупный высококонтрастный бейдж референции (`14px`) и WW-локатора в шапке карточки; добавлена строка категории и значения из паспорта ООПТ (`Памятник природы`, `Государственный природный заповедник` и др.).
  - По событию `popupopen` (работает и при клике, и при переходе из поиска / «Рядом» / вкладок) подгружается 3-колоночный блок статистики (`/api/tma/lookup/park/:ref`): **Активаций**, **QSO** и **Лидер**.
  - Исправлен расчёт `activations` и `qsos` в `/api/tma/lookup/park/:ref`: при нулевых полях в основном ответе POTA API значения добираются из `leaderboard` и `recentActivations` (проверено на `RU-0065`).
- **Мульти-карточки (до 5 объектов одновременно):**
  - При выборе нового парка/зоны предыдущая карточка сохраняется в полосе вкладок-пилюль (`RU-0001 ×`, `RU-0073 ×`, `Все ✕`), а при 2+ открытых объектах показывается расстояние (км) и азимут (°) между ними.
- **Поиск по RDA, городам РФ и ближайшие парки (`src/web/tmaApi.js`, `src/web/publicMap.js`):**
  - Добавлен эндпоинт `GET /api/tma/rda/search` (новые регионы + 2661 район RDA через WFS R1CF `RDA_2025X`) с подсветкой границ района на карте и убран ранний `return`, блокировавший асинхронный поиск (исправлено для `NS-03` и др.).
  - Список городов `TOP_CITIES` расширен до 70+ городов РФ (включая Омск, Томск и др.) с приоритетом вверху подсказок, плюс добавлен фоллбек-геокодер `GET /api/tma/geocode` через OSM Nominatim.
  - В меню/панель карты добавлена кнопка `🧭 Рядом` (топ-6 ближайших парков POTA от центра карты) и в Mini App — панель `📡 Live-споты` с фильтром по моде.
- **Слой парковок и подъездов OSM (`🅿️`):**
  - На зуме 12+ подгружает через Overpass API парковки (`P`), шлагбаумы/болларды (`🚧`) и визит-центры (`i`) с кэшированием по `bbox`.
- **Репорты по паркам (`⚠️`):**
  - Добавлена понятная кнопка «Сообщить о проблеме с парком» с выбором причины, полем имени/позывного и полем обратной связи (`Email / @telegram`), отправляющая уведомление в `ADMIN_ID` (`POST /api/tma/parks/report`).
- **Наложение границ (2-fer / 3-fer), пакетный слой и мобильная доводка (`rupota.ru/map`, `src/web/publicMap.js`, `src/web/admin.js`, `src/services/ooptService.js`):**
  - Полигоны открытых во вкладках парков больше не стирают друг друга (до 5 разноцветных полупрозрачных контуров одновременно) и в бейдже расстояния явно указывается пара (`A → B: X км • Y°`).
  - Добавлен пакетный эндпоинт `GET /api/map/boundaries` (из 10 488 закэшированных полигонов в `oopt_boundaries`) и тумблер **«📐 Границы парков (зум 9+)»** в меню «Слои» (на выбранном регионе работает с зума 7+).
  - Компактная верхняя панель на 3 кнопки (`Слои`, `🧭 Рядом`, `📡 В эфире`) с независимым поповером `#layers-popover`, подложками Google Карта / Google Спутник, скрытием точек на обзорном зуме `< 6` (вся Россия), фильтром радиуса `20/50/100/200 км` в «Рядом» и живым GPS-трекером (`📍` через `watchPosition`).
  - В поиске карты добавлены все 84 региона РФ (включая Новосибирскую область и др.) и увеличен лимит результатов по референсам до 20.
- **Обновление главной и контактов (`src/web/hubPage.js`, `src/web/portalChrome.js`, `src/web/contactsPage.js`):**
  - На главной убраны неактивные карточки (`СКОРО` / `В РАЗРАБОТКЕ`), кнопка «Поддержать» перенесена в футер в стиле MorseWave, исправлен контраст подписей карточек, добавлены ссылки на **Discord** (`discord.gg/wEX2bd6Cw`), **`parksontheair.com`** и статус **Mapping representative** для `R2BBX` и `R9OGL`.
- **Оптимизация истории изменений:**
  - Архивные записи (до `v1.16.x`) вынесены в [`CHANGELOG-old.md`](./CHANGELOG-old.md).
- **Синхронизация версий:**
  - Версия повышена до `1.18.0` во всех обязательных файлах (`package.json`, `src/bot/index.js`, `src/api/potaApi.js`, `README.md`, `README.en.md`, `ROADMAP.md`, `CHANGELOG.md`).

## [1.17.2] - 2026-11-12 (Refine Hub Portal: Mobile Metrics Strip, Direct TMA Cluster, Clean Header & Login Modal)
### Улучшения портала-хаба и навигации (rupota.ru)
- **Адаптивная полоса метрик на главной (`src/web/hubPage.js`):**
  - Убран лишний элемент «ОНЛАЙН Кластер POTA» из шапки главной страницы.
  - Актуализировано точное число парков программы: **8 766 парков RU-POTA** (получаемых из runtime-кэша POTA API / словаря парков).
  - На смартфонах (< 640px) 3 ключевые метрики выстраиваются в аккуратный компактный 3-колоночный CSS Grid с вертикальным центрированием и деликатными разделителями.
- **Очистка навигации и шапки:**
  - Удалён бейдж `HUB` и дублирующие кнопки «Хаб» из шапок страниц карты, контактов, донатов и профиля (логотип `RU-POTA` уже ведёт на корень `/`).
  - Кнопка «Контакты» теперь доступна на всех экранах от мобильных до планшетов и десктопа.
  - Кнопка пожертвований приведена к единому стилю «Поддержать».
- **Сетка карточек хаба:**
  - Карточка «Споты онлайн» перенаправляет напрямую во вкладку кластера Telegram Mini App (`/app/?tab=cluster`) с WebSDR, фильтрами и звуковыми оповещениями.
  - Карточка «Реестр парков» переименована в «📋 Список парков» и переведена в безопасный режим «В разработке» (`pointer-events: none`).
  - Удалена избыточная карточка «Развитие и донаты» (функционал всегда доступен через кнопку «Поддержать» в шапке).
  - Карточка «Личный кабинет» и кнопка «Войти» открывают информационное модальное окно с сообщением о разработке веб-кабинета и быстрой ссылкой на Mini App.
  - Из футера удалена «Стена признания», добавлена прямая ссылка на полезную радиолюбительскую «Библиотеку R9O» (https://r9o.ru/library).
- **Синхронизация версий:**
  - Версия повышена до `1.17.2` во всех обязательных файлах (`package.json`, `src/bot/index.js`, `src/api/potaApi.js`, `README.md`, `README.en.md`, `ROADMAP.md`, `COMMANDS.md`, `CHANGELOG.md`).

## [1.17.1] - 2026-11-11 (Fix Mobile Map UX: Dual-Row Responsive Header, Region Selector & Live Search)
### Исправления мобильной версии карты (rupota.ru/map)
- **Двухстрочный адаптивный Header на смартфонах (`src/web/publicMap.js`):**
  - Устранена проблема съехавших кнопок в шапке на экранах шириной < 768px: на мобильных устройствах шапка трансформируется в двухстрочный аккуратный layout (94px) без переполнения.
  - **Верхняя строка:** Бренд `🌲 RU-POTA` + кнопка быстрого возврата в `[Хаб]` + компактная кнопка `[💛 Донат]` + аккуратное выпадающее мобильное меню `[⋮]`.
  - **Вторая строка (Поиск и Регион):** Возвращены селектор регионов `[🇷🇺 Вся Россия (обзор)]` (45% ширины) и поле поиска `[🔍 Парк, RDA, город...]` (55% ширины), которые ранее ошибочно скрывались классом `.hide-mobile`.
  - Выпадающие подсказки поиска (`#search-suggestions`) на смартфонах разворачиваются во всю ширину экрана под строкой ввода (`position: fixed`).
- **Мобильное меню `⋮` (More Dropdown):**
  - Второстепенные ссылки (`Гайд`, `Mini App`, `Контакты`, `Чат`, `Кабинет/Админка`) сгруппированы в стильное выпадающее меню на экранах < 768px, благодаря чему кнопки больше не ломают строчку.
- **Адаптация плавающих чипов и легенды:**
  - На экранах < 576px сокращены длинные заголовки чипов (`⭐ POTA (...)`, `🌲 ООПТ (...)`) с добавлением горизонтальной прокрутки, исключающей наезд на зум-контролы карты.
  - Добавлены слушатели событий `resize` и `orientationchange` с вызовом `map.invalidateSize()`.
- **Синхронизация версий:**
  - Версия повышена до `1.17.1` во всех обязательных файлах (`package.json`, `src/bot/index.js`, `src/api/potaApi.js`, `README.md`, `README.en.md`, `CHANGELOG.md`).

## [1.17.0] - 2026-11-11 (RU-POTA Hub Portal Architecture & Clean First-Level Routes)
### Архитектурное обновление веб-портала (rupota.ru)
- **Модульный веб-портал Хаб RU-POTA (`src/web/hubPage.js`):**
  - Главная страница `rupota.ru/` перестроена из отдельной карты в современный информационный портал-хаб.
  - Адаптивная плиточная сетка (Mobile-First Dashboard Grid: 1 колонка на смартфонах с крупными тач-зонами 48-56px, 2-4 колонки на планшетах и ПК).
  - Специфический переключатель контраста «Режим яркого солнца» (Outdoor Sunlight High-Contrast Mode) для работы в полевых условиях.
  - Полоса оперативных метрик кластера в реальном времени (1 490 парков RU-POTA, 11 348 ООПТ в реестре, статус кластера и субъекты РФ).
  - 8 модульных карточек разделов (`/map`, `/spots`, `/schedule`, `/parks`, `/guide`, `/chat`, `/donate`, `/me`).
- **Чистый роут карты `/map` и обратная совместимость (`src/web/admin.js`):**
  - Интерактивная карта перенесена с корня `/` на `/map` с 302-редиректом для старых параметров (`ref`, `lat`, `lng`, `lon`, `zoom`, `oopt`).
- **Правило готовности разделов (Правило 2/3, `src/web/placeholderPage.js`):**
  - Разделы `< 65%` (`/spots`, `/schedule`, `/parks`) снабжены страницами-заглушками.
- **Безопасная авторизация через Telegram & Скрытая админка (`src/web/mePage.js`):**
  - Telegram Login Widget (`/auth/telegram/callback`), вход по 6-значному коду (`/login`), скрытие ссылки на админку для не-админов.
- **Разделение субъектов РФ по зонам (`src/web/publicMap.js`, `src/services/ooptService.js`):**
  - Регионы Урала, Сибири и ДВ (`R9`, `R0`) корректно распределяются в блок `🌏 Азиатская Россия`.
