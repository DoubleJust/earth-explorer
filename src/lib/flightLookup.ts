/**
 * 用航班號＋日期查出發／抵達機場與表定時間（AeroDataBox，經 RapidAPI）。
 *
 * - 金鑰由使用者自己申請，只存在這台裝置的 localStorage，不寫進程式碼
 *   （AeroDataBox 條款禁止把金鑰公開在 GitHub 原始碼裡）；備份檔也不包含金鑰。
 * - 查詢時送出的只有航班號與日期。
 * - 結果在本機快取最多 7 天（條款對快取的上限），同一班重複查不會再用掉額度。
 * - RapidAPI 允許瀏覽器直接呼叫（CORS），不需要後端。
 */

import { joinArrive } from './tripEdit';

const KEY_STORAGE = 'earth-explorer.aerodatabox-key';
const CACHE_STORAGE = 'earth-explorer.flight-lookup-cache.v1';
const CACHE_MS = 7 * 24 * 3600_000;
const HOST = 'aerodatabox.p.rapidapi.com';

export const AERODATABOX_SIGNUP = 'https://rapidapi.com/aedbx-aedbx/api/aerodatabox';

export function getLookupKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function setLookupKey(key: string) {
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* 存不了就只在這次開啟有效 */
  }
}

export interface FlightInfo {
  from: string;
  to: string;
  fromName: string;
  toName: string;
  /** 出發當地日期 YYYY-MM-DD */
  date: string;
  /** 表定起飛（出發地當地 HH:mm） */
  depart: string;
  /** 表定抵達（抵達地當地 HH:mm，跨日加 +1；向東跨換日線可能是前一天，加 -1） */
  arrive: string;
  /** 表定飛行時間（分鐘） */
  minutes: number;
  airline: string;
  number: string;
}

export type LookupResult =
  | { ok: true; flights: FlightInfo[] }
  | { ok: false; reason: 'no-key' | 'bad-key' | 'quota' | 'not-found' | 'network' | 'format'; message: string };

/** 航班號：2 碼航空公司（字母或數字）＋ 1–4 位數字，可加一個字母結尾 */
export const FLIGHT_RE = /^[A-Z0-9]{2}\s?\d{1,4}[A-Z]?$/;

interface TimeParts {
  date: string;
  hm: string;
  utcMs: number;
}

/** AeroDataBox 的時間像 "2027-01-02 11:00+07:00"、"2027-01-02 04:00Z"；Safari 解析不了空白格式，自己拆 */
function parseTime(local?: string, utc?: string): TimeParts | null {
  const re = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/;
  const l = local?.match(re);
  const u = utc?.match(re);
  if (!l || !u) return null;
  return {
    date: `${l[1]}-${l[2]}-${l[3]}`,
    hm: `${l[4]}:${l[5]}`,
    utcMs: Date.UTC(+u[1], +u[2] - 1, +u[3], +u[4], +u[5]),
  };
}

interface ApiEnd {
  airport?: { iata?: string | null; name?: string; municipalityName?: string };
  scheduledTime?: { local?: string; utc?: string };
}
interface ApiFlight {
  number?: string;
  departure?: ApiEnd;
  arrival?: ApiEnd;
  airline?: { name?: string };
  codeshareStatus?: string;
}

