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
    if (filter === 'replacement' && (!p.replacement || p.category === 'ok' || p.category === 'rupota')) return false;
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
      ? '<div class="small"><a href="' + escapeHtmlClient(p.replacement.url) + '" target="_blank" class="text-success fw-bold text-decoration-none"><i class="bi bi-box-arrow-up-right"></i> RU-POTA: ' + escapeHtmlClient(p.replacement.url.replace('https://rupota.ru', '')) + '</a>' +
        '<div class="text-muted small">' + escapeHtmlClient(p.replacement.category ? p.replacement.category + ' ' : '') + '«' + escapeHtmlClient(p.replacement.title) + '»' + (p.replacement.sig ? ' <span class="badge bg-light text-secondary border">' + escapeHtmlClient(p.replacement.sig) + '</span>' : '') + (p.replacement.nid ? ' <span class="font-monospace">#' + escapeHtmlClient(p.replacement.nid) + '</span>' : '') + '</div></div>'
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
      var newUrl = repl ? repl.url : ('https://rupota.ru/park/' + park.reference);
      var ooptDesc = repl && repl.nid ? (repl.category ? repl.category + ' ' : '') + '«' + repl.title + '» (' + (repl.sig || 'ООПТ РФ') + ')' : 'не сопоставлен';

      var text = [
        'Замена ссылки для парка POTA:',
        'Референция: ' + park.reference + ' (' + park.name + ')',
        'Текущая ссылка: ' + currentUrl + (park.category === 'wikipedia' ? ' [Википедия]' : ''),
        'Рекомендуемая ссылка RU-POTA: ' + newUrl,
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




function escapeAdminHtml(str) {
  return String(str || '').replace(/[&<>"']/g, function(ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch;
  });
}

let parkCommunityStatus = 'pending';
let parkCommunitySearch = '';
let parkCommunitySearchTimer = null;

function updateParkCommunityFilterUI() {
  const buttons = document.querySelectorAll('.pc-status-btn');
  buttons.forEach(function(btn) {
    const st = btn.getAttribute('data-status');
    const isActive = st === parkCommunityStatus;
    btn.classList.remove('btn-warning', 'btn-outline-warning', 'btn-success', 'btn-outline-success', 'btn-secondary', 'btn-outline-secondary');
    if (st === 'pending') {
      btn.classList.add(isActive ? 'btn-warning' : 'btn-outline-warning');
    } else if (st === 'approved') {
      btn.classList.add(isActive ? 'btn-success' : 'btn-outline-success');
    } else {
      btn.classList.add(isActive ? 'btn-secondary' : 'btn-outline-secondary');
    }
  });

  const notesHeading = document.getElementById('pc-notes-heading');
  const photosHeading = document.getElementById('pc-photos-heading');
  const titles = {
    pending: ['Заметки на модерации', 'Фотографии на модерации'],
    approved: ['Опубликованные заметки', 'Опубликованные фотографии'],
    rejected: ['Отклонённые заметки', 'Отклонённые фотографии'],
  };
  const pair = titles[parkCommunityStatus] || titles.pending;
  if (notesHeading) notesHeading.textContent = pair[0];
  if (photosHeading) photosHeading.textContent = pair[1];
}

function setParkCommunityStatus(status) {
  parkCommunityStatus = status || 'pending';
  updateParkCommunityFilterUI();
  loadParkCommunityQueue();
}

function onParkCommunitySearchInput(val) {
  parkCommunitySearch = String(val || '').trim();
  const clearBtn = document.getElementById('pc-search-clear');
  if (clearBtn) clearBtn.classList.toggle('d-none', parkCommunitySearch.length === 0);
  if (parkCommunitySearchTimer) clearTimeout(parkCommunitySearchTimer);
  parkCommunitySearchTimer = setTimeout(function() {
    loadParkCommunityQueue();
  }, 220);
}

function clearParkCommunitySearch() {
  const input = document.getElementById('pc-search-input');
  if (input) input.value = '';
  parkCommunitySearch = '';
  const clearBtn = document.getElementById('pc-search-clear');
  if (clearBtn) clearBtn.classList.add('d-none');
  loadParkCommunityQueue();
}

function renderParkCommunityActions(type, id, status, parkUrl) {
  const safeId = Number(id);
  const btns = [];
  if (status === 'pending') {
    btns.push('<button class="btn btn-sm btn-success" onclick="moderateParkCommunityItem(\'' + type + '\', ' + safeId + ', \'approve\')"><i class="bi bi-check-lg"></i> Одобрить</button>');
    btns.push('<button class="btn btn-sm btn-outline-warning" onclick="moderateParkCommunityItem(\'' + type + '\', ' + safeId + ', \'reject\')"><i class="bi bi-x-lg"></i> Отклонить</button>');
  } else if (status === 'approved') {
    btns.push('<button class="btn btn-sm btn-outline-warning" onclick="moderateParkCommunityItem(\'' + type + '\', ' + safeId + ', \'reject\')" title="Скрыть с сайта в отклонённые"><i class="bi bi-eye-slash"></i> Скрыть</button>');
  } else {
    btns.push('<button class="btn btn-sm btn-outline-success" onclick="moderateParkCommunityItem(\'' + type + '\', ' + safeId + ', \'approve\')" title="Опубликовать на сайте"><i class="bi bi-check-lg"></i> Опубликовать</button>');
  }
  btns.push('<button class="btn btn-sm btn-outline-danger" onclick="moderateParkCommunityItem(\'' + type + '\', ' + safeId + ', \'delete\')"><i class="bi bi-trash"></i> Удалить</button>');
  if (parkUrl && parkUrl !== '#') {
    btns.push('<a href="' + escapeAdminHtml(parkUrl) + '" target="_blank" class="btn btn-sm btn-outline-secondary ms-auto" title="Открыть страницу парка"><i class="bi bi-box-arrow-up-right"></i></a>');
  }
  return '<div class="d-flex flex-wrap align-items-center gap-2">' + btns.join('') + '</div>';
}

async function loadParkCommunityQueue() {
  const notesEl = document.getElementById('park-community-notes-list');
  const photosEl = document.getElementById('park-community-photos-list');
  const badgeEl = document.getElementById('park-community-pending-badge');
  updateParkCommunityFilterUI();
  try {
    const qs = new URLSearchParams({ status: parkCommunityStatus, limit: '100' });
    if (parkCommunitySearch) qs.set('q', parkCommunitySearch);
    const res = await fetch('/api/admin/park-community/queue?' + qs.toString());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const notes = Array.isArray(data.notes) ? data.notes : [];
    const photos = Array.isArray(data.photos) ? data.photos : [];
    const counts = data.counts || {};
    const pendingTotal = (counts.pendingNotes || 0) + (counts.pendingPhotos || 0);
    const approvedTotal = (counts.approvedNotes || 0) + (counts.approvedPhotos || 0);
    const rejectedTotal = (counts.rejectedNotes || 0) + (counts.rejectedPhotos || 0);

    const cntPendingEl = document.getElementById('pc-count-pending');
    const cntApprovedEl = document.getElementById('pc-count-approved');
    const cntRejectedEl = document.getElementById('pc-count-rejected');
    if (cntPendingEl) cntPendingEl.textContent = String(pendingTotal);
    if (cntApprovedEl) cntApprovedEl.textContent = String(approvedTotal);
    if (cntRejectedEl) cntRejectedEl.textContent = String(rejectedTotal);

    const notesShownEl = document.getElementById('pc-notes-shown-count');
    const photosShownEl = document.getElementById('pc-photos-shown-count');
    if (notesShownEl) notesShownEl.textContent = String(notes.length);
    if (photosShownEl) photosShownEl.textContent = String(photos.length);

    if (badgeEl) {
      badgeEl.textContent = String(pendingTotal);
      badgeEl.classList.toggle('d-none', pendingTotal === 0);
    }

    const emptyNotesMap = {
      pending: 'Нет заметок, ожидающих модерации.',
      approved: 'Опубликованных заметок пока нет.',
      rejected: 'Отклонённых заметок нет.',
    };
    const emptyPhotosMap = {
      pending: 'Нет фотографий, ожидающих модерации.',
      approved: 'Опубликованных фотографий пока нет.',
      rejected: 'Отклонённых фотографий нет.',
    };

    if (notesEl) {
      if (notes.length === 0) {
        notesEl.innerHTML = '<div class="pc-empty-state"><i class="bi bi-inbox fs-4 d-block mb-1 opacity-50"></i>'
          + escapeAdminHtml(parkCommunitySearch ? 'По запросу ничего не найдено.' : (emptyNotesMap[parkCommunityStatus] || emptyNotesMap.pending))
          + '</div>';
      } else {
        notesEl.innerHTML = notes.map(function(n) {
          const parkUrl = n.pota_ref ? '/park/' + encodeURIComponent(n.pota_ref) : (n.oopt_nid ? '/oopt/' + encodeURIComponent(n.oopt_nid) : '#');
          const parkLabel = n.pota_ref || (n.oopt_nid ? 'ООПТ #' + n.oopt_nid : 'Парк');
          const parkTitle = n.park_title ? ' <span class="text-muted fw-normal small">— ' + escapeAdminHtml(n.park_title) + '</span>' : '';
          const author = escapeAdminHtml(n.callsign || n.author_callsign || n.author_name || 'Радиолюбитель');
          const created = n.created_at ? escapeAdminHtml(String(n.created_at).slice(0, 16).replace('T', ' ')) : '';
          const modInfo = (n.status !== 'pending' && n.moderated_by)
            ? ' · <span class="text-muted">мод: ' + escapeAdminHtml(n.moderated_by) + '</span>'
            : '';
          const chips = [];
          if (n.access_info) chips.push('<span class="pc-meta-chip"><strong>Подъезд:</strong> ' + escapeAdminHtml(n.access_info) + '</span>');
          if (n.road_info) chips.push('<span class="pc-meta-chip"><strong>Дорога:</strong> ' + escapeAdminHtml(n.road_info) + '</span>');
          if (n.comms_info) chips.push('<span class="pc-meta-chip"><strong>Связь:</strong> ' + escapeAdminHtml(n.comms_info) + '</span>');
          if (n.parking_info) chips.push('<span class="pc-meta-chip"><strong>Стоянка:</strong> ' + escapeAdminHtml(n.parking_info) + '</span>');
          const body = escapeAdminHtml(n.comment || n.content || n.note_text || '').replace(/\n/g, '<br>');
          const stClass = 'pc-status-' + (n.status || parkCommunityStatus);

          return '<div class="pc-item-card ' + stClass + '">'
            + '<div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">'
            + '<div>'
            + '<a href="' + parkUrl + '" target="_blank" class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle text-decoration-none font-monospace me-1">' + escapeAdminHtml(parkLabel) + '</a>'
            + '<span class="badge bg-dark font-monospace">' + author + '</span>'
            + parkTitle
            + '</div>'
            + '<small class="text-muted text-nowrap">' + created + modInfo + '</small>'
            + '</div>'
            + (chips.length ? '<div class="pc-meta-chips">' + chips.join('') + '</div>' : '')
            + '<div class="pc-note-body">' + body + '</div>'
            + renderParkCommunityActions('notes', n.id, n.status || parkCommunityStatus, parkUrl)
            + '</div>';
        }).join('');
      }
    }

    if (photosEl) {
      if (photos.length === 0) {
        photosEl.innerHTML = '<div class="pc-empty-state"><i class="bi bi-images fs-4 d-block mb-1 opacity-50"></i>'
          + escapeAdminHtml(parkCommunitySearch ? 'По запросу ничего не найдено.' : (emptyPhotosMap[parkCommunityStatus] || emptyPhotosMap.pending))
          + '</div>';
      } else {
        photosEl.innerHTML = photos.map(function(p) {
          const parkUrl = p.pota_ref ? '/park/' + encodeURIComponent(p.pota_ref) : (p.oopt_nid ? '/oopt/' + encodeURIComponent(p.oopt_nid) : '#');
          const parkLabel = p.pota_ref || (p.oopt_nid ? 'ООПТ #' + p.oopt_nid : 'Парк');
          const parkTitle = p.park_title ? '<div class="text-muted small text-truncate mb-1">' + escapeAdminHtml(p.park_title) + '</div>' : '';
          const imgSrc = p.filename ? '/uploads/parks/' + encodeURIComponent(p.filename) : (p.photo_url || '');
          const author = escapeAdminHtml(p.callsign || p.author_callsign || p.author_name || 'Радиолюбитель');
          const caption = escapeAdminHtml(p.caption || p.description || '');
          const created = p.created_at ? escapeAdminHtml(String(p.created_at).slice(0, 16).replace('T', ' ')) : '';
          const sizeKb = p.size_bytes ? ' · ' + Math.round(p.size_bytes / 1024) + ' КБ' : '';
          const stClass = 'pc-status-' + (p.status || parkCommunityStatus);

          return '<div class="pc-item-card ' + stClass + '">'
            + '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">'
            + '<div>'
            + '<a href="' + parkUrl + '" target="_blank" class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle text-decoration-none font-monospace me-1">' + escapeAdminHtml(parkLabel) + '</a>'
            + '<span class="badge bg-dark font-monospace">' + author + '</span>'
            + '</div>'
            + '<small class="text-muted">' + created + sizeKb + '</small>'
            + '</div>'
            + parkTitle
            + (imgSrc ? '<a href="' + escapeAdminHtml(imgSrc) + '" target="_blank" class="d-block mb-2"><img src="' + escapeAdminHtml(imgSrc) + '" class="pc-photo-thumb" loading="lazy" alt="Фото парка"></a>' : '')
            + (caption ? '<div class="small text-secondary mb-2">' + caption + '</div>' : '')
            + renderParkCommunityActions('photos', p.id, p.status || parkCommunityStatus, parkUrl)
            + '</div>';
        }).join('');
      }
    }
  } catch (err) {
    console.error('[ParkCommunity] Queue load error:', err);
    if (notesEl) notesEl.innerHTML = '<div class="text-danger small">Ошибка загрузки данных.</div>';
    if (photosEl) photosEl.innerHTML = '<div class="text-danger small">Ошибка загрузки данных.</div>';
  }
}

async function moderateParkCommunityItem(type, id, action) {
  if (action === 'delete' && !confirm('Удалить запись безвозвратно?')) {
    return;
  }
  try {
    const res = await fetch('/api/admin/park-community/' + type + '/' + id + '/' + action, { method: 'POST' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    await loadParkCommunityQueue();
  } catch (err) {
    alert('Ошибка модерации: ' + err.message);
  }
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
