(function () {
  var potaBulkCsvText = '';
  var potaBulkLastAnalysis = null;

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

  function renderStatCards(stats) {
    var wrap = document.getElementById('pota-bulk-stats');
    if (!wrap) return;
    var cards = [
      { label: 'Строк в CSV', value: stats.totalRows, cls: 'bg-light text-dark' },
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
    if (!tbody) return;
    if (!rows || rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted small py-3">Нет строк для изменения</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      var name = showNewName && r.newName && r.newName !== r.name
        ? esc(r.name) + ' <span class="text-success">→ ' + esc(r.newName) + '</span>'
        : esc(r.name);
      var oldSite = r.website
        ? '<span class="font-monospace small text-break">' + esc(r.website) + '</span>'
        : '<span class="text-danger small">(пусто)</span>';
      var newSite = r.websiteChanged
        ? '<span class="font-monospace small text-success text-break">' + esc(r.newWebsite) + '</span>'
        : '<span class="text-muted small">без изменений</span>';
      return '<tr>' +
        '<td><span class="badge bg-dark font-monospace">' + esc(r.reference) + '</span></td>' +
        '<td class="small">' + name + '<div class="text-muted" style="font-size:11px;">' + esc(r.locations || '') + '</div></td>' +
        '<td>' + oldSite + '</td>' +
        '<td>' + newSite + '</td>' +
        '</tr>';
    }).join('');
  }

  function populateRegions(regions) {
    var select = document.getElementById('pota-bulk-region');
    if (!select) return;
    var list = Array.isArray(regions) ? regions.slice() : [];
    if (list.length === 0) {
      select.innerHTML = '<option value="">Нет RU-регионов в файле</option>';
      return;
    }
    select.innerHTML = list.map(function (r) {
      return '<option value="' + esc(r.code) + '">' +
        esc(r.code + ' — ' + r.name + ' (' + r.needsChange + ' к замене / ' + r.total + ')') +
        '</option>';
    }).join('');
  }

  async function analyzePotaBulkFile() {
    var analyzeBtn = document.getElementById('btn-pota-bulk-analyze');
    if (!potaBulkCsvText) {
      setBulkStatus('Сначала выберите CSV из El Jefe.', 'error');
      return;
    }
    if (analyzeBtn) analyzeBtn.disabled = true;
    setBulkStatus('Анализ CSV...', 'muted');
    try {
      var res = await fetch('/api/admin/pota-bulk/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
        body: potaBulkCsvText,
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      potaBulkLastAnalysis = data;
      renderStatCards(data.stats || {});
      populateRegions(data.regions || []);
      renderPreview(data.preview || [], false);
      var summary = document.getElementById('pota-bulk-summary');
      if (summary) summary.classList.remove('d-none');
      var result = document.getElementById('pota-bulk-result');
      if (result) result.classList.add('d-none');
      setBulkStatus('CSV прочитан. Выберите охват и скачайте файл для El Jefe.', 'ok');
    } catch (err) {
      setBulkStatus('Ошибка анализа: ' + err.message, 'error');
    } finally {
      if (analyzeBtn) analyzeBtn.disabled = false;
    }
  }

  async function generatePotaBulkCsv() {
    if (!potaBulkCsvText) return;
    var scopeEl = document.getElementById('pota-bulk-scope');
    var regionEl = document.getElementById('pota-bulk-region');
    var renameEl = document.getElementById('pota-bulk-rename');
    var genBtn = document.getElementById('btn-pota-bulk-generate');
    var scope = scopeEl ? scopeEl.value : 'all';
    var region = regionEl ? regionEl.value : '';
    var renameRussian = Boolean(renameEl && renameEl.checked);

    if (scope === 'region' && !region) {
      setBulkStatus('Выберите регион для тестовой выгрузки.', 'error');
      return;
    }
    if (genBtn) genBtn.disabled = true;
    setBulkStatus('Генерация CSV...', 'muted');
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
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));

      var blob = new Blob([data.csv], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = data.filename || 'eljefe-rupota-website.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      var s = data.stats || {};
      var result = document.getElementById('pota-bulk-result');
      if (result) {
        result.classList.remove('d-none');
        result.innerHTML = '<strong>Файл скачан:</strong> ' + esc(data.filename) +
          '. Изменений: <strong>' + esc(s.changedRows || 0) + '</strong>' +
          ' (website: ' + esc(s.websiteChanged || 0) + ', названий: ' + esc(s.renamed || 0) + ')' +
          '. Сохранено официальных сайтов в снапшот: ' + esc(s.snapshotSaved || 0) +
          '. Теперь загрузите этот CSV в El Jefe, проверьте превью и подтвердите.';
      }
      renderPreview(data.preview || [], renameRussian);
      setBulkStatus('Готово. Загрузите скачанный CSV в El Jefe → Upload CSV → Submit CSV.', 'ok');
    } catch (err) {
      setBulkStatus('Ошибка генерации: ' + err.message, 'error');
    } finally {
      if (genBtn) genBtn.disabled = false;
    }
  }

  window.initPotaBulkControls = function () {
    if (window.__potaBulkControlsInit) return;
    var fileEl = document.getElementById('pota-bulk-file');
    if (!fileEl) return;
    window.__potaBulkControlsInit = true;

    var analyzeBtn = document.getElementById('btn-pota-bulk-analyze');
    var genBtn = document.getElementById('btn-pota-bulk-generate');
    var scopeEl = document.getElementById('pota-bulk-scope');
    var regionEl = document.getElementById('pota-bulk-region');

    fileEl.addEventListener('change', async function () {
      var file = fileEl.files && fileEl.files[0];
      if (!file) {
        potaBulkCsvText = '';
        if (analyzeBtn) analyzeBtn.disabled = true;
        setBulkStatus('Файл ещё не выбран.', 'muted');
        return;
      }
      try {
        potaBulkCsvText = await file.text();
        if (analyzeBtn) analyzeBtn.disabled = false;
        setBulkStatus('Выбран файл: ' + file.name + ' (' + file.size.toLocaleString('ru-RU') + ' байт). Нажмите «Проверить CSV».', 'muted');
      } catch (err) {
        potaBulkCsvText = '';
        if (analyzeBtn) analyzeBtn.disabled = true;
        setBulkStatus('Не удалось прочитать файл: ' + err.message, 'error');
      }
    });

    if (analyzeBtn) analyzeBtn.addEventListener('click', analyzePotaBulkFile);
    if (genBtn) genBtn.addEventListener('click', generatePotaBulkCsv);
    if (scopeEl) {
      scopeEl.addEventListener('change', function () {
        var isRegion = scopeEl.value === 'region';
        if (regionEl) regionEl.disabled = !isRegion;
      });
    }
  };
})();
