import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { 
  Compass, 
  MapPin, 
  Navigation, 
  Search, 
  ExternalLink, 
  Radio, 
  X,
  Layers,
  Smartphone,
  Check,
  RotateCw,
  LocateFixed,
  Zap,
  Plane,
  Info,
  Award
} from 'lucide-react';
import { telegram } from '../../services/telegram.js';
import { api } from '../../services/api.js';
import { latLonToMaidenhead, maidenheadToBounds, getMaidenheadCells, haversineKm, bearingDeg } from '../../services/maidenhead.js';
import { NEW_RDA_DISTRICTS } from '../../data/newRdaDistricts.js';
import { NEW_REGIONS_BORDERS } from '../../data/newRegionsBorders.js';
import RouteModal from '../modals/RouteModal.jsx';
import OsmAndModal from '../modals/OsmAndModal.jsx';
import ParkModal from '../modals/ParkModal.jsx';

// Clean base map providers without watermarks and with no API key requirement
const BASE_MAPS = {
  twogis: {
    name: '2ГИС (Россия)',
    nameEn: '2GIS (Russia)',
    url: 'https://tile{s}.maps.2gis.com/tiles?x={x}&y={y}&z={z}',
    subdomains: ['0', '1', '2', '3'],
    maxZoom: 18,
  },
  osm: {
    name: 'Светлая (OSM)',
    nameEn: 'Light (OSM)',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 19,
  },
  satellite: {
    name: 'Спутник',
    nameEn: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 18,
  },
  dark: {
    name: 'Тёмная',
    nameEn: 'Dark Canvas',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 16,
  },
};

// Available Ham WMS Overlays from R1CF GeoServer with smart minZoom thresholds
const WMS_LAYERS_CONFIG = [
  { 
    id: 'rda', 
    name: 'Районы RDA (2025)', 
    nameEn: 'RDA Districts (2025)',
    desc: 'Границы и шифры районов РФ (CB-02, NS-05)',
    descEn: 'Russian District Award borders & codes',
    layer: 'RDA_2025X', 
    style: 'rda_centroid_rx', 
    defaultOn: true,
    minZoom: 3,
    icon: '🗺️'
  },
  { 
    id: 'raza', 
    name: 'Аномальные зоны RAZA', 
    nameEn: 'RAZA Nature Reserves',
    desc: 'Заповедные и аномальные зоны (зум 5+)',
    descEn: 'Protected & special zones (zoom 5+)',
    layer: 'RAZAX', 
    style: 'razax', 
    defaultOn: false,
    minZoom: 5,
    icon: '⚡'
  },
  { 
    id: 'rafa', 
    name: 'Аэродромы RAFA', 
    nameEn: 'RAFA Airfields',
    desc: 'Аэродромы и вертодромы (зум 6+)',
    descEn: 'Airfields and helipads (zoom 6+)',
    layer: 'aopax', 
    style: 'rafax', 
    defaultOn: false,
    minZoom: 6,
    icon: '✈️'
  },
  { 
    id: 'qth', 
    name: 'QTH Локаторы (WW Grid)', 
    nameEn: 'QTH Maidenhead Grid',
    desc: 'Сетка квадратов Maidenhead (любой зум)',
    descEn: 'Maidenhead locator grid (all zooms)',
    layer: 'QTH', 
    style: 'QTH', 
    defaultOn: false,
    minZoom: 3,
    isClientGrid: true,
    icon: '🌐'
  },
  { 
    id: 'sota', 
    name: 'Вершины SOTA', 
    nameEn: 'SOTA Summits',
    desc: 'Горные вершины для радиосвязи (зум 5+)',
    descEn: 'Summits on the Air (zoom 5+)',
    layer: 'SOTAX', 
    style: 'sotax', 
    defaultOn: false,
    minZoom: 5,
    icon: '⛰️'
  },
  { 
    id: 'rlha', 
    name: 'Маяки RLHA', 
    nameEn: 'RLHA Lighthouses',
    desc: 'Маяки России по дипломной программе (зум 4+)',
    descEn: 'Russian lighthouses award (zoom 4+)',
    layer: 'RLHAX', 
    style: 'rlhax', 
    defaultOn: false,
    minZoom: 4,
    icon: '🌊'
  },
  {
    id: 'facilities',
    name: 'Парковки и подъезды (OSM)',
    nameEn: 'Parking & Access (OSM)',
    desc: 'Парковки [P], шлагбаумы и инфо-точки (зум 12+)',
    descEn: 'Parking [P], barriers & info points (zoom 12+)',
    layer: 'OSM_POI',
    style: 'OSM',
    defaultOn: false,
    minZoom: 12,
    isClientGrid: true,
    icon: '🅿️'
  },
];

const DEFAULT_LAYERS = { rda: true, raza: false, rafa: false, qth: false, sota: false, rlha: false, facilities: false };

