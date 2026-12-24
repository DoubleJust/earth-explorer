import { ChevronDown, Copy, Loader2, MapPin, MapPinPlus, Navigation, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MARKER_COLORS } from '../lib/config';
import type { GeoPoint, Marker } from '../lib/engine';
import { fmtDistance, fmtLatLon } from '../lib/format';

export interface PlaceInfo {
  point: GeoPoint;
  name?: string;
  detail?: string;
  country?: string;
  loading: boolean;
  error?: string;
}

function Shell({ children, onClose, accent }: { children: ReactNode; onClose: () => void; accent: string }) {
  return (
    <div
      className="glass absolute inset-x-3 bottom-[calc(var(--attrib-h,1.5rem)+var(--status-h,2.5rem)+var(--night-h,0px)+1.25rem)] z-30 max-h-[45vh] overflow-y-auto rounded-2xl p-4 text-slate-100 sm:inset-x-auto sm:top-[4.75rem] sm:bottom-auto sm:left-4 sm:w-[340px] sm:max-h-[calc(100vh-10rem)]"
      style={{ borderTop: `2px solid ${accent}` }}
    >
      <button onClick={onClose} className="absolute top-1 right-1 grid h-10 w-10 place-items-center rounded-lg text-slate-300 hover:text-white" aria-label="關閉資訊卡">
        <X className="h-4 w-4" />
      </button>
      {children}
    </div>
  );
}

function CoordRow({ p, onCopy }: { p: GeoPoint; onCopy: (text: string) => void }) {
  const text = `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`;
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
      <dt className="text-slate-300">經緯度</dt>
      <dd className="flex items-center gap-1.5 font-mono">
        {fmtLatLon(p.lat, p.lon, 5)}
        <button onClick={() => onCopy(text)} className="text-slate-300 hover:text-cyan-300" title="複製座標" aria-label="複製座標">
          <Copy className="h-3.5 w-3.5" />
        </button>
      </dd>
      <dt className="text-slate-300">海拔</dt>
      <dd className="font-mono">{fmtDistance(p.height)}</dd>
    </dl>
  );
}

const actionCls =
  'flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/8 px-3 py-2 text-xs font-medium hover:bg-white/15';

export function PlaceCard({
  info,
  onClose,
  onAddMarker,
  onFly,
  onCopy,
}: {
  info: PlaceInfo;
  onClose: () => void;
  onAddMarker: () => void;
  onFly: () => void;
  onCopy: (text: string) => void;
}) {
  return (
    <Shell onClose={onClose} accent="#22d3ee">
      <div className="flex items-start gap-2 pr-6">
        <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
        <div className="min-w-0">
          {info.loading ? (
            <p className="flex items-center gap-2 text-sm text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin" /> 查詢地名中…
            </p>
          ) : (
            <>
              <h2 className="text-base leading-snug font-semibold text-white">{info.name || '未命名區域'}</h2>
              {info.detail && <p className="mt-0.5 line-clamp-3 text-xs text-slate-300">{info.detail}</p>}
              {info.error && <p className="mt-0.5 text-xs text-amber-300">{info.error}</p>}
            </>
          )}
        </div>
      </div>
      <CoordRow p={info.point} onCopy={onCopy} />
      <div className="mt-4 flex gap-2">
        <button className={actionCls} onClick={onAddMarker}>
          <MapPinPlus className="h-4 w-4" /> 加入標記
        </button>
        <button className={actionCls} onClick={onFly}>
          <Navigation className="h-4 w-4" /> 飛近看看
        </button>
      </div>
    </Shell>
  );
}

