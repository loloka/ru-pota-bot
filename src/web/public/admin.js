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


const lazyTabPromises = {};
async function ensureAdminTabLoaded(tabKey) {
  const pane = document.getElementById('list-' + tabKey);
  if (!pane) return;
  if (pane.dataset.loaded === '1') return;
  if (lazyTabPromises[tabKey]) return lazyTabPromises[tabKey];
  lazyTabPromises[tabKey] = (async () => {
    try {
      const res = await fetch('/api/admin/tab/' + encodeURIComponent(tabKey));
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
      if (tabKey === 'links' && typeof initLinksTabControls === 'function') initLinksTabControls();
    } catch (err) {
      delete lazyTabPromises[tabKey];
      pane.innerHTML = '<div class="alert alert-danger m-3">Ошибка загрузки вкладки: ' + escapeHtmlClient(err.message) + '</div>';
      throw err;
    }
  })();
  return lazyTabPromises[tabKey];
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

// OOPT Registry Admin Client
let ooptCurrentPage = 1;
const ooptLimit = 20;
let ooptPotaOnly = false;
let ooptStatsLoaded = false;

function escapeHtmlClient(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function loadAdminOoptStats() {
  try {
    const res = await fetch('/api/admin/oopt/stats');
    const stats = await res.json();
    if (stats) {
      const totalEl = document.getElementById('stat-oopt-total');
      const fedEl = document.getElementById('stat-oopt-fed');
      const regEl = document.getElementById('stat-oopt-reg');
      const locEl = document.getElementById('stat-oopt-loc');
      const reorgEl = document.getElementById('stat-oopt-reorg');
      const potaEl = document.getElementById('stat-oopt-pota');

      if (totalEl && stats.total) totalEl.textContent = Number(stats.total).toLocaleString('ru-RU');
      if (fedEl && stats.federal) fedEl.textContent = Number(stats.federal).toLocaleString('ru-RU');
      if (regEl && stats.regional) regEl.textContent = Number(stats.regional).toLocaleString('ru-RU');
      if (locEl && stats.local) locEl.textContent = Number(stats.local).toLocaleString('ru-RU');
      if (reorgEl && stats.reorganized) reorgEl.textContent = Number(stats.reorganized).toLocaleString('ru-RU');
      if (potaEl && stats.inPota) potaEl.textContent = Number(stats.inPota).toLocaleString('ru-RU');
      if (stats.unmatchedPotaCount !== undefined) {
        const badgeEl = document.getElementById('unmatched-pota-count-badge');
        if (badgeEl) badgeEl.textContent = stats.unmatchedPotaCount;
        const subEl = document.getElementById('stat-oopt-pota-sub');
        if (subEl && stats.potaRuTotal) {
          subEl.textContent = 'из ' + stats.potaRuTotal + ' RU (' + stats.unmatchedPotaCount + ' вне ООПТ)';
        }
      }
      if (stats.queued !== undefined) {
        const headerQueueEl = document.getElementById('header-queue-count-badge');
        if (headerQueueEl) headerQueueEl.textContent = stats.queued;
      }
      if (stats.placeholderLinksCount !== undefined) {
        const badgePlaceholder = document.getElementById('placeholder-links-count-badge');
        if (badgePlaceholder) badgePlaceholder.textContent = stats.placeholderLinksCount;
      }

      const headerTotalEl = document.getElementById('oopt-header-total-count');
      if (headerTotalEl && (stats.totalAll || stats.total)) {
        headerTotalEl.textContent = Number(stats.totalAll || stats.total).toLocaleString('ru-RU') + ' объектов';
      }

      const regionEl = document.getElementById('oopt-region-select');
      if (regionEl && stats.regions) {
        window.__adminRegionPotaCounts = stats.regionPotaCounts || {};
        const currentSelected = regionEl.value;
        // Clear everything cleanly so optgroups never stack up
        regionEl.innerHTML = '<option value="">Все регионы России (89)</option>';
        stats.regions.forEach(function(r) {
          const opt = document.createElement('option');
          opt.value = r;
          const pCount = (stats.regionPotaCounts && stats.regionPotaCounts[r] !== undefined) ? stats.regionPotaCounts[r] : null;
          const suffix = pCount !== null ? (pCount === 0 ? ' (0 POTA ⚠️)' : (' (' + pCount + ' POTA)')) : '';
          opt.textContent = r + suffix;
          regionEl.appendChild(opt);
        });
        if (stats.restrictedRegions && stats.restrictedRegions.length > 0) {
          const optgroup = document.createElement('optgroup');
          optgroup.label = '⛔ Временно недоступно для POTA';
          stats.restrictedRegions.forEach(function(r) {
            const opt = document.createElement('option');
            opt.value = r;
            opt.textContent = r + ' (временно недоступно)';
            optgroup.appendChild(opt);
          });
          regionEl.appendChild(optgroup);
        }
        if (currentSelected) {
          regionEl.value = currentSelected;
        }
      }
      ooptStatsLoaded = true;
    }
  } catch (e) {
    console.warn('[Admin] Failed to load OOPT stats:', e.message);
  }
}

async function loadAdminOopt(page) {
  if (!page) page = 1;
  ooptCurrentPage = page;
  if (!ooptStatsLoaded) loadAdminOoptStats();

  const searchEl = document.getElementById('oopt-search-input');
  const sigEl = document.getElementById('oopt-sig-select');
  const statusEl = document.getElementById('oopt-status-select');
  const regionEl = document.getElementById('oopt-region-select');
  const sortEl = document.getElementById('oopt-sort-select');

  const search = searchEl ? searchEl.value : '';
  const sig = sigEl ? sigEl.value : '';
  const status = statusEl ? statusEl.value : '';
  const region = regionEl ? regionEl.value : '';
  const sort = sortEl ? sortEl.value : 'default';

  const areaIcon = document.getElementById('th-oopt-area-icon');
  if (areaIcon) {
    if (sort === 'area_desc') {
      areaIcon.className = 'bi bi-sort-numeric-down-alt text-primary fw-bold';
    } else if (sort === 'area_asc') {
      areaIcon.className = 'bi bi-sort-numeric-up text-primary fw-bold';
    } else {
      areaIcon.className = 'bi bi-arrow-down-up small text-muted';
    }
  }

  const tbody = document.getElementById('oopt-table-body');
  const info = document.getElementById('oopt-pagination-info');
  const prevBtn = document.getElementById('oopt-prev-page');
  const nextBtn = document.getElementById('oopt-next-page');

  if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted"><span class="spinner-border spinner-border-sm"></span> Загрузка...</td></tr>';

  try {
    const query = new URLSearchParams({ 
      page: String(page), 
      limit: String(ooptLimit), 
      search: search, 
      sig: sig,
      status: status,
      region: region 
    });
    if (sort && sort !== 'default') {
      query.set('sort', sort);
    }
    if (ooptPotaOnly) {
      query.set('pota', 'in_pota');
    }
    const res = await fetch('/api/admin/oopt?' + query.toString());
    const data = await res.json();

    if (!data.rows || data.rows.length === 0) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted">Ничего не найдено</td></tr>';
      if (info) info.textContent = '0 записей';
      if (prevBtn) prevBtn.disabled = true;
      if (nextBtn) nextBtn.disabled = true;
      return;
    }

    if (info) info.textContent = 'Стр. ' + data.page + ' из ' + data.totalPages + ' (всего ' + Number(data.total).toLocaleString('ru-RU') + ')';
    if (prevBtn) prevBtn.disabled = data.page <= 1;
    if (nextBtn) nextBtn.disabled = data.page >= data.totalPages;

    const rowsHtml = data.rows.map(function(r) {
      var sigBadge = r.sig === 'federal'
        ? '<span class="badge text-white" style="background:#6f42c1 !important">🏛️ Федеральное</span>'
        : r.sig === 'regional'
        ? '<span class="badge bg-success">🌲 Региональное</span>'
        : '<span class="badge bg-warning text-dark">🏡 Местное</span>';

      var isReorg = r.is_reorganized || (r.status && r.status.toLowerCase().includes('реорганизован'));
      var isPlanned = r.status && (r.status.toLowerCase().includes('перспектив') || r.status.toLowerCase().includes('проектируем'));
      var reorgBadge = '';
      if (isReorg) {
        reorgBadge = ' <span class="badge bg-warning text-dark border border-warning ms-1" title="Территория реорганизована или ликвидирована"><i class="bi bi-exclamation-triangle-fill"></i> Реорганизован</span>';
        if (r.parent_pota) {
          reorgBadge += ' <a href="https://next.pota.app/park/' + r.parent_pota.reference + '" target="_blank" class="badge bg-info text-dark text-decoration-none ms-1" title="' + escapeHtmlClient(r.parent_pota.notes || r.parent_pota.name) + '"><i class="bi bi-diagram-3"></i> В составе ' + r.parent_pota.reference + '</a>';
        }
      }
      var plannedBadge = isPlanned
        ? ' <span class="badge bg-info text-dark border border-info ms-1" title="Проектируемая / перспективная ООПТ"><i class="bi bi-clock-history"></i> Проектируемый</span>'
        : '';

      var potaBadge = '';
      if (r.pota_ref) {
        potaBadge = ' <a href="https://next.pota.app/park/' + r.pota_ref + '" target="_blank" class="badge bg-success text-decoration-none ms-1" title="' + escapeHtmlClient(r.pota_name || '') + '"><i class="bi bi-check-circle-fill"></i> В POTA: ' + r.pota_ref + '</a>';
      } else if (r.pota_status === 'submitted') {
        potaBadge = ' <span class="badge bg-primary text-white ms-1" title="В очереди подачи. ' + (r.pota_submitted_by ? 'Подал: ' + escapeHtmlClient(r.pota_submitted_by) : '') + (r.pota_submitted_at ? ' (' + r.pota_submitted_at.slice(0, 10) + ')' : '') + '"><i class="bi bi-clock-history"></i> В очереди</span>';
      }

      var placeholderBadge = (r.nid > 66061 && (!r.rusoir_url || r.rusoir_url.includes('карта.оцзк')))
        ? ' <span class="badge bg-warning text-dark border border-warning ms-1" title="Используется ссылка-заглушка на карту Минприроды (нет прямого паспорта)"><i class="bi bi-link-45deg"></i> Заглушка ссылки</span>'
        : '';

      var parentRefAttr = (r.parent_pota && r.parent_pota.reference) ? r.parent_pota.reference : '';
      var parentNameAttr = (r.parent_pota && r.parent_pota.name) ? escapeHtmlClient(r.parent_pota.name) : '';
      var parentNotesAttr = (r.parent_pota && r.parent_pota.notes) ? escapeHtmlClient(r.parent_pota.notes) : '';

      var submitterBtn;
      if (r.pota_restricted) {
        submitterBtn = '<button type="button" class="btn btn-sm btn-outline-secondary disabled" title="Приём заявок для данного региона временно приостановлен комитетом POTA"><i class="bi bi-slash-circle"></i> Недоступно для POTA</button>';
      } else if (r.pota_ref) {
        submitterBtn = '<button type="button" class="btn btn-sm btn-outline-success open-submitter-btn" data-nid="' + r.nid + '" data-title="' + escapeHtmlClient(r.title) + '" data-category="' + escapeHtmlClient(r.category || '') + '" data-sig="' + escapeHtmlClient(r.sig_display || '') + '" data-ate="' + escapeHtmlClient(r.ate || '') + '" data-rf-subjects="' + escapeHtmlClient(r.rf_subjects || '') + '" data-international-status="' + escapeHtmlClient(r.international_status || '') + '" data-lat="' + (r.lat || '') + '" data-lon="' + (r.lon || '') + '" data-area="' + (r.area || '') + '" data-status="' + escapeHtmlClient(r.status || '') + '" data-profile="' + escapeHtmlClient(r.profile || '') + '" data-pota-ref="' + r.pota_ref + '" data-pota-name="' + escapeHtmlClient(r.pota_name || '') + '" data-rusoir-url="' + (r.rusoir_url || '') + '" data-is-reorganized="' + (isReorg ? 'true' : 'false') + '" data-parent-ref="' + parentRefAttr + '" data-parent-name="' + parentNameAttr + '" data-parent-notes="' + parentNotesAttr + '"><i class="bi bi-check2-circle"></i> Уже в POTA (' + r.pota_ref + ')</button>';
      } else {
        submitterBtn = '<button type="button" class="btn btn-sm btn-outline-success open-submitter-btn" data-nid="' + r.nid + '" data-title="' + escapeHtmlClient(r.title) + '" data-category="' + escapeHtmlClient(r.category || '') + '" data-sig="' + escapeHtmlClient(r.sig_display || '') + '" data-ate="' + escapeHtmlClient(r.ate || '') + '" data-rf-subjects="' + escapeHtmlClient(r.rf_subjects || '') + '" data-international-status="' + escapeHtmlClient(r.international_status || '') + '" data-lat="' + (r.lat || '') + '" data-lon="' + (r.lon || '') + '" data-area="' + (r.area || '') + '" data-status="' + escapeHtmlClient(r.status || '') + '" data-profile="' + escapeHtmlClient(r.profile || '') + '" data-pota-ref="" data-pota-name="" data-rusoir-url="' + (r.rusoir_url || '') + '" data-is-reorganized="' + (isReorg ? 'true' : 'false') + '" data-parent-ref="' + parentRefAttr + '" data-parent-name="' + parentNameAttr + '" data-parent-notes="' + parentNotesAttr + '"><i class="bi bi-pencil-square"></i> 📋 Подготовить заявку POTA</button>';
      }

      return '<tr>' +
        '<td><code>' + r.nid + '</code></td>' +
        '<td><strong>' + escapeHtmlClient(r.title) + '</strong>' + reorgBadge + plannedBadge + potaBadge + placeholderBadge + '</td>' +
        '<td>' + sigBadge + '</td>' +
        '<td><small>' + escapeHtmlClient(r.category || '') + '</small></td>' +
        '<td><small class="text-muted">' + escapeHtmlClient(r.ate || '') + '</small></td>' +
        '<td>' + (r.area ? Number(r.area).toLocaleString('ru-RU') + ' га' : '—') + '</td>' +
        '<td><div class="d-inline-flex align-items-center gap-1">' + submitterBtn + (' <button type="button" class="btn btn-sm btn-outline-info btn-oopt-diagnostics" data-nid="' + r.nid + '"' + (r.pota_ref ? ' data-ref="' + r.pota_ref + '"' : '') + ' title="Инспектор сопоставления"><i class="bi bi-search"></i></button>') + (r.pota_ref ? ' <button type="button" class="btn btn-sm btn-outline-danger btn-oopt-unlink" data-nid="' + r.nid + '" data-ref="' + r.pota_ref + '" title="Отвязать ООПТ от ' + r.pota_ref + '"><i class="bi bi-scissors"></i></button>' : '') + '</div></td>' +
      '</tr>';
    }).join('');

    if (tbody) tbody.innerHTML = rowsHtml;
  } catch (err) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center text-danger">Ошибка: ' + err.message + '</td></tr>';
  }
}

var ooptTabEl = document.getElementById('list-oopt-list');
if (ooptTabEl) {
  ooptTabEl.addEventListener('shown.bs.tab', async function() {
    await ensureAdminTabLoaded('oopt');
    loadAdminOopt(1);
  });
}

// Tab persistence across page reloads (F5) via URL hash
var initialHash = window.location.hash;
if (initialHash) {
  var targetNav = document.querySelector('#list-tab a[href="' + initialHash + '"]');
  if (targetNav) {
    var bsTabInstance = bootstrap.Tab.getOrCreateInstance(targetNav);
    bsTabInstance.show();
  }
}

document.querySelectorAll('#list-tab a').forEach(function(navLink) {
  navLink.addEventListener('shown.bs.tab', function(evt) {
    var href = evt.target.getAttribute('href');
    if (href) history.replaceState(null, null, href);
  });
});

// If OOPT tab is active on initial load, fetch immediately
if (window.location.hash === '#list-oopt' || (document.getElementById('list-oopt') && document.getElementById('list-oopt').classList.contains('active'))) {
  ensureAdminTabLoaded('oopt').then(() => loadAdminOopt(1));
}

var ooptSearchTimer;
function initOoptTabControls() {
  if (typeof initOoptModalControls === 'function') initOoptModalControls();
  if (typeof initOoptModalExtraControls === 'function') initOoptModalExtraControls();
  if (typeof initOoptSubmitterCopyControls === 'function') initOoptSubmitterCopyControls();
  if (window.__ooptTabControlsInit) return;
  window.__ooptTabControlsInit = true;
var ooptSearchEl = document.getElementById('oopt-search-input');
if (ooptSearchEl) {
  ooptSearchEl.addEventListener('input', function() {
    clearTimeout(ooptSearchTimer);
    ooptSearchTimer = setTimeout(function() { loadAdminOopt(1); }, 350);
  });
}

var ooptSigEl = document.getElementById('oopt-sig-select');
if (ooptSigEl) {
  ooptSigEl.addEventListener('change', function() {
    loadAdminOopt(1);
  });
}

var ooptStatusEl = document.getElementById('oopt-status-select');
if (ooptStatusEl) {
  ooptStatusEl.addEventListener('change', function() {
    var cardReorg = document.getElementById('card-filter-reorg');
    var reorgLabel = document.getElementById('reorg-filter-label');
    if (cardReorg) {
      if (ooptStatusEl.value === 'reorganized') {
        cardReorg.classList.add('border', 'border-3', 'border-warning', 'shadow');
        if (reorgLabel) reorgLabel.textContent = '(вкл)';
      } else {
        cardReorg.classList.remove('border', 'border-3', 'border-warning', 'shadow');
        if (reorgLabel) reorgLabel.textContent = '(все)';
      }
    }
    loadAdminOopt(1);
  });
}

var cardFilterReorg = document.getElementById('card-filter-reorg');
if (cardFilterReorg) {
  cardFilterReorg.addEventListener('click', function() {
    var statusSelect = document.getElementById('oopt-status-select');
    if (!statusSelect) return;
    if (statusSelect.value === 'reorganized') {
      statusSelect.value = '';
    } else {
      statusSelect.value = 'reorganized';
    }
    statusSelect.dispatchEvent(new Event('change'));
  });
}

var ooptRegionEl = document.getElementById('oopt-region-select');
if (ooptRegionEl) {
  ooptRegionEl.addEventListener('change', function() {
    loadAdminOopt(1);
  });
}

var ooptSortEl = document.getElementById('oopt-sort-select');
if (ooptSortEl) {
  ooptSortEl.addEventListener('change', function() {
    loadAdminOopt(1);
  });
}

var thOoptArea = document.getElementById('th-oopt-area');
if (thOoptArea) {
  thOoptArea.addEventListener('click', function() {
    var sortSelect = document.getElementById('oopt-sort-select');
    if (!sortSelect) return;
    if (sortSelect.value === 'area_desc') {
      sortSelect.value = 'area_asc';
    } else if (sortSelect.value === 'area_asc') {
      sortSelect.value = 'default';
    } else {
      sortSelect.value = 'area_desc';
    }
    loadAdminOopt(1);
  });
}

var cardFilterPota = document.getElementById('card-filter-pota');
if (cardFilterPota) {
  cardFilterPota.addEventListener('click', function() {
    ooptPotaOnly = !ooptPotaOnly;
    var label = document.getElementById('pota-filter-label');
    if (ooptPotaOnly) {
      cardFilterPota.classList.add('border', 'border-3', 'border-warning', 'shadow');
      if (label) label.textContent = '(вкл)';
    } else {
      cardFilterPota.classList.remove('border', 'border-3', 'border-warning', 'shadow');
      if (label) label.textContent = '(все)';
    }
    loadAdminOopt(1);
  });
}

var ooptPrevEl = document.getElementById('oopt-prev-page');
if (ooptPrevEl) {
  ooptPrevEl.addEventListener('click', function() {
    if (ooptCurrentPage > 1) loadAdminOopt(ooptCurrentPage - 1);
  });
}

var ooptNextEl = document.getElementById('oopt-next-page');
if (ooptNextEl) {
  ooptNextEl.addEventListener('click', function() {
    loadAdminOopt(ooptCurrentPage + 1);
  });
}

var btnSyncOopt = document.getElementById('btn-sync-oopt');
if (btnSyncOopt) {
  btnSyncOopt.addEventListener('click', async function() {
    btnSyncOopt.disabled = true;
    btnSyncOopt.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Синхронизация...';
    try {
      var res = await fetch('/api/admin/oopt/sync', { method: 'POST' });
      var data = await res.json();
      if (res.ok && data.success) {
        var sourceNote = data.fromBackup
          ? ' (восстановлено из локального оффлайн-снапшота, т.к. внешний сервер Минприроды заблокирован для ДЦ)'
          : ' (напрямую с официального сервера карта.оцзк.рф)';
        var changesNote = '';
        if (!data.fromBackup && (data.insertedCount || data.changedCount || data.boundariesMarkedForRefresh)) {
          changesNote = ' Новых: ' + (data.insertedCount || 0) +
            ', изменено: ' + (data.changedCount || 0) +
            ', границ помечено на перекачку: ' + (data.boundariesMarkedForRefresh || 0) + '.';
        }
        Swal.fire({ 
          icon: data.fromBackup ? 'info' : 'success', 
          title: data.fromBackup ? 'Оффлайн-синхронизация!' : 'Успешно!', 
          text: 'Синхронизировано ' + Number(data.count).toLocaleString('ru-RU') + ' объектов ООПТ РФ' + sourceNote + '!' + changesNote
        });
        loadAdminOoptStats();
        loadAdminOopt(1);
      } else {
        Swal.fire({ icon: 'error', title: 'Ошибка', text: data.error || 'Ошибка синхронизации' });
      }
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'Ошибка', text: e.message });
    } finally {
      btnSyncOopt.disabled = false;
      btnSyncOopt.innerHTML = '<i class="bi bi-arrow-repeat"></i> Синхронизировать с карта.оцзк.рф';
    }
  });
}

async function handleSyncPotaParks(btn, defaultHtml) {
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Синхронизация...';
  try {
    var res = await fetch('/api/admin/pota/sync', { method: 'POST' });
    var data = await res.json();
    if (res.ok && data.success) {
      if (typeof Swal !== 'undefined') {
        Swal.fire({
          icon: 'success',
          title: 'Успешно!',
          html: 'Синхронизировано <b>' + data.ruCount + '</b> парков РФ (' + data.regionalEntries + ' с мультирегионами)!<br>Привязано к ООПТ: <b>' + data.matched + '</b> объектов.'
        });
      } else {
        alert('✅ Синхронизировано ' + data.ruCount + ' парков РФ (' + data.regionalEntries + ' с мультирегионами)!');
      }
      if (typeof loadRegionsData === 'function') loadRegionsData();
      if (typeof loadAdminOoptStats === 'function') loadAdminOoptStats();
      if (typeof loadAdminOopt === 'function') loadAdminOopt(1);
    } else {
      if (typeof Swal !== 'undefined') {
        Swal.fire({ icon: 'error', title: 'Ошибка', text: data.error || 'Ошибка синхронизации' });
      } else {
        alert('Ошибка: ' + (data.error || 'Ошибка синхронизации'));
      }
    }
  } catch (e) {
    if (typeof Swal !== 'undefined') {
      Swal.fire({ icon: 'error', title: 'Ошибка', text: e.message });
    } else {
      alert('Ошибка: ' + e.message);
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = defaultHtml;
  }
}

var btnSyncPotaOopt = document.getElementById('btn-sync-pota-oopt');
if (btnSyncPotaOopt) {
  btnSyncPotaOopt.addEventListener('click', function() {
    handleSyncPotaParks(btnSyncPotaOopt, '<i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать парки POTA');
  });
}

var btnHarvestBoundaries = document.getElementById('btn-harvest-boundaries');
if (btnHarvestBoundaries) {
  btnHarvestBoundaries.addEventListener('click', async function() {
    btnHarvestBoundaries.disabled = true;
    try {
      var statusRes = await fetch('/api/admin/oopt/boundaries/status');
      var st = await statusRes.json();
      if (!statusRes.ok) throw new Error(st.error || 'Не удалось получить статус границ');

      var lastRunText = st.lastRunAt ? ('<div class="text-muted small mt-1">Последний запуск: ' + new Date(st.lastRunAt).toLocaleString('ru-RU') + '</div>') : '';
      var runningBadge = st.isRunning ? '<div class="alert alert-warning py-1 px-2 small mt-2 mb-0">⏳ Сборщик уже работает в фоне прямо сейчас.</div>' : '';

      var dialogRes = await Swal.fire({
        title: 'Пересбор границ ООПТ',
        html:
          '<div class="text-start small">' +
            '<div>• Всего в кэше: <b>' + Number(st.totalCached || 0).toLocaleString('ru-RU') + '</b> (полигонов: <b>' + Number(st.withGeometry || 0).toLocaleString('ru-RU') + '</b>)</div>' +
            '<div>• Недостаёт парков POTA: <b>' + Number(st.missingPota || 0).toLocaleString('ru-RU') + '</b></div>' +
            '<div>• Помечено на обновление (<code>needs_refresh</code>): <b>' + Number(st.needsRefresh || 0).toLocaleString('ru-RU') + '</b></div>' +
            '<div>• Устарело (&gt;' + (st.staleDays || 45) + ' дн.): <b>' + Number(st.staleCount || 0).toLocaleString('ru-RU') + '</b></div>' +
            lastRunText +
            runningBadge +
            '<hr class="my-2"/>' +
            '<label class="form-label fw-semibold mb-1">Режим обновления:</label>' +
            '<select id="swal-boundary-mode" class="form-select form-select-sm">' +
              '<option value="pending">Только недостающие, изменённые и устаревшие (рекомендуется)</option>' +
              '<option value="force_pota">Принудительно перекачать все границы парков POTA</option>' +
              '<option value="force_all">Принудительно перекачать все закешированные границы ООПТ</option>' +
            '</select>' +
            '<div class="text-muted mt-1" style="font-size:11px;">Выкачка идёт бережными батчами по 30 объектов с паузами, чтобы не нагружать карта.оцзк.рф.</div>' +
          '</div>',
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Запустить пересбор',
        cancelButtonText: 'Отмена',
        preConfirm: function() {
          var sel = document.getElementById('swal-boundary-mode');
          return sel ? sel.value : 'pending';
        }
      });

      if (!dialogRes.isConfirmed) return;
      var mode = dialogRes.value || 'pending';
      var forceAll = mode !== 'pending';
      var scope = mode === 'force_all' ? 'all' : 'pota';

      btnHarvestBoundaries.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Запуск...';
      var postRes = await fetch('/api/admin/oopt/boundaries/harvest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceAll: forceAll, scope: scope, batchSize: 30, delayMs: 2500 })
      });
      var postData = await postRes.json();
      if (!postRes.ok || !postData.success) {
        throw new Error(postData.error || 'Ошибка запуска сборщика');
      }

      var msgParts = [];
      if (postData.markedForRefresh > 0) {
        msgParts.push('Помечено в очередь на обновление: <b>' + Number(postData.markedForRefresh).toLocaleString('ru-RU') + '</b>.');
      }
      if (postData.started) {
        msgParts.push('Запущен внеочередной батч (' + postData.batchSize + ' объектов) с паузами.');
      } else if (postData.alreadyRunning) {
        msgParts.push('Сборщик уже выполняется в фоне и подхватит обновлённую очередь.');
      }
      Swal.fire({
        icon: 'success',
        title: 'Пересбор границ запущен',
        html: msgParts.join('<br/>')
      });
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'Ошибка', text: e.message });
    } finally {
      btnHarvestBoundaries.disabled = false;
      btnHarvestBoundaries.innerHTML = '<i class="bi bi-bounding-box"></i> Пересбор границ';
    }
  });
}
}

