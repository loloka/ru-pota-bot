/**
 * Shared portal header, footer, Outdoor Sunlight Mode, and unified Auth tabs chrome.
 * Used across RU-POTA web pages (mePage, parkPage, hubPage, donatePage, contactsPage).
 */

import { escapeHtml, sanitizeExternalUrl, sanitizeRedirectPath } from '../services/webAuthService.js';

export const PORTAL_FOOTER_CSS = `
  .site-footer {
    border-top: 1px solid rgba(148, 163, 184, 0.14);
    padding: 22px 16px 26px;
    margin-top: auto;
    background: rgba(7, 11, 18, 0.85);
    position: relative;
    z-index: 1;
  }
  .site-footer-inner {
    max-width: 1140px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    text-align: center;
  }
  .site-footer-links {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 6px 10px;
    font-size: 12.5px;
    color: #64748b;
  }
  .site-footer-links .dot {
    color: rgba(148, 163, 184, 0.3);
    user-select: none;
  }
  .site-footer-links a {
    color: #94a3b8;
    text-decoration: underline;
    text-underline-color: rgba(148, 163, 184, 0.3);
    text-underline-offset: 3px;
    transition: color 0.15s ease, text-underline-color 0.15s ease;
  }
  .site-footer-links a:hover {
    color: #10b981;
    text-underline-color: rgba(16, 185, 129, 0.6);
  }
  .footer-donate-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: #ff6b8b !important;
    font-weight: 700;
    font-size: 12.5px;
    text-decoration: none !important;
    padding: 5px 14px;
    border-radius: 999px;
    background: rgba(255, 107, 139, 0.12);
    border: 1px solid rgba(255, 107, 139, 0.32);
    transition: all 0.2s ease;
  }
  .footer-donate-btn:hover {
    background: rgba(255, 107, 139, 0.22);
    border-color: rgba(255, 107, 139, 0.65);
    transform: translateY(-1px);
    box-shadow: 0 2px 12px rgba(255, 107, 139, 0.25);
    color: #ff85a0 !important;
  }
  body.outdoor-mode .site-footer {
    background: #f1f5f9;
    border-top-color: #cbd5e1;
  }
  body.outdoor-mode .site-footer-links {
    color: #475569;
  }
  body.outdoor-mode .site-footer-links a {
    color: #334155;
    text-underline-color: rgba(51, 65, 85, 0.3);
  }
  body.outdoor-mode .site-footer-links a:hover {
    color: #047857;
  }
  body.outdoor-mode .footer-donate-btn {
    color: #be123c !important;
    background: rgba(225, 29, 72, 0.08);
    border-color: rgba(225, 29, 72, 0.35);
  }
  body.outdoor-mode .footer-donate-btn:hover {
    background: rgba(225, 29, 72, 0.15);
    border-color: rgba(225, 29, 72, 0.6);
    color: #9f1239 !important;
  }
  .portal-avatar-badge {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.28), rgba(59, 130, 246, 0.24));
    border: 1px solid rgba(16, 185, 129, 0.6);
    color: #34d399;
    font-family: "JetBrains Mono", Consolas, monospace;
    font-size: 9px;
    font-weight: 800;
    letter-spacing: -0.3px;
    line-height: 1;
    flex-shrink: 0;
    user-select: none;
  }
  body.outdoor-mode .portal-avatar-badge {
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(59, 130, 246, 0.14));
    border-color: #059669;
    color: #047857;
  }
`;

