import {
  LngLatBounds,
  Map as MlMap,
  Marker as MlMarker,
  setWorkerUrl,
  type LayerSpecification,
  type MapMouseEvent,
  type SourceSpecification,
  type StyleSpecification,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { HOME_VIEW, IS_MOBILE, URLS } from './config';
import type { GeoResult } from './geocode';
import type { BaseLayerId } from './layerDefs';
import { cachedFetch, dropLegacyCache, registerTileCache, toCached } from './tileCache';
import {
  NIGHT_ATTRIBUTION,
  NIGHT_MAX_ZOOM,
  NIGHT_SHADE_COLOR,
  nightnessAt,
  nightShade,
  nightTileUrl,
  nightUrlTime,
  registerNightLights,
} from './nightLights';
import { buildNightStreets, lightsOpacity, streetOpacity, type NightStreetLayer } from './nightStreets';
import { FlightManager } from './flightManager';
import { StarfieldLayer } from './starfield';

// MapLibre 的解析工作在 Web Worker 執行；交給 Vite 打包成獨立檔案
setWorkerUrl(workerUrl);
// 看過的圖磚存在手機／電腦裡，下次直接讀（不依賴 service worker）
registerTileCache();
// 夜景模式的 night:// 圖磚（NASA Black Marble ＋ 晨昏線）
registerNightLights();
dropLegacyCache();

export interface GeoPoint {
  lat: number;
  lon: number;
  /** 地面海拔（公尺） */
  height: number;
}

export interface CameraState {
  height: number;
  headingDeg: number;
  /** 與 Cesium 版一致：-90 為俯視，越接近 0 越傾斜 */
  pitchDeg: number;
  center: GeoPoint | null;
}

export interface Marker {
  id: string;
  name: string;
  lat: number;
  lon: number;
  height: number;
  color: string;
  note?: string;
  createdAt: number;
}

export interface EngineEvents {
  onGlobeClick?: (p: GeoPoint, cameraHeight: number) => void;
  onMarkerClick?: (id: string) => void;
  /** 點到飛行路線（弧線或機場點）：傳回航線 id */
  onRouteClick?: (id: string) => void;
  onCursor?: (p: GeoPoint | null) => void;
  onCamera?: (s: CameraState) => void;
  onLoadProgress?: (pending: number) => void;
  onFirstLoad?: () => void;
  onUserInteract?: () => void;
  onError?: (message: string) => void;
}

const EARTH_CIRCUMFERENCE = 40_075_016.686;
const TERRAIN_ATTRIBUTION =
  '<a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a>';
const ESRI_ATTRIBUTION =
  'Imagery © <a href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9" target="_blank" rel="noopener">Esri</a>, Maxar, Earthstar Geographics';

/** 判斷「點兩下」的時間窗：點一下後等這麼久沒有第二下，才當成查詢地點 */
const DOUBLE_TAP_MS = 300;

/** 地名優先顯示繁體中文 → 中文 → 當地名稱 */
const LOCAL_NAME = ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name']];

const styleCache = new Map<string, Promise<StyleSpecification>>();
function fetchStyle(url: string): Promise<StyleSpecification> {
  let p = styleCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`style ${r.status}`);
      return r.json() as Promise<StyleSpecification>;
    });
    p.catch(() => styleCache.delete(url));
    styleCache.set(url, p);
  }
  return p;
}

const clone = <T,>(v: T): T => structuredClone(v);

function localize(layers: LayerSpecification[]) {
  for (const l of layers) {
    if (l.type !== 'symbol' || !l.layout?.['text-field']) continue;
    const tf = JSON.stringify(l.layout['text-field']);
    if (tf.includes('name') && !tf.includes('"ref"')) {
      (l.layout as Record<string, unknown>)['text-field'] = LOCAL_NAME;
    }
  }
}

function terrainSources(): Record<string, SourceSpecification> {
  const dem = {
    type: 'raster-dem' as const,
    tiles: [URLS.terrarium],
    encoding: 'terrarium' as const,
    tileSize: 256,
    maxzoom: 15,
    attribution: TERRAIN_ATTRIBUTION,
  };
  // 地形與陰影用不同 source，避免同一份資料互相干擾
  return { 'terrain-dem': dem, 'hillshade-dem': { ...dem } };
}