// Smart Parser per Manu R2BBX's instruction
var ruToEnMap = {
  'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
  'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
  'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
  'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
  'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
};

function transliterateClient(str) {
  return (str || '').split('').map(function(c) {
    var lower = c.toLowerCase();
    var mapped = ruToEnMap[lower];
    if (mapped === undefined) return c;
    return c === c.toUpperCase() ? (mapped.charAt(0).toUpperCase() + mapped.slice(1)) : mapped;
  }).join('');
}

var BUREAUCRATIC_PATTERNS = [
  /федерального государственного автономного образовательного учреждения высшего образования/gi,
  /федерального государственного автономного образовательного учреждения высшего профессионального образования/gi,
  /федерального государственного автономного образовательного учреждения/gi,
  /федерального государственного автономного научного учреждения/gi,
  /федерального государственного автономного учреждения/gi,
  /федерального государственного бюджетного образовательного учреждения высшего образования/gi,
  /федерального государственного бюджетного образовательного учреждения высшего профессионального образования/gi,
  /федерального государственного бюджетного образовательного учреждения/gi,
  /федерального государственного бюджетного научного учреждения/gi,
  /федерального государственного бюджетного учреждения науки/gi,
  /федерального государственного бюджетного учреждения/gi,
  /федерального государственного казенного учреждения/gi,
  /государственного бюджетного образовательного учреждения высшего образования/gi,
  /государственного бюджетного образовательного учреждения высшего профессионального образования/gi,
  /государственного бюджетного образовательного учреждения/gi,
  /государственного образовательного учреждения высшего профессионального образования/gi,
  /государственного образовательного учреждения/gi,
  /государственного бюджетного учреждения/gi,
  /государственного казенного учреждения/gi,
  /государственного автономного учреждения/gi,
  /федерального бюджетного учреждения/gi,
  /федерального автономного учреждения/gi,
  /федерального казенного учреждения/gi,
  /федерального государственного автономного/gi,
  /федерального государственного бюджетного/gi,
  /федерального государственного казенного/gi,
  /федерального государственного/gi,
  /государственного бюджетного/gi,
  /государственного автономного/gi,
  /государственного казенного/gi,
  /высшего профессионального образования/gi,
  /высшего образования/gi,
  /образовательного учреждения/gi,
  /научного учреждения/gi,
  /бюджетного учреждения/gi,
  /автономного учреждения/gi,
  /казенного учреждения/gi,
  /обособленного подразделения/gi,
  /структурного подразделения/gi,
  /федерального исследовательского центра/gi,
  /исследовательского центра/gi,
  /научного центра/gi,
  /Сибирского отделения Российской академии наук/gi,
  /Дальневосточного отделения Российской академии наук/gi,
  /Уральского отделения Российской академии наук/gi,
  /Российской академии наук/gi,
  /Российской академии медицинских наук/gi,
  /Российской академии сельскохозяйственных наук/gi
];

var CATEGORY_PREFIXES_CLIENT = [
  'Государственный природный биосферный заповедник',
  'Государственный природный заповедник',
  'Государственный природный заказник',
  'Государственный ландшафтный заказник',
  'Национальный природный парк',
  'Национальный парк',
  'Природный парк',
  'Памятник природы',
  'Охраняемый природный ландшафт',
  'Учебный Ботанический сад',
  'Учебный ботанический сад',
  'Главный ботанический сад',
  'Главного ботанического сада',
  'Ботанический сад-институт',
  'Дендрологический парк и ботанический сад',
  'Дендрологический парк',
  'Дендрологический сад',
  'Ботанический сад',
  'Дендрарий',
  'Чебоксарский филиал'
];

function deduceOoptCategoryClient(rawTitle, category) {
  if (category && category.trim()) return category.trim();
  var t = (rawTitle || '').toLowerCase();
  if (t.indexOf('ботанический сад') !== -1 || t.indexOf('дендрологический') !== -1) return 'дендрологический парк и ботанический сад';
  if (t.indexOf('национальный парк') !== -1) return 'национальный парк';
  if (t.indexOf('биосферный заповедник') !== -1) return 'государственный природный биосферный заповедник';
  if (t.indexOf('заповедник') !== -1) return 'государственный природный заповедник';
  if (t.indexOf('заказник') !== -1) return 'государственный природный заказник';
  if (t.indexOf('памятник природы') !== -1) return 'памятник природы';
  if (t.indexOf('природный парк') !== -1) return 'природный парк';
  return 'ООПТ';
}

var RAW_GEOGRAPHIC_TERMS_CLIENT = [
  // 1. Specific multi-word landscape combinations
  ['лесная балка', 'Wooded Ravine'],
  ['степная балка', 'Steppe Ravine'],
  ['каменная балка', 'Rocky Ravine'],
  ['черная балка|чёрная балка', 'Black Ravine'],
  ['крутая балка', 'Steep Ravine'],
  ['глубокая балка', 'Deep Ravine'],
  ['сухая балка', 'Dry Ravine'],
  ['широкая балка', 'Broad Ravine'],
  ['долгая балка', 'Long Ravine'],
  ['сосновый бор', 'Pine Forest'],
  ['красный бор', 'Krasny Bor'],
  ['зеленый остров|зелёный остров', 'Green Island'],
  ['белое озеро', 'White Lake'],
  ['черное озеро|чёрное озеро', 'Black Lake'],
  ['святой источник', 'Holy Spring'],
  ['русский лес', 'Russian Forest'],
  ['три брата', 'Three Brothers'],
  ['дикое поле', 'Wild Field'],

  // 2. Prepositional phrases with settlements & locations
  ['у села|у с\.', 'near the Village of'],
  ['у деревни|у д\.', 'near the Village of'],
  ['у поселка|у посёлка|у пос\.|у п\.', 'near the Settlement of'],
  ['у города|у г\.', 'near'],
  ['в окрестностях', 'in the Vicinity of'],
  ['в районе', 'in the Area of'],
  ['в пойме', 'in the Floodplain of'],
  ['в устье', 'at the Mouth of'],
  ['в истоке', 'at the Headwaters of'],
  ['в бухте', 'in Bay'],
  ['в губе', 'in Bay'],
  ['на реке|на р\.', 'on the River'],
  ['на озере|на оз\.', 'on Lake'],
  ['на острове|на о-ве|на о\.', 'on Island'],
  ['на косе', 'on Spit'],
  ['на мысе', 'at Cape'],

  // 3. Known cities / urban forests / geographic adjectives
  ['химкинск(ом|ий|ого|ому|ая|ое|их)', 'Khimki'],
  ['битцевск(ом|ий|ого|ому|ая|ое|их)', 'Bitsevsky'],
  ['измайловск(ом|ий|ого|ому|ая|ое|их)', 'Izmaylovsky'],
  ['сокольническ(ом|ий|ого|ому|ая|ое|их)', 'Sokolniki'],
  ['авачинск(ой|ая|ую|ом|ий)', 'Avacha'],
  ['семеновск(ой|ая|ую|ом|ий|ое)', 'Semenovskaya'],
  ['ловозерск(ом|ий|ого|ому|ая|ое)', 'Lovozero'],
  ['никельск(ом|ий|ого|ому|ая|ое)', 'Nikel'],

  // 4. Prepositions (strictly Cyrillic-safe)
  ['вокруг', 'around'],
  ['между', 'between'],
  ['вблизи|возле|около|близ', 'near'],
  ['у(?=[ \\s]+[а-яёА-ЯЁ])', 'near'],
  ['во|в(?=[ \\s]+[а-яёА-ЯЁ])', 'in'],
  ['на(?=[ \\s]+[а-яёА-ЯЁ])', 'on'],
  ['под(?=[ \\s]+[а-яёА-ЯЁ])', 'near'],
  ['при(?=[ \\s]+[а-яёА-ЯЁ])', 'at'],
  ['со|с(?=[ \\s]+[а-яёА-ЯЁ])', 'with'],

  // 5. Parks and recreation
  ['лесопарк(а|е|ом|у)?', 'Forest Park'],
  ['парк(а|е|ом|у)?', 'Park'],
  ['сад(а|е|ом|у|ы)?', 'Garden'],
  ['дендрари(й|я|е|ем)', 'Arboretum'],
  ['ботаническ(ий|ая|ое|ого|ом)', 'Botanical'],

  // 6. Ravines, depressions, water bodies
  ['балк(а|и|е|у|ой)', 'Ravine'],
  ['овраг(а|е|ом|у|и)?', 'Ravine'],
  ['ложбин(а|ы|е|у)', 'Hollow'],
  ['пойм(а|ы|е|у)', 'Floodplain'],
  ['стариц(а|ы|е|у)', 'Oxbow Lake'],
  ['исток(а|е|ом|у)?', 'Headwaters'],
  ['усть(е|я|ем)', 'Mouth'],
  ['водопад(а|е|ом|у|ы)?', 'Waterfall'],
  ['родник(а|е|ом|у|и|ов)?', 'Spring'],
  ['источник(а|е|ом|у|и|ов)?', 'Spring'],
  ['ключ(а|е|ом|у|и|ей)?', 'Spring'],
  ['гейзер(а|е|ом|у|ы)?', 'Geyser'],
  ['водохранилищ(е|а|ем)', 'Reservoir'],
  ['пруд(а|е|ом|у|ы)?', 'Pond'],
  ['озер(о|а|е|ом|ёра)', 'Lake'],
  ['речк(а|и|е|у|ой)', 'Stream'],
  ['рек(а|и|е|у|ой)', 'River'],
  ['руче(й|я|е|ем|и)', 'Brook'],
  ['болот(о|а|е|ом)', 'Bog'],
  ['торфяник(а|е|ом|у)?', 'Peat Bog'],
  ['мох|мхи', 'Moss'],
  ['бухт(а|ы|е|у|ой)', 'Bay'],
  ['губ(а|ы|е|у|ой)', 'Bay'],
  ['залив(а|е|ом|у)?', 'Bay'],
  ['пролив(а|е|ом|у)?', 'Strait'],
  ['лиман(а|е|ом|у)?', 'Liman'],
  ['кос(а|ы|е|у|ой)', 'Spit'],
  ['мыс(а|е|ом|у)?', 'Cape'],
  ['остров(а|е|ом|у)?', 'Island'],
  ['полуостров(а|е|ом|у)?', 'Peninsula'],
  ['берег(а|у|е|ом)?', 'Shore'],
  ['побережь(е|я|ем)', 'Coast'],

  // 7. Mountains, rocks, geological
  ['гор(а|ы|е|у|ой)', 'Mountain'],
  ['хребет|хребта', 'Ridge'],
  ['гряд(а|ы|е|у)', 'Ridge'],
  ['увал(а|е|ом|у|ы)?', 'Ridge'],
  ['сопк(а|и|е|у)', 'Sopka'],
  ['скал(а|ы|е|у|ой)', 'Rock'],
  ['камень|камн(и|я|ем)', 'Stone'],
  ['пещер(а|ы|е|у)', 'Cave'],
  ['грот(а|е|ом|у|ы)?', 'Grotto'],
  ['утёс|утес(а|е|ом|у|ы)?', 'Cliff'],
  ['обнажени(е|я|ем)', 'Outcrop'],
  ['разрез(а|е|ом|у)?', 'Exposure'],
  ['каньон(а|е|ом|у)?', 'Canyon'],
  ['ущель(е|я|ем)', 'Gorge'],
  ['теснин(а|ы|е|у)', 'Gorge'],
  ['перевал(а|е|ом|у)?', 'Pass'],
  ['холм(а|е|ом|у|ы)?', 'Hill'],
  ['курган(а|е|ом|у|ы)?', 'Kurgan'],
  ['провал(а|е|ом|у)?', 'Sinkhole'],
  ['воронк(а|и|е|у)', 'Sinkhole'],

  // 8. Forest & Vegetation
  ['дубрав(а|ы|е|у)', 'Oak Grove'],
  ['дуб(а|е|ом|у|ы|ов)?', 'Oak'],
  ['сосн(а|ы|е|у|ой)', 'Pine'],
  ['берёз(а|ы|е|у)|берез(а|ы|е|у)', 'Birch'],
  ['лиственниц(а|ы|е|у)', 'Larch'],
  ['кедр(а|е|ом|у|ы|ов)?', 'Cedar'],
  ['кедровник(а|е|ом|у)?', 'Cedar Forest'],
  ['ель|ели|елью', 'Spruce'],
  ['ельник(а|е|ом|у)?', 'Spruce Forest'],
  ['пихт(а|ы|е|у)', 'Fir'],
  ['пихтарник(а|е|ом|у)?', 'Fir Forest'],
  ['лип(а|ы|е|у)', 'Linden'],
  ['липняк(а|е|ом|у)?', 'Linden Grove'],
  ['ольх(а|ы|е|у)', 'Alder'],
  ['ив(а|ы|е|у)', 'Willow'],
  ['можжевельник(а|е|ом|у)?', 'Juniper'],
  ['тисс?|тиссов(ый|ая|ое|ые|ом)', 'Yew'],
  ['рощ(а|и|е|у|ей)', 'Grove'],
  ['бор(а|е|ом|у)?', 'Pine Forest'],
  ['лес(а|е|ом|у)?', 'Forest'],
  ['массив(а|е|ом|у)?', 'Massif'],
  ['насаждени(я|й|ям)', 'Forest Stand'],
  ['посадк(и|ок|ам)', 'Plantations'],
  ['культур(ы|ах)', 'Plantations'],
  ['дач(а|и|е|у)', 'Forestry Estate'],
  ['лесничеств(о|а|е|ом)', 'Forestry'],
  ['лесхоз(а|е|ом)?', 'Forest Enterprise'],
  ['луг(а|е|ом|у|ов)?', 'Meadow'],
  ['степ(ь|и|ью)', 'Steppe'],
  ['дюн(а|ы|е|у)', 'Dune'],
  ['песк(и|ов|ам)', 'Sands'],
  ['урочищ(е|а|ем)', 'Tract'],
  ['участок|участка', 'Site'],
  ['пол(е|я|ем|ях|ей)', 'Field'],

  // 9. Common adjectives
  ['дик(ий|ая|ое|ие|ом|их)', 'Wild'],
  ['лесной|лесная|лесное|лесные|лесном', 'Forest'],
  ['горный|горная|горное|горные|горном', 'Mountain'],
  ['степной|степная|степное|степные|степном', 'Steppe'],
  ['приозерн(ый|ая|ое|ые|ом)', 'Lakeside'],
  ['приморск(ий|ая|ое|ие|ом)', 'Seaside'],
  ['приречн(ый|ая|ое|ые|ом)', 'Riverside'],
  ['заозерн(ый|ая|ое|ые|ом)', 'Zaozerny'],
  ['северн(ый|ая|ое|ые|ом)', 'Northern'],
  ['южн(ый|ая|ое|ые|ом)', 'Southern'],
  ['восточн(ый|ая|ое|ые|ом)', 'Eastern'],
  ['западн(ый|ая|ое|ые|ом)', 'Western'],
  ['центральн(ый|ая|ое|ые|ом)', 'Central'],
  ['верхн(ий|яя|ее|ие|ем)', 'Upper'],
  ['нижн(ий|яя|ее|ие|ем)', 'Lower'],
  ['средн(ий|яя|ее|ие|ем)', 'Middle'],
  ['больш(ой|ая|ое|ие|ом)', 'Great'],
  ['мал(ый|ая|ое|ые|ом)', 'Small'],
  ['бел(ый|ая|ое|ые|ом)', 'White'],
  ['черн(ый|ая|ое|ые|ом)|чёрн(ый|ая|ое|ые|ом)', 'Black'],
  ['красн(ый|ая|ое|ые|ом)', 'Red'],
  ['зелен(ый|ая|ое|ые|ом)|зелён(ый|ая|ое|ые|ом)', 'Green'],
  ['син(ий|яя|ее|ие|ем)', 'Blue'],
  ['голуб(ой|ая|ое|ые|ом)', 'Blue'],
  ['золот(ой|ая|ое|ые|ом)', 'Golden'],
  ['серебрян(ый|ая|ое|ые|ом)', 'Silver'],
  ['свят(ой|ая|ое|ые|ом)', 'Holy'],
  ['каменн(ый|ая|ое|ые|ом)', 'Stone'],
  ['песчан(ый|ая|ое|ые|ом)', 'Sandy'],
  ['торфян(ой|ая|ое|ые|ом)', 'Peat'],
  ['глубок(ий|ая|ое|ие|ом)', 'Deep'],
  ['крут(ой|ая|ое|ые|ом)', 'Steep'],
  ['широк(ий|ая|ое|ие|ом)', 'Broad'],
  ['долг(ий|ая|ое|ие|ом)', 'Long'],
  ['сух(ой|ая|ое|ые|ом)', 'Dry'],
  ['чист(ый|ая|ое|ые|ом)', 'Pure'],
  ['ясн(ый|ая|ое|ые|ом)', 'Bright'],
  ['тепл(ый|ая|ое|ые|ом)|тёпл(ый|ая|ое|ые|ом)', 'Warm'],
  ['холодн(ый|ая|ое|ые|ом)', 'Cold'],
  ['минеральн(ый|ая|ое|ые|ом|ых)', 'Mineral'],
  ['целебн(ый|ая|ое|ые|ом)', 'Healing'],
  ['древн(ий|яя|ее|ие|ем)', 'Ancient'],
  ['реликтов(ый|ая|ое|ые|ом)', 'Relict'],

  // 10. Academic & Institutional
  ['государственн(ый|ая|ое|ые|ого|ому|ом)', 'State'],
  ['федеральн(ый|ая|ое|ые|ого|ому|ом)', 'Federal'],
  ['университет(а|у|ом|е)?', 'University'],
  ['институт(а|у|ом|е)?', 'Institute'],
  ['академи(я|и|ю|ей)', 'Academy'],
  ['аграрн(ый|ая|ое|ые|ого|ому|ом)', 'Agrarian'],
  ['политехническ(ий|ая|ое|ие|ого|ому|ом)', 'Polytechnic'],
  ['медицинск(ий|ая|ое|ие|ого|ому|ом)', 'Medical'],
  ['педагогическ(ий|ая|ое|ие|ого|ому|ом)', 'Pedagogical'],
  ['технологическ(ий|ая|ое|ие|ого|ому|ом)', 'Technological'],
  ['приволжск(ий|ая|ое|ие|ого|ому|ом)', 'Volga Region']
];

var GEOGRAPHIC_TERMS_CLIENT = RAW_GEOGRAPHIC_TERMS_CLIENT.map(function(item) {
  return [new RegExp('(?<![а-яёА-ЯЁa-zA-Z0-9])(' + item[0] + ')(?![а-яёА-ЯЁa-zA-Z0-9])', 'gi'), item[1]];
});

function getEnglishSuffixClient(category) {
  var c = (category || '').toLowerCase();
  if (c.indexOf('морск') !== -1) return 'State Marine Reserve';
  if (c.indexOf('биосферн') !== -1) return 'UNESCO Biosphere Reserve';
  if (c.indexOf('памятник природы') !== -1 || c.indexOf('памятные природные места') !== -1) return 'Natural Monument';
  if (c.indexOf('ботанический сад') !== -1 || c.indexOf('дендрологический') !== -1 || c.indexOf('дендрарий') !== -1) return 'Botanical Gardens';
  if (c.indexOf('национальный парк') !== -1) {
    if (c.indexOf('резерват') !== -1 || c.indexOf('reserve') !== -1) return 'National Park Reserve';
    if (c.indexOf('абориген') !== -1 || c.indexOf('aboriginal') !== -1) return 'National Park Aboriginal';
    return 'National Park';
  }
  if (c.indexOf('природно-исторический') !== -1 || c.indexOf('исторический парк') !== -1 || c.indexOf('историко-природный') !== -1) return 'National Historical Park';
  if (c.indexOf('ландшафтный заказник') !== -1 || c.indexOf('особо охраняемый природный ландшафт') !== -1) return 'Landscape Reserve';
  if (c.indexOf('заповедник') !== -1) return 'State Nature Preserve';
  if (c.indexOf('заказник') !== -1) return 'State Natural Reserve';
  if (c.indexOf('охраняемый природный ландшафт') !== -1) return 'Protected Landscape Area';
  if (c.indexOf('охраняемый ландшафт') !== -1) return 'Protected Landscape';
  if (c.indexOf('ресурсный резерват') !== -1) return 'Reserve';
  if (c.indexOf('природный резерват') !== -1) return 'Nature Conservation Reserve';
  if (c.indexOf('резерват') !== -1) return 'Reserve';
  if (c.indexOf('садово-паркового искусства') !== -1 || c.indexOf('ландшафтный парк') !== -1) return 'Landscape Park';
  if (c.indexOf('лесной парк') !== -1) return c.indexOf('государственный') !== -1 ? 'State Forest Park' : 'Park';
  if (c.indexOf('природный парк') !== -1 || c.indexOf('парковая зона') !== -1) return 'Nature Park';
  if (c.indexOf('рекреационная зона') !== -1 || c.indexOf('природная рекреационная') !== -1 || c.indexOf('ландшафтно-рекреационный') !== -1 || c.indexOf('территория рекреационного') !== -1) return 'Nature Recreational Area';
  if (c.indexOf('туристско-рекреацион') !== -1) return 'Recreation Site';
  if (c.indexOf('уникальное озеро') !== -1 || c.indexOf('озеро') !== -1) return 'National Lakeshore';
  if (c.indexOf('природный комплекс') !== -1) return 'Nature and Landscape Complex';
  if (c.indexOf('особо ценная территория') !== -1) return 'Area of Outstanding Natural Beauty';
  if (c.indexOf('экологический коридор') !== -1) return 'Ecological Site';
  if (c.indexOf('охраняемый природный объект') !== -1) return 'Protected Area';
  if (c.indexOf('зона покоя') !== -1) return 'Nature Reserve';
  if (c.indexOf('ландшафт') !== -1) return 'Protected Landscape';
  return 'State Natural Reserve';
}

function getDxEntityClient(regionName, title) {
  var r = (regionName || '').toLowerCase();
  var t = (title || '').toLowerCase();

  if (r.indexOf('калининград') !== -1 || t.indexOf('калининград') !== -1) return 'Kaliningrad (RU)';
  if (t.indexOf('франца-иосифа') !== -1 || t.indexOf('франца иосифа') !== -1 || t.indexOf('земля франца') !== -1 || r.indexOf('франца-иосифа') !== -1) {
    return 'Franz Josef Land (RU)';
  }

  var asiaticPatterns = [
    /(?<![а-яёa-z0-9])свердловск/i,
    /(?<![а-яёa-z0-9])челябинск/i,
    /(?<![а-яёa-z0-9])курганск/i,
    /(?<![а-яёa-z0-9])тюмен/i,
    /(?<![а-яёa-z0-9])ханты-мансий/i,
    /(?<![а-яёa-z0-9])югр/i,
    /(?<![а-яёa-z0-9])ямало-ненец/i,
    /(?<![а-яёa-z0-9])томск/i,
    /(?<![а-яёa-z0-9])омск/i,
    /(?<![а-яёa-z0-9])новосибирск/i,
    /(?<![а-яёa-z0-9])кемеров/i,
    /(?<![а-яёa-z0-9])алтай/i,
    /(?<![а-яёa-z0-9])красноярск/i,
    /(?<![а-яёa-z0-9])хакас/i,
    /(?<![а-яёa-z0-9])тыв/i,
    /(?<![а-яёa-z0-9])тув/i,
    /(?<![а-яёa-z0-9])иркутск/i,
    /(?<![а-яёa-z0-9])бурят/i,
    /(?<![а-яёa-z0-9])забайкал/i,
    /(?<![а-яёa-z0-9])якут/i,
    /(?<![а-яёa-z0-9])саха(?![а-яёa-z0-9]*лин)/i,
    /(?<![а-яёa-z0-9])амурск/i,
    /(?<![а-яёa-z0-9])хабаровск/i,
    /(?<![а-яёa-z0-9])приморск/i,
    /(?<![а-яёa-z0-9])еврейск/i,
    /(?<![а-яёa-z0-9])магадан/i,
    /(?<![а-яёa-z0-9])чукот/i,
    /(?<![а-яёa-z0-9])камчат/i,
    /(?<![а-яёa-z0-9])сахалин/i
  ];

  for (var i = 0; i < asiaticPatterns.length; i++) {
    if (asiaticPatterns[i].test(r)) return 'Asiatic Russia (RU)';
  }
  return 'European Russia (RU)';
}

var REGION_TO_POTA_LOCATION_CLIENT = {
  'ставрополь': 'RU-ST',
  'москва': 'RU-MC',
  'московская': 'RU-MS',
  'санкт-петербург': 'RU-SP',
  'ленинградская': 'RU-LN',
  'краснодарский': 'RU-KD',
  'калининградская': 'RU-KN',
  'ростовская': 'RU-RO',
  'волгоградская': 'RU-VG',
  'воронежская': 'RU-VR',
  'самарская': 'RU-SA',
  'саратовская': 'RU-SR',
  'нижегородская': 'RU-NZ',
  'татарстан': 'RU-TT',
  'башкортостан': 'RU-BK',
  'крым': 'RU-CR',
  'севастополь': 'RU-SE',
  'дагестан': 'RU-DA',
  'чечен': 'RU-CN',
  'ингушет': 'RU-IN',
  'кабардино-балкар': 'RU-KB',
  'карачаево-черкес': 'RU-KC',
  'северная осетия': 'RU-NO',
  'адыгея': 'RU-AD',
  'калмыкия': 'RU-KL',
  'астраханская': 'RU-AS',
  'архангельская': 'RU-AR',
  'мурманская': 'RU-MM',
  'вологодская': 'RU-VO',
  'карелия': 'RU-KI',
  'коми': 'RU-KO',
  'новгородская': 'RU-NG',
  'псковская': 'RU-PS',
  'тверская': 'RU-TV',
  'ярославская': 'RU-YS',
  'костромская': 'RU-KT',
  'ивановская': 'RU-IV',
  'владимирская': 'RU-VL',
  'рязанская': 'RU-RZ',
  'тульская': 'RU-TL',
  'калужская': 'RU-KG',
  'смоленская': 'RU-SM',
  'брянская': 'RU-BR',
  'орловская': 'RU-OL',
  'липецкая': 'RU-LP',
  'тамбовская': 'RU-TB',
  'белгородская': 'RU-BL',
  'курская': 'RU-KS',
  'пензенская': 'RU-PZ',
  'ульяновская': 'RU-UL',
  'кировская': 'RU-KV',
  'чуваш': 'RU-CV',
  'марий эл': 'RU-ME',
  'мордовия': 'RU-MR',
  'удмурт': 'RU-UD',
  'пермский': 'RU-PE',
  'оренбургская': 'RU-OB',
  'свердловская': 'RU-SV',
  'челябинская': 'RU-CL',
  'курганская': 'RU-KU',
  'тюменская': 'RU-TY',
  'ханты-мансийский': 'RU-KM',
  'ямало-ненецкий': 'RU-YN',
  'ненецкий': 'RU-NN',
  'земля франца-иосифа': 'RU-FJ',
  'русская арктика': 'RU-FJ',
  'франца-иосифа': 'RU-FJ',
  'новосибирская': 'RU-NS',
  'омская': 'RU-OM',
  'томская': 'RU-TO',
  'кемеровская': 'RU-KE',
  'алтайский': 'RU-AL',
  'алтай': 'RU-GA',
  'красноярский': 'RU-KX',
  'хакасия': 'RU-KK',
  'тыва': 'RU-TU',
  'иркутская': 'RU-IK',
  'бурятия': 'RU-BU',
  'забайкальский': 'RU-ZB',
  'сахалинская': 'RU-SL',
  'сахалин': 'RU-SL',
  'саха': 'RU-SK',
  'якутия': 'RU-SK',
  'еврейская': 'RU-YV',
  'амурская': 'RU-AM',
  'хабаровский': 'RU-KH',
  'приморский': 'RU-PR',
  'магаданская': 'RU-MG',
  'чукотский': 'RU-CK',
  'камчатский': 'RU-KQ'
};

