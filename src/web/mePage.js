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
import { escapeHtml, sanitizeRedirectPath } from '../services/webAuthService.js';

export function renderMeHtml(options = {}) {
  const {
    user = null,
    isAuthed = false,
    isAdmin = false,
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

        <div class="mt-4 p-3 rounded-3 bg-dark border border-secondary border-opacity-25">
          <div class="d-flex align-items-center gap-2 mb-2">
            <span class="fs-4">🌲</span>
            <h5 class="mb-0 fw-bold">«Народная база» парков RU-POTA</h5>
          </div>
          <p class="text-secondary small mb-3">
            ${status === 'approved' || isAdmin
              ? `Как подтверждённый радиолюбитель, вы можете оставлять путевые заметки и фото на странице любого парка (например, <a href="/park/RU-0073" class="text-success fw-semibold">/park/RU-0073</a>): качество подъездных дорог, места стоянки, уровень сотовой связи и советы по антеннам.`
              : `После подтверждения вашего позывного координатором вы сможете оставлять путевые заметки и фото на странице любого парка (например, <a href="/park/RU-0073" class="text-success fw-semibold">/park/RU-0073</a>): качество подъездных дорог, места стоянки, уровень сотовой связи и советы по антеннам.`}
          </p>
          <div class="text-center py-1">
            <a href="/map" class="btn btn-outline-success btn-sm rounded-pill px-4">
              <i class="bi bi-compass me-1"></i> Найти парк на карте
            </a>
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
  ${renderOutdoorModeScript()}
</body>
</html>`;
}