/**
 * 包裝 MapLibre Map，對外提供與 Cesium 版相同的方法，讓兩個版本共用同一套 UI。
 */
export class EarthEngine {
  readonly map: MlMap;
  /** 飛行路線（3D 弧線、機場、播放器） */
  readonly flights: FlightManager;
  /** 星空＋銀河背景 */
  private stars = new StarfieldLayer();
  private events: EngineEvents;
  private baseId: BaseLayerId = 'street';
  private labels = true;
  private terrain = true;
  /** 夜景模式：白天衛星影像 ＋ 依模擬時間只在夜晚那一側顯示的城市燈光 */
  private night = false;
  private nightAll = false;
  private simTime = Date.now();
  private nightUrl = '';
  private nightTimer = 0;
  private nightLastApply = 0;
  private nightWaitMove = false;
  /** 放大後的深色街道圖層，以及目前套用的「畫面中心夜晚程度」 */
  private nightStreetHandles: NightStreetLayer[] = [];
  private nightCenterF = -1;
  private styleToken = 0;
  private styleQueued = false;
  private autoRotate = false;
  private rotateFrame = 0;
  private lastRotate = 0;
  private lastCameraEmit = 0;
  private cursorFrame = 0;
  private firstLoadDone = false;
  private destroyed = false;
  private suppressClickUntil = 0;
  /** 點一下後等一下才查詢；這段時間內又點了（點兩下放大）就取消 */
  private pendingClick = 0;
  private lastClickAt = 0;
  private lastErrorAt = new Map<string, number>();
  private markerViews = new Map<string, { marker: MlMarker; el: HTMLElement; color: string; name: string; selected: boolean }>();
  private pickMarker: MlMarker;
  private meMarker: MlMarker;
  private heightTiles = new Map<string, Promise<Uint8ClampedArray | null>>();
  private attribObserver?: ResizeObserver;

  constructor(container: HTMLElement, events: EngineEvents) {
    this.events = events;
    this.map = new MlMap({
      container,
      style: { version: 8, sources: {}, layers: [], projection: { type: 'globe' } },
      center: [HOME_VIEW.lon, HOME_VIEW.lat],
      zoom: this.homeZoom(container),
      maxPitch: 80,
      attributionControl: { compact: true },
      // 中日韓文字用裝置字型即時繪製，不必下載字型檔
      localIdeographFontFamily: "'Noto Sans TC', 'Microsoft JhengHei', 'PingFang TC', sans-serif",
      fadeDuration: 150,
      maxTileCacheSize: IS_MOBILE ? 200 : null,
    });
    const map = this.map;
    this.flights = new FlightManager(map);
    // 換樣式後把 3D 弧線圖層加回去
    map.on('styledata', () => {
      this.flights.ensureLayer();
      this.ensureStars();
    });
    if (import.meta.env.DEV) (window as unknown as { __earth: EarthEngine }).__earth = this;
    map.getCanvas().addEventListener('contextmenu', (e) => e.preventDefault());

    // 版權標示（OpenStreetMap 等）依授權必須看得到：把它的高度告訴狀態列，讓狀態列停在它上面
    const attrib = container.querySelector<HTMLElement>('.maplibregl-ctrl-bottom-right');
    if (attrib) {
      this.attribObserver = new ResizeObserver(() => {
        document.documentElement.style.setProperty('--attrib-h', `${attrib.offsetHeight}px`);
      });
      this.attribObserver.observe(attrib);
    }
    // 手機：版權標示一開始是展開的（夜景時多達 4 行，會把面板往上推）；第一次載入完收成 ⓘ，點了才展開
    map.once('idle', () => {
      if (window.innerWidth < 640) container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    });

    const stopRotate = (e: { originalEvent?: Event }) => {
      if (this.autoRotate && e.originalEvent) {
        this.setAutoRotate(false);
        this.events.onUserInteract?.();
      }
    };
    map.on('mousedown', stopRotate);
    map.on('touchstart', stopRotate);
    map.on('wheel', stopRotate);

    map.on('click', (e) => this.handleClick(e));
    map.on('moveend', () => this.updateNightStreets());
    // 第二下按下去就代表是「點兩下放大」或「點兩下後拖曳縮放」，取消剛才那一下的查詢
    const cancelPendingClick = () => {
      if (this.pendingClick) {
        clearTimeout(this.pendingClick);
        this.pendingClick = 0;
      }
    };
    map.on('touchstart', cancelPendingClick);
    map.on('mousedown', cancelPendingClick);
    map.on('dblclick', cancelPendingClick);
    map.on('mousemove', (e) => this.handleMove(e));
    map.on('mouseout', () => this.events.onCursor?.(null));
    map.on('render', () => {
      const now = performance.now();
      if (now - this.lastCameraEmit < 100) return;
      this.lastCameraEmit = now;
      this.events.onCamera?.(this.getCameraState());
    });
    map.on('dataloading', () => this.events.onLoadProgress?.(1));
    map.on('idle', () => {
      this.events.onLoadProgress?.(0);
      this.events.onCamera?.(this.getCameraState());
    });
    map.on('error', (e) => {
      const src = (e as unknown as { sourceId?: string }).sourceId ?? '';
      if (src.includes('dem')) this.reportError('部分地形資料載入失敗');
      else if (src === 'esri') this.reportError('部分衛星影像載入失敗');
      else if (src) this.reportError('部分地圖資料載入失敗');
      else console.warn(e.error);
    });

    const dot = (color: string, label?: string) => {
      const el = document.createElement('div');
      el.className = 'pin';
      el.innerHTML = `<div class="dot-marker" style="background:${color}"></div>${
        label ? `<div class="pin-label">${label}</div>` : ''
      }`;
      return el;
    };
    this.pickMarker = new MlMarker({ element: dot('#22d3ee'), anchor: 'center' });
    this.meMarker = new MlMarker({ element: dot('#3b82f6', '你的位置'), anchor: 'top', offset: [0, -7] });
  }

