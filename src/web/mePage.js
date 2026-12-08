/**
 * RU-POTA User Profile & Auth Page (/me)
 * Supports unified auth via Telegram Login Widget, 6-digit Bot Code, and Email + Callsign.
 */

import {
  PORTAL_THEME_CSS,
  getCallsignPrefix,
  renderPortalHeader,
  renderPortalFooter,
  renderOutdoorModeScript,
  renderUnifiedAuthWidget,
} from './portalChrome.js';
import { escapeHtml, safeJsonForScript, sanitizeRedirectPath } from '../services/webAuthService.js';

export function renderMeHtml(options = {}) {
  const {
    user = null,
    isAuthed = false,
    isAdmin = false,
    myNotes = [],
    botUsername = process.env.BOT_USERNAME || 'ru_pota_bot',
    errorMessage = '',
    successMessage = '',
    redirectPath = '/me',
  } = options;

  const userCallsign = escapeHtml(user?.callsign || '');
  const avatarPrefix = escapeHtml(getCallsignPrefix(user));
  const displayName = escapeHtml(user?.callsign || user?.first_name || 'Оператор');
  const status = user?.status || 'guest';
  const tgId = user?.telegram_id || user?.id || '';
  const userEmail = escapeHtml(user?.email || '');
  const isWebOnly = Number(tgId) < 0 || user?.auth_type === 'web';
  const safeRedirect = sanitizeRedirectPath(redirectPath, '/me');

  const safeError = escapeHtml(errorMessage);
  const safeSuccess = escapeHtml(successMessage);

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0">
  <title>Личный кабинет | RU-POTA Хаб</title>
  <meta name="description" content="Личный кабинет участника программы RU-POTA (Parks on the Air Russia).">
  <link rel="icon" type="image/svg+xml" href="/app/favicon.svg">

  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.css">

  <style>
    ${PORTAL_THEME_CSS}

    .avatar-wrapper {
      width: 88px;
      height: 88px;
      border-radius: 50%;
      border: 3px solid var(--pota-green);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, rgba(16, 185, 129, 0.22), rgba(59, 130, 246, 0.2));
      color: #34d399;
      overflow: hidden;
      box-shadow: 0 0 22px rgba(16, 185, 129, 0.25);
      user-select: none;
    }
    .avatar-prefix {
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 1.75rem;
      font-weight: 800;
      letter-spacing: 0.5px;
      line-height: 1;
    }
    body.outdoor-mode .avatar-wrapper {
      background: linear-gradient(135deg, rgba(16, 185, 129, 0.14), rgba(59, 130, 246, 0.12));
      color: #047857;
    }
    .callsign-badge {
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 2rem;
      font-weight: 800;
      letter-spacing: 1px;
      color: var(--text-main);
    }
    .nav-tabs .nav-link {
      color: var(--text-muted);
      border: none;
      border-bottom: 2px solid transparent;
      padding: 12px 18px;
      font-weight: 600;
    }
    .nav-tabs .nav-link.active {
      color: var(--pota-green);
      background: transparent;
      border-bottom: 2px solid var(--pota-green);
    }
    .btn-touch {
      min-height: 48px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-weight: 600;
      border-radius: 12px;
      padding: 0 20px;
      gap: 8px;
    }
    .my-note-card {
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid rgba(255, 255, 255, 0.09);
      border-radius: 14px;
      padding: 14px 16px;
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }
    .my-note-card:hover {
      border-color: rgba(16, 185, 129, 0.35);
      background: rgba(255, 255, 255, 0.045);
    }
    .my-note-chip {
      font-size: 11.5px;
      padding: 2px 8px;
      border-radius: 6px;
      background: rgba(148, 163, 184, 0.12);
      border: 1px solid rgba(148, 163, 184, 0.22);
      color: var(--text-main);
    }
    .my-note-body {
      font-size: 0.92rem;
      line-height: 1.5;
      color: var(--text-main);
      background: rgba(0, 0, 0, 0.2);
      border-radius: 10px;
      padding: 10px 12px;
      word-break: break-word;
    }
    body.outdoor-mode .my-note-card {
      background: #f8fafc !important;
      border-color: #cbd5e1 !important;
    }
    body.outdoor-mode .my-note-chip {
      background: #ffffff;
      border-color: #cbd5e1;
      color: #0f172a;
    }
    body.outdoor-mode .my-note-body {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      color: #0f172a;
    }
  </style>
