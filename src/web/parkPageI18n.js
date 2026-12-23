import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCATIONS_PATH = path.resolve(__dirname, '../data/pota_locations.json');

let potaLocationNames = null;

function getPotaLocationNames() {
  if (potaLocationNames) return potaLocationNames;
  const map = new Map();
  try {
    const list = JSON.parse(fs.readFileSync(LOCATIONS_PATH, 'utf8'));
    if (Array.isArray(list)) {
      for (const loc of list) {
        if (loc?.locationDesc) map.set(String(loc.locationDesc).toUpperCase(), loc.locationName || loc.locationDesc);
      }
    }
  } catch (_) {}
  potaLocationNames = map;
  return map;
}

export function normalizeLang(raw) {
  return String(raw || '').trim().toLowerCase() === 'en' ? 'en' : 'ru';
}

export const PARK_PAGE_I18N = {
  ru: {
    langCode: 'ru',
    pageSuffix: 'RU-POTA',
    pageTitleSuffix: 'RU-POTA',
    ooptBadge: 'ООПТ',
    switchLangLabel: 'EN',
    switchLangTitle: 'English version',
    switchLangHref: '?lang=en',

    noData: 'Нет данных',
    noDocuments: 'Документы не прикреплены.',
    documentFallback: 'Документ',
    noSourceLinks: 'Ссылки на первоисточники отсутствуют.',
    officialWebsite: 'Официальный сайт',
    potaApp: 'POTA.app',
    ooptRegistry: 'карта.оцзк.рф',
    rusoir: 'RusOIR',

    statActivations: 'Активации',
    statQso: 'QSO',
    statAttempts: 'Попытки',
    statFirstActivator: 'Первый активатор',
    statUserActivations: 'Ваши активации',

    moderatedPending: 'На модерации',
    radioAmateur: 'Радиолюбитель',
    noteAccess: 'Подъезд:',
    noteRoad: 'Дорога:',
    noteComms: 'Связь:',
    noteParking: 'Стоянка:',
    noNotes: 'Одобренных заметок пока нет. Будьте первым!',
    noPhotos: 'Фотографий пока нет.',
    parkPhotoAlt: 'Фото парка',

    metaRegion: 'Регион / Субъекты РФ',
    metaCategory: 'Категория ООПТ',
    metaSignificance: 'Значение',
    metaArea: 'Площадь',
    metaRda: 'Район RDA',
    areaUnit: 'га',

    potaOnlyBannerTitle: 'Официальный парк POTA без привязанного паспорта ООПТ РФ.',
    potaOnlyBannerText: 'Данные о границах, режиме охраны и документах появятся после сопоставления с реестром ООПТ.',
    matchInAdmin: 'Сопоставить в админке',

    sectionPotaStats: 'Статистика POTA',
    sectionMap: 'Карта и границы',
    sectionRegime: 'Режим охраны',
    sectionAllowed: 'Разрешено',
    sectionForbidden: 'Запрещено',
    regimeAllowedEmpty: 'Сведения о разрешённой деятельности не указаны.',
    regimeForbiddenEmpty: 'Сведения об ограничениях не указаны.',
    sectionDocs: 'Документы и первоисточники',
    sectionDocuments: 'Документы',
    sectionSources: 'Первоисточники',
    sectionSourcesOnly: 'Первоисточники',
    legalTextNotice: '',

    sectionCommunity: 'Народная база',
    communityNotes: 'Заметки радиолюбителей',
    communityPhotos: 'Фотографии',
    adminNoteTitle: 'Заметка администратора',
    adminNoteEmpty: 'Закреплённой заметки администратора нет.',
    adminNotePlaceholder: 'Текст заметки администратора...',
    adminNoteSave: 'Сохранить заметку',
    adminNoteDelete: 'Удалить заметку',
    adminNoteSaved: 'Сохранено.',
    adminNoteSaveError: 'Ошибка сохранения.',

    addNoteTitle: 'Добавить заметку',
    phAccess: 'Подъезд (откуда заезжать, КПП, шлагбаум)',
    phRoad: 'Дорога (асфальт, грунт, нужен ли 4x4)',
    phComms: 'Связь (сотовая связь, интернет)',
    phParking: 'Стоянка (где встать с антенной)',
    phComment: 'Комментарий: опыт активации, особенности места...',
    submitModeration: 'Отправить на модерацию',
    uploadPhotoTitle: 'Загрузить фото',
    uploadPhoto: 'Загрузить фото',
    phCaption: 'Подпись к фото (необязательно)',

    rejectedTitle: 'Регистрация позывного отклонена координатором.',
    rejectedText: 'Добавление заметок и фотографий в «Народную базу» недоступно.',
    pendingTitle: 'Ваш позывной ожидает подтверждения координатором.',
    pendingText: 'Как только заявка будет одобрена, здесь откроются формы добавления заметок и фотографий в «Народную базу».',
    pendingPrefix: 'Ваш позывной',
    pendingSuffix: 'ожидает подтверждения координатором.',
    pendingText2: 'Как только заявка будет одобрена, здесь откроются формы добавления заметок и фотографий в «Народную базу».',
    rejectedPrefix: 'Регистрация позывного',
    rejectedSuffix: 'отклонена координатором.',
    cabinetBtn: 'Личный кабинет',
    adminNoProfileTitle: 'Вы вошли в режиме координатора (по паролю админки).',
    adminNoProfileText: 'Чтобы добавлять заметки и фото в «Народную базу» от своего позывного, авторизуйтесь через Telegram или Email в личном кабинете.',
    loginByCallsign: 'Войти по позывному',
    loginToAddTitle: 'Войдите, чтобы добавить заметку или фото',

    notePublished: 'Заметка опубликована!',
    noteSentModeration: 'Заметка отправлена на модерацию.',
    noteSendError: 'Не удалось отправить заметку.',
    chooseFile: 'Выберите файл.',
    photoPublished: 'Фото опубликовано!',
    photoSentModeration: 'Фото загружено и отправлено на модерацию.',
    photoUploadError: 'Не удалось загрузить фото.',
    parkFallback: 'Парк',
    pendingGenerated: 'На модерации',
    mapAttribution: '© OpenStreetMap',
    heroBadgeRda: '🏷️ RDA:',
    inactiveBadge: 'Неактивен в POTA',
    inactiveBannerTitle: 'Парк неактивен в POTA (снят с программы).',
    inactiveBannerText: 'Споты и активации по этой референции заблокированы на портале. Информация сохранена только для истории.',
  },
  en: {
    langCode: 'en',
    pageSuffix: 'RU-POTA',
    pageTitleSuffix: 'RU-POTA',
    ooptBadge: 'Protected area',
    switchLangLabel: 'RU',
    switchLangTitle: 'Русская версия',
    switchLangHref: '?lang=ru',

    noData: 'No data',
    noDocuments: 'No documents attached.',
    documentFallback: 'Document',
    noSourceLinks: 'No source links available.',
    officialWebsite: 'Official website',
    potaApp: 'POTA.app',
    ooptRegistry: 'карта.оцзк.рф',
    rusoir: 'RusOIR',

    statActivations: 'Activations',
    statQso: 'QSO',
    statAttempts: 'Attempts',
    statFirstActivator: 'First activator',
    statUserActivations: 'Your activations',

    moderatedPending: 'Pending moderation',
    radioAmateur: 'Radio amateur',
    noteAccess: 'Access:',
    noteRoad: 'Road:',
    noteComms: 'Comms:',
    noteParking: 'Parking:',
    noNotes: 'No approved notes yet. Be the first!',
    noPhotos: 'No photos yet.',
    parkPhotoAlt: 'Park photo',

    metaRegion: 'Region / Federal subjects',
    metaCategory: 'Protected area category',
    metaSignificance: 'Significance',
    metaArea: 'Area',
    metaRda: 'RDA district',
    areaUnit: 'ha',

    potaOnlyBannerTitle: 'Official POTA park without a linked Russian protected area record.',
    potaOnlyBannerText: 'Boundaries, protection regime and documents will appear after matching with the protected areas registry.',
    matchInAdmin: 'Match in admin panel',

    sectionPotaStats: 'POTA statistics',
    sectionMap: 'Map and boundaries',
    sectionRegime: 'Protection regime',
    sectionAllowed: 'Permitted',
    sectionForbidden: 'Prohibited',
    regimeAllowedEmpty: 'No information on permitted activities.',
    regimeForbiddenEmpty: 'No information on restrictions.',
    sectionDocs: 'Documents and sources',
    sectionDocuments: 'Documents',
    sectionSources: 'Sources',
    sectionSourcesOnly: 'Sources',
    legalTextNotice: 'Legal texts are shown in the original language (Russian). Documents are not translated.',

    sectionCommunity: 'Community database',
    communityNotes: 'Radio amateur notes',
    communityPhotos: 'Photos',
    adminNoteTitle: 'Administrator note',
    adminNoteEmpty: 'No pinned administrator note.',
    adminNotePlaceholder: 'Administrator note text...',
    adminNoteSave: 'Save note',
    adminNoteDelete: 'Delete note',
    adminNoteSaved: 'Saved.',
    adminNoteSaveError: 'Failed to save.',

    addNoteTitle: 'Add a note',
    phAccess: 'Access (entrance, checkpoint, barrier)',
    phRoad: 'Road (asphalt, dirt, 4x4 needed?)',
    phComms: 'Comms (cellular coverage, internet)',
    phParking: 'Parking (where to set up the antenna)',
    phComment: 'Comment: activation experience, site specifics...',
    submitModeration: 'Submit for moderation',
    uploadPhotoTitle: 'Upload photo',
    uploadPhoto: 'Upload photo',
    phCaption: 'Photo caption (optional)',

    rejectedTitle: 'Callsign registration was rejected by the coordinator.',
    rejectedText: 'Adding notes and photos to the community database is unavailable.',
    pendingTitle: 'Your callsign is awaiting coordinator approval.',
    pendingText: 'Once approved, you will be able to add notes and photos to the community database here.',
    pendingPrefix: 'Your callsign',
    pendingSuffix: 'is awaiting coordinator approval.',
    pendingText2: 'Once approved, you will be able to add notes and photos to the community database here.',
    rejectedPrefix: 'Callsign registration',
    rejectedSuffix: 'was rejected by the coordinator.',
    cabinetBtn: 'Account',
    adminNoProfileTitle: 'You are signed in as coordinator (admin password).',
    adminNoProfileText: 'To add notes and photos with your callsign, sign in via Telegram or Email in your account.',
    loginByCallsign: 'Sign in with callsign',
    loginToAddTitle: 'Sign in to add a note or photo',

    notePublished: 'Note published!',
    noteSentModeration: 'Note submitted for moderation.',
    noteSendError: 'Failed to submit note.',
    chooseFile: 'Choose a file.',
    photoPublished: 'Photo published!',
    photoSentModeration: 'Photo uploaded and submitted for moderation.',
    photoUploadError: 'Failed to upload photo.',
    parkFallback: 'Park',
    pendingGenerated: 'Pending moderation',
    mapAttribution: '© OpenStreetMap',
    heroBadgeRda: '🏷️ RDA:',
    inactiveBadge: 'Inactive in POTA',
    inactiveBannerTitle: 'This park is inactive in POTA (removed from the program).',
    inactiveBannerText: 'Spots and activations for this reference are blocked on the portal. The page is kept for history only.',
  },
};

