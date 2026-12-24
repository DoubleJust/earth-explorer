/**
 * 飛行路線在地圖上的一切：3D 弧線圖層、地面投影虛線、機場點與標籤、點擊判斷、
 * 以及「逐段繪製＋飛機沿線飛行＋攝影機跟隨」的播放器。
 */
import { LngLatBounds, type LayerSpecification, type Map as MlMap, type SourceSpecification } from 'maplibre-gl';
import type { Airport } from './airports';
import { shortCity } from './airports';
import { FlightArcLayer } from './flightLayer';
import { greatCircle, sampleCount } from './flightGeo';

/** 地圖上的一段航線（自訂航線，或某趟旅行的其中一段） */
export interface FlightSegment {
  id: string;
  from: Airport;
  to: Airport;
  color: string;
  km: number;
}

export type PlayStatus = 'idle' | 'playing' | 'paused' | 'done';
export interface PlayState {
  status: PlayStatus;
  /** 目前播放第幾段（從 0 起算）與總段數 */
  index: number;
  total: number;
  currentId: string | null;
}

const ARC_BEFORE = 'flight-airports-glow';
const TRACKS = 'flight-tracks';
const AIRPORTS = 'flight-airports';

/** 攝影機移到這一段要多久，之後才開始畫線（毫秒） */
const CAMERA_MS = 1600;
/** 停在終點多久再換下一段 */
const HOLD_MS = 500;
/** 繪製時間：依距離，1.8～6 秒 */
const drawMs = (km: number) => Math.min(6000, Math.max(1800, 900 + km * 0.45));
/** 前後放慢、中間加速，飛機起降比較自然 */
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export class FlightManager {
  readonly arcs = new FlightArcLayer();
  private segments: FlightSegment[] = [];
  private selectedId: string | null = null;
  private onState: (s: PlayState) => void = () => {};

  // 播放器狀態
  private queue: string[] = [];
  private idx = 0;
  private phase: 'camera' | 'draw' | 'hold' = 'camera';
  private phaseStart = 0;
  private pausedAt = 0;
  private status: PlayStatus = 'idle';
  private frame = 0;
  /** 鏡頭跟著飛機：畫線時把地圖中心平滑地移到飛機正下方，並稍微拉近 */
  private follow = true;
  private followPaused = false;
  private followZoom: number | null = null;
  private lastStep = 0;
  private paths = new Map<string, { lon: number; lat: number }[]>();

  constructor(private map: MlMap) {
    // 使用者自己拖曳／縮放時，這一段就不再搶鏡頭
    const stopFollow = (e: { originalEvent?: Event }) => {
      if (e.originalEvent && this.status === 'playing') this.followPaused = true;
    };
    map.on('dragstart', stopFollow);
    map.on('zoomstart', stopFollow);
    map.on('rotatestart', stopFollow);
    map.on('pitchstart', stopFollow);
  }

  setFollow(on: boolean) {
    this.follow = on;
  }

  setStateListener(fn: (s: PlayState) => void) {
    this.onState = fn;
  }

  // ───────────────────────── 資料 ─────────────────────────

  setSegments(segs: FlightSegment[]) {
    this.segments = segs;
    this.paths.clear(); // 同一段的機場可能改了，鏡頭要跟新的路線
    this.arcs.setArcs(segs.map((s) => ({ id: s.id, from: s.from, to: s.to, color: s.color, km: s.km })));
    this.ensureLayer();
    (this.map.getSource(TRACKS) as { setData?: (d: unknown) => void } | undefined)?.setData?.(this.tracksData());
    (this.map.getSource(AIRPORTS) as { setData?: (d: unknown) => void } | undefined)?.setData?.(this.airportsData());
    if (this.selectedId && !segs.some((s) => s.id === this.selectedId)) this.select(null);
    // 正在播放的航線被刪掉或隱藏：從佇列移除
    if (this.status !== 'idle' && this.status !== 'done') {
      const cur = this.queue[this.idx];
      this.queue = this.queue.filter((id) => segs.some((s) => s.id === id));
      if (!this.queue.length) this.stop();
      else if (cur && !this.queue.includes(cur)) {
        this.idx = Math.min(this.idx, this.queue.length - 1);
        this.startSegment(performance.now());
      } else this.idx = Math.max(0, this.queue.indexOf(cur));
    }
  }

  select(id: string | null) {
    this.selectedId = id;
    this.arcs.setSelected(id);
    if (this.map.getLayer(TRACKS)) this.map.setPaintProperty(TRACKS, 'line-opacity', this.trackOpacity());
  }

  private trackOpacity(): never {
    return (this.selectedId ? ['case', ['==', ['get', 'id'], this.selectedId], 0.85, 0.3] : 0.45) as never;
  }

  private tracksData() {
    return {
      type: 'FeatureCollection' as const,
      features: this.segments.map((s) => ({
        type: 'Feature' as const,
        properties: { id: s.id, color: s.color },
        geometry: {
          type: 'LineString' as const,
          coordinates: greatCircle(s.from, s.to, sampleCount(s.km)).map((p) => [p.lon, p.lat]),
        },
      })),
    };
  }

  private airportsData() {
    const seen = new Map<string, { a: Airport; color: string; segId: string }>();
    for (const s of this.segments) {
      for (const a of [s.from, s.to]) if (!seen.has(a.iata)) seen.set(a.iata, { a, color: s.color, segId: s.id });
    }
    return {
      type: 'FeatureCollection' as const,
      features: [...seen.values()].map(({ a, color, segId }) => ({
        type: 'Feature' as const,
        properties: { code: a.iata, label: `${a.iata}\n${shortCity(a)}`, color, segId },
        geometry: { type: 'Point' as const, coordinates: [a.lon, a.lat] },
      })),
    };
  }

  /** 換底圖時一起放進新樣式（MapLibre 換樣式會清掉舊圖層） */
  styleParts(textFont: unknown): { sources: Record<string, SourceSpecification>; layers: LayerSpecification[] } {
    return {
      sources: {
        [TRACKS]: { type: 'geojson', data: this.tracksData() },
        [AIRPORTS]: { type: 'geojson', data: this.airportsData() },
      },
      layers: [
        {
          id: TRACKS,
          type: 'line',
          source: TRACKS,
          layout: { 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 1.3,
            'line-dasharray': [2, 2],
            'line-opacity': this.trackOpacity(),
          },
        },
        {
          id: ARC_BEFORE,
          type: 'circle',
          source: AIRPORTS,
          paint: { 'circle-radius': 11, 'circle-color': ['get', 'color'], 'circle-opacity': 0.35, 'circle-blur': 0.9 },
        },
        {
          id: AIRPORTS,
          type: 'circle',
          source: AIRPORTS,
          paint: {
            'circle-radius': 4.5,
            'circle-color': '#ffffff',
            'circle-stroke-color': ['get', 'color'],
            'circle-stroke-width': 2.5,
          },
        },
        {
          id: 'flight-airport-labels',
          type: 'symbol',
          source: AIRPORTS,
          layout: {
            'text-field': ['get', 'label'],
            'text-font': (textFont ?? ['Noto Sans Regular']) as never,
            'text-size': 12,
            'text-offset': [0, 0.9],
            'text-anchor': 'top',
            'text-line-height': 1.15,
          },
          paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(2,6,23,0.85)', 'text-halo-width': 1.5 },
        },
      ],
    };
  }

  /** 樣式載入完成後把 3D 弧線圖層插在機場點底下（自訂圖層不能寫在樣式 JSON 裡） */
  ensureLayer() {
    // isStyleLoaded() 要等所有圖磚載完才會是 true，這裡只要樣式本身解析好（圖層存在）就可以加
    try {
      if (this.map.getLayer(this.arcs.id) || !this.map.getLayer(ARC_BEFORE)) return;
      this.map.addLayer(this.arcs, ARC_BEFORE);
    } catch {
      /* 樣式還在切換中，下一次 styledata 再加 */
    }
  }

  /** 點擊：先看弧線（螢幕上 14 px 內），再看機場點 */
  pick(x: number, y: number, touch: boolean): string | null {
    if (!this.segments.length) return null;
    const arc = this.arcs.pick(x, y, touch ? 18 : 12);
    if (arc) return arc;
    if (!this.map.getLayer(AIRPORTS)) return null;
    const r = touch ? 14 : 8;
    const f = this.map.queryRenderedFeatures(
      [
        [x - r, y - r],
        [x + r, y + r],
      ],
      { layers: [AIRPORTS] },
    )[0];
    return (f?.properties?.segId as string | undefined) ?? null;
  }

  // ───────────────────────── 攝影機 ─────────────────────────

  /** 面板蓋住的區域（CSS 變數由面板設定），攝影機取景時要避開 */
  private padding() {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;
    const mobile = window.innerWidth < 640;
    return {
      top: mobile ? 130 : 90,
      bottom: (mobile ? v('--flight-h') : 0) + 70,
      left: (mobile ? 0 : v('--flight-w')) + 50,
      right: mobile ? 60 : 90,
    };
  }

  /** 攝影機平滑移到能看到整段航線（含弧線高度）的位置，並稍微傾斜呈現立體感 */
  flyToSegment(id: string, duration = CAMERA_MS, startAtOrigin = false) {
    const s = this.segments.find((x) => x.id === id);
    if (!s) return;
    const pts = greatCircle(s.from, s.to, 24);
    const b = new LngLatBounds([pts[0].lon, pts[0].lat], [pts[0].lon, pts[0].lat]);
    for (const p of pts) b.extend([p.lon, p.lat]);
    const cam = this.map.cameraForBounds(b, { padding: this.padding(), maxZoom: 7 });
    if (!cam) return;
    // 弧線離地最高 1,600 km：越長的航線多拉遠一點
    const zoom = Math.max(0.6, (cam.zoom ?? 2) - (s.km > 3000 ? 0.45 : 0.25));
    const pitch = s.km > 6000 ? 20 : 35;
    if (startAtOrigin) {
      // 鏡頭跟隨模式：先停在出發機場、拉近一點，畫線時再跟著飛機走
      const z = zoom + (s.km > 1500 ? 0.7 : 0.3);
      this.followZoom = z;
      this.map.flyTo({ center: [s.from.lon, s.from.lat], zoom: z, pitch, bearing: 0, duration, essential: true });
      return;
    }
    this.map.flyTo({ center: cam.center, zoom, pitch, bearing: 0, duration, essential: true });
  }

  /** 攝影機取景到多段航線全部看得到 */
  private fitAll(ids: string[]) {
    let b: LngLatBounds | null = null;
    for (const id of ids) {
      const s = this.segments.find((x) => x.id === id);
      if (!s) continue;
      for (const p of greatCircle(s.from, s.to, 16)) {
        if (!b) b = new LngLatBounds([p.lon, p.lat], [p.lon, p.lat]);
        else b.extend([p.lon, p.lat]);
      }
    }
    const cam = b && this.map.cameraForBounds(b, { padding: this.padding(), maxZoom: 6 });
    if (cam) this.map.flyTo({ center: cam.center, zoom: Math.max(0.6, (cam.zoom ?? 2) - 0.4), pitch: 20, bearing: 0, duration: 2000, essential: true });
  }

  // ───────────────────────── 播放器 ─────────────────────────

  private emit() {
    this.onState({
      status: this.status,
      index: this.idx,
      total: this.queue.length,
      currentId: this.status === 'idle' ? null : (this.queue[this.idx] ?? null),
    });
  }

  /** 依序播放這些航線：每段先移動攝影機，再逐步畫線、飛機沿線飛 */
  play(ids: string[]) {
    const queue = ids.filter((id) => this.segments.some((s) => s.id === id));
    if (!queue.length) return;
    cancelAnimationFrame(this.frame);
    this.queue = queue;
    this.idx = 0;
    for (const id of queue) this.arcs.setProgress(id, 0);
    this.status = 'playing';
    this.startSegment(performance.now());
    this.loop();
  }

  pause() {
    if (this.status !== 'playing') return;
    this.status = 'paused';
    this.pausedAt = performance.now();
    cancelAnimationFrame(this.frame);
    this.emit();
  }

  resume() {
    if (this.status !== 'paused') return;
    const now = performance.now();
    this.status = 'playing';
    if (this.phase === 'camera') this.startSegment(now); // 暫停時使用者可能移動了地圖，重新取景
    else this.phaseStart += now - this.pausedAt;
    this.loop();
  }

  /** 停止並把所有航線畫完整 */
  stop() {
    cancelAnimationFrame(this.frame);
    this.arcs.resetProgress();
    this.arcs.setPlane(null);
    this.queue = [];
    this.idx = 0;
    this.status = 'idle';
    this.emit();
  }

  private startSegment(now: number) {
    const id = this.queue[this.idx];
    this.followPaused = false;
    this.followZoom = null;
    this.phase = 'camera';
    this.phaseStart = now;
    this.arcs.setPlane(null);
    if (id) this.flyToSegment(id, CAMERA_MS, this.follow);
    this.emit();
  }

  private loop() {
    const tick = (now: number) => {
      if (this.status !== 'playing') return;
      this.step(now);
      this.map.triggerRepaint();
      if (this.status === 'playing') this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private step(now: number) {
    const id = this.queue[this.idx];
    const seg = this.segments.find((s) => s.id === id);
    if (!seg) {
      this.next(now);
      return;
    }
    const dt = now - this.phaseStart;
    if (this.phase === 'camera') {
      if (dt >= CAMERA_MS) {
        this.phase = 'draw';
        this.phaseStart = now;
        this.lastStep = now;
      }
    } else if (this.phase === 'draw') {
      const t = Math.min(1, dt / drawMs(seg.km));
      const e = ease(t);
      this.arcs.setProgress(id, e);
      this.arcs.setPlane({ id, t: e });
      this.followPlane(seg, e, now);
      if (t >= 1) {
        this.phase = 'hold';
        this.phaseStart = now;
      }
    } else if (dt >= HOLD_MS) {
      this.next(now);
    }
  }

  /** 地圖中心往飛機正下方的位置靠近（每秒約 3 倍距離的指數平滑，不會一格一格跳） */
  private followPlane(seg: FlightSegment, t: number, now: number) {
    const dt = Math.min(0.1, (now - (this.lastStep || now)) / 1000);
    this.lastStep = now;
    if (!this.follow || this.followPaused || dt <= 0) return;
    let path = this.paths.get(seg.id);
    if (!path) {
      path = greatCircle(seg.from, seg.to, 128);
      this.paths.set(seg.id, path);
    }
    const f = t * (path.length - 1);
    const i = Math.min(Math.floor(f), path.length - 2);
    const k = f - i;
    const lat = path[i].lat + (path[i + 1].lat - path[i].lat) * k;
    const lon = path[i].lon + (path[i + 1].lon - path[i].lon) * k;
    const c = this.map.getCenter();
    let dLon = lon - c.lng;
    dLon = ((((dLon + 180) % 360) + 360) % 360) - 180;
    const a = 1 - Math.exp(-dt * 3);
    // 長程航線拉近一點，讓飛機比較明顯（仍看得到前後一段航線）
    if (this.followZoom === null) this.followZoom = this.map.getZoom() + (seg.km > 1500 ? 0.7 : 0.3);
    const z = this.map.getZoom();
    this.map.jumpTo({
      center: [c.lng + dLon * a, c.lat + (lat - c.lat) * a],
      zoom: z + (this.followZoom - z) * a,
    });
  }

  private next(now: number) {
    if (this.idx >= this.queue.length - 1) {
      this.arcs.setPlane(null);
      this.status = 'done';
      // 鏡頭跟隨時最後停在某個機場附近：播完拉遠，看到這次播放的全部航線
      if (this.follow && this.queue.length > 1) this.fitAll(this.queue);
      this.emit();
      return;
    }
    this.idx++;
    this.startSegment(now);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
  }
}