export const PORTAL_THEME_CSS = `
  :root {
    --bg-dark: #0b0f19;
    --bg-surface: rgba(19, 27, 46, 0.85);
    --card-bg: rgba(19, 27, 46, 0.85);
    --border-color: rgba(255, 255, 255, 0.1);
    --card-border: rgba(255, 255, 255, 0.1);
    --pota-green: #10b981;
    --pota-green-hover: #059669;
    --pota-gold: #f59e0b;
    --pota-blue: #3b82f6;
    --text-main: #f8fafc;
    --text-muted: #94a3b8;
    --input-bg: rgba(0, 0, 0, 0.32);
    --input-border: rgba(255, 255, 255, 0.18);
  }

  body {
    background-color: var(--bg-dark);
    color: var(--text-main);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    margin: 0;
    transition: background-color 0.25s ease, color 0.25s ease;
  }

  .ambient-glow {
    position: fixed;
    top: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 720px;
    height: 400px;
    background: radial-gradient(ellipse, rgba(16, 185, 129, 0.12) 0%, rgba(11, 15, 25, 0) 70%);
    pointer-events: none;
    z-index: 0;
  }

  .header-nav {
    background: rgba(11, 15, 25, 0.95);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--card-border);
    z-index: 1000;
  }

  .brand-link {
    color: #fff;
    font-weight: 800;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 1.15rem;
  }
  .brand-link:hover {
    color: var(--pota-green);
  }

  .glass-card {
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 20px;
    backdrop-filter: blur(16px);
    box-shadow: 0 20px 40px -15px rgba(0, 0, 0, 0.45);
  }

  .info-tile {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 14px;
    padding: 16px;
  }

  .portal-input {
    background: var(--input-bg) !important;
    color: var(--text-main) !important;
    border-color: var(--input-border) !important;
  }
  .portal-input::placeholder {
    color: var(--text-muted) !important;
    opacity: 0.75;
  }

  /* Outdoor Sunlight High-Contrast Mode */
  body.outdoor-mode {
    --bg-dark: #f8fafc;
    --bg-surface: #ffffff;
    --card-bg: #ffffff;
    --border-color: #cbd5e1;
    --card-border: #cbd5e1;
    --text-main: #0f172a;
    --text-muted: #475569;
    --input-bg: #f8fafc;
    --input-border: #94a3b8;
    background-color: var(--bg-dark) !important;
    color: var(--text-main) !important;
  }
  body.outdoor-mode .ambient-glow {
    display: none;
  }
  body.outdoor-mode .header-nav {
    background: rgba(255, 255, 255, 0.98) !important;
    border-bottom-color: #cbd5e1 !important;
  }
  body.outdoor-mode .brand-link {
    color: #0f172a !important;
  }
  body.outdoor-mode .glass-card {
    background: #ffffff !important;
    border-color: #cbd5e1 !important;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.07) !important;
  }
  body.outdoor-mode .info-tile {
    background: #f1f5f9 !important;
    border-color: #cbd5e1 !important;
  }
  body.outdoor-mode .text-white,
  body.outdoor-mode .text-light {
    color: #0f172a !important;
  }
  body.outdoor-mode .text-secondary,
  body.outdoor-mode .text-muted {
    color: #475569 !important;
  }
  body.outdoor-mode .bg-dark {
    background-color: #f1f5f9 !important;
    color: #0f172a !important;
  }
  body.outdoor-mode .btn-outline-light {
    color: #0f172a !important;
    border-color: #94a3b8 !important;
  }
  body.outdoor-mode .btn-outline-light:hover {
    background-color: #e2e8f0 !important;
  }
  body.outdoor-mode .modal-content {
    background: #ffffff !important;
    color: #0f172a !important;
    border-color: #cbd5e1 !important;
  }
  body.outdoor-mode .btn-close-white {
    filter: invert(1) grayscale(100%) brightness(40%);
  }
  ${PORTAL_FOOTER_CSS}
`;

export function getCallsignPrefix(user) {
  const raw = String(user?.callsign || '').trim().toUpperCase().split('/')[0];
  const cleaned = raw.replace(/[^A-Z0-9]/g, '');
  if (cleaned) {
    return cleaned.slice(0, 3);
  }
  const name = String(user?.first_name || '').trim();
  if (name) {
    return name.charAt(0).toUpperCase();
  }
  return 'R';
}