var REGION_LOCATION_ENTRIES_CLIENT = Object.entries(REGION_TO_POTA_LOCATION_CLIENT).sort(function(a, b) {
  return b[0].length - a[0].length;
});

function getPotaLocationCodeClient(regionStr) {
  if (!regionStr) return '';
  var parts = regionStr.split(/[,;/]+/).map(function(s) { return s.trim().toLowerCase(); });
  var found = [];
  for (var i = 0; i < parts.length; i++) {
    for (var j = 0; j < REGION_LOCATION_ENTRIES_CLIENT.length; j++) {
      var entry = REGION_LOCATION_ENTRIES_CLIENT[j];
      var kw = entry[0];
      var code = entry[1];
      var regex = new RegExp('(^|[^а-яёa-z0-9])' + kw, 'i');
      if (regex.test(parts[i])) {
        if (found.indexOf(code) === -1) found.push(code);
        break;
      }
    }
  }
  return found.join(', ');
}

function cleanOoptNameClient(rawTitle, category) {
  var name = (rawTitle || '').trim();

  for (var i = 0; i < BUREAUCRATIC_PATTERNS.length; i++) {
    name = name.replace(BUREAUCRATIC_PATTERNS[i], ' ');
  }
  name = name.replace(/\s+/g, ' ').trim();

  for (var j = 0; j < CATEGORY_PREFIXES_CLIENT.length; j++) {
    var p = CATEGORY_PREFIXES_CLIENT[j];
    if (name.toLowerCase().indexOf(p.toLowerCase()) === 0) {
      var rem = name.substring(p.length).trim().replace(/^[-–—,: ]+/, '').trim();
      if (rem.length > 2) {
        name = rem;
        break;
      }
    }
  }

  var quoteMatch = name.match(/["«]([^"»]+)["»]/);
  if (quoteMatch && quoteMatch[1].length > 3) {
    var beforeQuote = name.substring(0, quoteMatch.index).trim().replace(/^[-–—,: ]+/, '').trim();
    var afterQuote = name.substring(quoteMatch.index + quoteMatch[0].length).trim().replace(/^[-–—,: ]+/, '').trim();

    if (afterQuote && (afterQuote.indexOf('им.') !== -1 || afterQuote.toLowerCase().indexOf('имени') !== -1 || afterQuote.toLowerCase().indexOf('в честь') !== -1)) {
      name = quoteMatch[1].trim() + ' ' + afterQuote;
    } else if (!beforeQuote || beforeQuote.length < 5 || /^(при|на|базе|отделения|института|центра)\b/i.test(beforeQuote)) {
      name = quoteMatch[1].trim();
    } else if (beforeQuote.indexOf('им.') !== -1 || beforeQuote.toLowerCase().indexOf('имени') !== -1) {
      name = beforeQuote + ' (' + quoteMatch[1].trim() + ')';
    } else {
      name = quoteMatch[1].trim();
    }
  }

  name = name.replace(/["«]/g, '').replace(/["»]/g, '')
    .replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2 $3')
    .replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2')
    .replace(/Московского государственного университета/gi, 'МГУ')
    .replace(/Московский государственный университет/gi, 'МГУ')
    .replace(/имени М\.?В\.?\s*Ломоносова/gi, 'им. М. В. Ломоносова')
    .replace(/имени\s+/gi, 'им. ')
    .replace(/\s+/g, ' ')
    .trim();

  for (var k = 0; k < CATEGORY_PREFIXES_CLIENT.length; k++) {
    var p2 = CATEGORY_PREFIXES_CLIENT[k];
    if (name.toLowerCase().indexOf(p2.toLowerCase()) === 0) {
      var rem2 = name.substring(p2.length).trim().replace(/^[-–—,: ]+/, '').trim();
      if (rem2.length > 2) {
        name = rem2;
        break;
      }
    }
  }

  return name.replace(/^[-–—,: ]+/, '').trim();
}

function translateOoptNameToEnglishClient(cleanName, category) {
  var s = cleanName;
  s = s.replace(/Биологического факультета МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU Faculty of Biology')
       .replace(/МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU')
       .replace(/МГУ/g, 'MSU')
       .replace(/БИН РАН/g, 'BIN RAS')
       .replace(/РАН/g, 'RAS')
       .replace(/СО РАН/g, 'SB RAS')
       .replace(/Петра Великого/gi, 'Peter the Great');

  s = s.replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2 $3');
  s = s.replace(/([А-ЯЁA-Z]\.)\s*([А-ЯЁA-Z][а-яёa-z]+)/g, '$1 $2');

  s = s.replace(/(?:^|\s)(?:имени|им\.)\s+/gi, ' named after ');
  s = s.replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?(?:ов|ев|ёв|ин))а(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1');
  s = s.replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?)ского(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1ский');
  s = s.replace(/(named after\s+[А-ЯЁA-Z]\.\s*(?:[А-ЯЁA-Z]\.\s*)?[А-ЯЁ][а-яё]+?)кого(?![а-яёА-ЯЁa-zA-Z0-9])/gi, '$1кий');

  for (var k = 0; k < GEOGRAPHIC_TERMS_CLIENT.length; k++) {
    s = s.replace(GEOGRAPHIC_TERMS_CLIENT[k][0], GEOGRAPHIC_TERMS_CLIENT[k][1]);
  }

  var en = transliterateClient(s);
  en = en.replace(/skogo\b/gi, 'sky')
         .replace(/skoy\b/gi, 'skaya')
         .replace(/skom\b/gi, 'sky')
         .replace(/skogo gosudarstvennogo\b/gi, 'State')
         .replace(/gosudarstvennogo\b/gi, 'State')
         .replace(/pedagogicheskogo\b/gi, 'Pedagogical')
         .replace(/universiteta\b/gi, 'University')
         .replace(/instituta\b/gi, 'Institute');

  var words = en.split(/\s+/).map(function(w, idx) {
    if (!w) return '';
    var lower = w.toLowerCase();
    if (idx > 0 && ['in', 'on', 'near', 'at', 'with', 'between', 'around', 'of', 'the', 'and', 'a', 'an', 'named', 'after'].indexOf(lower) !== -1) {
      return lower;
    }
    return w.charAt(0).toUpperCase() + w.slice(1);
  });

  return words.join(' ').replace(/\s+/g, ' ').trim();
}

function transliterateOnlyClient(cleanName) {
  if (!cleanName) return '';
  var s = cleanName.replace(/["«]/g, '').replace(/["»]/g, '').trim();

  s = s.replace(/Биологического факультета МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU Faculty of Biology')
       .replace(/МГУ им\.? М\.?В\.?\s*Ломоносова/gi, 'MSU')
       .replace(/МГУ/g, 'MSU')
       .replace(/БИН РАН/g, 'BIN RAS')
       .replace(/РАН/g, 'RAS')
       .replace(/СО РАН/g, 'SB RAS');

  var en = transliterateClient(s);

  en = en.split(' ').map(function(w) {
    return w ? (w.charAt(0).toUpperCase() + w.slice(1)) : '';
  }).join(' ').trim();

  return en.replace(/\s+/g, ' ').trim();
}

function levenshteinClient(a, b) {
  var m = a.length, n = b.length;
  var dp = [];
  for (var i = 0; i <= m; i++) {
    dp[i] = [];
    for (var j = 0; j <= n; j++) dp[i][j] = 0;
    dp[i][0] = i;
  }
  for (var j = 0; j <= n; j++) dp[0][j] = j;
  for (var i = 1; i <= m; i++) {
    for (var j = 1; j <= n; j++) {
      var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function normalizeForSimClient(str) {
  if (!str) return '';
  return str.toLowerCase()
    .replace(/[-'"’_]/g, ' ')
    .replace(/(?:skiy|skij|skyy|sky|ski)(?=[ 	]|$)/g, 'ski')
    .replace(/(?:yy|iy|ij|y|i)(?=[ 	]|$)/g, 'i')
    .replace(/shch/g, 'sh')
    .replace(/kh/g, 'h')
    .replace(/ts|tc/g, 'c')
    .replace(/ya|ia|ja/g, 'ya')
    .replace(/yu|iu|ju/g, 'yu')
    .replace(/zh/g, 'z')
    .replace(/ch/g, 'c')
    .replace(/[ 	]+/g, '')
    .trim();
}

function areNamesSubstantiallyIdenticalClient(a, b) {
  if (!a || !b) return false;
  var lowA = a.toLowerCase().trim();
  var lowB = b.toLowerCase().trim();
  if (lowA === lowB) return true;
  var normA = normalizeForSimClient(lowA);
  var normB = normalizeForSimClient(lowB);
  if (normA === normB) return true;
  var maxLen = Math.max(lowA.length, lowB.length);
  if (maxLen > 0) {
    var dist = levenshteinClient(lowA, lowB);
    var sim = 1 - (dist / maxLen);
    if (sim >= 0.75) return true;
  }
  var normMaxLen = Math.max(normA.length, normB.length);
  if (normMaxLen >= 4) {
    var normDist = levenshteinClient(normA, normB);
    if (normDist <= 2) return true;
  }
  return false;
}

function formatDualParkNameClient(cleanName, category) {
  if (!cleanName) return '';
  var translated = translateOoptNameToEnglishClient(cleanName, category);
  var transliterated = transliterateOnlyClient(cleanName);

  if (translated && transliterated && translated.toLowerCase() !== transliterated.toLowerCase()) {
    if (translated.indexOf('(') === -1) {
      if (areNamesSubstantiallyIdenticalClient(translated, transliterated)) {
        return translated;
      }
      var words = translated.trim().split(/s+/).filter(Boolean);
      // Per Manu R2BBX: if translated name is long (> 3 words or > 30 characters), use translation only
      if (words.length > 3 || translated.length > 30) {
        return translated;
      }
      return translated + ' (' + transliterated + ')';
    }
  }
  return translated || transliterated || '';
}

function cleanClusterNameClient(name) {
  if (!name || typeof name !== 'string') return '';
  var s = name
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&laquo;|&raquo;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .trim();

  var quoteMatch = s.match(/^(?:участок|кластер|сектор|зона|часть|территория|отделение)?[ 	]*["«]([^"»]+)["»]$/i);
  if (quoteMatch && quoteMatch[1].trim()) {
    s = quoteMatch[1].trim();
  } else {
    var stripped = s.replace(/^(?:участок|кластер|сектор|зона|часть|территория|отделение)[ 	]*(?:№|n|#|no.?)?[ 	]*[-–—:]?[ 	]*/i, '').trim();
    if (stripped && !/^(?:[0-9]+|[ivx]+|[a-zа-я](?:-[0-9]+)?)$/i.test(stripped)) {
      s = stripped;
    }
  }

  var trailingStripped = s.replace(/[ 	]+(?:участок|кластер|сектор|зона|часть|территория|отделение)$/i, '').trim();
  if (trailingStripped && !/^(?:№|n|#|no.?)?[ 	]*[-–—]?$/i.test(trailingStripped)) {
    s = trailingStripped;
  }

  s = s.replace(/^["'«]+|["'»]+$/g, '').trim();
  return s;
}

function isGenericClusterNameClient(name) {
  if (!name || typeof name !== 'string') return true;
  var cleaned = cleanClusterNameClient(name);
  var s = cleaned.trim().toLowerCase();
  if (!s || s === 'название' || s === 'участок' || s === 'кластер' || s === 'сектор' || s === 'зона' || s === 'часть') return true;
  if (/^[0-9]+$/.test(s)) return true;
  if (/^[0-9]+-(?:й|ой|ий|ый)[ 	]+(?:участок|кластер|сектор)$/i.test(s)) return true;
  if (/^(?:участок|кластер|сектор|зона|часть|территория|отделение)[ 	]*(?:№|n|#|no.?)?[ 	]*[-–—]?[ 	]*(?:[0-9]+|[ivx]+|[a-zа-я](?:-[0-9]+)?)?$/i.test(s)) {
    return true;
  }
  return false;
}

function getUchastokWordClient(count) {
  var mod100 = count % 100;
  var mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) return count + ' участков';
  if (mod10 === 1) return count + ' участок';
  if (mod10 >= 2 && mod10 <= 4) return count + ' участка';
  return count + ' участков';
}

function isSameOrOverlappingRegionClient(regionA, regionB) {
  if (!regionA || !regionB) return false;
  var getStems = function(str) {
    return String(str).toLowerCase()
      .replace(/(?:^|s)г.?s+/g, ' ')
      .split(/[,;\n()]+/)
      .map(function(s) {
        return s.replace(/(республика|край|область|автономный|округ|город|федеральный|значения)/g, '').trim();
      })
      .filter(function(s) { return s.length >= 3; });
  };
  var stemsA = getStems(regionA);
  var stemsB = getStems(regionB);
  for (var i = 0; i < stemsA.length; i++) {
    for (var j = 0; j < stemsB.length; j++) {
      var a = stemsA[i];
      var b = stemsB[j];
      if ((a.indexOf('омск') !== -1 || b.indexOf('омск') !== -1) && (a.indexOf('томск') !== -1 || b.indexOf('томск') !== -1 || a.indexOf('костром') !== -1 || b.indexOf('костром') !== -1)) {
        continue;
      }
      var isYamalA = a.indexOf('ямал') !== -1 || a.indexOf('долган') !== -1;
      var isYamalB = b.indexOf('ямал') !== -1 || b.indexOf('долган') !== -1;
      if (isYamalA !== isYamalB && (a.indexOf('ненец') !== -1 || b.indexOf('ненец') !== -1)) {
        continue;
      }
      if (a.indexOf(b) !== -1 || b.indexOf(a) !== -1) {
        return true;
      }
    }
  }
  return false;
}

function formatClarificationClient(profile, status, area, nestedOopt, rawTitle, cleanName, nid, parentPota, clusterCount, clusters, region) {
  var parts = [];
  if (status && status !== 'действующий') {
    if (status === 'реорганизованный') {
      parts.push('⚠️ Реорганизован' + (parentPota && parentPota.reference ? (' (в составе ' + parentPota.reference + ')') : ''));
    } else {
      parts.push('Статус: ' + status);
    }
  }

  // 1. Profile and Area of the OOPT being submitted (ALWAYS in first place per Manu R2BBX)
  if (profile) parts.push('Профиль: ' + profile);
  if (area) parts.push('Площадь: ' + Number(area).toLocaleString('ru-RU') + ' га');

  // 2. Clusters (Priority 2 per Manu R2BBX: "Далее сверять кластерность - и если 2+ - тоже писать")
  var cCount = Number(clusterCount) || 0;
  var cList = [];
  if (Array.isArray(clusters)) {
    cList = clusters;
  } else if (typeof clusters === 'string' && clusters.trim()) {
    try {
      cList = JSON.parse(clusters);
    } catch (_) {}
  }
  if (cCount >= 2 || cList.length >= 2) {
    var effectiveCount = Math.max(cCount, cList.length);
    var validClusters = cList
      .map(function(c) {
        return {
          name: cleanClusterNameClient(c ? c.name : ''),
          area: c ? c.area : ''
        };
      })
      .filter(function(c) { return c && c.name && c.name.toLowerCase() !== 'название' && c.name.trim().length > 0; });

    var currentText = parts.join('. ');
    var maxClusterLen = Math.max(0, 255 - (currentText ? currentText.length + 2 : 0));
    var prefix = 'Кластерность: ' + getUchastokWordClient(effectiveCount);
    var clusterPart = prefix;

    var hasDistinctNames = validClusters.some(function(c) { return !isGenericClusterNameClient(c.name); });

    if (hasDistinctNames && validClusters.length > 0) {
      // 1. Try with cluster names and areas (if all clusters fit within maxClusterLen)
      var candWithArea = prefix + ' (' + validClusters.map(function(c) {
        var name = (c.name || '').trim();
        if (!c.area) return name;
        var a = String(c.area).trim();
        if (!a) return name;
        var withGa = /га$/i.test(a) ? a : (a + ' га');
        return name + ' ' + withGa;
      }).join(', ') + ')';

      if (candWithArea.length <= maxClusterLen) {
        clusterPart = candWithArea;
      } else {
        // 2. Try with names only (if all clusters fit within maxClusterLen)
        var candNamesOnly = prefix + ' (' + validClusters.map(function(c) { return (c.name || '').trim(); }).join(', ') + ')';
        if (candNamesOnly.length <= maxClusterLen) {
          clusterPart = candNamesOnly;
        } else {
          // 3. If full list does not fit within 255 chars, IGNORE the list completely per Manu R2BBX!
          clusterPart = prefix;
        }
      }
    }
    parts.push(clusterPart);
  }

  // 3. Additional: Nested OOPTs (Priority 3 per Manu R2BBX: count of nested OOPTs, e.g. "В границах ООПТ: ## иных ООПТ")
  var nestedList = [];
  if (Array.isArray(nestedOopt)) {
    nestedList = nestedOopt;
  } else if (typeof nestedOopt === 'string' && nestedOopt.trim()) {
    try {
      nestedList = JSON.parse(nestedOopt);
    } catch (_) {
      nestedList = nestedOopt.split(/[,;\n]+/).map(function(s) { return { name: s.trim() }; }).filter(function(x) { return x.name; });
    }
  }

  var selfTitle = (rawTitle || '').toLowerCase().trim();
  var selfClean = (cleanName || '').toLowerCase().trim();
  var selfNid = nid ? Number(nid) : null;

  var validNested = (nestedList || []).filter(function(n) {
    var name = typeof n === 'string' ? n : (n.name || n.title || '');
    var cleanN = name.toLowerCase().trim();
    var nNid = (typeof n === 'object' && n.nid) ? Number(n.nid) : null;
    if (selfNid && nNid && selfNid === nNid) return false;
    if (cleanN && (cleanN === selfTitle || cleanN === selfClean)) return false;
    return !!cleanN;
  });

  if (validNested.length > 0) {
    var count = validNested.length;
    var mod10 = count % 10;
    var mod100 = count % 100;
    var countWord = count + ' иных ООПТ';
    if (mod100 < 11 || mod100 > 14) {
      if (mod10 === 1) {
        countWord = count + ' иная ООПТ';
      }
    }
    var curText = parts.join('. ');
    var remSpace = 255 - (curText ? curText.length + 2 : 0);
    var nestedCand = 'В границах ООПТ: ' + countWord;
    if (nestedCand.length <= remSpace) {
      parts.push(nestedCand);
    }
  }

  var text = parts.join('. ');
  if (text.length > 255) {
    text = text.substring(0, 252).trim() + '...';
  }
  return text;
}

function epsg3857ToWgs84Client(x, y) {
  var numX = Number(x);
  var numY = Number(y);
  if (isNaN(numX) || isNaN(numY)) return { lat: null, lon: null };
  var lon = Number(((numX / 20037508.34) * 180).toFixed(4));
  var lat = (numY / 20037508.34) * 180;
  lat = Number(((180 / Math.PI) * (2 * Math.atan(Math.exp((lat * Math.PI) / 180)) - Math.PI / 2)).toFixed(4));
  return { lat: lat, lon: lon };
}

function parseOoptForSubmitter(rawTitle, category, sigDisplay, ate, lat, lon, nid, area, status, profile, nestedOopt, parentPota, clusterCount, clusters, rfSubjects, internationalStatus) {
  var detectedCategory = deduceOoptCategoryClient(rawTitle, category);
  var cleanName = cleanOoptNameClient(rawTitle, detectedCategory);
  var nameEn = formatDualParkNameClient(cleanName, detectedCategory);
  var statusEn = getEnglishSuffixClient(detectedCategory);
  if (statusEn === 'State Biosphere Nature Reserve' ||
      (rawTitle && /биосферн/i.test(rawTitle)) ||
      (category && /биосферн/i.test(category)) ||
      (internationalStatus && /биосферн|юнеско|unesco/i.test(internationalStatus))) {
    statusEn = 'UNESCO Biosphere Reserve';
  }
  var catDisplay = detectedCategory.charAt(0).toUpperCase() + detectedCategory.slice(1);

  var fullStatus = sigDisplay ? (catDisplay + ' (' + sigDisplay + ' значение)') : catDisplay;
  var region = rfSubjects || ate || '';
  if (region.indexOf('(') !== -1) region = region.split('(')[0].trim();

  var dxEntity = getDxEntityClient(region, rawTitle);
  var locationCode = getPotaLocationCodeClient(region);

  var numNid = parseInt(nid, 10);
  var isNextgisArchived = !isNaN(numNid) && numNid > 66061;
  var siteUrl = 'https://карта.оцзк.рф/';
  if (nid) {
    if (!isNextgisArchived) {
      siteUrl = 'https://ooptaari.nextgis.ru/node/' + nid;
    } else {
      siteUrl = 'https://карта.оцзк.рф/';
    }
  }

  var latVal = (lat !== null && lat !== undefined && lat !== '' && !isNaN(Number(lat))) ? Number(lat).toFixed(4) : '';
  var lonVal = (lon !== null && lon !== undefined && lon !== '' && !isNaN(Number(lon))) ? Number(lon).toFixed(4) : '';
  if (latVal && lonVal && (Math.abs(Number(latVal)) > 90 || Math.abs(Number(lonVal)) > 180)) {
    var wgs = epsg3857ToWgs84Client(lonVal, latVal);
    if (wgs.lat !== null && wgs.lon !== null) {
      latVal = wgs.lat.toFixed(4);
      lonVal = wgs.lon.toFixed(4);
    }
  }

  var clarifyText = formatClarificationClient(profile, status, area, nestedOopt, rawTitle, cleanName, nid, parentPota, clusterCount, clusters, region);

  return {
    nid: nid,
    name: cleanName,
    nameEn: nameEn,
    statusEn: statusEn,
    status: fullStatus,
    dxEntity: dxEntity,
    locationCode: locationCode,
    region: region,
    lat: latVal,
    lon: lonVal,
    site: siteUrl,
    isNextgisArchived: isNextgisArchived,
    clarification: clarifyText
  };
}

function updateSubmitterPreview() {
  var name = document.getElementById('subm-name').value;
  var nameEn = document.getElementById('subm-name-en').value;
  var statusEn = document.getElementById('subm-status-en').value;
  var status = document.getElementById('subm-status').value;
  var dxEntity = document.getElementById('subm-dx-entity')?.value || '';
  var locationCode = document.getElementById('subm-location-code')?.value || '';
  var region = document.getElementById('subm-region').value;
  var lat = document.getElementById('subm-lat').value;
  var lon = document.getElementById('subm-lon').value;
  var site = document.getElementById('subm-site').value;
  var clarify = document.getElementById('subm-clarify').value;

  // Update character counter
  var counterEl = document.getElementById('subm-clarify-counter');
  if (counterEl) {
    var len = clarify.length;
    counterEl.textContent = len + ' / 255';
    if (len > 255) {
      counterEl.className = 'badge bg-danger font-monospace';
    } else if (len > 220) {
      counterEl.className = 'badge bg-warning text-dark font-monospace';
    } else {
      counterEl.className = 'badge bg-light text-secondary border font-monospace';
    }
  }

  var lines = [
    'Название парка/ООПТ: ' + name,
    'Название для POTA (EN): ' + nameEn,
    'Статус ООПТ для POTA (EN): ' + statusEn,
    'Статус (парк/ООПТ и т.п.): ' + status,
    'DX Entity: ' + dxEntity,
    'Локация POTA: ' + locationCode,
    'Регион России: ' + region,
    'Координата первая с яндекс-карт: ' + lat,
    'Координата вторая: ' + lon,
    'Сайт объекта, ссылка: ' + site,
    'Уточнение (не обязательно): ' + clarify
  ];
  var text = lines.join(String.fromCharCode(10));
  document.getElementById('subm-preview').textContent = text;

  var yandexLink = document.getElementById('subm-yandex-link');
  var yandexText = document.getElementById('subm-yandex-text');
  if (lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
    yandexLink.href = 'https://yandex.ru/maps/?pt=' + lon.trim() + ',' + lat.trim() + '&z=14&l=map';
    if (yandexText) yandexText.textContent = 'Проверить в Яндекс.Картах';
  } else {
    var q = (name + ' ' + region).trim();
    yandexLink.href = 'https://yandex.ru/maps/?text=' + encodeURIComponent(q);
    if (yandexText) yandexText.textContent = '🔍 Найти в Яндекс.Картах';
  }

  var rusoirLink = document.getElementById('subm-rusoir-link');
  var rusoirText = document.getElementById('subm-rusoir-text');
  if (rusoirLink) {
    if (window.__currentSubmRusoirUrl) {
      rusoirLink.href = window.__currentSubmRusoirUrl;
      if (rusoirText) rusoirText.textContent = 'RusOIR ✓';
    } else {
      rusoirLink.href = 'https://rusoir.com/search?q=' + encodeURIComponent(name);
      if (rusoirText) rusoirText.textContent = 'RusOIR';
    }
  }
  return text;
}

function initOoptModalControls() {
  if (window.__ooptModalControlsInit) return;
  window.__ooptModalControlsInit = true;
// Bind preview updates on input changes
['subm-name', 'subm-name-en', 'subm-status-en', 'subm-status', 'subm-dx-entity', 'subm-location-code', 'subm-lat', 'subm-lon', 'subm-region', 'subm-site', 'subm-clarify'].forEach(function(id) {
  var el = document.getElementById(id);
  if (el) el.addEventListener('input', updateSubmitterPreview);
  if (el && el.tagName === 'SELECT') el.addEventListener('change', updateSubmitterPreview);
});

// Quick preset buttons for clarification field
document.querySelectorAll('.clarify-preset-btn').forEach(function(btn) {
  btn.addEventListener('click', function() {
    var txt = this.getAttribute('data-text');
    var clarifyEl = document.getElementById('subm-clarify');
    if (!clarifyEl) return;
    var cur = (clarifyEl.value || '').trim();
    if (cur && !cur.includes(txt)) {
      clarifyEl.value = (cur + ' ' + txt).slice(0, 255);
    } else if (!cur) {
      clarifyEl.value = txt.slice(0, 255);
    }
    clarifyEl.dispatchEvent(new Event('input'));
  });
});

// Smart coordinate parsing & auto-split for lat/lon (Zero-backslash regexes for template literal safety)
function parseCoordString(text) {
  if (!text || typeof text !== 'string') return null;
  var s = text.trim();
  // 1. Check Yandex Maps URL: pt=lon,lat
  var ptMatch = s.match(/[?&]pt=([0-9.]+),([0-9.]+)/);
  if (ptMatch) {
    var lat = Number(parseFloat(ptMatch[2]).toFixed(4));
    var lon = Number(parseFloat(ptMatch[1]).toFixed(4));
    if (!isNaN(lat) && !isNaN(lon)) return { lat: lat, lon: lon };
  }
  // 2. Check DMS (e.g. 55°52'30"N 37°46'10"E)
  var dmsMatch = s.match(/([0-9]+)[^0-9]+([0-9]+)[^0-9]+([0-9.]+)[ "]*([NSns])[^0-9]+([0-9]+)[^0-9]+([0-9]+)[^0-9]+([0-9.]+)[ "]*([EWew])/);
  if (dmsMatch) {
    var latDms = parseInt(dmsMatch[1], 10) + parseInt(dmsMatch[2], 10)/60 + parseFloat(dmsMatch[3])/3600;
    if (dmsMatch[4].toUpperCase() === 'S') latDms = -latDms;
    var lonDms = parseInt(dmsMatch[5], 10) + parseInt(dmsMatch[6], 10)/60 + parseFloat(dmsMatch[7])/3600;
    if (dmsMatch[8].toUpperCase() === 'W') lonDms = -lonDms;
    return { lat: Number(latDms.toFixed(4)), lon: Number(lonDms.toFixed(4)) };
  }
  // 3. Russian decimal comma: "55,8821 37,7812" or "55,8821; 37,7812"
  if (/^[0-9]+,[0-9]+[ 	;]+[0-9]+,[0-9]+$/.test(s)) {
    var commaParts = s.split(/[ 	;]+/);
    var cLat = parseFloat(commaParts[0].replace(',', '.'));
    var cLon = parseFloat(commaParts[1].replace(',', '.'));
    if (!isNaN(cLat) && !isNaN(cLon)) return { lat: Number(cLat.toFixed(4)), lon: Number(cLon.toFixed(4)) };
  }
  // 4. Standard comma / space / semicolon / slash separated floats (e.g. "56.452771, 45.3898")
  var clean = s.replace(/,/g, ' ');
  var nums = clean.match(/[-+]?[0-9]+(?:[.][0-9]+)?/g);
  if (nums && nums.length >= 2) {
    var n1 = parseFloat(nums[0]);
    var n2 = parseFloat(nums[1]);
    if (!isNaN(n1) && !isNaN(n2)) {
      if (Math.abs(n1) > 90 || Math.abs(n2) > 180) {
        // EPSG:3857 Web Mercator meters detection
        var wgsA = epsg3857ToWgs84Client(n2, n1);
        var wgsB = epsg3857ToWgs84Client(n1, n2);
        var isRuA = wgsA.lat !== null && wgsA.lat >= 41 && wgsA.lat <= 82 && (wgsA.lon >= 19 || wgsA.lon <= -168);
        var isRuB = wgsB.lat !== null && wgsB.lat >= 41 && wgsB.lat <= 82 && (wgsB.lon >= 19 || wgsB.lon <= -168);
        if (isRuA && !isRuB) return wgsA;
        if (isRuB && !isRuA) return wgsB;
        if (wgsA.lat !== null && Math.abs(wgsA.lat) <= 90 && Math.abs(wgsA.lon) <= 180) return wgsA;
        if (wgsB.lat !== null && Math.abs(wgsB.lat) <= 90 && Math.abs(wgsB.lon) <= 180) return wgsB;
      }
      return { lat: Number(n1.toFixed(4)), lon: Number(n2.toFixed(4)) };
    }
  }
  return null;
}

function applySmartCoordPair(parsed) {
  if (!parsed) return false;
  var latInput = document.getElementById('subm-lat');
  var lonInput = document.getElementById('subm-lon');
  if (latInput && lonInput) {
    latInput.value = parsed.lat.toFixed(4);
    lonInput.value = parsed.lon.toFixed(4);
    updateSubmitterPreview();
    
    [latInput, lonInput].forEach(function(el) {
      el.classList.add('is-valid');
      setTimeout(function() { el.classList.remove('is-valid'); }, 2000);
    });
    return true;
  }
  return false;
}

['subm-lat', 'subm-lon'].forEach(function(id) {
  var el = document.getElementById(id);
  if (el) {
    el.addEventListener('paste', function(e) {
      var clip = e.clipboardData || window.clipboardData;
      var pasted = clip ? (clip.getData('text/plain') || clip.getData('text')) : '';
      if (pasted) {
        var parsed = parseCoordString(pasted);
        if (parsed) {
          e.preventDefault();
          applySmartCoordPair(parsed);
        }
      }
    });
    el.addEventListener('input', function(e) {
      var val = e.target.value;
      var parsed = parseCoordString(val);
      if (parsed) {
        applySmartCoordPair(parsed);
      }
    });
  }
});

// Quick POTA Type chip buttons
document.addEventListener('click', function(e) {
  var quickBtn = e.target.closest('.quick-pota-type-btn');
  if (quickBtn) {
    var t = quickBtn.getAttribute('data-type');
    if (t) {
      var input = document.getElementById('subm-status-en');
      if (input) {
        input.value = t;
        updateSubmitterPreview();
      }
    }
  }
});

// Quick switch buttons for site links
document.getElementById('btn-set-link-nextgis')?.addEventListener('click', function() {
  var nid = document.getElementById('subm-nid').value;
  var numNid = parseInt(nid, 10);
  if (nid) {
    if (!isNaN(numNid) && numNid > 66061) {
      if (Toast) Toast.fire({ icon: 'warning', title: '⚠️ Внимание: NID ' + nid + ' отсутствует в архиве NextGIS (выдаст 404)!' });
    }
    document.getElementById('subm-site').value = 'https://ooptaari.nextgis.ru/node/' + nid;
    updateSubmitterPreview();
  }
});

document.getElementById('btn-set-link-custom')?.addEventListener('click', function() {
  var input = document.getElementById('subm-site');
  if (input) {
    input.value = 'https://';
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    updateSubmitterPreview();
  }
});
}

// OOPT vs POTA Match Inspector & Manual Link / Unlink
window.openOoptDiagnostics = async function(nid, ref) {
  await ensureAdminTabLoaded('oopt');
  var modalEl = document.getElementById('modal-oopt-diagnostics');
  if (!modalEl) return;
  var modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
  if (nid !== undefined && nid !== null) document.getElementById('diag-input-nid').value = nid;
  if (ref !== undefined && ref !== null) document.getElementById('diag-input-ref').value = ref;
  modal.show();
  if (nid || ref) {
    window.runDiagnosticsFetch(document.getElementById('diag-input-nid').value, document.getElementById('diag-input-ref').value);
  }
};

window.runDiagnosticsFetch = async function(nid, ref) {
  var loadingEl = document.getElementById('diag-loading');
  var contentEl = document.getElementById('diag-content');
  if (loadingEl) loadingEl.style.display = 'block';
  if (contentEl) contentEl.style.display = 'none';

  try {
    var params = new URLSearchParams();
    if (nid) params.set('nid', String(nid).trim());
    if (ref) params.set('ref', String(ref).trim().toUpperCase());
    var res = await fetch('/api/admin/oopt/match-diagnostics?' + params.toString());
    var data = await res.json();
    if (data.error) throw new Error(data.error);

    // Verdict Alert
    var verdictEl = document.getElementById('diag-verdict-alert');
    if (verdictEl) {
      verdictEl.className = 'alert mb-3 py-2 px-3 small fw-bold ' + 
        (data.isCurrentlyMatched ? 'alert-success' : (data.scoring && data.scoring.properNameMatch && data.scoring.totalScore >= 45 ? 'alert-warning' : 'alert-secondary'));
      verdictEl.textContent = data.verdict;
    }

    // OOPT Card
    var oTitle = document.getElementById('diag-oopt-title');
    var oNidBadge = document.getElementById('diag-oopt-nid-badge');
    var oCat = document.getElementById('diag-oopt-cat');
    var oAte = document.getElementById('diag-oopt-ate');
    var oCoords = document.getElementById('diag-oopt-coords');
    var oLinks = document.getElementById('diag-oopt-links');

    if (data.oopt) {
      if (oNidBadge) oNidBadge.textContent = 'NID ' + data.oopt.nid;
      if (oTitle) oTitle.textContent = data.oopt.title;
      if (oCat) oCat.innerHTML = '<strong>Категория:</strong> ' + (data.oopt.category || 'ООПТ');
      if (oAte) oAte.innerHTML = '<strong>Регион:</strong> ' + (data.oopt.ate || '—');
      if (oCoords) oCoords.innerHTML = '<strong>Координаты:</strong> ' + (data.oopt.lat && data.oopt.lon ? data.oopt.lat.toFixed(5) + ', ' + data.oopt.lon.toFixed(5) : '<span class="text-danger">нет</span>');
      if (oLinks) {
        var siteA = data.oopt.site ? '<a href="' + data.oopt.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:11px;">NextGIS #' + data.oopt.nid + '</a>' : '';
        var boundaryBadge = data.hasBoundary === true ? '<span class="badge ms-1" style="font-size:10px; background-color:#d63384; color:#fff;">📐 Есть полигон Минприроды</span>' : (data.hasBoundary === false ? '<span class="badge bg-secondary ms-1" style="font-size:10px;">Точечный объект</span>' : '');
        oLinks.innerHTML = siteA + boundaryBadge;
      }
    } else {
      if (oNidBadge) oNidBadge.textContent = '—';
      if (oTitle) oTitle.textContent = 'Объект ООПТ не выбран';
      if (oCat) oCat.textContent = '';
      if (oAte) oAte.textContent = '';
      if (oCoords) oCoords.textContent = '';
      if (oLinks) oLinks.textContent = '';
    }

    // POTA Card
    var pName = document.getElementById('diag-pota-name');
    var pRefBadge = document.getElementById('diag-pota-ref-badge');
    var pLoc = document.getElementById('diag-pota-loc');
    var pCoords = document.getElementById('diag-pota-coords');
    var pLinks = document.getElementById('diag-pota-links');

    if (data.pota) {
      if (pRefBadge) pRefBadge.textContent = data.pota.reference;
      if (pName) pName.textContent = data.pota.name;
      if (pLoc) pLoc.innerHTML = '<strong>Регион:</strong> ' + (data.pota.region || '—');
      if (pCoords) pCoords.innerHTML = '<strong>Координаты:</strong> ' + (data.pota.lat && data.pota.lon ? data.pota.lat.toFixed(5) + ', ' + data.pota.lon.toFixed(5) : '<span class="text-danger">нет</span>');
      if (pLinks) {
        var potaCard = '<a href="https://pota.app/#/park/' + data.pota.reference + '" target="_blank" class="btn btn-xs btn-outline-success me-1" style="font-size:11px;">Карточка POTA</a>';
        var potaSite = data.pota.website ? '<a href="' + data.pota.website + '" target="_blank" class="btn btn-xs btn-outline-secondary" style="font-size:11px;">Сайт</a>' : '';
        pLinks.innerHTML = potaCard + potaSite;
      }
    } else {
      if (pRefBadge) pRefBadge.textContent = '—';
      if (pName) pName.textContent = 'Парк POTA не выбран';
      if (pLoc) pLoc.textContent = '';
      if (pCoords) pCoords.textContent = '';
      if (pLinks) pLinks.textContent = '';
    }

    // Distance Box
    var distBox = document.getElementById('diag-distance-box');
    if (distBox) {
      if (data.distanceKm !== null && data.distanceKm !== undefined) {
        var distBadgeClass = data.distanceKm <= 20 ? 'bg-success' : 'bg-danger';
        var warnText = data.distanceKm > 20 ? '<div class="text-danger fw-bold mt-1">⚠️ Превышает безопасный лимит 20 км! Автосопоставление отклонено.</div>' : '<div class="text-success small mt-1">✅ Дистанция в пределах нормы (&le; 20 км).</div>';
        distBox.innerHTML = '<div class="d-flex align-items-center gap-2">' +
          '<span class="badge ' + distBadgeClass + ' fs-6">' + data.distanceKm.toFixed(2) + ' км</span>' +
          '<span class="text-muted">(' + Math.round(data.distanceKm * 1000) + ' м)</span>' +
        '</div>' + warnText;
      } else {
        distBox.innerHTML = '<div class="text-muted">Координаты не заданы у одного из объектов.</div>';
      }
    }

    // Scoring Box
    var scoreBox = document.getElementById('diag-scoring-box');
    if (scoreBox && data.scoring) {
      var s = data.scoring;
      var passBadge = s.totalScore >= 45 ? '<span class="badge bg-success ms-1">Проходной набран</span>' : '<span class="badge bg-secondary ms-1">Ниже порога (45)</span>';
      var propBadge = s.properNameMatch ? '<span class="badge bg-success">✅ Топоним совпал</span>' : '<span class="badge bg-danger">❌ Нет совпадений топонима</span>';
      scoreBox.innerHTML = '<div class="d-flex justify-content-between align-items-center mb-1">' +
        '<span>Итоговый балл: <strong class="fs-6">' + s.totalScore + '</strong> / 45</span>' +
        '<div>' + passBadge + ' ' + propBadge + '</div>' +
      '</div>' +
      '<div class="table-responsive"><table class="table table-sm table-bordered mb-0 text-center" style="font-size:11px;">' +
        '<thead class="table-light"><tr><th>Ссылка NextGIS</th><th>Слова / Токены</th><th>Дистанция</th><th>Категория</th><th>Итого</th></tr></thead>' +
        '<tbody><tr>' +
          '<td>' + (s.urlPoints > 0 ? '+' + s.urlPoints : '0') + '</td>' +
          '<td>' + (s.nameScore > 0 ? '+' + s.nameScore : '0') + '</td>' +
          '<td>' + (s.distancePoints !== 0 ? (s.distancePoints > 0 ? '+' + s.distancePoints : s.distancePoints) : '0') + '</td>' +
          '<td>' + (s.categoryPoints > 0 ? '+' + s.categoryPoints : '0') + '</td>' +
          '<td class="fw-bold">' + s.totalScore + '</td>' +
        '</tr></tbody>' +
      '</table></div>';
    }

    // Token Table
    var tokenBox = document.getElementById('diag-tokens-matches');
    if (tokenBox) {
      if (data.tokens && data.tokens.matches && data.tokens.matches.length > 0) {
        var tRows = data.tokens.matches.map(function(tm) {
          var typeBadge = tm.isDescriptor ? '<span class="badge bg-light text-dark border">🏷️ Дескриптор</span>' : '<span class="badge bg-success">🏛️ Топоним</span>';
          return '<tr>' +
            '<td><code>' + tm.potaToken + '</code> <small class="text-muted">(' + tm.potaStem + ')</small></td>' +
            '<td><code>' + tm.ooptToken + '</code> <small class="text-muted">(' + tm.ooptStem + ')</small></td>' +
            '<td>' + typeBadge + '</td>' +
            '<td class="fw-bold text-success">+' + tm.points + '</td>' +
          '</tr>';
        }).join('');
        tokenBox.innerHTML = '<div class="table-responsive"><table class="table table-sm table-striped mb-0" style="font-size:11px;">' +
          '<thead><tr><th>Слово POTA (стемм)</th><th>Слово ООПТ (стемм)</th><th>Тип слова</th><th>Баллы</th></tr></thead>' +
          '<tbody>' + tRows + '</tbody>' +
        '</table></div>';
      } else {
        tokenBox.innerHTML = '<div class="text-muted small">Совпадающих корней слов не обнаружено. POTA слова: [' + ((data.tokens && data.tokens.pota) || []).join(', ') + '], ООПТ слова: [' + ((data.tokens && data.tokens.oopt) || []).slice(0, 8).join(', ') + '...]</div>';
      }
    }

    // Action Buttons
    var actBox = document.getElementById('diag-action-buttons');
    if (actBox) {
      actBox.innerHTML = '';
      if (data.isCurrentlyMatched && data.oopt && data.pota) {
        var btnUnlink = document.createElement('button');
        btnUnlink.className = 'btn btn-sm btn-danger';
        btnUnlink.innerHTML = '<i class="bi bi-scissors"></i> Отвязать ООПТ от ' + data.pota.reference;
        btnUnlink.onclick = function() { window.unlinkOoptAction(data.oopt.nid, data.pota.reference, true); };
        actBox.appendChild(btnUnlink);
      } else if (!data.isCurrentlyMatched && data.oopt && data.pota) {
        var btnLink = document.createElement('button');
        btnLink.className = 'btn btn-sm btn-success';
        btnLink.innerHTML = '<i class="bi bi-link-45deg"></i> Связать ООПТ #' + data.oopt.nid + ' с ' + data.pota.reference;
        btnLink.onclick = function() { window.linkOoptAction(data.oopt.nid, data.pota.reference, true); };
        actBox.appendChild(btnLink);
      }
    }

    if (contentEl) contentEl.style.display = 'block';
  } catch (err) {
    alert('Ошибка диагностики: ' + err.message);
  } finally {
    if (loadingEl) loadingEl.style.display = 'none';
  }
};

window.unlinkOoptAction = async function(nid, ref, refreshDiag) {
  if (!nid) return;
  if (typeof Swal !== 'undefined') {
    var resSwal = await Swal.fire({
      title: 'Отвязать от POTA?',
      text: 'Отвязать объект ООПТ (NID ' + nid + ') от парка POTA ' + (ref || '') + '? Точка вернётся в свободные кандидаты (серый цвет).',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc3545',
      cancelButtonColor: '#6c757d',
      confirmButtonText: 'Да, отвязать',
      cancelButtonText: 'Отмена'
    });
    if (!resSwal.isConfirmed) return;
  } else {
    var conf = confirm('Отвязать объект ООПТ (NID ' + nid + ') от парка POTA ' + (ref || '') + '?\nТочка вернётся в свободные кандидаты (серый цвет).');
    if (!conf) return;
  }

  try {
    var res = await fetch('/api/admin/oopt/unlink', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nid: nid })
    });
    var data = await res.json();
    if (data.success) {
      if (typeof Swal !== 'undefined') {
        Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Объект отвязан от POTA', timer: 2000, showConfirmButton: false });
      } else {
        alert('Успешно отвязано!');
      }
      if (refreshDiag && typeof window.runDiagnosticsFetch === 'function') {
        window.runDiagnosticsFetch(nid, ref);
      }
      if (typeof loadAdminMapPoints === 'function') {
        var curReg = typeof currentMapRegion !== 'undefined' ? currentMapRegion : '';
        loadAdminMapPoints(curReg, false);
      }
      if (typeof loadAdminOopt === 'function') {
        var curP = typeof ooptCurrentPage !== 'undefined' ? ooptCurrentPage : 1;
        loadAdminOopt(curP);
      }
      if (typeof loadAdminOoptStats === 'function') loadAdminOoptStats();
    } else {
      if (typeof Swal !== 'undefined') {
        Swal.fire({ icon: 'error', title: 'Ошибка', text: data.error || 'Не удалось отвязать' });
      } else {
        alert('Ошибка: ' + (data.error || 'Не удалось отвязать'));
      }
    }
  } catch (err) {
    if (typeof Swal !== 'undefined') {
      Swal.fire({ icon: 'error', title: 'Ошибка сети', text: err.message });
    } else {
      alert('Ошибка сети: ' + err.message);
    }
  }
};

window.linkOoptAction = async function(nid, ref, refreshDiag) {
  if (!nid) return;
  var targetRef = ref;
  if (!targetRef) {
    if (typeof Swal !== 'undefined') {
      var promptSwal = await Swal.fire({
        title: 'Связать ООПТ с POTA',
        text: 'Введите референс парка POTA (например, RU-0502):',
        input: 'text',
        inputValue: 'RU-',
        inputPlaceholder: 'RU-XXXX',
        showCancelButton: true,
        confirmButtonText: 'Связать',
        cancelButtonText: 'Отмена',
        confirmButtonColor: '#198754',
        inputValidator: function(value) {
          if (!value || !value.trim().toUpperCase().startsWith('RU-') || value.trim().length < 5) {
            return 'Введите корректный референс RU-XXXX';
          }
        }
      });
      if (!promptSwal.isConfirmed || !promptSwal.value) return;
      targetRef = promptSwal.value;
    } else {
      targetRef = prompt('Введите референс POTA (например, RU-0502):', 'RU-');
    }
  }
  if (!targetRef || !targetRef.trim()) return;
  targetRef = targetRef.trim().toUpperCase();

  try {
    var res = await fetch('/api/admin/oopt/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nid: nid, pota_ref: targetRef })
    });
    var data = await res.json();
    if (data.success) {
      if (typeof Swal !== 'undefined') {
        Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Привязано к ' + targetRef + ' (' + data.potaName + ')', timer: 2500, showConfirmButton: false });
      } else {
        alert('Успешно привязано к ' + targetRef);
      }
      if (refreshDiag && typeof window.runDiagnosticsFetch === 'function') {
        window.runDiagnosticsFetch(nid, targetRef);
      }
      if (typeof loadAdminMapPoints === 'function') {
        var curReg = typeof currentMapRegion !== 'undefined' ? currentMapRegion : '';
        loadAdminMapPoints(curReg, false);
      }
      if (typeof loadAdminOopt === 'function') {
        var curP = typeof ooptCurrentPage !== 'undefined' ? ooptCurrentPage : 1;
        loadAdminOopt(curP);
      }
      if (typeof loadAdminOoptStats === 'function') loadAdminOoptStats();
    } else {
      if (typeof Swal !== 'undefined') {
        Swal.fire({ icon: 'error', title: 'Ошибка привязки', text: data.error || 'Не удалось привязать' });
      } else {
        alert('Ошибка: ' + (data.error || 'Не удалось привязать'));
      }
    }
  } catch (err) {
    if (typeof Swal !== 'undefined') {
      Swal.fire({ icon: 'error', title: 'Ошибка сети', text: err.message });
    } else {
      alert('Ошибка сети: ' + err.message);
    }
  }
};

function initOoptModalExtraControls() {
  if (window.__ooptModalExtraInit) return;
  window.__ooptModalExtraInit = true;
document.getElementById('btn-run-diagnostics')?.addEventListener('click', function() {
  var nid = document.getElementById('diag-input-nid')?.value;
  var ref = document.getElementById('diag-input-ref')?.value;
  window.runDiagnosticsFetch(nid, ref);
});
document.getElementById('diag-input-nid')?.addEventListener('keydown', function(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    window.runDiagnosticsFetch(this.value, document.getElementById('diag-input-ref')?.value);
  }
});
document.getElementById('diag-input-ref')?.addEventListener('keydown', function(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    window.runDiagnosticsFetch(document.getElementById('diag-input-nid')?.value, this.value);
  }
});
}

// Open Submitter Modal & Diagnostics Click Delegation
document.addEventListener('click', async function(e) {
  var diagBtn = e.target.closest('.btn-oopt-diagnostics');
  if (diagBtn) {
    var nid = diagBtn.getAttribute('data-nid') || '';
    var ref = diagBtn.getAttribute('data-ref') || '';
    if (typeof window.openOoptDiagnostics === 'function') {
      window.openOoptDiagnostics(nid, ref);
    }
    return;
  }

  var unlinkBtn = e.target.closest('.btn-oopt-unlink');
  if (unlinkBtn) {
    var nid = parseInt(unlinkBtn.getAttribute('data-nid'), 10);
    var ref = unlinkBtn.getAttribute('data-ref') || '';
    if (typeof window.unlinkOoptAction === 'function') {
      window.unlinkOoptAction(nid, ref);
    }
    return;
  }

  var linkBtn = e.target.closest('.btn-oopt-link');
  if (linkBtn) {
    var nid = parseInt(linkBtn.getAttribute('data-nid'), 10);
    if (typeof window.linkOoptAction === 'function') {
      window.linkOoptAction(nid, '', false);
    }
    return;
  }

  var btn = e.target.closest('.open-submitter-btn');
  if (btn) {
    try {
      await ensureAdminTabLoaded('oopt');
      var title = btn.getAttribute('data-title') || '';
    var category = btn.getAttribute('data-category') || '';
    var sig = btn.getAttribute('data-sig') || '';
    var ate = btn.getAttribute('data-ate') || '';
    var rfSubjects = btn.getAttribute('data-rf-subjects') || '';
    var intStatus = btn.getAttribute('data-international-status') || '';
    var lat = btn.getAttribute('data-lat') || '';
    var lon = btn.getAttribute('data-lon') || '';
    var nid = btn.getAttribute('data-nid') || '';
    var area = btn.getAttribute('data-area') || '';
    var status = btn.getAttribute('data-status') || '';
    var profile = btn.getAttribute('data-profile') || '';
    var isReorg = btn.getAttribute('data-is-reorganized') === 'true' || (status && status.toLowerCase() !== 'действующий');
    var parentRef = btn.getAttribute('data-parent-ref') || '';
    var parentName = btn.getAttribute('data-parent-name') || '';
    var parentNotes = btn.getAttribute('data-parent-notes') || '';
    var parentPota = parentRef ? { reference: parentRef, name: parentName, notes: parentNotes } : null;

    var parsed = parseOoptForSubmitter(title, category, sig, ate, lat, lon, nid, area, status, profile, null, parentPota, null, null, rfSubjects, intStatus);

    var rusoirUrl = btn.getAttribute('data-rusoir-url') || null;
    window.__currentSubmRusoirUrl = rusoirUrl;
    var rusoirLink = document.getElementById('subm-rusoir-link');
    var rusoirText = document.getElementById('subm-rusoir-text');
    if (rusoirLink) {
      rusoirLink.href = rusoirUrl || (nid ? ('/api/tma/oopt/' + nid + '/rusoir') : 'https://rusoir.com/grounds');
    }
    if (rusoirText) rusoirText.textContent = rusoirUrl ? 'RusOIR ✓' : 'RusOIR';

    document.getElementById('subm-nid').value = nid;
    document.getElementById('subm-name').value = parsed.name;
    document.getElementById('subm-name-en').value = parsed.nameEn;
    document.getElementById('subm-status-en').value = parsed.statusEn;
    var initIntBadge = document.getElementById('subm-int-status-badge');
    if (initIntBadge) {
      var initInt = intStatus || (parsed.statusEn === 'UNESCO Biosphere Reserve' ? 'Биосферный резерват' : '');
      if (initInt) {
        var isBio = /биосферн/i.test(initInt);
        var extra = isBio ? ' (ЮНЕСКО MAB)' : '';
        initIntBadge.innerHTML = '<span class="badge bg-success-subtle text-success border border-success-subtle py-1 px-2" style="font-size:11px;"><i class="bi bi-globe-americas me-1"></i>Международный статус: <strong>' + escapeHtmlClient(initInt) + extra + '</strong></span>';
        initIntBadge.style.display = 'block';
      } else {
        initIntBadge.style.display = 'none';
      }
    }
    document.getElementById('subm-status').value = parsed.status;
    if (document.getElementById('subm-dx-entity')) document.getElementById('subm-dx-entity').value = parsed.dxEntity;
    if (document.getElementById('subm-location-code')) document.getElementById('subm-location-code').value = parsed.locationCode;
    var locBadge = document.getElementById('subm-location-badge');
    if (locBadge) {
      var pReg = parsed.region || '';
      var pCnt = (window.__adminRegionPotaCounts && window.__adminRegionPotaCounts[pReg] !== undefined) ? window.__adminRegionPotaCounts[pReg] : null;
      if (pCnt !== null) {
        locBadge.innerHTML = '<span class="badge ' + (pCnt === 0 ? 'bg-danger' : 'bg-info text-dark') + ' ms-1" style="font-size:11px;">' + (pCnt === 0 ? '0 POTA в регионе ⚠️' : (pCnt + ' POTA в регионе')) + '</span>';
      } else {
        locBadge.innerHTML = '';
      }
    }
    document.getElementById('subm-lat').value = parsed.lat;
    document.getElementById('subm-lon').value = parsed.lon;
    document.getElementById('subm-region').value = parsed.region;
    document.getElementById('subm-site').value = parsed.site;
    var siteNoticeEl = document.getElementById('subm-site-notice');
    var nextgisBtn = document.getElementById('btn-set-link-nextgis');
    if (parsed.isNextgisArchived) {
      if (siteNoticeEl) {
        siteNoticeEl.innerHTML = '<div class="alert alert-warning py-1 px-2 small mb-1" style="font-size:11px;"><i class="bi bi-exclamation-triangle-fill text-warning me-1"></i> <b>Внимание:</b> Объект зарегистрирован после закрытия архива NextGIS (NID ' + parsed.nid + ' > 66061). Ссылка NextGIS выдает 404. Рекомендуется использовать официальный сайт ООПТ или карту.оцзк.рф.</div>';
        siteNoticeEl.style.display = 'block';
      }
      if (nextgisBtn) {
        nextgisBtn.classList.remove('btn-outline-success');
        nextgisBtn.classList.add('btn-outline-secondary');
        nextgisBtn.title = 'Объект NID > 66061 отсутствует в архиве NextGIS (404)';
      }
    } else {
      if (siteNoticeEl) {
        siteNoticeEl.innerHTML = '';
        siteNoticeEl.style.display = 'none';
      }
      if (nextgisBtn) {
        nextgisBtn.classList.remove('btn-outline-secondary');
        nextgisBtn.classList.add('btn-outline-success');
        nextgisBtn.title = 'Установить ссылку NextGIS зеркала (приоритет R2BBX)';
      }
    }
    document.getElementById('subm-clarify').value = parsed.clarification || '';

    var reorgBox = document.getElementById('subm-reorganized-alert-container');
    function renderReorgAlertClient(isReorganized, parent) {
      if (!reorgBox) return;
      if (isReorganized) {
        var parentInfoHtml = '';
        var parentBtnHtml = '';
        if (parent && parent.reference) {
          parentInfoHtml = '<div class="mt-2 p-2 bg-white rounded border border-warning small text-dark">' +
            '<strong>🌲 Территория вошла в состав парка POTA:</strong> ' +
            '<span class="badge bg-success fs-6">' + escapeHtmlClient(parent.reference) + '</span> ' +
            '<strong>' + escapeHtmlClient(parent.name || '') + '</strong>' +
            (parent.notes ? ('<div class="text-muted mt-1 small"><em>' + escapeHtmlClient(parent.notes) + '</em></div>') : '') +
            '</div>';
          parentBtnHtml = '<a href="https://next.pota.app/park/' + parent.reference + '" target="_blank" class="btn btn-sm btn-success text-nowrap ms-3 align-self-center shadow-sm"><i class="bi bi-box-arrow-up-right"></i> Открыть ' + parent.reference + '</a>';
        } else {
          parentInfoHtml = '<div class="small text-muted mt-1">Внимание: данный объект имеет статус «реорганизованный» (упразднён). Проверьте, не вошёл ли он в состав другого заповедника или нацпарка.</div>';
        }

        reorgBox.innerHTML = '<div class="alert alert-warning border border-2 border-warning d-flex align-items-start justify-content-between p-3 mb-3 shadow-sm" style="background-color: #fff3cd; color: #664d03;">' +
          '<div class="d-flex align-items-start gap-2">' +
            '<i class="bi bi-exclamation-triangle-fill fs-3 text-warning flex-shrink-0 mt-0"></i>' +
            '<div>' +
              '<div class="fs-6 fw-bold mb-1 text-danger">⚠️ ВНИМАНИЕ: Территория РЕОРГАНИЗОВАНА (упразднена)</div>' +
              '<div class="small">По официальным данным реестра ООПТ объект реорганизован. В текущем виде как отдельная единица он больше не существует.</div>' +
              parentInfoHtml +
            '</div>' +
          '</div>' +
          parentBtnHtml +
        '</div>';
      } else {
        reorgBox.innerHTML = '';
      }
    }
    renderReorgAlertClient(isReorg, parentPota);

    var potaRef = btn.getAttribute('data-pota-ref') || '';
    var potaName = btn.getAttribute('data-pota-name') || '';
    var potaBox = document.getElementById('subm-pota-badge-container');
    if (potaBox) {
      if (potaRef) {
        potaBox.innerHTML = '<div class="alert alert-success d-flex align-items-center justify-content-between p-2 mb-3 shadow-sm">' +
          '<div><i class="bi bi-check-circle-fill text-success fs-5 me-2"></i><strong>Объект уже в базе POTA!</strong> Референс: <span class="badge bg-success">' + potaRef + '</span> <small class="text-muted">(' + escapeHtmlClient(potaName) + ')</small><div class="small text-success mt-1">Повторная подача заявки координатору не требуется. Можно сразу выезжать и активировать!</div></div>' +
          '<a href="https://next.pota.app/park/' + potaRef + '" target="_blank" class="btn btn-sm btn-success text-nowrap ms-2"><i class="bi bi-box-arrow-up-right"></i> pota.app</a>' +
          '</div>';
      } else {
        potaBox.innerHTML = '';
      }
    }

    updateSubmitterPreview();

    var modalEl = document.getElementById('modal-pota-submitter');
    var modal = new bootstrap.Modal(modalEl);
    modal.show();

    // Always fetch live details from NextGIS (nested OOPTs, coordinates, subjects)
    if (nid) {
      var needsCoords = !parsed.lat || !parsed.lon;
      if (needsCoords) {
        document.getElementById('subm-coords-status').innerHTML = '<span class="spinner-border spinner-border-sm text-success"></span> Запрос данных...';
      }
      try {
        var res = await fetch('/api/tma/oopt/' + nid);
        var details = await res.json();
        if (details) {
          if (details.rusoir_url) {
            window.__currentSubmRusoirUrl = details.rusoir_url;
            var rusoirLink = document.getElementById('subm-rusoir-link');
            var rusoirText = document.getElementById('subm-rusoir-text');
            if (rusoirLink) rusoirLink.href = details.rusoir_url;
            if (rusoirText) rusoirText.textContent = 'RusOIR ✓';
          }
          if (details.lat && details.lon) {
            var dLat = Number(details.lat);
            var dLon = Number(details.lon);
            if (Math.abs(dLat) > 90 || Math.abs(dLon) > 180) {
              var dWgs = epsg3857ToWgs84Client(dLon, dLat);
              if (dWgs.lat !== null && dWgs.lon !== null) {
                dLat = dWgs.lat;
                dLon = dWgs.lon;
              }
            }
            document.getElementById('subm-lat').value = Number(dLat).toFixed(4);
            document.getElementById('subm-lon').value = Number(dLon).toFixed(4);
            if (needsCoords) {
              document.getElementById('subm-coords-status').innerHTML = details.rusoir_url
                ? '<span class="text-success fw-bold"><i class="bi bi-check-circle-fill"></i> Координаты получены с RusOIR</span>'
                : '✅ Данные загружены';
            }
          } else if (needsCoords) {
            document.getElementById('subm-coords-status').textContent = 'Координаты отсутствуют';
          }

          if (details.rf_subjects) {
            document.getElementById('subm-region').value = details.rf_subjects;
            if (document.getElementById('subm-location-code')) {
              document.getElementById('subm-location-code').value = getPotaLocationCodeClient(details.rf_subjects);
            }
          }

          var intBadgeEl = document.getElementById('subm-int-status-badge');
          if (details.is_biosphere || (details.international_status && /биосферн|юнеско|unesco/i.test(details.international_status))) {
            var statusEnEl = document.getElementById('subm-status-en');
            if (statusEnEl) {
              statusEnEl.value = 'UNESCO Biosphere Reserve';
            }
            if (intBadgeEl) {
              var rawStatus = details.international_status || 'Биосферный резерват';
              var isBio = /биосферн/i.test(rawStatus);
              var extra = isBio ? ' (ЮНЕСКО MAB)' : '';
              intBadgeEl.innerHTML = '<span class="badge bg-success-subtle text-success border border-success-subtle py-1 px-2" style="font-size:11px;"><i class="bi bi-globe-americas me-1"></i>Международный статус: <strong>' + escapeHtmlClient(rawStatus) + extra + '</strong></span>';
              intBadgeEl.style.display = 'block';
            }
          } else if (intBadgeEl) {
            if (details.international_status) {
              intBadgeEl.innerHTML = '<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle py-1 px-2" style="font-size:11px;"><i class="bi bi-globe me-1"></i>Международный статус: <strong>' + escapeHtmlClient(details.international_status) + '</strong></span>';
              intBadgeEl.style.display = 'block';
            } else {
              intBadgeEl.style.display = 'none';
            }
          }

          if (details.is_reorganized || details.parent_pota) {
            renderReorgAlertClient(true, details.parent_pota || parentPota);
          }

          // Dynamically update clarification if details contain nested OOPTs or clusters!
          var updatedClarify = formatClarificationClient(
            details.profile || profile,
            details.status || status,
            details.area || area,
            details.parsedNestedOopt || details.nested_oopt,
            title,
            parsed.name,
            nid,
            details.parent_pota || parentPota,
            details.cluster_count,
            details.parsedClusters || details.clusters,
            details.rf_subjects || details.ate || region
          );
          if (updatedClarify) {
            document.getElementById('subm-clarify').value = updatedClarify;
          }
          updateSubmitterPreview();
        }
      } catch(e) {
        if (needsCoords) {
          document.getElementById('subm-coords-status').textContent = 'Ошибка загрузки данных';
        }
      }
    } else {
      document.getElementById('subm-coords-status').textContent = '';
    }
  } catch (openErr) {
    console.error('[Submitter Modal Error]', openErr);
    alert('Ошибка открытия формы: ' + openErr.message);
  }
}
        });

// Copy Submitter Template Buttons
function copySubmitterAction() {
  var text = updateSubmitterPreview();
  navigator.clipboard.writeText(text).then(function() {
    if (Toast) {
      Toast.fire({ icon: 'success', title: '✅ Заявка для R2BBX скопирована в буфер обмена!' });
    } else {
      alert('Скопировано в буфер обмена!');
    }
  });
}

function initOoptSubmitterCopyControls() {
  if (window.__ooptSubmCopyInit) return;
  window.__ooptSubmCopyInit = true;
document.getElementById('btn-copy-submitter')?.addEventListener('click', copySubmitterAction);
document.getElementById('btn-copy-submitter-bottom')?.addEventListener('click', copySubmitterAction);

document.getElementById('btn-email-submitter')?.addEventListener('click', function() {
  var text = document.getElementById('subm-preview')?.textContent || '';
  var nameEn = document.getElementById('subm-name-en')?.value || document.getElementById('subm-name')?.value || '';
  var subject = encodeURIComponent('Заявка POTA: ' + nameEn);
  var body = encodeURIComponent(text);
  window.location.href = 'mailto:r2bbx.mua@gmail.com?subject=' + subject + '&body=' + body;
});

window.runAiTranslateAdmin = function() {
  var nameVal = document.getElementById('subm-name').value;
  var statusVal = document.getElementById('subm-status').value;
  if (!nameVal) return;
  var btn = document.getElementById('btn-ai-translate');
  if (btn) btn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true" style="width:10px;height:10px;"></span> Перевод...';
  fetch('/api/tma/oopt/translate?text=' + encodeURIComponent(nameVal) + '&category=' + encodeURIComponent(statusVal))
    .then(function(res) { return res.json(); })
    .then(function(data) {
      if (data && data.translated) {
        document.getElementById('subm-name-en').value = data.translated;
        updateSubmitterPreview();
      }
    })
    .catch(function(err) {
      console.warn('AI translation failed in admin:', err);
    })
    .finally(function() {
      if (btn) btn.innerHTML = '<i class="bi bi-stars"></i> AI перевод';
    });
};

// ==========================================
// Leaflet Interactive Coordinate Picker
// ==========================================
var coordPickerMap = null;
var coordPickerMarker = null;
var currentPickerLat = 55.7512;
var currentPickerLon = 37.6184;

function updatePickerDisplay(lat, lon) {
  currentPickerLat = Number(lat);
  currentPickerLon = Number(lon);
  var displayEl = document.getElementById('picker-coords-display');
  if (displayEl) {
    displayEl.textContent = 'Широта: ' + currentPickerLat.toFixed(4) + ' | Долгота: ' + currentPickerLon.toFixed(4);
  }
  var statusEl = document.getElementById('picker-status-info');
  if (statusEl) {
    statusEl.innerHTML = '<span class="text-success"><i class="bi bi-check-circle"></i> Координаты: <code>' + currentPickerLat.toFixed(4) + ', ' + currentPickerLon.toFixed(4) + '</code></span>';
  }
}

document.getElementById('btn-subm-open-map')?.addEventListener('click', function() {
  var latVal = parseFloat(document.getElementById('subm-lat').value);
  var lonVal = parseFloat(document.getElementById('subm-lon').value);
  var hasCoords = !isNaN(latVal) && !isNaN(lonVal) && latVal !== 0 && lonVal !== 0;

  var initialLat = hasCoords ? latVal : 55.7512;
  var initialLon = hasCoords ? lonVal : 37.6184;
  var initialZoom = hasCoords ? 13 : 5;

  var modalEl = document.getElementById('modal-coord-picker');
  var modal = new bootstrap.Modal(modalEl);
  modal.show();

  setTimeout(function() {
    if (!coordPickerMap) {
      coordPickerMap = L.map('coord-picker-map', { attributionControl: false }).setView([initialLat, initialLon], initialZoom);
      L.tileLayer('https://tile{s}.maps.2gis.com/tiles?x={x}&y={y}&z={z}', {
        subdomains: ['0', '1', '2', '3'],
        attribution: '© 2ГИС',
        maxZoom: 18
      }).addTo(coordPickerMap);

      coordPickerMarker = L.marker([initialLat, initialLon], {
        draggable: true
      }).addTo(coordPickerMap);

      coordPickerMarker.on('dragend', function(e) {
        var pos = e.target.getLatLng();
        updatePickerDisplay(pos.lat, pos.lng);
      });

      coordPickerMap.on('click', function(e) {
        var pos = e.latlng;
        coordPickerMarker.setLatLng(pos);
        updatePickerDisplay(pos.lat, pos.lng);
      });
    } else {
      coordPickerMap.invalidateSize();
      coordPickerMap.setView([initialLat, initialLon], initialZoom);
      coordPickerMarker.setLatLng([initialLat, initialLon]);
    }
    updatePickerDisplay(initialLat, initialLon);
  }, 300);
});

document.getElementById('btn-apply-coords')?.addEventListener('click', function() {
  document.getElementById('subm-lat').value = currentPickerLat.toFixed(4);
  document.getElementById('subm-lon').value = currentPickerLon.toFixed(4);
  updateSubmitterPreview();
  var modalEl = document.getElementById('modal-coord-picker');
  var modal = bootstrap.Modal.getInstance(modalEl);
  if (modal) modal.hide();
  if (Toast) {
    Toast.fire({ icon: 'success', title: '✅ Координаты (' + currentPickerLat.toFixed(4) + ', ' + currentPickerLon.toFixed(4) + ') применены к заявке!' });
  }
});
}

// One-Click Field / Coordinate Copy Handlers
document.addEventListener('click', function(e) {
  var copyCoordBtn = e.target.closest('.btn-copy-coord');
  if (copyCoordBtn) {
    var targetId = copyCoordBtn.getAttribute('data-target');
    var input = document.getElementById(targetId);
    if (input && input.value && input.value.trim()) {
      var val = input.value.trim();
      var shortVal = val.length > 35 ? val.substring(0, 32) + '...' : val;
      navigator.clipboard.writeText(val).then(function() {
        if (Toast) Toast.fire({ icon: 'success', title: '📋 ' + shortVal + ' скопировано!' });
      }).catch(function() {
        input.select();
        document.execCommand('copy');
        if (Toast) Toast.fire({ icon: 'success', title: '📋 ' + shortVal + ' скопировано!' });
      });
    } else {
      if (Toast) Toast.fire({ icon: 'info', title: 'Поле пока не заполнено' });
    }
  }

  var copyPickerBtn = e.target.closest('#btn-copy-picker-coords');
  if (copyPickerBtn) {
    var coordsText = currentPickerLat.toFixed(4) + ', ' + currentPickerLon.toFixed(4);
    navigator.clipboard.writeText(coordsText).then(function() {
      if (Toast) Toast.fire({ icon: 'success', title: '📋 ' + coordsText + ' скопировано в буфер!' });
    });
  }
});

// ==========================================
// POTA Regions Statistics JS
// ==========================================
var allRegionsData = [];
var isRegionsLoaded = false;

async function loadRegionsData() {
  var tbody = document.getElementById('regions-table-body');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="10" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm text-primary me-2"></span> Загрузка статистики регионов...</td></tr>';
  try {
    var res = await fetch('/api/admin/regions/stats');
    var data = await res.json();
    if (data && data.summary && data.regions) {
      var s = data.summary;
      if (document.getElementById('reg-stat-total')) document.getElementById('reg-stat-total').textContent = s.totalParks;
      if (document.getElementById('reg-stat-coverage')) document.getElementById('reg-stat-coverage').textContent = (s.overallCoverageRate || 0) + '%';
      if (document.getElementById('reg-stat-mature-count')) document.getElementById('reg-stat-mature-count').textContent = (s.matureRegionsCount || 0) + ' зрелых регионов (≥70%)';
      if (document.getElementById('reg-stat-activated')) document.getElementById('reg-stat-activated').textContent = s.activatedParks;
      if (document.getElementById('reg-stat-rate')) document.getElementById('reg-stat-rate').textContent = s.activationRate + '% от всех парков';
      if (document.getElementById('reg-stat-unactivated')) document.getElementById('reg-stat-unactivated').textContent = s.unactivatedParks;
      if (document.getElementById('reg-stat-under10')) document.getElementById('reg-stat-under10').textContent = s.under10ParksCount !== undefined ? s.under10ParksCount : (s.zeroParkCount || 0);
      if (document.getElementById('reg-stat-zero')) document.getElementById('reg-stat-zero').textContent = s.zeroParkCount;
      if (document.getElementById('reg-stat-activations-subtitle')) document.getElementById('reg-stat-activations-subtitle').textContent = Number(s.totalActivations).toLocaleString('ru-RU') + ' выездов';
      if (document.getElementById('reg-stat-qsos')) document.getElementById('reg-stat-qsos').textContent = Number(s.totalQsos).toLocaleString('ru-RU');

      allRegionsData = data.regions || [];
      isRegionsLoaded = true;
      renderRegionsTable();
      updateActiveRegCard();
    }
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="10" class="text-center text-danger py-4">Ошибка загрузки данных по регионам: ' + err.message + '</td></tr>';
  }
}

function renderRegionsTable() {
  var tbody = document.getElementById('regions-table-body');
  if (!tbody) return;

  var search = (document.getElementById('reg-search-input')?.value || '').toLowerCase().trim();
  var filter = document.getElementById('reg-filter-select')?.value || 'all';
  var sort = document.getElementById('reg-sort-select')?.value || 'parks_asc';

  var list = allRegionsData.filter(function(r) {
    if (search) {
      var matchName = (r.name || '').toLowerCase().includes(search);
      var matchCode = (r.code || '').toLowerCase().includes(search);
      if (!matchName && !matchCode) return false;
    }

    if (filter === 'mature') return !r.isRestricted && r.coverageRate >= 70;
    if (filter === 'low_coverage') return !r.isRestricted && r.totalParks > 0 && r.coverageRate < 20;
    if (filter === 'under10') return r.isUnder10 !== undefined ? r.isUnder10 : (!r.isRestricted && r.totalParks < 10 && !['RU-FJ', 'RU-IN'].includes(r.code) && r.coverageRate < 100);
    if (filter === 'zero') return !r.isRestricted && r.totalParks === 0;
    if (filter === 'low') return !r.isRestricted && r.totalParks > 0 && r.totalParks <= 3;
    if (filter === 'unactivated') return !r.isRestricted && r.totalParks > 0 && r.activatedParks === 0;
    if (filter === 'active') return r.activatedParks > 0;
    return true;
  });

  // Sorting
  list.sort(function(a, b) {
    if (a.isRestricted !== b.isRestricted) return a.isRestricted ? 1 : -1;
    if (sort === 'coverage_desc') return b.coverageRate - a.coverageRate || b.totalParks - a.totalParks;
    if (sort === 'coverage_asc') return a.coverageRate - b.coverageRate || a.totalParks - b.totalParks;
    if (sort === 'parks_asc') return a.totalParks - b.totalParks || a.name.localeCompare(b.name, 'ru');
    if (sort === 'parks_desc') return b.totalParks - a.totalParks || a.name.localeCompare(b.name, 'ru');
    if (sort === 'oopt_desc') return b.ooptCandidates - a.ooptCandidates || b.totalParks - a.totalParks;
    if (sort === 'rate_desc') return b.activationRate - a.activationRate || b.totalParks - a.totalParks;
    if (sort === 'rate_asc') return a.activationRate - b.activationRate || a.totalParks - b.totalParks;
    if (sort === 'activations_desc') return b.totalActivations - a.totalActivations || b.totalQsos - a.totalQsos;
    if (sort === 'qsos_desc') return b.totalQsos - a.totalQsos;
    if (sort === 'name_asc') return a.name.localeCompare(b.name, 'ru');
    return 0;
  });

  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="10" class="text-center text-muted py-4">Регионы по заданным критериям не найдены.</td></tr>';
    return;
  }

  var html = '';
  list.forEach(function(r) {
    var badgeClass = 'bg-primary';
    if (r.activationRate >= 50) badgeClass = 'bg-success';
    else if (r.activationRate >= 20) badgeClass = 'bg-info';
    else if (r.activationRate > 0) badgeClass = 'bg-warning text-dark';
    else badgeClass = 'bg-secondary';

    var covBadgeClass = 'bg-danger';
    if (r.coverageRate >= 70) covBadgeClass = 'bg-success';
    else if (r.coverageRate >= 40) covBadgeClass = 'bg-primary';
    else if (r.coverageRate >= 20) covBadgeClass = 'bg-info';
    else if (r.coverageRate >= 5) covBadgeClass = 'bg-warning text-dark';

    var parksBadge = r.totalParks === 0
      ? '<span class="badge bg-danger">0 POTA</span>'
      : '<strong>' + r.totalParks + '</strong>';

    var restrictedBadge = r.isRestricted ? '<span class="badge bg-danger ms-1" style="font-size:10px;">недоступно</span>' : '';

    var ooptBadge = r.ooptCandidates > 0
      ? '<span class="badge bg-light text-dark border">' + Number(r.ooptCandidates).toLocaleString('ru-RU') + '</span>'
      : '<span class="text-muted">—</span>';

    var actionBtn = (!r.isRestricted && r.ooptCandidates > 0)
      ? '<button type="button" class="btn btn-xs btn-outline-success py-1 px-2 btn-goto-oopt" data-region="' + escapeHtmlClient(r.name) + '" title="Открыть кандидаты в реестре ООПТ"><i class="bi bi-tree"></i> Кандидаты</button>'
      : '<span class="text-muted small">—</span>';

    var coverageCell = '<td>' +
      '<div class="d-flex align-items-center gap-2">' +
        '<div class="progress flex-grow-1" style="height: 6px;" title="Покрытие ООПТ: ' + r.coverageRate + '%">' +
          '<div class="progress-bar ' + covBadgeClass + '" role="progressbar" style="width: ' + Math.min(100, r.coverageRate) + '%"></div>' +
        '</div>' +
        '<span class="small fw-bold" style="min-width: 38px;">' + r.coverageRate + '%</span>' +
      '</div>' +
      '<div class="text-muted" style="font-size: 10px; line-height: 1.1;">' + escapeHtmlClient(r.diplomaStatusText || '') + '</div>' +
    '</td>';

    var actCell = '<td>' +
      '<div class="d-flex align-items-center gap-2">' +
        '<div class="progress flex-grow-1" style="height: 6px;">' +
          '<div class="progress-bar ' + badgeClass + '" role="progressbar" style="width: ' + r.activationRate + '%" aria-valuenow="' + r.activationRate + '" aria-valuemin="0" aria-valuemax="100"></div>' +
        '</div>' +
        '<span class="small fw-bold" style="min-width: 38px;">' + r.activationRate + '%</span>' +
      '</div>' +
    '</td>';

    html += '<tr>' +
      '<td><span class="badge bg-secondary font-monospace">' + r.code + '</span></td>' +
      '<td><strong>' + escapeHtmlClient(r.name) + '</strong>' + restrictedBadge + '</td>' +
      '<td class="text-center">' + parksBadge + '</td>' +
      '<td class="text-center">' + ooptBadge + '</td>' +
      coverageCell +
      '<td class="text-center"><span class="text-success fw-bold">' + r.activatedParks + '</span></td>' +
      actCell +
      '<td class="text-center">' + Number(r.totalActivations).toLocaleString('ru-RU') + '</td>' +
      '<td class="text-center fw-bold">' + Number(r.totalQsos).toLocaleString('ru-RU') + '</td>' +
      '<td class="text-end">' + actionBtn + '</td>' +
    '</tr>';
  });

  tbody.innerHTML = html;
}

function updateActiveRegCard() {
  var currentFilter = document.getElementById('reg-filter-select')?.value || 'all';
  var currentSort = document.getElementById('reg-sort-select')?.value;

  document.querySelectorAll('.reg-kpi-card').forEach(function(card) {
    var f = card.getAttribute('data-filter');
    var s = card.getAttribute('data-sort');

    var isActive = false;
    if (s) {
      isActive = (currentSort === s);
    } else if (f) {
      isActive = (currentFilter === f && currentSort !== 'activations_desc' && currentSort !== 'qsos_desc');
    }

    if (isActive) {
      card.classList.add('active-kpi');
    } else {
      card.classList.remove('active-kpi');
    }
  });
}

function initRegionsTabControls() {
  if (window.__regionsTabControlsInit) return;
  window.__regionsTabControlsInit = true;
// KPI card click filters
document.querySelectorAll('.reg-kpi-card').forEach(function(card) {
  card.addEventListener('click', function() {
    var f = this.getAttribute('data-filter');
    var s = this.getAttribute('data-sort');
    var filterSelect = document.getElementById('reg-filter-select');
    var sortSelect = document.getElementById('reg-sort-select');

    var isAlreadyActive = this.classList.contains('active-kpi');
    if (isAlreadyActive && f !== 'all') {
      if (filterSelect) filterSelect.value = 'all';
      if (sortSelect) sortSelect.value = 'parks_asc';
    } else {
      if (f && filterSelect) filterSelect.value = f;
      if (s && sortSelect) {
        sortSelect.value = s;
      } else if (sortSelect && (sortSelect.value === 'activations_desc' || sortSelect.value === 'qsos_desc')) {
        sortSelect.value = 'parks_asc';
      }
    }

    updateActiveRegCard();
    renderRegionsTable();
  });
});

document.getElementById('btn-regions-refresh')?.addEventListener('click', loadRegionsData);
var btnRegSync = document.getElementById('btn-regions-sync-pota');
if (btnRegSync) {
  btnRegSync.addEventListener('click', function() {
    handleSyncPotaParks(btnRegSync, '<i class="bi bi-cloud-arrow-down-fill"></i> Синхронизировать с POTA');
  });
}
document.getElementById('reg-search-input')?.addEventListener('input', renderRegionsTable);
document.getElementById('reg-filter-select')?.addEventListener('change', function() {
  updateActiveRegCard();
  renderRegionsTable();
});
document.getElementById('reg-sort-select')?.addEventListener('change', function() {
  updateActiveRegCard();
  renderRegionsTable();
});
}

document.addEventListener('click', function(e) {
  var btn = e.target.closest('.btn-goto-oopt');
  if (!btn) return;
  var regionName = btn.getAttribute('data-region');
  if (!regionName) return;
  var ooptTabTrigger = document.querySelector('#list-tab a[href="#list-oopt"]');
  if (ooptTabTrigger) {
    bootstrap.Tab.getOrCreateInstance(ooptTabTrigger).show();
    ensureAdminTabLoaded('oopt').then(() => {
      var regSelect = document.getElementById('oopt-region-select');
      if (regSelect) {
        regSelect.value = regionName;
        loadAdminOopt(1);
      }
    });
  }
});

// ==========================================
// POTA Park Links Audit JS
// ==========================================
var allAuditParks = [];
var currentAuditFilter = 'wikipedia';
var isFetchingAudit = false;

async function loadAuditData() {
  if (isFetchingAudit) return;
  var tbody = document.getElementById('audit-table-body');
  if (!tbody) return;
  isFetchingAudit = true;
  tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm text-primary"></span> Загрузка аудита ссылок...</td></tr>';
  try {
    var res = await fetch('/api/admin/pota-links/audit');
    var data = await res.json();
    if (data && data.stats) {
      document.getElementById('audit-stat-total').textContent = data.stats.total;
      document.getElementById('audit-stat-wiki').textContent = data.stats.wikipedia;
      document.getElementById('audit-stat-http').textContent = data.stats.insecure_http;
      document.getElementById('audit-stat-empty').textContent = data.stats.empty;
      document.getElementById('audit-stat-replacements').textContent = data.stats.with_replacement;
      var badgeWiki = document.getElementById('links-wiki-badge');
      if (badgeWiki) {
        badgeWiki.textContent = data.stats.wikipedia;
        if (data.stats.wikipedia === 0) badgeWiki.classList.add('d-none');
        else badgeWiki.classList.remove('d-none');
      }
      var badgeEmpty = document.getElementById('links-empty-badge');
      if (badgeEmpty) {
        badgeEmpty.textContent = data.stats.empty;
        if (data.stats.empty === 0) badgeEmpty.classList.add('d-none');
        else badgeEmpty.classList.remove('d-none');
      }
      var badgeHttp = document.getElementById('links-http-badge');
      if (badgeHttp) {
        badgeHttp.textContent = data.stats.insecure_http;
        if (data.stats.insecure_http === 0) badgeHttp.classList.add('d-none');
        else badgeHttp.classList.remove('d-none');
      }

      // Update header action buttons dynamically (hide alarm buttons if 0 issues!)
      var btnEmpty = document.getElementById('btn-audit-copy-empty');
      var btnEmptyText = document.getElementById('btn-audit-copy-empty-text');
      if (btnEmpty) {
        if (data.stats.empty > 0) {
          btnEmpty.classList.remove('d-none');
          if (btnEmptyText) btnEmptyText.textContent = 'Алярма: Без ссылок (' + data.stats.empty + ')';
        } else {
          btnEmpty.classList.add('d-none');
        }
      }

      var btnWiki = document.getElementById('btn-audit-copy-all-wiki');
      var btnWikiText = document.getElementById('btn-audit-copy-all-wiki-text');
      if (btnWiki) {
        if (data.stats.wikipedia > 0) {
          btnWiki.classList.remove('d-none');
          if (btnWikiText) btnWikiText.textContent = 'Замены Википедии (' + data.stats.wikipedia + ')';
        } else {
          btnWiki.classList.add('d-none');
        }
      }

      var btnFull = document.getElementById('btn-audit-copy-full');
      var btnFullText = document.getElementById('btn-audit-copy-full-text');
      if (btnFull) {
        var totalIssues = (data.stats.empty || 0) + (data.stats.wikipedia || 0) + (data.stats.insecure_http || 0);
        if (totalIssues > 0) {
          btnFull.classList.remove('d-none');
          if (data.stats.wikipedia === 0 && data.stats.empty === 0) {
            if (btnFullText) btnFullText.textContent = 'Отчет по HTTP для Manu (' + data.stats.insecure_http + ')';
          } else {
            if (btnFullText) btnFullText.textContent = 'Полный отчет для Manu';
          }
        } else {
          btnFull.classList.add('d-none');
        }
      }

      // Smart initial filter: if current filter is 'wikipedia' and there are 0 wikipedia links, pick next relevant filter
      if (currentAuditFilter === 'wikipedia' && data.stats.wikipedia === 0) {
        if (data.stats.empty > 0) currentAuditFilter = 'empty';
        else if (data.stats.insecure_http > 0) currentAuditFilter = 'insecure_http';
        else currentAuditFilter = 'all';

        var filterSelect = document.getElementById('audit-filter-select');
        if (filterSelect) filterSelect.value = currentAuditFilter;
      }

      allAuditParks = data.parks || [];
      renderAuditTable();
      updateActiveAuditCard();
    }
  } catch(err) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center text-danger py-4">Ошибка загрузки данных аудита: ' + err.message + '</td></tr>';
  } finally {
    isFetchingAudit = false;
  }
}

function updateActiveAuditCard() {
  var currentFilter = currentAuditFilter;
  document.querySelectorAll('.audit-kpi-card').forEach(function(card) {
    var f = card.getAttribute('data-filter');
    if (f === currentFilter) {
      card.classList.add('active-kpi');
    } else {
      card.classList.remove('active-kpi');
    }
  });
}

var auditCurrentPage = 1;
var auditPageSize = 50;

function renderAuditPagination(totalPages) {
  var paginationEl = document.getElementById('audit-pagination-list');
  if (!paginationEl) return;
  if (totalPages <= 1) {
    paginationEl.innerHTML = '';
    return;
  }

  var html = '';
  var prevDisabled = (auditCurrentPage <= 1) ? ' disabled' : '';
  html += '<li class="page-item' + prevDisabled + '"><a class="page-link" href="#" data-page="' + (auditCurrentPage - 1) + '" aria-label="Предыдущая">&laquo;</a></li>';

  var pages = [];
  if (totalPages <= 7) {
    for (var i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (auditCurrentPage > 3) pages.push('...');
    var start = Math.max(2, auditCurrentPage - 1);
    var end = Math.min(totalPages - 1, auditCurrentPage + 1);
    for (var j = start; j <= end; j++) pages.push(j);
    if (auditCurrentPage < totalPages - 2) pages.push('...');
    pages.push(totalPages);
  }

  pages.forEach(function(pg) {
    if (pg === '...') {
      html += '<li class="page-item disabled"><span class="page-link" style="padding: 2px 8px; font-size: 12px;">…</span></li>';
    } else {
      var active = (pg === auditCurrentPage) ? ' active' : '';
      html += '<li class="page-item' + active + '"><a class="page-link" href="#" data-page="' + pg + '" style="padding: 2px 8px; font-size: 12px;">' + pg + '</a></li>';
    }
  });

  var nextDisabled = (auditCurrentPage >= totalPages) ? ' disabled' : '';
  html += '<li class="page-item' + nextDisabled + '"><a class="page-link" href="#" data-page="' + (auditCurrentPage + 1) + '" aria-label="Следующая">&raquo;</a></li>';

  paginationEl.innerHTML = html;
}

function renderAuditTable() {
  var tbody = document.getElementById('audit-table-body');
  var search = (document.getElementById('audit-search-input')?.value || '').toLowerCase().trim();
  var filter = currentAuditFilter;

  var filtered = allAuditParks.filter(function(p) {
    if (filter === 'wikipedia' && p.category !== 'wikipedia') return false;
    if (filter === 'insecure_http' && p.category !== 'insecure_http') return false;
    if (filter === 'empty' && p.category !== 'empty') return false;
    if (filter === 'replacement' && (!p.replacement || p.category === 'ok')) return false;
    if (filter === 'issues' && !p.hasIssue) return false;

    if (search) {
      var matchRef = p.reference.toLowerCase().includes(search);
      var matchName = (p.name || '').toLowerCase().includes(search);
      var matchUrl = (p.website || '').toLowerCase().includes(search);
      var matchOopt = p.replacement && p.replacement.title.toLowerCase().includes(search);
      if (!matchRef && !matchName && !matchUrl && !matchOopt) return false;
    }
    return true;
  });

  var totalItems = filtered.length;
  var totalPages = Math.max(1, Math.ceil(totalItems / auditPageSize));
  if (auditCurrentPage > totalPages) auditCurrentPage = totalPages;
  if (auditCurrentPage < 1) auditCurrentPage = 1;

  var startIdx = (auditCurrentPage - 1) * auditPageSize;
  var endIdx = Math.min(startIdx + auditPageSize, totalItems);
  var pageItems = filtered.slice(startIdx, endIdx);

  var countEl = document.getElementById('audit-count-info');
  if (countEl) {
    countEl.textContent = 'Найдено: ' + totalItems + ' из ' + allAuditParks.length;
  }
  var pageInfoEl = document.getElementById('audit-pagination-info');
  if (pageInfoEl) {
    pageInfoEl.textContent = totalItems === 0 
      ? 'Нет объектов' 
      : 'Показано ' + (startIdx + 1) + '–' + endIdx + ' из ' + totalItems;
  }

  renderAuditPagination(totalPages);

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted p-4">Объекты не найдены по текущему фильтру</td></tr>';
    return;
  }

  tbody.innerHTML = pageItems.map(function(p) {
    var currentLinkHtml = p.website
      ? '<a href="' + escapeHtmlClient(p.website) + '" target="_blank" class="text-break font-monospace small"><i class="bi bi-box-arrow-up-right"></i> ' + escapeHtmlClient(p.website.length > 45 ? p.website.slice(0, 45) + '...' : p.website) + '</a>'
      : '<span class="text-danger small"><i class="bi bi-x-circle"></i> Ссылка отсутствует</span>';

    var replHtml = p.replacement
      ? '<div class="small"><a href="' + escapeHtmlClient(p.replacement.url) + '" target="_blank" class="text-success fw-bold text-decoration-none"><i class="bi bi-box-arrow-up-right"></i> NextGIS #' + p.replacement.nid + '</a>' +
        '<div class="text-muted small">' + escapeHtmlClient(p.replacement.category ? p.replacement.category + ' ' : '') + '«' + escapeHtmlClient(p.replacement.title) + '»' + (p.replacement.sig ? ' <span class="badge bg-light text-secondary border">' + escapeHtmlClient(p.replacement.sig) + '</span>' : '') + '</div></div>'
      : '<span class="text-muted small">—</span>';

    var checkStatusId = 'audit-status-' + p.reference;

    return '<tr>' +
      '<td><span class="badge bg-dark font-monospace fs-6">' + escapeHtmlClient(p.reference) + '</span>' +
      (p.region ? '<div class="small text-muted font-monospace">' + escapeHtmlClient(p.region) + '</div>' : '') + '</td>' +
      '<td><strong>' + escapeHtmlClient(p.name) + '</strong></td>' +
      '<td>' + currentLinkHtml + '</td>' +
      '<td>' + replHtml + '</td>' +
      '<td><span class="badge ' + p.badgeClass + '">' + escapeHtmlClient(p.categoryLabel) + '</span><div id="' + checkStatusId + '" class="mt-1"></div></td>' +
      '<td>' +
        '<div class="d-flex gap-1 justify-content-center">' +
          '<button type="button" class="btn btn-xs btn-outline-success copy-single-audit-btn py-0 px-1.5" style="font-size:12px;" data-ref="' + p.reference + '" title="Скопировать готовый текст заявки на замену для R2BBX"><i class="bi bi-clipboard"></i> Заявка</button>' +
          (p.website ? '<button type="button" class="btn btn-xs btn-outline-secondary check-url-btn py-0 px-1.5" style="font-size:12px;" data-url="' + escapeHtmlClient(p.website) + '" data-target="' + checkStatusId + '" title="Проверить ответ веб-сервера онлайн"><i class="bi bi-activity"></i></button>' : '') +
        '</div>' +
      '</td>' +
    '</tr>';
  }).join('');
}

function initLinksTabControls() {
  if (window.__linksTabControlsInit) return;
  window.__linksTabControlsInit = true;
// Search and filter listeners for Audit
document.getElementById('audit-search-input')?.addEventListener('input', function() {
  auditCurrentPage = 1;
  renderAuditTable();
});
document.getElementById('audit-filter-select')?.addEventListener('change', function(e) {
  currentAuditFilter = e.target.value;
  auditCurrentPage = 1;
  updateActiveAuditCard();
  renderAuditTable();
});

// Pagination events
document.getElementById('audit-pagination-list')?.addEventListener('click', function(e) {
  var a = e.target.closest('a[data-page]');
  if (a) {
    e.preventDefault();
    var p = parseInt(a.getAttribute('data-page'), 10);
    if (p && p !== auditCurrentPage) {
      auditCurrentPage = p;
      renderAuditTable();
      var tableContainer = document.getElementById('list-links');
      if (tableContainer) {
        tableContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }
});

document.getElementById('audit-page-size-select')?.addEventListener('change', function(e) {
  auditPageSize = parseInt(e.target.value, 10) || 50;
  auditCurrentPage = 1;
  renderAuditTable();
});

// KPI card click filters
document.querySelectorAll('.audit-kpi-card').forEach(function(card) {
  card.addEventListener('click', function() {
    var f = this.getAttribute('data-filter');
    if (f) {
      currentAuditFilter = f;
      auditCurrentPage = 1;
      var selectEl = document.getElementById('audit-filter-select');
      if (selectEl) selectEl.value = f;
      updateActiveAuditCard();
      renderAuditTable();
    }
  });
});

document.getElementById('btn-audit-refresh')?.addEventListener('click', loadAuditData);

// Copy empty links report (Manu R2BBX)
document.getElementById('btn-audit-copy-empty')?.addEventListener('click', async function() {
  try {
    var res = await fetch('/api/admin/pota-links/report-empty');
    var data = await res.json();
    if (data && data.text) {
      navigator.clipboard.writeText(data.text).then(function() {
        if (Toast) {
          Toast.fire({ icon: 'warning', title: '🚨 Список парков без ссылок (Алярма) скопирован!' });
        } else {
          alert('Список парков без ссылок скопирован в буфер!');
        }
      });
    }
  } catch(e) {
    alert('Ошибка получения отчета: ' + e.message);
  }
});

// Copy batch Wikipedia replacements
document.getElementById('btn-audit-copy-all-wiki')?.addEventListener('click', async function() {
  try {
    var res = await fetch('/api/admin/pota-links/batch-wiki');
    var data = await res.json();
    if (data && data.text) {
      navigator.clipboard.writeText(data.text).then(function() {
        if (Toast) {
          Toast.fire({ icon: 'success', title: '📋 Сводный список замен Википедии скопирован в буфер!' });
        } else {
          alert('Скопировано в буфер!');
        }
      });
    }
  } catch(e) {
    alert('Ошибка получения сводки замен: ' + e.message);
  }
});

// Copy full Manu audit report
document.getElementById('btn-audit-copy-full')?.addEventListener('click', async function() {
  try {
    var res = await fetch('/api/admin/pota-links/report-full');
    var data = await res.json();
    if (data && data.text) {
      navigator.clipboard.writeText(data.text).then(function() {
        if (Toast) {
          Toast.fire({ icon: 'success', title: '📧 Полный отчет по ссылкам для Manu R2BBX скопирован!' });
        } else {
          alert('Полный отчет скопирован в буфер!');
        }
      });
    }
  } catch(e) {
    alert('Ошибка получения полного отчета: ' + e.message);
  }
});
}

// Copy single park replacement
document.addEventListener('click', function(e) {
  var btn = e.target.closest('.copy-single-audit-btn');
  if (btn) {
    var ref = btn.getAttribute('data-ref');
    var park = allAuditParks.find(function(p) { return p.reference === ref; });
    if (park) {
      var currentUrl = park.website || '(нет ссылки)';
      var repl = park.replacement;
      var newUrl = repl ? repl.url : 'https://карта.оцзк.рф';
      var ooptDesc = repl ? (repl.category ? repl.category + ' ' : '') + '«' + repl.title + '» (' + (repl.sig || 'ООПТ РФ') + ')' : 'ООПТ РФ';

      var text = [
        'Замена ссылки для парка POTA:',
        'Референция: ' + park.reference + ' (' + park.name + ')',
        'Текущая ссылка: ' + currentUrl + (park.category === 'wikipedia' ? ' [Википедия]' : ''),
        'Рекомендуемая официальная ссылка: ' + newUrl,
        'Объект в реестре ООПТ: ' + ooptDesc,
        repl && repl.region ? 'Регион: ' + repl.region : ''
      ].filter(Boolean).join(String.fromCharCode(10));

      navigator.clipboard.writeText(text).then(function() {
        if (Toast) {
          Toast.fire({ icon: 'success', title: '📋 Заявка на замену для ' + ref + ' скопирована!' });
        } else {
          alert('Скопировано: ' + ref);
        }
      });
    }
  }
});

// Online URL checker click
document.addEventListener('click', async function(e) {
  var btn = e.target.closest('.check-url-btn');
  if (btn) {
    var url = btn.getAttribute('data-url');
    var targetId = btn.getAttribute('data-target');
    var targetEl = document.getElementById(targetId);
    if (!targetEl || !url) return;

    btn.disabled = true;
    targetEl.innerHTML = '<span class="spinner-border spinner-border-sm text-primary" style="width: 10px; height: 10px;"></span> <small class="text-muted">Проверка...</small>';
    try {
      var res = await fetch('/api/admin/pota-links/check-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url })
      });
      var result = await res.json();
      if (result.ok) {
        targetEl.innerHTML = '<span class="badge bg-success-subtle text-success border border-success-subtle"><i class="bi bi-check-circle"></i> ' + (result.status || 200) + ' OK</span>';
      } else {
        targetEl.innerHTML = '<span class="badge bg-danger-subtle text-danger border border-danger-subtle" title="' + escapeHtmlClient(result.error || '') + '"><i class="bi bi-x-circle"></i> ' + escapeHtmlClient(result.error || 'Ошибка') + '</span>';
      }
    } catch (err) {
      targetEl.innerHTML = '<span class="badge bg-danger-subtle text-danger">Ошибка запроса</span>';
    } finally {
      btn.disabled = false;
    }
  }
});

// Open and load audit on tab click or hash
document.getElementById('list-links-list')?.addEventListener('shown.bs.tab', async function() {
  await ensureAdminTabLoaded('links');
  if (allAuditParks.length === 0) {
    loadAuditData();
  }
});

if (window.location.hash === '#list-links') {
  ensureAdminTabLoaded('links').then(() => loadAuditData());
}

// ==========================================
// Interactive OOPT / POTA Coverage Map Logic
// ==========================================
var adminOoptMap = null;
var isMapInitialized = false;
var mapMatchedGroup = null;
var mapUnmatchedGroup = null;
var mapQueuedGroup = null;
var mapCandidatesGroup = null;
var mapBoundaryGroup = null;
var activeBoundaryNid = null;
var currentMapRegion = '';
var isMapPointsLoading = false;

async function initAdminOoptMap() {
  var container = document.getElementById('admin-oopt-pota-map');
  if (!container) return;

  if (isMapInitialized && adminOoptMap) {
    adminOoptMap.invalidateSize();
    return;
  }

  var tile2Gis = L.tileLayer('https://tile{s}.maps.2gis.com/tiles?x={x}&y={y}&z={z}', {
    subdomains: ['0', '1', '2', '3'],
    attribution: '© 2ГИС',
    maxZoom: 18
  });

  var tileSatellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
    maxZoom: 19
  });

  var tileOsm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19
  });

  var tileTopo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; OpenTopoMap (CC-BY-SA)',
    maxZoom: 17
  });

  adminOoptMap = L.map('admin-oopt-pota-map', {
    center: [60.0, 95.0],
    zoom: 3,
    minZoom: 2,
    maxZoom: 17
  });
  window.adminOoptMap = adminOoptMap;

  tile2Gis.addTo(adminOoptMap);

  adminOoptMap.createPane('adminBoundaryPane');
  adminOoptMap.getPane('adminBoundaryPane').style.zIndex = 350;
  adminOoptMap.getPane('adminBoundaryPane').style.pointerEvents = 'none';

  mapMatchedGroup = L.layerGroup().addTo(adminOoptMap);
  mapUnmatchedGroup = L.layerGroup().addTo(adminOoptMap);
  mapQueuedGroup = L.layerGroup().addTo(adminOoptMap);
  mapCandidatesGroup = L.layerGroup().addTo(adminOoptMap);
  mapBoundaryGroup = L.featureGroup().addTo(adminOoptMap);
  window.mapBoundaryGroup = mapBoundaryGroup;

  adminOoptMap.on('popupopen', function(e) {
    if (mapBoundaryGroup) mapBoundaryGroup.clearLayers();
    var marker = e.popup._source;
    if (!marker) return;

    // Orange points: unmatched POTA, no boundary per user instructions
    if (marker.pointType === 'unmatched') {
      return;
    }

    var nid = marker.ooptNid;
    if (nid) {
      showOoptBoundaryOnMap(nid, e.popup, marker);
    }
  });

  adminOoptMap.on('popupclose', function(e) {
    activeBoundaryNid = null;
    if (mapBoundaryGroup) mapBoundaryGroup.clearLayers();
  });

  function formatDisplacement(m) {
    if (!m && m !== 0) return '0 м';
    if (m >= 1000) {
      return (m / 1000).toFixed(1) + ' км';
    }
    return m + ' м';
  }

  async function showOoptBoundaryOnMap(nid, popup, marker) {
    activeBoundaryNid = nid;
    var container = document.getElementById('boundary-status-' + nid);
    if (container) {
      container.innerHTML = '<div style="color:#6c757d; font-size:11px; margin-top:4px;"><span class="spinner-border spinner-border-sm" style="width:10px; height:10px;"></span> Запрос границ с Минприроды...</div>';
    }

    try {
      var res = await fetch('/api/admin/oopt/' + nid + '/boundary');
      var data = await res.json();

      if (activeBoundaryNid !== nid) return;

      if (mapBoundaryGroup) {
        mapBoundaryGroup.clearLayers();
      }

      var statusHtml = '';

      if (data.hasBoundary && data.geometry) {
        var polyLayer = L.geoJSON(data.geometry, {
          pane: 'adminBoundaryPane',
          interactive: false,
          style: {
            color: '#d63384',
            weight: 2.5,
            opacity: 0.9,
            fillColor: '#e0245e',
            fillOpacity: 0.22,
            interactive: false
          }
        });
        mapBoundaryGroup.addLayer(polyLayer);

        statusHtml += '<div style="color:#d63384; font-size:11px; font-weight:600; margin-top:4px; display:flex; align-items:center; justify-content:space-between; gap:4px;">' +
          '<span>📐 Границы Минприроды</span>' +
          '<div style="display:flex; gap:4px;">' +
            '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; border:1px solid #ced4da; border-radius:3px; color:#495057; background:#f8f9fa; cursor:pointer;" title="Свернуть карточку, чтобы открыть границы ООПТ">⭐ Свернуть</button>' +
            '<button type="button" class="btn btn-xs btn-outline-danger btn-zoom-boundary" onclick="window.zoomOoptBoundary(event)" style="font-size:10px; padding:1px 6px; border:1px solid #d63384; border-radius:3px; color:#d63384; background:none; cursor:pointer;" title="Показать весь полигон ООПТ">🔍 Весь полигон</button>' +
          '</div>' +
        '</div>';
      } else if (data.isServiceUnavailable) {
        statusHtml += '<div style="color:#dc3545; font-size:11px; font-weight:600; margin-top:4px;">⚠️ Ресурс картографии Минприроды временно недоступен</div>';
      } else {
        statusHtml += '<div style="color:#6c757d; font-size:11px; margin-top:4px;">ℹ️ На карте Минприроды границы отсутствуют (точечный объект)</div>';
      }

      if (data.isDisplaced && data.minprirodaCoords && marker && marker.getLatLng) {
        var potaLL = marker.getLatLng();
        var mpLL = [data.minprirodaCoords.lat, data.minprirodaCoords.lon];

        var mpMarker = L.circleMarker(mpLL, {
          radius: 5,
          color: '#6f42c1',
          fillColor: '#8957e5',
          fillOpacity: 0.9,
          weight: 2
        }).bindTooltip('Минприроды: ' + data.minprirodaCoords.lat.toFixed(5) + ', ' + data.minprirodaCoords.lon.toFixed(5) + ' (смещение ' + formatDisplacement(data.displacementMeters) + ')', { permanent: false });
        mapBoundaryGroup.addLayer(mpMarker);

        var dashLine = L.polyline([potaLL, mpLL], {
          color: '#e0245e',
          weight: 2,
          dashArray: '5, 8',
          opacity: 0.85
        }).bindTooltip('Смещение: ' + formatDisplacement(data.displacementMeters), { permanent: false });
        mapBoundaryGroup.addLayer(dashLine);

        statusHtml += '<div style="color:#b02a37; font-size:11px; font-weight:600; margin-top:3px; background:#f8d7da; padding:2px 6px; border-radius:3px;">' +
          '⚠️ Смещение координат: ' + formatDisplacement(data.displacementMeters) + ' (POTA 🟢 vs Минприроды 🟣)' +
        '</div>';
      }

      if (Array.isArray(data.changeHistory) && data.changeHistory.length > 0) {
        var formatVal = function(v) {
          if (v === null || v === undefined || v === '') return '—';
          if (typeof v === 'number') return Number(v).toLocaleString('ru-RU');
          var s = String(v);
          return s.length > 36 ? (s.slice(0, 33) + '...') : s;
        };
        var historyRowsHtml = data.changeHistory.slice(0, 3).map(function(entry) {
          var dt = entry.createdAt ? String(entry.createdAt).slice(0, 10) : '';
          var itemsStr = (entry.changes || []).map(function(ch) {
            return '<b>' + escapeHtml(ch.label || ch.field) + ':</b> ' +
              '<span style="color:#6c757d;">' + escapeHtml(formatVal(ch.oldValue)) + '</span> → ' +
              '<span style="color:#0f5132;">' + escapeHtml(formatVal(ch.newValue)) + '</span>';
          }).join('; ');
          return '<div style="margin-top:2px; line-height:1.25;">' +
            '<span style="color:#664d03; font-weight:600;">[' + escapeHtml(dt) + ']</span> ' + itemsStr +
          '</div>';
        }).join('');
        statusHtml += '<details style="margin-top:5px; background:#fff8e1; border:1px solid #ffe082; border-radius:4px; padding:3px 6px; font-size:10px; color:#5c4500;">' +
          '<summary style="cursor:pointer; font-weight:600;">📜 Изменения в реестре (' + data.changeHistory.length + ')</summary>' +
          historyRowsHtml +
        '</details>';
      }

      if (container) {
        container.innerHTML = statusHtml;
        if (popup && popup.update) popup.update();
      }

    } catch (err) {
      console.warn('[Admin Map] Error loading boundary for NID ' + nid + ':', err);
      if (activeBoundaryNid === nid && container) {
        container.innerHTML = '<div style="color:#dc3545; font-size:11px; margin-top:4px;">⚠️ Не удалось загрузить границы с Минприроды</div>';
        if (popup && popup.update) popup.update();
      }
    }
  }

  isMapInitialized = true;

  function switchMapTileLayer(tileType) {
    if (!adminOoptMap) return;
    if (adminOoptMap.hasLayer(tile2Gis)) adminOoptMap.removeLayer(tile2Gis);
    if (adminOoptMap.hasLayer(tileSatellite)) adminOoptMap.removeLayer(tileSatellite);
    if (adminOoptMap.hasLayer(tileOsm)) adminOoptMap.removeLayer(tileOsm);
    if (adminOoptMap.hasLayer(tileTopo)) adminOoptMap.removeLayer(tileTopo);

    var btn2Gis = document.getElementById('btn-tile-2gis');
    var btnSat = document.getElementById('btn-tile-satellite');
    var btnOsm = document.getElementById('btn-tile-osm');
    var btnTopo = document.getElementById('btn-tile-topo');

    [btn2Gis, btnSat, btnOsm, btnTopo].forEach(function(b) {
      if (b) {
        b.classList.remove('btn-primary', 'active');
        b.classList.add('btn-outline-primary');
      }
    });

    if (tileType === 'satellite') {
      tileSatellite.addTo(adminOoptMap);
      if (btnSat) { btnSat.classList.remove('btn-outline-primary'); btnSat.classList.add('btn-primary', 'active'); }
    } else if (tileType === 'osm') {
      tileOsm.addTo(adminOoptMap);
      if (btnOsm) { btnOsm.classList.remove('btn-outline-primary'); btnOsm.classList.add('btn-primary', 'active'); }
    } else if (tileType === 'topo') {
      tileTopo.addTo(adminOoptMap);
      if (btnTopo) { btnTopo.classList.remove('btn-outline-primary'); btnTopo.classList.add('btn-primary', 'active'); }
    } else {
      tile2Gis.addTo(adminOoptMap);
      if (btn2Gis) { btn2Gis.classList.remove('btn-outline-primary'); btn2Gis.classList.add('btn-primary', 'active'); }
    }
  }

  document.getElementById('btn-tile-2gis')?.addEventListener('click', function() { switchMapTileLayer('2gis'); });
  document.getElementById('btn-tile-satellite')?.addEventListener('click', function() { switchMapTileLayer('satellite'); });
  document.getElementById('btn-tile-osm')?.addEventListener('click', function() { switchMapTileLayer('osm'); });
  document.getElementById('btn-tile-topo')?.addEventListener('click', function() { switchMapTileLayer('topo'); });

  populateMapRegionsDropdown();
  loadAdminMapPoints('', false);

  container.addEventListener('click', async function(e) {
    var btn = e.target.closest('.btn-copy-map-title');
    if (btn) {
      var text = decodeURIComponent(btn.getAttribute('data-title') || '');
      if (navigator.clipboard) {
        navigator.clipboard.writeText(text);
        if (typeof Swal !== 'undefined') {
          Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Название скопировано', timer: 1500, showConfirmButton: false });
        }
      }
    }

    var markBtn = e.target.closest('.btn-queue-mark');
    if (markBtn) {
      var nid = parseInt(markBtn.getAttribute('data-nid'), 10);
      if (!nid) return;
      try {
        markBtn.disabled = true;
        markBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
        var res = await fetch('/api/admin/oopt/queue/mark', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nids: [nid], submittedBy: 'Координатор (Карта)' })
        });
        var result = await res.json();
        if (result.success) {
          if (typeof Swal !== 'undefined') {
            Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Объект переведён в очередь подачи (синий)', timer: 1500, showConfirmButton: false });
          }
          loadAdminMapPoints(currentMapRegion, false);
        }
      } catch (err) {
        alert('Ошибка: ' + err.message);
      }
    }

    var unmarkBtn = e.target.closest('.btn-queue-unmark');
    if (unmarkBtn) {
      var nid = parseInt(unmarkBtn.getAttribute('data-nid'), 10);
      if (!nid) return;
      try {
        unmarkBtn.disabled = true;
        unmarkBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
        var res = await fetch('/api/admin/oopt/queue/unmark', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nids: [nid] })
        });
        var result = await res.json();
        if (result.success) {
          if (typeof Swal !== 'undefined') {
            Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'Снят с очереди — возвращён в свободные кандидаты (серый)', timer: 1500, showConfirmButton: false });
          }
          loadAdminMapPoints(currentMapRegion, false);
        }
      } catch (err) {
        alert('Ошибка: ' + err.message);
      }
    }

    var diagBtn = e.target.closest('.btn-oopt-diagnostics');
    if (diagBtn) {
      var nid = diagBtn.getAttribute('data-nid') || '';
      var ref = diagBtn.getAttribute('data-ref') || '';
      if (typeof window.openOoptDiagnostics === 'function') {
        window.openOoptDiagnostics(nid, ref);
      }
    }

    var unlinkBtn = e.target.closest('.btn-oopt-unlink');
    if (unlinkBtn) {
      var nid = parseInt(unlinkBtn.getAttribute('data-nid'), 10);
      var ref = unlinkBtn.getAttribute('data-ref') || '';
      if (typeof window.unlinkOoptAction === 'function') {
        window.unlinkOoptAction(nid, ref);
      }
    }

    var linkBtn = e.target.closest('.btn-oopt-link');
    if (linkBtn) {
      var nid = parseInt(linkBtn.getAttribute('data-nid'), 10);
      if (typeof window.linkOoptAction === 'function') {
        window.linkOoptAction(nid, '', false);
      }
    }
  });

  document.getElementById('layer-matched-check')?.addEventListener('change', function(e) {
    if (!adminOoptMap) return;
    if (e.target.checked) adminOoptMap.addLayer(mapMatchedGroup);
    else adminOoptMap.removeLayer(mapMatchedGroup);
  });
  document.getElementById('layer-unmatched-check')?.addEventListener('change', function(e) {
    if (!adminOoptMap) return;
    if (e.target.checked) adminOoptMap.addLayer(mapUnmatchedGroup);
    else adminOoptMap.removeLayer(mapUnmatchedGroup);
  });
  document.getElementById('layer-queued-check')?.addEventListener('change', function(e) {
    if (!adminOoptMap) return;
    if (e.target.checked) adminOoptMap.addLayer(mapQueuedGroup);
    else adminOoptMap.removeLayer(mapQueuedGroup);
  });
  document.getElementById('layer-candidates-check')?.addEventListener('change', function(e) {
    if (!adminOoptMap) return;
    if (e.target.checked) adminOoptMap.addLayer(mapCandidatesGroup);
    else adminOoptMap.removeLayer(mapCandidatesGroup);
  });

  document.getElementById('oopt-map-region-select')?.addEventListener('change', function(e) {
    currentMapRegion = e.target.value;
    var sel = e.target;
    var selectedOpt = sel.options[sel.selectedIndex];
    var isRestricted = selectedOpt && selectedOpt.getAttribute('data-restricted') === '1';
    var alertBox = document.getElementById('map-restricted-alert');
    var exportBtn = document.getElementById('btn-map-export-10');
    var exportAllBtn = document.getElementById('btn-map-export-all');

    if (isRestricted) {
      if (alertBox) alertBox.classList.remove('d-none');
      if (exportBtn) {
        exportBtn.disabled = true;
        exportBtn.title = 'Экспорт заблокирован в связи с правилами POTA USA для данного региона';
      }
      if (exportAllBtn) {
        exportAllBtn.disabled = true;
        exportAllBtn.title = 'Экспорт заблокирован в связи с правилами POTA USA для данного региона';
      }
    } else {
      if (alertBox) alertBox.classList.add('d-none');
      if (exportBtn) exportBtn.disabled = false;
      if (exportAllBtn) exportAllBtn.disabled = false;
    }

    updateMapExportButtonState();
    loadAdminMapPoints(currentMapRegion, true);
  });

  document.getElementById('btn-map-reset-view')?.addEventListener('click', function() {
    var sel = document.getElementById('oopt-map-region-select');
    if (sel) sel.value = '';
    currentMapRegion = '';
    var alertBox = document.getElementById('map-restricted-alert');
    if (alertBox) alertBox.classList.add('d-none');
    var exportBtn = document.getElementById('btn-map-export-10');
    var exportAllBtn = document.getElementById('btn-map-export-all');
    if (exportBtn) exportBtn.disabled = false;
    if (exportAllBtn) exportAllBtn.disabled = false;
    updateMapExportButtonState();
    adminOoptMap.setView([60.0, 95.0], 3);
    loadAdminMapPoints('', false);
  });

  document.getElementById('btn-map-oopt-reload')?.addEventListener('click', function() {
    loadAdminMapPoints(currentMapRegion, false);
  });

  function triggerElJefeExport(limit) {
    var regParam = currentMapRegion ? '&region=' + encodeURIComponent(currentMapRegion) : '';
    var autoQueue = document.getElementById('export-auto-queue-check')?.checked;
    var markParam = autoQueue ? '&mark=1' : '';
    var includeSubmitted = document.getElementById('export-include-submitted-check')?.checked;
    var incParam = includeSubmitted ? '&includeSubmitted=1' : '';
    var downloadUrl = '/api/admin/oopt/export-eljefe-csv?limit=' + limit + regParam + markParam + incParam;
    window.location.href = downloadUrl;
    if (autoQueue) {
      setTimeout(function() {
        loadAdminMapPoints(currentMapRegion, false);
      }, 1000);
    }
  }

  document.getElementById('btn-map-export-10')?.addEventListener('click', function() {
    triggerElJefeExport(10);
  });

  document.getElementById('btn-map-export-all')?.addEventListener('click', function() {
    triggerElJefeExport('all');
  });

  async function performQueueReset(region, isAll) {
    try {
      var res = await fetch('/api/admin/oopt/queue/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ region: region, all: isAll })
      });
      var result = await res.json();
      if (result.success) {
        if (typeof Swal !== 'undefined') {
          Swal.fire({
            icon: 'success',
            title: 'Очередь сброшена!',
            text: 'Объектов переведено обратно в кандидаты (серые): ' + (result.updated || 0),
            timer: 2000,
            showConfirmButton: false
          });
        } else {
          alert('Сброшено объектов: ' + (result.updated || 0));
        }
        loadAdminMapPoints(currentMapRegion, false);
        loadAdminOoptStats();
      } else {
        alert('Ошибка сброса: ' + (result.error || 'Неизвестная ошибка'));
      }
    } catch (err) {
      alert('Сетевая ошибка: ' + err.message);
    }
  }

  document.getElementById('btn-map-reset-queue')?.addEventListener('click', function() {
    if (currentMapRegion) {
      if (typeof Swal !== 'undefined') {
        Swal.fire({
          title: 'Сброс очереди подачи (синие точки)',
          html: '<p>Снять статус <strong>"В очереди"</strong> и вернуть точки в <strong>серые кандидаты</strong>?</p>' +
                '<p class="small text-muted">Выбран регион: <b>' + escapeHtmlClient(currentMapRegion) + '</b>. Вы можете сбросить только этот регион или все объекты по всей России.</p>',
          icon: 'question',
          showCancelButton: true,
          showDenyButton: true,
          confirmButtonText: 'Только ' + escapeHtmlClient(currentMapRegion),
          denyButtonText: 'Для ВСЕХ регионов РФ',
          cancelButtonText: 'Отмена',
          confirmButtonColor: '#0d6efd',
          denyButtonColor: '#dc3545'
        }).then(function(r) {
          if (r.isConfirmed) {
            performQueueReset(currentMapRegion, false);
          } else if (r.isDenied) {
            performQueueReset('', true);
          }
        });
      } else {
        if (confirm('Сбросить очередь для ' + currentMapRegion + '?')) {
          performQueueReset(currentMapRegion, false);
        }
      }
    } else {
      if (typeof Swal !== 'undefined') {
        Swal.fire({
          title: 'Сбросить ВСЕ синие точки по всей России?',
          html: '<p>Все объекты в очереди подачи будут возвращены в <strong>серые кандидаты</strong> и снова станут доступны для повторной генерации выгрузок.</p>',
          icon: 'warning',
          showCancelButton: true,
          confirmButtonText: 'Да, сбросить все',
          cancelButtonText: 'Отмена',
          confirmButtonColor: '#dc3545'
        }).then(function(r) {
          if (r.isConfirmed) {
            performQueueReset('', true);
          }
        });
      } else {
        if (confirm('Сбросить ВСЕ синие точки по всей России?')) {
          performQueueReset('', true);
        }
      }
    }
  });

  document.getElementById('btn-header-reset-queue')?.addEventListener('click', function() {
    if (typeof Swal !== 'undefined') {
      Swal.fire({
        title: 'Сбросить ВСЕ объекты из очереди подачи?',
        html: '<p>Все объекты со статусом <strong>"В очереди"</strong> по всей РФ будут возвращены в статус <strong>свободных кандидатов (серые точки)</strong>.</p>',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Да, сбросить всю очередь',
        cancelButtonText: 'Отмена',
        confirmButtonColor: '#dc3545'
      }).then(function(r) {
        if (r.isConfirmed) {
          performQueueReset('', true);
        }
      });
    } else {
      if (confirm('Сбросить ВСЕ объекты из очереди подачи?')) {
        performQueueReset('', true);
      }
    }
  });

  document.getElementById('btn-save-subm-site')?.addEventListener('click', async function() {
    var nid = document.getElementById('subm-nid')?.value;
    var url = document.getElementById('subm-site')?.value?.trim();
    if (!nid) {
      alert('Не выбран объект ООПТ');
      return;
    }
    if (!url) {
      alert('Введите URL ссылку');
      return;
    }
    try {
      var btn = this;
      var origText = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
      var res = await fetch('/api/admin/oopt/update-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nid: nid, url: url })
      });
      var data = await res.json();
      btn.disabled = false;
      btn.innerHTML = origText;
      if (data.success) {
        if (typeof Swal !== 'undefined') {
          Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Ссылка сохранена в базе данных!', timer: 2000, showConfirmButton: false });
        } else {
          alert('Ссылка сохранена!');
        }
        loadAdminOoptStats();
      } else {
        alert('Ошибка сохранения: ' + (data.error || 'Неизвестная ошибка'));
      }
    } catch (err) {
      alert('Сетевая ошибка: ' + err.message);
    }
  });
}

