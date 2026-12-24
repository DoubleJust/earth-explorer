import { Check, KeyRound, Loader2, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FlightLeg } from '../hooks/useFlights';
import {
  AERODATABOX_SIGNUP,
  FLIGHT_RE,
  lookupFlight,
  setLookupKey,
  type FlightInfo,
} from '../lib/flightLookup';
import { lookupKeyOf } from '../lib/records';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 航班查詢的金鑰設定（行程編輯畫面上方，一行；按下展開設定卡） */
export function LookupKeyBar({ hasKey, onChange }: { hasKey: boolean; onChange: (has: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const save = () => {
    setLookupKey(value.trim());
    setValue('');
    setOpen(false);
    onChange(!!value.trim());
  };
  const clear = () => {
    setLookupKey('');
    setOpen(false);
    onChange(false);
  };

  return (
    <div className="rounded-xl bg-white/5 p-2 text-xs">
      <div className="flex items-center gap-1.5">
        <KeyRound className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
        <span className="min-w-0 flex-1 text-slate-300">
          {hasKey ? '航班查詢已開啟：填航班號與日期會自動帶入機場與時間' : '填航班號與日期就自動帶入機場與時間（需要免費金鑰）'}
        </span>
        <button onClick={() => setOpen(!open)} className="shrink-0 rounded-lg bg-white/10 px-2 py-1 hover:bg-white/20" aria-expanded={open}>
          {hasKey ? '變更' : '設定'}
        </button>
      </div>
      {open && (
        <div className="mt-2 space-y-1.5 text-slate-300">
          <ol className="list-decimal space-y-0.5 pl-4">
            <li>
              到{' '}
              <a href={AERODATABOX_SIGNUP} target="_blank" rel="noreferrer" className="text-cyan-300 underline">
                RapidAPI 的 AeroDataBox
              </a>{' '}
              註冊並訂閱免費的 Basic 方案（每月約 200 次查詢）。
            </li>
            <li>複製 X-RapidAPI-Key，貼到下面。</li>
          </ol>
          <div className="flex gap-1.5">
            <input
              type="password"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && value.trim() && save()}
              placeholder={hasKey ? '貼上新的金鑰' : 'X-RapidAPI-Key'}
              aria-label="AeroDataBox 金鑰"
              autoComplete="off"
              className="min-w-0 flex-1 rounded-lg bg-white/10 px-2 py-1 font-mono text-slate-100 placeholder:text-slate-400 focus:ring-1 focus:ring-cyan-300/60 focus:outline-none"
            />
            <button onClick={save} disabled={!value.trim()} className="shrink-0 rounded-lg bg-cyan-400 px-3 font-semibold text-slate-900 disabled:opacity-40">
              儲存
            </button>
          </div>
          <p>
            金鑰只存在這台裝置，不會放進備份檔。查詢時只送出航班號與日期給 AeroDataBox；同一班 7 天內重查不會再用掉額度。
          </p>
          {hasKey && (
            <button onClick={clear} className="text-red-300 underline">
              移除金鑰
            </button>
          )}
        </div>
      )}
    </div>
  );
}

type Status =
  | { kind: 'idle' }
  | { kind: 'waiting' }
  | { kind: 'loading' }
  | { kind: 'done'; info: FlightInfo }
  | { kind: 'choose'; flights: FlightInfo[] }
  | { kind: 'error'; message: string };

/**
 * 一段航程的航班查詢：航班號或日期改了之後自動查（停手 1.2 秒才送，避免打字途中浪費額度），
 * 也可以按放大鏡手動查。只有一筆結果直接帶入；同一個班號有多段（經停）時讓使用者選。
 */
export function LegLookup({
  leg,
  hasKey,
  onApply,
  onBusy,
}: {
  leg: FlightLeg;
  hasKey: boolean;
  onApply: (p: Partial<FlightLeg>) => void;
  /** 等待或正在查詢：這時候先不要讓使用者儲存 */
  onBusy: (busy: boolean) => void;
}) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const flight = (leg.flight ?? '').replace(/\s+/g, '');
  const date = leg.date ?? '';
  const ready = hasKey && FLIGHT_RE.test(flight) && DATE_RE.test(date);
  const key = lookupKeyOf(flight, date);
  // 打開編輯畫面時已經填好的航班與日期不自動查（不然每次編輯舊行程都會用掉額度）；改過之後就算改回來也要重查
  const initial = useRef(leg.from && leg.to ? key : '');
  const changed = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const applyRef = useRef(onApply);
  applyRef.current = onApply;

  const apply = (info: FlightInfo) => {
    applyRef.current({ from: info.from, to: info.to, time: info.depart, arrive: info.arrive, duration: info.minutes || undefined, auto: key });
    setStatus({ kind: 'done', info });
  };

  const timer = useRef(0);
  const run = async (manual: boolean) => {
    // 手動查詢時取消還在等的自動查詢，否則會連送兩次、撞到每秒 1 次的限制
    window.clearTimeout(timer.current);
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setStatus({ kind: 'loading' });
    try {
      const r = await lookupFlight(flight, date, ctl.signal, manual);
      if (ctl.signal.aborted) return;
      if (!r.ok) setStatus({ kind: 'error', message: r.message });
      else if (r.flights.length === 1) apply(r.flights[0]);
      else setStatus({ kind: 'choose', flights: r.flights });
    } catch {
      /* 被新的查詢取代 */
    }
  };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    // 航班號或日期改了：還在查的舊結果作廢，不要蓋到新的內容上
    abort.current?.abort();
    if (key !== initial.current) changed.current = true;
    if (!ready || !changed.current) {
      setStatus({ kind: 'idle' });
      return;
    }
    setStatus({ kind: 'waiting' });
    timer.current = window.setTimeout(() => void runRef.current(false), 1200);
    return () => window.clearTimeout(timer.current);
  }, [ready, key]);

  const busy = status.kind === 'waiting' || status.kind === 'loading';
  const busyRef = useRef(onBusy);
  busyRef.current = onBusy;
  useEffect(() => {
    busyRef.current(busy);
    return () => busyRef.current(false);
  }, [busy]);

  useEffect(() => () => abort.current?.abort(), []);

  if (!hasKey) return null;
  return (
    <div className="mt-1.5 text-xs" aria-live="polite">
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          onClick={() => void run(true)}
          disabled={!ready || status.kind === 'loading'}
          className="flex shrink-0 items-center gap-1 rounded-lg bg-white/10 px-2 py-1 hover:bg-white/20 disabled:opacity-40"
          aria-label="用航班號與日期查詢"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          查詢航班
        </button>
        <span className="min-w-0 truncate text-slate-300">
          {status.kind === 'idle' && (ready ? '' : '填航班號與日期後自動查詢')}
          {busy && '查詢中…'}
          {status.kind === 'done' && (
            <span className="text-emerald-300">
              <Check className="mr-0.5 inline h-3.5 w-3.5" />
              {status.info.from} {status.info.depart} → {status.info.to} {status.info.arrive}
            </span>
          )}
          {status.kind === 'choose' && '這個班號有多段，請選一段：'}
        </span>
      </div>
      {/* 錯誤訊息較長，放在下一行完整顯示，不截斷 */}
      {status.kind === 'error' && <p className="mt-1 break-words text-amber-200">{status.message}</p>}
      {status.kind === 'choose' && (
        <div className="mt-1 flex flex-col gap-1">
          {status.flights.map((f) => (
            <button key={`${f.from}-${f.to}-${f.depart}`} onClick={() => apply(f)} className="rounded-lg bg-white/10 px-2 py-1 text-left font-mono hover:bg-white/20">
              {f.from} {f.depart} → {f.to} {f.arrive}
              <span className="ml-1.5 font-sans text-slate-300">
                {f.fromName} → {f.toName}
              </span>
            </button>
          ))}
        </div>
      )}
      {(status.kind === 'done' || status.kind === 'choose') && <p className="mt-0.5 text-slate-400">航班資料：AeroDataBox（表定時間）</p>}
    </div>
  );
}