export function renderPortalHeader(options = {}) {
  const {
    user = null,
    isAuthed = false,
    isAdmin = false,
    activePage = '',
    loginHref = '/me',
    lang = 'ru',
  } = options;
  const en = String(lang || '').toLowerCase() === 'en';

  const displayName = escapeHtml(user?.callsign || user?.first_name || (en ? 'Operator' : 'Оператор'));
  const avatarPrefix = escapeHtml(getCallsignPrefix(user));
  const safeLoginHref = sanitizeRedirectPath(loginHref, '/me');

  return `
  <header class="header-nav py-2 px-3 sticky-top">
    <div class="container d-flex align-items-center justify-content-between gap-2">
      <div class="d-flex align-items-center gap-2">
        <a href="/" class="brand-link text-decoration-none" title="RU-POTA ${en ? 'Home' : 'Главная'}">
          <div class="d-inline-flex align-items-center bg-white px-2 py-1 rounded-3 shadow-sm" style="line-height: 1;">
            <img src="/assets/pota-logo.png" alt="POTA" style="width: 20px; height: 20px; object-fit: contain; margin-right: 5px;" />
            <span style="color: #059669; font-weight: 900; font-size: 14px; letter-spacing: -0.3px;">RU POTA</span>
          </div>
        </a>
      </div>

      <div class="d-flex align-items-center gap-2">
        <button id="outdoorToggle" type="button" class="btn btn-sm btn-outline-secondary d-flex align-items-center justify-content-center px-2 py-1" title="${en ? 'Light / dark theme (Outdoor Mode)' : 'Светлая / тёмная тема (Outdoor Mode)'}">
          <i class="bi bi-sun-fill text-warning"></i>
        </button>

        <a href="/" class="btn btn-sm ${activePage === 'hub' ? 'btn-success' : 'btn-outline-secondary'} d-none d-sm-inline-flex align-items-center gap-1">
          <i class="bi bi-house"></i> ${en ? 'Hub' : 'Хаб'}
        </a>
        <a href="/map" class="btn btn-sm ${activePage === 'map' ? 'btn-success' : 'btn-outline-secondary'} d-inline-flex align-items-center gap-1">
          <i class="bi bi-map"></i> <span class="d-none d-sm-inline">${en ? 'Map' : 'Карта'}</span>
        </a>
        <a href="/app/" target="_blank" class="btn btn-sm btn-outline-success d-none d-md-inline-flex align-items-center gap-1" title="${en ? 'Open Telegram Mini App' : 'Запустить Telegram Mini App'}">
          <i class="bi bi-phone"></i> Mini App
        </a>
        <a href="/guide" class="btn btn-sm btn-outline-info d-none d-lg-inline-flex align-items-center gap-1">
          <i class="bi bi-journal-text"></i> ${en ? 'Guide' : 'Гайд'}
        </a>

        ${isAuthed ? `
          <div class="dropdown">
            <button class="btn btn-sm btn-outline-success dropdown-toggle d-inline-flex align-items-center gap-1" type="button" data-bs-toggle="dropdown" aria-expanded="false">
              <span class="portal-avatar-badge" aria-hidden="true">${avatarPrefix}</span>
              <span class="fw-bold">${displayName}</span>
            </button>
            <ul class="dropdown-menu dropdown-menu-end dropdown-menu-dark shadow">
              <li><a class="dropdown-item" href="/me"><i class="bi bi-person-badge me-2"></i>${en ? 'Account' : 'Личный кабинет'}</a></li>
              <li><a class="dropdown-item" href="/app/" target="_blank"><i class="bi bi-phone me-2"></i>Mini App</a></li>
              <li><a class="dropdown-item" href="/contacts"><i class="bi bi-info-circle me-2"></i>${en ? 'Contacts' : 'Контакты'}</a></li>
              ${isAdmin ? `
                <li><hr class="dropdown-divider"></li>
                <li><a class="dropdown-item text-primary" href="/admin"><i class="bi bi-gear-fill me-2"></i>${en ? 'Coordinator panel' : 'Панель координатора'}</a></li>
              ` : ''}
              <li><hr class="dropdown-divider"></li>
              <li><a class="dropdown-item text-danger" href="/logout"><i class="bi bi-box-arrow-right me-2"></i>${en ? 'Log out' : 'Выйти'}</a></li>
            </ul>
          </div>
          ${isAdmin ? `<a href="/admin" class="btn btn-sm btn-primary d-none d-sm-inline-flex align-items-center gap-1" title="${en ? 'Coordinator panel' : 'Панель координатора'}"><i class="bi bi-gear-fill"></i></a>` : ''}
        ` : `
          <a href="${escapeHtml(safeLoginHref)}" class="btn btn-sm btn-success d-inline-flex align-items-center gap-1 fw-semibold">
            <i class="bi bi-box-arrow-in-right"></i> <span>${en ? 'Log in' : 'Войти'}</span>
          </a>
        `}
      </div>
    </div>
  </header>`;
}