async function populateMapRegionsDropdown() {
  var sel = document.getElementById('oopt-map-region-select');
  if (!sel || sel.children.length > 1) return;
  try {
    var res = await fetch('/api/admin/regions/stats');
    var data = await res.json();
    if (data && data.regions) {
      var copy = data.regions.slice();
      copy.sort(function(a, b) { return a.name.localeCompare(b.name, 'ru'); });

      var groupEurope = document.createElement('optgroup');
      groupEurope.label = '🇪🇺 Европейская Россия (R1, R2, R3, R4, R6)';

      var groupAsia = document.createElement('optgroup');
      groupAsia.label = '🌏 Азиатская Россия (R9, R0 — Урал, Сибирь, ДВ)';

      var groupRestricted = document.createElement('optgroup');
      groupRestricted.label = '⚠️ Новые субъекты РФ (ограничено правилами POTA USA)';

      copy.forEach(function(r) {
        var opt = document.createElement('option');
        opt.value = r.name;
        if (r.isRestricted) {
          opt.setAttribute('data-restricted', '1');
          opt.textContent = r.name + ' (' + r.code + ') — [ ⚠️ POTA USA ограничено ]';
          groupRestricted.appendChild(opt);
        } else {
          var m = r.matchedParks || 0;
          var u = r.unmatchedParks || 0;
          var q = r.queuedCount || 0;
          var c = r.candidatesCount || 0;
          opt.textContent = r.name + ' (' + r.code + ') — [ 🟢 ' + m + ' / 🟠 ' + u + ' / 🔵 ' + q + ' / ⚪ ' + c + ' ]';
          if (r.entityGroup === 'asia') {
            groupAsia.appendChild(opt);
          } else {
            groupEurope.appendChild(opt);
          }
        }
      });

      if (groupEurope.children.length > 0) sel.appendChild(groupEurope);
      if (groupAsia.children.length > 0) sel.appendChild(groupAsia);
      if (groupRestricted.children.length > 0) sel.appendChild(groupRestricted);
    }
  } catch (err) {
    console.warn('[Admin Map] Could not load regions list:', err);
  }
}

