import {
  Globe2,
  Hand,
  Home,
  Layers,
  LocateFixed,
  Maximize,
  MapPinPlus,
  Minimize,
  Minus,
  Mountain,
  Plane,
  Plus,
  RotateCw,
  Tags,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { storageStatus } from '../lib/storageInfo';
import { MARKER_COLORS } from '../lib/config';
import { availableBaseLayers, type BaseLayerId } from '../lib/layerDefs';

interface Props {
  heading: number;
  pitch: number;
  autoRotate: boolean;
  fullscreen: boolean;
  baseLayer: BaseLayerId;
  labels: boolean;
  labelsAllowed: boolean;
  /** 夜景模式中白天側固定用衛星影像 */
  night?: boolean;
  terrain: boolean;
  addMode: boolean;
  markerColor: string;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onHome: () => void;
  onLocate: () => void;
  onResetNorth: () => void;
  onToggleTilt: () => void;
  onAutoRotate: (v: boolean) => void;
  onFullscreen: () => void;
  onBaseLayer: (id: BaseLayerId) => void;
  onLabels: (v: boolean) => void;
  onTerrain: (v: boolean) => void;
  onAddMode: (v: boolean) => void;
  onMarkerColor: (hex: string) => void;
  flightsOpen: boolean;
  gestures: boolean;
  onGestures: (on: boolean) => void;
  onFlights: (open: boolean) => void;
  /** 手機上開著飛行路線面板：工具列只留指北針與最後一組，讓面板有空間 */
  compact?: boolean;
  /** 地點／標記資訊卡開著：收起標記顏色選單，避免疊在卡片上 */
  cardOpen?: boolean;
}

function Btn({
  label,
  onClick,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button className="ctrl-btn" onClick={onClick} title={label} aria-label={label} aria-pressed={pressed}>
      {children}
    </button>
  );
}

function Toggle({ label, checked, onChange, icon }: { label: string; checked: boolean; onChange: (v: boolean) => void; icon: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-white/5">
      {icon}
      <span className="flex-1">{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span className="relative h-5 w-9 rounded-full bg-white/15 transition peer-checked:bg-cyan-400 after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-4" />
    </label>
  );
}

const HELP_KEY = 'earth-explorer.toolbar-help';
/**
 * iPhone 不支援網頁全螢幕（加到主畫面後本來就是全螢幕）：不支援時整個按鈕不顯示，
 * 免得按下去只跳出「不支援」的提示
 */
const CAN_FULLSCREEN = typeof document !== 'undefined' && document.fullscreenEnabled === true;

const HELP_ITEMS: [ReactNode, string][] = [
  [<span className="text-[10px] font-bold text-red-400">N</span>, '指北針：點一下回到正北'],
  // 說明只在觸控裝置自動出現；手機沒有放大縮小鈕，用雙指縮放
  [<Plus className="h-4 w-4" />, '放大／縮小（手機請用雙指縮放）'],
  [<Home className="h-4 w-4" />, '回到全球視角'],
  [<LocateFixed className="h-4 w-4" />, '我的位置'],
  [<span className="text-[11px] font-bold">3D</span>, '3D 傾斜視角（亮起代表開啟）'],
  [<RotateCw className="h-4 w-4" />, '自動旋轉地球'],
  [<Layers className="h-4 w-4" />, '圖層：底圖、地名、3D 地形'],
  [<MapPinPlus className="h-4 w-4" />, '新增標記'],
  [<Plane className="h-4 w-4" />, '飛行路線與旅行紀錄'],
  [<Hand className="h-4 w-4" />, '手勢模式：用鏡頭辨識手勢轉動地球、播放航線'],
  ...(CAN_FULLSCREEN ? [[<Maximize className="h-4 w-4" />, '全螢幕'] as [ReactNode, string]] : []),
];

/** 工具列說明：觸控裝置第一次開啟時顯示一次（沒有滑鼠移過去的提示），圖層選單裡可以再打開 */
function ToolbarHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="glass absolute top-0 right-full mr-2 w-60 rounded-2xl p-3 text-slate-100" role="dialog" aria-label="工具列說明">
      <p className="mb-2 text-sm font-semibold">工具列說明</p>
      <ul className="space-y-1.5">
        {HELP_ITEMS.map(([icon, text]) => (
          <li key={text} className="flex items-center gap-2 text-xs text-slate-200">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-white/10">{icon}</span>
            {text}
          </li>
        ))}
      </ul>
      <button onClick={onClose} className="mt-3 w-full rounded-lg bg-cyan-400 py-2 text-sm font-semibold text-slate-900 hover:bg-cyan-300">
        知道了
      </button>
    </div>
  );
}

