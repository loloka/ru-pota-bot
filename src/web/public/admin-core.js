let Toast;
if (typeof Swal !== 'undefined') {
  Toast = Swal.mixin({
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    timer: 5000,
    timerProgressBar: true,
    didOpen: (toast) => {
      toast.onmouseenter = Swal.stopTimer;
      toast.onmouseleave = Swal.resumeTimer;
    }
  });
}


const loadedScripts = {};
function loadScriptOnce(src) {
  if (loadedScripts[src]) return loadedScripts[src];
  loadedScripts[src] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      delete loadedScripts[src];
      reject(new Error('Failed to load ' + src));
    };
    document.head.appendChild(s);
  });
  return loadedScripts[src];
}

function loadCssOnce(href) {
  if (document.querySelector('link[href="' + href + '"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

async function ensureLeafletLoaded() {
  if (typeof window.L !== 'undefined') return;
  loadCssOnce('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css');
  await loadScriptOnce('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js');
}

function getAdminAssetVersion() {
  return encodeURIComponent((window.__ADMIN_CONFIG__ && window.__ADMIN_CONFIG__.version) || '1');
}

async function ensureAdminChunk(chunkName) {
  if (chunkName === 'leaflet') return ensureLeafletLoaded();
  return loadScriptOnce('/static/admin-' + chunkName + '.js?v=' + getAdminAssetVersion());
}

const TAB_CHUNKS = {
  'oopt': ['oopt'],
  'map-oopt': ['leaflet', 'oopt', 'map'],
  'regions': ['analytics'],
  'links': ['pota-bulk', 'pota-coords'],
  'park-community': ['analytics'],
  'services': ['analytics'],
};

const lazyTabPromises = {};
async function ensureAdminTabLoaded(tabKey) {
  const pane = document.getElementById('list-' + tabKey);
  if (!pane) return;
  if (pane.dataset.loaded === '1') return;
  if (lazyTabPromises[tabKey]) return lazyTabPromises[tabKey];
  lazyTabPromises[tabKey] = (async () => {
    try {
      const chunks = TAB_CHUNKS[tabKey] || [];
      const [res] = await Promise.all([
        fetch('/api/admin/tab/' + encodeURIComponent(tabKey)),
        ...chunks.map(c => ensureAdminChunk(c)),
      ]);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const html = await res.text();
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const modalsContainer = document.getElementById('admin-modals-container');
      tmp.querySelectorAll('template.lazy-tab-modals').forEach((tpl) => {
        if (modalsContainer) modalsContainer.appendChild(tpl.content.cloneNode(true));
        tpl.remove();
      });
      const fetchedPane = tmp.querySelector('.tab-pane');
      pane.innerHTML = fetchedPane ? fetchedPane.innerHTML : tmp.innerHTML;
      pane.dataset.loaded = '1';
      if (tabKey === 'oopt' && typeof initOoptTabControls === 'function') initOoptTabControls();
      if (tabKey === 'regions' && typeof initRegionsTabControls === 'function') initRegionsTabControls();
      if (tabKey === 'links' && typeof initPotaBulkControls === 'function') initPotaBulkControls();
      if (tabKey === 'links' && typeof initPotaCoordsControls === 'function') initPotaCoordsControls();
    } catch (err) {
      delete lazyTabPromises[tabKey];
      pane.innerHTML = '<div class="alert alert-danger m-3">Ошибка загрузки вкладки: ' + escapeHtmlClient(err.message) + '</div>';
      throw err;
    }
  })();
  return lazyTabPromises[tabKey];
}

// Asynchronous sidebar summary counters (never blocks initial /admin render)
async function loadAdminSummaryBadges() {
  try {
    const res = await fetch('/api/admin/summary');
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.auditStats) {
      const linksNav = document.getElementById('list-links-list');
      if (linksNav) {
        const wiki = Number(data.auditStats.wikipedia || 0);
        const empty = Number(data.auditStats.empty || 0);
        const badges = linksNav.querySelectorAll('.badge');
        if (badges[0]) {
          badges[0].textContent = String(wiki);
          badges[0].classList.toggle('d-none', wiki === 0);
        }
        if (badges[1]) {
          badges[1].textContent = String(empty);
          badges[1].classList.toggle('d-none', empty === 0);
        }
      }
    }
    if (data && typeof data.parkCommunityPending === 'number') {
      const badgeEl = document.getElementById('park-community-pending-badge');
      if (badgeEl) {
        badgeEl.textContent = String(data.parkCommunityPending);
        badgeEl.classList.toggle('d-none', data.parkCommunityPending === 0);
      }
    }
  } catch (_) {}
}

// Open tab from URL hash if present
if (window.location.hash) {
  const triggerEl = document.querySelector('a[href="' + window.location.hash + '"]');
  if (triggerEl) {
    const tab = new bootstrap.Tab(triggerEl);
    tab.show();
  }
}

// Update hash when a tab is clicked
const tabEls = document.querySelectorAll('a[data-bs-toggle="list"]');
tabEls.forEach(el => {
  el.addEventListener('shown.bs.tab', event => {
    window.history.replaceState(null, null, event.target.hash);
  });
});

// Global Leaflet map card collapse/expand handler
window.toggleOoptCardCollapse = function(el, e) {
  if (e) {
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    if (typeof e.preventDefault === 'function') e.preventDefault();
  }
  if (!el) return;
  var card = el.closest('.oopt-map-card');
  if (!card) {
    var popupContent = el.closest('.leaflet-popup-content') || el.closest('.leaflet-popup');
    if (popupContent) card = popupContent.querySelector('.oopt-map-card');
  }
  if (!card) {
    card = document.querySelector('.leaflet-popup-pane .oopt-map-card');
  }
  if (!card) return;

  // Debounce guard to prevent double-toggle if both capture and inline fire
  var now = Date.now();
  if (card._lastToggle && (now - card._lastToggle < 300)) return;
  card._lastToggle = now;

  var collapsedBar = card.querySelector('.popup-collapsed-bar');
  var expandedContent = card.querySelector('.popup-expanded-content');
  if (!collapsedBar || !expandedContent) return;

  var isCurrentlyCollapsed = (collapsedBar.style.display !== 'none');
  var popupContentNode = card.closest('.leaflet-popup-content');

  if (isCurrentlyCollapsed) {
    // Expand
    expandedContent.style.display = 'block';
    collapsedBar.style.display = 'none';
    if (popupContentNode) {
      popupContentNode.style.width = '';
      popupContentNode.style.minWidth = '';
    }
  } else {
    // Collapse
    expandedContent.style.display = 'none';
    collapsedBar.style.display = 'flex';
    if (popupContentNode) {
      popupContentNode.style.width = 'auto';
      popupContentNode.style.minWidth = 'unset';
    }
  }

  var map = window.adminOoptMap;
  if (map && map._popup && typeof map._popup.update === 'function') {
    map._popup.update();
  }
};

window.zoomOoptBoundary = function(e) {
  if (e) {
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    if (typeof e.preventDefault === 'function') e.preventDefault();
  }
  var grp = window.mapBoundaryGroup;
  var map = window.adminOoptMap;
  if (grp && grp.getLayers().length > 0 && map) {
    try {
      map.fitBounds(grp.getBounds(), { padding: [30, 30], maxZoom: 15 });
    } catch (_) {}
  }
};

// Global capture listener catches popup clicks across all Leaflet layers
document.addEventListener('click', function(e) {
  var btn = e.target.closest('.btn-toggle-card-collapse');
  var bar = !btn && e.target.closest('.popup-collapsed-bar');
  if (btn || bar) {
    window.toggleOoptCardCollapse(btn || bar, e);
  }
  var zoomBtn = e.target.closest('.btn-zoom-boundary');
  if (zoomBtn) {
    window.zoomOoptBoundary(e);
  }
}, true);

async function approveUserBtn(btn) {
  const id = btn.getAttribute('data-id');
  try {
    const res = await fetch('/approve/' + id, { method: 'POST' });
    if (res.ok) {
      if (Toast) Toast.fire({ icon: 'success', title: 'Заявка одобрена!' });
      setTimeout(() => window.location.reload(), 500);
    }
  } catch (e) {
    if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка' });
  }
}

async function rejectUserBtn(btn) {
  const id = btn.getAttribute('data-id');
  let isConfirmed = false;
  let reason = 'Причина не указана';
  
  if (typeof Swal === 'undefined') {
    const r = prompt('Причина отклонения:');
    if (r === null) return;
    isConfirmed = true;
    reason = r;
  } else {
    const result = await Swal.fire({
      title: 'Отклонить заявку',
      input: 'text',
      inputLabel: 'Причина отклонения:',
      inputPlaceholder: 'Введите причину...',
      showCancelButton: true,
      confirmButtonColor: '#d33'
    });
    isConfirmed = result.isConfirmed;
    reason = result.value || 'Причина не указана';
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/reject/' + id, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      if (res.ok) {
        const row = document.getElementById('user-row-' + id);
        if (row) { row.classList.add('spot-row-leave'); setTimeout(() => row.remove(), 500); }
        if (Toast) Toast.fire({ icon: 'success', title: 'Заявка отклонена' });
      }
    } catch (e) {
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сервера' });
    }
  }
}

