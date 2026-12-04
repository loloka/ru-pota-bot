import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  Copy, 
  Check, 
  MapPin, 
  ExternalLink, 
  FileText, 
  Building2, 
  Calendar, 
  Maximize2, 
  Compass,
  Trees,
  Loader2,
  Sparkles,
  Edit3,
  Info,
  Navigation,
  User,
  MessageCircle,
  Mail,
  ArrowLeft,
  AlertTriangle
} from 'lucide-react';
import { telegram } from '../../services/telegram.js';
import { api } from '../../services/api.js';
import { 
  parseOoptForSubmitter, 
  formatR2bbxTemplate, 
  getYandexMapsUrl,
  isPotaRestrictedAte,
  parseCoordinatePair
} from '../../services/ooptUtils.js';

const POTA_QUICK_TYPES = [
  'State Natural Reserve',
  'Natural Monument',
  'National Park',
  'Nature Park',
  'State Nature Preserve',
  'Botanical Gardens',
  'Reserve',
  'UNESCO Biosphere Reserve'
];

export default function OoptModal({ oopt, language = 'RU', onClose, onShowOnMap }) {
  const [activeTab, setActiveTab] = useState('submitter'); // 'submitter' | 'passport'
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState(null);
  const [coordFlash, setCoordFlash] = useState(false);

  const copyField = (text, fieldName) => {
    if (!text) return;
    navigator.clipboard.writeText(String(text).trim()).then(() => {
      setCopiedField(fieldName);
      telegram.haptic.notification('success');
      setTimeout(() => setCopiedField(null), 1800);
    }).catch(() => {
      telegram.haptic.notification('error');
    });
  };

  // Editable Submitter form state
  const [form, setForm] = useState(() => parseOoptForSubmitter(oopt));

  useEffect(() => {
    if (!oopt?.nid) return;
    let isMounted = true;
    setLoading(true);
    setError(null);

    // Initial parse from basic card data
    const initialParsed = parseOoptForSubmitter(oopt);
    setForm(initialParsed);

    api.getOoptDetails(oopt.nid)
      .then((data) => {
        if (!isMounted) return;
        setDetails(data);

        // Merge freshly loaded details (coordinates, rf_subjects, documents, nested_oopt, clusters) into form
        const detailedParsed = parseOoptForSubmitter(data);
        setForm((prev) => ({
          ...prev,
          name: prev.name || detailedParsed.name,
          nameEn: prev.nameEn || detailedParsed.nameEn,
          statusEn: prev.statusEn || detailedParsed.statusEn,
          status: prev.status || detailedParsed.status,
          dxEntity: detailedParsed.dxEntity || prev.dxEntity,
          locationCode: detailedParsed.locationCode || prev.locationCode,
          lat: detailedParsed.lat || prev.lat,
          lon: detailedParsed.lon || prev.lon,
          region: detailedParsed.region || prev.region,
          site: prev.site || detailedParsed.site,
          clarification: (detailedParsed.clarification !== undefined && detailedParsed.clarification !== null) ? detailedParsed.clarification : prev.clarification,
          cluster_count: data.cluster_count || detailedParsed.cluster_count || prev.cluster_count || null,
          clusters: data.clusters || detailedParsed.clusters || prev.clusters || null,
          rusoir_url: data.rusoir_url || detailedParsed.rusoir_url || prev.rusoir_url || null,
        }));
      })
      .catch((err) => {
        if (isMounted) {
          setError(err.message);
          setDetails(oopt);
        }
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [oopt]);

  // Native Telegram BackButton & desktop Escape key navigation
  useEffect(() => {
    const handleBack = () => {
      onClose();
    };

    telegram.backButton.show(handleBack);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      telegram.backButton.hide(handleBack);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  if (!oopt) return null;

  const current = details || oopt;
  const isReorganized = Boolean(current.is_reorganized || (current.status && current.status.toLowerCase() !== 'действующий'));
  const parentPota = current.parent_pota;
  const isRestricted = Boolean(current.pota_restricted || isPotaRestrictedAte(current.ate || current.rf_subjects || form.region));
  const previewText = formatR2bbxTemplate(form);
  const yandexInfo = getYandexMapsUrl(form.lat, form.lon, form.name, form.region);

  const nestedList = Array.isArray(current.parsedNestedOopt) 
    ? current.parsedNestedOopt 
    : (Array.isArray(current.nested_oopt) 
        ? current.nested_oopt 
        : (typeof current.nested_oopt === 'string' 
            ? (() => { try { return JSON.parse(current.nested_oopt); } catch(_) { return []; } })() 
            : []));

  const clusterList = Array.isArray(current.parsedClusters)
    ? current.parsedClusters
    : (Array.isArray(current.clusters)
        ? current.clusters
        : (typeof current.clusters === 'string'
            ? (() => { try { return JSON.parse(current.clusters); } catch(_) { return []; } })()
            : []));
  const effectiveClusterCount = Number(current.cluster_count) || (clusterList ? clusterList.length : 0);

  const documentsList = Array.isArray(current.documents)
    ? current.documents
    : (typeof current.documents === 'string'
        ? (() => { try { const parsed = JSON.parse(current.documents); return Array.isArray(parsed) ? parsed : []; } catch(_) { return []; } })()
        : []);

  const formatRegimeText = (raw) => {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|li|div|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&laquo;|&raquo;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };
  const regimeAllowedText = formatRegimeText(current.regime_allowed);
  const regimeForbiddenText = formatRegimeText(current.regime_forbidden);

  const handleInputChange = (field, value) => {
    setForm((prev) => ({
      ...prev,
      [field]: value
    }));
  };

  const handleCoordSmartPasteOrInput = (value) => {
    const parsed = parseCoordinatePair(value);
    if (parsed) {
      setForm((prev) => ({
        ...prev,
        lat: parsed.lat.toFixed(4),
        lon: parsed.lon.toFixed(4)
      }));
      setCoordFlash(true);
      setTimeout(() => setCoordFlash(false), 2000);
      try { telegram.haptic.notification('success'); } catch (_) {}
      return true;
    }
    return false;
  };

  const handleAiTranslate = async () => {
    const textToTranslate = form.name || oopt?.title || '';
    if (!textToTranslate) return;
    try {
      setTranslating(true);
      const res = await api.translateOoptName(textToTranslate, form.status || oopt?.category || '');
      if (res && res.translated) {
        handleInputChange('nameEn', res.translated);
        telegram.haptic.notification('success');
      }
    } catch (err) {
      console.warn('AI translation failed:', err.message);
      telegram.haptic.notification('warning');
    } finally {
      setTranslating(false);
    }
  };

  // Copy formatted application to clipboard
  const handleCopySubmitter = () => {
    navigator.clipboard.writeText(previewText).then(() => {
      setCopied(true);
      telegram.haptic.notification('success');
      setTimeout(() => setCopied(false), 2500);
    }).catch(() => {
      telegram.haptic.notification('error');
    });
  };

  const getSigBadge = (sig, display) => {
    if (sig === 'federal') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
          🏛️ {display || 'Федеральное'}
        </span>
      );
    }
    if (sig === 'regional') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          🌲 {display || 'Региональное'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
        🏡 {display || 'Местное'}
      </span>
    );
  };

  const modalContent = (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 pt-14 pb-safe bg-black/75 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div 
        className="relative w-full max-w-lg max-h-[85vh] sm:max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between p-3 sm:p-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/90 gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-200/80 dark:bg-slate-700 hover:bg-emerald-500 hover:text-white dark:hover:bg-emerald-600 rounded-xl border border-slate-300/60 dark:border-slate-600 transition-all shrink-0 active:scale-95 shadow-xs"
            title="Вернуться к списку ООПТ"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Назад</span>
          </button>

          <div className="flex-1 min-w-0 px-1">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              {getSigBadge(current.sig, current.sig_display)}
              {current.category && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  {current.category}
                </span>
              )}
              {current.status && (
                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium ${
                  isReorganized
                    ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold'
                    : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                }`}>
                  {isReorganized ? '⚠️ ' : '● '}
                  {current.status}
                </span>
              )}
              {parentPota && (
                <a
                  href={`https://next.pota.app/park/${parentPota.reference}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 border border-cyan-500/30 hover:underline"
                >
                  В составе {parentPota.reference}
                </a>
              )}
              {current.pota_ref && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  <Sparkles className="w-3 h-3 text-emerald-500" />
                  В POTA: {current.pota_ref}
                </span>
              )}
              {effectiveClusterCount >= 2 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30">
                  <Compass className="w-3 h-3 text-violet-500" />
                  Кластеров: {effectiveClusterCount}
                </span>
              )}
            </div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight truncate">
              {current.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-xl hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors shrink-0"
            title="Закрыть"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="flex border-b border-slate-100 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/60 p-1 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('submitter')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'submitter'
                ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
            {language === 'EN' ? '📋 POTA Proposal (R2BBX)' : '📋 Заявка POTA (R2BBX)'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('passport')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'passport'
                ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Trees className="w-3.5 h-3.5 text-slate-400" />
            {language === 'EN' ? '🌲 Reserve Passport' : '🌲 Паспорт ООПТ'}
          </button>
        </div>

        {/* Scrollable Modal Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm">
          {activeTab === 'submitter' ? (
            /* POTA Park Submitter (spec by Manu R2BBX) */
            <div className="space-y-3.5">
              {/* Reorganized Warning Banner (Top & Bright) */}
              {isReorganized && (
                <div className="p-3.5 rounded-2xl bg-amber-500/15 dark:bg-amber-500/20 border-2 border-amber-500/40 text-amber-950 dark:text-amber-200 text-xs shadow-sm space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-sm text-red-600 dark:text-red-400">
                          ⚠️ ВНИМАНИЕ: Территория РЕОРГАНИЗОВАНА (упразднена)
                        </div>
                        <div className="text-[11px] leading-relaxed text-amber-900 dark:text-amber-300 mt-0.5">
                          По официальным данным реестра ООПТ данный объект имеет статус: <span className="font-bold text-red-600 dark:text-red-400">«реорганизованный»</span>. В текущем виде как отдельная единица он больше не существует.
                        </div>
                      </div>
                    </div>
                    {parentPota && (
                      <a
                        href={`https://next.pota.app/park/${parentPota.reference}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 shrink-0 shadow-sm"
                      >
                        <ExternalLink className="w-3 h-3" />
                        {parentPota.reference}
                      </a>
                    )}
                  </div>

                  {parentPota ? (
                    <div className="p-2.5 bg-white/80 dark:bg-slate-900/70 rounded-xl border border-amber-500/30 text-[11px] text-slate-800 dark:text-slate-200">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                        <Trees className="w-3.5 h-3.5" />
                        <span>Вошёл в состав парка POTA:</span>
                        <span className="font-bold font-mono">{parentPota.reference}</span> — {parentPota.name}
                      </div>
                      {parentPota.notes && (
                        <div className="text-slate-600 dark:text-slate-400 mt-1 text-[10px] italic">
                          {parentPota.notes}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                      ℹ️ Проверьте, не вошла ли эта территория в состав соседнего заповедника или нацпарка перед подачей заявки.
                    </div>
                  )}
                </div>
              )}

              {current.pota_ref && (
                <div className="p-3 rounded-xl bg-emerald-500/10 dark:bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-between gap-2.5 text-xs shadow-xs">
                  <div className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-emerald-800 dark:text-emerald-200">
                        Объект уже добавлен в POTA!
                      </div>
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                        Референс: <span className="font-mono font-bold text-emerald-800 dark:text-emerald-200">{current.pota_ref}</span> {current.pota_name ? `(${current.pota_name})` : ''}. Повторная заявка не требуется.
                      </div>
                    </div>
                  </div>
                  <a
                    href={`https://next.pota.app/park/${current.pota_ref}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 shrink-0 shadow-sm"
                  >
                    <ExternalLink className="w-3 h-3" />
                    pota.app
                  </a>
                </div>
              )}

              {isRestricted && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs shadow-sm flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold mb-0.5">Включение в POTA временно недоступно</div>
                    <div className="text-[11px] leading-relaxed text-amber-700 dark:text-amber-300/90">
                      По решению международного комитета POTA приём и регистрация новых природных объектов данного региона временно приостановлены по соображениям безопасности.
                    </div>
                  </div>
                </div>
              )}

              {/* Coordinator Guideline Card */}
              <div className="p-3 rounded-xl bg-amber-500/10 dark:bg-amber-950/30 border border-amber-500/20 text-xs text-amber-900 dark:text-amber-200">
                <div className="font-semibold flex items-center gap-1.5 text-amber-800 dark:text-amber-300 mb-1">
                  <Info className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Правила координатора POTA (R2BBX):</span>
                </div>
                <ul className="space-y-0.5 text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-300/90 list-disc list-inside">
                  <li><strong>Охранный статус:</strong> только официальные ООПТ РФ (регионального или федерального значения). Городские скверы и парки отдыха без статуса ООПТ не допускаются правилами POTA.</li>
                  <li><strong>Название (RU):</strong> основное имя для POTA теперь подаётся на <strong>русском языке</strong> (напр. <em>Лосиный Остров</em>, <em>Опочецкий</em>) без кавычек и статусов (официальное требование комитета POTA для El Jefe).</li>
                  <li><strong>На английском:</strong> перевод/транслит (напр. <em>Lakeside (Priozernyy)</em>) для международных карточек.</li>
                  <li><strong>Статус:</strong> <em>Национальный парк</em>, <em>Природный заказник</em> и т.д.</li>
                  <li><strong>Регионы:</strong> указать все субъекты, если ООПТ на стыке (напр. <em>Москва, Московская область</em>).</li>
                  <li><strong>Сайт:</strong> приоритет — NextGIS (node/:id) или официальный сайт парка. Википедия, VK и коммерческие сайты не принимаются.</li>
                  <li><strong>Куда отправлять:</strong> в Telegram <a href="https://t.me/ManuUmAn" target="_blank" rel="noreferrer" className="font-bold underline">@ManuUmAn</a> или по почте <a href="mailto:r2bbx.mua@gmail.com" className="font-bold underline">r2bbx.mua@gmail.com</a>.</li>
                </ul>
              </div>

              {/* Editable Fields Grid */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        1. Название парка/ООПТ (RU) <span className="text-emerald-500">*</span>
                      </label>
                      {form.name && (
                        <button
                          type="button"
                          onClick={() => copyField(form.name, 'name')}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                          title="Скопировать название RU"
                        >
                          {copiedField === 'name' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedField === 'name' ? 'Скопировано' : 'Копировать'}</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={form.name}
                      onChange={(e) => handleInputChange('name', e.target.value)}
                      placeholder="напр. Лосиный Остров"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        2. Название для POTA (EN) <span className="text-emerald-500">*</span>
                      </label>
                      {form.nameEn && (
                        <button
                          type="button"
                          onClick={() => copyField(form.nameEn, 'nameEn')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
                          title="Скопировать название EN для POTA"
                        >
                          {copiedField === 'nameEn' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedField === 'nameEn' ? 'Скопировано!' : 'Копировать'}</span>
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type="text"
                        value={form.nameEn || ''}
                        onChange={(e) => handleInputChange('nameEn', e.target.value)}
                        placeholder="напр. Lakeside (Priozernyy)"
                        className="w-full pl-3 pr-28 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 rounded-xl bg-emerald-500/5 dark:bg-emerald-950/20 border border-emerald-500/30 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      />
                      <button
                        type="button"
                        onClick={handleAiTranslate}
                        disabled={translating || !form.name}
                        title="Сгенерировать перевод названия на английский через нейросеть"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 active:scale-95 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5 transition-all disabled:opacity-40 cursor-pointer shadow-2xs whitespace-nowrap"
                      >
                        {translating ? (
                          <Loader2 className="w-3 h-3 animate-spin text-emerald-500" />
                        ) : (
                          <Sparkles className="w-3 h-3 text-emerald-500" />
                        )}
                        <span>{translating ? 'Перевод...' : 'AI перевод'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        3. Тип парка / Статус POTA (EN) <span className="text-emerald-500">*</span>
                      </label>
                      {form.statusEn && (
                        <button
                          type="button"
                          onClick={() => copyField(form.statusEn, 'statusEn')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
                          title="Скопировать тип парка для EL JEFE"
                        >
                          {copiedField === 'statusEn' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedField === 'statusEn' ? 'Скопировано!' : 'Скопировать тип'}</span>
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type="text"
                        value={form.statusEn || ''}
                        onChange={(e) => handleInputChange('statusEn', e.target.value)}
                        placeholder="напр. State Natural Reserve"
                        className="w-full pl-3 pr-8 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 rounded-xl bg-emerald-500/5 dark:bg-emerald-950/20 border border-emerald-500/30 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      />
                      {form.statusEn && (
                        <button
                          type="button"
                          onClick={() => copyField(form.statusEn, 'statusEn')}
                          title="Скопировать тип парка"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all"
                        >
                          {copiedField === 'statusEn' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {POTA_QUICK_TYPES.map((type) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => {
                            handleInputChange('statusEn', type);
                            copyField(type, 'statusEn');
                          }}
                          className={`px-1.5 py-0.5 text-[10px] rounded-md font-medium transition-all ${
                            form.statusEn === type
                              ? 'bg-emerald-600 text-white shadow-2xs'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-400 border border-slate-200/60 dark:border-slate-700'
                          }`}
                          title={`Выбрать и скопировать ${type}`}
                        >
                          {type === 'UNESCO Biosphere Reserve' ? '🌿 UNESCO' : type}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        4. Статус (парк/ООПТ и т.п.) (RU) <span className="text-emerald-500">*</span>
                      </label>
                      {form.status && (
                        <button
                          type="button"
                          onClick={() => copyField(form.status, 'status')}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                          title="Скопировать статус RU"
                        >
                          {copiedField === 'status' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedField === 'status' ? 'Скопировано' : 'Копировать'}</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={form.status}
                      onChange={(e) => handleInputChange('status', e.target.value)}
                      placeholder="напр. Государственный природный заказник (Региональное значение)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>
                </div>

                {/* DX Entity & POTA Location */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      5. DX Entity (POTA) <span className="text-emerald-500">*</span>
                    </label>
                    <select
                      value={form.dxEntity || 'European Russia (RU)'}
                      onChange={(e) => handleInputChange('dxEntity', e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    >
                      <option value="European Russia (RU)">🇪🇺 European Russia (RU)</option>
                      <option value="Asiatic Russia (RU)">🌏 Asiatic Russia (RU)</option>
                      <option value="Kaliningrad (RU)">🏰 Kaliningrad (RU)</option>
                      <option value="Franz Josef Land (RU)">❄️ Franz Josef Land (RU)</option>
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        6. Локация POTA (ISO код) <span className="text-emerald-500">*</span>
                      </label>
                      {form.locationCode && (
                        <button
                          type="button"
                          onClick={() => copyField(form.locationCode, 'locationCode')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
                          title="Скопировать локацию POTA"
                        >
                          {copiedField === 'locationCode' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedField === 'locationCode' ? 'Скопировано!' : 'Скопировать'}</span>
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type="text"
                        value={form.locationCode || ''}
                        onChange={(e) => handleInputChange('locationCode', e.target.value)}
                        placeholder="напр. RU-ST или RU-MOS, RU-MOW"
                        className="w-full pl-3 pr-8 py-2 text-xs font-mono font-semibold rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      />
                      {form.locationCode && (
                        <button
                          type="button"
                          onClick={() => copyField(form.locationCode, 'locationCode')}
                          title="Скопировать локацию"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all"
                        >
                          {copiedField === 'locationCode' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Coordinates Row (4 decimal precision per R2BBX) */}
                <div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          7. Широта (Lat) <span className="text-emerald-500">*</span>
                        </label>
                        {form.lat && (
                          <button
                            type="button"
                            onClick={() => copyField(form.lat, 'lat')}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                            title="Скопировать широту"
                          >
                            {copiedField === 'lat' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedField === 'lat' ? 'Скопировано' : 'Копировать'}</span>
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={form.lat}
                        onPaste={(e) => {
                          const text = e.clipboardData ? (e.clipboardData.getData('text/plain') || e.clipboardData.getData('text')) : '';
                          if (text && handleCoordSmartPasteOrInput(text)) {
                            e.preventDefault();
                          }
                        }}
                        onChange={(e) => {
                          if (!handleCoordSmartPasteOrInput(e.target.value)) {
                            handleInputChange('lat', e.target.value);
                          }
                        }}
                        onClick={(e) => e.target.select()}
                        onFocus={(e) => e.target.select()}
                        placeholder="55.8772"
                        className={`w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-800 border ${coordFlash ? 'border-emerald-500 ring-2 ring-emerald-500/50 bg-emerald-500/10' : 'border-slate-200 dark:border-slate-700'} text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40 select-text transition-all`}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          8. Долгота (Lon) <span className="text-emerald-500">*</span>
                        </label>
                        {form.lon && (
                          <button
                            type="button"
                            onClick={() => copyField(form.lon, 'lon')}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                            title="Скопировать долготу"
                          >
                            {copiedField === 'lon' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedField === 'lon' ? 'Скопировано' : 'Копировать'}</span>
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={form.lon}
                        onPaste={(e) => {
                          const text = e.clipboardData ? (e.clipboardData.getData('text/plain') || e.clipboardData.getData('text')) : '';
                          if (text && handleCoordSmartPasteOrInput(text)) {
                            e.preventDefault();
                          }
                        }}
                        onChange={(e) => {
                          if (!handleCoordSmartPasteOrInput(e.target.value)) {
                            handleInputChange('lon', e.target.value);
                          }
                        }}
                        onClick={(e) => e.target.select()}
                        onFocus={(e) => e.target.select()}
                        placeholder="37.7818"
                        className={`w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-800 border ${coordFlash ? 'border-emerald-500 ring-2 ring-emerald-500/50 bg-emerald-500/10' : 'border-slate-200 dark:border-slate-700'} text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40 select-text transition-all`}
                      />
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-1.5 px-0.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span><strong>Умная вставка:</strong> скопируйте координаты в Яндекс.Картах (правой кнопкой ➔ «Скопировать координаты») и вставьте в любое поле — бот автоматически разделит их на Широту и Долготу.</span>
                  </div>
                </div>

                {/* Map Tools & Verification Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center text-xs">
                    {loading ? (
                      <span className="flex items-center gap-1.5 text-slate-400 text-[11px]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                        Запрос координат...
                      </span>
                    ) : form.lat && form.lon ? (
                      <span className="text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold flex items-center gap-1">
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        Координаты указаны {(current.rusoir_url || form.rusoir_url) ? '(RusOIR)' : '(4 знака)'}
                      </span>
                    ) : (
                      <span className="text-amber-600 dark:text-amber-400 text-[11px] font-medium">
                        Координаты отсутствуют в базе
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (onShowOnMap) {
                          onShowOnMap({
                            ...current,
                            ...form,
                            lat: form.lat,
                            lon: form.lon,
                            name: form.name || current.title,
                            title: form.name || current.title,
                          });
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 transition-all active:scale-95 shadow-xs"
                      title="Показать объект на большой интерактивной карте POTA"
                    >
                      <MapPin className="w-3.5 h-3.5 text-emerald-500" />
                      <span>На карте</span>
                    </button>

                    {yandexInfo && (
                      <a
                        href={yandexInfo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/25 transition-all active:scale-95 shadow-xs"
                      >
                        <Navigation className="w-3.5 h-3.5 text-amber-500" />
                        <span>{yandexInfo.label}</span>
                      </a>
                    )}

                    <a
                      href={current.rusoir_url || form.rusoir_url || (current.nid ? `/api/tma/oopt/${current.nid}/rusoir` : 'https://rusoir.com/grounds')}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 transition-all active:scale-95 shadow-xs"
                      title="Открыть объект в базе природных территорий RusOIR (rusoir.com)"
                    >
                      <Trees className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{(current.rusoir_url || form.rusoir_url) ? 'RusOIR ✓' : 'RusOIR'}</span>
                    </a>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      9. Регион России (субъекты РФ) <span className="text-emerald-500">*</span>
                    </label>
                    {form.region && (
                      <button
                        type="button"
                        onClick={() => copyField(form.region, 'region')}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                        title="Скопировать регион"
                      >
                        {copiedField === 'region' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedField === 'region' ? 'Скопировано' : 'Копировать'}</span>
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={form.region}
                    onChange={(e) => handleInputChange('region', e.target.value)}
                    placeholder="напр. Москва, Московская область"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        10. Сайт объекта, ссылка <span className="text-emerald-500">*</span>
                      </label>
                      {form.site && (
                        <button
                          type="button"
                          onClick={() => copyField(form.site, 'site')}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                          title="Скопировать ссылку"
                        >
                          {copiedField === 'site' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedField === 'site' ? 'Скопировано' : 'Копировать'}</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => current.nid && handleInputChange('site', `https://ooptaari.nextgis.ru/node/${current.nid}`)}
                        className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 font-medium transition-colors"
                        title="Установить ссылку NextGIS (приоритет R2BBX)"
                      >
                        NextGIS (R2BBX)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleInputChange('site', 'https://');
                          setTimeout(() => {
                            const inputEl = document.getElementById('oopt-modal-site-input');
                            if (inputEl) {
                              inputEl.focus();
                              inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
                            }
                          }, 50);
                        }}
                        className="px-1.5 py-0.5 text-[10px] rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600 font-medium transition-colors"
                        title="Ввести собственный сайт парка или заповедника"
                      >
                        Свой сайт
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    id="oopt-modal-site-input"
                    value={form.site}
                    onChange={(e) => handleInputChange('site', e.target.value)}
                    placeholder="https://ooptaari.nextgis.ru/node/... или сайт заповедника"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                  <div className="text-[11px] text-slate-400 mt-1">
                    Приоритет: собственный сайт парка или NextGIS по требованию R2BBX. Без Википедии и соцсетей.
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        11. Уточнение / Comments (не обязательно)
                      </label>
                      {form.clarification && (
                        <button
                          type="button"
                          onClick={() => copyField(form.clarification, 'clarification')}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                          title="Скопировать комментарий"
                        >
                          {copiedField === 'clarification' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedField === 'clarification' ? 'Скопировано' : 'Копировать'}</span>
                        </button>
                      )}
                    </div>
                    <span 
                      className={`text-[11px] font-mono ${
                        (form.clarification?.length || 0) > 255 
                          ? 'text-rose-500 font-bold' 
                          : (form.clarification?.length || 0) > 220 
                            ? 'text-amber-500 font-semibold' 
                            : 'text-slate-400'
                      }`}
                    >
                      {form.clarification?.length || 0} / 255
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={form.clarification}
                    onChange={(e) => handleInputChange('clarification', e.target.value)}
                    placeholder="Границы, кластерные участки, вложенные ООПТ (лимит 255 символов)"
                    className={`w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border ${
                      (form.clarification?.length || 0) > 255
                        ? 'border-rose-500 dark:border-rose-500'
                        : 'border-slate-200 dark:border-slate-700'
                    } text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40 resize-none`}
                  />
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Строгий лимит админки координатора POTA: не более 255 символов на всё поле.
                  </div>
                </div>
              </div>

              {/* Live Preview Box */}
              <div className="pt-1">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Готовый текст для отправки R2BBX:
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySubmitter}
                    className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                      copied
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'bg-emerald-500 text-white hover:bg-emerald-600 active:scale-95'
                    }`}
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Скопировано!' : 'Скопировать заявку'}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-emerald-400 font-mono text-[11px] leading-relaxed whitespace-pre-wrap select-all border border-slate-800 overflow-x-auto shadow-inner">
                  {previewText}
                </pre>

                {/* Quick send actions */}
                <div className="mt-2.5 flex flex-col gap-2">
                  {isRestricted ? (
                    <div className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400 font-medium">
                      ⛔ Отправка заявки координатору POTA заблокирована (приём объектов данного региона временно приостановлен комитетом POTA)
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (!copied) handleCopySubmitter();
                            telegram.openTelegramLink('https://t.me/ManuUmAn');
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 text-xs font-semibold transition-all duration-150 active:scale-96 cursor-pointer shadow-sm"
                        >
                          <User className="w-3.5 h-3.5 shrink-0" />
                          <span>Отправить в TG (@ManuUmAn)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!copied) handleCopySubmitter();
                            const subject = encodeURIComponent(`Заявка POTA: ${form.nameEn || form.name}`);
                            const body = encodeURIComponent(previewText);
                            window.location.href = `mailto:r2bbx.mua@gmail.com?subject=${subject}&body=${body}`;
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-purple-500/10 hover:bg-purple-500/20 text-purple-600 dark:text-purple-400 border border-purple-500/25 text-xs font-semibold transition-all duration-150 active:scale-96 cursor-pointer shadow-sm"
                          title="Открыть почтовую программу с готовым текстом заявки"
                        >
                          <Mail className="w-3.5 h-3.5 shrink-0" />
                          <span>Отправить на Email</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!copied) handleCopySubmitter();
                          telegram.openTelegramLink('https://t.me/+Pek5olQhfPdiZDIy');
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/25 text-xs font-semibold transition-all duration-150 active:scale-96 cursor-pointer shadow-sm"
                      >
                        <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>В чат RU-POTA (Telegram)</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full mt-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-all duration-150 active:scale-96 cursor-pointer border border-slate-200/80 dark:border-slate-700/80 shadow-xs"
                  >
                    <ArrowLeft className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                    <span>Вернуться к списку ООПТ</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Passport Tab: Comprehensive Registry Data */
            <div className="space-y-4">
              {/* Location & Coordinates */}
              <div className="space-y-2">
                <div className="flex items-start gap-2 text-slate-700 dark:text-slate-300">
                  <MapPin className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">Регион: </span>
                    <span>{current.rf_subjects || current.ate || 'Не указан'}</span>
                  </div>
                </div>

                {current.lat && current.lon ? (
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60">
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">Координаты центра</div>
                      <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 tnum">
                        {Number(current.lat).toFixed(4)}, {Number(current.lon).toFixed(4)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {yandexInfo?.url && (
                        <a
                          href={yandexInfo.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 transition-all duration-150 active:scale-96 shadow-sm cursor-pointer"
                          title="Открыть границы и координаты в Яндекс.Картах"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Яндекс Карты</span>
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400 italic">
                    Координаты для данного объекта уточняются
                  </div>
                )}
              </div>

              {/* Characteristics Grid */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mb-1">
                    <Maximize2 className="w-3.5 h-3.5 text-emerald-500" />
                    Площадь
                  </div>
                  <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {current.area ? `${Number(current.area).toLocaleString('ru-RU')} га` : 'Не указана'}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mb-1">
                    <Calendar className="w-3.5 h-3.5 text-teal-500" />
                    Дата создания
                  </div>
                  <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {current.start_date || 'Не указана'}
                  </div>
                </div>
              </div>

              {/* Profile & Agency */}
              {current.profile && (
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Профиль: </span>
                  <span className="text-slate-600 dark:text-slate-400">{current.profile}</span>
                </div>
              )}

              {current.agency && (
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    Ведомство
                  </div>
                  <div className="text-slate-600 dark:text-slate-400 leading-snug">{current.agency}</div>
                </div>
              )}

              {/* Nested OOPTs (Наличие в границах ООПТ иных ООПТ) */}
              {nestedList && nestedList.length > 0 && (
                <div className="pt-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 mb-2">
                    <Trees className="w-3.5 h-3.5 text-emerald-500" />
                    <span>В границах объекта находятся иные ООПТ ({nestedList.length})</span>
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {nestedList.map((item, idx) => (
                      <div 
                        key={idx}
                        className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-xs flex items-center justify-between gap-2"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200 leading-snug truncate">
                          {typeof item === 'string' ? item : (item.name || item.title)}
                        </span>
                        {item.pota_ref ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shrink-0">
                            <Sparkles className="w-2.5 h-2.5 text-emerald-500" />
                            {item.pota_ref}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 shrink-0">не в POTA</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Clusters (Кластерность / обособленные участки) */}
              {clusterList && clusterList.length > 0 && (
                <div className="pt-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 mb-2">
                    <Compass className="w-3.5 h-3.5 text-violet-500" />
                    <span>Кластерные участки ({effectiveClusterCount})</span>
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {clusterList.map((item, idx) => (
                      <div 
                        key={idx}
                        className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-xs flex items-center justify-between gap-2"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200 leading-snug truncate">
                          {typeof item === 'string' ? item : (item.name || 'Участок')}
                        </span>
                        {typeof item === 'object' && item.area && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-200/60 dark:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0">
                            {item.area}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Conservation Regime (Allowed & Forbidden activities) */}
              {(regimeAllowedText || regimeForbiddenText) && (
                <div className="pt-2 space-y-2">
                  {regimeAllowedText && (
                    <div className="p-2.5 rounded-xl bg-emerald-500/5 dark:bg-emerald-500/10 border border-emerald-500/20 text-xs">
                      <div className="font-bold text-emerald-700 dark:text-emerald-300 mb-1">
                        ✅ Разрешённые виды деятельности
                      </div>
                      <div className="text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed max-h-40 overflow-y-auto pr-1">
                        {regimeAllowedText}
                      </div>
                    </div>
                  )}
                  {regimeForbiddenText && (
                    <div className="p-2.5 rounded-xl bg-rose-500/5 dark:bg-rose-500/10 border border-rose-500/20 text-xs">
                      <div className="font-bold text-rose-700 dark:text-rose-300 mb-1">
                        ⛔ Запрещённые виды деятельности
                      </div>
                      <div className="text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed max-h-40 overflow-y-auto pr-1">
                        {regimeForbiddenText}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Official Documents with direct PDF links */}
              {documentsList.length > 0 && (
                <div className="pt-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 mb-2">
                    <FileText className="w-3.5 h-3.5 text-emerald-500" />
                    Правоустанавливающие документы ({documentsList.length})
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {documentsList.map((doc, idx) => (
                      <div 
                        key={doc.id || idx}
                        className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-xs flex items-start justify-between gap-2"
                      >
                        <div className="flex-1">
                          <div className="font-semibold text-slate-800 dark:text-slate-200 leading-tight">
                            {doc.title || doc.category || 'Документ'}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {[doc.number ? `№ ${doc.number}` : null, doc.date_accepted].filter(Boolean).join(' от ')}
                          </div>
                        </div>
                        {doc.file_url && (
                          <a
                            href={doc.file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 rounded hover:bg-emerald-500/10 shrink-0"
                            title="Скачать PDF"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {/* Dedicated Back to List Button */}
              <div className="pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-all active:scale-98 border border-slate-200/80 dark:border-slate-700/80 shadow-xs"
                >
                  <ArrowLeft className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>{language === 'EN' ? 'Back to OOPT Catalog' : 'Вернуться к списку ООПТ'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/90 flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-200/80 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 font-semibold transition-all active:scale-95 shadow-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{language === 'EN' ? 'Back to List' : 'Назад к списку'}</span>
          </button>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
            {language === 'EN' ? 'Registry ID:' : 'ID в реестре:'} <strong>{current.nid}</strong>
          </span>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}