export function renderOutdoorModeScript(lang = 'ru') {
  const en = String(lang || '').toLowerCase() === 'en';
  return `
  <script>
    (function() {
      const toggleBtn = document.getElementById('outdoorToggle');
      if (!toggleBtn) return;
      try {
        if (localStorage.getItem('rupota_outdoor_mode') === 'true') {
          document.body.classList.add('outdoor-mode');
          updateBtn(true);
        }
      } catch (_) {}
      toggleBtn.addEventListener('click', function() {
        const active = document.body.classList.toggle('outdoor-mode');
        try { localStorage.setItem('rupota_outdoor_mode', active); } catch (_) {}
        updateBtn(active);
        window.dispatchEvent(new CustomEvent('rupota-outdoor-change', { detail: { active } }));
      });
      function updateBtn(active) {
        if (active) {
          toggleBtn.classList.remove('btn-outline-secondary');
          toggleBtn.classList.add('btn-warning');
          toggleBtn.title = ${en ? "'Switch to dark theme'" : "'Включить тёмную тему'"};
        } else {
          toggleBtn.classList.remove('btn-warning');
          toggleBtn.classList.add('btn-outline-secondary');
          toggleBtn.title = ${en ? "'Switch to light theme (Outdoor Mode)'" : "'Включить светлую тему (Outdoor Mode)'"};
        }
      }
    })();
  </script>`;
}

/**
 * Renders unified 3-tab authentication widget:
 * 1) Telegram Login Widget
 * 2) 6-digit Telegram Bot Code (/login)
 * 3) Email + Callsign via Resend
 */