async function deleteUserBtn(btn) {
  const id = btn.getAttribute('data-id');
  let isConfirmed = false;
  if (typeof Swal === 'undefined') {
    isConfirmed = confirm('Удалить пользователя из БД навсегда?');
  } else {
    const result = await Swal.fire({
      title: 'Удалить пользователя?',
      text: 'Пользователь будет навсегда удален из БД!',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      confirmButtonText: 'Да, удалить!'
    });
    isConfirmed = result.isConfirmed;
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/delete-user/' + id, { method: 'POST' });
      if (res.ok) {
        const row = document.getElementById('user-row-' + id);
        if (row) { row.classList.add('spot-row-leave'); setTimeout(() => row.remove(), 500); }
        if (Toast) Toast.fire({ icon: 'success', title: 'Пользователь удален' });
      }
    } catch(e) {
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка удаления' });
    }
  }
}

async function approveDonation(id) {
  try {
    const res = await fetch('/api/admin/donations/' + id + '/approve', { method: 'POST' });
    if (res.ok) {
      if (Toast) Toast.fire({ icon: 'success', title: 'Донат #' + id + ' одобрен на стене!' });
      const statusCell = document.getElementById('donation-status-' + id);
      if (statusCell) statusCell.innerHTML = '<span class="badge bg-success">Одобрено</span>';
      const row = document.getElementById('donation-row-' + id);
      if (row) row.classList.remove('table-warning', 'bg-opacity-10');
      decrementPendingDonations();
    } else {
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка одобрения' });
    }
  } catch (e) {
    if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сети' });
  }
}

