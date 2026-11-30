/**
 * Shared portal footer chrome (MorseWave-inspired support pill & links)
 * Used across RU-POTA web pages (excluding publicMap.js which keeps its own map header).
 */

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
`;

export function renderPortalFooter() {
  const year = new Date().getFullYear();
  return `
  <footer class="site-footer">
    <div class="site-footer-inner">
      <div class="site-footer-links">
        <span>© ${year} RU-POTA</span>
        <span class="dot">·</span>
        <span>Parks on the Air Russia</span>
        <span class="dot">·</span>
        <a href="/map">Карта парков</a>
        <span class="dot">·</span>
        <a href="/guide">Гайд POTA</a>
        <span class="dot">·</span>
        <a href="https://pota.app" target="_blank" rel="noopener">pota.app</a>
        <span class="dot">·</span>
        <a href="https://r9o.ru/library" target="_blank" rel="noopener" title="Радиолюбительские статьи, схемы и книги">Библиотека R9O</a>
        <span class="dot">·</span>
        <a href="/contacts">Контакты</a>
        <span class="dot">·</span>
        <span>73 &amp; 44</span>
      </div>
      <div>
        <a href="/donate" class="footer-donate-btn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
          </svg>
          Поддержать проект
        </a>
      </div>
    </div>
  </footer>`;
}
