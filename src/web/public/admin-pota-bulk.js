(function () {
  var potaBulkCsvText = '';
  var potaBulkFileName = '';
  var potaBulkAnalysis = null;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setBulkStatus(message, type) {
    var el = document.getElementById('pota-bulk-status');
    if (!el) return;
    el.className = 'small ' + (type === 'error' ? 'text-danger' : type === 'ok' ? 'text-success' : 'text-muted');
    el.textContent = message || '';
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  }

  function base64ToBytes(b64) {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function resetBulkUi() {
    potaBulkAnalysis = null;
    var summary = document.getElementById('pota-bulk-summary');
    if (summary) summary.classList.add('d-none');
    var result = document.getElementById('pota-bulk-result');
    if (result) {
      result.classList.add('d-none');
      result.innerHTML = '';
    }
    var regionSel = document.getElementById('pota-bulk-region');
    if (regionSel) {
      regionSel.disabled = true;
      regionSel.innerHTML = '<option value="">Сначала загрузите и проверьте CSV</option>';
    }
    var btnRegion = document.getElementById('btn-pota-bulk-generate-region');
    var btnAll = document.getElementById('btn-pota-bulk-generate-all');
    if (btnRegion) btnRegion.disabled = true;
    if (btnAll) btnAll.disabled = true;
  }

  function renderStatCards(stats) {
    var wrap = document.getElementById('pota-bulk-stats');
    if (!wrap) return;
    var cards = [
      { label: 'Строк в CSV', value: stats.totalRows, cls: 'bg-light text-dark border' },
      { label: 'RU-парков', value: stats.ruRows, cls: 'bg-primary text-white' },
      { label: 'Нужно заменить website', value: stats.needsWebsiteChange, cls: 'bg-warning text-dark' },
      { label: 'Уже на rupota.ru', value: stats.alreadyOnRupota, cls: 'bg-success text-white' },
      { label: 'Битых NextGIS', value: stats.nextgisLinks, cls: 'bg-danger text-white' },
      { label: 'Официальных сайтов', value: stats.officialWebsites, cls: 'bg-info text-dark' },
    ];
    wrap.innerHTML = cards.map(function (c) {
      return '<div class="col-md-2 col-6">' +
        '<div class="card border-0 shadow-sm h-100 p-2 text-center ' + c.cls + '">' +
        '<div class="small opacity-75">' + esc(c.label) + '</div>' +
        '<div class="fs-5 fw-bold">' + esc(c.value) + '</div>' +
        '</div></div>';
    }).join('');
  }

  function renderPreview(rows, showNewName) {
    var tbody = document.getElementById('pota-bulk-preview');
    var countEl = document.getElementById('pota-bulk-preview-count');
    if (!tbody) return;
    if (!rows || rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted small py-3">Нет строк для изменения</td></tr>';
      if (countEl) countEl.textContent = '';
      return;
    }
    if (countEl) countEl.textContent = '(показано ' + rows.length + ')';
    tbody.innerHTML = rows.map(function (r) {
      var name = showNewName && r.newName && r.newName !== r.name
        ? esc(r.name) + ' <span class="text-success">→ ' + esc(r.newName) + '</span>'
        : esc(r.name);
      var oldSite = r.website
        ? '<span class="font-monospace small text-break">' + esc(r.website) + '</span>'
        : '<span class="text-danger small">(пусто)</span>';
      var isChanged = r.websiteChanged !== undefined
        ? Boolean(r.websiteChanged)
        : (String(r.website || '') !== String(r.newWebsite || ''));
      var newSite = isChanged
        ? '<span class="font-monospace small text-success text-break">' + esc(r.newWebsite) + '</span>'
        : '<span class="text-muted small">без изменений</span>';
      return '<tr>' +
        '<td><span class="badge bg-dark font-monospace">' + esc(r.reference) + '</span></td>' +
        '<td class="small">' + name + (r.locations ? '<div class="text-muted" style="font-size:11px;">' + esc(r.locations) + '</div>' : '') + '</td>' +
        '<td>' + oldSite + '</td>' +
        '<td>' + newSite + '</td>' +
        '</tr>';
    }).join('');
  }

  function populateRegions(regions) {
    var select = document.getElementById('pota-bulk-region');
    if (!select) return;
    var list = Array.isArray(regions) ? regions.slice() : [];
    list.sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); });
    if (list.length === 0) {
      select.innerHTML = '<option value="">В CSV не найдено RU-регионов</option>';
      select.disabled = true;
      return;
    }
    select.innerHTML = list.map(function (r) {
      return '<option value="' + esc(r.code) + '">' +
        esc(r.code + ' — ' + r.name + ' · заменить: ' + r.needsChange + ' из ' + r.total) +
        '</option>';
    }).join('');
    select.disabled = false;
  }

  function setButtonsState(disabled) {
    var analyzeBtn = document.getElementById('btn-pota-bulk-analyze');
    var btnRegion = document.getElementById('btn-pota-bulk-generate-region');
    var btnAll = document.getElementById('btn-pota-bulk-generate-all');
    var regionSel = document.getElementById('pota-bulk-region');
    if (analyzeBtn) analyzeBtn.disabled = disabled || !potaBulkCsvText;
    if (btnRegion) btnRegion.disabled = disabled || !potaBulkAnalysis || !regionSel || !regionSel.value;
    if (btnAll) btnAll.disabled = disabled || !potaBulkAnalysis;
  }

  async function analyzePotaBulkFile() {
    if (!potaBulkCsvText) {
      setBulkStatus('Сначала выберите CSV из El Jefe.', 'error');
      return;
    }
    setButtonsState(true);
    setBulkStatus('Проверка CSV...', 'muted');
    try {
      var res = await fetch('/api/admin/pota-bulk/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
        body: potaBulkCsvText,
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.status === 413) throw new Error('файл слишком большой для сервера (HTTP 413)');
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));

      potaBulkAnalysis = data;
      var stats = data.stats || {};
      renderStatCards(stats);
      populateRegions(data.regions || []);
      renderPreview(data.preview || [], false);

      var summary = document.getElementById('pota-bulk-summary');
      if (summary) summary.classList.remove('d-none');
      var result = document.getElementById('pota-bulk-result');
      if (result) result.classList.add('d-none');

      var allInfo = document.getElementById('pota-bulk-all-info');
      if (allInfo) {
        allInfo.innerHTML = '<strong>К замене:</strong> ' + esc(stats.needsWebsiteChange || 0) +
          ' из ' + esc(stats.ruRows || 0) + ' RU-парков · уже на rupota.ru: ' + esc(stats.alreadyOnRupota || 0) +
          ' · регионов: ' + esc((data.regions || []).length);
      }

      setBulkStatus('CSV проверен. Выберите тестовый регион или скачайте CSV для всех RU-парков.', 'ok');
      setButtonsState(false);
    } catch (err) {
      setBulkStatus('Ошибка проверки CSV: ' + err.message, 'error');
      resetBulkUi();
      setButtonsState(false);
    }
  }

  async function generatePotaBulkCsv(scope) {
    if (!potaBulkCsvText || !potaBulkAnalysis) return;
    var regionEl = document.getElementById('pota-bulk-region');
    var renameEl = document.getElementById('pota-bulk-rename');
    var region = regionEl ? regionEl.value : '';
    var renameRussian = Boolean(renameEl && renameEl.checked);

    if (scope === 'region' && !region) {
      setBulkStatus('Выберите регион для тестовой выгрузки.', 'error');
      return;
    }

    setButtonsState(true);
    setBulkStatus(scope === 'region' ? 'Готовим CSV для региона ' + region + '...' : 'Готовим CSV для всех RU-парков...', 'muted');
    try {
      var qs = new URLSearchParams({
        scope: scope,
        region: scope === 'region' ? region : '',
        renameRussian: renameRussian ? 'true' : 'false',
      });
      var res = await fetch('/api/admin/pota-bulk/generate?' + qs.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
        body: potaBulkCsvText,
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.status === 413) throw new Error('файл слишком большой для сервера (HTTP 413)');
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));

      var s = data.stats || {};
      var isZip = Boolean(data.zipBase64);
      if (isZip) {
        var zipBytes = base64ToBytes(data.zipBase64);
        triggerDownload(new Blob([zipBytes], { type: 'application/zip' }), data.filename || 'eljefe-rupota-website.zip');
      } else {
        triggerDownload(new Blob([data.csv], { type: 'text/csv;charset=utf-8' }), data.filename || 'eljefe-rupota-website.csv');
      }

      var result = document.getElementById('pota-bulk-result');
      if (result) {
        result.classList.remove('d-none');
        var chunkInfo = '';
        if (isZip) {
          var files = Array.isArray(data.chunkFiles) ? data.chunkFiles : [];
          chunkInfo = '<strong>El Jefe принимает максимум ' + esc(s.maxPerFile || 1000) + ' парков в одном CSV</strong>, поэтому выгрузка разбита на ' +
            esc(data.chunksCount || files.length) + ' файлов и упакована в ZIP-архив.<br>' +
            'Распакуйте архив и загружайте CSV-файлы в El Jefe по очереди: <strong>Upload CSV</strong> → проверьте изменения → <strong>Submit CSV</strong>.' +
            (files.length ? '<details class="mt-1"><summary class="small text-muted">Показать список файлов (' + files.length + ')</summary><div class="small font-monospace mt-1">' +
              files.map(function (f) { return esc(f.filename) + ' — ' + esc(f.rows) + ' парков'; }).join('<br>') + '</div></details>' : '');
        } else {
          chunkInfo = 'Теперь загрузите этот CSV в El Jefe → <strong>Upload CSV</strong> → проверьте список изменений → <strong>Submit CSV</strong>.';
        }
        result.innerHTML = '<strong>Файл скачан:</strong> <code>' + esc(data.filename) + '</code>.<br>' +
          'Изменений: <strong>' + esc(s.changedRows || 0) + '</strong>' +
          ' (website: ' + esc(s.websiteChanged || 0) + ', названий: ' + esc(s.renamed || 0) + ')' +
          '. Сохранено официальных сайтов в снапшот: ' + esc(s.snapshotSaved || 0) + '.<br>' + chunkInfo;
      }
      renderPreview(data.preview || [], renameRussian);
      setBulkStatus('Готово: CSV для ' + (scope === 'region' ? 'региона ' + region : 'всех RU-парков') + ' скачан.', 'ok');
      setButtonsState(false);
    } catch (err) {
      setBulkStatus('Ошибка подготовки CSV: ' + err.message, 'error');
      setButtonsState(false);
    }
  }

  window.initPotaBulkControls = function () {
    if (window.__potaBulkControlsInit) return;
    var fileEl = document.getElementById('pota-bulk-file');
    if (!fileEl) return;
    window.__potaBulkControlsInit = true;

    var analyzeBtn = document.getElementById('btn-pota-bulk-analyze');
    var regionEl = document.getElementById('pota-bulk-region');
    var btnRegion = document.getElementById('btn-pota-bulk-generate-region');
    var btnAll = document.getElementById('btn-pota-bulk-generate-all');

    fileEl.addEventListener('change', async function () {
      var file = fileEl.files && fileEl.files[0];
      resetBulkUi();
      if (!file) {
        potaBulkCsvText = '';
        potaBulkFileName = '';
        if (analyzeBtn) analyzeBtn.disabled = true;
        setBulkStatus('Файл ещё не выбран.', 'muted');
        return;
      }
      try {
        potaBulkCsvText = await file.text();
        potaBulkFileName = file.name;
        if (analyzeBtn) analyzeBtn.disabled = false;
        setBulkStatus('Выбран файл: ' + file.name + ' (' + file.size.toLocaleString('ru-RU') + ' байт). Нажмите «Проверить CSV».', 'muted');
      } catch (err) {
        potaBulkCsvText = '';
        potaBulkFileName = '';
        if (analyzeBtn) analyzeBtn.disabled = true;
        setBulkStatus('Не удалось прочитать файл: ' + err.message, 'error');
      }
    });

    if (analyzeBtn) analyzeBtn.addEventListener('click', analyzePotaBulkFile);
    if (regionEl) {
      regionEl.addEventListener('change', function () {
        if (potaBulkAnalysis && btnRegion) btnRegion.disabled = !regionEl.value;
      });
    }
    if (btnRegion) btnRegion.addEventListener('click', function () { generatePotaBulkCsv('region'); });
    if (btnAll) btnAll.addEventListener('click', function () { generatePotaBulkCsv('all'); });
  };
})();