async function rejectDonation(id) {
  try {
    const res = await fetch('/api/admin/donations/' + id + '/reject', { method: 'POST' });
    if (res.ok) {
      if (Toast) Toast.fire({ icon: 'info', title: 'Донат #' + id + ' отклонён' });
      const statusCell = document.getElementById('donation-status-' + id);
      if (statusCell) statusCell.innerHTML = '<span class="badge bg-secondary">Отклонено</span>';
      const row = document.getElementById('donation-row-' + id);
      if (row) row.classList.remove('table-warning', 'bg-opacity-10');
      decrementPendingDonations();
    } else {
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка отклонения' });
    }
  } catch (e) {
    if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сети' });
  }
}

async function deleteDonation(id) {
  let isConfirmed = false;
  if (typeof Swal !== 'undefined') {
    const res = await Swal.fire({
      title: 'Удалить запись #' + id + '?',
      text: 'Это действие необратимо!',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      cancelButtonText: 'Отмена',
      confirmButtonText: 'Да, удалить'
    });
    isConfirmed = res.isConfirmed;
  } else {
    isConfirmed = confirm('Удалить запись #' + id + '?');
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/api/admin/donations/' + id + '/delete', { method: 'POST' });
      if (res.ok) {
        const row = document.getElementById('donation-row-' + id);
        if (row) {
          row.classList.add('spot-row-leave');
          setTimeout(() => row.remove(), 400);
        }
        if (Toast) Toast.fire({ icon: 'success', title: 'Запись удалена' });
        decrementPendingDonations();
      } else {
        if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка удаления' });
      }
    } catch (e) {
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка сети' });
    }
  }
}

function decrementPendingDonations() {
  const countEl = document.getElementById('admin-donations-pending-count');
  const badge = document.getElementById('donations-pending-badge');
  if (countEl) {
    let cur = parseInt(countEl.innerText, 10) || 0;
    if (cur > 0) cur--;
    countEl.innerText = cur;
    if (badge) {
      badge.innerText = cur;
      if (cur === 0) badge.classList.add('d-none');
    }
  }
}

async function deleteSpotBtn(btn) {
  try {
    const id = btn.getAttribute('data-id');
    const source = btn.getAttribute('data-source');
    const hasMsgId = !!btn.getAttribute('data-msg');
    
    console.log('Delete button clicked for spot:', id, source, hasMsgId);

    let warningHtml = 'Спот будет удален из <b>нашей локальной базы данных SQLite</b>.<br>';
    if (hasMsgId) {
      warningHtml += 'Сообщение также будет <b>удалено и откреплено из Telegram-канала</b>.<br>';
    } else {
      warningHtml += '<span class="text-muted small">(В Telegram-канале сообщение отсутствует либо уже удалено)</span><br>';
    }
    if (source === 'cluster' || source === 'cluster_muted') {
      warningHtml += '<br><span style="color: #d33;"><b>Внимание:</b> Это глобальный спот из кластера POTA. Мы не можем удалить его с сайта <i>pota.app</i> (API не позволяет). Он удалится только у нас.</span>';
    }

    let isConfirmed = false;
    if (typeof Swal === 'undefined') {
      const plainText = warningHtml.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
      isConfirmed = confirm("Удалить спот?\n\n" + plainText);
    } else {
      const result = await Swal.fire({
        title: 'Удалить спот?',
        html: warningHtml,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Да, удалить!',
        cancelButtonText: 'Отмена'
      });
      isConfirmed = result.isConfirmed;
    }

    if (isConfirmed) {
      const row = document.getElementById('spot-row-' + id);
      if (row) row.classList.add('spot-row-leave');
      
      const res = await fetch('/spots/delete/' + id, { method: 'POST' });
      if (res.ok) {
        if (row) setTimeout(() => row.remove(), 500);
        if (Toast) Toast.fire({ icon: 'success', title: 'Спот успешно удален!' });
        else alert('Спот успешно удален!');
      } else {
        throw new Error('Server error: ' + res.status);
      }
    }
  } catch (err) {
    console.error('Delete spot error:', err);
    const id = btn.getAttribute('data-id');
    const row = document.getElementById('spot-row-' + id);
    if (row) row.classList.remove('spot-row-leave');
    if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка при удалении спота' });
    else alert('Ошибка при удалении спота');
  }
}

