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