  /** 星空圖層放在最底下（地球畫在它上面）；換樣式後要重新加 */
  private ensureStars() {
    try {
      if (this.map.getLayer(this.stars.id)) return;
      const first = this.map.getLayersOrder()[0];
      if (first) this.map.addLayer(this.stars, first);
    } catch {
      /* 樣式切換中，下一次 styledata 再加 */
    }
  }

  setEvents(events: EngineEvents) {
    this.events = events;
  }

  refresh() {
    if (!this.destroyed) this.map.triggerRepaint();
  }

  private reportError(msg: string) {
    const now = Date.now();
    if (now - (this.lastErrorAt.get(msg) ?? 0) < 10_000) return;
    this.lastErrorAt.set(msg, now);
    this.events.onError?.(msg);
  }

  // ───────────────────────── 樣式（底圖、地名、地形） ─────────────────────────

  setBaseLayer(id: BaseLayerId) {
    this.baseId = id;
    this.queueStyle();
  }
  setLabels(show: boolean) {
    this.labels = show;
    this.queueStyle();
  }
  async setTerrain(enabled: boolean) {
    this.terrain = enabled;
    this.queueStyle();
  }

  // ───────────────────────── 夜景模式 ─────────────────────────

  /** 切換白天／夜景；換樣式前後淡出淡入，避免畫面硬切 */
  setNightMode(on: boolean) {
    if (on === this.night) return;
    this.night = on;
    const canvas = this.map.getCanvasContainer();
    canvas.style.transition = 'opacity 350ms ease';
    canvas.style.opacity = '0';
    window.setTimeout(() => {
      if (this.destroyed) return;
      this.queueStyle();
      const show = () => {
        canvas.style.opacity = '1';
      };
      this.map.once('idle', show);
      window.setTimeout(show, 1500); // 網路慢時不要一直黑著
    }, 350);
  }

  /** 模擬時間（UTC 毫秒）；晨昏線跟著移動 */
  setSimTime(ms: number) {
    this.simTime = ms;
    this.updateNightTiles();
    this.updateNightStreets();
  }