async function clearAllSpots() {
  let isConfirmed = false;
  if (typeof Swal === 'undefined') {
    isConfirmed = confirm('Очистить все споты из локальной БД SQLite?');
  } else {
    const result = await Swal.fire({
      title: 'Очистить все споты из БД?',
      html: 'Все записи о спотах будут <b>безвозвратно удалены из локальной базы данных SQLite</b>.<br><small class="text-muted">(Сообщения в Telegram-канале при этом не затрагиваются)</small>',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      cancelButtonColor: '#6c757d',
      confirmButtonText: 'Да, очистить всё!',
      cancelButtonText: 'Отмена'
    });
    isConfirmed = result.isConfirmed;
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/api/spots/clear-all', { method: 'POST' });
      if (res.ok) {
        if (Toast) Toast.fire({ icon: 'success', title: 'База спотов очищена!' });
        else alert('База спотов очищена!');
        loadSpots();
      } else {
        throw new Error('Server error: ' + res.status);
      }
    } catch (err) {
      console.error('Clear all spots error:', err);
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка при очистке спотов' });
      else alert('Ошибка при очистке спотов');
    }
  }
}

async function muteSpotCallsign(btn) {
  const callsign = (btn.getAttribute('data-callsign') || '').trim().toUpperCase();
  if (!callsign) return;

  let reason = 'Спам из ленты спотов';
  let isConfirmed = false;

  if (typeof Swal === 'undefined') {
    const inputReason = prompt('Внести позывной ' + callsign + ' в список исключений вещания (бан)? Укажите причину:', reason);
    if (inputReason !== null) {
      reason = inputReason.trim() || reason;
      isConfirmed = true;
    }
  } else {
    const result = await Swal.fire({
      title: 'Внести ' + callsign + ' в бан?',
      text: 'Позывной ' + callsign + ' будет добавлен в список исключений вещания. Его споты перестанут транслироваться в Telegram-канал и группу.',
      input: 'text',
      inputValue: reason,
      inputLabel: 'Причина внесения в исключения:',
      showCancelButton: true,
      confirmButtonColor: '#ffc107',
      confirmButtonText: 'Внести в исключения',
      cancelButtonText: 'Отмена'
    });
    if (result.isConfirmed) {
      reason = (result.value || '').trim() || reason;
      isConfirmed = true;
    }
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/admin/muted-callsigns/add-ajax', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign, reason })
      });
      if (res.ok) {
        btn.className = 'btn btn-sm btn-secondary disabled me-1';
        btn.innerHTML = '🔇 В бане';
        btn.disabled = true;
        if (Toast) Toast.fire({ icon: 'success', title: 'Позывной ' + callsign + ' добавлен в бан вещания!' });
        else alert('Позывной ' + callsign + ' добавлен в бан вещания!');
      } else {
        throw new Error('Server error: ' + res.status);
      }
    } catch (err) {
      console.error('Mute callsign error:', err);
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка добавления в бан' });
      else alert('Ошибка добавления в бан');
    }
  }
}

