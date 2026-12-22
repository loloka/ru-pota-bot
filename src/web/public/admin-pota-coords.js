(function () {
  var coordsCsvText = '';
  var coordsAnalysis = null;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setStatus(message, type) {
    var el = document.getElementById('pota-coords-status');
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

  function thresholdValue() {
    var el = document.getElementById('pota-coords-threshold');
    return el ? Number(el.value) : 0.2;
  }

  function countForThreshold(stats, threshold) {
    var b = stats.buckets || {};
    if (threshold >= 5) return b.over5km || 0;
    if (threshold >= 1) return (b.km1To5km || 0) + (b.over5km || 0);
    if (threshold >= 0.2) return (b.m200To1km || 0) + (b.km1To5km || 0) + (b.over5km || 0);
    return stats.outsideBoundary || 0;
  }

  function updateThresholdInfo() {
    var info = document.getElementById('pota-coords-threshold-info');
    if (!info || !coordsAnalysis) return;
    var n = countForThreshold(coordsAnalysis.stats || {}, thresholdValue());
    info.textContent = 'Будет исправлено парков: ' + n;
  }

  function renderStats(stats) {
    var wrap = document.getElementById('pota-coords-stats');
    if (!wrap) return;
    var b = stats.buckets || {};
    var cards = [
      { label: 'Строк в CSV', value: stats.totalRows, cls: 'bg-light text-dark border' },
      { label: 'RU-парков', value: stats.ruRows, cls: 'bg-primary text-white' },
      { label: 'Проверено по границам', value: stats.matchedOopt, cls: 'bg-info text-dark' },
      { label: 'Точка внутри ООПТ', value: stats.insideBoundary, cls: 'bg-success text-white' },
      { label: 'Точка POTA вне ООПТ', value: stats.outsideBoundary, cls: 'bg-danger text-white' },
      { label: 'Вне >1 км', value: (b.km1To5km || 0) + (b.over5km || 0), cls: 'bg-warning text-dark' },
    ];
    wrap.innerHTML = cards.map(function (c) {
      return '<div class="col-md-2 col-6">' +
        '<div class="card border-0 shadow-sm h-100 p-2 text-center ' + c.cls + '">' +
        '<div class="small opacity-75">' + esc(c.label) + '</div>' +
        '<div class="fs-5 fw-bold">' + esc(c.value) + '</div>' +
        '</div></div>';
    }).join('');
  }

  function renderPreview(rows) {
    var tbody = document.getElementById('pota-coords-preview');
    if (!tbody) return;
    if (!rows || rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted small py-3">Расхождений не найдено</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      return '<tr>' +
        '<td><span class="badge bg-dark font-monospace">' + esc(r.reference) + '</span></td>' +
        '<td class="small"><strong>' + esc(r.ooptTitle || r.name || '') + '</strong>' + (r.region ? '<div class="text-muted" style="font-size:11px;">' + esc(r.region) + '</div>' : '') + '</td>' +
        '<td class="font-monospace small">' + esc(r.currentLat) + ', ' + esc(r.currentLon) + '</td>' +
        '<td class="font-monospace small text-success">' + esc(r.suggestedLat) + ', ' + esc(r.suggestedLon) + '</td>' +
        '<td class="small">' + esc(r.distanceKm) + ' км</td>' +
        '</tr>';
    }).join('');
  }

  async function analyzeCoords() {
    if (!coordsCsvText) {
      setStatus('Сначала выберите CSV из El Jefe.', 'error');
      return;
    }
    var analyzeBtn = document.getElementById('btn-pota-coords-analyze');
    var genBtn = document.getElementById('btn-pota-coords-generate');
    if (analyzeBtn) analyzeBtn.disabled = true;
    if (genBtn) genBtn.disabled = true;
    setStatus('Сверка координат с границами ООПТ...', 'muted');
    try {
      var res = await fetch('/api/admin/pota-bulk/coords/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
        body: coordsCsvText,
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.status === 413) throw new Error('файл слишком большой для сервера (HTTP 413)');
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      coordsAnalysis = data;
      renderStats(data.stats || {});
      renderPreview(data.preview || []);
      var summary = document.getElementById('pota-coords-summary');
      if (summary) summary.classList.remove('d-none');
      var result = document.getElementById('pota-coords-result');
      if (result) result.classList.add('d-none');
      updateThresholdInfo();
      setStatus('Координаты проверены. Выберите порог и скачайте CSV для El Jefe.', 'ok');
      if (genBtn) genBtn.disabled = false;
    } catch (err) {
      setStatus('Ошибка проверки координат: ' + err.message, 'error');
      coordsAnalysis = null;
    } finally {
      if (analyzeBtn) analyzeBtn.disabled = !coordsCsvText;
    }
  }

  async function generateCoords() {
    if (!coordsCsvText || !coordsAnalysis) return;
    var genBtn = document.getElementById('btn-pota-coords-generate');
    var threshold = thresholdValue();
    if (genBtn) genBtn.disabled = true;
    setStatus('Подготовка CSV координат...', 'muted');
    try {
      var res = await fetch('/api/admin/pota-bulk/coords/generate?thresholdKm=' + encodeURIComponent(String(threshold)), {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
        body: coordsCsvText,
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.status === 413) throw new Error('файл слишком большой для сервера (HTTP 413)');
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      var s = data.stats || {};
      var isZip = Boolean(data.zipBase64);
      if (isZip) {
        triggerDownload(new Blob([base64ToBytes(data.zipBase64)], { type: 'application/zip' }), data.filename || 'eljefe-pota-coords.zip');
      } else {
        triggerDownload(new Blob([data.csv], { type: 'text/csv;charset=utf-8' }), data.filename || 'eljefe-pota-coords.csv');
      }
      var result = document.getElementById('pota-coords-result');
      if (result) {
        result.classList.remove('d-none');
        var files = Array.isArray(data.chunkFiles) ? data.chunkFiles : [];
        result.innerHTML = '<strong>Файл скачан:</strong> <code>' + esc(data.filename) + '</code>.<br>' +
          'Исправляется парков: <strong>' + esc(s.selectedToFix || 0) + '</strong> (порог ' + esc(s.thresholdKm) + ' км).' +
          (isZip ? ' Файлов в архиве: ' + esc(data.chunksCount || files.length) + ' (по ≤' + esc(s.maxPerFile || 1000) + ' парков). Распакуйте и загружайте CSV в El Jefe по очереди: Upload CSV → проверка → Submit CSV.' : ' Загрузите CSV в El Jefe → Upload CSV → проверьте изменения → Submit CSV.') +
          (files.length ? '<details class="mt-1"><summary class="small text-muted">Показать список файлов (' + files.length + ')</summary><div class="small font-monospace mt-1">' +
            files.map(function (f) { return esc(f.filename) + ' — ' + esc(f.rows) + ' парков'; }).join('<br>') + '</div></details>' : '');
      }
      renderPreview(data.preview || []);
      setStatus('Готово: CSV координат скачан.', 'ok');
    } catch (err) {
      setStatus('Ошибка подготовки CSV координат: ' + err.message, 'error');
    } finally {
      if (genBtn) genBtn.disabled = false;
    }
  }

  window.initPotaCoordsControls = function () {
    if (window.__potaCoordsControlsInit) return;
    var fileEl = document.getElementById('pota-coords-file');
    if (!fileEl) return;
    window.__potaCoordsControlsInit = true;

    var analyzeBtn = document.getElementById('btn-pota-coords-analyze');
    var genBtn = document.getElementById('btn-pota-coords-generate');
    var thresholdEl = document.getElementById('pota-coords-threshold');

    fileEl.addEventListener('change', async function () {
      var file = fileEl.files && fileEl.files[0];
      coordsAnalysis = null;
      var summary = document.getElementById('pota-coords-summary');
      if (summary) summary.classList.add('d-none');
      var result = document.getElementById('pota-coords-result');
      if (result) result.classList.add('d-none');
      if (genBtn) genBtn.disabled = true;
      if (!file) {
        coordsCsvText = '';
        if (analyzeBtn) analyzeBtn.disabled = true;
        setStatus('Файл ещё не выбран.', 'muted');
        return;
      }
      try {
        coordsCsvText = await file.text();
        if (analyzeBtn) analyzeBtn.disabled = false;
        setStatus('Выбран файл: ' + file.name + '. Нажмите «Проверить координаты».', 'muted');
      } catch (err) {
        coordsCsvText = '';
        if (analyzeBtn) analyzeBtn.disabled = true;
        setStatus('Не удалось прочитать файл: ' + err.message, 'error');
      }
    });

    if (analyzeBtn) analyzeBtn.addEventListener('click', analyzeCoords);
    if (genBtn) genBtn.addEventListener('click', generateCoords);
    if (thresholdEl) thresholdEl.addEventListener('change', updateThresholdInfo);
  };
})();