export function parseFlights(data: unknown): FlightInfo[] {
  if (!Array.isArray(data)) return [];
  const out: FlightInfo[] = [];
  const seen = new Set<string>();
  // 共用班號（codeshare）是同一架飛機的另一個編號：有實際營運的那筆就只留那筆
  const all = data as ApiFlight[];
  const operated = all.filter((f) => f.codeshareStatus !== 'IsCodeshared');
  for (const f of operated.length ? operated : all) {
    const dep = parseTime(f.departure?.scheduledTime?.local, f.departure?.scheduledTime?.utc);
    const arr = parseTime(f.arrival?.scheduledTime?.local, f.arrival?.scheduledTime?.utc);
    const from = f.departure?.airport?.iata ?? '';
    const to = f.arrival?.airport?.iata ?? '';
    if (!dep || !arr || !from || !to) continue;
    const dayDiff = Math.round((Date.parse(arr.date) - Date.parse(dep.date)) / 86_400_000);
    const info: FlightInfo = {
      from,
      to,
      fromName: f.departure?.airport?.municipalityName || f.departure?.airport?.name || from,
      toName: f.arrival?.airport?.municipalityName || f.arrival?.airport?.name || to,
      date: dep.date,
      depart: dep.hm,
      arrive: joinArrive(arr.hm, dayDiff)!,
      minutes: Math.max(0, Math.round((arr.utcMs - dep.utcMs) / 60_000)),
      airline: f.airline?.name ?? '',
      number: (f.number ?? '').replace(/\s+/g, ''),
    };
    const k = `${info.from}-${info.to}-${info.depart}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(info);
  }
  return out;
}

type Cache = Record<string, { t: number; flights: FlightInfo[] }>;
function readCache(): Cache {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_STORAGE) ?? '{}') as Cache;
    const now = Date.now();
    for (const k of Object.keys(c)) if (now - c[k].t > CACHE_MS) delete c[k];
    return c;
  } catch {
    return {};
  }
}
function writeCache(c: Cache) {
  try {
    localStorage.setItem(CACHE_STORAGE, JSON.stringify(c));
  } catch {
    /* 快取存不了不影響查詢 */
  }
}

export function cachedLookup(flight: string, date: string): FlightInfo[] | null {
  return readCache()[`${flight}|${date}`]?.flights ?? null;
}

/** 免費方案限制每秒 1 次：所有查詢排隊，兩次之間至少隔這麼久 */
const MIN_GAP_MS = 1300;
let nextSlot = 0;
async function waitTurn(signal?: AbortSignal) {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
  // 排隊時已經被新的查詢取代：不要送出，免得白白用掉額度
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
}

/** 網路卡住時最多等 15 秒，編輯畫面才不會一直停在「查詢中」 */
function withTimeout(signal?: AbortSignal): AbortSignal {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), 15_000);
  const stop = () => {
    clearTimeout(t);
    c.abort(new DOMException('aborted', 'AbortError'));
  };
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  return c.signal;
}

/** RapidAPI 的錯誤內容像 {"message":"You have exceeded the MONTHLY quota ..."} */
async function serverMessage(res: Response): Promise<string> {
  try {
    const m = (JSON.parse(await res.text()) as { message?: unknown }).message;
    return typeof m === 'string' ? m.slice(0, 160) : '';
  } catch {
    return '';
  }
}

export async function lookupFlight(flightRaw: string, date: string, signal?: AbortSignal, manual = false): Promise<LookupResult> {
  const flight = flightRaw.replace(/\s+/g, '').toUpperCase();
  const cacheKey = `${flight}|${date}`;
  const cache = readCache();
  const notFound: LookupResult = { ok: false, reason: 'not-found', message: `查不到 ${flight} 在 ${date} 的班次` };
  const hit = cache[cacheKey];
  // 手動按查詢時，之前「查不到」的紀錄不算數：班表可能後來才公布
  if (hit && (hit.flights.length || !manual)) return hit.flights.length ? { ok: true, flights: hit.flights } : notFound;

  const key = getLookupKey();
  if (!key) return { ok: false, reason: 'no-key', message: '還沒設定 AeroDataBox 金鑰' };

  const request = async () => {
    await waitTurn(signal);
    return fetch(
      `https://${HOST}/flights/Number/${encodeURIComponent(flight)}/${date}?dateLocalRole=Departure&withAircraftImage=false&withLocation=false`,
      { headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': HOST }, signal: withTimeout(signal) },
    );
  };
  let res: Response;
  try {
    res = await request();
    if (res.status === 429) {
      // 429 有兩種：額度用完（重試沒用）、查太快（等一下再試一次）
      let msg = await serverMessage(res);
      if (!/quota|monthly/i.test(msg)) {
        res = await request();
        if (res.status === 429) msg = await serverMessage(res);
      }
      if (res.status === 429) {
        const monthly = /quota|monthly/i.test(msg);
        const text = monthly ? '這個月的免費查詢次數用完了' : '查詢太頻繁，被航班資料服務擋下，請等一分鐘再按「查詢航班」';
        return { ok: false, reason: 'quota', message: msg ? `${text}（服務訊息：${msg}）` : text };
      }
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return { ok: false, reason: 'network', message: '連不上航班資料服務，請檢查網路' };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: 'bad-key', message: '金鑰無效，或還沒在 RapidAPI 訂閱 AeroDataBox（免費方案也要按訂閱）' };
  if (res.status === 204 || res.status === 404) {
    cache[cacheKey] = { t: Date.now(), flights: [] };
    writeCache(cache);
    return notFound;
  }
  if (!res.ok) return { ok: false, reason: 'network', message: `航班資料服務回應錯誤（${res.status}）` };

  let flights: FlightInfo[];
  try {
    flights = parseFlights(await res.json());
  } catch {
    return { ok: false, reason: 'format', message: '航班資料格式無法解讀' };
  }
  cache[cacheKey] = { t: Date.now(), flights };
  writeCache(cache);
  if (!flights.length) return notFound;
  return { ok: true, flights };
}