function updateMapExportButtonState() {
  var btn10 = document.getElementById('btn-map-export-10');
  var btnAll = document.getElementById('btn-map-export-all');
  if (currentMapRegion) {
    var shortName = currentMapRegion.split(' ')[0];
    if (btn10) {
      btn10.innerHTML = '<i class="bi bi-file-earmark-spreadsheet"></i> 10 шт (' + shortName + ')';
      btn10.title = 'Скачать CSV из 10 новых кандидатов для ' + currentMapRegion + ' (El Jefe)';
    }
    if (btnAll) {
      btnAll.innerHTML = '<i class="bi bi-download"></i> Все свободные (' + shortName + ')';
      btnAll.title = 'Скачать CSV со ВСЕМИ свободными кандидатами региона ' + currentMapRegion + ' (El Jefe)';
    }
  } else {
    if (btn10) {
      btn10.innerHTML = '<i class="bi bi-file-earmark-spreadsheet"></i> 10 шт';
      btn10.title = 'Скачать CSV из 10 кандидатов (El Jefe)';
    }
    if (btnAll) {
      btnAll.innerHTML = '<i class="bi bi-download"></i> Все свободные';
      btnAll.title = 'Скачать CSV со всеми свободными кандидатами (El Jefe)';
    }
  }
}