export function getParkPageI18n(lang) {
  return PARK_PAGE_I18N[normalizeLang(lang)] || PARK_PAGE_I18N.ru;
}

const CATEGORY_EN_PATTERNS = [
  [/национальн\w*\s+парк/i, 'National Park'],
  [/природн\w*\s+парк/i, 'Nature Park'],
  [/заповедник/i, 'State Nature Preserve'],
  [/заказник/i, 'State Natural Reserve'],
  [/памятник\s+природы/i, 'Natural Monument'],
  [/дендролог/i, 'Botanical Gardens'],
  [/ботаническ/i, 'Botanical Gardens'],
  [/природн\w*\s+резерват|биосферн/i, 'UNESCO Biosphere Reserve'],
];

export function localizeCategory(category, lang, fallbackEn = '') {
  const raw = String(category || '').trim();
  if (normalizeLang(lang) === 'ru') return raw;
  if (fallbackEn) return fallbackEn;
  for (const [rx, value] of CATEGORY_EN_PATTERNS) {
    if (rx.test(raw)) return value;
  }
  return raw || '—';
}

export function localizeSignificance(sigDisplay, sig, lang) {
  const raw = String(sigDisplay || '').trim();
  if (normalizeLang(lang) === 'ru') {
    return raw || '—';
  }
  const key = String(sig || raw).toLowerCase();
  if (key === 'federal' || /федеральн/i.test(raw)) return 'Federal';
  if (key === 'regional' || /региональн/i.test(raw)) return 'Regional';
  if (key === 'local' || /местн/i.test(raw)) return 'Local';
  return raw || '—';
}

