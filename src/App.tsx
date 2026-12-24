import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ControlPanel } from './components/ControlPanel';
import { GesturePanel } from './components/GesturePanel';
import { GlobeView } from './components/GlobeView';
import { MarkerCard, PlaceCard, PlaceStrip, type PlaceInfo } from './components/InfoCard';
import { DayNightToggle, NightPanel } from './components/NightMode';
import { FlightPanel } from './components/FlightPanel';
import { PlaybackPill } from './components/PlaybackPill';
import { LoadingScreen } from './components/LoadingScreen';
import { SearchBar } from './components/SearchBar';
import { StatusBar } from './components/StatusBar';
import { Toasts } from './components/Toasts';
import { useFlights } from './hooks/useFlights';
import { useMarkers } from './hooks/useMarkers';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useToasts } from './hooks/useToasts';
import { MARKER_COLORS } from './lib/config';
import type { CameraState, EarthEngine, EngineEvents, GeoPoint } from './lib/engine';
import { isAbort, reverseGeocode, zoomForHeight, type GeoResult } from './lib/geocode';
import { defaultBaseLayer, layerHasOwnLabels, type BaseLayerId } from './lib/layerDefs';
import { loadAirports, type Airport } from './lib/airports';
import { loadAirlines, type AirlineDb } from './lib/airlines';
import type { PlayState } from './lib/flightManager';
import { buildSegments, findSegment } from './lib/flightSegments';

type Selection = { kind: 'place'; info: PlaceInfo } | { kind: 'marker'; id: string } | null;

const FIRST_LOAD_TIMEOUT_MS = 15_000;
const samePoint = (a: GeoPoint, b: GeoPoint) => a.lat === b.lat && a.lon === b.lon;