function updateMapCounters(counts) {
  if (!counts) return;
  var elMatched = document.getElementById('count-matched-badge');
  var elUnmatched = document.getElementById('count-unmatched-badge');
  var elQueued = document.getElementById('count-queued-badge');
  var elCandidates = document.getElementById('count-candidates-badge');
  var elNav = document.getElementById('nav-map-oopt-count');
  if (elMatched) elMatched.textContent = counts.matched || 0;
  if (elUnmatched) elUnmatched.textContent = counts.unmatchedPota || 0;
  if (elQueued) elQueued.textContent = counts.queued || 0;
  if (elCandidates) elCandidates.textContent = counts.candidates || 0;
  if (elNav) elNav.textContent = (counts.matched || 0) + (counts.unmatchedPota || 0) + (counts.queued || 0);
}

function renderMapPoints(data, fitBounds) {
  if (!adminOoptMap) return;
  mapMatchedGroup.clearLayers();
  mapUnmatchedGroup.clearLayers();
  mapQueuedGroup.clearLayers();
  mapCandidatesGroup.clearLayers();

  var bounds = [];

  // 1. Matched (Green)
  (data.matched || []).forEach(function(m) {
    var areaHtml = m.area ? '<div style="color:#666; font-size:11px; margin-bottom:6px;">📏 Площадь: ' + Number(m.area).toLocaleString('ru-RU') + ' га</div>' : '';
    var siteBtn = m.site ? '<a href="' + m.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #0d6efd; border-radius:3px; color:#0d6efd;">NextGIS</a>' : '';
    var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-nid="' + m.nid + '" data-ref="' + m.ref + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Инспектор сопоставления">🔍 Инспектор</button>';
    var unlinkBtn = '<button class="btn btn-xs btn-outline-danger btn-oopt-unlink" data-nid="' + m.nid + '" data-ref="' + m.ref + '" style="font-size:10px; padding:2px 8px; border:1px solid #dc3545; border-radius:3px; background:none; cursor:pointer;" title="Отвязать ООПТ от парка POTA">✂️ Отвязать</button>';
    var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
      '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
        '<span style="font-weight:bold; color:#198754; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + m.ref + ' ' + (m.title || '') + '</span>' +
        '<button type="button" class="btn btn-xs btn-outline-success btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #198754; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
      '</div>' +
      '<div class="popup-expanded-content">' +
        '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
          '<div style="font-size:13px; font-weight:bold; color:#198754; line-height:1.25;">' +
            '<span style="background:#d1e7dd; padding:1px 6px; border-radius:4px; font-size:11px; margin-right:4px;">' + m.ref + '</span> ' + m.title +
          '</div>' +
          '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
        '</div>' +
        '<div style="color:#555; margin-bottom:4px;"><strong>POTA:</strong> ' + (m.potaName || m.ref) + '</div>' +
        '<div style="color:#555; margin-bottom:4px;"><strong>Категория:</strong> ' + (m.category || 'ООПТ') + ' (' + (m.sigDisplay || m.sig) + ')</div>' +
        '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (m.ate || '') + '</div>' +
        areaHtml +
        '<div id="boundary-status-' + m.nid + '" style="margin-top:6px; font-size:11px;"></div>' +
        '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
          '<a href="https://pota.app/#/park/' + m.ref + '" target="_blank" class="btn btn-xs btn-outline-success" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #198754; border-radius:3px; color:#198754;">Карточка POTA</a>' +
          siteBtn +
          diagBtn +
          unlinkBtn +
        '</div>' +
      '</div>' +
    '</div>';

    var marker = L.circleMarker([m.lat, m.lon], {
      radius: 6,
      color: '#146c43',
      fillColor: '#198754',
      fillOpacity: 0.85,
      weight: 1.5
    }).bindPopup(popupHtml);
    marker.ooptNid = m.nid;
    marker.potaRef = m.ref;
    marker.pointType = 'matched';
    mapMatchedGroup.addLayer(marker);
    bounds.push([m.lat, m.lon]);
  });

  // 2. Unmatched POTA (Orange)
  (data.unmatchedPota || []).forEach(function(u) {
    var siteBtn = u.website ? '<a href="' + u.website + '" target="_blank" class="btn btn-xs btn-outline-secondary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #6c757d; border-radius:3px; color:#495057;">Сайт</a>' : '';
    var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-ref="' + u.ref + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Сравнить с кандидатами ООПТ">🔍 Инспектор</button>';
    var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
      '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
        '<span style="font-weight:bold; color:#d39e00; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + u.ref + ' ' + (u.name || '') + '</span>' +
        '<button type="button" class="btn btn-xs btn-outline-warning btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #d39e00; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
      '</div>' +
      '<div class="popup-expanded-content">' +
        '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
          '<div style="font-size:13px; font-weight:bold; color:#d39e00; line-height:1.25;">' +
            '<span style="background:#fff3cd; color:#664d03; padding:1px 6px; border-radius:4px; font-size:11px; margin-right:4px;">' + u.ref + '</span> ' + u.name +
          '</div>' +
          '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
        '</div>' +
        '<div style="color:#b02a37; font-weight:600; margin-bottom:4px;">⚠️ Не сопоставлен с реестром ООПТ РФ</div>' +
        '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (u.location || '') + '</div>' +
        '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
          '<a href="https://pota.app/#/park/' + u.ref + '" target="_blank" class="btn btn-xs btn-outline-warning" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #d39e00; border-radius:3px; color:#664d03;">Карточка POTA</a>' +
          siteBtn +
          diagBtn +
        '</div>' +
      '</div>' +
    '</div>';

    var marker = L.circleMarker([u.lat, u.lon], {
      radius: 7,
      color: '#997404',
      fillColor: '#ffc107',
      fillOpacity: 0.9,
      weight: 2
    }).bindPopup(popupHtml);
    marker.pointType = 'unmatched';
    mapUnmatchedGroup.addLayer(marker);
    bounds.push([u.lat, u.lon]);
  });

  // 3. Queued (Blue)
  (data.queued || []).forEach(function(q) {
    var areaHtml = q.area ? '<div style="color:#666; font-size:11px; margin-bottom:6px;">📏 Площадь: ' + Number(q.area).toLocaleString('ru-RU') + ' га</div>' : '';
    var siteBtn = q.site ? '<a href="' + q.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #0d6efd; border-radius:3px; color:#0d6efd;">NextGIS</a>' : '';
    var safeTitle = encodeURIComponent(q.title || '');
    var copyBtn = '<button class="btn btn-xs btn-outline-secondary btn-copy-map-title" data-title="' + safeTitle + '" style="font-size:10px; padding:2px 8px; border:1px solid #6c757d; border-radius:3px; background:none; cursor:pointer;">Копировать</button>';
    var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-nid="' + q.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Инспектор сопоставления">🔍 Инспектор</button>';
    var unmarkBtn = '<button class="btn btn-xs btn-outline-danger btn-queue-unmark" data-nid="' + q.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #dc3545; border-radius:3px; background:none; cursor:pointer;" title="Убрать из очереди и вернуть в свободные кандидаты">↩️ Снять с очереди</button>';

    var submitterInfo = q.submittedAt ? '<div style="color:#0a58ca; font-size:11px; margin-bottom:4px;">⏱️ Подано: ' + q.submittedAt.slice(0, 10) + (q.submittedBy ? ' (' + q.submittedBy + ')' : '') + '</div>' : '';

    var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
      '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
        '<span style="font-weight:bold; color:#0d6efd; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + (q.title || '') + '</span>' +
        '<button type="button" class="btn btn-xs btn-outline-primary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #0d6efd; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
      '</div>' +
      '<div class="popup-expanded-content">' +
        '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
          '<div style="font-size:13px; font-weight:bold; color:#0d6efd; line-height:1.25;">' +
            q.title +
          '</div>' +
          '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
        '</div>' +
        '<div style="color:#0d6efd; font-weight:600; margin-bottom:4px;">🔵 В очереди на добавление в POTA</div>' +
        submitterInfo +
        '<div style="color:#555; margin-bottom:4px;"><strong>Категория:</strong> ' + (q.category || 'ООПТ') + ' (' + (q.sigDisplay || q.sig) + ')</div>' +
        '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (q.ate || '') + '</div>' +
        areaHtml +
        '<div id="boundary-status-' + q.nid + '" style="margin-top:6px; font-size:11px;"></div>' +
        '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
          siteBtn +
          copyBtn +
          diagBtn +
          unmarkBtn +
        '</div>' +
      '</div>' +
    '</div>';

    var marker = L.circleMarker([q.lat, q.lon], {
      radius: 6,
      color: '#0a58ca',
      fillColor: '#0d6efd',
      fillOpacity: 0.85,
      weight: 1.5
    }).bindPopup(popupHtml);
    marker.ooptNid = q.nid;
    marker.pointType = 'queued';
    mapQueuedGroup.addLayer(marker);
    bounds.push([q.lat, q.lon]);
  });

  // 4. Candidates (Grey)
  (data.candidates || []).forEach(function(c) {
    var areaHtml = c.area ? '<div style="color:#666; font-size:11px; margin-bottom:6px;">📏 Площадь: ' + Number(c.area).toLocaleString('ru-RU') + ' га</div>' : '';
    var siteBtn = c.site ? '<a href="' + c.site + '" target="_blank" class="btn btn-xs btn-outline-primary" style="font-size:10px; padding:2px 8px; text-decoration:none; border:1px solid #0d6efd; border-radius:3px; color:#0d6efd;">NextGIS</a>' : '';
    var safeTitle = encodeURIComponent(c.title || '');
    var copyBtn = '<button class="btn btn-xs btn-outline-secondary btn-copy-map-title" data-title="' + safeTitle + '" style="font-size:10px; padding:2px 8px; border:1px solid #6c757d; border-radius:3px; background:none; cursor:pointer;">Копировать</button>';
    var markBtn = '<button class="btn btn-xs btn-outline-primary btn-queue-mark" data-nid="' + c.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #0d6efd; border-radius:3px; background:none; cursor:pointer;" title="Пометить объект как отправленный в POTA (синий цвет)">📥 В очередь</button>';
    var linkBtn = '<button class="btn btn-xs btn-outline-success btn-oopt-link" data-nid="' + c.nid + '" data-title="' + safeTitle + '" style="font-size:10px; padding:2px 8px; border:1px solid #198754; border-radius:3px; background:none; cursor:pointer;" title="Вручную связать этот объект с парком POTA">🔗 Связать с POTA</button>';
    var diagBtn = '<button class="btn btn-xs btn-outline-info btn-oopt-diagnostics" data-nid="' + c.nid + '" style="font-size:10px; padding:2px 8px; border:1px solid #0dcaf0; border-radius:3px; background:none; cursor:pointer;" title="Инспектор сопоставления">🔍 Инспектор</button>';

    var popupHtml = '<div class="oopt-map-card" style="font-family:sans-serif; min-width:220px; font-size:12px;">' +
      '<div class="popup-collapsed-bar" onclick="window.toggleOoptCardCollapse(this, event)" style="display:none; align-items:center; justify-content:space-between; gap:8px; cursor:pointer; padding:2px 0;" title="Нажмите, чтобы развернуть карточку">' +
        '<span style="font-weight:bold; color:#495057; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">⭐ ' + (c.title || '') + '</span>' +
        '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #6c757d; border-radius:3px; background:none; cursor:pointer;" title="Развернуть карточку">⤢ Развернуть</button>' +
      '</div>' +
      '<div class="popup-expanded-content">' +
        '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px; padding-right:16px;">' +
          '<div style="font-size:13px; font-weight:bold; color:#495057; line-height:1.25;">' +
            c.title +
          '</div>' +
          '<button type="button" class="btn btn-xs btn-outline-secondary btn-toggle-card-collapse" onclick="window.toggleOoptCardCollapse(this, event)" style="font-size:10px; padding:1px 6px; font-weight:bold; border:1px solid #ced4da; border-radius:4px; background:#f8f9fa; cursor:pointer; color:#495057; white-space:nowrap; flex-shrink:0;" title="Свернуть карточку (открыть границы ООПТ)">⭐ Свернуть</button>' +
        '</div>' +
        '<div style="color:#6c757d; font-weight:600; margin-bottom:4px;">⚪ Кандидат на добавление в POTA</div>' +
        '<div style="color:#555; margin-bottom:4px;"><strong>Категория:</strong> ' + (c.category || 'ООПТ') + ' (' + (c.sigDisplay || c.sig) + ')</div>' +
        '<div style="color:#666; font-size:11px; margin-bottom:6px;">📍 ' + (c.ate || '') + '</div>' +
        areaHtml +
        '<div id="boundary-status-' + c.nid + '" style="margin-top:6px; font-size:11px;"></div>' +
        '<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">' +
          siteBtn +
          copyBtn +
          markBtn +
          linkBtn +
          diagBtn +
        '</div>' +
      '</div>' +
    '</div>';

    var marker = L.circleMarker([c.lat, c.lon], {
      radius: 5,
      color: '#343a40',
      fillColor: '#adb5bd',
      fillOpacity: 0.75,
      weight: 1
    }).bindPopup(popupHtml);
    marker.ooptNid = c.nid;
    marker.pointType = 'candidate';
    mapCandidatesGroup.addLayer(marker);
    bounds.push([c.lat, c.lon]);
  });

  if (fitBounds && bounds.length > 0) {
    try {
      adminOoptMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 10 });
    } catch (_) {}
  }
}