export function localizeStatus(status, lang) {
  const raw = String(status || '').trim();
  if (normalizeLang(lang) === 'ru' || !raw) return raw;
  const lower = raw.toLowerCase();
  if (lower.includes('реорганиз')) return 'Reorganized';
  if (lower.includes('утратил')) return 'Abolished';
  if (lower.includes('проект') || lower.includes('перспектив')) return 'Planned';
  if (lower.includes('действ')) return 'Active';
  return raw;
}

export function localizeRegion({ oopt, potaLookup, potaPark, region, lang }) {
  const normalized = normalizeLang(lang);
  const ooptRegion = String(oopt?.rf_subjects || oopt?.ate || '').trim();
  if (normalized === 'ru') {
    return ooptRegion || potaLookup?.region || potaPark?.region || region || '—';
  }

  // English: prefer POTA location name / English code map
  const locNames = getPotaLocationNames();
  const code = String(potaLookup?.region || potaPark?.region || region || '').trim().toUpperCase();
  if (potaLookup?.locationName) return potaLookup.locationName;
  if (code.startsWith('RU-')) {
    const name = locNames.get(code);
    if (name) return name;
  }
  if (ooptRegion) return ooptRegion;
  if (code) return code;
  return '—';
}

export function localizeAreaNumber(raw, lang) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return `${num.toLocaleString(normalizeLang(lang) === 'en' ? 'en-US' : 'ru-RU')}`;
}