/** 本機快取狀態：圖磚數量、占用空間、是否為持續保存 */
function StorageInfo() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof storageStatus>> | null>(null);
  useEffect(() => {
    void storageStatus().then(setInfo);
  }, []);
  if (!info) return null;
  return (
    <p className="px-2 text-xs text-slate-300">
      本機快取 {info.tiles.toLocaleString()} 張圖磚・{info.mb} MB・{info.persisted ? '持續保存' : '瀏覽器可能自動清除'}
    </p>
  );
}

/** 右側控制列：縮放、定位、視角、圖層、標記、全螢幕 */
export function ControlPanel(p: Props) {
  const [menu, setMenu] = useState<'layers' | 'marker' | null>(null);
  const tilted = p.pitch > -70;
  const rootRef = useRef<HTMLDivElement>(null);

  // 手機上把工具列底端位置告訴飛行路線面板，面板最高只長到工具列下方
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const root = document.documentElement.style;
    const update = () => {
      root.setProperty('--tool-b', `${Math.round(el.getBoundingClientRect().bottom)}px`);
      // 夜景面板要知道工具列長到哪裡，重疊時讓開
      window.dispatchEvent(new Event('earth-explorer:toolbar-resize'));
    };
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    update();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  // 點選單以外的地方或按 Esc 關閉圖層選單
  useEffect(() => {
    if (menu !== 'layers') return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const hideOnPhone = p.compact ? 'max-sm:hidden' : '';
  const [help, setHelp] = useState(() => {
    try {
      return window.matchMedia('(pointer: coarse)').matches && localStorage.getItem(HELP_KEY) !== 'done';
    } catch {
      return false;
    }
  });
  const closeHelp = () => {
    setHelp(false);
    try {
      localStorage.setItem(HELP_KEY, 'done');
    } catch {
      /* 略過 */
    }
  };

  return (
    <div ref={rootRef} className="absolute top-3 right-3 z-30 flex flex-col items-end gap-2 sm:top-1/2 sm:right-4 sm:-translate-y-1/2">
      {help && !p.compact && <ToolbarHelp onClose={closeHelp} />}
      {/* 指北針：顯示方位，點擊回正北 */}
      <button
        onClick={p.onResetNorth}
        className="glass grid h-11 w-11 place-items-center rounded-full"
        title="回到正北"
        aria-label="回到正北"
      >
        <svg viewBox="0 0 40 40" className="h-9 w-9" style={{ transform: `rotate(${-p.heading}deg)` }}>
          <polygon points="20,5 25,20 15,20" fill="#ef4444" />
          <polygon points="20,35 25,20 15,20" fill="#cbd5e1" />
          <text x="20" y="4.5" textAnchor="middle" fontSize="5" fill="#fff" fontWeight="700">N</text>
        </svg>
      </button>

      {/* 手機用雙指縮放，不顯示放大／縮小按鈕 */}
      <div className="glass flex flex-col gap-0.5 rounded-2xl p-1 max-sm:hidden">
        <Btn label="放大" onClick={p.onZoomIn}><Plus className="h-5 w-5" /></Btn>
        <Btn label="縮小" onClick={p.onZoomOut}><Minus className="h-5 w-5" /></Btn>
      </div>

      <div className={`glass flex flex-col gap-0.5 rounded-2xl p-1 ${hideOnPhone}`}>
        <Btn label="返回全球視角" onClick={p.onHome}><Home className="h-5 w-5" /></Btn>
        <Btn label="我的位置" onClick={p.onLocate}><LocateFixed className="h-5 w-5" /></Btn>
        {/* 固定顯示「3D」，亮起代表目前是 3D 傾斜視角；再按一次回到俯視 */}
        <Btn label={tilted ? '3D 傾斜視角（開）：按一下回到俯視' : '3D 傾斜視角（關）'} onClick={p.onToggleTilt} pressed={tilted}>
          <span className="text-xs font-bold">3D</span>
        </Btn>
        <Btn label="自動旋轉" onClick={() => p.onAutoRotate(!p.autoRotate)} pressed={p.autoRotate}>
          <RotateCw className="h-5 w-5" />
        </Btn>
      </div>

      <div className="relative">
        <div className="glass flex flex-col gap-0.5 rounded-2xl p-1">
          <Btn label="圖層" onClick={() => setMenu(menu === 'layers' ? null : 'layers')} pressed={menu === 'layers'}>
            <Layers className="h-5 w-5" />
          </Btn>
          <Btn
            label={p.addMode ? '結束新增標記' : '新增標記（點擊地球放置）'}
            onClick={() => {
              const next = !p.addMode;
              p.onAddMode(next);
              setMenu(next ? 'marker' : null);
            }}
            pressed={p.addMode}
          >
            <MapPinPlus className="h-5 w-5" />
          </Btn>
          <Btn label="飛行路線" onClick={() => p.onFlights(!p.flightsOpen)} pressed={p.flightsOpen}>
            <Plane className="h-5 w-5" />
          </Btn>
          <Btn label={p.gestures ? '關閉手勢模式' : '手勢模式（使用鏡頭）'} onClick={() => p.onGestures(!p.gestures)} pressed={p.gestures}>
            <Hand className="h-5 w-5" />
          </Btn>
          {CAN_FULLSCREEN && (
            <Btn label={p.fullscreen ? '離開全螢幕' : '全螢幕'} onClick={p.onFullscreen}>
              {p.fullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
            </Btn>
          )}
        </div>

        {menu === 'layers' && (
          <div className="glass absolute top-0 right-full mr-2 max-h-[calc(100dvh-6rem)] w-60 overflow-y-auto rounded-2xl p-2 text-slate-100 sm:top-auto sm:bottom-0">
            <p className="px-2 pt-1 pb-1.5 text-xs font-semibold tracking-wider text-slate-300 uppercase">底圖</p>
            {p.night && (
              <p className="mx-2 mb-1.5 rounded-lg bg-indigo-400/15 px-2 py-1 text-xs text-indigo-200">
                夜景模式中，白天那一側固定顯示衛星影像；切回白天會恢復這裡選的底圖。
              </p>
            )}
            {availableBaseLayers().map((l) => (
              <button
                key={l.id}
                onClick={() => p.onBaseLayer(l.id)}
                className={`flex w-full flex-col rounded-lg px-2 py-1.5 text-left hover:bg-white/5 ${
                  p.baseLayer === l.id ? 'bg-cyan-400/15 ring-1 ring-cyan-300/40' : ''
                }`}
              >
                <span className="text-sm">{l.name}</span>
                <span className="text-xs text-slate-300">{l.hint}</span>
              </button>
            ))}
            <div className="my-2 h-px bg-white/10" />
            {p.labelsAllowed && (
              <Toggle label="國界與地名" checked={p.labels} onChange={p.onLabels} icon={<Tags className="h-4 w-4 text-slate-300" />} />
            )}
            <Toggle label="3D 地形" checked={p.terrain} onChange={p.onTerrain} icon={<Mountain className="h-4 w-4 text-slate-300" />} />
            <p className="flex items-center gap-1.5 px-2 pt-2 text-xs text-slate-300 pointer-coarse:hidden">
              <Globe2 className="h-3 w-3" /> 右鍵拖曳或 Ctrl+左鍵 調整視角
            </p>
            <p className="px-2 pt-1 text-xs text-slate-300">版本 {__APP_VERSION__}</p>
            <StorageInfo />
            <button
              onClick={() => {
                setMenu(null);
                setHelp(true);
              }}
              className="px-2 pt-1 text-xs text-cyan-300 underline-offset-2 hover:underline"
            >
              顯示工具列說明
            </button>
          </div>
        )}

        {menu === 'marker' && p.addMode && !p.cardOpen && (
          // 手機：放在畫面下方一條，不擋住要點的地方
          <div className="glass absolute top-0 right-full mr-2 w-56 rounded-2xl p-3 text-slate-100 max-sm:fixed max-sm:inset-x-3 max-sm:top-auto max-sm:bottom-[calc(var(--attrib-h,1.5rem)+var(--status-h,2.5rem)+var(--night-h,0px)+var(--flight-h,0px)+1rem)] max-sm:mr-0 max-sm:w-auto">
            <p className="text-sm">點擊地球放置標記</p>
            <p className="mt-0.5 text-xs text-slate-300">選擇標記顏色；放好一個就會結束</p>
            <div className="mt-2 grid grid-cols-4 gap-2 max-sm:grid-cols-8">
              {MARKER_COLORS.map((c) => (
                <button
                  key={c.id}
                  onClick={() => p.onMarkerColor(c.hex)}
                  className={`h-8 rounded-lg ring-offset-2 ring-offset-slate-900 ${p.markerColor === c.hex ? 'ring-2 ring-white' : ''}`}
                  style={{ background: c.hex }}
                  aria-label={`${c.name}色`}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