export function MarkerCard({
  marker,
  onClose,
  onUpdate,
  onDelete,
  onFly,
  onCopy,
}: {
  marker: Marker;
  onClose: () => void;
  onUpdate: (patch: Partial<Marker>) => void;
  onDelete: () => void;
  onFly: () => void;
  onCopy: (text: string) => void;
}) {
  const [name, setName] = useState(marker.name);
  const [note, setNote] = useState(marker.note ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);

  // 地名、備註從外面更新時（例如地名查到了）才帶進來；使用者正在打的那一欄不覆蓋
  const seen = useRef({ name: marker.name, note: marker.note ?? '' });
  useEffect(() => {
    const prev = seen.current;
    seen.current = { name: marker.name, note: marker.note ?? '' };
    setName((v) => (v === prev.name ? marker.name : v));
    setNote((v) => (v === prev.note ? (marker.note ?? '') : v));
  }, [marker.name, marker.note]);

  // 沒有先離開輸入欄就關掉卡片：把打好的字存起來（每個標記各用一張卡片，見 App 的 key）
  const latest = useRef({ name, note, marker, onUpdate });
  latest.current = { name, note, marker, onUpdate };
  useEffect(
    () => () => {
      const l = latest.current;
      const patch: Partial<Marker> = {};
      if (l.name.trim() && l.name.trim() !== l.marker.name) patch.name = l.name.trim();
      if (l.note !== (l.marker.note ?? '')) patch.note = l.note;
      if (Object.keys(patch).length) l.onUpdate(patch);
    },
    [],
  );

  return (
    <Shell onClose={onClose} accent={marker.color}>
      <div className="flex items-center gap-2 pr-6">
        <span className="h-3.5 w-3.5 shrink-0 rounded-full ring-2 ring-white/30" style={{ background: marker.color }} />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== marker.name && onUpdate({ name: name.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-base font-semibold text-white hover:bg-white/5 focus:bg-white/10 focus:outline-none"
          aria-label="標記名稱"
          maxLength={60}
        />
      </div>
      <CoordRow p={marker} onCopy={onCopy} />
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== (marker.note ?? '') && onUpdate({ note })}
        placeholder="新增備註…"
        rows={2}
        className="mt-3 w-full resize-none rounded-xl bg-white/5 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400 focus:bg-white/10 focus:outline-none"
        maxLength={500}
      />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {MARKER_COLORS.map((c) => (
          <button
            key={c.id}
            onClick={() => onUpdate({ color: c.hex })}
            className={`h-6 w-6 rounded-full ring-offset-2 ring-offset-slate-900 ${marker.color === c.hex ? 'ring-2 ring-white' : ''}`}
            style={{ background: c.hex }}
            aria-label={`改為${c.name}色`}
          />
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <button className={actionCls} onClick={onFly}>
          <Navigation className="h-4 w-4" /> 飛到這裡
        </button>
        {confirmDelete ? (
          <button className={`${actionCls} bg-red-500/80 hover:bg-red-500`} onClick={onDelete}>
            <Trash2 className="h-4 w-4" /> 確定刪除
          </button>
        ) : (
          <button className={`${actionCls} hover:text-red-300`} onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-4 w-4" /> 刪除
          </button>
        )}
      </div>
    </Shell>
  );
}

/**
 * 飛行路線面板開著時點地圖：地點資訊顯示成面板頂端的一條小卡，面板保持打開。
 * 「詳細」打開完整的地點卡（暫時收起面板）。
 */
export function PlaceStrip({
  info,
  onClose,
  onAddMarker,
  onExpand,
}: {
  info: PlaceInfo;
  onClose: () => void;
  onAddMarker: () => void;
  onExpand: () => void;
}) {
  const btn = 'grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-200 hover:bg-white/10';
  return (
    <div className="mx-3 mt-2.5 flex items-center gap-2 rounded-xl border border-cyan-300/30 bg-cyan-400/10 py-1 pr-1 pl-2.5">
      <MapPin className="h-4 w-4 shrink-0 text-cyan-300" />
      <div className="min-w-0 flex-1">
        {info.loading ? (
          <p className="flex items-center gap-1.5 text-xs text-slate-200">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> 查詢地名中…
          </p>
        ) : (
          <>
            <p className="truncate text-sm font-medium text-white">{info.name || '未命名區域'}</p>
            <p className="truncate text-xs text-slate-300">{info.error ?? fmtLatLon(info.point.lat, info.point.lon, 3)}</p>
          </>
        )}
      </div>
      <button className={btn} onClick={onAddMarker} aria-label="在這裡新增標記" title="在這裡新增標記">
        <MapPinPlus className="h-4 w-4" />
      </button>
      <button className={btn} onClick={onExpand} aria-label="地點詳細資訊" title="地點詳細資訊">
        <ChevronDown className="h-4 w-4" />
      </button>
      <button className={btn} onClick={onClose} aria-label="關閉地點資訊" title="關閉">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