export default function App() {
  const [engine, setEngine] = useState<EarthEngine | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(0);
  const [cursor, setCursor] = useState<GeoPoint | null>(null);
  const [camera, setCamera] = useState<CameraState | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [baseLayer, setBaseLayer] = useState<BaseLayerId>(defaultBaseLayer);
  const [labels, setLabels] = useState(true);
  const [terrain, setTerrain] = useState(true);
  const [night, setNight] = useState(false);
  const [addMode, setAddMode] = useState(false);
  const [markerColor, setMarkerColor] = useState<string>(MARKER_COLORS[0].hex);
  // 飛行路線
  const flights = useFlights();
  const [flightsOpen, setFlightsOpen] = useState(false);
  const [gestures, setGestures] = useState(false);
  const [airports, setAirports] = useState<Map<string, Airport> | null>(null);
  const [airportsError, setAirportsError] = useState(false);
  const [airlines, setAirlines] = useState<AirlineDb | null>(null);
  const [flightSel, setFlightSel] = useState<string | null>(null);
  const [playState, setPlayState] = useState<PlayState>({ status: 'idle', index: 0, total: 0, currentId: null });

  const online = useOnlineStatus();
  const { toasts, push, dismiss } = useToasts();
  const { markers, add, update, remove, importMarkers, recovered: markersRecovered } = useMarkers();
  // 手機寬度（< 640 px）：面板互相讓位
  const [phone, setPhone] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  // 給地圖事件回呼讀取最新狀態，避免事件物件一直重建
  const state = useRef({ addMode, markerColor, markers, online });
  state.current = { addMode, markerColor, markers, online };
  const reverseAbort = useRef<AbortController | null>(null);
  const engineRef = useRef<EarthEngine | null>(null);
  engineRef.current = engine;

  /** 反查地名；結果回填到 apply（若使用者已點別處則丟棄） */
  const lookup = useCallback((p: GeoPoint, cameraHeight: number, apply: (r: Awaited<ReturnType<typeof reverseGeocode>> | Error) => void) => {
    reverseAbort.current?.abort();
    if (!state.current.online) {
      apply(new Error('離線中，無法查詢地名'));
      return;
    }
    const ctrl = new AbortController();
    reverseAbort.current = ctrl;
    reverseGeocode(p.lat, p.lon, zoomForHeight(cameraHeight), ctrl.signal)
      .then((r) => apply(r))
      .catch((e: unknown) => {
        if (!isAbort(e)) apply(new Error('地名服務暫時無法使用'));
      });
  }, []);

  const handleGlobeClick = useCallback(
    (p: GeoPoint, cameraHeight: number) => {
      const s = state.current;
      if (s.addMode) {
        const defaultName = `標記 ${s.markers.length + 1}`;
        const m = add({ name: defaultName, lat: p.lat, lon: p.lon, height: p.height, color: s.markerColor });
        void engineRef.current?.groundHeight(p.lat, p.lon).then((height) => update(m.id, { height }));
        setSelection({ kind: 'marker', id: m.id });
        // 放好一個就結束，免得接著點地球又多出一個
        setAddMode(false);
        lookup(p, Math.min(cameraHeight, 50_000), (r) => {
          if (r && !(r instanceof Error) && r.name) {
            // 只在使用者還沒自己改名時套用地名
            const current = state.current.markers.find((x) => x.id === m.id);
            if (!current || current.name === defaultName) update(m.id, { name: r.name });
          }
        });
        return;
      }
      setSelection({ kind: 'place', info: { point: p, loading: true } });
      lookup(p, cameraHeight, (r) => {
        setSelection((cur) => {
          if (cur?.kind !== 'place' || !samePoint(cur.info.point, p)) return cur;
          const point = cur.info.point;
          if (r instanceof Error) return { kind: 'place', info: { point, loading: false, error: r.message } };
          if (!r) return { kind: 'place', info: { point, loading: false, name: point.height <= 1 ? '海洋' : '未命名區域' } };
          return { kind: 'place', info: { point, loading: false, ...r } };
        });
      });
      // 點擊時的高度來自目前畫面的網格，遠距離時很粗；背景取精確高程後回填
      void engineRef.current?.groundHeight(p.lat, p.lon).then((height) =>
        setSelection((cur) =>
          cur?.kind === 'place' && samePoint(cur.info.point, p)
            ? { kind: 'place', info: { ...cur.info, point: { ...cur.info.point, height } } }
            : cur,
        ),
      );
    },
    [add, update, lookup],
  );

  const events = useMemo<EngineEvents>(
    () => ({
      onGlobeClick: handleGlobeClick,
      onMarkerClick: (id) => setSelection({ kind: 'marker', id }),
      onRouteClick: (id) => {
        setSelection(null);
        setFlightsOpen(true);
        setFlightSel(id);
        engineRef.current?.flights.flyToSegment(id);
      },
      onCursor: setCursor,
      onCamera: setCamera,
      onLoadProgress: setPending,
      onFirstLoad: () => setLoading(false),
      onUserInteract: () => setAutoRotate(false),
      onError: (msg) => push(msg, 'error'),
    }),
    [handleGlobeClick, push],
  );

  // ── 引擎就緒：套用圖層與地形
  useEffect(() => {
    if (!engine) return;
    engine.setBaseLayer(baseLayer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, baseLayer]);
  useEffect(() => {
    engine?.setNightMode(night);
  }, [engine, night]);
  useEffect(() => {
    document.documentElement.classList.toggle('night-ui', night);
  }, [night]);
  // 航線／標記寫入瀏覽器失敗：提示一次（30 秒內不重複）
  useEffect(() => {
    let last = 0;
    const on = () => {
      if (Date.now() - last < 30_000) return;
      last = Date.now();
      push('無法儲存到這台裝置（可能是空間不足或私密瀏覽），重新整理後資料可能會不見，請先到飛行路線 → My Travel Routes 按「備份」', 'error');
    };
    window.addEventListener('earth-explorer:storage-error', on);
    return () => window.removeEventListener('earth-explorer:storage-error', on);
  }, [push]);
  // 開啟時有資料讀不出來：原始內容已另外保留，提醒使用者
  const recovered = flights.recovered || markersRecovered;
  useEffect(() => {
    if (recovered) push('有部分航線或標記讀不出來，已略過；原始內容另外保留在這台裝置，按「備份」會一起存進檔案', 'error');
  }, [recovered, push]);
  // Esc 關閉地點／標記資訊卡（正在輸入文字時不攔截）
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [role=dialog]')) return;
      setSelection((s) => (s ? null : s));
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);
  // 街道類底圖自帶地名，避免與標籤層重複（夜景模式用衛星影像，地名可開關）
  const labelsAllowed = night || !layerHasOwnLabels(baseLayer);
  useEffect(() => {
    engine?.setLabels(labels && labelsAllowed);
  }, [engine, labels, labelsAllowed]);
  useEffect(() => {
    void engine?.setTerrain(terrain);
  }, [engine, terrain]);
  useEffect(() => {
    engine?.setAutoRotate(autoRotate);
  }, [engine, autoRotate]);

  // ── 飛行路線：有存航線或打開面板時才下載機場資料
  const hasFlights = flights.routes.length > 0 || flights.trips.length > 0;
  useEffect(() => {
    if (airports || (!flightsOpen && !hasFlights)) return;
    let alive = true;
    setAirportsError(false);
    loadAirports().then(
      (db) => alive && setAirports(db),
      () => alive && setAirportsError(true),
    );
    // 航空公司名稱：找不到也不影響航線顯示
    loadAirlines().then(
      (db) => alive && setAirlines(db),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [airports, flightsOpen, hasFlights]);
  const segments = useMemo(() => buildSegments(flights.routes, flights.trips, airports), [flights.routes, flights.trips, airports]);
  useEffect(() => {
    engine?.flights.setSegments(segments);
  }, [engine, segments]);
  useEffect(() => {
    engine?.flights.select(flightSel);
  }, [engine, flightSel]);
  useEffect(() => {
    engine?.flights.setStateListener(setPlayState);
  }, [engine]);
  const selectedSegment = useMemo(
    () => (flightSel ? findSegment(flightSel, flights.routes, flights.trips, airports) : null),
    [flightSel, flights.routes, flights.trips, airports],
  );
  // 選取的航線被刪除：回到清單
  useEffect(() => {
    if (flightSel && airports && !selectedSegment) setFlightSel(null);
  }, [flightSel, airports, selectedSegment]);

  // 首次載入逾時：仍讓使用者進入，並提示網路狀況
  useEffect(() => {
    if (!engine || !loading) return;
    const t = setTimeout(() => {
      setLoading(false);
      push(online ? '部分地圖資料載入較慢，會在背景繼續載入' : '目前離線，地圖資料無法載入', 'error');
    }, FIRST_LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [engine, loading, online, push]);

  // 網路狀態變化
  const prevOnline = useRef<boolean | null>(null);
  useEffect(() => {
    const prev = prevOnline.current;
    prevOnline.current = online;
    if (prev === online) return;
    if (prev === null) {
      if (!online) push('目前離線：已載入的區域仍可瀏覽，搜尋與新圖資暫停', 'error');
      return;
    }
    push(online ? '網路已恢復' : '網路中斷：已載入的區域仍可瀏覽', online ? 'success' : 'error');
    if (online) engineRef.current?.refresh();
  }, [online, push]);

  // 標記與點選點同步到 3D 場景
  const selectedMarkerId = selection?.kind === 'marker' ? selection.id : null;
  useEffect(() => {
    engine?.syncMarkers(markers, selectedMarkerId);
  }, [engine, markers, selectedMarkerId]);
  useEffect(() => {
    engine?.showPickPoint(selection?.kind === 'place' ? selection.info.point : null);
  }, [engine, selection]);
  useEffect(() => {
    if (selection?.kind === 'marker' && !markers.some((m) => m.id === selection.id)) setSelection(null);
  }, [markers, selection]);

  // 全螢幕
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const closeGestures = useCallback(() => setGestures(false), []);

  const toggleFullscreen = useCallback(() => {
    // 不支援全螢幕的瀏覽器（iPhone）不會顯示這個按鈕
    if (document.fullscreenElement) void document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => push('無法進入全螢幕', 'error'));
  }, [push]);

  const locate = useCallback(() => {
    if (!engine) return;
    if (!('geolocation' in navigator)) {
      push('此瀏覽器不支援定位', 'error');
      return;
    }
    push('正在取得你的位置…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setAutoRotate(false);
        engine.showMyLocation(latitude, longitude);
        engine.flyToPoint(latitude, longitude, 4000);
      },
      (err) =>
        push(err.code === err.PERMISSION_DENIED ? '定位權限被拒絕，請在瀏覽器設定中允許' : '無法取得位置', 'error'),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, [engine, push]);

  const copy = useCallback(
    (text: string) => {
      navigator.clipboard?.writeText(text).then(
        () => push('已複製座標', 'success'),
        () => push('無法存取剪貼簿', 'error'),
      );
    },
    [push],
  );

  const onSearchSelect = useCallback(
    (r: GeoResult) => {
      if (!engine) return;
      setAutoRotate(false);
      void engine.flyToResult(r);
      const point = { lat: r.lat, lon: r.lon, height: engine.terrainHeightAt(r.lat, r.lon) };
      setSelection({ kind: 'place', info: { point, loading: false, name: r.name, detail: r.detail } });
      // 精確高程稍後回填（點位物件換新，以免與反查結果混淆）
      void engine.groundHeight(r.lat, r.lon).then((height) =>
        setSelection((cur) =>
          cur?.kind === 'place' && samePoint(cur.info.point, point)
            ? { kind: 'place', info: { ...cur.info, point: { ...point, height } } }
            : cur,
        ),
      );
    },
    [engine],
  );

  const selectedMarker = selectedMarkerId ? markers.find((m) => m.id === selectedMarkerId) : undefined;

  // 飛行路線面板開著時，點地圖的地點資訊顯示在面板頂端（面板不收起）；按「詳細」才開完整地點卡
  const [placeFull, setPlaceFull] = useState(false);
  const placeKey = selection?.kind === 'place' ? `${selection.info.point.lat},${selection.info.point.lon}` : '';
  useEffect(() => setPlaceFull(false), [placeKey]);
  const placeInPanel = flightsOpen && selection?.kind === 'place' && !placeFull;
  const flightPanelHidden = selection !== null && !placeInPanel;
  const addMarkerFromPlace = (info: PlaceInfo) => {
    const m = add({
      name: info.name || `標記 ${markers.length + 1}`,
      lat: info.point.lat,
      lon: info.point.lon,
      height: info.point.height,
      color: markerColor,
    });
    setSelection({ kind: 'marker', id: m.id });
    push('已新增標記', 'success');
  };

  return (
    <div className="relative h-full w-full select-none">
      <GlobeView events={events} onReady={setEngine} onFatal={setFatal} />

      {engine && !fatal && (
        <>
          <SearchBar onSelect={onSearchSelect} online={online} />

          <ControlPanel
            heading={camera?.headingDeg ?? 0}
            pitch={camera?.pitchDeg ?? -90}
            autoRotate={autoRotate}
            fullscreen={fullscreen}
            baseLayer={baseLayer}
            labels={labels}
            labelsAllowed={labelsAllowed}
            night={night}
            terrain={terrain}
            addMode={addMode}
            markerColor={markerColor}
            onZoomIn={() => engine.zoom(0.45)}
            onZoomOut={() => engine.zoom(2.2)}
            onHome={() => {
              setSelection(null);
              engine.flyHome();
            }}
            onLocate={locate}
            onResetNorth={() => engine.resetNorth()}
            onToggleTilt={() => engine.toggleTilt()}
            onAutoRotate={setAutoRotate}
            onFullscreen={toggleFullscreen}
            onBaseLayer={setBaseLayer}
            onLabels={setLabels}
            onTerrain={setTerrain}
            onAddMode={(v) => {
              setAddMode(v);
              if (v) setSelection(null);
              // 提示只用畫面上的提示條，不另外跳訊息（以前同一句話會出現三次）
            }}
            onMarkerColor={setMarkerColor}
            compact={phone && flightsOpen}
            cardOpen={selection !== null}
            flightsOpen={flightsOpen}
            gestures={gestures}
            onGestures={(v) => {
              setGestures(v);
              if (v) setAutoRotate(false);
            }}
            onFlights={(v) => {
              setFlightsOpen(v);
              if (v) {
                setSelection(null);
                setAddMode(false);
                setAutoRotate(false);
              }
            }}
          />

          {flightsOpen && (
            <FlightPanel
              engine={engine}
              flights={flights}
              airports={airports}
              airportsError={airportsError}
              airlines={airlines}
              segments={segments}
              selected={selectedSegment}
              onSelect={(id) => {
                setFlightSel(id);
                if (id) engine.flights.flyToSegment(id);
              }}
              play={playState}
              // 地點／標記資訊卡跟面板在同一個位置：資訊卡開著時先把面板藏起來
              hidden={flightPanelHidden}
              placeStrip={
                placeInPanel && selection?.kind === 'place' ? (
                  <PlaceStrip
                    info={selection.info}
                    onClose={() => setSelection(null)}
                    onAddMarker={() => addMarkerFromPlace(selection.info)}
                    onExpand={() => setPlaceFull(true)}
                  />
                ) : undefined
              }
              notify={push}
              markers={markers}
              importMarkers={importMarkers}
              onClose={() => {
                setFlightsOpen(false);
                setFlightSel(null);
              }}
            />
          )}

          {selection?.kind === 'place' && !placeInPanel && (
            <PlaceCard
              info={selection.info}
              onClose={() => setSelection(null)}
              onCopy={copy}
              onFly={() => engine.flyToPoint(selection.info.point.lat, selection.info.point.lon, 2500, -45)}
              onAddMarker={() => addMarkerFromPlace(selection.info)}
            />
          )}

          {selectedMarker && (
            <MarkerCard
              key={selectedMarker.id}
              marker={selectedMarker}
              onClose={() => setSelection(null)}
              onUpdate={(patch) => update(selectedMarker.id, patch)}
              onDelete={() => {
                remove(selectedMarker.id);
                setSelection(null);
              }}
              onFly={() => engine.flyToPoint(selectedMarker.lat, selectedMarker.lon, 2500, -45)}
              onCopy={copy}
            />
          )}

          <StatusBar cursor={cursor} camera={camera} online={online} loadingTiles={pending} />

          <DayNightToggle night={night} onChange={setNight} />
          {gestures && (
            <GesturePanel engine={engine} segments={segments} play={playState} onClose={closeGestures} compact={phone && flightsOpen} />
          )}
          {/* 手機上時間面板預設收成一行（展開會擋住大半個地球），按 ⌃ 展開 */}
          {night && <NightPanel engine={engine} compact={phone} locked={phone && flightsOpen} />}
          {(playState.status === 'playing' || playState.status === 'paused') && !addMode && (!flightsOpen || flightPanelHidden) && !(phone && selection) && (
            <PlaybackPill play={playState} flights={engine.flights} />
          )}

          {addMode && (
            <div className="pointer-events-none absolute max-sm:hidden bottom-[calc(var(--attrib-h,1.5rem)+var(--status-h,2.5rem)+var(--night-h,0px)+1rem)] left-1/2 z-20 -translate-x-1/2 rounded-full bg-cyan-400 px-4 py-1.5 text-xs font-semibold text-slate-900 shadow-lg sm:bottom-20">
              點擊地球放置標記
            </div>
          )}

        </>
      )}

      <Toasts toasts={toasts} onDismiss={dismiss} />
      <LoadingScreen visible={loading} pending={pending} error={fatal} />
    </div>
  );
}