async function loadAdminMapPoints(region, fitBounds) {
  if (isMapPointsLoading) return;
  isMapPointsLoading = true;
  var spin = document.getElementById('btn-map-oopt-reload');
  if (spin) spin.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
  try {
    var url = '/api/admin/map/oopt-pota-points';
    if (region) url += '?region=' + encodeURIComponent(region);
    var res = await fetch(url);
    var data = await res.json();
    renderMapPoints(data, fitBounds);
    updateMapCounters(data.counts);
  } catch (err) {
    console.error('[Admin Map] Error loading points:', err);
  } finally {
    isMapPointsLoading = false;
    if (spin) spin.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Обновить';
  }
}

document.getElementById('list-map-oopt-list')?.addEventListener('shown.bs.tab', async function() {
  await ensureAdminTabLoaded('map-oopt');
  initAdminOoptMap();
  setTimeout(function() {
    if (adminOoptMap) adminOoptMap.invalidateSize();
  }, 200);
});

if (window.location.hash === '#list-map-oopt') {
  ensureAdminTabLoaded('map-oopt').then(() => initAdminOoptMap());
}

function escapeAdminHtml(str) {
  return String(str || '').replace(/[&<>"']/g, function(ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch;
  });
}

async function loadParkCommunityQueue() {
  const notesEl = document.getElementById('park-community-notes-list');
  const photosEl = document.getElementById('park-community-photos-list');
  const badgeEl = document.getElementById('park-community-pending-badge');
  try {
    const res = await fetch('/api/admin/park-community/queue');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const notes = Array.isArray(data.notes) ? data.notes : [];
    const photos = Array.isArray(data.photos) ? data.photos : [];
    const total = notes.length + photos.length;
    if (badgeEl) {
      badgeEl.textContent = String(total);
      badgeEl.classList.toggle('d-none', total === 0);
    }
    if (notesEl) {
      if (notes.length === 0) {
        notesEl.innerHTML = '<div class="text-muted small">Нет заметок, ожидающих модерации.</div>';
      } else {
        notesEl.innerHTML = notes.map(function(n) {
          const parkUrl = n.pota_ref ? '/park/' + encodeURIComponent(n.pota_ref) : (n.oopt_nid ? '/oopt/' + encodeURIComponent(n.oopt_nid) : '#');
          const parkLabel = n.pota_ref || (n.oopt_nid ? 'ООПТ #' + n.oopt_nid : 'Парк');
          const author = escapeAdminHtml(n.callsign || n.author_callsign || n.author_name || 'Радиолюбитель');
          const created = n.created_at ? escapeAdminHtml(String(n.created_at).slice(0, 16).replace('T', ' ')) : '';
          const body = escapeAdminHtml(n.comment || n.content || n.note_text || '').replace(/\n/g, '<br>');
          return '<div class="border rounded p-2 mb-2">'
            + '<div class="d-flex justify-content-between align-items-center mb-1">'
            + '<div><a href="' + parkUrl + '" target="_blank" class="fw-bold text-decoration-none">' + escapeAdminHtml(parkLabel) + '</a> · <strong>' + author + '</strong></div>'
            + '<small class="text-muted">' + created + '</small>'
            + '</div>'
            + '<div class="small mb-2">' + body + '</div>'
            + '<div class="d-flex gap-2">'
            + '<button class="btn btn-sm btn-success" onclick="moderateParkCommunityItem(\'notes\', ' + Number(n.id) + ', \'approve\')"><i class="bi bi-check-lg"></i> Одобрить</button>'
            + '<button class="btn btn-sm btn-outline-warning" onclick="moderateParkCommunityItem(\'notes\', ' + Number(n.id) + ', \'reject\')"><i class="bi bi-x-lg"></i> Отклонить</button>'
            + '<button class="btn btn-sm btn-outline-danger" onclick="moderateParkCommunityItem(\'notes\', ' + Number(n.id) + ', \'delete\')"><i class="bi bi-trash"></i> Удалить</button>'
            + '</div></div>';
        }).join('');
      }
    }
    if (photosEl) {
      if (photos.length === 0) {
        photosEl.innerHTML = '<div class="text-muted small">Нет фотографий, ожидающих модерации.</div>';
      } else {
        photosEl.innerHTML = photos.map(function(p) {
          const parkUrl = p.pota_ref ? '/park/' + encodeURIComponent(p.pota_ref) : (p.oopt_nid ? '/oopt/' + encodeURIComponent(p.oopt_nid) : '#');
          const parkLabel = p.pota_ref || (p.oopt_nid ? 'ООПТ #' + p.oopt_nid : 'Парк');
          const imgSrc = p.filename ? '/uploads/parks/' + encodeURIComponent(p.filename) : (p.photo_url || '');
          const author = escapeAdminHtml(p.callsign || p.author_callsign || p.author_name || 'Радиолюбитель');
          const caption = escapeAdminHtml(p.caption || p.description || '');
          return '<div class="border rounded p-2 mb-2">'
            + '<div class="d-flex justify-content-between align-items-center mb-1">'
            + '<div><a href="' + parkUrl + '" target="_blank" class="fw-bold text-decoration-none">' + escapeAdminHtml(parkLabel) + '</a> · <strong>' + author + '</strong></div>'
            + '</div>'
            + (imgSrc ? '<a href="' + escapeAdminHtml(imgSrc) + '" target="_blank"><img src="' + escapeAdminHtml(imgSrc) + '" class="img-fluid rounded mb-2" style="max-height:180px;object-fit:cover;"></a>' : '')
            + (caption ? '<div class="small text-muted mb-2">' + caption + '</div>' : '')
            + '<div class="d-flex gap-2">'
            + '<button class="btn btn-sm btn-success" onclick="moderateParkCommunityItem(\'photos\', ' + Number(p.id) + ', \'approve\')"><i class="bi bi-check-lg"></i> Одобрить</button>'
            + '<button class="btn btn-sm btn-outline-warning" onclick="moderateParkCommunityItem(\'photos\', ' + Number(p.id) + ', \'reject\')"><i class="bi bi-x-lg"></i> Отклонить</button>'
            + '<button class="btn btn-sm btn-outline-danger" onclick="moderateParkCommunityItem(\'photos\', ' + Number(p.id) + ', \'delete\')"><i class="bi bi-trash"></i> Удалить</button>'
            + '</div></div>';
        }).join('');
      }
    }
  } catch (err) {
    console.error('[ParkCommunity] Queue load error:', err);
    if (notesEl) notesEl.innerHTML = '<div class="text-danger small">Ошибка загрузки очереди.</div>';
    if (photosEl) photosEl.innerHTML = '<div class="text-danger small">Ошибка загрузки очереди.</div>';
  }
}

