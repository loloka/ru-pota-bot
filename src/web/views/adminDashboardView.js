import { WELCOME_PINNED_POST } from '../../bot/texts/welcomePost.js';
import { safeJsonForScript } from '../../services/webAuthService.js';

export function renderAdminDashboardHtml({
  pending = [],
  approved = [],
  rejected = [],
  latestSpots = [],
  dbMuted = [],
  envMuted = [],
  latestBlocked = [],
  archivedBlocked = [],
  totalBlocked = 0,
  unreadBlockedCount = 0,
  bannedCount = 0,
  kickedCount = 0,
  warnedCount = 0,
  auditStats = { wikipedia: 10, empty: 16, insecure_http: 36 },
  allDonations = [],
  pendingDonationsCount = 0,
  approvedDonationsCount = 0,
  totalDonationsSum = 0,
  appVersion = '1.18.6',
} = {}) {
    const escapeHtmlServer = (str) => {
      if (!str) return '';
      return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    };

    const generateUserRow = (u) => {
      const isWeb = u.telegram_id < 0 || u.auth_type === 'web';
      const authBadge = isWeb 
        ? '<span class="badge bg-info text-dark ms-1" style="font-size: 0.75rem;"><i class="bi bi-globe"></i> Web</span>'
        : '<span class="badge bg-primary ms-1" style="font-size: 0.75rem;"><i class="bi bi-telegram"></i> TG</span>';
      const qrzLink = u.callsign 
        ? `<a href="https://www.qrz.ru/db/${encodeURIComponent(u.callsign)}" target="_blank" rel="noopener noreferrer" class="badge bg-light text-secondary border text-decoration-none ms-1" title="Проверить позывной в базе QRZ.ru" style="font-size: 0.7rem;"><i class="bi bi-box-arrow-up-right"></i> qrz.ru</a>`
        : '';
      const emailDisplay = u.email ? `<div class="small text-muted"><i class="bi bi-envelope"></i> ${escapeHtmlServer(u.email)}</div>` : '';

      let tgText = '';
      if (u.first_name || u.last_name || u.username) {
        const parts = [];
        if (u.first_name || u.last_name) {
          parts.push(escapeHtmlServer(`${u.first_name || ''} ${u.last_name || ''}`.trim()));
        }
        if (u.username) {
          parts.push(`@${escapeHtmlServer(u.username)}`);
        }
        tgText = parts.join(' • ');
      }

      const avatarSrc = u.avatar_url 
        ? escapeHtmlServer(u.avatar_url) 
        : `https://ui-avatars.com/api/?name=${escapeHtmlServer(u.callsign)}&background=random`;

      return `
      <tr id="user-row-${u.telegram_id}">
        <td>
          <div class="d-flex align-items-center">
            <img src="${avatarSrc}" id="avatar-${u.telegram_id}" class="rounded-circle me-3" width="45" height="45" alt="Avatar">
            <div>
              <div class="d-flex align-items-center">
                <strong>${escapeHtmlServer(u.callsign)}</strong>
                ${authBadge}
                ${qrzLink}
              </div>
              ${emailDisplay}
              <div class="small text-muted" id="user-info-${u.telegram_id}">
                ${isWeb 
                  ? '<span class="text-muted">Веб-пользователь (Email)</span>' 
                  : (tgText ? tgText : '<span class="spinner-border spinner-border-sm text-secondary me-1" role="status" aria-hidden="true" style="width: 10px; height: 10px;"></span>⟳ Загрузка...')}
              </div>
            </div>
          </div>
        </td>
        <td><code>${u.telegram_id}</code></td>
        <td><span class="badge ${u.status === 'approved' ? 'bg-success' : u.status === 'pending' ? 'bg-warning text-dark' : 'bg-danger'}">${u.status.toUpperCase()}</span></td>
        <td>${new Date(u.created_at).toLocaleString('ru-RU')}</td>
        <td>
          ${u.status !== 'approved' ? `<button type="button" class="btn btn-sm btn-success approve-user-btn" data-id="${u.telegram_id}">Одобрить</button>` : ''}
          ${u.status !== 'rejected' ? `<button type="button" class="btn btn-sm btn-danger reject-user-btn" data-id="${u.telegram_id}">Отклонить</button>` : ''}
          <button type="button" class="btn btn-sm btn-secondary delete-user-btn" data-id="${u.telegram_id}">Удалить</button>
        </td>
      </tr>
      `;
    };

    const generateSpotRow = (s) => {
      const deleteBtn = `<button type="button" class="btn btn-sm btn-outline-danger delete-spot-btn" data-id="${s.id}" data-source="${escapeHtmlServer(s.source || '')}" data-msg="${s.msg_id || ''}" title="Удалить спот из БД (и канала)">Удалить</button>`;
      const muteBtn = `<button type="button" class="btn btn-sm btn-outline-warning mute-spot-call-btn me-1" data-callsign="${escapeHtmlServer(s.callsign)}" title="Внести позывной в исключения вещания (бан)">В бан</button>`;
      
      let sourceBadge = escapeHtmlServer(s.source || '');
      if (s.source?.includes('tma') && !s.source?.includes('guest')) {
        sourceBadge = `<span class="badge bg-primary">📱 ${escapeHtmlServer(s.source)}</span>`;
      } else if (s.source?.includes('guest')) {
        sourceBadge = `<span class="badge bg-info text-dark">🌐 ${escapeHtmlServer(s.source)}</span>`;
      } else if (s.source === 'bot') {
        sourceBadge = '<span class="badge bg-secondary">🤖 Бот</span>';
      } else if (s.source === 'cluster') {
        sourceBadge = '<span class="badge bg-dark">📡 Кластер</span>';
      } else if (s.source === 'cluster_muted') {
        sourceBadge = '<span class="badge bg-secondary text-light">🔇 cluster (muted)</span>';
      } else if (s.source === 'local') {
        sourceBadge = '<span class="badge bg-primary">📱 TMA</span>';
      }

      const ipDisplay = s.ip_address 
        ? `<span class="badge bg-light text-secondary font-monospace border">${escapeHtmlServer(s.ip_address)}</span>` 
        : '<span class="text-muted small">—</span>';

      return `
      <tr id="spot-row-${s.id}">
        <td><strong>${escapeHtmlServer(s.callsign)}</strong></td>
        <td><a href="https://next.pota.app/park/${escapeHtmlServer(s.reference)}" target="_blank">${escapeHtmlServer(s.reference)}</a></td>
        <td>${escapeHtmlServer(s.frequency || '')} ${escapeHtmlServer(s.mode || '')}</td>
        <td>${sourceBadge}</td>
        <td>${ipDisplay}</td>
        <td>${new Date(s.created_at).toLocaleString('ru-RU')}</td>
        <td class="text-nowrap">${muteBtn}${deleteBtn}</td>
      </tr>
      `;
    };

    const generateBlockedRow = (b) => {
      const name = [b.first_name, b.last_name].filter(Boolean).join(' ') || 'Без имени';
      const userDisplay = b.username ? `@${b.username}` : name;
      const actionBadge = b.action === 'banned' 
        ? '<span class="badge bg-danger">Забанен</span>' 
        : b.action === 'kicked' 
        ? '<span class="badge bg-warning text-dark">Кикнут</span>' 
        : b.action === 'unbanned'
        ? '<span class="badge bg-success">Разблокирован</span>'
        : '<span class="badge bg-info text-dark">Предупрежден</span>';
      
      const reasonLabels = {
        'profile_face_control': 'Face-контроль (Профиль)',
        'captcha_timeout': 'Таймаут капчи (120с)',
        'newbie_link': 'Карантин ссылок новичка',
        'scam_words': 'Фильтр скам-текста'
      };
      const reasonText = reasonLabels[b.reason] || b.reason;

      const actionBtn = b.action === 'banned'
        ? `<button type="button" class="btn btn-sm btn-outline-success unban-user-btn" data-id="${b.id}" data-tgid="${b.telegram_id}" data-user="${escapeHtmlServer(userDisplay)}" title="Разблокировать в Telegram"><i class="bi bi-unlock"></i> Разблокировать</button>`
        : `<button type="button" class="btn btn-sm btn-outline-danger ban-user-btn" data-id="${b.id}" data-tgid="${b.telegram_id}" data-user="${escapeHtmlServer(userDisplay)}" title="Забанить в Telegram"><i class="bi bi-slash-circle"></i> Забанить</button>`;

      const isReadChecked = b.is_read ? 'checked' : '';
      const rowClass = b.is_read ? 'table-light text-muted opacity-75' : '';

      return `
        <tr id="blocked-row-${b.id}" class="${rowClass}">
          <td class="text-center">
            <input type="checkbox" class="form-check-input toggle-read-cb" data-id="${b.id}" ${isReadChecked} title="${b.is_read ? 'Прочитано' : 'Отметить как прочитанное'}">
          </td>
          <td>
            <strong>${escapeHtmlServer(userDisplay)}</strong>
            <div class="small text-muted">${escapeHtmlServer(name)}</div>
          </td>
          <td><code>${b.telegram_id}</code></td>
          <td><span class="badge bg-secondary">${reasonText}</span></td>
          <td><small class="text-break">${escapeHtmlServer(b.details || '')}</small></td>
          <td id="action-badge-${b.id}">${actionBadge}</td>
          <td>${new Date(b.created_at).toLocaleString('ru-RU')}</td>
          <td class="text-center" id="action-cell-${b.id}">${actionBtn}</td>
        </tr>
      `;
    };

    const generateArchivedRow = (b) => {
      const name = [b.first_name, b.last_name].filter(Boolean).join(' ') || 'Без имени';
      const userDisplay = b.username ? `@${b.username}` : name;
      const actionBadge = b.action === 'banned' 
        ? '<span class="badge bg-danger">Забанен</span>' 
        : b.action === 'kicked' 
        ? '<span class="badge bg-warning text-dark">Кикнут</span>' 
        : b.action === 'unbanned'
        ? '<span class="badge bg-success">Разблокирован</span>'
        : '<span class="badge bg-info text-dark">Предупрежден</span>';
      
      const reasonLabels = {
        'profile_face_control': 'Face-контроль (Профиль)',
        'captcha_timeout': 'Таймаут капчи (120с)',
        'newbie_link': 'Карантин ссылок новичка',
        'scam_words': 'Фильтр скам-текста'
      };
      const reasonText = reasonLabels[b.reason] || b.reason;

      return `
        <tr class="text-muted">
          <td>
            <strong>${escapeHtmlServer(userDisplay)}</strong>
            <div class="small text-muted">${escapeHtmlServer(name)}</div>
          </td>
          <td><code>${b.telegram_id}</code></td>
          <td><span class="badge bg-secondary">${reasonText}</span></td>
          <td><small class="text-break">${escapeHtmlServer(b.details || '')}</small></td>
          <td>${actionBadge}</td>
          <td class="small">${new Date(b.created_at).toLocaleString('ru-RU')}</td>
        </tr>
      `;
    };

    const generateDonationRow = (d) => {
      const statusBadge = d.status === 'approved'
        ? '<span class="badge bg-success">Одобрено</span>'
        : (d.status === 'rejected'
           ? '<span class="badge bg-secondary">Отклонено</span>'
           : '<span class="badge bg-warning text-dark">На модерации</span>');

      let roleBadge = '<span class="badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-2 py-1"><i class="bi bi-broadcast-pin"></i> Активатор</span>';
      if (d.role === 'hunter') {
        roleBadge = '<span class="badge bg-info bg-opacity-10 text-info border border-info border-opacity-25 px-2 py-1"><i class="bi bi-headphones"></i> Охотник</span>';
      } else if (d.role === 'friend') {
        roleBadge = '<span class="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 px-2 py-1"><i class="bi bi-heart"></i> Друг</span>';
      }

      const nameDisplay = escapeHtmlServer(d.name || d.callsign || 'Аноним');
      const anonBadge = d.is_anonymous ? '<span class="badge bg-light text-muted border ms-1" title="Анонимный показ на стене">Аноним</span>' : '';
      const tierDisplay = d.tier_title ? `<div class="small text-muted"><i class="bi bi-tag-fill me-1"></i>${escapeHtmlServer(d.tier_title)}</div>` : '';
      const amountDisplay = d.amount > 0 ? `<strong class="text-success">${d.amount.toLocaleString('ru-RU')} ₽</strong>` : '<span class="text-muted">—</span>';
      const messageDisplay = d.message ? `<em>«${escapeHtmlServer(d.message)}»</em>` : '<span class="text-muted small">Без текста</span>';
      const dateDisplay = new Date(d.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

      return `
        <tr id="donation-row-${d.id}" class="${d.status === 'pending' ? 'table-warning bg-opacity-10' : ''}">
          <td class="font-monospace text-muted">#${d.id}</td>
          <td>
            <div class="fw-bold">${nameDisplay} ${anonBadge}</div>
            ${d.callsign ? `<div class="font-monospace small text-primary">${escapeHtmlServer(d.callsign)}</div>` : ''}
          </td>
          <td>${roleBadge}</td>
          <td>
            ${amountDisplay}
            ${tierDisplay}
          </td>
          <td style="max-width: 260px; word-break: break-word;">${messageDisplay}</td>
          <td id="donation-status-${d.id}">${statusBadge}</td>
          <td class="small text-muted">${dateDisplay}</td>
          <td>
            <div class="btn-group btn-group-sm" role="group">
              <button type="button" class="btn btn-outline-success" onclick="approveDonation(${d.id})" title="Одобрить и показать на стене">
                <i class="bi bi-check-lg"></i>
              </button>
              <button type="button" class="btn btn-outline-warning" onclick="rejectDonation(${d.id})" title="Отклонить">
                <i class="bi bi-x-lg"></i>
              </button>
              <button type="button" class="btn btn-outline-danger" onclick="deleteDonation(${d.id})" title="Удалить">
                <i class="bi bi-trash"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    };

  const adminConfigJson = safeJsonForScript({
    defaultPinnedTemplate: WELCOME_PINNED_POST,
    version: appVersion,
  });

  return `
      <!DOCTYPE html>
      <html lang="ru">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>RU-POTA Web Admin 2.0</title>
        <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet">
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.10.5/font/bootstrap-icons.css">
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
        <script src="https://cdn.jsdelivr.net/npm/sweetalert2@11"></script>
        <link rel="stylesheet" href="/static/admin.css?v=${encodeURIComponent(appVersion)}">
      </head>
      <body>
        <nav class="navbar navbar-expand-lg navbar-dark bg-dark">
          <div class="container-fluid">
            <a class="navbar-brand" href="/admin">🌲 RU-POTA Admin</a>
            <div class="d-flex align-items-center gap-2">
              <a href="/" target="_blank" class="btn btn-outline-success btn-sm"><i class="bi bi-map"></i> Публичная карта</a>
              <a href="https://pota.r9o.ru/app/" target="_blank" class="btn btn-outline-info btn-sm"><i class="bi bi-phone"></i> Mini App</a>
              <a href="/logout" class="btn btn-outline-light btn-sm">Выйти</a>
            </div>
          </div>
        </nav>
        
        <div class="container-fluid mt-4">
          <div class="row">
            <div class="col-md-3 col-lg-2">
              <div class="list-group" id="list-tab" role="tablist">
                <a class="list-group-item list-group-item-action active" id="list-users-list" data-bs-toggle="list" href="#list-users" role="tab" aria-controls="list-users"><i class="bi bi-people"></i> Пользователи</a>
                <a class="list-group-item list-group-item-action" id="list-spots-list" data-bs-toggle="list" href="#list-spots" role="tab" aria-controls="list-spots"><i class="bi bi-broadcast"></i> Споты</a>
                <a class="list-group-item list-group-item-action" id="list-shield-list" data-bs-toggle="list" href="#list-shield" role="tab" aria-controls="list-shield"><i class="bi bi-shield-lock"></i> RU-POTA Shield <span class="badge bg-danger rounded-pill ms-1 ${unreadBlockedCount > 0 ? '' : 'd-none'}" id="shield-unread-badge">${unreadBlockedCount}</span></a>
                <a class="list-group-item list-group-item-action" id="list-broadcast-list" data-bs-toggle="list" href="#list-broadcast" role="tab" aria-controls="list-broadcast"><i class="bi bi-megaphone"></i> Рассылка</a>
                <a class="list-group-item list-group-item-action" id="list-welcome-list" data-bs-toggle="list" href="#list-welcome" role="tab" aria-controls="list-welcome"><i class="bi bi-pin-angle"></i> Закрепленный пост</a>
                <a class="list-group-item list-group-item-action" id="list-oopt-list" data-bs-toggle="list" href="#list-oopt" role="tab" aria-controls="list-oopt"><i class="bi bi-tree"></i> Реестр ООПТ РФ</a>
                <a class="list-group-item list-group-item-action" id="list-map-oopt-list" data-bs-toggle="list" href="#list-map-oopt" role="tab" aria-controls="list-map-oopt"><i class="bi bi-map"></i> Карта ООПТ / POTA <span class="badge bg-success rounded-pill ms-1" id="nav-map-oopt-count">...</span></a>
                <a class="list-group-item list-group-item-action" id="list-park-community-list" data-bs-toggle="list" href="#list-park-community" role="tab" aria-controls="list-park-community"><i class="bi bi-chat-square-text"></i> Народная база <span class="badge bg-warning text-dark rounded-pill ms-1 d-none" id="park-community-pending-badge">0</span></a>
                <a class="list-group-item list-group-item-action" id="list-regions-list" data-bs-toggle="list" href="#list-regions" role="tab" aria-controls="list-regions"><i class="bi bi-geo-alt"></i> Регионы POTA</a>
                <a class="list-group-item list-group-item-action" id="list-links-list" data-bs-toggle="list" href="#list-links" role="tab" aria-controls="list-links"><i class="bi bi-link-45deg"></i> Аудит ссылок POTA <span class="badge bg-warning text-dark rounded-pill ms-1" id="links-wiki-badge" title="Википедия: ${auditStats.wikipedia}">${auditStats.wikipedia}</span> <span class="badge bg-danger rounded-pill ms-1" id="links-empty-badge" title="Без ссылок (Алярма): ${auditStats.empty}">${auditStats.empty}</span></a>
                <a class="list-group-item list-group-item-action" id="list-services-list" data-bs-toggle="list" href="#list-services" role="tab" aria-controls="list-services"><i class="bi bi-activity"></i> Доступность сервисов <span class="badge bg-success rounded-pill ms-1" id="services-summary-badge">...</span></a>
                <a class="list-group-item list-group-item-action" id="list-donations-list" data-bs-toggle="list" href="#list-donations" role="tab" aria-controls="list-donations"><i class="bi bi-heart-fill text-danger"></i> Донаты и Стена <span class="badge bg-warning text-dark rounded-pill ms-1 ${pendingDonationsCount > 0 ? '' : 'd-none'}" id="donations-pending-badge">${pendingDonationsCount}</span></a>
                <a class="list-group-item list-group-item-action" id="list-console-list" data-bs-toggle="list" href="#list-console" role="tab" aria-controls="list-console"><i class="bi bi-terminal"></i> Live Консоль</a>
              </div>
            </div>
            
            <div class="col-md-9 col-lg-10">
              <div class="tab-content" id="nav-tabContent">
                
                <!-- Tab: Users -->
                <div class="tab-pane fade show active" id="list-users" role="tabpanel" aria-labelledby="list-users-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <h3>Управление пользователями</h3>
                  </div>
                  
                  <h4>Заявки на модерацию (${pending.length})</h4>
                  <div class="table-responsive mb-4">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light"><tr><th>Позывной</th><th>TG ID</th><th>Статус</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody>${pending.length > 0 ? pending.map(generateUserRow).join('') : '<tr><td colspan="5" class="text-center text-muted">Нет новых заявок</td></tr>'}</tbody>
                    </table>
                  </div>

                  <h4>Активные пользователи (${approved.length})</h4>
                  <div class="table-responsive mb-4">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light"><tr><th>Позывной</th><th>TG ID</th><th>Статус</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody>${approved.length > 0 ? approved.map(generateUserRow).join('') : '<tr><td colspan="5" class="text-center text-muted">Пусто</td></tr>'}</tbody>
                    </table>
                  </div>

                  <h4>Отклоненные (${rejected.length})</h4>
                  <div class="table-responsive">
                    <table class="table table-bordered table-hover align-middle text-muted">
                      <thead class="table-light"><tr><th>Позывной</th><th>TG ID</th><th>Статус</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody>${rejected.map(generateUserRow).join('')}</tbody>
                    </table>
                  </div>
                </div>

                <!-- Tab: Spots -->
                <div class="tab-pane fade" id="list-spots" role="tabpanel" aria-labelledby="list-spots-list">
                  <div class="card shadow-sm border-0 mb-4 bg-light">
                    <div class="card-body">
                      <div class="d-flex justify-content-between align-items-center mb-2">
                        <h4 class="card-title mb-0">🔇 Исключения из трансляции (подавление спама экспедиций)</h4>
                        <span class="badge bg-secondary">Канал & Группа</span>
                      </div>
                      <p class="text-muted small mb-3">
                        Споты указанных позывных <b>не публикуются</b> в Telegram-канал и группу обсуждения (защита от спама экспедиций, работающих одновременно на множестве диапазонов). При этом споты остаются доступны в <b>Mini App</b>, в команде <b>«Кто в эфире» (/onair)</b> и отправляются персональным подписчикам через <b>/sub</b>.
                      </p>

                      <!-- Форма добавления позывного в базу данных -->
                      <form method="POST" action="/admin/muted-callsigns/add" class="row g-2 align-items-center mb-3">
                        <div class="col-sm-4">
                          <input type="text" name="callsign" class="form-control form-control-sm text-uppercase fw-bold font-monospace" placeholder="Позывной (напр. RI1FJZ)" required>
                        </div>
                        <div class="col-sm-5">
                          <input type="text" name="reason" class="form-control form-control-sm" placeholder="Примечание (напр. Экспедиция ЗФИ, FT8 спам)">
                        </div>
                        <div class="col-sm-3">
                          <button type="submit" class="btn btn-sm btn-dark w-100"><i class="bi bi-plus-circle"></i> Добавить позывной</button>
                        </div>
                      </form>

                      <!-- Таблица активных исключений -->
                      <div class="table-responsive">
                        <table class="table table-sm table-bordered bg-white mb-0 align-middle">
                          <thead class="table-light"><tr><th>Позывной</th><th>Источник</th><th>Примечание</th><th>Дата добавления</th><th style="width: 100px;">Действие</th></tr></thead>
                          <tbody>
                            ${envMuted.map(call => `
                              <tr>
                                <td><strong class="font-monospace text-primary">${escapeHtmlServer(call)}</strong></td>
                                <td><span class="badge bg-info text-dark">⚙️ Конфиг .env</span></td>
                                <td class="text-muted small">Указано в переменной IGNORED_BROADCAST_CALLSIGNS</td>
                                <td class="text-muted small">—</td>
                                <td><span class="text-muted small fst-italic">Через .env</span></td>
                              </tr>
                            `).join('')}
                            ${dbMuted.map(m => `
                              <tr>
                                <td><strong class="font-monospace text-danger">${escapeHtmlServer(m.callsign)}</strong></td>
                                <td><span class="badge bg-success">💾 База данных</span></td>
                                <td class="small">${escapeHtmlServer(m.reason || 'Без описания')}</td>
                                <td class="text-muted small">${new Date(m.created_at).toLocaleString('ru-RU')}</td>
                                <td>
                                  <form method="POST" action="/admin/muted-callsigns/delete" onsubmit="return confirm('Удалить ${escapeHtmlServer(m.callsign)} из списка исключений?');" style="margin: 0;">
                                    <input type="hidden" name="id" value="${m.id}">
                                    <button type="submit" class="btn btn-sm btn-outline-danger py-0 px-2">Удалить</button>
                                  </form>
                                </td>
                              </tr>
                            `).join('')}
                            ${(envMuted.length === 0 && dbMuted.length === 0) ? '<tr><td colspan="5" class="text-center text-muted">Список пуст (все станции транслируются в канал)</td></tr>' : ''}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <h3 class="mb-0">Последние 100 спотов в БД</h3>
                    <button type="button" class="btn btn-sm btn-outline-danger" id="btn-clear-all-spots">
                      <i class="bi bi-trash3"></i> Очистить все споты из БД
                    </button>
                  </div>
                  <div class="table-responsive">
                    <table class="table table-striped table-hover align-middle" style="overflow: hidden;">
                      <thead class="table-light"><tr><th>Позывной</th><th>Парк</th><th>Частота/Модуляция</th><th>Источник</th><th>IP адрес</th><th>Дата</th><th>Действия</th></tr></thead>
                      <tbody id="spots-tbody">
                        ${latestSpots.length > 0 ? latestSpots.map(generateSpotRow).join('') : '<tr><td colspan="7" class="text-center">Спотов пока нет</td></tr>'}
                      </tbody>
                    </table>
                  </div>
                </div>

                <!-- Tab: RU-POTA Shield -->
                <div class="tab-pane fade" id="list-shield" role="tabpanel" aria-labelledby="list-shield-list">
                  <div class="d-flex justify-content-between align-items-center mb-3">
                    <h3>🛡️ RU-POTA Shield (Антиспам-мониторинг)</h3>
                  </div>

                  <div class="row g-3 mb-4">
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-primary bg-opacity-10 text-primary p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-shield-shaded fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${totalBlocked}</div>
                            <div class="small text-muted">Всего инцидентов</div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-danger bg-opacity-10 text-danger p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-slash-circle fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${bannedCount}</div>
                            <div class="small text-muted">Заблокировано (Бан)</div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-warning bg-opacity-10 text-warning p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-clock-history fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${kickedCount}</div>
                            <div class="small text-muted">Кик по капче (Таймаут)</div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-6 col-xl-3">
                      <div class="card shadow-sm border-0 bg-info bg-opacity-10 text-info p-3">
                        <div class="d-flex align-items-center">
                          <i class="bi bi-link-45deg fs-1 me-3"></i>
                          <div>
                            <div class="fs-4 fw-bold">${warnedCount}</div>
                            <div class="small text-muted">Карантин ссылок</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                    <h4 class="mb-0">Журнал активных инцидентов (${latestBlocked.length})</h4>
                    <div class="d-flex gap-2">
                      <button type="button" class="btn btn-sm btn-outline-primary" id="mark-all-read-btn">
                        <i class="bi bi-check2-all"></i> Прочитать все
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-warning" id="btn-archive-all-shield">
                        <i class="bi bi-archive"></i> В архив всё
                      </button>
                      <button type="button" class="btn btn-sm btn-outline-danger" id="btn-clear-all-shield">
                        <i class="bi bi-trash3"></i> Очистить журнал
                      </button>
                    </div>
                  </div>
                  <div class="table-responsive">
                    <table class="table table-bordered table-hover align-middle">
                      <thead class="table-light">
                        <tr>
                          <th style="width: 40px;" class="text-center" title="Прочитано / Не прочитано"><i class="bi bi-check2-square"></i></th>
                          <th>Пользователь</th>
                          <th>Telegram ID</th>
                          <th>Причина</th>
                          <th>Детали / Текст</th>
                          <th>Действие</th>
                          <th>Дата</th>
                          <th class="text-center" style="width: 150px;">Управление</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${latestBlocked.length > 0 ? latestBlocked.map(generateBlockedRow).join('') : '<tr><td colspan="8" class="text-center text-muted">Активных инцидентов нет. Все чисто! 🌲</td></tr>'}
                      </tbody>
                    </table>
                  </div>

                  <!-- Shield Archive Section (max 20 records) -->
                  <div class="card mt-4 border-0 shadow-sm bg-light">
                    <div class="card-header bg-secondary bg-opacity-10 d-flex justify-content-between align-items-center">
                      <h5 class="mb-0 fs-6 text-muted">
                        <i class="bi bi-archive-fill me-1"></i> Архив инцидентов (${archivedBlocked.length} из макс. 20)
                      </h5>
                      <span class="badge bg-secondary">Хранение до 20 записей</span>
                    </div>
                    <div class="card-body p-0">
                      <div class="table-responsive">
                        <table class="table table-sm table-hover align-middle mb-0">
                          <thead class="table-light text-muted small">
                            <tr>
                              <th>Пользователь</th>
                              <th>Telegram ID</th>
                              <th>Причина</th>
                              <th>Детали</th>
                              <th>Действие</th>
                              <th>Дата</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${archivedBlocked.length > 0 ? archivedBlocked.map(generateArchivedRow).join('') : '<tr><td colspan="6" class="text-center text-muted py-3">Архив пуст</td></tr>'}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Tab: Broadcast -->
                <div class="tab-pane fade" id="list-broadcast" role="tabpanel" aria-labelledby="list-broadcast-list">
                  <div class="card border-primary shadow-sm">
                    <div class="card-header bg-primary text-white">📢 Рассылка сообщения</div>
                    <div class="card-body">
                      <form method="POST" action="/broadcast">
                        <div class="mb-3">
                          <label class="form-label">Куда отправить:</label>
                          <select name="target" class="form-select">
                            <option value="group">Основная группа (MAIN_CHAT_ID)</option>
                            <option value="channel">Канал активности (ACTIVITY_CHANNEL_ID)</option>
                          </select>
                        </div>
                        <div class="mb-3">
                          <label class="form-label">Текст сообщения:</label>
                          <textarea name="message" class="form-control" rows="4" required></textarea>
                        </div>
                        <div class="form-check mb-3">
                          <input class="form-check-input" type="checkbox" name="pin" value="true" id="pinCheck">
                          <label class="form-check-label" for="pinCheck">📌 Закрепить сообщение</label>
                        </div>
                        <button type="submit" class="btn btn-primary"><i class="bi bi-send"></i> Отправить</button>
                      </form>
                    </div>
                  </div>
                </div>

                <!-- Tab: Welcome / Pinned Post -->
                <div class="tab-pane fade" id="list-welcome" role="tabpanel" aria-labelledby="list-welcome-list">
                  <div class="card border-info shadow-sm mb-4">
                    <div class="card-header bg-info text-dark d-flex justify-content-between align-items-center">
                      <span class="fw-bold"><i class="bi bi-pin-angle-fill"></i> Редактор закрепленного сообщения</span>
                      <span class="badge bg-dark text-white">Основная группа</span>
                    </div>
                    <div class="card-body">
                      <p class="text-muted small">
                        Здесь вы можете изменить текст главного приветственного или информационного сообщения, закрепленного ботом в основной группе.
                      </p>
                      <form id="edit-pinned-form">
                        <div class="row g-3 mb-3">
                          <div class="col-md-7">
                            <label class="form-label fw-semibold">ID чата (или ссылка вида https://t.me/c/...):</label>
                            <input type="text" class="form-control font-monospace" id="pinned-chat-id" value="${process.env.MAIN_CHAT_ID ? ('-100' + process.env.MAIN_CHAT_ID.toString().replace(/^-100/, '').replace(/^-/, '')) : '-1004485477242'}">
                          </div>
                          <div class="col-md-5">
                            <label class="form-label fw-semibold">ID сообщения (Message ID):</label>
                            <input type="number" class="form-control font-monospace" id="pinned-msg-id" value="474">
                          </div>
                        </div>
                        <div class="mb-3">
                          <div class="d-flex justify-content-between align-items-center mb-1">
                            <label class="form-label fw-semibold mb-0">Текст сообщения (поддерживается HTML):</label>
                            <button type="button" class="btn btn-sm btn-outline-secondary" id="btn-reset-template">
                              <i class="bi bi-arrow-counterclockwise"></i> Сбросить к шаблону
                            </button>
                          </div>
                          <textarea class="form-control font-monospace" id="pinned-text" rows="16" style="font-size: 13px;"></textarea>
                        </div>
                        <button type="submit" class="btn btn-primary" id="btn-save-pinned">
                          <i class="bi bi-cloud-check"></i> Сохранить и обновить в Telegram
                        </button>
                      </form>
                    </div>
                  </div>
                </div>


                  <div class="tab-pane fade" id="list-oopt" role="tabpanel" aria-labelledby="list-oopt-list" data-lazy-tab="oopt">
                    <div class="card border-0 shadow-sm">
                      <div class="card-body text-center py-5 text-muted">
                        <div class="spinner-border text-primary mb-2" role="status"></div>
                        <div>Загрузка раздела «Реестр ООПТ»...</div>
                      </div>
                    </div>
                  </div>

                  <div class="tab-pane fade" id="list-park-community" role="tabpanel" aria-labelledby="list-park-community-list" data-lazy-tab="park-community">
                    <div class="card border-0 shadow-sm">
                      <div class="card-body text-center py-5 text-muted">
                        <div class="spinner-border text-primary mb-2" role="status"></div>
                        <div>Загрузка раздела «Народная база парков»...</div>
                      </div>
                    </div>
                  </div>

                  <div class="tab-pane fade" id="list-map-oopt" role="tabpanel" aria-labelledby="list-map-oopt-list" data-lazy-tab="map-oopt">
                    <div class="card border-0 shadow-sm">
                      <div class="card-body text-center py-5 text-muted">
                        <div class="spinner-border text-primary mb-2" role="status"></div>
                        <div>Загрузка раздела «Карта покрытия ООПТ / POTA»...</div>
                      </div>
                    </div>
                  </div>

                  <div class="tab-pane fade" id="list-regions" role="tabpanel" aria-labelledby="list-regions-list" data-lazy-tab="regions">
                    <div class="card border-0 shadow-sm">
                      <div class="card-body text-center py-5 text-muted">
                        <div class="spinner-border text-primary mb-2" role="status"></div>
                        <div>Загрузка раздела «Регионы РФ»...</div>
                      </div>
                    </div>
                  </div>

                  <div class="tab-pane fade" id="list-links" role="tabpanel" aria-labelledby="list-links-list" data-lazy-tab="links">
                    <div class="card border-0 shadow-sm">
                      <div class="card-body text-center py-5 text-muted">
                        <div class="spinner-border text-primary mb-2" role="status"></div>
                        <div>Загрузка раздела «Аудит ссылок POTA»...</div>
                      </div>
                    </div>
                  </div>

                  <div class="tab-pane fade" id="list-services" role="tabpanel" aria-labelledby="list-services-list" data-lazy-tab="services">
                    <div class="card border-0 shadow-sm">
                      <div class="card-body text-center py-5 text-muted">
                        <div class="spinner-border text-primary mb-2" role="status"></div>
                        <div>Загрузка раздела «Статус сервисов»...</div>
                      </div>
                    </div>
                  </div>
                <!-- Tab: Console -->
                <div class="tab-pane fade" id="list-console" role="tabpanel" aria-labelledby="list-console-list">
                  <div class="d-flex justify-content-between align-items-center mb-2">
                    <h3>Live Консоль активности</h3>
                    <button class="btn btn-sm btn-outline-secondary" onclick="fetchLogs()">🔄 Обновить вручную</button>
                  </div>
                  <div id="log-container">Ожидание логов...</div>
                </div>
                <!-- Tab: Donations -->
                <div class="tab-pane fade" id="list-donations" role="tabpanel" aria-labelledby="list-donations-list">
                  <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
                    <div>
                      <h3 class="mb-1"><i class="bi bi-heart-fill text-danger"></i> Донаты и Стена признания</h3>
                      <div class="text-muted small">Модерация пожеланий и добровольных пожертвований со страницы <code>/donate</code></div>
                    </div>
                    <div class="d-flex align-items-center gap-2">
                      <a href="/donate" target="_blank" class="btn btn-sm btn-outline-primary">
                        <i class="bi bi-box-arrow-up-right"></i> Открыть /donate
                      </a>
                      <button type="button" class="btn btn-sm btn-outline-secondary" onclick="window.location.reload()">
                        <i class="bi bi-arrow-clockwise"></i> Обновить
                      </button>
                    </div>
                  </div>

                  <!-- KPI Stats row -->
                  <div class="row g-3 mb-4">
                    <div class="col-sm-4">
                      <div class="card border-warning border-opacity-50 shadow-sm h-100">
                        <div class="card-body py-3">
                          <div class="text-secondary small fw-semibold text-uppercase">Ожидают модерации</div>
                          <div class="fs-3 fw-bold text-warning" id="admin-donations-pending-count">${pendingDonationsCount}</div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-4">
                      <div class="card border-success border-opacity-50 shadow-sm h-100">
                        <div class="card-body py-3">
                          <div class="text-secondary small fw-semibold text-uppercase">Одобрено на Стене</div>
                          <div class="fs-3 fw-bold text-success" id="admin-donations-approved-count">${approvedDonationsCount}</div>
                        </div>
                      </div>
                    </div>
                    <div class="col-sm-4">
                      <div class="card border-info border-opacity-50 shadow-sm h-100">
                        <div class="card-body py-3">
                          <div class="text-secondary small fw-semibold text-uppercase">Сумма подтверждённых</div>
                          <div class="fs-3 fw-bold text-info">${totalDonationsSum.toLocaleString('ru-RU')} ₽</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Donations table -->
                  <div class="card shadow-sm border-0">
                    <div class="card-header bg-white py-3 border-bottom d-flex justify-content-between align-items-center">
                      <h5 class="mb-0 fw-bold">Все записи (${allDonations.length})</h5>
                    </div>
                    <div class="table-responsive">
                      <table class="table table-hover align-middle mb-0">
                        <thead class="table-light">
                          <tr>
                            <th style="width: 50px;">#</th>
                            <th>Имя / Позывной</th>
                            <th>Роль</th>
                            <th>Сумма & Вариант</th>
                            <th>Сообщение на стену</th>
                            <th>Статус</th>
                            <th>Дата</th>
                            <th style="width: 120px;">Действия</th>
                          </tr>
                        </thead>
                        <tbody id="donations-table-body">
                          ${allDonations.length > 0 ? allDonations.map(generateDonationRow).join('') : '<tr><td colspan="8" class="text-center py-4 text-muted">Записей пока нет</td></tr>'}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

              </div>
        </div>
        <div id="admin-modals-container"></div>

        <script>
          window.__ADMIN_CONFIG__ = ${adminConfigJson};
        </script>
        <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js"></script>
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <script src="/static/admin.js?v=${encodeURIComponent(appVersion)}"></script>
      </body>
      </html>
  `;
}