export function renderUnifiedAuthWidget(options = {}) {
  const {
    botUsername = process.env.BOT_USERNAME || 'ru_pota_bot',
    redirectPath = '/me',
    sourceLabel = '/me',
    idPrefix = 'auth',
    lang = 'ru',
  } = options;
  const en = String(lang || '').toLowerCase() === 'en';

  const safeRedirect = sanitizeRedirectPath(redirectPath, '/me');
  const safeSource = escapeHtml(sourceLabel);
  const cleanBot = String(botUsername || 'ru_pota_bot').replace(/^@+/, '').trim() || 'ru_pota_bot';
  const safeBot = escapeHtml(cleanBot);
  const tgCallbackUrl = `/auth/telegram/callback?redirect=${encodeURIComponent(safeRedirect)}`;

  return `
  <div class="rupota-auth-widget" data-redirect="${escapeHtml(safeRedirect)}" data-source="${safeSource}">
    <ul class="nav nav-tabs justify-content-center mb-4" id="${idPrefix}LoginTabs" role="tablist">
      <li class="nav-item" role="presentation">
        <button class="nav-link active" id="${idPrefix}-email-tab" data-bs-toggle="tab" data-bs-target="#${idPrefix}-tab-email" type="button" role="tab" aria-selected="true">
          <i class="bi bi-envelope-at me-1"></i> Email
        </button>
      </li>
      <li class="nav-item" role="presentation">
        <button class="nav-link" id="${idPrefix}-widget-tab" data-bs-toggle="tab" data-bs-target="#${idPrefix}-tab-widget" type="button" role="tab" aria-selected="false">
          <i class="bi bi-telegram me-1"></i> Telegram
        </button>
      </li>
      <li class="nav-item" role="presentation">
        <button class="nav-link" id="${idPrefix}-code-tab" data-bs-toggle="tab" data-bs-target="#${idPrefix}-tab-code" type="button" role="tab" aria-selected="false">
          <i class="bi bi-key me-1"></i> ${en ? 'Bot code' : 'Код из бота'}
        </button>
      </li>
    </ul>

    <div class="tab-content" id="${idPrefix}LoginTabsContent">
      <!-- Tab 1 (Default): Email + Callsign via Resend -->
      <div class="tab-pane fade show active text-start py-2" id="${idPrefix}-tab-email" role="tabpanel" style="max-width: 440px; margin: 0 auto;">
        <p class="text-secondary small mb-3">
          ${en ? 'Sign in or register with your callsign and email without Telegram. A one-time 6-digit code will be sent to your email.' : 'Вход или регистрация по позывному и электронной почте без Telegram. На почту придёт одноразовый 6-значный код.'}
        </p>

        <div id="${idPrefix}EmailStep1">
          <div class="mb-3">
            <label class="form-label text-muted small fw-semibold">${en ? 'Your primary callsign (without /P, /M)' : 'Ваш основной позывной (без /P, /M)'}</label>
            <input type="text" id="${idPrefix}EmailCallsign" class="form-control portal-input text-uppercase fw-bold font-monospace"
              placeholder="${en ? 'For example: R9OGL' : 'Например: R9OGL'}" maxlength="12" autocomplete="username">
          </div>
          <div class="mb-3">
            <label class="form-label text-muted small fw-semibold">${en ? 'Email' : 'Электронная почта (Email)'}</label>
            <input type="email" id="${idPrefix}EmailInput" class="form-control portal-input"
              placeholder="operator@example.ru" maxlength="160" autocomplete="email">
          </div>
          <div id="${idPrefix}EmailErr1" class="alert alert-danger py-2 px-3 small d-none"></div>
          <button type="button" id="${idPrefix}SendCodeBtn" class="btn btn-success btn-touch w-100">
            <i class="bi bi-send"></i> ${en ? 'Send code by email' : 'Получить код на почту'}
          </button>
        </div>

        <div id="${idPrefix}EmailStep2" class="d-none">
          <div class="alert alert-info py-2 px-3 small mb-3">
            ${en ? 'A code was sent to' : 'Код отправлен на'} <strong id="${idPrefix}SentEmailLabel"></strong>. ${en ? 'Check your inbox and Spam folder.' : 'Проверьте входящие и папку «Спам».'}
          </div>
          <div class="mb-3">
            <label class="form-label text-muted small fw-semibold">${en ? '6-digit code from email' : '6-значный код из письма'}</label>
            <input type="text" id="${idPrefix}VerifyCodeInput" class="form-control form-control-lg text-center fw-bold portal-input"
              placeholder="123456" maxlength="6" inputmode="numeric" autocomplete="one-time-code"
              style="letter-spacing: 4px; font-size: 1.45rem;">
          </div>
          <div id="${idPrefix}EmailErr2" class="alert alert-danger py-2 px-3 small d-none"></div>
          <div class="d-grid gap-2">
            <button type="button" id="${idPrefix}VerifyCodeBtn" class="btn btn-success btn-touch w-100">
              <i class="bi bi-check2-circle"></i> ${en ? 'Confirm and sign in' : 'Подтвердить и войти'}
            </button>
            <button type="button" id="${idPrefix}BackBtn" class="btn btn-outline-secondary btn-sm">
              ${en ? '← Change callsign or email' : '← Изменить позывной или email'}
            </button>
          </div>
        </div>
      </div>

      <!-- Tab 2: Telegram Widget -->
      <div class="tab-pane fade text-center py-2" id="${idPrefix}-tab-widget" role="tabpanel">
        <p class="text-secondary small mb-3">
          ${en ? 'Quick one-click sign-in via the official Telegram widget:' : 'Быстрая авторизация в один клик через официальный виджет Telegram:'}
        </p>
        <div id="${idPrefix}TgWidgetWrap" class="d-flex justify-content-center align-items-center py-2" style="min-height: 48px;">
          <script id="${idPrefix}TgWidgetScript" async src="https://telegram.org/js/telegram-widget.js?22"
            data-telegram-login="${safeBot}"
            data-size="large"
            data-radius="12"
            data-auth-url="${escapeHtml(tgCallbackUrl)}"
            data-request-access="write"></script>
        </div>
        <div id="${idPrefix}TgLoading" class="small text-secondary py-1">
          <span class="spinner-border spinner-border-sm me-1"></span> ${en ? 'Loading Telegram button…' : 'Загрузка кнопки Telegram…'}
        </div>
        <div id="${idPrefix}TgWidgetFallback" class="d-none text-start mt-2 mx-auto" style="max-width: 440px;">
          <div class="alert alert-warning py-2 px-3 small mb-3">
            <strong>${en ? 'Telegram button failed to load.' : 'Кнопка Telegram не загрузилась.'}</strong> ${en ? 'This usually happens when a browser, ad blocker or ISP blocks' : 'Обычно это происходит, если браузер, блокировщик рекламы или провайдер блокирует'} <code>telegram.org</code>.
          </div>
          <div class="d-grid gap-2">
            <button type="button" id="${idPrefix}SwitchToCodeBtn" class="btn btn-success btn-touch">
              <i class="bi bi-key"></i> ${en ? 'Sign in with 6-digit bot code' : 'Войти по 6-значному коду из бота'}
            </button>
            <a href="https://t.me/${safeBot}" target="_blank" rel="noopener" class="btn btn-outline-info btn-sm">
              <i class="bi bi-telegram"></i> ${en ? `Open @${safeBot} in Telegram` : `Открыть @${safeBot} в Telegram`}
            </a>
          </div>
        </div>
        <div class="small text-secondary mt-3">
          <i class="bi bi-shield-check text-success me-1"></i> ${en ? 'Secure HMAC-SHA256 signature. No passwords are transmitted.' : 'Безопасная подпись HMAC-SHA256. Пароли не передаются.'}
        </div>
      </div>

      <!-- Tab 3: 6-digit Telegram Bot Code -->
      <div class="tab-pane fade text-start py-2" id="${idPrefix}-tab-code" role="tabpanel" style="max-width: 440px; margin: 0 auto;">
        <p class="text-secondary small mb-3">
          ${en
            ? `1. Open the chat with <a href="https://t.me/${safeBot}" target="_blank" rel="noopener" class="text-info fw-semibold">@${safeBot}</a>.<br>
          2. Send the <code>/login</code> command to get a 6-digit code.<br>
          3. Enter the code below:`
            : `1. Откройте диалог с ботом <a href="https://t.me/${safeBot}" target="_blank" rel="noopener" class="text-info fw-semibold">@${safeBot}</a>.<br>
          2. Отправьте команду <code>/login</code> для получения 6-значного кода.<br>
          3. Введите код ниже:`}
        </p>
        <form action="/auth/code-login" method="POST">
          <input type="hidden" name="redirect" value="${escapeHtml(safeRedirect)}">
          <div class="mb-3">
            <label class="form-label text-muted small fw-semibold">${en ? '6-digit code from bot' : '6-значный код из бота'}</label>
            <input type="text" name="code" class="form-control form-control-lg text-center fw-bold portal-input"
              placeholder="123456" maxlength="6" pattern="[0-9]{6}" required autocomplete="off"
              style="letter-spacing: 4px; font-size: 1.45rem;">
          </div>
          <button type="submit" class="btn btn-success btn-touch w-100">
            <i class="bi bi-box-arrow-in-right"></i> ${en ? 'Sign in with code' : 'Войти по коду'}
          </button>
        </form>
      </div>
    </div>
  </div>
  <script>
    (function() {
      const prefix = ${JSON.stringify(idPrefix)};
      const redirectUrl = ${JSON.stringify(safeRedirect)};
      const sourceLabel = ${JSON.stringify(sourceLabel)};
      const tgWrap = document.getElementById(prefix + 'TgWidgetWrap');
      const tgScript = document.getElementById(prefix + 'TgWidgetScript');
      const tgLoading = document.getElementById(prefix + 'TgLoading');
      const tgFallback = document.getElementById(prefix + 'TgWidgetFallback');
      const switchToCodeBtn = document.getElementById(prefix + 'SwitchToCodeBtn');
      const codeTabBtn = document.getElementById(prefix + '-code-tab');

      if (switchToCodeBtn && codeTabBtn) {
        switchToCodeBtn.addEventListener('click', function() {
          codeTabBtn.click();
        });
      }

      if (tgWrap && tgLoading && tgFallback) {
        const hasTgIframe = function() {
          return Boolean(tgWrap.querySelector('iframe'));
        };
        const syncTgWidgetState = function(forceFallback) {
          if (hasTgIframe()) {
            tgLoading.classList.add('d-none');
            tgFallback.classList.add('d-none');
            return true;
          }
          if (forceFallback) {
            tgLoading.classList.add('d-none');
            tgFallback.classList.remove('d-none');
          }
          return false;
        };

        if (!syncTgWidgetState(false)) {
          if (tgScript) {
            tgScript.addEventListener('error', function() {
              syncTgWidgetState(true);
            });
          }
          if (typeof MutationObserver === 'function') {
            const obs = new MutationObserver(function() {
              syncTgWidgetState(false);
            });
            obs.observe(tgWrap, { childList: true, subtree: true });
          }
          setTimeout(function() {
            syncTgWidgetState(true);
          }, 2800);
        }
      }
      const callInput = document.getElementById(prefix + 'EmailCallsign');
      const emailInput = document.getElementById(prefix + 'EmailInput');
      const sendBtn = document.getElementById(prefix + 'SendCodeBtn');
      const err1 = document.getElementById(prefix + 'EmailErr1');
      const step1 = document.getElementById(prefix + 'EmailStep1');
      const step2 = document.getElementById(prefix + 'EmailStep2');
      const sentLabel = document.getElementById(prefix + 'SentEmailLabel');
      const codeInput = document.getElementById(prefix + 'VerifyCodeInput');
      const verifyBtn = document.getElementById(prefix + 'VerifyCodeBtn');
      const err2 = document.getElementById(prefix + 'EmailErr2');
      const backBtn = document.getElementById(prefix + 'BackBtn');
      if (!sendBtn || !verifyBtn) return;

      let activeEmail = '';
      let activeCallsign = '';

      sendBtn.addEventListener('click', async function() {
        const callsign = (callInput.value || '').trim().toUpperCase();
        const email = (emailInput.value || '').trim();
        err1.classList.add('d-none');
        if (!callsign || !email) {
          err1.textContent = ${en ? "'Enter callsign and email'" : "'Укажите позывной и email'"};
          err1.classList.remove('d-none');
          return;
        }
        sendBtn.disabled = true;
        sendBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> ' + ${en ? "'Sending...'" : "'Отправка...'"};
        try {
          const res = await fetch('/auth/email/send-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ callsign, email })
          });
          const data = await res.json();
          if (!res.ok || !data.success) throw new Error(data.error || ${en ? "'Failed to send code'" : "'Не удалось отправить код'"});
          activeEmail = data.email || email;
          activeCallsign = data.callsign || callsign;
          sentLabel.textContent = activeEmail;
          step1.classList.add('d-none');
          step2.classList.remove('d-none');
          codeInput.focus();
        } catch (err) {
          err1.textContent = err.message;
          err1.classList.remove('d-none');
        } finally {
          sendBtn.disabled = false;
          sendBtn.innerHTML = '<i class="bi bi-send"></i> ' + ${en ? "'Send code by email'" : "'Получить код на почту'"};
        }
      });

      verifyBtn.addEventListener('click', async function() {
        const code = (codeInput.value || '').trim();
        err2.classList.add('d-none');
        if (!/^[0-9]{6}$/.test(code)) {
          err2.textContent = ${en ? "'Enter the 6-digit code from email'" : "'Введите 6-значный код из письма'"};
          err2.classList.remove('d-none');
          return;
        }
        verifyBtn.disabled = true;
        verifyBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> ' + ${en ? "'Checking...'" : "'Проверка...'"};
        try {
          const res = await fetch('/auth/email/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: activeEmail,
              callsign: activeCallsign,
              code,
              source: sourceLabel,
              redirect: redirectUrl
            })
          });
          const data = await res.json();
          if (!res.ok || !data.success) throw new Error(data.error || ${en ? "'Invalid or expired code'" : "'Неверный или истекший код'"});
          if (data.token) {
            try { localStorage.setItem('rupota_web_token', data.token); } catch (_) {}
          }
          window.location.href = data.redirect || redirectUrl;
        } catch (err) {
          err2.textContent = err.message;
          err2.classList.remove('d-none');
        } finally {
          verifyBtn.disabled = false;
          verifyBtn.innerHTML = '<i class="bi bi-check2-circle"></i> ' + ${en ? "'Confirm and sign in'" : "'Подтвердить и войти'"};
        }
      });

      backBtn.addEventListener('click', function() {
        step2.classList.add('d-none');
        step1.classList.remove('d-none');
      });
    })();
  </script>`;
}