  /** 畫面中心現在是不是夜晚（0 白天、1 夜晚）：決定放大後要不要換成深色街道圖 */
  private centerNightness() {
    // 勾「全球燈光」時整個地球都當夜晚，放大一樣換深色街道圖
    if (this.nightAll) return 1;
    const c = this.map.getCenter();
    return nightnessAt(c.lat, c.lng, this.simTime);
  }

  /** 畫面中心晝夜改變時，調整深色街道圖與 NASA 燈光的透明度（有 0.3 秒過渡） */
  private updateNightStreets() {
    if (!this.night || !this.nightStreetHandles.length) return;
    const f = this.centerNightness();
    if (Math.abs(f - this.nightCenterF) < 0.02) return;
    this.nightCenterF = f;
    const street = streetOpacity(f);
    for (const h of this.nightStreetHandles) {
      if (!this.map.getLayer(h.id)) continue;
      for (const prop of h.props) this.map.setPaintProperty(h.id, prop as Parameters<MlMap["setPaintProperty"]>[1], street);
    }
    if (this.map.getLayer('night-lights')) this.map.setPaintProperty('night-lights', 'raster-opacity', lightsOpacity(f));
    if (this.map.getLayer('night-shade')) this.map.setPaintProperty('night-shade', 'fill-opacity', lightsOpacity(f));
  }

  /** true：不管晝夜，全球都顯示燈光（類似 NASA 的 Earth at Night 合成圖） */
  setNightAllLights(all: boolean) {
    this.nightAll = all;
    this.updateNightTiles();
    this.updateNightStreets();
  }

  /** 只換夜景圖磚的時間參數；最多每 0.4 秒更新一次 */
  private updateNightTiles() {
    if (!this.night) return;
    const url = nightTileUrl(this.simTime, this.nightAll);
    if (url === this.nightUrl) return;
    const wait = 400 - (performance.now() - this.nightLastApply);
    clearTimeout(this.nightTimer);
    const apply = () => {
      this.nightTimer = 0;
      // 地圖移動／縮放中不要換：換網址會讓所有燈光圖磚重載、丟掉縮放時當替身的舊圖磚，
      // 新區域就會短暫露出底下的白天影像（一閃一閃）。等停下來再換。
      if (this.map.isMoving()) {
        if (!this.nightWaitMove) {
          this.nightWaitMove = true;
          this.map.once('moveend', () => {
            this.nightWaitMove = false;
            this.updateNightTiles();
          });
        }
        return;
      }
      this.nightLastApply = performance.now();
      const next = nightTileUrl(this.simTime, this.nightAll);
      const src = this.map.getSource('night') as { setTiles?: (t: string[]) => void } | undefined;
      if (!src?.setTiles || next === this.nightUrl) return;
      this.nightUrl = next;
      src.setTiles([next]);
      this.updateNightShade();
    };
    if (wait <= 0) apply();
    else this.nightTimer = window.setTimeout(apply, wait);
  }

  /** 深夜底色跟著燈光圖磚的時間一起換 */
  private updateNightShade() {
    const src = this.map.getSource('night-shade') as { setData?: (d: ReturnType<typeof nightShade>) => void } | undefined;
    const { t, all } = nightUrlTime(this.nightUrl);
    src?.setData?.(nightShade(t, all));
  }

  /** 同一輪內的多次設定合併成一次樣式更新 */
  private queueStyle() {
    if (this.styleQueued) return;
    this.styleQueued = true;
    queueMicrotask(() => {
      this.styleQueued = false;
      void this.applyStyle();
    });
  }

  private async applyStyle() {
    const token = ++this.styleToken;
    let style: StyleSpecification;
    try {
      style = await this.buildStyle();
    } catch {
      this.reportError('地圖樣式無法載入，請檢查網路連線');
      if (!this.firstLoadDone) {
        this.firstLoadDone = true;
        this.events.onFirstLoad?.();
      }
      return;
    }
    if (this.destroyed || token !== this.styleToken) return;
    this.map.setStyle(style);
    if (!this.firstLoadDone) {
      this.map.once('idle', () => {
        if (this.firstLoadDone) return;
        this.firstLoadDone = true;
        this.events.onFirstLoad?.();
      });
    }
  }