let isFetchingSpots = false;
async function loadSpots() {
  if (isFetchingSpots) return;
  // Prevent refreshing table while user is confirming a deletion to avoid UI glitches
  if (typeof Swal !== 'undefined' && Swal.isVisible()) return;
  isFetchingSpots = true;
  try {
    const res = await fetch('/api/spots');
    if (res.ok) {
      const spots = await res.json();
      let html = '';
      spots.forEach(s => {
        const dateStr = new Date(s.created_at).toLocaleString('ru-RU');
        const msgAttr = s.msg_id ? 'true' : '';
        const sourceAttr = s.source || '';

        let sourceBadge = escapeHtmlClient(sourceAttr);
        if (sourceAttr.includes('tma') && !sourceAttr.includes('guest')) {
          sourceBadge = '<span class="badge bg-primary">📱 ' + escapeHtmlClient(sourceAttr) + '</span>';
        } else if (sourceAttr.includes('guest')) {
          sourceBadge = '<span class="badge bg-info text-dark">🌐 ' + escapeHtmlClient(sourceAttr) + '</span>';
        } else if (sourceAttr === 'bot') {
          sourceBadge = '<span class="badge bg-secondary">🤖 Бот</span>';
        } else if (sourceAttr === 'cluster') {
          sourceBadge = '<span class="badge bg-dark">📡 Кластер</span>';
        } else if (sourceAttr === 'cluster_muted') {
          sourceBadge = '<span class="badge bg-secondary text-light">🔇 cluster (muted)</span>';
        } else if (sourceAttr === 'local') {
          sourceBadge = '<span class="badge bg-primary">📱 TMA</span>';
        }

        const ipDisplay = s.ip_address 
          ? '<span class="badge bg-light text-secondary font-monospace border">' + escapeHtmlClient(s.ip_address) + '</span>'
          : '<span class="text-muted small">—</span>';

        const muteBtn = '<button type="button" class="btn btn-sm btn-outline-warning mute-spot-call-btn me-1" data-callsign="' + escapeHtmlClient(s.callsign) + '" title="Внести позывной в исключения вещания (бан)">В бан</button>';
        const delBtn = '<button type="button" class="btn btn-sm btn-outline-danger delete-spot-btn" data-id="' + s.id + '" data-source="' + escapeHtmlClient(sourceAttr) + '" data-msg="' + msgAttr + '" title="Удалить спот из БД (и канала)">Удалить</button>';

        html += '<tr id="spot-row-' + s.id + '">';
        html += '<td><strong>' + escapeHtmlClient(s.callsign) + '</strong></td>';
        html += '<td><a href="https://next.pota.app/park/' + escapeHtmlClient(s.reference) + '" target="_blank">' + escapeHtmlClient(s.reference) + '</a></td>';
        html += '<td>' + escapeHtmlClient(s.frequency || '') + ' ' + escapeHtmlClient(s.mode || '') + '</td>';
        html += '<td>' + sourceBadge + '</td>';
        html += '<td>' + ipDisplay + '</td>';
        html += '<td>' + dateStr + '</td>';
        html += '<td class="text-nowrap">' + muteBtn + delBtn + '</td>';
        html += '</tr>';
      });
      const tbody = document.getElementById('spots-tbody');
      if (tbody) tbody.innerHTML = html || '<tr><td colspan="7" class="text-center">Спотов пока нет</td></tr>';
    }
  } catch (e) {
    console.error(e);
  } finally {
    isFetchingSpots = false;
  }
}

document.getElementById('list-spots-list')?.addEventListener('shown.bs.tab', () => {
  loadSpots();
});

async function archiveAllShield() {
  let isConfirmed = false;
  if (typeof Swal === 'undefined') {
    isConfirmed = confirm('Перенести все активные инциденты в архив (хранятся до 20 последних)?');
  } else {
    const result = await Swal.fire({
      title: 'Архивировать все записи?',
      html: 'Все активные инциденты будут помечены как прочитанные и перенесены в архив.<br><small class="text-muted">В архиве будут сохранены до 20 последних инцидентов, более старые очистятся.</small>',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#ffc107',
      confirmButtonText: 'Да, в архив!',
      cancelButtonText: 'Отмена'
    });
    isConfirmed = result.isConfirmed;
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/api/shield/archive-all', { method: 'POST' });
      if (res.ok) {
        if (Toast) Toast.fire({ icon: 'success', title: 'Инциденты перенесены в архив' });
        setTimeout(() => location.reload(), 600);
      } else {
        throw new Error('Server error: ' + res.status);
      }
    } catch (err) {
      console.error('Archive shield error:', err);
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка архивации' });
    }
  }
}

async function clearAllShield() {
  let isConfirmed = false;
  if (typeof Swal === 'undefined') {
    isConfirmed = confirm('Полностью очистить весь журнал инцидентов RU-POTA Shield?');
  } else {
    const result = await Swal.fire({
      title: 'Очистить весь журнал?',
      html: 'Все записи инцидентов антиспам-щита (включая архив) будут <b>безвозвратно удалены</b>.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc3545',
      confirmButtonText: 'Да, удалить всё!',
      cancelButtonText: 'Отмена'
    });
    isConfirmed = result.isConfirmed;
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/api/shield/clear-all', { method: 'POST' });
      if (res.ok) {
        if (Toast) Toast.fire({ icon: 'success', title: 'Журнал полностью очищен' });
        setTimeout(() => location.reload(), 600);
      } else {
        throw new Error('Server error: ' + res.status);
      }
    } catch (err) {
      console.error('Clear shield error:', err);
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка очистки' });
    }
  }
}