export function renderPortalFooter(options = {}) {
  const { lang = 'ru' } = options;
  const en = String(lang || '').toLowerCase() === 'en';
  const year = new Date().getFullYear();
  return `
  <footer class="site-footer">
    <div class="site-footer-inner">
      <div class="site-footer-links">
        <span>© ${year} RU-POTA</span>
        <span class="dot">·</span>
        <span>Parks on the Air Russia</span>
        <span class="dot">·</span>
        <a href="/map">${en ? 'Park map' : 'Карта парков'}</a>
        <span class="dot">·</span>
        <a href="/guide">${en ? 'POTA guide' : 'Гайд POTA'}</a>
        <span class="dot">·</span>
        <a href="https://pota.app" target="_blank" rel="noopener">pota.app</a>
        <span class="dot">·</span>
        <a href="https://r9o.ru/library" target="_blank" rel="noopener" title="${en ? 'Radio engineering articles, diagrams and books' : 'Радиолюбительские статьи, схемы и книги'}">${en ? 'R9O Library' : 'Библиотека R9O'}</a>
        <span class="dot">·</span>
        <a href="/contacts">${en ? 'Contacts' : 'Контакты'}</a>
        <span class="dot">·</span>
        <span>73 &amp; 44</span>
      </div>
      <div>
        <a href="/donate" class="footer-donate-btn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
          </svg>
          ${en ? 'Support the project' : 'Поддержать проект'}
        </a>
      </div>
    </div>
  </footer>`;
}