  private async buildStyle(): Promise<StyleSpecification> {
    // 夜景模式一律用衛星影像當白天那一側
    const isSat = this.baseId === 'satellite' || this.night;
    if (!this.night) this.nightStreetHandles = [];
    const styleUrl =
      this.baseId === 'bright' ? URLS.styleBright : URLS.styleLiberty;
    const base = clone(await fetchStyle(styleUrl));
    localize(base.layers);

    let layers: LayerSpecification[];
    const sources: Record<string, SourceSpecification> = { ...base.sources };

    if (isSat) {
      sources.esri = {
        type: 'raster',
        tiles: [URLS.esriImagery],
        tileSize: 256,
        maxzoom: 19,
        attribution: ESRI_ATTRIBUTION,
      };
      const labelLayers = base.layers
        .filter(
          (l) =>
            (l.type === 'symbol' && /^(label_|water_name|airport)/.test(l.id)) ||
            (l.type === 'line' && /^boundary/.test(l.id)),
        )
        .map((l) => {
          const v = clone(l) as LayerSpecification & { paint?: Record<string, unknown>; layout?: Record<string, unknown> };
          v.layout = { ...(v.layout ?? {}), visibility: this.labels ? 'visible' : 'none' };
          if (v.type === 'symbol') {
            v.paint = { ...(v.paint ?? {}), 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.75)', 'text-halo-width': 1.4 };
          } else {
            v.paint = { ...(v.paint ?? {}), 'line-color': 'rgba(255,255,255,0.75)' };
          }
          return v as LayerSpecification;
        });
      layers = [{ id: 'esri', type: 'raster', source: 'esri' }, ...labelLayers];
      if (this.night) {
        this.nightUrl = nightTileUrl(this.simTime, this.nightAll);
        sources.night = {
          type: 'raster',
          tiles: [this.nightUrl],
          tileSize: 256,
          maxzoom: NIGHT_MAX_ZOOM,
          attribution: NIGHT_ATTRIBUTION,
        };
        const shadeTime = nightUrlTime(this.nightUrl);
        sources['night-shade'] = { type: 'geojson', data: nightShade(shadeTime.t, shadeTime.all) };
        const f = this.centerNightness();
        this.nightCenterF = f;
        const shadeLayer: LayerSpecification = {
          id: 'night-shade',
          type: 'fill',
          source: 'night-shade',
          paint: { 'fill-color': NIGHT_SHADE_COLOR, 'fill-antialias': false, 'fill-opacity': lightsOpacity(f) },
        };
        const nightLayer: LayerSpecification = {
          id: 'night-lights',
          type: 'raster',
          source: 'night',
          // 換時間時新舊圖磚直接替換，不做淡入（否則晨昏線會閃）；放大後淡出換成深色街道圖
          paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': lightsOpacity(f) },
        };
        const streets = buildNightStreets(base.layers, f, this.labels);
        this.nightStreetHandles = streets.handles;
        layers = [layers[0], shadeLayer, nightLayer, ...streets.layers, ...layers.slice(1)];
      }
    } else {
      layers = base.layers;
    }

    if (this.terrain) {
      Object.assign(sources, terrainSources());
      if (!isSat) {
        // 山脈陰影：插在第一個文字圖層之前，讓地圖有立體感（類似 Apple 地圖）
        const idx = layers.findIndex((l) => l.type === 'symbol');
        const hill: LayerSpecification = {
          id: 'hillshade',
          type: 'hillshade',
          source: 'hillshade-dem',
          paint: {
            'hillshade-exaggeration': 0.35,
            'hillshade-shadow-color': 'rgba(60,70,60,0.5)',
            'hillshade-highlight-color': 'rgba(255,255,255,0.25)',
          },
        };
        layers = [...layers.slice(0, idx < 0 ? layers.length : idx), hill, ...layers.slice(idx < 0 ? layers.length : idx)];
      }
    }

    // 飛行路線（虛線、機場點與標籤）放在最上層；字型沿用底圖樣式裡的
    const font = base.layers.find((l) => l.type === 'symbol' && l.layout?.['text-font'])?.layout?.['text-font' as never];
    const flight = this.flights.styleParts(font);
    Object.assign(sources, flight.sources);
    layers = [...layers, ...flight.layers];

    // 所有圖磚、TileJSON、字型都改走本機快取
    for (const src of Object.values(sources) as { url?: string; tiles?: string[] }[]) {
      if (src.url) src.url = toCached(src.url);
      if (src.tiles) src.tiles = src.tiles.map(toCached);
    }

    return {
      ...base,
      glyphs: base.glyphs ? toCached(base.glyphs) : base.glyphs,
      sources,
      layers,
      projection: { type: 'globe' },
      sky: this.night
        ? {
            // 夜景：太空更黑，地球邊緣留一圈淡藍色大氣光暈
            'sky-color': '#000308',
            'horizon-color': '#3d74d6',
            'fog-color': '#0a1530',
            'sky-horizon-blend': 0.6,
            'horizon-fog-blend': 0.6,
            'fog-ground-blend': 0.95,
            'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.8, 5, 0.8, 7, 0],
          }
        : {
            // 太空接近全黑，星空與銀河才看得出來
            'sky-color': '#02040b',
            'horizon-color': '#9cc8ff',
            'fog-color': '#ffffff',
            'sky-horizon-blend': 0.5,
            'horizon-fog-blend': 0.5,
            'fog-ground-blend': 0.9,
            // 遠看時顯示大氣光暈，近看時淡出
            'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
          },
      terrain: this.terrain ? { source: 'terrain-dem', exaggeration: 1 } : undefined,
    };
  }