// Global event listener for spots and users deletion
document.addEventListener('click', function(e) {
  const clearSpotsBtn = e.target.closest('#btn-clear-all-spots');
  if (clearSpotsBtn) {
    e.preventDefault();
    clearAllSpots();
    return;
  }
  const muteSpotBtn = e.target.closest('.mute-spot-call-btn');
  if (muteSpotBtn) {
    e.preventDefault();
    muteSpotCallsign(muteSpotBtn);
    return;
  }
  const spotBtn = e.target.closest('.delete-spot-btn');
  if (spotBtn) {
    e.preventDefault();
    deleteSpotBtn(spotBtn);
    return;
  }
  const deleteUsrBtn = e.target.closest('.delete-user-btn');
  if (deleteUsrBtn) {
    e.preventDefault();
    deleteUserBtn(deleteUsrBtn);
    return;
  }
  const rejectBtn = e.target.closest('.reject-user-btn');
  if (rejectBtn) {
    e.preventDefault();
    rejectUserBtn(rejectBtn);
    return;
  }
  const approveBtn = e.target.closest('.approve-user-btn');
  if (approveBtn) {
    e.preventDefault();
    approveUserBtn(approveBtn);
    return;
  }
  const banBtn = e.target.closest('.ban-user-btn');
  if (banBtn) {
    e.preventDefault();
    banUserBtn(banBtn);
    return;
  }
  const unbanBtn = e.target.closest('.unban-user-btn');
  if (unbanBtn) {
    e.preventDefault();
    unbanUserBtn(unbanBtn);
    return;
  }
  const markAllBtn = e.target.closest('#mark-all-read-btn');
  if (markAllBtn) {
    e.preventDefault();
    markAllRead();
    return;
  }
  const archiveShieldBtn = e.target.closest('#btn-archive-all-shield');
  if (archiveShieldBtn) {
    e.preventDefault();
    archiveAllShield();
    return;
  }
  const clearShieldBtn = e.target.closest('#btn-clear-all-shield');
  if (clearShieldBtn) {
    e.preventDefault();
    clearAllShield();
    return;
  }
});

// Checkbox toggle read listener
document.addEventListener('change', function(e) {
  const readCb = e.target.closest('.toggle-read-cb');
  if (readCb) {
    toggleReadCb(readCb);
  }
});

async function banUserBtn(btn) {
  const id = btn.getAttribute('data-id');
  const tgid = btn.getAttribute('data-tgid');
  const user = btn.getAttribute('data-user') || tgid;
  let isConfirmed = false;
  if (typeof Swal === 'undefined') {
    isConfirmed = confirm('Забанить пользователя ' + user + ' (TG ID: ' + tgid + ') в Telegram-группе?');
  } else {
    const result = await Swal.fire({
      title: 'Забанить пользователя?',
      text: 'Пользователь ' + user + ' (TG ID: ' + tgid + ') будет заблокирован в Telegram-группе сообщества.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc3545',
      confirmButtonText: 'Да, забанить',
      cancelButtonText: 'Отмена'
    });
    isConfirmed = result.isConfirmed;
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/api/shield/ban/' + id, { method: 'POST' });
      if (res.ok) {
        if (Toast) Toast.fire({ icon: 'success', title: 'Пользователь забанен!' });
        const actionBadge = document.getElementById('action-badge-' + id);
        if (actionBadge) actionBadge.innerHTML = '<span class="badge bg-danger">Забанен</span>';
        const actionCell = document.getElementById('action-cell-' + id);
        if (actionCell) {
          actionCell.innerHTML = '<button type="button" class="btn btn-sm btn-outline-success unban-user-btn" data-id="' + id + '" data-tgid="' + tgid + '" data-user="' + user + '" title="Разблокировать в Telegram"><i class="bi bi-unlock"></i> Разблокировать</button>';
        }
      } else {
        throw new Error('Server error');
      }
    } catch (e) {
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка блокировки' });
    }
  }
}

async function unbanUserBtn(btn) {
  const id = btn.getAttribute('data-id');
  const tgid = btn.getAttribute('data-tgid');
  const user = btn.getAttribute('data-user') || tgid;
  let isConfirmed = false;
  if (typeof Swal === 'undefined') {
    isConfirmed = confirm('Разблокировать пользователя ' + user + ' (TG ID: ' + tgid + ')?');
  } else {
    const result = await Swal.fire({
      title: 'Разблокировать?',
      text: 'Пользователь ' + user + ' (TG ID: ' + tgid + ') будет разблокирован в Telegram-чате сообщества.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#198754',
      confirmButtonText: 'Да, разблокировать',
      cancelButtonText: 'Отмена'
    });
    isConfirmed = result.isConfirmed;
  }

  if (isConfirmed) {
    try {
      const res = await fetch('/api/shield/unban/' + id, { method: 'POST' });
      if (res.ok) {
        if (Toast) Toast.fire({ icon: 'success', title: 'Пользователь разблокирован!' });
        const actionBadge = document.getElementById('action-badge-' + id);
        if (actionBadge) actionBadge.innerHTML = '<span class="badge bg-success">Разблокирован</span>';
        const actionCell = document.getElementById('action-cell-' + id);
        if (actionCell) {
          actionCell.innerHTML = '<button type="button" class="btn btn-sm btn-outline-danger ban-user-btn" data-id="' + id + '" data-tgid="' + tgid + '" data-user="' + user + '" title="Забанить в Telegram"><i class="bi bi-slash-circle"></i> Забанить</button>';
        }
      } else {
        throw new Error('Server error');
      }
    } catch (e) {
      if (Toast) Toast.fire({ icon: 'error', title: 'Ошибка разблокировки' });
    }
  }
}

