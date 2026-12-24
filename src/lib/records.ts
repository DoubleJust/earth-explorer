/**
 * 使用者紀錄（航線、旅行、標記）的格式檢查。讀取 localStorage 與還原備份都走這裡：
 * 壞掉的欄位或項目會被略過並計數，不會讓畫面當掉，也不會讓備份檔裡的內容被當成程式執行。
 */
import type { FlightLeg, QuickRoute, Stored, Trip } from '../hooks/useFlights';
import type { Marker } from './engine';

export const FLIGHTS_KEY = 'earth-explorer.flights.v1';
export const MARKERS_KEY = 'earth-explorer.markers.v1';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
const isIata = (v: unknown): v is string => typeof v === 'string' && /^[A-Z0-9]{3}$/.test(v);
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const DEFAULT_COLOR = '#38bdf8';

/** 有值但格式不對時記一筆 */
class Counter {
  n = 0;
  /** 選填欄位：沒填（undefined／null／空字串）不算錯 */
  opt<T>(v: unknown, ok: (v: unknown) => v is T): T | undefined {
    if (v === undefined || v === null || v === '') return undefined;
    if (ok(v)) return v;
    this.n++;
    return undefined;
  }
  color(v: unknown) {
    if (isColor(v)) return v;
    this.n++;
    return DEFAULT_COLOR;
  }
}
const matches = (re: RegExp) => (v: unknown): v is string => typeof v === 'string' && re.test(v);
const isText = (max: number) => (v: unknown): v is string => typeof v === 'string' && v.length <= max;
const isDate = matches(/^\d{4}-\d{2}-\d{2}$/);
const isTime = matches(/^\d{2}:\d{2}$/);
/** 抵達時間：HH:mm，跨日加 +1、+2 或 -1 */
const isArrive = matches(/^\d{2}:\d{2}([+-]\d)?$/);
const isMinutes = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100_000;

/** 自動帶入的資料是哪一班的（航班號｜日期） */
export const lookupKeyOf = (flight?: string, date?: string) => `${(flight ?? '').replace(/\s+/g, '').toUpperCase()}|${date ?? ''}`;

/** 把清單裡重複的 id 濾掉，否則畫面上兩筆會互相干擾 */
function list<T extends { id: string }>(raw: unknown, c: Counter, make: (o: Obj) => T | null): T[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    c.n++;
    return [];
  }
  const out = new Map<string, T>();
  for (const x of raw) {
    const v = isObj(x) && isId(x.id) ? make(x) : null;
    if (v && !out.has(v.id)) out.set(v.id, v);
    else c.n++;
  }
  return [...out.values()];
}

function leg(o: Obj, c: Counter): FlightLeg | null {
  if (!isIata(o.from) || !isIata(o.to)) return null;
  const flight = c.opt(o.flight, isText(20));
  const date = c.opt(o.date, isDate);
  const arrive = c.opt(o.arrive, isArrive);
  // 舊版沒有記是哪一班帶入的；那時抵達時間只可能來自航班查詢
  const auto = typeof o.auto === 'string' ? o.auto : arrive ? lookupKeyOf(flight, date) : undefined;
  return {
    ...o,
    id: o.id as string,
    from: o.from,
    to: o.to,
    flight,
    date,
    time: c.opt(o.time, isTime),
    arrive,
    duration: c.opt(o.duration, isMinutes),
    auto,
    hidden: o.hidden === true,
  };
}

export function cleanFlights(raw: unknown): { value: Stored; dropped: number } {
  const c = new Counter();
  if (!isObj(raw)) return { value: { routes: [], trips: [] }, dropped: 1 };
  const routes = list<QuickRoute>(raw.routes, c, (o) =>
    isIata(o.from) && isIata(o.to) ? { ...o, id: o.id as string, from: o.from, to: o.to, color: c.color(o.color), hidden: o.hidden === true } : null,
  );
  const trips = list<Trip>(raw.trips, c, (o) => {
    if (!Array.isArray(o.legs)) return null;
    const legs = list<FlightLeg>(o.legs, c, (l) => leg(l, c));
    if (!legs.length) return null;
    return {
      ...o,
      id: o.id as string,
      name: c.opt(o.name, isText(500)) ?? `${legs[0].from} 旅行`,
      color: c.color(o.color),
      legs,
      hidden: o.hidden === true,
      createdAt: typeof o.createdAt === 'number' && Number.isFinite(o.createdAt) ? o.createdAt : 0,
    };
  });
  return { value: { routes, trips }, dropped: c.n };
}

export function cleanMarkers(raw: unknown): { value: Marker[]; dropped: number } {
  const c = new Counter();
  const value = list<Marker>(raw, c, (o) => {
    const { lat, lon } = o;
    if (typeof lat !== 'number' || typeof lon !== 'number' || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 720)) return null;
    return {
      ...o,
      id: o.id as string,
      name: c.opt(o.name, isText(500)) ?? '標記',
      lat,
      lon: Math.abs(lon) <= 180 ? lon : ((((lon + 180) % 360) + 360) % 360) - 180,
      height: typeof o.height === 'number' && Number.isFinite(o.height) ? o.height : 0,
      color: c.color(o.color),
      note: c.opt(o.note, isText(5000)),
      createdAt: typeof o.createdAt === 'number' && Number.isFinite(o.createdAt) ? o.createdAt : 0,
    };
  });
  return { value, dropped: c.n };
}

/** 合併：同一個 id 以 incoming 為準，其他保留 */
export function mergeById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const m = new Map(current.map((x) => [x.id, x]));
  for (const x of incoming) m.set(x.id, x);
  return [...m.values()];
}