  // ───────────────────────── 拾取 ─────────────────────────

  /** 螢幕點是否落在地球上（globe 投影下，太空的點反投影後會被夾到邊緣） */
  private pointToGeo(x: number, y: number): GeoPoint | null {
    const ll = this.map.unproject([x, y]);
    const back = this.map.project(ll);
    if (Math.hypot(back.x - x, back.y - y) > 3) return null;
    return { lat: ll.lat, lon: ll.lng, height: this.terrainHeightAt(ll.lat, ll.lng) };
  }

  private handleClick(e: MapMouseEvent) {
    if (performance.now() < this.suppressClickUntil) return;
    // 點到飛行路線：直接顯示航線資訊，不查地名
    const touch = (e.originalEvent as PointerEvent | undefined)?.pointerType === 'touch' || IS_MOBILE;
    const route = this.flights.pick(e.point.x, e.point.y, touch);
    if (route) {
      clearTimeout(this.pendingClick);
      this.pendingClick = 0;
      this.lastClickAt = 0;
      this.events.onRouteClick?.(route);
      return;
    }
    // 點兩下的第二下也會觸發 click（iPhone 不一定送 dblclick）：直接忽略
    const now = performance.now();
    const isSecondTap = now - this.lastClickAt < DOUBLE_TAP_MS + 100;
    this.lastClickAt = isSecondTap ? 0 : now;
    if (isSecondTap) {
      clearTimeout(this.pendingClick);
      this.pendingClick = 0;
      return;
    }
    const p = this.pointToGeo(e.point.x, e.point.y);
    if (!p) return;
    const height = this.getCameraState().height;
    clearTimeout(this.pendingClick);
    this.pendingClick = window.setTimeout(() => {
      this.pendingClick = 0;
      if (!this.destroyed) this.events.onGlobeClick?.(p, height);
    }, DOUBLE_TAP_MS);
  }

  private handleMove(e: MapMouseEvent) {
    if (this.cursorFrame) return;
    const { x, y } = e.point;
    this.cursorFrame = requestAnimationFrame(() => {
      this.cursorFrame = 0;
      if (!this.destroyed) this.events.onCursor?.(this.pointToGeo(x, y));
    });
  }

  private fov() {
    return (this.map.getVerticalFieldOfView() * Math.PI) / 180;
  }