async function toggleReadCb(cb) {
  const id = cb.getAttribute('data-id');
  try {
    const res = await fetch('/api/shield/toggle-read/' + id, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      const row = document.getElementById('blocked-row-' + id);
      if (row) {
        if (data.is_read) {
          row.classList.add('table-light', 'text-muted', 'opacity-75');
          cb.title = 'Отмечено как прочитанное';
        } else {
          row.classList.remove('table-light', 'text-muted', 'opacity-75');
          cb.title = 'Отметить как прочитанное';
        }
      }
      updateShieldBadge(data.unreadCount);
    }
  } catch (e) {
    console.error('Failed to toggle read status:', e);
  }
}

async function markAllRead() {
  try {
    const res = await fetch('/api/shield/read-all', { method: 'POST' });
    if (res.ok) {
      document.querySelectorAll('.toggle-read-cb').forEach(cb => {
        cb.checked = true;
        cb.title = 'Отмечено как прочитанное';
      });
      document.querySelectorAll('tr[id^="blocked-row-"]').forEach(row => {
        row.classList.add('table-light', 'text-muted', 'opacity-75');
      });
      updateShieldBadge(0);
      if (Toast) Toast.fire({ icon: 'success', title: 'Все уведомления прочитаны' });
    }
  } catch (e) {
    console.error('Failed to mark all read:', e);
  }
}

function updateShieldBadge(count) {
  const badge = document.getElementById('shield-unread-badge');
  if (badge) {
    badge.textContent = count;
    if (count > 0) {
      badge.classList.remove('d-none');
    } else {
      badge.classList.add('d-none');
    }
  }
}

// Load user infos
let isFetchingUserInfos = false;
async function loadUserInfos() {
  if (isFetchingUserInfos) return;
  const usersTab = document.getElementById('list-users');
  if (usersTab && !usersTab.classList.contains('active')) return;

  const rows = document.querySelectorAll('tr[id^="user-row-"]');
  const toFetch = [];
  for (const row of rows) {
    const id = row.id.replace('user-row-', '');
    if (parseInt(id, 10) < 0) continue; // Skip web users
    const infoDiv = document.getElementById('user-info-' + id);
    if (infoDiv && infoDiv.innerHTML.includes('spinner-border')) {
      toFetch.push(id);
    }
  }

  if (toFetch.length === 0) return;
  isFetchingUserInfos = true;

  // Fetch missing user infos in throttled batches of 2 to avoid starving socket pool
  const batchSize = 2;
  try {
    for (let i = 0; i < toFetch.length; i += batchSize) {
      if (usersTab && !usersTab.classList.contains('active')) break;
      const batch = toFetch.slice(i, i + batchSize);
      await Promise.all(batch.map(async (id) => {
        try {
          const res = await fetch('/api/user-info/' + id);
          if (res.ok) {
            const data = await res.json();
            const infoDiv = document.getElementById('user-info-' + id);
            const avatarImg = document.getElementById('avatar-' + id);
            if (infoDiv) {
              let text = [];
              if (data.first_name || data.last_name) {
                text.push((data.first_name + ' ' + (data.last_name || '')).trim());
              }
              if (text.length > 0) {
                infoDiv.innerHTML = text.join(' • ');
              } else if (data.error) {
                infoDiv.innerHTML = '<span class="text-warning small" title="Telegram Bot API временно недоступен (проверьте TG_PROXY)"><i class="bi bi-exclamation-triangle"></i> Ошибка связи с TG</span>';
              } else {
                infoDiv.innerHTML = '<span class="text-muted">Нет данных Telegram</span>';
              }
            }
            if (avatarImg && data.avatar) {
              avatarImg.src = data.avatar;
            }
          } else {
            throw new Error('Bad response');
          }
        } catch(e) {
          const infoDiv = document.getElementById('user-info-' + id);
          if (infoDiv) infoDiv.innerHTML = '<span class="text-warning small" title="Ошибка связи с Telegram"><i class="bi bi-exclamation-triangle"></i> Ошибка связи с TG</span>';
        }
      }));
      // Short yield between batches
      await new Promise(r => setTimeout(r, 100));
    }
  } finally {
    isFetchingUserInfos = false;
  }
}

document.getElementById('list-users-list')?.addEventListener('shown.bs.tab', () => {
  loadUserInfos();
});

if (!window.location.hash || window.location.hash === '#list-users') {
  loadUserInfos();
}

// Auto-refresh spots every 5 seconds if Spots tab is active
setInterval(() => {
  const tab = document.getElementById('list-spots');
  if (tab && tab.classList.contains('active')) {
    loadSpots();
  }
}, 5000);

