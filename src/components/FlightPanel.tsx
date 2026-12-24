import {
  ArrowLeft,
  ArrowLeftRight,
  MoreHorizontal,
  BookOpen,
  Download,
  Upload,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Video,
  Eye,
  EyeOff,
  Pause,
  Pencil,
  Play,
  Plane,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { ROUTE_COLORS, legSegId, newId, routeSegId, type FlightLeg, type FlightsApi, type Trip } from '../hooks/useFlights';
import { countryName, parseItinerary, resolveAirport, searchAirports, shortCity, type Airport } from '../lib/airports';
import { airlineFromFlight, airlineLogoUrl, type Airline, type AirlineDb } from '../lib/airlines';
import type { EarthEngine, Marker } from '../lib/engine';
import { estimateMinutes, fmtDuration } from '../lib/flightStats';
import { PassportDialog } from './PassportDialog';
import { LegLookup, LookupKeyBar } from './FlightLookup';
import { getLookupKey } from '../lib/flightLookup';
import { cleanFlights, cleanMarkers } from '../lib/records';
import { corruptCopies } from '../lib/storedValue';
import { applyCodes, fmtArrive, joinArrive, patchLeg, readDrafts, splitArrive, writeDraft } from '../lib/tripEdit';
import { distanceKm, fmtKm, fmtMi } from '../lib/flightGeo';
import type { PlayState } from '../lib/flightManager';
import type { SegmentInfo } from '../lib/flightSegments';

interface Props {
  engine: EarthEngine;
  flights: FlightsApi;
  airports: Map<string, Airport> | null;
  airportsError: boolean;
  airlines: AirlineDb | null;
  /** 地圖上顯示中的航線（依播放順序） */
  segments: SegmentInfo[];
  selected: SegmentInfo | null;
  onSelect: (id: string | null) => void;
  play: PlayState;
  hidden: boolean;
  onClose: () => void;
  /** 顯示提示訊息（可帶「復原」按鈕） */
  notify: (message: string, tone?: 'info' | 'error' | 'success', action?: { label: string; run: () => void }) => void;
  /** 標記一起備份／還原 */
  markers: Marker[];
  importMarkers: (m: Marker[]) => void;
  /** 面板開著時點地圖：地點小卡放在面板頂端 */
  placeStrip?: ReactNode;
}

// 觸控裝置 44 px，滑鼠 32 px
const iconBtn =
  'grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white pointer-fine:h-8 pointer-fine:w-8';

/** 航空公司 logo（白底小牌子）；圖片載入失敗就顯示兩碼代碼 */
export function AirlineChip({ airline, large }: { airline: Airline; large?: boolean }) {
  const [bad, setBad] = useState(false);
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded bg-white ${large ? 'h-7 px-1.5' : 'h-[18px] px-1'}`}
      title={airline.name}
    >
      {bad ? (
        <span className={`font-bold text-slate-800 ${large ? 'text-xs' : 'text-[9px]'}`}>{airline.iata}</span>
      ) : (
        <img
          src={airlineLogoUrl(airline.iata)}
          alt={airline.name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBad(true)}
          className={`w-auto object-contain ${large ? 'h-6 max-w-[96px]' : 'h-3.5 max-w-[52px]'}`}
        />
      )}
    </span>
  );
}

// ───────────────────────── 機場輸入框（自動完成） ─────────────────────────

function AirportInput({
  airports,
  value,
  onChange,
  placeholder,
  label,
  compact,
}: {
  airports: Map<string, Airport> | null;
  value: string;
  onChange: (code: string) => void;
  placeholder: string;
  label: string;
  compact?: boolean;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // 清單寬度固定約 280 px：輸入框靠右（例如抵達欄）時改成靠右對齊，避免超出螢幕
  const [alignRight, setAlignRight] = useState(false);
  const [warning, setWarning] = useState('');
  useEffect(() => setWarning(''), [value]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const current = value ? airports?.get(value) : undefined;
  const results = useMemo(() => (airports && text ? searchAirports(airports, text) : []), [airports, text]);

  const pick = (a: Airport) => {
    onChange(a.iata);
    setText('');
    setOpen(false);
    typed.current = '';
    (document.activeElement as HTMLElement | null)?.blur();
  };
  // 打了字沒從清單選就離開：認得出來（三碼或城市名）就直接採用，認不出來要說清楚，不能默默丟掉
  const typed = useRef('');
  const leave = () => {
    const t = typed.current.trim();
    typed.current = '';
    setOpen(false);
    if (!t || !airports) return;
    const a = resolveAirport(airports, t);
    if (a) onChange(a.iata);
    else setWarning(`找不到「${t}」${current ? `，維持 ${current.iata}` : '，請從清單選'}`);
  };

  const shown = open ? text : current ? `${current.iata} · ${shortCity(current)}` : value;

  return (
    <div ref={wrapRef} className="relative min-w-0 flex-1">
      <input
        value={shown}
        onChange={(e) => {
          setText(e.target.value);
          typed.current = e.target.value;
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => {
          setText('');
          setWarning('');
          setOpen(true);
          const r = wrapRef.current?.getBoundingClientRect();
          if (r) setAlignRight(r.left + 280 > window.innerWidth - 8);
        }}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((i) => Math.min(i + 1, results.length - 1));
          else if (e.key === 'ArrowUp') setActive((i) => Math.max(i - 1, 0));
          else if (e.key === 'Enter' && results[active]) {
            e.preventDefault();
            pick(results[active]);
          } else if (e.key === 'Escape') {
            typed.current = '';
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        enterKeyHint="done"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        className={`w-full rounded-lg bg-white/10 px-2.5 text-slate-100 placeholder:text-slate-400 focus:ring-1 focus:ring-cyan-300/60 focus:outline-none ${
          compact ? 'py-1 text-xs' : 'py-2 text-sm'
        }`}
      />
      {warning && <p className="mt-0.5 text-xs text-amber-200">{warning}</p>}
      {open && text && (
        <ul
          className={`glass absolute top-full z-40 mt-1 max-h-64 w-[min(280px,calc(100vw-1.5rem))] overflow-y-auto rounded-xl p-1 shadow-xl ${
            alignRight ? 'right-0' : 'left-0'
          }`}
        >
          {!airports && <li className="px-2 py-1.5 text-xs text-slate-300">機場資料載入中…</li>}
          {airports && !results.length && <li className="px-2 py-1.5 text-xs text-slate-300">找不到符合的機場</li>}
          {results.map((a, i) => (
            <li key={a.iata}>
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(a)}
                className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left ${i === active ? 'bg-cyan-400/15' : 'hover:bg-white/5'}`}
              >
                <span className="w-9 shrink-0 font-mono text-sm font-semibold text-cyan-200">{a.iata}</span>
                <span className="min-w-0">
                  <span className="block truncate text-xs text-slate-100">{a.name}</span>
                  <span className="block truncate text-xs text-slate-300">
                    {a.city ? `${a.city}，` : ''}
                    {countryName(a.country)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ───────────────────────── 航線資訊 ─────────────────────────

function AirportBlock({ a, align }: { a: Airport; align: 'left' | 'right' }) {
  return (
    <div className={`min-w-0 flex-1 ${align === 'right' ? 'text-right' : ''}`}>
      <div className="font-mono text-2xl font-bold tracking-wide text-white">{a.iata}</div>
      <div className="truncate text-xs text-slate-200">{shortCity(a)}</div>
      <div className="truncate text-xs text-slate-300" title={a.name}>
        {a.name}
      </div>
      <div className="text-xs text-slate-300">{countryName(a.country)}</div>
    </div>
  );
}

function SegmentDetail({
  seg,
  airlines,
  onBack,
  onPlay,
  onFly,
}: {
  seg: SegmentInfo;
  airlines: AirlineDb | null;
  onBack: () => void;
  onPlay: () => void;
  onFly: () => void;
}) {
  const leg = seg.leg;
  const airline = airlineFromFlight(airlines, leg?.flight);
  const routeName = `${seg.from.iata} – ${seg.to.iata}`;
  return (
    <div className="px-3 pb-3">
      <button onClick={onBack} className="mb-2 flex items-center gap-1 text-xs text-slate-300 hover:text-white">
        <ArrowLeft className="h-3.5 w-3.5" /> 返回清單
      </button>
      <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-300 uppercase">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: seg.color, boxShadow: `0 0 8px ${seg.color}` }} />
        Flight Path · {routeName}
      </div>
      <div className="mt-0.5 text-sm text-slate-100">
        {seg.title}
        {seg.kind === 'trip' && seg.legIndex !== undefined && (
          <span className="text-slate-300">
            {' '}
            · 第 {seg.legIndex + 1}/{seg.legCount} 段
          </span>
        )}
      </div>

      <div className="mt-3 flex items-start gap-2">
        <AirportBlock a={seg.from} align="left" />
        <Plane className="mt-2 h-5 w-5 shrink-0 rotate-45 text-cyan-300" />
        <AirportBlock a={seg.to} align="right" />
      </div>

      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-xl bg-white/5 px-3 py-2 text-xs">
        <dt className="text-slate-300">大圓距離</dt>
        <dd className="font-mono text-slate-100">
          {fmtKm(seg.km)} <span className="text-slate-300">（{fmtMi(seg.km)}）</span>
        </dd>
        {leg?.flight && (
          <>
            <dt className="text-slate-300">航班編號</dt>
            <dd className="font-mono text-slate-100">{leg.flight}</dd>
          </>
        )}
        {airline && (
          <>
            <dt className="self-center text-slate-300">航空公司</dt>
            <dd className="flex items-center gap-2 text-slate-100">
              <AirlineChip airline={airline} large />
              <span className="min-w-0 truncate">{airline.name}</span>
            </dd>
          </>
        )}
        {(leg?.date || leg?.time) && (
          <>
            <dt className="text-slate-300">起飛</dt>
            <dd className="font-mono text-slate-100">{[leg.date, leg.time].filter(Boolean).join(' ')}</dd>
          </>
        )}
        {leg?.arrive && (
          <>
            <dt className="text-slate-300">抵達</dt>
            <dd className="font-mono text-slate-100">{fmtArrive(leg.arrive)}</dd>
          </>
        )}
        {seg.kind === 'trip' && (
          <>
            <dt className="text-slate-300">飛行時間</dt>
            <dd className="font-mono text-slate-100">
              {leg?.duration ? fmtDuration(leg.duration) : <span className="text-slate-300">約 {fmtDuration(estimateMinutes(seg.km))}（估計）</span>}
            </dd>
          </>
        )}
      </dl>

      <div className="mt-3 flex gap-2">
        <button onClick={onPlay} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-400 py-2 text-sm font-semibold text-slate-900 hover:bg-cyan-300">
          <Play className="h-4 w-4" /> 播放這段
        </button>
        <button onClick={onFly} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/10 py-2 text-sm hover:bg-white/20">
          <Crosshair className="h-4 w-4" /> 移到這段
        </button>
      </div>
      <p className="mt-2 text-xs leading-snug text-slate-300">
        航線是你自行建立的視覺化路線（兩機場間的大圓），不代表航空公司實際提供此航班；航班資訊為你自己輸入的紀錄。
      </p>
    </div>
  );
}

// ───────────────────────── 旅行編輯 ─────────────────────────

/** 一段航線的飛行時間（時／分）＋依航班編號自動帶出的航空公司 */
function LegExtras({
  leg,
  airports,
  airlines,
  onDuration,
  onArrive,
  field,
  label,
}: {
  leg: FlightLeg;
  /** 例如「第 2 段」，給螢幕閱讀器用 */
  label: string;
  airports: Map<string, Airport> | null;
  airlines: AirlineDb | null;
  onDuration: (min: number | undefined) => void;
  onArrive: (v: string | undefined) => void;
  field: string;
}) {
  const airline = airlineFromFlight(airlines, leg.flight);
  const h = leg.duration != null ? Math.floor(leg.duration / 60) : undefined;
  const m = leg.duration != null ? leg.duration % 60 : undefined;
  const set = (nh: number | undefined, nm: number | undefined) =>
    onDuration(nh === undefined && nm === undefined ? undefined : Math.max(0, (nh ?? 0) * 60 + Math.min(59, nm ?? 0)));
  const num = (v: string) => (v === '' ? undefined : Math.max(0, Math.floor(Number(v)) || 0));
  const a = airports?.get(leg.from);
  const b = airports?.get(leg.to);
  const est = a && b ? estimateMinutes(distanceKm(a, b)) : null;
  const arr = splitArrive(leg.arrive);
  return (
    <>
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className="shrink-0 text-xs text-slate-300">抵達時間</span>
        <div className="relative w-28 shrink-0">
          <input
            type="time"
            value={arr.time}
            onChange={(e) => onArrive(joinArrive(e.target.value, arr.day))}
            className={`${field} dt-input`}
            aria-label={`${label}抵達時間`}
          />
          {!arr.time && <span className="dt-hint" aria-hidden="true">當地時間</span>}
        </div>
        <select
          value={arr.day}
          disabled={!arr.time}
          onChange={(e) => onArrive(joinArrive(arr.time, Number(e.target.value)))}
          className={`${field.replace('w-full', '')} shrink-0 disabled:opacity-40`}
          aria-label={`${label}抵達日`}
        >
          {[-1, 0, 1, 2].map((d) => (
            <option key={d} value={d} className="bg-slate-900">
              {d === 0 ? '當天' : d < 0 ? '前一天' : d === 1 ? '隔天' : '+2 天'}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className="shrink-0 text-xs text-slate-300">飛行時間</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={30}
          value={h ?? ''}
          onChange={(e) => set(num(e.target.value), m)}
          className={`${field.replace('w-full', '')} w-11 shrink-0 text-center`}
          aria-label={`${label}飛行時間（小時）`}
        />
        <span className="text-xs text-slate-300">時</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={59}
          value={m ?? ''}
          onChange={(e) => set(h, num(e.target.value))}
          className={`${field.replace('w-full', '')} w-11 shrink-0 text-center`}
          aria-label={`${label}飛行時間（分鐘）`}
        />
        <span className="text-xs text-slate-300">分</span>
        {leg.duration == null && est != null && (
          <span className="min-w-0 truncate text-xs text-slate-300">
            估計約 {Math.floor(est / 60)} 時 {est % 60} 分
          </span>
        )}
      </div>
      {(airline || leg.flight) && (
        <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
          {airline ? (
            <>
              <AirlineChip airline={airline} />
              <span className="truncate text-xs text-slate-300">{airline.name}</span>
            </>
          ) : (
            <span className="truncate text-xs text-slate-300">查無這個航班代碼的航空公司</span>
          )}
        </div>
      )}
    </>
  );
}

function TripEditor({
  airports,
  airlines,
  initial,
  usedColors,
  onSave,
  onCancel,
  onKeptDraft,
}: {
  airports: Map<string, Airport> | null;
  airlines: AirlineDb | null;
  initial: Trip | null;
  /** 其他航線已經用掉的顏色：新旅行預設挑沒用過的 */
  usedColors: string[];
  /** changed：內容真的有改（沒改就不重播） */
  onSave: (t: Trip, changed: boolean) => void;
  onCancel: () => void;
  /** 沒按儲存或取消就離開，內容已留成草稿 */
  onKeptDraft: () => void;
}) {
  const draftId = initial?.id ?? 'new';
  const [base] = useState(() => ({
    name: initial?.name ?? '',
    color: initial?.color ?? ROUTE_COLORS.find((c) => !usedColors.includes(c)) ?? ROUTE_COLORS[usedColors.length % ROUTE_COLORS.length],
    legs: initial?.legs ?? [{ id: newId(), from: '', to: '' }],
    itinerary: '',
  }));
  const [draft] = useState(() => readDrafts()[draftId]);
  const [fromDraft, setFromDraft] = useState(!!draft);
  const start = draft ?? base;
  const [name, setName] = useState(start.name);
  const [color, setColor] = useState(start.color);
  const [legs, setLegs] = useState<FlightLeg[]>(start.legs);
  const [itinerary, setItinerary] = useState(start.itinerary);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<Record<string, boolean>>({});

  // 有改過才在離開時確認；空字串跟沒填視為一樣
  const same = (v: unknown) => JSON.stringify(v, (_, x: unknown) => (x === '' ? undefined : x));
  const dirty = same({ name, color, legs, itinerary }) !== same(base);
  const closing = useRef(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // 邊改邊留草稿：關掉面板，或手機把 App 從背景清掉，再打開都能接著編輯
  useEffect(() => {
    writeDraft(draftId, dirty ? { name, color, legs, itinerary } : null);
  }, [draftId, dirty, name, color, legs, itinerary]);
  const keptRef = useRef(onKeptDraft);
  keptRef.current = onKeptDraft;
  useEffect(
    () => () => {
      if (!closing.current && dirtyRef.current) keptRef.current();
    },
    [],
  );
  const discardDraft = () => {
    setName(base.name);
    setColor(base.color);
    setLegs(base.legs);
    setItinerary('');
    setError('');
    setFromDraft(false);
  };
  const cancel = () => {
    if (dirty && !confirm('放棄這次的變更？')) return;
    closing.current = true;
    writeDraft(draftId, null);
    onCancel();
  };

  const [hasLookupKey, setHasLookupKey] = useState(() => !!getLookupKey());
  const patch = (id: string, p: Partial<FlightLeg>) => setLegs((ls) => ls.map((l) => (l.id === id ? patchLeg(l, p) : l)));

  /** 「TPE MNL BNE TPE」→ 三段；回傳新的航段，看不懂或使用者不要就回傳 null */
  const applyItinerary = (): FlightLeg[] | null => {
    if (!airports) {
      setError('機場資料還在載入，請稍等一下再試');
      return null;
    }
    const { codes, unknown } = parseItinerary(airports, itinerary);
    if (unknown.length) {
      setError(`找不到這些機場或城市：${unknown.join('、')}（可用機場三碼，例如 TPE、NRT）`);
      return null;
    }
    if (codes.length < 2) {
      setError('請輸入至少兩個機場或城市，例如 TPE MNL BNE TPE 或 台北 → 東京');
      return null;
    }
    const next = applyCodes(legs, codes, newId);
    if (next.lost.length && !confirm(`新行程和原本的不同，第 ${next.lost.join('、')} 段已填的航班或時間會被清掉。要繼續嗎？`)) return null;
    setError('');
    setLegs(next.legs);
    setItinerary('');
    return next.legs;
  };

  const save = () => {
    let list = legs;
    // 快速輸入打好了但沒按「套用」：還沒填任何機場就直接幫忙套用，已經有填就請使用者決定
    if (itinerary.trim()) {
      if (legs.some((l) => l.from || l.to)) return setError('「快速輸入」裡的行程還沒套用：請先按「套用」，或把它清空再儲存');
      const applied = applyItinerary();
      if (!applied) return;
      list = applied;
    }
    if (list.some((l) => busy[l.id])) return setError('航班還在查詢中，查完再按一次儲存');
    const used = list.filter((l) => l.from || l.to || l.flight);
    if (!used.length) return setError('至少要有一段航線');
    for (const l of used) {
      const n = list.indexOf(l) + 1;
      if (!airports?.has(l.from) || !airports.has(l.to)) return setError(`第 ${n} 段的出發或抵達機場還沒選`);
      if (l.from === l.to) return setError(`第 ${n} 段的出發與抵達是同一個機場`);
    }
    closing.current = true;
    writeDraft(draftId, null);
    onSave(
      {
        ...initial,
        id: initial?.id ?? newId(),
        name: name.trim() || `${used[0].from} 旅行`,
        color,
        legs: used.map((l) => ({ ...l, flight: l.flight?.trim().toUpperCase() || undefined, date: l.date || undefined, time: l.time || undefined })),
        hidden: initial?.hidden,
        createdAt: initial?.createdAt ?? Date.now(),
      },
      dirty,
    );
  };
  // iPhone 按按鈕時輸入欄不一定會先失去焦點：先讓正在打的機場欄位生效，再用最新內容儲存
  const saveRef = useRef(save);
  saveRef.current = save;
  const submit = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.setTimeout(() => saveRef.current(), 0);
  };

  const field = 'w-full rounded-lg bg-white/10 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-300/60';

  return (
    <div className="space-y-3 px-3 pt-2 pb-3">
      <div className="flex items-center gap-2">
        <button onClick={cancel} className={iconBtn} aria-label="返回">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-semibold">{initial ? '編輯旅行' : '新增旅行'}</span>
      </div>
      {fromDraft && (
        <p className="flex items-center gap-2 rounded-lg bg-cyan-400/10 px-2 py-1.5 text-xs text-cyan-100">
          <span className="flex-1">已帶回上次還沒儲存的內容</span>
          <button onClick={discardDraft} className="shrink-0 rounded-md bg-white/10 px-2 py-1 hover:bg-white/20">
            {initial ? '改回原本內容' : '清空重填'}
          </button>
        </p>
      )}

      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="旅行名稱，例如：2024 歐洲自由行" aria-label="旅行名稱" className={`${field} py-2 text-sm`} />

      <div className="flex items-center gap-2">
        <span className="text-xs text-slate-300">顏色</span>
        {ROUTE_COLORS.map((c) => (
          <button
            key={c}
            onClick={() => setColor(c)}
            className={`h-6 w-6 rounded-full ring-offset-2 ring-offset-slate-900 ${color === c ? 'ring-2 ring-white' : ''}`}
            style={{ background: c }}
            aria-label={`顏色 ${c}`}
          />
        ))}
      </div>

      <div className="rounded-xl bg-white/5 p-2">
        <p className="mb-1 text-xs text-slate-300">快速輸入整段行程：機場三碼或城市名，用空白或箭頭分隔</p>
        <div className="flex gap-2">
          <input
            value={itinerary}
            onChange={(e) => setItinerary(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && applyItinerary()}
            placeholder="TPE → IST → ATH → TPE"
            aria-label="快速輸入整段行程"
            className={`${field} font-mono`}
            autoCapitalize="characters"
          />
          <button onClick={applyItinerary} className="shrink-0 rounded-lg bg-white/10 px-3 text-xs hover:bg-white/20">
            套用
          </button>
        </div>
      </div>

      <LookupKeyBar hasKey={hasLookupKey} onChange={setHasLookupKey} />

      <div className="space-y-2">
        {legs.map((l, i) => (
          <div key={l.id} className="rounded-xl bg-white/5 p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">第 {i + 1} 段</span>
              {legs.length > 1 && (
                <button onClick={() => setLegs((ls) => ls.filter((x) => x.id !== l.id))} className="-my-1.5 -mr-1 grid h-9 w-9 place-items-center rounded-lg text-slate-300 hover:text-red-300" aria-label={`刪除第 ${i + 1} 段`}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {/* 先填航班編號與日期：有設定金鑰時會自動帶入下面的機場與時間 */}
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] gap-1.5">
              <input
                value={l.flight ?? ''}
                onChange={(e) => patch(l.id, { flight: e.target.value.toUpperCase() })}
                placeholder="航班"
                className={`${field} font-mono`}
                aria-label={`第 ${i + 1} 段航班編號`}
                autoCapitalize="characters"
              />
              {/* dt-input／dt-hint（index.css）：iPhone 的日期、時間欄位有自己的最小寬度，空白時也不顯示提示 */}
              <div className="relative min-w-0">
                <input type="date" value={l.date ?? ''} onChange={(e) => patch(l.id, { date: e.target.value })} className={`${field} dt-input`} aria-label={`第 ${i + 1} 段日期`} />
                {!l.date && <span className="dt-hint" aria-hidden="true">日期</span>}
              </div>
              <div className="relative min-w-0">
                <input type="time" value={l.time ?? ''} onChange={(e) => patch(l.id, { time: e.target.value })} className={`${field} dt-input`} aria-label={`第 ${i + 1} 段起飛時間`} title="起飛時間" />
                {!l.time && <span className="dt-hint" aria-hidden="true">起飛時間</span>}
              </div>
            </div>
            <LegLookup leg={l} hasKey={hasLookupKey} onApply={(p) => patch(l.id, p)} onBusy={(b) => setBusy((o) => (!!o[l.id] === b ? o : { ...o, [l.id]: b }))} />
            <div className="mt-1.5 flex items-center gap-1.5">
              <AirportInput airports={airports} value={l.from} onChange={(c) => patch(l.id, { from: c })} placeholder="出發" label={`第 ${i + 1} 段出發機場`} compact />
              <Plane className="h-3.5 w-3.5 shrink-0 rotate-45 text-slate-300" />
              <AirportInput airports={airports} value={l.to} onChange={(c) => patch(l.id, { to: c })} placeholder="抵達" label={`第 ${i + 1} 段抵達機場`} compact />
            </div>
            <LegExtras leg={l} label={`第 ${i + 1} 段`} airports={airports} airlines={airlines} onDuration={(duration) => patch(l.id, { duration })} onArrive={(arrive) => patch(l.id, { arrive, auto: l.auto ?? '' })} field={field} />
          </div>
        ))}
        <button
          onClick={() => setLegs((ls) => [...ls, { id: newId(), from: ls[ls.length - 1]?.to ?? '', to: '' }])}
          className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-white/20 py-1.5 text-xs text-slate-300 hover:bg-white/5"
        >
          <Plus className="h-3.5 w-3.5" /> 加一段
        </button>
      </div>

      {error && <p className="rounded-lg bg-red-500/15 px-2 py-1 text-xs text-red-200">{error}</p>}

      {/* 儲存列固定在捲動區底部，行程很長時不用捲到最下面 */}
      <div className="sticky bottom-0 -mx-3 flex gap-2 bg-slate-900/90 px-3 py-2 backdrop-blur">
        <button onClick={submit} className="flex-1 rounded-lg bg-cyan-400 py-2 text-sm font-semibold text-slate-900 hover:bg-cyan-300">
          儲存航線
        </button>
        <button onClick={cancel} className="rounded-lg bg-white/10 px-4 py-2 text-sm hover:bg-white/20">
          取消
        </button>
      </div>
    </div>
  );
}

// ───────────────────────── 主面板 ─────────────────────────

function Row({
  color,
  title,
  sub,
  hidden,
  onClick,
  actions,
}: {
  color: string;
  title: ReactNode;
  sub?: ReactNode;
  hidden?: boolean;
  onClick: () => void;
  actions: ReactNode;
}) {
  return (
    <div className={`flex items-center gap-1 rounded-lg pr-1 hover:bg-white/5 ${hidden ? 'opacity-45' : ''}`}>
      <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color, boxShadow: hidden ? undefined : `0 0 6px ${color}` }} />
        <span className="min-w-0">
          <span className="block truncate font-mono text-[13px] text-slate-100">{title}</span>
          {sub && <span className="block truncate text-xs text-slate-300">{sub}</span>}
        </span>
      </button>
      {actions}
    </div>
  );
}

/** 旅行用到的航空公司 logo（最多 5 個） */
function TripAirlines({ trip, airlines }: { trip: Trip; airlines: AirlineDb | null }) {
  const list = useMemo(() => {
    const m = new Map<string, Airline>();
    for (const l of trip.legs) {
      const a = airlineFromFlight(airlines, l.flight);
      if (a) m.set(a.iata, a);
    }
    return [...m.values()];
  }, [trip, airlines]);
  if (!list.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {list.slice(0, 5).map((a) => (
        <AirlineChip key={a.iata} airline={a} />
      ))}
      {list.length > 5 && <span className="text-xs text-slate-300">+{list.length - 5}</span>}
    </div>
  );
}

export function FlightPanel(p: Props) {
  const { flights, airports } = p;
  const [tab, setTab] = useState<'search' | 'trips'>(() => ((flights.trips.length && !flights.routes.length) || Object.keys(readDrafts()).length ? 'trips' : 'search'));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [editing, setEditing] = useState<Trip | 'new' | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  // 還沒儲存的旅行草稿；離開編輯畫面後重新讀取
  const drafts = useMemo(() => (editing ? {} : readDrafts()), [editing]);
  const [lastQueue, setLastQueue] = useState<string[]>([]);
  const [passport, setPassport] = useState(false);
  const [tripMenu, setTripMenu] = useState<string | null>(null);
  // Esc：先關「⋯」選單，再從航線資訊回到清單，最後關閉面板；編輯旅行或正在輸入文字時不處理
  const escState = useRef({ tripMenu, selected: p.selected, editing, onClose: p.onClose, onSelect: p.onSelect, strip: !!p.placeStrip });
  escState.current = { tripMenu, selected: p.selected, editing, onClose: p.onClose, onSelect: p.onSelect, strip: !!p.placeStrip };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || p.hidden) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [role=dialog]')) return;
      const s = escState.current;
      if (s.tripMenu) setTripMenu(null);
      else if (s.editing || s.strip) return; // 地點小卡由 App 的 Esc 關閉
      else if (s.selected) s.onSelect(null);
      else s.onClose();
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, [p.hidden]);
  // 點選單外面關閉「⋯」選單
  useEffect(() => {
    if (!tripMenu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('[data-trip-menu]')) setTripMenu(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [tripMenu]);
  // 播放時鏡頭跟著飛機（預設開；記在這台裝置）
  const [follow, setFollow] = useState(() => localStorage.getItem('earth-explorer.follow-plane') !== '0');
  useEffect(() => {
    p.engine.flights.setFollow(follow);
    try {
      localStorage.setItem('earth-explorer.follow-plane', follow ? '1' : '0');
    } catch {
      /* 略過 */
    }
  }, [follow, p.engine]);
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /** 之前讀不出來、另外保留的原始內容，一起放進備份 */
  const savedCorrupt = () => {
    try {
      const c = corruptCopies(localStorage);
      return Object.keys(c).length ? c : undefined;
    } catch {
      return undefined;
    }
  };
  /** 備份：所有航線、旅行與標記存成一個 JSON 檔（下載到這台裝置，iPhone 會存到「檔案」App） */
  const backup = () => {
    const payload = { app: 'earth-explorer', kind: 'backup', version: 2, exportedAt: new Date().toISOString(), ...flights.data, markers: p.markers, unreadable: savedCorrupt() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = `earth-explorer-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  /** 還原：讀備份檔，同一筆以備份檔為準，其他保留 */
  const restore = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const d = JSON.parse(await file.text()) as { routes?: unknown; trips?: unknown; markers?: unknown };
      const flightsIn = cleanFlights(d);
      const markersIn = cleanMarkers(d.markers);
      const { routes, trips } = flightsIn.value;
      const markers = markersIn.value;
      const skipped = flightsIn.dropped + markersIn.dropped;
      if (!routes.length && !trips.length && !markers.length) {
        alert('這個檔案裡沒有航線、旅行或標記資料');
        return;
      }
      if (
        confirm(
          `從備份還原 ${trips.length} 趟旅行、${routes.length} 條自訂航線、${markers.length} 個標記？${skipped ? `\n檔案裡有 ${skipped} 處格式不對，會略過。` : ''}\n同一筆資料會以備份檔為準，其他現有資料保留。`,
        )
      ) {
        flights.importData({ routes, trips });
        if (markers.length) p.importMarkers(markers);
        setTab('trips');
        p.notify('已從備份還原', 'success');
      }
    } catch {
      alert('無法讀取這個檔案，請選擇 Earth Explorer 匯出的備份檔（.json）');
    }
  };

  // 把面板大小告訴地圖：攝影機取景時避開面板
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => {
      const visible = el.offsetParent !== null;
      root.setProperty('--flight-h', visible ? `${el.offsetHeight + 16}px` : '0px');
      root.setProperty('--flight-w', visible ? `${el.offsetWidth + 16}px` : '0px');
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.setProperty('--flight-h', '0px');
      root.setProperty('--flight-w', '0px');
    };
  }, []);

  const km = (a: string, b: string) => {
    const x = airports?.get(a);
    const y = airports?.get(b);
    return x && y ? distanceKm(x, y) : null;
  };

  // 新增的航線等它出現在地圖上之後，攝影機移過去
  const [flyTo, setFlyTo] = useState<string | null>(null);
  useEffect(() => {
    if (flyTo && p.segments.some((s) => s.id === flyTo)) {
      // App 把新航線交給地圖引擎的 effect 在這個之後才跑：等一拍再移動攝影機
      const id = flyTo;
      window.setTimeout(() => p.engine.flights.flyToSegment(id), 0);
      setFlyTo(null);
    }
  }, [flyTo, p.segments, p.engine]);

  const addRoute = () => {
    if (!from || !to || from === to) return;
    const id = flights.addRoute(from, to);
    setFlyTo(routeSegId({ id } as Parameters<typeof routeSegId>[0]));
    setTo('');
  };

  /** 刪除單條航線：不跳確認，改成提示裡給「復原」 */
  const removeRoute = (r: (typeof flights.routes)[number]) => {
    const index = flights.routes.findIndex((x) => x.id === r.id);
    flights.removeRoute(r.id);
    p.notify(`已刪除 ${r.from} → ${r.to}`, 'info', { label: '復原', run: () => flights.restoreRoute(r, index) });
  };

  const playAll = () => {
    const ids = p.segments.map((s) => s.id);
    setLastQueue(ids);
    p.engine.flights.play(ids);
  };
  const playIds = (ids: string[]) => {
    if (!ids.length) {
      p.notify('這趟旅行的航段都已隱藏，請先按眼睛圖示顯示要播放的航段');
      return;
    }
    setLastQueue(ids);
    p.engine.flights.play(ids);
  };
  const { status, index, total, currentId } = p.play;
  const current = currentId ? p.segments.find((s) => s.id === currentId) : null;
  const playing = status === 'playing';

  // 手機：開始播放就把面板收成播放列，不然飛機會被面板擋住
  useEffect(() => {
    if (playing && !editing && window.matchMedia('(max-width: 639px)').matches) setCollapsed(true);
    // 只在開始播放的那一刻收起；播放中使用者自己展開就不再收
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const onPlayPause = () => {
    if (status === 'playing') p.engine.flights.pause();
    else if (status === 'paused') p.engine.flights.resume();
    else playAll();
  };

  let body: ReactNode;
  if (editing) {
    body = (
      <TripEditor
        airports={airports}
        airlines={p.airlines}
        initial={editing === 'new' ? null : editing}
        usedColors={[...flights.routes.map((r) => r.color), ...flights.trips.map((t) => t.color)]}
        onCancel={() => setEditing(null)}
        onKeptDraft={() => p.notify('還沒儲存的旅行已留成草稿，再打開飛行路線就能接著編輯')}
        onSave={(t, changed) => {
          flights.saveTrip(t);
          setEditing(null);
          setTab('trips');
          // 存好後直接播放這趟旅行；沒改內容就不重播
          if (!changed) return;
          window.setTimeout(() => playIds(t.legs.filter((l) => !l.hidden).map((l) => legSegId(t, l))), 50);
        }}
      />
    );
  } else if (p.selected) {
    const sel = p.selected;
    body = (
      <SegmentDetail
        airlines={p.airlines}
        seg={sel}
        onBack={() => p.onSelect(null)}
        onPlay={() => playIds([sel.id])}
        onFly={() => p.engine.flights.flyToSegment(sel.id)}
      />
    );
  } else {
    body = (
      <>
        <div className="mx-3 mb-2 flex rounded-xl bg-white/5 p-0.5 text-xs">
          {(
            [
              ['search', '航線搜尋'],
              ['trips', 'My Travel Routes'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`flex-1 rounded-lg py-1.5 ${tab === k ? 'bg-white/15 text-white' : 'text-slate-300 hover:text-white'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'search' ? (
          <div className="px-3 pb-3">
            <div className="flex items-center gap-1.5">
              <AirportInput airports={airports} value={from} onChange={setFrom} placeholder="Departure 出發" label="出發機場" />
              <button
                className={iconBtn}
                onClick={() => {
                  setFrom(to);
                  setTo(from);
                }}
                aria-label="對調出發與抵達"
                title="對調"
              >
                <ArrowLeftRight className="h-4 w-4" />
              </button>
              <AirportInput airports={airports} value={to} onChange={setTo} placeholder="Destination 抵達" label="抵達機場" />
            </div>
            <p className="mt-1 text-xs text-slate-300">可輸入 IATA 三碼（TPE、NRT）、機場名稱、城市（台北、Paris）或國家</p>
            <div className="mt-2 flex gap-2">
              <button
                onClick={addRoute}
                disabled={!from || !to || from === to}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-400 py-2 text-sm font-semibold text-slate-900 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-4 w-4" /> Add Route
              </button>
              <button
                onClick={() => {
                  if (flights.routes.length && confirm(`清除全部 ${flights.routes.length} 條自訂航線？（My Travel Routes 不受影響）`)) flights.clearRoutes();
                }}
                disabled={!flights.routes.length}
                className="rounded-lg bg-white/10 px-3 py-2 text-sm hover:bg-white/20 disabled:opacity-40"
              >
                Clear Routes
              </button>
            </div>
            {from && to && from === to && <p className="mt-1 text-xs text-amber-300">出發與抵達是同一個機場</p>}

            <div className="mt-3 space-y-0.5">
              {!flights.routes.length && <p className="px-1 text-xs text-slate-300">還沒有航線。選好出發與抵達機場後按 Add Route。</p>}
              {flights.routes.map((r) => {
                const d = km(r.from, r.to);
                return (
                  <Row
                    key={r.id}
                    color={r.color}
                    hidden={r.hidden}
                    title={`${r.from} → ${r.to}`}
                    sub={d ? fmtKm(d) : '機場資料載入中'}
                    onClick={() => {
                      if (r.hidden) flights.toggleRoute(r.id);
                      p.onSelect(routeSegId(r));
                    }}
                    actions={
                      <>
                        <button className={iconBtn} onClick={() => flights.toggleRoute(r.id)} aria-label={r.hidden ? '顯示' : '隱藏'} title={r.hidden ? '顯示' : '隱藏'}>
                          {r.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                        <button className={iconBtn} onClick={() => removeRoute(r)} aria-label={`刪除 ${r.from} → ${r.to}`} title="刪除">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    }
                  />
                );
              })}
            </div>
          </div>
        ) : (
          <div className="px-3 pb-3">
            <button
              onClick={() => setEditing('new')}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-400 py-2 text-sm font-semibold text-slate-900 hover:bg-cyan-300"
            >
              {drafts.new ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {drafts.new ? '繼續編輯未儲存的旅行' : '新增旅行'}
            </button>
            <div className="mt-2 grid grid-cols-3 gap-1.5 text-xs">
              <button
                onClick={() => setPassport(true)}
                disabled={!flights.trips.length}
                className="flex items-center justify-center gap-1 rounded-lg bg-indigo-400/20 py-1.5 text-indigo-100 hover:bg-indigo-400/30 disabled:opacity-40"
              >
                <BookOpen className="h-3.5 w-3.5" /> 飛行護照
              </button>
              <button
                onClick={backup}
                disabled={!flights.trips.length && !flights.routes.length && !p.markers.length}
                title="備份航線、旅行與標記"
                className="flex items-center justify-center gap-1 rounded-lg bg-white/10 py-1.5 hover:bg-white/20 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" /> 備份
              </button>
              <button onClick={() => fileRef.current?.click()} className="flex items-center justify-center gap-1 rounded-lg bg-white/10 py-1.5 hover:bg-white/20">
                <Upload className="h-3.5 w-3.5" /> 還原
              </button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={restore} />
            </div>
            {p.markers.length > 0 && <p className="mt-1.5 px-1 text-xs text-slate-300">備份也包含地圖上的 {p.markers.length} 個標記。</p>}
            {!flights.trips.length && (
              <p className="mt-2 px-1 text-xs text-slate-300">記錄去過的旅行，例如 TPE → MNL → BNE → TPE，每一段都會畫在地球上。資料只存在這台裝置的瀏覽器裡。</p>
            )}
            <div className="mt-2 space-y-2">
              {flights.trips.map((t) => {
                const total = t.legs.reduce((s, l) => s + (km(l.from, l.to) ?? 0), 0);
                const path = [t.legs[0]?.from, ...t.legs.map((l) => l.to)].filter(Boolean).join(' → ');
                return (
                  <div key={t.id} className={`rounded-xl bg-white/5 p-1 ${t.hidden ? 'opacity-50' : ''}`}>
                    <div className="flex items-center gap-1">
                      <span className="ml-2 h-3 w-3 shrink-0 rounded-full" style={{ background: t.color, boxShadow: `0 0 8px ${t.color}` }} />
                      <div className="min-w-0 flex-1 px-1">
                        <div className="truncate text-sm text-slate-100">{t.name}</div>
                        <div className="truncate font-mono text-xs text-slate-300" title={path}>
                          {path}
                        </div>
                        <div className="text-xs text-slate-300">
                          {t.legs.length} 段 · {fmtKm(total)}
                          {drafts[t.id] && <span className="text-amber-200"> · 有未儲存的修改</span>}
                        </div>
                        <TripAirlines trip={t} airlines={p.airlines} />
                      </div>
                      <button
                        className={iconBtn}
                        onClick={() => {
                          if (t.hidden) flights.toggleTrip(t.id);
                          window.setTimeout(() => playIds(t.legs.filter((l) => !l.hidden).map((l) => legSegId(t, l))), 50);
                        }}
                        aria-label="播放這趟旅行"
                        title="播放這趟旅行"
                      >
                        <Play className="h-4 w-4" />
                      </button>
                      <button className={iconBtn} onClick={() => flights.toggleTrip(t.id)} aria-label={t.hidden ? '顯示' : '隱藏'} title={t.hidden ? '顯示' : '隱藏'}>
                        {t.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                      {/* 編輯、刪除收進「⋯」選單，避免和其他按鈕誤觸 */}
                      <div className="relative" data-trip-menu>
                        <button
                          className={iconBtn}
                          onClick={() => setTripMenu(tripMenu === t.id ? null : t.id)}
                          aria-label={`${t.name} 的更多動作`}
                          aria-expanded={tripMenu === t.id}
                          title="更多"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {tripMenu === t.id && (
                          <div className="glass absolute top-full right-0 z-40 mt-1 w-32 rounded-xl p-1 shadow-xl">
                            <button
                              onClick={() => {
                                setTripMenu(null);
                                setEditing(t);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-white/10"
                            >
                              <Pencil className="h-4 w-4" /> 編輯
                            </button>
                            <button
                              onClick={() => {
                                setTripMenu(null);
                                if (confirm(`刪除「${t.name}」？此動作無法復原。`)) {
                                  flights.removeTrip(t.id);
                                  writeDraft(t.id, null);
                                }
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-red-200 hover:bg-red-500/20"
                            >
                              <Trash2 className="h-4 w-4" /> 刪除
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {!t.hidden && (
                      <div className="mt-1 border-t border-white/5 pt-1">
                        {t.legs.map((l, i) => {
                          const d = km(l.from, l.to);
                          const al = airlineFromFlight(p.airlines, l.flight);
                          const extra = [l.flight, l.date, l.duration ? fmtDuration(l.duration) : ''].filter(Boolean).join(' · ');
                          return (
                            <Row
                              key={l.id}
                              color={t.color}
                              hidden={l.hidden}
                              title={`${i + 1}. ${l.from} → ${l.to}`}
                              sub={
                                <span className="flex items-center gap-1.5">
                                  {al && <AirlineChip airline={al} />}
                                  <span className="truncate">{[d ? fmtKm(d) : '', extra].filter(Boolean).join(' · ')}</span>
                                </span>
                              }
                              onClick={() => {
                                if (l.hidden) flights.toggleLeg(t.id, l.id);
                                p.onSelect(legSegId(t, l));
                              }}
                              actions={
                                <button
                                  className={iconBtn}
                                  onClick={() => flights.toggleLeg(t.id, l.id)}
                                  aria-label={l.hidden ? '顯示這段' : '隱藏這段'}
                                  title={l.hidden ? '顯示這段' : '隱藏這段'}
                                >
                                  {l.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                </button>
                              }
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div
      ref={ref}
      className={`glass absolute z-30 flex flex-col rounded-2xl text-slate-100 sm:inset-x-auto sm:top-[4.75rem] sm:bottom-auto sm:left-4 sm:w-[360px] sm:max-h-[calc(100vh-4.75rem-var(--attrib-h,1.5rem)-var(--status-h,2.5rem)-1.5rem-var(--night-h,0px))] 2xl:max-h-[calc(100vh-9rem)] ${
        editing
          ? // 手機上編輯旅行：整個畫面給編輯器，欄位比較不擠
            'max-sm:fixed max-sm:inset-0 max-sm:z-40 max-sm:rounded-none max-sm:bg-slate-950! max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)]'
          : // 手機：最高只長到工具列下方，不蓋住工具列
            'inset-x-3 bottom-[calc(var(--attrib-h,1.5rem)+var(--status-h,2.5rem)+var(--night-h,0px)+1rem)] max-h-[min(60dvh,calc(100dvh-var(--tool-b,0px)-var(--attrib-h,1.5rem)-var(--status-h,2.5rem)-var(--night-h,0px)-1.75rem))]'
      } ${p.hidden ? 'hidden' : ''}`}
    >
      {p.placeStrip}
      {/* 標題列＋播放控制；編輯旅行時不顯示，避免把 ✕ 當成「關閉編輯」而離開，也空出位置給欄位 */}
      {!editing && (
      <>
      <div className="flex items-center gap-1 px-3 pt-2.5 pb-2">
        <Plane className="h-4 w-4 text-cyan-300" />
        <span className="flex-1 text-sm font-semibold">飛行路線</span>
        <button className={iconBtn} onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? '展開' : '收合'} title={collapsed ? '展開' : '收合'}>
          {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
        <button className={iconBtn} onClick={p.onClose} aria-label="關閉飛行路線" title="關閉">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-white/5 p-1.5">
        <button
          onClick={onPlayPause}
          disabled={!p.segments.length}
          className="grid h-8 w-10 place-items-center rounded-lg bg-cyan-400 text-slate-900 hover:bg-cyan-300 disabled:opacity-40"
          aria-label={playing ? '暫停' : '播放'}
          title={playing ? '暫停' : status === 'paused' ? '繼續' : '依序播放全部航線'}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <button
          onClick={() => playIds(lastQueue.length && status !== 'idle' ? lastQueue : p.segments.map((s) => s.id))}
          disabled={!p.segments.length}
          className={`${iconBtn} disabled:opacity-40`}
          aria-label="重播"
          title="重播"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1 text-xs leading-tight">
          {status === 'idle' || status === 'done' ? (
            <span className="text-slate-300">
              {p.segments.length ? `${status === 'done' ? '播放完畢 · ' : ''}共 ${p.segments.length} 段航線` : '尚無顯示中的航線'}
            </span>
          ) : (
            <>
              <span className="block text-slate-300">
                {status === 'paused' ? '已暫停' : '播放中'} · 第 {index + 1}/{total} 段
              </span>
              {current && (
                <span className="block truncate font-mono text-slate-100">
                  {current.from.iata} → {current.to.iata} · {fmtKm(current.km)}
                </span>
              )}
            </>
          )}
        </div>
        <button
          onClick={() => setFollow(!follow)}
          className={`${iconBtn} ${follow ? 'bg-cyan-400/20 text-cyan-200' : ''}`}
          aria-pressed={follow}
          aria-label="鏡頭跟著飛機"
          title={follow ? '鏡頭跟著飛機（開）' : '鏡頭跟著飛機（關）'}
        >
          <Video className="h-4 w-4" />
        </button>
        {status !== 'idle' && (
          <button onClick={() => p.engine.flights.stop()} className="rounded-lg bg-white/10 px-2 py-1 text-xs hover:bg-white/20">
            停止
          </button>
        )}
      </div>
      </>
      )}

      {(!collapsed || editing) && (
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
          {p.airportsError && (
            <p className="mx-3 mb-2 rounded-lg bg-red-500/15 px-2 py-1 text-xs text-red-200">機場資料載入失敗，請檢查網路後重新打開此面板。</p>
          )}
          {body}
          {passport && (
            <PassportDialog trips={flights.trips} airports={airports} airlines={p.airlines} onClose={() => setPassport(false)} />
          )}
          <p className="px-3 pb-2 text-xs text-slate-300">
            機場資料：
            <a href="https://ourairports.com/data/" target="_blank" rel="noopener" className="underline">
              OurAirports
            </a>
            （公共領域）
          </p>
        </div>
      )}
    </div>
  );
}