  getCameraState(): CameraState {
    const map = this.map;
    const c = map.getCenter();
    const mpp = (EARTH_CIRCUMFERENCE * Math.cos((c.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    const distPx = map.getCanvas().clientHeight / 2 / Math.tan(this.fov() / 2);
    const ground = this.terrainHeightAt(c.lat, c.lng);
    const pitch = (map.getPitch() * Math.PI) / 180;
    return {
      height: distPx * mpp * Math.cos(pitch) + ground,
      headingDeg: map.getBearing(),
      pitchDeg: map.getPitch() - 90,
      center: { lat: c.lat, lon: c.lng, height: ground },
    };
  }

  terrainHeightAt(lat: number, lon: number) {
    if (!this.terrain) return 0;
    const h = this.map.queryTerrainElevation([lon, lat]);
    return h == null ? 0 : Math.max(h, 0);
  }

  /** 直接讀 zoom 12 的地形圖磚取得精確海拔（不受目前畫面載入程度影響） */
  async groundHeight(lat: number, lon: number): Promise<number> {
    const z = 12;
    const n = 2 ** z;
    const xf = ((lon + 180) / 360) * n;
    const latR = (lat * Math.PI) / 180;
    const yf = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
    const x = Math.floor(xf);
    const y = Math.floor(yf);
    const key = `${x}/${y}`;
    let tile = this.heightTiles.get(key);
    if (!tile) {
      tile = this.loadHeightTile(z, x, y);
      if (this.heightTiles.size > 30) this.heightTiles.delete(this.heightTiles.keys().next().value!);
      this.heightTiles.set(key, tile);
    }
    const px = await tile;
    if (!px) return this.terrainHeightAt(lat, lon);
    const i = (Math.min(255, Math.floor((yf - y) * 256)) * 256 + Math.min(255, Math.floor((xf - x) * 256))) * 4;
    return Math.max(px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768, 0);
  }

  private async loadHeightTile(z: number, x: number, y: number): Promise<Uint8ClampedArray | null> {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const url = URLS.terrarium.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
      const res = await cachedFetch(url, ctrl.signal);
      clearTimeout(t);
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const canvas = new OffscreenCanvas(256, 256);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      return ctx.getImageData(0, 0, 256, 256).data;
    } catch {
      return null;
    }
  }

  // ───────────────────────── 攝影機 ─────────────────────────

  private homeZoom(el: HTMLElement = this.map.getContainer()) {
    // 地球直徑（px）≈ 512 × 2^zoom / π，讓地球佔畫面短邊約 75%
    const d = Math.min(el.clientWidth || 800, el.clientHeight || 600) * 0.75;
    return Math.max(0, Math.log2((d * Math.PI) / 512));
  }

  /** 距離（公尺）換算成 zoom */
  private zoomForRange(lat: number, range: number) {
    const distPx = this.map.getCanvas().clientHeight / 2 / Math.tan(this.fov() / 2);
    const z = Math.log2((EARTH_CIRCUMFERENCE * Math.cos((lat * Math.PI) / 180) * distPx) / (512 * range));
    return Math.min(Math.max(z, 1), 17);
  }

  flyHome(duration = 2) {
    this.map.flyTo({
      center: [HOME_VIEW.lon, HOME_VIEW.lat],
      zoom: this.homeZoom(),
      pitch: 0,
      bearing: 0,
      duration: duration * 1000,
      essential: true,
    });
  }

  zoom(factor: number) {
    this.map.easeTo({ zoom: this.map.getZoom() + Math.log2(1 / factor), duration: 500 });
  }

  toggleTilt() {
    const tilted = this.map.getPitch() > 20;
    this.map.easeTo({ pitch: tilted ? 0 : 60, duration: 1000 });
  }

  resetNorth() {
    this.map.easeTo({ bearing: 0, duration: 800 });
  }

  async flyToResult(r: GeoResult) {
    if (r.bbox && r.kind !== 'coordinate') {
      const [w, s, e, n] = r.bbox;
      const cam = this.map.cameraForBounds(new LngLatBounds([w, s], [Math.min(e, w + 359), n]), { padding: 80 });
      if (cam?.zoom !== undefined) {
        const zoom = Math.min(cam.zoom, 15);
        this.map.flyTo({
          center: cam.center ?? [r.lon, r.lat],
          zoom,
          bearing: 0,
          // 不改傾斜：保留使用者搜尋前的 2D／3D 視角
          duration: 2500,
          essential: true,
        });
        return;
      }
    }
    await this.flyToPoint(r.lat, r.lon, r.kind === 'coordinate' ? 20_000 : 6_000);
  }

  /** pitchDeg 不給時保留目前的傾斜角度 */
  async flyToPoint(lat: number, lon: number, range = 3000, pitchDeg?: number) {
    this.map.flyTo({
      center: [lon, lat],
      zoom: this.zoomForRange(lat, range),
      ...(pitchDeg === undefined ? {} : { pitch: Math.min(Math.max(90 + pitchDeg, 0), 75) }),
      bearing: 0,
      duration: 2500,
      essential: true,
    });
  }

  setAutoRotate(on: boolean) {
    this.autoRotate = on;
    cancelAnimationFrame(this.rotateFrame);
    if (!on) return;
    this.lastRotate = performance.now();
    const tick = (t: number) => {
      if (!this.autoRotate || this.destroyed) return;
      const dt = Math.min((t - this.lastRotate) / 1000, 0.1);
      this.lastRotate = t;
      // 每秒約 6°，越近越慢
      const speed = 6 / 2 ** Math.max(0, this.map.getZoom() - 1.5);
      const c = this.map.getCenter();
      this.map.setCenter([c.lng + speed * dt, c.lat]);
      this.rotateFrame = requestAnimationFrame(tick);
    };
    this.rotateFrame = requestAnimationFrame(tick);
  }

  // ───────────────────────── 標記 ─────────────────────────

  showPickPoint(p: GeoPoint | null) {
    if (p) this.pickMarker.setLngLat([p.lon, p.lat]).addTo(this.map);
    else this.pickMarker.remove();
  }

  showMyLocation(lat: number, lon: number) {
    this.meMarker.setLngLat([lon, lat]).addTo(this.map);
  }

  private renderPin(el: HTMLElement, color: string, name: string, selected: boolean) {
    const s = selected ? 1.2 : 1;
    el.innerHTML = `<svg width="${30 * s}" height="${40 * s}" viewBox="0 0 30 40" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))">
      <path d="M15 1C7.3 1 1 7.3 1 15c0 10.5 14 24 14 24s14-13.5 14-24C29 7.3 22.7 1 15 1z" stroke="#fff" stroke-width="2"/>
      <circle cx="15" cy="15" r="5.5" fill="#fff"/></svg>`;
    // 顏色可能來自備份檔，用 setAttribute 設定，不放進 innerHTML
    el.querySelector('path')!.setAttribute('fill', color);
    const label = document.createElement('div');
    label.className = 'pin-label';
    label.textContent = name;
    el.appendChild(label);
  }

  syncMarkers(markers: Marker[], selectedId: string | null) {
    const seen = new Set<string>();
    for (const m of markers) {
      seen.add(m.id);
      const selected = m.id === selectedId;
      let v = this.markerViews.get(m.id);
      if (!v) {
        const el = document.createElement('div');
        el.className = 'pin';
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.suppressClickUntil = performance.now() + 400;
          this.events.onMarkerClick?.(m.id);
        });
        this.renderPin(el, m.color, m.name, selected);
        const marker = new MlMarker({ element: el, anchor: 'bottom' }).setLngLat([m.lon, m.lat]).addTo(this.map);
        v = { marker, el, color: m.color, name: m.name, selected };
        this.markerViews.set(m.id, v);
      } else {
        v.marker.setLngLat([m.lon, m.lat]);
        if (v.color !== m.color || v.name !== m.name || v.selected !== selected) {
          this.renderPin(v.el, m.color, m.name, selected);
          Object.assign(v, { color: m.color, name: m.name, selected });
        }
      }
      v.el.style.zIndex = selected ? '2' : '1';
    }
    for (const [id, v] of this.markerViews) {
      if (!seen.has(id)) {
        v.marker.remove();
        this.markerViews.delete(id);
      }
    }
  }

  destroy() {
    this.destroyed = true;
    this.attribObserver?.disconnect();
    clearTimeout(this.pendingClick);
    clearTimeout(this.nightTimer);
    cancelAnimationFrame(this.rotateFrame);
    cancelAnimationFrame(this.cursorFrame);
    this.flights.destroy();
    this.map.remove();
  }
}