</head>
<body>
  <div class="ambient-glow"></div>

  ${renderPortalHeader({ user, isAuthed, isAdmin, activePage: 'me', loginHref: '/me' })}

  <main class="container my-auto py-5 position-relative" style="z-index: 1; max-width: 820px;">
    ${safeError ? `
      <div class="alert alert-danger alert-dismissible fade show rounded-3 mb-4" role="alert">
        <i class="bi bi-exclamation-triangle-fill me-2"></i> ${safeError}
        <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
      </div>
    ` : ''}

    ${safeSuccess ? `
      <div class="alert alert-success alert-dismissible fade show rounded-3 mb-4" role="alert">
        <i class="bi bi-check-circle-fill me-2"></i> ${safeSuccess}
        <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
      </div>
    ` : ''}

    ${isAuthed ? `
      <div class="glass-card p-4 p-md-5 mb-4">
        <div class="d-flex flex-column flex-sm-row align-items-center gap-4 text-center text-sm-start pb-4 border-bottom border-secondary border-opacity-25">
          <div class="avatar-wrapper flex-shrink-0" title="${userCallsign || displayName}">
            <span class="avatar-prefix" aria-hidden="true">${avatarPrefix}</span>
          </div>
          <div class="flex-grow-1">
            <div class="d-flex flex-wrap align-items-center justify-content-center justify-content-sm-start gap-2 mb-1">
              <span class="callsign-badge">${userCallsign || displayName}</span>
              ${status === 'approved' ? `
                <span class="badge bg-success bg-opacity-75 text-white px-2 py-1 rounded-pill small">
                  <i class="bi bi-check2-circle me-1"></i> Одобрен
                </span>
              ` : status === 'pending' ? `
                <span class="badge bg-warning text-dark px-2 py-1 rounded-pill small">
                  <i class="bi bi-hourglass-split me-1"></i> На модерации
                </span>
              ` : status === 'rejected' ? `
                <span class="badge bg-danger px-2 py-1 rounded-pill small">
                  <i class="bi bi-x-circle me-1"></i> Отклонён
                </span>
              ` : `
                <span class="badge bg-secondary px-2 py-1 rounded-pill small">
                  Гость
                </span>
              `}
            </div>

            <div class="text-secondary small">
              ${user?.first_name ? `<span>${escapeHtml(user.first_name)} ${escapeHtml(user.last_name || '')}</span> • ` : ''}
              ${user?.username ? `<span class="text-info">@${escapeHtml(user.username)}</span> • ` : ''}
              ${userEmail ? `<span><i class="bi bi-envelope me-1"></i>${userEmail}</span> • ` : ''}
              <span>${isWebOnly ? 'Web ID' : 'Telegram ID'}: <code>${escapeHtml(tgId)}</code></span>
            </div>
          </div>

          <div class="flex-shrink-0">
            <a href="/logout" class="btn btn-outline-danger btn-sm rounded-pill px-3 py-1.5" title="Завершить сеанс">
              <i class="bi bi-box-arrow-right me-1"></i> Выйти
            </a>
          </div>
        </div>

        ${status === 'pending' ? `
          <div class="alert alert-warning mt-4 mb-0 small d-flex align-items-start gap-2">
            <i class="bi bi-hourglass-split fs-5 flex-shrink-0 mt-1"></i>
            <div>
              <div class="fw-bold mb-1">Позывной ${userCallsign || displayName} ожидает подтверждения</div>
              <div>Координатор проверит вашу регистрацию в ближайшее время. После одобрения откроется отправка спотов, а также добавление заметок и фотографий в «Народную базу» парков.</div>
            </div>
          </div>
        ` : status === 'rejected' ? `
          <div class="alert alert-danger mt-4 mb-0 small d-flex align-items-start gap-2">
            <i class="bi bi-x-octagon-fill fs-5 flex-shrink-0 mt-1"></i>
            <div>
              <div class="fw-bold mb-1">Регистрация позывного ${userCallsign || displayName} отклонена</div>
              <div>Если вы считаете, что произошла ошибка, свяжитесь с координаторами сообщества в разделе <a href="/contacts" class="alert-link">Контакты</a>.</div>
            </div>
          </div>
        ` : ''}

        <div class="row g-3 my-3">
          <div class="col-12 col-md-4">
            <div class="info-tile text-center h-100 d-flex flex-column justify-content-between">
              <div>
                <div class="text-success fs-3 mb-1"><i class="bi bi-broadcast-pin"></i></div>
                <div class="fw-bold mb-1">Управление спотами</div>
                <div class="small text-muted mb-3">Отправка и редактирование своих спотов в кластер</div>
              </div>
              <a href="/app/" class="btn btn-sm btn-outline-success rounded-pill w-100">Mini App</a>
            </div>
          </div>

          <div class="col-12 col-md-4">
            <div class="info-tile text-center h-100 d-flex flex-column justify-content-between">
              <div>
                <div class="text-info fs-3 mb-1"><i class="bi bi-map"></i></div>
                <div class="fw-bold mb-1">Карта и парки</div>
                <div class="small text-muted mb-3">Границы ООПТ, карточки парков и «Народная база»</div>
              </div>
              <a href="/map" class="btn btn-sm btn-outline-info rounded-pill w-100">Открыть карту</a>
            </div>
          </div>

          <div class="col-12 col-md-4">
            <div class="info-tile text-center h-100 d-flex flex-column justify-content-between">
              <div>
                <div class="text-warning fs-3 mb-1"><i class="bi bi-chat-dots"></i></div>
                <div class="fw-bold mb-1">Telegram Бот</div>
                <div class="small text-muted mb-3">Алерты подписчиков, команды /onair и /plans</div>
              </div>
              <a href="https://t.me/${escapeHtml(botUsername)}" target="_blank" rel="noopener" class="btn btn-sm btn-outline-warning rounded-pill w-100">В бот @${escapeHtml(botUsername)}</a>
            </div>
          </div>
        </div>

        <div class="mt-4 p-3 p-md-4 rounded-3 bg-dark border border-secondary border-opacity-25">
          <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
            <div class="d-flex align-items-center gap-2">
              <span class="fs-4">🌲</span>
              <div>
                <h5 class="mb-0 fw-bold">Мои заметки о парках <span class="badge bg-success bg-opacity-25 text-success border border-success border-opacity-25 rounded-pill ms-1" id="my-notes-count">${Array.isArray(myNotes) ? myNotes.length : 0}</span></h5>
                <div class="text-secondary small">Ваши записи в «Народной базе» RU-POTA</div>
              </div>
            </div>
            <a href="/map" class="btn btn-outline-success btn-sm rounded-pill px-3">
              <i class="bi bi-compass me-1"></i> Найти парк на карте
            </a>
          </div>

          <div id="my-notes-feedback" class="mb-2"></div>

          <div id="my-notes-list" class="d-flex flex-column gap-3"></div>
        </div>
      </div>

      <!-- Modal: Edit Own Park Note -->
      <div class="modal fade" id="editMyNoteModal" tabindex="-1" aria-labelledby="editMyNoteModalLabel" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
          <div class="modal-content bg-dark text-light border border-secondary border-opacity-50">
            <div class="modal-header border-secondary border-opacity-25">
              <h5 class="modal-title fw-bold" id="editMyNoteModalLabel">
                <i class="bi bi-pencil-square text-success me-1"></i> Редактировать заметку
              </h5>
              <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Закрыть"></button>
            </div>
            <form id="editMyNoteForm">
              <div class="modal-body d-flex flex-column gap-2">
                <input type="hidden" id="editNoteId" value="">
                <div class="small text-secondary mb-1" id="editNoteParkLabel"></div>
                <div>
                  <label class="form-label small text-secondary mb-1">Подъезд</label>
                  <input type="text" class="form-control form-control-sm portal-input" id="editNoteAccess" maxlength="300" placeholder="Откуда заезжать, КПП, шлагбаум">
                </div>
                <div>
                  <label class="form-label small text-secondary mb-1">Дорога</label>
                  <input type="text" class="form-control form-control-sm portal-input" id="editNoteRoad" maxlength="300" placeholder="Асфальт, грунт, нужен ли 4x4">
                </div>
                <div>
                  <label class="form-label small text-secondary mb-1">Связь</label>
                  <input type="text" class="form-control form-control-sm portal-input" id="editNoteComms" maxlength="300" placeholder="Сотовая связь, интернет">
                </div>
                <div>
                  <label class="form-label small text-secondary mb-1">Стоянка</label>
                  <input type="text" class="form-control form-control-sm portal-input" id="editNoteParking" maxlength="300" placeholder="Где встать с антенной">
                </div>
                <div>
                  <label class="form-label small text-secondary mb-1">Комментарий <span class="text-danger">*</span></label>
                  <textarea class="form-control form-control-sm portal-input" id="editNoteComment" rows="4" maxlength="4000" required placeholder="Опыт активации, особенности места..."></textarea>
                </div>
                <div class="small text-warning mt-1"><i class="bi bi-info-circle me-1"></i>После сохранения изменений заметка отправится на повторную проверку координатором.</div>
                <div id="editNoteError" class="small text-danger d-none"></div>
              </div>
              <div class="modal-footer border-secondary border-opacity-25">
                <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Отмена</button>
                <button type="submit" class="btn btn-sm btn-success" id="editNoteSaveBtn">
                  <i class="bi bi-check-lg me-1"></i> Сохранить
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    ` : `
      <div class="glass-card p-4 p-md-5">
        <div class="text-center mb-4">
          <div class="fs-1 text-success mb-2">👤</div>
          <h2 class="h3 fw-bold">Вход в Личный кабинет RU-POTA</h2>
          <p class="text-secondary small" style="max-width: 540px; margin: 0 auto;">
            Войдите через Telegram или по позывному и Email, чтобы добавлять заметки и фото в «Народную базу» парков, отправлять споты и управлять подписками.
          </p>
        </div>

        ${renderUnifiedAuthWidget({
          botUsername,
          redirectPath: safeRedirect,
          sourceLabel: safeRedirect && safeRedirect !== '/me' ? safeRedirect : '/me',
          idPrefix: 'meAuth',
        })}
      </div>
    `}
  </main>

  ${renderPortalFooter()}

  <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/js/bootstrap.bundle.min.js"></script>
  ${isAuthed ? `
  <script>
    (function () {
      let myNotesState = ${safeJsonForScript(Array.isArray(myNotes) ? myNotes : [])};
      const canEditNotes = ${Boolean(isAdmin || status === 'approved') ? 'true' : 'false'};
      const listEl = document.getElementById('my-notes-list');
      const countEl = document.getElementById('my-notes-count');
      const feedbackEl = document.getElementById('my-notes-feedback');
      const modalEl = document.getElementById('editMyNoteModal');
      const editForm = document.getElementById('editMyNoteForm');

      function esc(str) {
        return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
          return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch;
        });
      }

      function showFeedback(kind, msg) {
        if (!feedbackEl) return;
        if (!msg) { feedbackEl.innerHTML = ''; return; }
        feedbackEl.innerHTML = '<div class="alert alert-' + kind + ' alert-dismissible fade show py-2 px-3 small mb-2" role="alert">'
          + esc(msg)
          + '<button type="button" class="btn-close btn-sm" data-bs-dismiss="alert" aria-label="Close"></button></div>';
      }

      function statusBadge(st) {
        if (st === 'approved') return '<span class="badge bg-success bg-opacity-75 text-white rounded-pill">Опубликована</span>';
        if (st === 'rejected') return '<span class="badge bg-danger bg-opacity-75 text-white rounded-pill">Отклонена</span>';
        return '<span class="badge bg-warning text-dark rounded-pill">На модерации</span>';
      }

      function renderMyNotes() {
        if (!listEl) return;
        if (countEl) countEl.textContent = String(myNotesState.length);
        if (!myNotesState.length) {
          listEl.innerHTML = '<div class="text-secondary small text-center py-3">'
            + (canEditNotes
              ? 'У вас пока нет заметок. Откройте страницу любого парка (например, <a href="/park/RU-0073" class="text-success fw-semibold">/park/RU-0073</a>), чтобы поделиться подъездом, стоянкой и связью.'
              : 'После подтверждения вашего позывного координатором вы сможете оставлять заметки о парках, и они появятся здесь.')
            + '</div>';
          return;
        }
        listEl.innerHTML = myNotesState.map(function (n) {
          const parkUrl = n.pota_ref ? '/park/' + encodeURIComponent(n.pota_ref) : (n.oopt_nid ? '/oopt/' + encodeURIComponent(n.oopt_nid) : '#');
          const parkCode = n.pota_ref || (n.oopt_nid ? 'ООПТ #' + n.oopt_nid : 'Парк');
          const parkTitle = n.park_title ? ' <span class="text-secondary small">— ' + esc(n.park_title) + '</span>' : '';
          const created = n.created_at ? esc(String(n.created_at).slice(0, 16).replace('T', ' ')) : '';
          const chips = [];
          if (n.access_info) chips.push('<span class="my-note-chip"><strong>Подъезд:</strong> ' + esc(n.access_info) + '</span>');
          if (n.road_info) chips.push('<span class="my-note-chip"><strong>Дорога:</strong> ' + esc(n.road_info) + '</span>');
          if (n.comms_info) chips.push('<span class="my-note-chip"><strong>Связь:</strong> ' + esc(n.comms_info) + '</span>');
          if (n.parking_info) chips.push('<span class="my-note-chip"><strong>Стоянка:</strong> ' + esc(n.parking_info) + '</span>');
          const bodyHtml = esc(n.comment || '').replace(/\\n/g, '<br>');

          return '<div class="my-note-card" data-note-id="' + Number(n.id) + '">'
            + '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">'
            + '<div>'
            + '<a href="' + parkUrl + '" class="badge bg-success bg-opacity-25 text-success border border-success border-opacity-25 text-decoration-none font-monospace me-1">' + esc(parkCode) + '</a>'
            + statusBadge(n.status)
            + parkTitle
            + '</div>'
            + '<small class="text-secondary">' + created + '</small>'
            + '</div>'
            + (chips.length ? '<div class="d-flex flex-wrap gap-1 mb-2">' + chips.join('') + '</div>' : '')
            + '<div class="my-note-body mb-2">' + bodyHtml + '</div>'
            + '<div class="d-flex flex-wrap align-items-center gap-2">'
            + (canEditNotes ? '<button type="button" class="btn btn-sm btn-outline-info py-0 px-2" data-action="edit" data-id="' + Number(n.id) + '"><i class="bi bi-pencil me-1"></i>Редактировать</button>' : '')
            + '<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" data-action="delete" data-id="' + Number(n.id) + '"><i class="bi bi-trash me-1"></i>Удалить</button>'
            + (parkUrl !== '#' ? '<a href="' + parkUrl + '" class="btn btn-sm btn-outline-secondary py-0 px-2 ms-auto">Страница парка <i class="bi bi-arrow-up-right"></i></a>' : '')
            + '</div></div>';
        }).join('');
      }

      if (listEl) {
        listEl.addEventListener('click', async function (e) {
          const btn = e.target.closest('button[data-action]');
          if (!btn) return;
          const action = btn.getAttribute('data-action');
          const id = Number(btn.getAttribute('data-id'));
          const note = myNotesState.find(function (x) { return Number(x.id) === id; });
          if (!note) return;

          if (action === 'edit') {
            document.getElementById('editNoteId').value = String(note.id);
            const label = (note.pota_ref || (note.oopt_nid ? 'ООПТ #' + note.oopt_nid : 'Парк')) + (note.park_title ? ' — ' + note.park_title : '');
            document.getElementById('editNoteParkLabel').textContent = label;
            document.getElementById('editNoteAccess').value = note.access_info || '';
            document.getElementById('editNoteRoad').value = note.road_info || '';
            document.getElementById('editNoteComms').value = note.comms_info || '';
            document.getElementById('editNoteParking').value = note.parking_info || '';
            document.getElementById('editNoteComment').value = note.comment || '';
            const errEl = document.getElementById('editNoteError');
            if (errEl) { errEl.textContent = ''; errEl.classList.add('d-none'); }
            if (modalEl && window.bootstrap) {
              window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
            }
          } else if (action === 'delete') {
            if (!confirm('Удалить эту заметку безвозвратно?')) return;
            btn.disabled = true;
            try {
              const res = await fetch('/api/me/park-notes/' + id, { method: 'DELETE' });
              const data = await res.json().catch(function () { return {}; });
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              myNotesState = myNotesState.filter(function (x) { return Number(x.id) !== id; });
              renderMyNotes();
              showFeedback('success', 'Заметка удалена.');
            } catch (err) {
              btn.disabled = false;
              showFeedback('danger', 'Не удалось удалить заметку: ' + err.message);
            }
          }
        });
      }

      if (editForm) {
        editForm.addEventListener('submit', async function (e) {
          e.preventDefault();
          const id = Number(document.getElementById('editNoteId').value);
          const saveBtn = document.getElementById('editNoteSaveBtn');
          const errEl = document.getElementById('editNoteError');
          if (errEl) { errEl.textContent = ''; errEl.classList.add('d-none'); }
          if (saveBtn) saveBtn.disabled = true;
          try {
            const payload = {
              accessInfo: document.getElementById('editNoteAccess').value,
              roadInfo: document.getElementById('editNoteRoad').value,
              commsInfo: document.getElementById('editNoteComms').value,
              parkingInfo: document.getElementById('editNoteParking').value,
              comment: document.getElementById('editNoteComment').value,
            };
            const res = await fetch('/api/me/park-notes/' + id, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });
            const data = await res.json().catch(function () { return {}; });
            if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
            if (data.note) {
              myNotesState = myNotesState.map(function (x) { return Number(x.id) === id ? data.note : x; });
              renderMyNotes();
            }
            if (modalEl && window.bootstrap) {
              window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            }
            showFeedback('success', data.note && data.note.status === 'approved'
              ? 'Заметка обновлена и опубликована.'
              : 'Заметка обновлена и отправлена на повторную модерацию.');
          } catch (err) {
            if (errEl) {
              errEl.textContent = err.message || 'Ошибка сохранения';
              errEl.classList.remove('d-none');
            }
          } finally {
            if (saveBtn) saveBtn.disabled = false;
          }
        });
      }

      renderMyNotes();
    })();
  </script>
  ` : ''}
  ${renderOutdoorModeScript()}
</body>
</html>`;
}