// Live console fetch
const logContainer = document.getElementById('log-container');
function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

let isFetchingLogs = false;
async function fetchLogs() {
  if (isFetchingLogs) return;
  isFetchingLogs = true;
  try {
    const res = await fetch('/api/logs');
    if (res.ok) {
      const logs = await res.json();
      let logHtml = '';
      logs.forEach(l => {
        let cssClass = '';
        if (l.type === 'warn') cssClass = 'log-warn';
        if (l.type === 'error') cssClass = 'log-error';
        const time = new Date(l.timestamp).toLocaleTimeString('ru-RU');
        logHtml += '<div class="' + cssClass + '">[' + time + '] ' + escapeHtml(l.message) + '</div>';
      });
      logContainer.innerHTML = logHtml || '<div>Нет событий</div>';
      logContainer.scrollTop = logContainer.scrollHeight;
    } else {
      logContainer.innerHTML = '<div class="text-danger">Ошибка сети: ' + res.status + '</div>';
    }
  } catch(e) {
    logContainer.innerHTML = '<div class="text-danger">Ошибка загрузки логов</div>';
  } finally {
    isFetchingLogs = false;
  }
}

document.getElementById('list-console-list')?.addEventListener('shown.bs.tab', () => {
  fetchLogs();
});

// Poll logs every 3 seconds if the tab is visible
setInterval(() => {
  const tab = document.getElementById('list-console');
  if (tab && tab.classList.contains('active')) {
    fetchLogs();
  }
}, 3000);

// Initial fetch only if console tab is active on load
if (window.location.hash === '#list-console') {
  fetchLogs();
}

// Pinned Message Editor Logic
const defaultPinnedTemplate = (window.__ADMIN_CONFIG__ && window.__ADMIN_CONFIG__.defaultPinnedTemplate) || "";
const pinnedTextArea = document.getElementById('pinned-text');
if (pinnedTextArea) {
  pinnedTextArea.value = defaultPinnedTemplate;
}

document.getElementById('btn-reset-template')?.addEventListener('click', () => {
  if (pinnedTextArea) {
    pinnedTextArea.value = defaultPinnedTemplate;
    Toast.fire({ icon: 'info', title: 'Шаблон восстановлен' });
  }
});

document.getElementById('edit-pinned-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-save-pinned');
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status"></span> Обновление в Telegram...';

  try {
    const res = await fetch('/api/edit-pinned', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId: document.getElementById('pinned-chat-id').value,
        messageId: document.getElementById('pinned-msg-id').value,
        text: document.getElementById('pinned-text').value,
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      Swal.fire({
        icon: 'success',
        title: 'Успешно!',
        text: data.message || 'Закрепленное сообщение обновлено в Telegram!'
      });
    } else {
      Swal.fire({
        icon: 'error',
        title: 'Ошибка',
        text: data.error || 'Не удалось обновить сообщение в Telegram'
      });
    }
  } catch (err) {
    Swal.fire({
      icon: 'error',
      title: 'Сетевая ошибка',
      text: err.message
    });
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
});


function escapeHtmlClient(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Wire lazy tab triggers (HTML + JS chunks loaded on demand)
async function activateLazyTab(tabKey) {
  await ensureAdminTabLoaded(tabKey);
  if (tabKey === 'oopt' && typeof loadAdminOopt === 'function') {
    loadAdminOopt(1);
  } else if (tabKey === 'map-oopt' && typeof initAdminOoptMap === 'function') {
    initAdminOoptMap();
    setTimeout(() => { if (window.adminOoptMap) window.adminOoptMap.invalidateSize(); }, 200);
  } else if (tabKey === 'regions' && typeof loadRegionsData === 'function') {
    if (!window.isRegionsLoaded) loadRegionsData();
  } else if (tabKey === 'links' && typeof initPotaBulkControls === 'function') {
    initPotaBulkControls();
    if (typeof initPotaCoordsControls === 'function') initPotaCoordsControls();
  } else if (tabKey === 'park-community' && typeof loadParkCommunityQueue === 'function') {
    loadParkCommunityQueue();
  } else if (tabKey === 'services' && typeof checkAllServicesUI === 'function') {
    if (!window.cachedServicesHealth || window.cachedServicesHealth.length === 0) checkAllServicesUI(false);
  }
}

['oopt', 'map-oopt', 'regions', 'links', 'park-community', 'services'].forEach((tabKey) => {
  const navEl = document.getElementById('list-' + tabKey + '-list');
  if (navEl) {
    navEl.addEventListener('shown.bs.tab', () => { activateLazyTab(tabKey); });
  }
  if (window.location.hash === '#list-' + tabKey) {
    activateLazyTab(tabKey);
  }
});

// Load lightweight sidebar badges after initial paint
setTimeout(loadAdminSummaryBadges, 150);