export default function MapTab({ 
  user = null,
  language = 'RU', 
  t = (k) => k,
  mapTarget = null,
  onClearMapTarget = () => {},
  onNavigate = () => {}
}) {

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const baseTileRef = useRef(null);
  const wmsLayersRef = useRef({});
  const markersLayerRef = useRef(null);
  const candidatesLayerRef = useRef(null);
  const razaLayerRef = useRef(null);
  const newRdaLayerRef = useRef(null);
  const maidenheadLayerRef = useRef(null);
  const facilitiesLayerRef = useRef(null);
  const facilitiesCacheRef = useRef(new Map());
  const gridHighlightRef = useRef(null);
  const customOoptMarkerRef = useRef(null);
  const isTopCandidatesLoadedRef = useRef(false);
  const lastCandidateBboxRef = useRef('');

  const [parks, setParks] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [showCandidates, setShowCandidates] = useState(() => {
    try {
      const saved = localStorage.getItem('rupota_map_show_candidates');
      return saved === null ? true : saved === 'true';
    } catch (_) { return true; }
  });
  const [razaZones, setRazaZones] = useState([]);
  const [airfieldResults, setAirfieldResults] = useState([]);
  const [loading, setLoading] = useState(true);
  
  const [searchQuery, setSearchQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [filterActiveOnly, setFilterActiveOnly] = useState(false);
  const [showSpotsDrawer, setShowSpotsDrawer] = useState(false);
  const [spotModeFilter, setSpotModeFilter] = useState('ALL');
  const [showNearbyDrawer, setShowNearbyDrawer] = useState(false);
  const [nearbyParks, setNearbyParks] = useState([]);

  // Multi-card support: up to 5 open cards simultaneously
  const getItemKey = useCallback((item) => {
    if (!item) return '';
    return `${item.type || 'park'}:${item.reference || item.icao || item.nid || item.name}`;
  }, []);

  const [openedItems, setOpenedItems] = useState([]);
  const [activeItemKey, setActiveItemKey] = useState(null);

  const selectedItem = useMemo(() => {
    if (openedItems.length === 0) return null;
    return openedItems.find(it => getItemKey(it) === activeItemKey) || openedItems[openedItems.length - 1];
  }, [openedItems, activeItemKey, getItemKey]);

  const setSelectedItem = useCallback((nextItem) => {
    if (!nextItem) {
      setOpenedItems(prev => {
        if (prev.length === 0) return prev;
        const targetKey = activeItemKey || getItemKey(prev[prev.length - 1]);
        const filtered = prev.filter(it => getItemKey(it) !== targetKey);
        setActiveItemKey(filtered.length > 0 ? getItemKey(filtered[filtered.length - 1]) : null);
        return filtered;
      });
      return;
    }

    const key = getItemKey(nextItem);
    setOpenedItems(prev => {
      const idx = prev.findIndex(it => getItemKey(it) === key);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = nextItem;
        return copy;
      }
      const next = [...prev, nextItem];
      return next.length > 5 ? next.slice(next.length - 5) : next;
    });
    setActiveItemKey(key);
  }, [activeItemKey, getItemKey]);

  const closeItemByKey = useCallback((key) => {
    telegram.haptic.impact('light');
    setOpenedItems(prev => {
      const filtered = prev.filter(it => getItemKey(it) !== key);
      if (activeItemKey === key) {
        setActiveItemKey(filtered.length > 0 ? getItemKey(filtered[filtered.length - 1]) : null);
      }
      return filtered;
    });
  }, [activeItemKey, getItemKey]);

  const clearAllItems = useCallback(() => {
    telegram.haptic.impact('light');
    setOpenedItems([]);
    setActiveItemKey(null);
  }, []);
  const [isCardCollapsed, setIsCardCollapsed] = useState(false);
  const [showParkModal, setShowParkModal] = useState(false);
  const [detailedPark, setDetailedPark] = useState(null);
  const [showRouteModal, setShowRouteModal] = useState(false);
  const [showOsmAndModal, setShowOsmAndModal] = useState(false);
  const [showLayersSheet, setShowLayersSheet] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportIssueType, setReportIssueType] = useState('coords');
  const [reportComment, setReportComment] = useState('');
  const [reportCallsign, setReportCallsign] = useState(() => user?.callsign || '');
  const [reportSending, setReportSending] = useState(false);
  const [reportFeedback, setReportFeedback] = useState(null);
  const [cursorInfo, setCursorInfo] = useState(() => ({
    lat: 55.75,
    lon: 50.0,
    grid: latLonToMaidenhead(55.75, 50.0),
    zoom: 5,
  }));
  const [copiedGrid, setCopiedGrid] = useState(false);

  // First-time onboarding hint for layers
  const [showLayersHint, setShowLayersHint] = useState(() => {
    return !localStorage.getItem('rupota_layers_hint_seen');
  });

  const dismissLayersHint = () => {
    setShowLayersHint(false);
    try {
      localStorage.setItem('rupota_layers_hint_seen', 'true');
    } catch (e) {}
  };

  // Base map type: default to 2GIS (Russian labels and borders) per user request
  const [baseMapType, setBaseMapType] = useState(() => {
    const saved = localStorage.getItem('rupota_basemap');
    if (!saved || saved === 'dark') return 'twogis';
    return saved;
  });

  // Active WMS layers state
  const [activeLayers, setActiveLayers] = useState(() => {
    try {
      const saved = localStorage.getItem('rupota_map_layers');
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return DEFAULT_LAYERS;
  });

  // ========================================================
  // 1. Fetch Parks & RAZA from Backend API
  // ========================================================
  const fetchParks = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api.getParks();
      if (res && res.parks) {
        setParks(res.parks);
      }
    } catch (err) {
      console.error('[MapTab] Error fetching parks:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchParks();
  }, [fetchParks]);

  // Lazy load RAZA zones when RAZA layer is enabled
  useEffect(() => {
    if (activeLayers.raza && razaZones.length === 0) {
      api.getRaza().then(res => {
        if (res && res.zones) {
          setRazaZones(res.zones);
        }
      }).catch(err => console.warn('[MapTab] RAZA fetch error:', err));
    }
  }, [activeLayers.raza, razaZones.length]);

  // ========================================================
  // 2. Initialize Leaflet Map
  // ========================================================
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return; // already initialized

    // Center on Russian / CIS central territory
    const map = L.map(mapContainerRef.current, {
      center: [55.75, 50.0],
      zoom: 5,
      minZoom: 3,
      maxZoom: 18,
      zoomControl: false, // Custom buttons
      attributionControl: false,
      preferCanvas: true,
    });

    const currentBase = BASE_MAPS[baseMapType] || BASE_MAPS.twogis;
    const baseTile = L.tileLayer(currentBase.url, {
      subdomains: currentBase.subdomains || 'abc',
      attribution: '',
      maxZoom: currentBase.maxZoom || 19,
    }).addTo(map);

    baseTileRef.current = baseTile;

    // Layer groups
    // Clustered Park Markers Group (eliminates 8,000+ DOM nodes and lag)
    const markersGroup = L.markerClusterGroup ? L.markerClusterGroup({
      maxClusterRadius: 42,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      zoomToBoundsOnClick: true,
      disableClusteringAtZoom: 13,
      chunkedLoading: true,
      chunkInterval: 100,
      chunkDelay: 20,
      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        const markers = cluster.getAllChildMarkers();
        const hasActive = markers.some(m => m.options && m.options.isParkActive);

        let sizeClass = 'w-9 h-9 text-xs';
        if (count >= 100) sizeClass = 'w-10 h-10 text-xs';
        if (count >= 1000) sizeClass = 'w-12 h-12 text-sm';

        const displayCount = count >= 1000 
          ? (count / 1000).toFixed(1).replace('.0', '') + 'k' 
          : count;

        return L.divIcon({
          html: `
            <div class="relative flex items-center justify-center cursor-pointer select-none">
              ${hasActive ? '<div class="absolute -inset-1.5 rounded-full bg-emerald-400/50 animate-ping"></div>' : ''}
              <div class="${sizeClass} rounded-full ${
                hasActive 
                  ? 'bg-gradient-to-tr from-emerald-500 to-emerald-400 text-slate-950 font-black ring-2 ring-white shadow-xl shadow-emerald-500/60' 
                  : 'bg-emerald-700/95 dark:bg-emerald-600/95 border-2 border-white/90 dark:border-emerald-200/80 text-white font-bold shadow-lg shadow-black/30'
              } flex items-center justify-center tracking-tight transition-transform hover:scale-110 active:scale-95">
                ${displayCount}
              </div>
              ${hasActive ? '<div class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-400 border border-slate-950 flex items-center justify-center text-[9px] shadow">📡</div>' : ''}
            </div>
          `,
          className: 'custom-cluster-badge',
          iconSize: [48, 48],
          iconAnchor: [24, 24],
        });
      }
    }).addTo(map) : L.layerGroup().addTo(map);
    markersLayerRef.current = markersGroup;

    const candidatesGroup = L.layerGroup().addTo(map);
    candidatesLayerRef.current = candidatesGroup;

    const razaGroup = L.layerGroup().addTo(map);
    razaLayerRef.current = razaGroup;

    const newRdaGroup = L.layerGroup().addTo(map);
    newRdaLayerRef.current = newRdaGroup;

    const maidenheadGroup = L.layerGroup().addTo(map);
    maidenheadLayerRef.current = maidenheadGroup;

    const facilitiesGroup = L.layerGroup().addTo(map);
    facilitiesLayerRef.current = facilitiesGroup;

    const updateCursorFromLatLng = (latlng) => {
      if (!latlng) return;
      setCursorInfo({
        lat: latlng.lat,
        lon: latlng.lng,
        grid: latLonToMaidenhead(latlng.lat, latlng.lng),
        zoom: map.getZoom(),
      });
    };

    map.on('mousemove', (e) => updateCursorFromLatLng(e.latlng));
    map.on('moveend zoomend', () => updateCursorFromLatLng(map.getCenter()));

    mapInstanceRef.current = map;

    setTimeout(() => {
      map.invalidateSize();
    }, 250);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Update base tiles when baseMapType changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const currentBase = BASE_MAPS[baseMapType] || BASE_MAPS.twogis;
    
    if (baseTileRef.current) {
      map.removeLayer(baseTileRef.current);
    }

    const newBase = L.tileLayer(currentBase.url, {
      subdomains: currentBase.subdomains || 'abc',
      attribution: '',
      maxZoom: currentBase.maxZoom || 19,
    }).addTo(map);

    newBase.bringToBack();
    baseTileRef.current = newBase;

    try {
      localStorage.setItem('rupota_basemap', baseMapType);
    } catch (e) {}
  }, [baseMapType]);

  // ========================================================
  // 3. Manage R1CF WMS Overlays with Smart minZoom
  // ========================================================
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    WMS_LAYERS_CONFIG.forEach(cfg => {
      if (cfg.isClientGrid) return; // Rendered client-side below
      const isEnabled = Boolean(activeLayers[cfg.id]);
      let currentLyr = wmsLayersRef.current[cfg.id];

      if (isEnabled && !currentLyr) {
        // Create WMS layer from R1CF GeoServer with zoom threshold
        const wmsUrl = 'https://map.r1cf.ru/geoserver/cite/wms';
        const layer = L.tileLayer.wms(wmsUrl, {
          layers: cfg.layer,
          styles: cfg.style,
          format: 'image/png',
          transparent: true,
          opacity: 0.85,
          zIndex: 15,
          minZoom: cfg.minZoom || 3,
          maxZoom: 19,
        }).addTo(map);

        wmsLayersRef.current[cfg.id] = layer;
      } else if (!isEnabled && currentLyr) {
        map.removeLayer(currentLyr);
        delete wmsLayersRef.current[cfg.id];
      }
    });

    try {
      localStorage.setItem('rupota_map_layers', JSON.stringify(activeLayers));
    } catch (e) {}
  }, [activeLayers]);

  // ========================================================
  // 3b. Client-Side Maidenhead Grid Layer (works at all zooms)
  // ========================================================
  useEffect(() => {
    const map = mapInstanceRef.current;
    const gridGroup = maidenheadLayerRef.current;
    if (!map || !gridGroup) return;

    const renderMaidenheadGrid = () => {
      gridGroup.clearLayers();
      if (!activeLayers.qth) return;

      const zoom = map.getZoom();
      const { precision, cells } = getMaidenheadCells(map.getBounds(), zoom, 260);
      const isDark = baseMapType === 'dark' || document.documentElement.classList.contains('dark');
      const strokeColor = isDark ? '#60a5fa' : '#2563eb';
      const labelBg = isDark ? 'bg-slate-900/75 text-blue-300 border-blue-500/30' : 'bg-white/80 text-blue-700 border-blue-400/40';

      cells.forEach((cell) => {
        L.rectangle(cell.bounds, {
          color: strokeColor,
          weight: precision === 6 ? 0.9 : 1.25,
          opacity: precision === 6 ? 0.45 : 0.55,
          dashArray: precision === 6 ? '3 3' : undefined,
          fill: false,
          interactive: false,
        }).addTo(gridGroup);

        L.marker(cell.center, {
          interactive: false,
          icon: L.divIcon({
            className: 'maidenhead-grid-label',
            html: `<div class="pointer-events-none select-none px-1 py-0.5 rounded border text-[10px] font-mono font-bold leading-none shadow-sm ${labelBg}">${cell.label}</div>`,
            iconSize: [56, 16],
            iconAnchor: [28, 8],
          }),
        }).addTo(gridGroup);
      });
    };

    renderMaidenheadGrid();
    map.on('moveend zoomend', renderMaidenheadGrid);
    return () => {
      map.off('moveend zoomend', renderMaidenheadGrid);
    };
  }, [activeLayers.qth, baseMapType]);

  // ========================================================
  // 3c. Client-Side OSM Park Facilities (Parking, Barriers, Info at zoom 12+)
  // ========================================================
  useEffect(() => {
    const map = mapInstanceRef.current;
    const facGroup = facilitiesLayerRef.current;
    if (!map || !facGroup) return;

    let timer = null;
    let aborted = false;

    const renderElements = (elements) => {
      facGroup.clearLayers();
      elements.forEach((el) => {
        const lat = el.lat ?? el.center?.lat;
        const lon = el.lon ?? el.center?.lon;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        const tags = el.tags || {};
        let badgeHtml = '';
        let title = '';
        if (tags.amenity === 'parking') {
          badgeHtml = '<div class="w-5 h-5 rounded-md bg-blue-600 text-white border border-white font-mono font-extrabold text-[11px] flex items-center justify-center shadow-md">P</div>';
          title = tags.name || (language === 'RU' ? 'Парковка' : 'Parking');
        } else if (tags.barrier) {
          badgeHtml = '<div class="w-5 h-5 rounded-full bg-amber-500 text-slate-950 border border-white text-[10px] flex items-center justify-center shadow-md">🚧</div>';
          title = tags.name || (language === 'RU' ? `Шлагбаум / преграда (${tags.barrier})` : `Barrier (${tags.barrier})`);
        } else {
          badgeHtml = '<div class="w-5 h-5 rounded-full bg-amber-800 text-white border border-white font-serif font-bold text-[11px] flex items-center justify-center shadow-md">i</div>';
          title = tags.name || (language === 'RU' ? 'Инфо-стенд / визит-центр' : 'Information');
        }

        const icon = L.divIcon({
          html: badgeHtml,
          className: 'osm-facility-pin',
          iconSize: [20, 20],
          iconAnchor: [10, 10],
        });

        const accessText = tags.access ? `<br/><span style="color:#64748b">access: ${tags.access}</span>` : '';
        const marker = L.marker([lat, lon], { icon });
        marker.bindPopup(
          `<div style="font-size:12px;line-height:1.35"><b>${title}</b>${accessText}<br/><span style="font-family:monospace;font-size:10px;color:#64748b">${lat.toFixed(5)}, ${lon.toFixed(5)}</span></div>`
        );
        marker.addTo(facGroup);
      });
    };

    const loadFacilities = () => {
      if (!activeLayers.facilities || map.getZoom() < 12) {
        facGroup.clearLayers();
        return;
      }

      const b = map.getBounds();
      const s = b.getSouth().toFixed(3);
      const w = b.getWest().toFixed(3);
      const n = b.getNorth().toFixed(3);
      const e = b.getEast().toFixed(3);
      const cacheKey = `${s},${w},${n},${e}`;

      if (facilitiesCacheRef.current.has(cacheKey)) {
        renderElements(facilitiesCacheRef.current.get(cacheKey));
        return;
      }

      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (aborted || !activeLayers.facilities || map.getZoom() < 12) return;
        try {
          const query = `[out:json][timeout:10];(node["amenity"="parking"](${s},${w},${n},${e});way["amenity"="parking"](${s},${w},${n},${e});node["barrier"~"gate|lift_gate|bollard"](${s},${w},${n},${e});node["tourism"="information"](${s},${w},${n},${e}););out center 80;`;
          const resp = await fetch('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: `data=${encodeURIComponent(query)}`,
          });
          if (!resp.ok) return;
          const data = await resp.json();
          if (aborted || !Array.isArray(data?.elements)) return;
          facilitiesCacheRef.current.set(cacheKey, data.elements);
          renderElements(data.elements);
        } catch (_) {}
      }, 650);
    };

    loadFacilities();
    map.on('moveend zoomend', loadFacilities);
    return () => {
      aborted = true;
      clearTimeout(timer);
      map.off('moveend zoomend', loadFacilities);
    };
  }, [activeLayers.facilities, language]);

  // Toggle single WMS layer
  const toggleWmsLayer = (id) => {
    telegram.haptic.selection();
    setActiveLayers(prev => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  // Reset to default (only RDA)
  const resetLayersToDefault = () => {
    telegram.haptic.impact('light');
    setActiveLayers(DEFAULT_LAYERS);
  };

  // ========================================================
  // 4. Focus Item (Park, RAZA zone, or Airfield) on Map
  // ========================================================
  const focusItem = useCallback((item, zoomLevel = 13) => {
    if (!item || !mapInstanceRef.current) return;
    telegram.haptic.impact('medium');
    setIsCardCollapsed(false);
    setSelectedItem(item);
    setShowSuggestions(false);
    
    const targetZoom = Math.max(zoomLevel, 13);
    mapInstanceRef.current.flyTo([item.lat, item.lon], targetZoom, {
      animate: true,
      duration: 1.0,
    });
  }, [setSelectedItem]);

  // Handle external navigation target (e.g. from ClusterTab, PotaLookupWidget or OoptTab "На карте")
  useEffect(() => {
    if (!mapTarget) return;

    // Case 1: mapTarget is an OOPT candidate object OR a Live Spot object
    if (typeof mapTarget === 'object' && mapTarget !== null) {
      if (mapTarget.type === 'oopt' || mapTarget.nid) {
        const lat = parseFloat(mapTarget.lat);
        const lon = parseFloat(mapTarget.lon);

        if (!isNaN(lat) && !isNaN(lon) && lat !== 0 && lon !== 0) {
          const ooptTarget = {
            type: 'oopt',
            reference: mapTarget.pota_ref || (mapTarget.nid ? `ООПТ #${mapTarget.nid}` : 'Кандидат POTA'),
            name: mapTarget.name || mapTarget.title || 'Объект ООПТ',
            lat: lat,
            lon: lon,
            region: mapTarget.region || mapTarget.ate || '',
            category: mapTarget.category || '',
            sig: mapTarget.sig || mapTarget.sig_display || '',
            status: mapTarget.status || '',
            nid: mapTarget.nid,
            oopt: mapTarget,
          };

          const applyOoptFocus = () => {
            const map = mapInstanceRef.current;
            if (!map) return;
            map.invalidateSize();

            // Remove previous temporary marker
            if (customOoptMarkerRef.current) {
              customOoptMarkerRef.current.remove();
            }

            // Glowing purple pine pin for Candidate OOPT
            const ooptPinHtml = `
              <div class="relative flex items-center justify-center cursor-pointer select-none">
                <div class="absolute -inset-2 rounded-full bg-purple-500/40 animate-ping"></div>
                <div class="w-10 h-10 rounded-full bg-purple-600 border-2 border-white flex items-center justify-center text-white shadow-2xl font-bold text-base hover:scale-110 transition-transform">
                  🌲
                </div>
              </div>
            `;

            const pinIcon = L.divIcon({
              html: ooptPinHtml,
              className: 'custom-oopt-candidate-pin',
              iconSize: [40, 40],
              iconAnchor: [20, 20],
            });

            const marker = L.marker([lat, lon], { icon: pinIcon }).addTo(map);
            marker.on('click', () => {
              focusItem(ooptTarget, 14);
            });
            customOoptMarkerRef.current = marker;

            focusItem(ooptTarget, 14);
            if (onClearMapTarget) onClearMapTarget();
          };

          const timer = setTimeout(applyOoptFocus, 250);
          return () => clearTimeout(timer);
        }
      } else if (mapTarget.park || mapTarget.callsign) {
        // Direct Live Spot Object (e.g. from Cluster "На карте")
        const lat = parseFloat(mapTarget.lat || mapTarget.latitude);
        const lon = parseFloat(mapTarget.lon || mapTarget.longitude);

        if (!isNaN(lat) && !isNaN(lon) && lat !== 0 && lon !== 0) {
          const spotTarget = {
            reference: mapTarget.park || mapTarget.reference,
            name: mapTarget.parkName || mapTarget.name || (language === 'EN' ? 'POTA Park' : 'Заповедник POTA'),
            lat,
            lon,
            region: mapTarget.location || mapTarget.region || '',
            grid: mapTarget.grid || '',
            isActive: true,
            activeStation: true,
            activeCallsign: mapTarget.callsign,
            activeFreq: mapTarget.freq,
            activeMode: mapTarget.mode,
          };

          const applySpotFocus = () => {
            const map = mapInstanceRef.current;
            if (!map) return;
            map.invalidateSize();

            if (customOoptMarkerRef.current) {
              customOoptMarkerRef.current.remove();
            }

            const spotPinHtml = `
              <div class="relative flex items-center justify-center cursor-pointer select-none">
                <div class="absolute -inset-2 rounded-full bg-emerald-500/50 animate-ping"></div>
                <div class="w-10 h-10 rounded-full bg-emerald-500 shadow-glow-pill ring-2 ring-white flex items-center justify-center text-slate-950 shadow-2xl font-bold text-base hover:scale-110 transition-transform">
                  📡
                </div>
              </div>
            `;

            const pinIcon = L.divIcon({
              html: spotPinHtml,
              className: 'custom-world-spot-pin',
              iconSize: [40, 40],
              iconAnchor: [20, 20],
            });

            const marker = L.marker([lat, lon], { icon: pinIcon }).addTo(map);
            marker.on('click', () => {
              focusItem(spotTarget, 13);
            });
            customOoptMarkerRef.current = marker;

            setSearchQuery(spotTarget.reference || '');
            focusItem(spotTarget, 13);
            if (onClearMapTarget) onClearMapTarget();
          };

          const timer = setTimeout(applySpotFocus, 250);
          return () => clearTimeout(timer);
        }
      }

      if (onClearMapTarget) onClearMapTarget();
      return;
    }

    // Case 2: mapTarget is a string reference
    const clean = String(mapTarget).trim().toUpperCase();

    const applyFocus = async () => {
      const map = mapInstanceRef.current;
      if (!map) return;

      map.invalidateSize();

      // 1. Try to find in loaded parks list
      let target = parks.find(p => p.reference && p.reference.toUpperCase() === clean);

      if (target && target.lat && target.lon) {
        setSearchQuery(clean);
        focusItem(target, 13);
        if (onClearMapTarget) onClearMapTarget();
        return;
      }

      // If parks are still being fetched, wait for parks to load
      if (parks.length === 0 && loading) {
        return;
      }

      // 2. Fallback: Park not in local database (e.g. World park like US-0010)
      try {
        const res = await api.lookupPark(clean);
        if (res && res.lat && res.lon) {
          const lat = parseFloat(res.lat);
          const lon = parseFloat(res.lon);
          const customItem = {
            reference: res.reference || clean,
            name: res.name || (language === 'EN' ? 'POTA Reserve' : 'Заповедник POTA'),
            lat: lat,
            lon: lon,
            region: res.region || res.locationName || '',
            grid: res.grid || '',
            activations: res.activations || 0,
            qsos: res.qsos || 0,
            isActive: Boolean(res.isActive),
            activeStation: res.activeStation || null,
          };

          if (customOoptMarkerRef.current) {
            customOoptMarkerRef.current.remove();
          }

          const isAct = Boolean(customItem.isActive);
          const worldPinHtml = `
            <div class="relative flex items-center justify-center cursor-pointer select-none">
              ${isAct ? '<div class="absolute -inset-2 rounded-full bg-emerald-500/50 animate-ping"></div>' : ''}
              <div class="w-10 h-10 rounded-full ${isAct ? 'bg-emerald-500 shadow-glow-pill ring-2 ring-white' : 'bg-emerald-600 border-2 border-white'} flex items-center justify-center text-slate-950 shadow-2xl font-bold text-base hover:scale-110 transition-transform">
                ${isAct ? '📡' : '🌲'}
              </div>
            </div>
          `;

          const pinIcon = L.divIcon({
            html: worldPinHtml,
            className: 'custom-world-park-pin',
            iconSize: [40, 40],
            iconAnchor: [20, 20],
          });

          const marker = L.marker([lat, lon], { icon: pinIcon }).addTo(map);
          marker.on('click', () => {
            focusItem(customItem, 13);
          });
          customOoptMarkerRef.current = marker;

          setSearchQuery(clean);
          focusItem(customItem, 13);
        }
      } catch (e) {
        console.warn('[MapTab] Could not lookup external park target:', clean, e.message);
      }

      if (onClearMapTarget) onClearMapTarget();
    };

    const timer = setTimeout(applyFocus, 250);
    return () => clearTimeout(timer);
  }, [mapTarget, parks, loading, focusItem, onClearMapTarget, language]);

  // Handle Search Typing with debounced Airfield lookup
  const handleSearchChange = (val) => {
    setSearchQuery(val);
    const clean = val.trim().toUpperCase();
    setShowSuggestions(Boolean(clean));

    if (!clean) {
      setAirfieldResults([]);
      return;
    }

    // Exact POTA match
    const exactPark = parks.find(p => p.reference.toUpperCase() === clean);
    if (exactPark && exactPark.lat && exactPark.lon) {
      focusItem(exactPark, 12);
      return;
    }

    // Exact RDA match (DO, LU, ZP, HE)
    const exactRda = NEW_RDA_DISTRICTS.find(d => d.code.toUpperCase() === clean);
    if (exactRda) {
      focusItem({
        type: 'rda',
        reference: exactRda.code,
        name: exactRda.name,
        region: exactRda.region,
        lat: exactRda.lat,
        lon: exactRda.lon,
        isRda: true,
      }, 13);
      return;
    }

    // Exact RAZA match
    const exactRaza = razaZones.find(z => z.reference.toUpperCase() === clean);
    if (exactRaza && exactRaza.lat && exactRaza.lon) {
      focusItem(exactRaza, 13);
      return;
    }

    // If query has 3+ chars and starts with letters, search airfields in background
    if (clean.length >= 3 && /^[A-Z0-9А-Я]+$/.test(clean)) {
      api.searchAirfields(clean).then(res => {
        if (res && res.airfields) {
          setAirfieldResults(res.airfields);
        }
      }).catch(() => {});
    }
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const query = searchQuery.trim().toUpperCase();
      if (!query) return;

      const parkMatch = parks.find(p => 
        p.reference.toUpperCase() === query ||
        p.reference.toUpperCase().startsWith(query) ||
        p.name.toUpperCase().includes(query)
      );
      if (parkMatch) {
        focusItem(parkMatch, 12);
        return;
      }

      const rdaMatch = NEW_RDA_DISTRICTS.find(d =>
        d.code.toUpperCase() === query ||
        d.code.toUpperCase().startsWith(query) ||
        d.name.toUpperCase().includes(query)
      );
      if (rdaMatch) {
        focusItem({
          type: 'rda',
          reference: rdaMatch.code,
          name: rdaMatch.name,
          region: rdaMatch.region,
          lat: rdaMatch.lat,
          lon: rdaMatch.lon,
          isRda: true,
        }, 13);
        return;
      }

      const razaMatch = razaZones.find(z => 
        z.reference.toUpperCase() === query ||
        z.reference.toUpperCase().startsWith(query) ||
        z.name.toUpperCase().includes(query)
      );
      if (razaMatch) {
        focusItem(razaMatch, 13);
        return;
      }

      if (airfieldResults.length > 0) {
        focusItem(airfieldResults[0], 13);
        return;
      }

      const gridMatch = (query.length === 4 || query.length === 6) ? maidenheadToBounds(query) : null;
      if (gridMatch) {
        focusGridSquare(gridMatch);
      }
    }
  };

  const focusGridSquare = useCallback((gridMatch) => {
    const map = mapInstanceRef.current;
    if (!map || !gridMatch) return;
    telegram.haptic.impact('light');
    setShowSuggestions(false);

    if (gridHighlightRef.current) {
      map.removeLayer(gridHighlightRef.current);
      gridHighlightRef.current = null;
    }

    const rect = L.rectangle(gridMatch.bounds, {
      color: '#3b82f6',
      weight: 2.5,
      opacity: 0.9,
      fillColor: '#3b82f6',
      fillOpacity: 0.12,
      interactive: false,
    }).addTo(map);
    gridHighlightRef.current = rect;

    map.fitBounds(gridMatch.bounds, {
      padding: [28, 28],
      maxZoom: gridMatch.precision === 6 ? 13 : 9,
      animate: true,
    });
  }, []);

  // ========================================================
  // 5. Render Park Markers (Custom DivIcon — NO country flags!)
  // ========================================================
  useEffect(() => {
    const map = mapInstanceRef.current;
    const markersGroup = markersLayerRef.current;
    if (!map || !markersGroup) return;

    markersGroup.clearLayers();

    const query = searchQuery.trim().toUpperCase();
    const visible = parks.filter(p => {
      if (filterActiveOnly && !p.isActive) return false;
      if (query) {
        return (
          p.reference.toUpperCase().includes(query) ||
          p.name.toUpperCase().includes(query) ||
          (p.region && p.region.toUpperCase().includes(query))
        );
      }
      return true;
    });

    const markersToAdd = [];
    visible.forEach(park => {
      if (!park.lat || !park.lon) return;

      const markerHtml = park.isActive
        ? `<div class="relative flex items-center justify-center cursor-pointer transform -translate-x-1/2 -translate-y-1/2 select-none">
             <div class="absolute -inset-1.5 rounded-full bg-emerald-500/40 animate-ping"></div>
             <div class="w-8 h-8 rounded-full bg-emerald-500 border-2 border-slate-950 flex items-center justify-center text-slate-950 shadow-lg shadow-emerald-500/50 font-bold text-xs">
               📡
             </div>
           </div>`
        : `<div class="w-7 h-7 rounded-full bg-white dark:bg-slate-900 border-2 border-emerald-600 dark:border-emerald-500 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shadow-md text-xs cursor-pointer hover:scale-110 transition transform -translate-x-1/2 -translate-y-1/2 select-none">
             🌲
           </div>`;

      const customIcon = L.divIcon({
        html: markerHtml,
        className: 'custom-park-pin',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      const marker = L.marker([park.lat, park.lon], { 
        icon: customIcon,
        isParkActive: Boolean(park.isActive),
      });

      marker.on('click', () => {
        focusItem(park, 13);
      });

      markersToAdd.push(marker);
    });

    if (markersGroup.addLayers) {
      markersGroup.addLayers(markersToAdd);
    } else {
      markersToAdd.forEach(m => markersGroup.addLayer(m));
    }
  }, [parks, searchQuery, filterActiveOnly, focusItem]);

  // ========================================================
  // 5b. Fetch & Render OOPT Candidate Markers (Grey Points)
  // ========================================================
  const fetchCandidates = useCallback(async (mapInstance) => {
    const map = mapInstance || mapInstanceRef.current;
    if (!map || !showCandidates) return;

    try {
      const zoom = map.getZoom();
      if (zoom >= 7) {
        const bounds = map.getBounds();
        const bbox = `${bounds.getSouth().toFixed(3)},${bounds.getWest().toFixed(3)},${bounds.getNorth().toFixed(3)},${bounds.getEast().toFixed(3)}`;
        if (lastCandidateBboxRef.current === bbox) return;
        lastCandidateBboxRef.current = bbox;

        const res = await api.getOoptMapCandidates({ bbox });
        if (res && res.candidates) {
          setCandidates(res.candidates);
        }
      } else {
        // Country-wide overview (zoom < 7): fetch top regional candidates only once
        if (isTopCandidatesLoadedRef.current) return;
        const res = await api.getOoptMapCandidates({ top: true });
        if (res && res.candidates) {
          isTopCandidatesLoadedRef.current = true;
          setCandidates(res.candidates);
        }
      }
    } catch (err) {
      console.warn('[MapTab] Error fetching OOPT map candidates:', err);
    }
  }, [showCandidates]);

  // Sync candidates on map movement or visibility toggle
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (!showCandidates) {
      if (candidatesLayerRef.current) candidatesLayerRef.current.clearLayers();
      return;
    }

    fetchCandidates(map);

    let debounceTimer = null;
    const onMapMove = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        fetchCandidates(map);
      }, 400);
    };

    map.on('moveend', onMapMove);
    return () => {
      clearTimeout(debounceTimer);
      map.off('moveend', onMapMove);
    };
  }, [showCandidates, fetchCandidates]);

  // Render Grey Candidate Markers (using Canvas CircleMarkers for 60fps performance)
  useEffect(() => {
    const map = mapInstanceRef.current;
    const candidatesGroup = candidatesLayerRef.current;
    if (!map || !candidatesGroup) return;

    candidatesGroup.clearLayers();
    if (!showCandidates || candidates.length === 0) return;

    const query = searchQuery.trim().toUpperCase();
    const visible = candidates.filter(cand => {
      if (query) {
        return (
          cand.title.toUpperCase().includes(query) ||
          (cand.region && cand.region.toUpperCase().includes(query))
        );
      }
      return true;
    });

    visible.forEach(cand => {
      if (!cand.lat || !cand.lon) return;

      const marker = L.circleMarker([cand.lat, cand.lon], {
        radius: 4.5,
        color: '#475569',
        fillColor: '#94a3b8',
        fillOpacity: 0.85,
        weight: 1.5,
      });

      marker.bindTooltip(cand.title, {
        direction: 'top',
        offset: [0, -4],
      });

      marker.on('click', () => {
        focusItem({
          type: 'oopt',
          reference: `ООПТ #${cand.nid}`,
          name: cand.title,
          category: cand.category,
          sig: cand.sig,
          region: cand.region,
          lat: cand.lat,
          lon: cand.lon,
          area: cand.area,
          nid: cand.nid,
          oopt: cand,
        }, 13);
      });

      candidatesGroup.addLayer(marker);
    });
  }, [candidates, showCandidates, searchQuery, focusItem]);

  // Render RAZA zone markers when RAZA layer is active
  useEffect(() => {
    const map = mapInstanceRef.current;
    const razaGroup = razaLayerRef.current;
    if (!map || !razaGroup) return;

    razaGroup.clearLayers();
    if (!activeLayers.raza || razaZones.length === 0) return;

    razaZones.forEach(zone => {
      if (!zone.lat || !zone.lon) return;

      const razaHtml = `
        <div class="w-6 h-6 rounded-full bg-amber-500 border border-slate-900 flex items-center justify-center text-slate-950 shadow-md text-[11px] font-bold cursor-pointer hover:scale-125 transition transform -translate-x-1/2 -translate-y-1/2 select-none">
          ⚡
        </div>
      `;

      const customIcon = L.divIcon({
        html: razaHtml,
        className: 'custom-raza-pin',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const marker = L.marker([zone.lat, zone.lon], { icon: customIcon });
      marker.on('click', () => {
        focusItem({
          ...zone,
          type: 'raza',
        }, 13);
      });

      razaGroup.addLayer(marker);
    });
  }, [activeLayers.raza, razaZones, focusItem]);

  // Render Official RDA markers for New Regions (DO, LU, ZP, HE) matching R1CF GeoServer style
  useEffect(() => {
    const map = mapInstanceRef.current;
    const rdaGroup = newRdaLayerRef.current;
    if (!map || !rdaGroup) return;

    const renderRdaMarkers = () => {
      rdaGroup.clearLayers();
      if (!activeLayers.rda) return;

      const currentZoom = map.getZoom();

      // 1. Draw boundary outlines for New Regions (DO, LU, ZP, HE) matching R1CF GeoServer magenta style (#d90077)
      try {
        const bordersLayer = L.geoJSON(NEW_REGIONS_BORDERS, {
          style: {
            color: '#d90077',
            weight: 2,
            opacity: 0.9,
            fillColor: '#d90077',
            fillOpacity: 0.02,
          },
          interactive: false,
        });
        rdaGroup.addLayer(bordersLayer);
      } catch (e) {
        console.warn('[MapTab] Could not render region borders:', e);
      }

      // 2. Draw RDA Centroid Badges according to Zoom LOD (Level of Detail)
      NEW_RDA_DISTRICTS.forEach((d) => {
        if (currentZoom < (d.minZoom || 5)) return;

        // Visual design: exactly matches R1CF GeoServer WMS RDA style
        const rdaHtml = `
          <div style="background:#fff83b; color:#000000; border:1.5px solid #d90077; border-radius:3px; padding:1px 4px; font-weight:800; font-size:11px; font-family:monospace, ui-monospace, sans-serif; box-shadow:0 1px 3px rgba(0,0,0,0.45); white-space:nowrap; cursor:pointer; user-select:none; line-height:1.2; text-align:center;">
            ${d.code}
          </div>
        `;

        const rdaIcon = L.divIcon({
          html: rdaHtml,
          className: 'custom-rda-district-badge',
          iconSize: [44, 20],
          iconAnchor: [22, 10],
        });

        const marker = L.marker([d.lat, d.lon], { icon: rdaIcon });
        marker.on('click', () => {
          focusItem({
            type: 'rda',
            reference: d.code,
            name: d.name,
            region: d.region,
            lat: d.lat,
            lon: d.lon,
            isRda: true,
          }, 13);
        });

        rdaGroup.addLayer(marker);
      });
    };

    renderRdaMarkers();
    map.on('zoomend', renderRdaMarkers);

    return () => {
      map.off('zoomend', renderRdaMarkers);
    };
  }, [activeLayers.rda, focusItem]);

  // Matching items for search suggestions dropdown
  const query = searchQuery.trim().toUpperCase();
  const parkMatches = query 
    ? parks.filter(p => 
        p.reference.toUpperCase().includes(query) ||
        p.name.toUpperCase().includes(query) ||
        (p.region && p.region.toUpperCase().includes(query))
      ).slice(0, 4)
    : [];

  const ooptMatches = (showCandidates && query)
    ? candidates.filter(c =>
        c.title.toUpperCase().includes(query) ||
        (c.region && c.region.toUpperCase().includes(query)) ||
        String(c.nid) === query.replace(/^ООПТ\s*#?/, '')
      ).slice(0, 4)
    : [];

  const rdaMatches = query
    ? NEW_RDA_DISTRICTS.filter(d =>
        d.code.toUpperCase().includes(query) ||
        d.name.toUpperCase().includes(query)
      ).slice(0, 3)
    : [];

  const razaMatches = query
    ? razaZones.filter(z => 
        z.reference.toUpperCase().includes(query) ||
        z.name.toUpperCase().includes(query)
      ).slice(0, 3)
    : [];

  const airfieldMatches = (airfieldResults || []).slice(0, 3);
  const gridMatch = (query.length === 4 || query.length === 6) ? maidenheadToBounds(query) : null;

  // ========================================================
  // 6. Geolocation / Locate Operator
  // ========================================================
  const handleLocateMe = () => {
    telegram.haptic.impact('light');
    if (!navigator.geolocation) {
      alert(language === 'RU' ? 'Геолокация недоступна на вашем устройстве.' : 'Geolocation not supported.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        const map = mapInstanceRef.current;
        if (map) {
          map.flyTo([latitude, longitude], 12, { duration: 1.2 });
          
          const userIcon = L.divIcon({
            html: `<div class="relative flex items-center justify-center select-none">
                     <div class="absolute -inset-2 rounded-full bg-blue-500/40 animate-ping"></div>
                     <div class="w-5 h-5 rounded-full bg-blue-500 border-2 border-white shadow-lg"></div>
                   </div>`,
            className: 'user-loc-pin',
            iconSize: [20, 20],
            iconAnchor: [10, 10],
          });
          L.marker([latitude, longitude], { icon: userIcon }).addTo(map);
        }
      },
      (err) => {
        console.warn('Geolocation error:', err.message);
        alert(language === 'RU' ? 'Не удалось определить координаты GPS.' : 'GPS location error.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const zoomIn = () => {
    telegram.haptic.selection();
    mapInstanceRef.current?.zoomIn();
  };

  const zoomOut = () => {
    telegram.haptic.selection();
    mapInstanceRef.current?.zoomOut();
  };

  const activeParks = useMemo(() => parks.filter(p => p.isActive), [parks]);
  const activeCount = activeParks.length;

  const filteredActiveParks = useMemo(() => {
    if (spotModeFilter === 'ALL') return activeParks;
    return activeParks.filter(p => (p.activeMode || '').toUpperCase() === spotModeFilter);
  }, [activeParks, spotModeFilter]);

  const openNearbyParks = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map || parks.length === 0) return;
    telegram.haptic.impact('light');
    const center = map.getCenter();
    const list = parks
      .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon))
      .map(p => ({
        ...p,
        distKm: haversineKm(center.lat, center.lng, p.lat, p.lon),
        azDeg: bearingDeg(center.lat, center.lng, p.lat, p.lon),
      }))
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 6);
    setNearbyParks(list);
    setShowSpotsDrawer(false);
    setShowNearbyDrawer(prev => !prev);
  }, [parks]);

  return (
    <div className="relative w-full h-[calc(100dvh-185px)] min-h-[380px] rounded-2xl overflow-hidden border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 animate-fade-in select-none shadow-lg">
      
      {/* 1. Leaflet Map Canvas */}

      <div ref={mapContainerRef} className="w-full h-full z-0" />

      {/* 2. Top Floating Bar: Search & Filter */}
      <div className="absolute top-3 left-3 right-3 z-20 flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              onFocus={() => setShowSuggestions(Boolean(searchQuery.trim()))}
              placeholder={language === 'RU' ? 'Поиск парка, RAZA, квадрата (KO85) или аэродрома...' : 'Search park, RAZA, grid (KO85) or airport...'}
              className="w-full bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-300 dark:border-slate-700/80 rounded-xl pl-9 pr-8 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 shadow-xl outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setShowSuggestions(false);
                }}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter: Only On Air */}
          <button
            type="button"
            onClick={() => {
              telegram.haptic.impact('light');
              setFilterActiveOnly(!filterActiveOnly);
            }}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition shadow-xl shrink-0 active:scale-95 ${
              filterActiveOnly
                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                : 'bg-white/95 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700/80'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>{language === 'RU' ? 'В эфире' : 'On Air'}</span>
            {activeCount > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-extrabold tnum ${
                filterActiveOnly ? 'bg-slate-950 text-emerald-400' : 'bg-emerald-500 text-slate-950'
              }`}>
                {activeCount}
              </span>
            )}
          </button>

          {/* Live Spots Drawer Toggle */}
          {activeCount > 0 && (
            <button
              type="button"
              onClick={() => {
                telegram.haptic.impact('light');
                setShowNearbyDrawer(false);
                setShowSpotsDrawer(prev => !prev);
              }}
              className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition shadow-xl shrink-0 active:scale-95 ${
                showSpotsDrawer
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'bg-white/95 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700/80'
              }`}
              title={language === 'RU' ? 'Список живых спотов на карте' : 'Live spots list on map'}
            >
              📡
            </button>
          )}
        </div>

        {/* Live Search Suggestions Dropdown (POTA + OOPT Candidates + RDA + RAZA + Airfields + Grid) */}
        {showSuggestions && (parkMatches.length > 0 || ooptMatches.length > 0 || rdaMatches.length > 0 || razaMatches.length > 0 || airfieldMatches.length > 0 || gridMatch) && (
          <div className="w-full max-h-60 overflow-y-auto rounded-2xl glass-card p-1.5 shadow-2xl border border-slate-300 dark:border-slate-800 space-y-1 animate-slide-up z-30">
            {/* Maidenhead Grid Square Match */}
            {gridMatch && (
              <div
                onClick={() => focusGridSquare(gridMatch)}
                className="flex items-center justify-between p-2 rounded-xl hover:bg-blue-500/10 cursor-pointer transition active:scale-[0.99] border border-blue-500/20 bg-blue-500/5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-blue-600 text-white shrink-0">
                    🌐 {gridMatch.code}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {language === 'RU' ? `Перейти в квадрат ${gridMatch.code}` : `Jump to grid ${gridMatch.code}`}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-blue-600 dark:text-blue-400 shrink-0 ml-2">
                  {gridMatch.lat.toFixed(2)}, {gridMatch.lon.toFixed(2)}
                </span>
              </div>
            )}
            {/* POTA Parks */}
            {parkMatches.map((p) => (
              <div
                key={p.reference}
                onClick={() => focusItem(p, 12)}
                className="flex items-center justify-between p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 cursor-pointer transition active:scale-[0.99]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-emerald-500 text-slate-950 shrink-0">
                    {p.reference}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {p.name}
                  </span>
                </div>
                {p.isActive ? (
                  <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 shrink-0 animate-pulse ml-2">
                    📡 В эфире
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-400 shrink-0 ml-2">
                    {p.region}
                  </span>
                )}
              </div>
            ))}

            {/* OOPT Candidates */}
            {ooptMatches.map((o) => (
              <div
                key={'oopt-' + o.nid}
                onClick={() => focusItem({
                  type: 'oopt',
                  reference: `ООПТ #${o.nid}`,
                  name: o.title,
                  category: o.category,
                  sig: o.sig,
                  region: o.region,
                  lat: o.lat,
                  lon: o.lon,
                  area: o.area,
                  nid: o.nid,
                  oopt: o,
                }, 13)}
                className="flex items-center justify-between p-2 rounded-xl hover:bg-slate-500/10 cursor-pointer transition active:scale-[0.99]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-slate-600 text-white shrink-0 flex items-center gap-1">
                    <span>⚪</span>
                    <span>ООПТ #{o.nid}</span>
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {o.title}
                  </span>
                </div>
                <span className="text-[10px] text-slate-400 shrink-0 ml-2">
                  {o.region}
                </span>
              </div>
            ))}

            {/* RDA Districts (DO, LU, ZP, HE) */}
            {rdaMatches.map((r) => (
              <div
                key={r.code}
                onClick={() => focusItem({
                  type: 'rda',
                  reference: r.code,
                  name: r.name,
                  region: r.region,
                  lat: r.lat,
                  lon: r.lon,
                  isRda: true,
                }, 13)}
                className="flex items-center justify-between p-2 rounded-xl hover:bg-amber-500/10 cursor-pointer transition active:scale-[0.99]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-[#fff83b] text-black border border-[#d90077] shrink-0">
                    {r.code}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {r.name}
                  </span>
                </div>
                <span className="text-[10px] text-amber-700 dark:text-amber-400 shrink-0 ml-2 font-semibold">
                  {r.region}
                </span>
              </div>
            ))}

            {/* RAZA Zones */}
            {razaMatches.map((z) => (
              <div
                key={z.reference}
                onClick={() => focusItem({ ...z, type: 'raza' }, 13)}
                className="flex items-center justify-between p-2 rounded-xl hover:bg-amber-500/10 cursor-pointer transition active:scale-[0.99]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-amber-500 text-slate-950 shrink-0 flex items-center gap-1">
                    <span>⚡</span>
                    <span>{z.reference}</span>
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {z.name}
                  </span>
                </div>
                <span className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0 ml-2 font-semibold">
                  RAZA Зона
                </span>
              </div>
            ))}

            {/* Airfields RAFA */}
            {airfieldMatches.map((a) => (
              <div
                key={a.icao + a.name}
                onClick={() => focusItem({ ...a, reference: a.icao, type: 'airfield' }, 13)}
                className="flex items-center justify-between p-2 rounded-xl hover:bg-blue-500/10 cursor-pointer transition active:scale-[0.99]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-blue-500 text-white shrink-0 flex items-center gap-1">
                    <span>✈️</span>
                    <span>{a.icao}</span>
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {a.name} {a.city ? `(${a.city})` : ''}
                  </span>
                </div>
                <span className="text-[10px] text-blue-600 dark:text-blue-400 shrink-0 ml-2 font-semibold">
                  {a.type}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Floating Action Controls (Right side) */}
      <div className="absolute right-3 top-16 z-20 flex flex-col gap-2">
        {/* Animated First-Time Layer Hint Tooltip */}
        {showLayersHint && (
          <div 
            onClick={() => {
              dismissLayersHint();
              setShowLayersSheet(true);
            }}
            className="absolute right-12 top-0 z-30 flex items-center gap-2 px-3 py-2 rounded-2xl bg-emerald-600 text-white shadow-glow-emerald border border-emerald-400 text-xs font-bold cursor-pointer whitespace-nowrap animate-fade-in"
          >
            <span>{language === 'RU' ? 'Настроить слои RDA / RAZA' : 'Configure RDA / RAZA map layers'}</span>
            <span className="text-base select-none">👉</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                dismissLayersHint();
              }}
              className="p-0.5 rounded-full hover:bg-emerald-700 text-emerald-100 transition active:scale-90 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* R1CF Layers & Basemap Button */}
        <button
          type="button"
          onClick={() => {
            telegram.haptic.impact('light');
            dismissLayersHint();
            setShowLayersSheet(true);
          }}
          className="p-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 shadow-xl hover:border-emerald-500/50 transition-all duration-150 active:scale-96 cursor-pointer"
          title={language === 'RU' ? 'Слои карты и подложки' : 'Map layers & basemap'}
        >
          <Layers className="w-4 h-4 text-emerald-500" />
        </button>

        {/* OsmAnd APK & Guide Button */}
        <button
          type="button"
          onClick={() => {
            telegram.haptic.impact('light');
            setShowOsmAndModal(true);
          }}
          className="p-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 shadow-xl hover:border-amber-500/50 transition-all duration-150 active:scale-96 cursor-pointer"
          title={language === 'RU' ? 'Офлайн-карты OsmAnd PlusM (APK)' : 'OsmAnd Offline Maps (APK)'}
        >
          <Smartphone className="w-4 h-4 text-amber-500" />
        </button>

        {/* GPS Locate Me */}
        <button
          type="button"
          onClick={handleLocateMe}
          className="p-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 shadow-xl hover:border-blue-500/50 transition active:scale-95"
          title="Мое местоположение"
        >
          <LocateFixed className="w-4 h-4 text-blue-500" />
        </button>

        {/* Nearby Parks around map center */}
        <button
          type="button"
          onClick={openNearbyParks}
          className={`p-2.5 rounded-xl backdrop-blur-md border shadow-xl transition active:scale-95 cursor-pointer ${
            showNearbyDrawer
              ? 'bg-emerald-500 text-slate-950 border-emerald-400'
              : 'bg-white/95 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-emerald-500/50'
          }`}
          title={language === 'RU' ? 'Ближайшие парки к центру карты' : 'Nearest parks to map center'}
        >
          <Compass className={`w-4 h-4 ${showNearbyDrawer ? 'text-slate-950' : 'text-emerald-500'}`} />
        </button>

        {/* Zoom Controls */}
        <div className="flex flex-col rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/90 shadow-xl divide-y divide-slate-200 dark:divide-slate-800">
          <button
            type="button"
            onClick={zoomIn}
            className="p-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition active:scale-95 font-bold"
          >
            +
          </button>
          <button
            type="button"
            onClick={zoomOut}
            className="p-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition active:scale-95 font-bold"
          >
            -
          </button>
        </div>
      </div>

      {/* 4. Active Legend Badge & Live Maidenhead Readout */}
      {!selectedItem && (
        <div className="absolute left-3 bottom-3 z-20 pointer-events-none flex flex-col items-start gap-1.5">
          {/* Live Lat/Lon · 6-char Grid · Zoom Pill */}
          <button
            type="button"
            onClick={() => {
              const text = `${cursorInfo.grid} (${cursorInfo.lat.toFixed(5)}, ${cursorInfo.lon.toFixed(5)})`;
              navigator.clipboard?.writeText(text).then(() => {
                telegram.haptic.notification('success');
                setCopiedGrid(true);
                setTimeout(() => setCopiedGrid(false), 1600);
              }).catch(() => {});
            }}
            className="px-2.5 py-1 rounded-xl glass-card text-[10px] font-mono text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-800 shadow-lg flex items-center gap-1.5 pointer-events-auto hover:border-blue-500/50 transition active:scale-95 cursor-pointer"
            title={language === 'RU' ? 'Нажмите, чтобы скопировать QTH-локатор и координаты' : 'Click to copy grid locator and coordinates'}
          >
            <span className="font-bold text-blue-600 dark:text-blue-400">{cursorInfo.grid}</span>
            <span className="text-slate-400">•</span>
            <span className="tnum">{cursorInfo.lat.toFixed(4)}, {cursorInfo.lon.toFixed(4)}</span>
            <span className="text-slate-400">•</span>
            <span className="text-slate-500 dark:text-slate-400">z{cursorInfo.zoom}</span>
            {copiedGrid && (
              <span className="ml-1 text-emerald-600 dark:text-emerald-400 font-sans font-bold">
                {language === 'RU' ? '✓' : '✓'}
              </span>
            )}
          </button>

          <div className="px-2.5 py-1.5 rounded-xl glass-card text-[11px] text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-800 shadow-xl flex items-center gap-2 pointer-events-auto">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
            <span className="font-semibold">
              {language === 'RU' ? 'Парков: ' : 'Parks: '}
              <b className="text-emerald-600 dark:text-emerald-400 font-mono">{parks.length}</b>
            </span>

            {/* Candidate OOPT Toggle Pill */}
            <button
              type="button"
              onClick={() => {
                telegram.haptic.impact('light');
                setShowCandidates(!showCandidates);
              }}
              className={`ml-1 pl-2 border-l border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 transition ${
                showCandidates
                  ? 'text-slate-700 dark:text-slate-200'
                  : 'text-slate-400 line-through opacity-60'
              }`}
              title={language === 'RU' ? 'Кликните, чтобы показать/скрыть кандидатов ООПТ' : 'Toggle candidate OOPT markers'}
            >
              <span className={`w-2 h-2 rounded-full ${showCandidates ? 'bg-slate-400' : 'bg-slate-500'} shrink-0`}></span>
              <span>
                {language === 'RU' ? 'Кандидатов: ' : 'Candidates: '}
                <b className="font-mono">{showCandidates ? candidates.length : 0}</b>
              </span>
            </button>

            {activeLayers.raza && razaZones.length > 0 && (
              <span className="ml-1 pl-2 border-l border-slate-300 dark:border-slate-700 font-semibold text-amber-600 dark:text-amber-400">
                ⚡ RAZA: <b className="font-mono">{razaZones.length}</b>
              </span>
            )}
          </div>
        </div>
      )}


      {/* 4b. Floating Live Spots Drawer */}
      {showSpotsDrawer && activeCount > 0 && (
        <div className="absolute top-16 left-3 right-16 max-w-sm z-20 rounded-2xl glass-card border border-amber-500/40 shadow-2xl p-2.5 space-y-2 animate-slide-up">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
              <span>📡</span>
              <span>{language === 'RU' ? `В эфире (${filteredActiveParks.length})` : `Live Spots (${filteredActiveParks.length})`}</span>
            </span>
            <div className="flex items-center gap-1">
              {['ALL', 'SSB', 'CW', 'FT8', 'FT4'].map(m => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSpotModeFilter(m)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition ${
                    spotModeFilter === m
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {m === 'ALL' ? (language === 'RU' ? 'Все' : 'All') : m}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowSpotsDrawer(false)}
                className="p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
            {filteredActiveParks.length === 0 ? (
              <p className="text-[11px] text-slate-500 text-center py-2">
                {language === 'RU' ? 'Нет спотов с этой модуляцией' : 'No spots for this mode'}
              </p>
            ) : (
              filteredActiveParks.map(p => (
                <button
                  key={p.reference}
                  type="button"
                  onClick={() => {
                    focusItem(p, 13);
                    setShowSpotsDrawer(false);
                  }}
                  className="w-full text-left flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-100/80 dark:bg-slate-800/70 hover:bg-emerald-500/15 border border-slate-200 dark:border-slate-700/60 transition active:scale-[0.99]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-extrabold text-[11px] text-emerald-700 dark:text-emerald-400">
                        {p.activeCallsign || '—'}
                      </span>
                      <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">
                        {p.reference}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{p.name}</p>
                  </div>
                  <div className="text-right shrink-0 font-mono text-[10px]">
                    <div className="font-bold text-slate-800 dark:text-slate-200">{p.activeFreq || '—'}</div>
                    <div className="text-amber-600 dark:text-amber-400 font-bold">{p.activeMode || '—'}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* 4c. Floating Nearby Parks Drawer */}
      {showNearbyDrawer && (
        <div className="absolute top-16 left-3 right-16 max-w-sm z-20 rounded-2xl glass-card border border-emerald-500/40 shadow-2xl p-2.5 space-y-2 animate-slide-up">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
              <span>🧭</span>
              <span>{language === 'RU' ? 'Ближайшие парки (от центра)' : 'Nearest Parks (from center)'}</span>
            </span>
            <button
              type="button"
              onClick={() => setShowNearbyDrawer(false)}
              className="p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
            {nearbyParks.map(p => (
              <button
                key={p.reference}
                type="button"
                onClick={() => {
                  focusItem(p, 13);
                  setShowNearbyDrawer(false);
                }}
                className="w-full text-left flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-100/80 dark:bg-slate-800/70 hover:bg-emerald-500/15 border border-slate-200 dark:border-slate-700/60 transition active:scale-[0.99]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950">
                      {p.reference}
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{p.name}</span>
                  </div>
                  {p.grid && <span className="text-[10px] font-mono text-slate-500">QTH: {p.grid}</span>}
                </div>
                <div className="text-right shrink-0 font-mono text-[10px]">
                  <div className="font-bold text-emerald-600 dark:text-emerald-400">{p.distKm.toFixed(1)} км</div>
                  <div className="text-slate-500">{p.azDeg}°</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 5. Selected Item Bottom Sheet Card (Multi-card tabs + Park/RAZA/Airfield) */}
      {selectedItem && (
        <div className={`absolute bottom-3 left-3 right-3 z-30 transition-all duration-200 rounded-2xl glass-card shadow-2xl border ${
          isCardCollapsed 
            ? 'p-2.5 border-amber-500/60 bg-white/95 dark:bg-slate-900/95 animate-fade-in' 
            : 'p-4 border-emerald-500/50 space-y-3 animate-slide-up'
        }`}>
          {/* Multi-card Tabs Bar (when 2+ cards open) */}
          {openedItems.length > 1 && (
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80 dark:border-slate-800 overflow-x-auto no-scrollbar">
              <div className="flex items-center gap-1.5 min-w-0">
                {openedItems.map((item) => {
                  const key = getItemKey(item);
                  const isCurrent = key === getItemKey(selectedItem);
                  const label = item.reference || item.icao || item.name;
                  return (
                    <div
                      key={key}
                      onClick={() => {
                        telegram.haptic.selection();
                        setActiveItemKey(key);
                        if (mapInstanceRef.current && item.lat && item.lon) {
                          mapInstanceRef.current.flyTo([item.lat, item.lon], Math.max(mapInstanceRef.current.getZoom(), 12), { animate: true, duration: 0.7 });
                        }
                      }}
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-mono font-bold cursor-pointer shrink-0 transition border ${
                        isCurrent
                          ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-sm'
                          : 'bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-emerald-500/50'
                      }`}
                    >
                      <span className="truncate max-w-[90px]">{label}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeItemByKey(key);
                        }}
                        className="opacity-70 hover:opacity-100 leading-none"
                        title="Закрыть вкладку"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {(() => {
                  const other = openedItems.find(it => getItemKey(it) !== getItemKey(selectedItem) && it.lat && it.lon);
                  if (!other || !selectedItem.lat || !selectedItem.lon) return null;
                  const km = haversineKm(other.lat, other.lon, selectedItem.lat, selectedItem.lon);
                  const deg = bearingDeg(other.lat, other.lon, selectedItem.lat, selectedItem.lon);
                  return (
                    <span className="text-[10px] font-mono font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded border border-blue-500/20">
                      ↔ {km.toFixed(1)} км • {deg}°
                    </span>
                  );
                })()}
                <button
                  type="button"
                  onClick={clearAllItems}
                  className="text-[10px] font-semibold text-slate-500 hover:text-rose-500 px-1.5 py-0.5 rounded transition"
                  title="Закрыть все карточки"
                >
                  {language === 'RU' ? 'Все ✕' : 'All ✕'}
                </button>
              </div>
            </div>
          )}
          {isCardCollapsed ? (
            <div 
              onClick={() => {
                telegram.haptic.impact('light');
                setIsCardCollapsed(false);
              }}
              className="flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-amber-400 text-sm select-none">⭐</span>
                <span className="font-bold text-xs text-slate-900 dark:text-white truncate">
                  {selectedItem.reference ? `${selectedItem.reference} • ` : ''}{selectedItem.name}
                </span>
                {selectedItem.category && (
                  <span className="text-[10px] text-slate-500 truncate hidden xs:inline">
                    ({selectedItem.category})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    telegram.haptic.impact('light');
                    setIsCardCollapsed(false);
                  }}
                  className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1 rounded-lg border border-emerald-500/30 transition flex items-center gap-1"
                >
                  <span>Развернуть</span>
                  <span>⤢</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedItem(null);
                  }}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  title="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                {/* Badge based on type */}
                {selectedItem.type === 'rda' ? (
                  <span className="font-mono font-extrabold text-sm px-2.5 py-0.5 rounded-lg bg-[#fff83b] text-black border border-[#d90077] flex items-center gap-1 shadow-sm">
                    <span>🗺️</span>
                    <span>{selectedItem.reference}</span>
                  </span>
                ) : selectedItem.type === 'raza' ? (
                  <span className="font-mono font-extrabold text-sm px-2.5 py-0.5 rounded-lg bg-amber-500 text-slate-950 flex items-center gap-1">
                    <span>⚡</span>
                    <span>{selectedItem.reference}</span>
                  </span>
                ) : selectedItem.type === 'airfield' ? (
                  <span className="font-mono font-extrabold text-sm px-2.5 py-0.5 rounded-lg bg-blue-500 text-white flex items-center gap-1">
                    <span>✈️</span>
                    <span>{selectedItem.icao}</span>
                  </span>
                ) : selectedItem.type === 'oopt' ? (
                  <span className="font-mono font-extrabold text-sm px-2.5 py-0.5 rounded-lg bg-slate-600 text-white flex items-center gap-1.5 shadow-md">
                    <span>⚪</span>
                    <span>{selectedItem.reference}</span>
                  </span>
                ) : (
                  <span className="font-mono font-extrabold text-sm px-2.5 py-0.5 rounded-lg bg-emerald-500 text-slate-950">
                    {selectedItem.reference}
                  </span>
                )}

                {selectedItem.type === 'oopt' && selectedItem.category && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/25 truncate max-w-[200px]">
                    {selectedItem.category} {selectedItem.sig ? `• ${selectedItem.sig}` : ''}
                  </span>
                )}

                {selectedItem.isActive && (
                  <span className="flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950 animate-pulse">
                    <span>📡 {language === 'RU' ? 'В ЭФИРЕ' : 'ON AIR'}</span>
                  </span>
                )}
              </div>

              <h4 
                onClick={() => {
                  if (!selectedItem.type) {
                    telegram.haptic.impact('light');
                    setDetailedPark(selectedItem);
                    setShowParkModal(true);
                  }
                }}
                className={`font-bold text-sm text-slate-900 dark:text-white mt-1 leading-tight ${
                  !selectedItem.type ? 'cursor-pointer hover:text-emerald-600 dark:hover:text-emerald-400 transition flex items-center gap-1.5' : ''
                }`}
                title={!selectedItem.type ? 'Открыть подробную информацию и лидеров парка' : ''}
              >
                <span>{selectedItem.name}</span>
                {!selectedItem.type && (
                  <span className="text-[10px] text-emerald-500 font-normal underline decoration-dotted">
                    ({language === 'RU' ? 'подробнее' : 'more'})
                  </span>
                )}
              </h4>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedItem.type === 'rda'
                  ? `Официальный район RDA (${selectedItem.region})`
                  : selectedItem.region || selectedItem.city || (selectedItem.type === 'oopt' ? 'Реестр ООПТ РФ' : selectedItem.type === 'raza' ? 'Дипломная программа RAZA' : 'RU-POTA')} 
                {selectedItem.grid ? ` • QTH: ${selectedItem.grid}` : ''}
                {selectedItem.lat && selectedItem.lon ? ` • ${Number(selectedItem.lat).toFixed(4)}, ${Number(selectedItem.lon).toFixed(4)}` : ''}
              </p>

              {/* Park Quick Stats if POTA */}
              {!selectedItem.type && (Boolean(selectedItem.activations) || Boolean(selectedItem.qsos)) && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                    <Award className="w-3 h-3 text-emerald-500" />
                    <span>{selectedItem.activations || 0} {language === 'RU' ? 'поездок' : 'trips'} • {selectedItem.qsos || 0} QSO</span>
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  telegram.haptic.impact('light');
                  setActiveLayers(prev => ({ ...prev, facilities: true }));
                  if (mapInstanceRef.current && selectedItem.lat && selectedItem.lon) {
                    const targetZoom = Math.max(mapInstanceRef.current.getZoom(), 13);
                    mapInstanceRef.current.flyTo([selectedItem.lat, selectedItem.lon], targetZoom, { animate: true, duration: 0.7 });
                  }
                }}
                className={`px-2 py-1 rounded-xl transition flex items-center gap-1 text-[11px] font-bold border shadow-sm ${
                  activeLayers.facilities
                    ? 'bg-blue-600 text-white border-blue-500'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80'
                }`}
                title={language === 'RU' ? 'Показать парковки и шлагбаумы (OSM)' : 'Show parking & access (OSM)'}
              >
                <span>🅿️</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  telegram.haptic.impact('light');
                  setReportIssueType('coords');
                  setReportComment('');
                  setReportFeedback(null);
                  setReportCallsign(prev => prev || user?.callsign || '');
                  setShowReportModal(true);
                }}
                className="px-2 py-1 rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 transition flex items-center gap-1 text-[11px] font-bold border border-amber-500/30 bg-amber-500/10 shadow-sm"
                title={language === 'RU' ? 'Сообщить о проблеме с объектом' : 'Report park issue'}
              >
                <span>⚠️</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  telegram.haptic.impact('light');
                  setIsCardCollapsed(true);
                }}
                className="px-2 py-1 rounded-xl text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1 text-[11px] font-bold border border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 shadow-sm"
                title="Свернуть карточку, чтобы открыть карту и границы"
              >
                <span>⭐</span>
                <span>Свернуть</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Candidate OOPT Notice */}
          {selectedItem.type === 'oopt' && (
            <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-purple-500/10 dark:bg-purple-950/40 border border-purple-500/30 text-[11px] text-purple-800 dark:text-purple-300 shadow-sm animate-fade-in">
              <span className="text-base select-none shrink-0">💡</span>
              <p className="leading-tight">
                {language === 'RU'
                  ? 'Потенциальная референция — объект из реестра ООПТ РФ. Вы можете подать заявку на добавление в POTA!'
                  : 'Potential reference — area from Russian protected registry. You can submit it to POTA!'}
              </p>
            </div>
          )}

          {/* Active Broadcast Info */}
          {selectedItem.isActive && selectedItem.activeStation && (
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-500 animate-pulse" />
                <div>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {selectedItem.activeCallsign}
                  </span>
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 ml-2">
                    {selectedItem.activeFreq} MHz • {selectedItem.activeMode}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex items-center gap-2 pt-1">
            {/* Leaders & Details Button for POTA Parks */}
            {!selectedItem.type && (
              <button
                type="button"
                onClick={() => {
                  telegram.haptic.impact('medium');
                  setDetailedPark(selectedItem);
                  setShowParkModal(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 transition active:scale-95 shadow-sm"
                title={language === 'RU' ? 'Лидеры парка, ваша статистика и история' : 'Park leaders & stats'}
              >
                <Award className="w-4 h-4 text-emerald-500" />
                <span>{language === 'RU' ? 'Лидеры' : 'Leaders'}</span>
              </button>
            )}

            {/* Route Button */}
            <button
              type="button"
              onClick={() => {
                telegram.haptic.impact('medium');
                setShowRouteModal(true);
              }}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl font-bold text-xs text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-glow-emerald transition active:scale-95"
            >
              <Navigation className="w-4 h-4" />
              <span>{language === 'RU' ? 'Маршрут' : 'Directions'}</span>
            </button>

            {/* External Link if RAZA */}
            {selectedItem.link && (
              <a
                href={selectedItem.link}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 transition active:scale-95"
              >
                <span>Инфо</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

              {/* OOPT & RDA Quick Copy Coordinates */}
            {(selectedItem.type === 'oopt' || selectedItem.type === 'rda') && (
              <button
                type="button"
                onClick={() => {
                  const coordStr = `${Number(selectedItem.lat).toFixed(4)}, ${Number(selectedItem.lon).toFixed(4)}`;
                  navigator.clipboard.writeText(coordStr);
                  telegram.haptic.notification('success');
                }}
                className={`flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition active:scale-95 ${
                  selectedItem.type === 'rda'
                    ? 'text-black bg-[#fff83b] hover:bg-yellow-300 border border-[#d90077]'
                    : 'text-slate-800 dark:text-slate-200 bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700'
                }`}
                title="Скопировать координаты"
              >
                <span>{language === 'EN' ? 'Coordinates' : 'Координаты'}</span>
              </button>
            )}

            {/* OOPT Quick Catalog Button */}
            {selectedItem.type === 'oopt' && onNavigate && (
              <button
                type="button"
                onClick={() => {
                  telegram.haptic.impact('medium');
                  try {
                    sessionStorage.setItem('rupota_oopt_filters', JSON.stringify({ search: selectedItem.name, page: 1, limit: 20 }));
                  } catch (_) {}
                  onNavigate('oopt');
                }}
                className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-purple-700 dark:text-purple-300 bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 transition active:scale-95 shadow-sm"
                title="Перейти в реестр ООПТ для просмотра карточки и шаблона заявки"
              >
                <span>{language === 'EN' ? 'In Catalog' : 'В каталог'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}

            {/* OsmAnd Offline Guide Button */}
            <button
              type="button"
              onClick={() => {
                telegram.haptic.impact('light');
                setShowOsmAndModal(true);
              }}
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 transition active:scale-95"
            >
              <Smartphone className="w-4 h-4 text-amber-500" />
              <span>OsmAnd</span>
            </button>
          </div>
        </>
      )}
        </div>
      )}

      {/* 6. R1CF WMS Layers & Base Map Drawer */}
      {showLayersSheet && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 pt-12 pb-safe">
          <div 
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm animate-fade-in" 
            onClick={() => setShowLayersSheet(false)} 
          />

          <div className="relative w-full max-w-sm max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-3xl glass-card p-4 sm:p-5 shadow-2xl border border-slate-300 dark:border-slate-800 space-y-3.5 animate-slide-up z-10 overflow-hidden">
            
            {/* Header */}
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <Layers className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white leading-tight">
                    Слои карты и подложки
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Управление видимостью и базовой картой
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowLayersSheet(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Content */}
            <div className="overflow-y-auto overscroll-contain space-y-4 pr-1 -mr-1 py-1">
              
              {/* Base Map Selector */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <span>🗺️</span>
                  <span>{language === 'EN' ? 'Base Map (Tiles)' : 'Базовая карта (подложка)'}</span>
                </span>
                
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(BASE_MAPS).map(([key, cfg]) => {
                    const isSelected = baseMapType === key;
                    const displayName = language === 'EN' ? (cfg.nameEn || cfg.name) : cfg.name;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          telegram.haptic.selection();
                          setBaseMapType(key);
                        }}
                        className={`p-2.5 rounded-xl text-xs font-semibold text-left transition flex items-center justify-between border ${
                          isSelected
                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 shadow-glow-pill font-bold'
                            : 'bg-slate-100 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="truncate">{displayName}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Objects & Candidates Layer Toggle */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <span>🌲</span>
                  <span>{language === 'EN' ? 'Objects & References' : 'Объекты и референции'}</span>
                </span>
                
                <button
                  type="button"
                  onClick={() => {
                    telegram.haptic.selection();
                    setShowCandidates(!showCandidates);
                  }}
                  className={`w-full p-2.5 rounded-xl text-xs transition flex items-center justify-between border ${
                    showCandidates
                      ? 'bg-slate-100/90 dark:bg-slate-800/90 text-slate-900 dark:text-white border-slate-400/50 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-800 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-2.5 text-left truncate">
                    <span className="text-base select-none">⚪</span>
                    <div className="truncate">
                      <span className={`font-bold block truncate ${showCandidates ? 'text-slate-900 dark:text-white' : 'text-slate-400'}`}>
                        {language === 'RU' ? 'Кандидаты ООПТ РФ' : 'Russian Protected Areas (Candidates)'}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                        {language === 'RU' ? 'Серые точки — потенциальные парки POTA' : 'Grey points — potential POTA parks'}
                      </span>
                    </div>
                  </div>

                  <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ml-2 ${
                    showCandidates 
                      ? 'bg-slate-500/20 text-slate-700 dark:text-slate-300 border border-slate-500/30' 
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}>
                    {showCandidates ? (language === 'RU' ? 'ВКЛ' : 'ON') : (language === 'RU' ? 'ВЫКЛ' : 'OFF')}
                  </span>
                </button>
              </div>

              {/* R1CF WMS Overlays Toggles */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <span>🛰️</span>
                    <span>{language === 'EN' ? 'Special Ham Radio Layers (R1CF)' : 'Специальные радиолюбительские слои (R1CF)'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={resetLayersToDefault}
                    className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
                  >
                    {language === 'EN' ? 'Default' : 'По умолчанию'}
                  </button>
                </div>

                <div className="space-y-1.5">
                  {WMS_LAYERS_CONFIG.map((cfg) => {
                    const isActive = Boolean(activeLayers[cfg.id]);
                    const cfgName = language === 'EN' ? (cfg.nameEn || cfg.name) : cfg.name;
                    const cfgDesc = language === 'EN' ? (cfg.descEn || cfg.desc) : cfg.desc;
                    return (
                      <button
                        key={cfg.id}
                        type="button"
                        onClick={() => toggleWmsLayer(cfg.id)}
                        className={`w-full p-2.5 rounded-xl text-xs transition flex items-center justify-between border ${
                          isActive
                            ? 'bg-slate-100/90 dark:bg-slate-800/90 text-slate-900 dark:text-white border-emerald-500/40'
                            : 'bg-slate-50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-800 opacity-60'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 text-left truncate">
                          <span className="text-base select-none">{cfg.icon}</span>
                          <div className="truncate">
                            <span className={`font-bold block truncate ${isActive ? 'text-slate-900 dark:text-white' : 'text-slate-400'}`}>
                              {cfgName}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                              {cfgDesc}
                            </span>
                          </div>
                        </div>

                        <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ml-2 ${
                          isActive 
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20' 
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}>
                          {cfg.layer}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 text-[11px] text-blue-700 dark:text-blue-300 flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-500" />
                <p>
                  {language === 'EN'
                    ? 'Airfield, reserve, and summit overlays automatically appear when zooming in (zoom 5–6+). The Maidenhead QTH grid renders locally at any zoom.'
                    : 'Слои аэродромов, заповедников и вершин автоматически проявляются при приближении карты (зум 5–6+). Сетка QTH рисуется локально на любом масштабе.'}
                </p>
              </div>
            </div>

            <p className="text-[10px] text-center text-slate-400 dark:text-slate-500 pt-1 shrink-0">
              {language === 'EN' ? 'Geoserver: map.r1cf.ru • EPSG:3857 projection' : 'Геосервер: map.r1cf.ru • Проекция EPSG:3857'}
            </p>
          </div>
        </div>,
        document.body
      )}

      {/* 7. Multi-app Route Modal (Yandex, 2GIS, OsmAnd, Copy) */}
      {showRouteModal && selectedItem && (
        <RouteModal
          park={selectedItem}
          language={language}
          onClose={() => setShowRouteModal(false)}
        />
      )}

      {/* 8. Full OsmAnd Offline Guide & Downloads Modal */}
      {showOsmAndModal && (
        <OsmAndModal
          language={language}
          onClose={() => setShowOsmAndModal(false)}
        />
      )}

      {/* 9. Rich POTA Park Details & Leaderboard Modal */}
      {showParkModal && detailedPark && (
        <ParkModal
          park={detailedPark}
          user={user}
          language={language}
          t={t}
          onClose={() => setShowParkModal(false)}
          onOpenRoute={(p) => {
            setShowRouteModal(true);
          }}
          onOpenOsmAnd={(p) => {
            setShowOsmAndModal(true);
          }}
          onNavigateToCallsign={(call) => {
            if (onNavigate) {
              onNavigate('cluster', { search: call });
            }
          }}
        />
      )}

      {/* 10. Park Issue Report Modal */}
      {showReportModal && selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md rounded-2xl glass-card border border-amber-500/40 shadow-2xl p-4 space-y-3 bg-white dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-lg">⚠️</span>
                <div className="min-w-0">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                    {language === 'RU' ? 'Сообщить о проблеме' : 'Report an Issue'}
                  </h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    {selectedItem.reference || selectedItem.icao || ''} • {selectedItem.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {[
                { id: 'coords', label: language === 'RU' ? '📍 Координаты' : '📍 Coordinates' },
                { id: 'access', label: language === 'RU' ? '🚧 Нет проезда' : '🚧 No access' },
                { id: 'closed', label: language === 'RU' ? '⛔ Закрыт' : '⛔ Closed' },
                { id: 'info', label: language === 'RU' ? '📝 Название/инфо' : '📝 Info error' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReportIssueType(opt.id)}
                  className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition text-left ${
                    reportIssueType === opt.id
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={reportCallsign}
                onChange={(e) => setReportCallsign(e.target.value.toUpperCase())}
                placeholder={language === 'RU' ? 'Ваш позывной (необязательно)' : 'Your callsign (optional)'}
                className="w-full rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white outline-none"
              />
              <textarea
                rows={3}
                value={reportComment}
                onChange={(e) => setReportComment(e.target.value)}
                placeholder={language === 'RU' ? 'Что именно не так? (например: точка на воде, реальный въезд западнее на 500м)' : 'Describe the issue...'}
                className="w-full rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs text-slate-900 dark:text-white outline-none resize-none"
              />
            </div>

            {reportFeedback && (
              <div className={`p-2 rounded-xl text-xs font-semibold ${
                reportFeedback.ok
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
              }`}>
                {reportFeedback.text}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="px-3 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {language === 'RU' ? 'Отмена' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={reportSending || reportComment.trim().length < 3}
                onClick={async () => {
                  try {
                    setReportSending(true);
                    setReportFeedback(null);
                    const res = await api.reportPark({
                      reference: selectedItem.reference || selectedItem.icao || '',
                      name: selectedItem.name,
                      itemType: selectedItem.type || 'park',
                      issueType: reportIssueType,
                      comment: reportComment,
                      callsign: reportCallsign,
                      lat: selectedItem.lat,
                      lon: selectedItem.lon,
                    });
                    telegram.haptic.notification('success');
                    setReportFeedback({ ok: true, text: res?.message || 'Отправлено!' });
                    setTimeout(() => setShowReportModal(false), 1200);
                  } catch (err) {
                    setReportFeedback({ ok: false, text: err.message || 'Ошибка отправки' });
                  } finally {
                    setReportSending(false);
                  }
                }}
                className="px-4 py-2 rounded-xl text-xs font-extrabold bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 shadow-lg transition active:scale-95"
              >
                {reportSending
                  ? (language === 'RU' ? 'Отправка...' : 'Sending...')
                  : (language === 'RU' ? 'Отправить репорт' : 'Submit Report')}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