async function moderateParkCommunityItem(type, id, action) {
  try {
    const res = await fetch('/api/admin/park-community/' + type + '/' + id + '/' + action, { method: 'POST' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    await loadParkCommunityQueue();
  } catch (err) {
    alert('Ошибка модерации: ' + err.message);
  }
}

document.getElementById('list-park-community-list')?.addEventListener('shown.bs.tab', async () => {
  await ensureAdminTabLoaded('park-community');
  loadParkCommunityQueue();
});
if (window.location.hash === '#list-park-community') {
  ensureAdminTabLoaded('park-community').then(() => loadParkCommunityQueue());
} else {
  fetch('/api/admin/park-community/queue?limit=1').then(r => r.ok ? r.json() : null).then(data => {
    if (!data) return;
    const total = (Array.isArray(data.notes) ? data.notes.length : 0) + (Array.isArray(data.photos) ? data.photos.length : 0);
    const badgeEl = document.getElementById('park-community-pending-badge');
    if (badgeEl) {
      badgeEl.textContent = String(total);
      badgeEl.classList.toggle('d-none', total === 0);
    }
  }).catch(() => {});
}

// Open and load regions on tab click or hash
document.getElementById('list-regions-list')?.addEventListener('shown.bs.tab', async function() {
  await ensureAdminTabLoaded('regions');
  if (!isRegionsLoaded) {
    loadRegionsData();
  }
});

if (window.location.hash === '#list-regions') {
  ensureAdminTabLoaded('regions').then(() => loadRegionsData());
}

// Services Health Monitoring Client Logic
let cachedServicesHealth = [];
let isCheckingServices = false;

async function checkAllServicesUI(force) {
  if (isCheckingServices) return;
  isCheckingServices = true;
  const btn = document.getElementById('btn-refresh-services');
  const spinner = document.getElementById('services-spinner');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Проверка...';
  }
  if (spinner) spinner.classList.remove('d-none');

  try {
    const res = await fetch('/api/admin/services/status' + (force ? '?force=1' : ''));
    const data = await res.json();
    if (data && data.services) {
      cachedServicesHealth = data.services;
      if (data.autonomy) {
        updateAutonomyUI(data.autonomy);
      }
      renderServicesCards(data.services);
      updateServicesSummary(data.services);
      updateOoptQuickbar(data.services);
    }
  } catch (err) {
    console.error('Error fetching services health:', err);
  } finally {
    isCheckingServices = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-arrow-repeat"></i> Проверить все сервисы';
    }
    if (spinner) spinner.classList.add('d-none');
    const timeEl = document.getElementById('services-last-check-text');
    if (timeEl) {
      timeEl.textContent = 'Обновлено: ' + new Date().toLocaleTimeString('ru-RU');
    }
  }
}

async function checkSingleServiceUI(serviceId) {
  const btn = document.getElementById('btn-check-' + serviceId);
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Проверка...';
  }
  try {
    const res = await fetch('/api/admin/services/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: serviceId })
    });
    const updatedService = await res.json();
    if (updatedService && updatedService.id) {
      const idx = cachedServicesHealth.findIndex(s => s.id === updatedService.id);
      if (idx !== -1) cachedServicesHealth[idx] = updatedService;
      else cachedServicesHealth.push(updatedService);
      renderServicesCards(cachedServicesHealth);
      updateServicesSummary(cachedServicesHealth);
      updateOoptQuickbar(cachedServicesHealth);
    }
  } catch (err) {
    console.error('Error checking single service:', err);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Проверить';
    }
  }
}

function updateAutonomyUI(stats) {
  if (!stats) return;
  var ooptEl = document.getElementById('autonomy-oopt-count');
  var bndEl = document.getElementById('autonomy-boundaries-count');
  var crdEl = document.getElementById('autonomy-coords-count');
  var potaEl = document.getElementById('autonomy-pota-count');
  if (ooptEl && stats.totalOopt) ooptEl.textContent = Number(stats.totalOopt).toLocaleString('ru-RU');
  if (bndEl && stats.potaBoundaries) bndEl.textContent = Number(stats.potaBoundaries).toLocaleString('ru-RU');
  if (crdEl && stats.withCoords) crdEl.textContent = Number(stats.withCoords).toLocaleString('ru-RU');
  if (potaEl && stats.potaParks) potaEl.textContent = Number(stats.potaParks).toLocaleString('ru-RU');
}

function renderServicesCards(services) {
  var grid = document.getElementById('services-cards-grid');
  if (!grid) return;

  grid.innerHTML = services.map(function(s) {
    var statusBadge = '<span class="badge bg-secondary">Неизвестно</span>';
    var cardBorder = 'border-secondary-subtle';
    var headerBg = 'bg-light';
    var pingBadge = 'bg-secondary';
    var codeBadge = 'bg-secondary';

    if (s.status === 'up') {
      statusBadge = '<span class="badge bg-success"><i class="bi bi-check-circle-fill"></i> Онлайн</span>';
      cardBorder = 'border-success-subtle';
      headerBg = 'bg-success-subtle';
      pingBadge = s.latency < 500 ? 'bg-success' : s.latency < 1500 ? 'bg-info text-dark' : 'bg-warning text-dark';
      codeBadge = 'bg-success';
    } else if (s.status === 'degraded') {
      statusBadge = '<span class="badge bg-warning text-dark"><i class="bi bi-exclamation-triangle-fill"></i> Замедлен</span>';
      cardBorder = 'border-warning-subtle';
      headerBg = 'bg-warning-subtle';
      pingBadge = 'bg-warning text-dark';
      codeBadge = 'bg-info text-dark';
    } else if (s.status === 'down') {
      statusBadge = '<span class="badge bg-danger"><i class="bi bi-x-circle-fill"></i> Недоступен</span>';
      cardBorder = 'border-danger-subtle';
      headerBg = 'bg-danger-subtle';
      pingBadge = 'bg-danger';
      codeBadge = 'bg-danger';
    }

    var errorHtml = s.error 
      ? '<div class="alert alert-danger py-1.5 px-2 mb-0 mt-2 small font-monospace" style="font-size: 11px;">' +
          '<i class="bi bi-exclamation-octagon-fill"></i> ' + escapeHtmlClient(s.error) +
        '</div>'
      : '';

    var detailsHtml = s.details 
      ? '<div class="badge bg-light text-secondary border font-monospace mt-1 text-wrap text-start" style="font-size: 11px;">' +
          escapeHtmlClient(s.details) +
        '</div>'
      : '';

    var autonomyBadge = '';
    if (s.id === 'oopt_registry') {
      autonomyBadge = '<div class="alert alert-success bg-success bg-opacity-10 border border-success border-opacity-25 py-2 px-2.5 mt-2 mb-0 small" style="font-size: 11px;">' +
        '<div class="d-flex align-items-center gap-1.5 mb-1 text-success fw-bold">' +
          '<i class="bi bi-shield-fill-check"></i> Локальная база SQLite (Автономия 100%)' +
        '</div>' +
        '<div class="text-secondary small leading-tight">' +
          'В локальной базе сохранено: <strong>11 354</strong> ООПТ (100%), <strong>10 485</strong> векторных полигонов (100% POTA), <strong>11 244</strong> GPS-координат (99.1%). Блокировка сайта Минприроды не влияет на работу карты и поиска.' +
        '</div>' +
      '</div>';
    }

    var timeStr = s.lastCheck ? new Date(s.lastCheck).toLocaleTimeString('ru-RU') : '—';
    var pingDisplay = s.latency !== null ? (s.latency + ' ms') : '—';
    var codeDisplay = s.code ? ('HTTP ' + s.code) : (s.status === 'down' ? 'ERROR' : '—');

    return '<div class="col-md-6 col-xl-4" id="service-card-' + s.id + '">' +
      '<div class="card h-100 shadow-sm ' + cardBorder + '">' +
        '<div class="card-header ' + headerBg + ' py-2 px-3 d-flex justify-content-between align-items-center">' +
          '<span class="fw-bold small text-truncate me-2">' + escapeHtmlClient(s.name) + '</span>' +
          statusBadge +
        '</div>' +
        '<div class="card-body p-3 d-flex flex-column justify-content-between">' +
          '<div>' +
            '<div class="d-flex justify-content-between align-items-center mb-2">' +
              '<a href="' + escapeHtmlClient(s.url) + '" target="_blank" class="fw-semibold text-primary font-monospace small text-decoration-none">' +
                escapeHtmlClient(s.domain) + ' <i class="bi bi-box-arrow-up-right" style="font-size: 10px;"></i>' +
              '</a>' +
              '<span class="badge bg-light text-secondary border font-monospace" style="font-size: 10px;">' + escapeHtmlClient(s.type) + '</span>' +
            '</div>' +
            '<p class="text-muted small mb-2" style="font-size: 12px; min-height: 38px;">' + escapeHtmlClient(s.description) + '</p>' +
            
            '<div class="bg-light p-2 rounded border small mb-2">' +
              '<div class="d-flex justify-content-between align-items-center mb-1">' +
                '<span class="text-muted">Время отклика:</span>' +
                '<span class="badge ' + pingBadge + ' font-monospace">' + pingDisplay + '</span>' +
              '</div>' +
              '<div class="d-flex justify-content-between align-items-center mb-1">' +
                '<span class="text-muted">Код ответа:</span>' +
                '<span class="badge ' + codeBadge + ' font-monospace">' + codeDisplay + '</span>' +
              '</div>' +
              '<div class="d-flex justify-content-between align-items-center">' +
                '<span class="text-muted">Проверено:</span>' +
                '<span class="text-secondary font-monospace" style="font-size: 11px;">' + timeStr + '</span>' +
              '</div>' +
            '</div>' +

            detailsHtml +
            errorHtml +
            autonomyBadge +
          '</div>' +

          '<div class="d-flex justify-content-between align-items-center pt-2 mt-2 border-top">' +
            '<button class="btn btn-xs btn-outline-primary py-1 px-2.5 small check-single-service-btn" id="btn-check-' + s.id + '" data-id="' + s.id + '">' +
              '<i class="bi bi-arrow-clockwise"></i> Проверить' +
            '</button>' +
            '<a href="' + escapeHtmlClient(s.url) + '" target="_blank" class="small text-muted text-decoration-none" style="font-size: 11px;">' +
              'Перейти к сайту <i class="bi bi-chevron-right"></i>' +
            '</a>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');
}

function updateServicesSummary(services) {
  const upCount = services.filter(s => s.status === 'up').length;
  const degradedCount = services.filter(s => s.status === 'degraded').length;
  const downCount = services.filter(s => s.status === 'down').length;
  const downNonAutonomous = services.filter(s => s.status === 'down' && s.id !== 'oopt_registry').length;
  const ooptDown = services.find(s => s.id === 'oopt_registry')?.status === 'down';
  const total = services.length;

  const badge = document.getElementById('services-summary-badge');
  if (badge) {
    badge.textContent = upCount + '/' + total;
    badge.className = 'badge rounded-pill ms-1 ' + (downNonAutonomous > 0 ? 'bg-danger' : downCount > 0 ? 'bg-info text-dark' : degradedCount > 0 ? 'bg-warning text-dark' : 'bg-success');
  }

  const alertEl = document.getElementById('services-summary-alert');
  const alertText = document.getElementById('services-summary-text');
  const alertPill = document.getElementById('services-summary-pill');

  if (alertEl && alertText && alertPill) {
    if (downNonAutonomous > 0) {
      alertEl.className = 'alert alert-danger shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between';
      alertText.innerHTML = '<i class="bi bi-exclamation-triangle-fill text-danger me-2"></i><strong>Внимание:</strong> Обнаружены недоступные внешние сервисы (' + downCount + ' из ' + total + '). Некоторые функции могут работать с задержкой или сбоить.';
      alertPill.className = 'badge bg-danger font-monospace';
      alertPill.textContent = downCount + ' НЕДОСТУПНО';
    } else if (downCount > 0 && ooptDown) {
      alertEl.className = 'alert alert-info shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between border-info border-opacity-25';
      alertText.innerHTML = '<i class="bi bi-shield-check text-info me-2"></i>Внешний сервер Минприроды (<span class="font-monospace">карта.оцзк.рф</span>) блокирует дата-центры, но <strong>активна полная локальная база SQLite (100% автономия: 11 354 ООПТ и 10 485 полигонов)</strong>. Бот, шлюз Telegram и кластер POTA онлайн.';
      alertPill.className = 'badge bg-success font-monospace';
      alertPill.textContent = 'АВТОНОМИЯ 100%';
    } else if (degradedCount > 0) {
      alertEl.className = 'alert alert-warning shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between';
      alertText.innerHTML = '<i class="bi bi-exclamation-circle-fill text-warning me-2"></i>Все сервисы доступны, но на некоторых ресурсах зафиксирован высокий пинг (>3.5 сек).';
      alertPill.className = 'badge bg-warning text-dark font-monospace';
      alertPill.textContent = degradedCount + ' ЗАМЕДЛЕНО';
    } else {
      alertEl.className = 'alert alert-success shadow-sm py-2 px-3 mb-3 d-flex align-items-center justify-content-between';
      alertText.innerHTML = '<i class="bi bi-check-circle-fill text-success me-2"></i>Все внешние сервисы работают штатно (' + upCount + '/' + total + ' онлайн).';
      alertPill.className = 'badge bg-success font-monospace';
      alertPill.textContent = 'ВСЕ ОНЛАЙН';
    }
  }
}

function updateOoptQuickbar(services) {
  const botSvc = services.find(s => s.id === 'bot_core');
  const tgSvc = services.find(s => s.id === 'telegram_api');
  const regSvc = services.find(s => s.id === 'oopt_registry');
  const nextgisSvc = services.find(s => s.id === 'oopt_nextgis');
  const potaSvc = services.find(s => s.id === 'pota_api');
  const osmSvc = services.find(s => s.id === 'osm_tiles');
  const rusoirSvc = services.find(s => s.id === 'rusoir_grounds');

  function setQuickBadge(id, svc, label) {
    const el = document.getElementById(id);
    if (!el || !svc) return;
    if (svc.status === 'up') {
      el.className = 'badge bg-success';
      el.innerHTML = '🟢 ' + label + ' ' + (svc.latency ? '(' + svc.latency + 'ms)' : '');
    } else if (svc.status === 'degraded') {
      el.className = 'badge bg-warning text-dark';
      el.innerHTML = '🟡 ' + label + ' ' + (svc.latency ? '(' + svc.latency + 'ms)' : '');
    } else {
      el.className = 'badge bg-danger';
      el.innerHTML = '🔴 ' + label + ' (Ошибка)';
    }
  }

  setQuickBadge('oopt-quick-bot_core', botSvc, 'Бот');
  setQuickBadge('oopt-quick-telegram_api', tgSvc, 'TG API');
  setQuickBadge('oopt-quick-oopt_registry', regSvc, 'Минприроды');
  setQuickBadge('oopt-quick-oopt_nextgis', nextgisSvc, 'NextGIS');
  setQuickBadge('oopt-quick-pota_api', potaSvc, 'POTA');
  setQuickBadge('oopt-quick-osm_tiles', osmSvc, 'OSM');
  setQuickBadge('oopt-quick-rusoir_grounds', rusoirSvc, 'RusOIR');

  const warnEl = document.getElementById('oopt-services-warning');
  if (warnEl && regSvc) {
    if (regSvc.status === 'down') {
      warnEl.classList.remove('d-none');
    } else {
      warnEl.classList.add('d-none');
    }
  }
}

document.addEventListener('click', function(e) {
  var btn = e.target.closest('.check-single-service-btn');
  if (btn) {
    var id = btn.getAttribute('data-id');
    if (id) checkSingleServiceUI(id);
  }
});

// Open and load services on tab click or hash
document.getElementById('list-services-list')?.addEventListener('shown.bs.tab', async function() {
  await ensureAdminTabLoaded('services');
  if (cachedServicesHealth.length === 0) {
    checkAllServicesUI(false);
  }
});

if (window.location.hash === '#list-services') {
  ensureAdminTabLoaded('services').then(() => checkAllServicesUI(false));
}


