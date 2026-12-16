/**
 * 機場資料：OurAirports（https://ourairports.com/data/，公共領域）。
 * public/airports.json 由 scripts/build-airports.py 產生，只收有 IATA 三碼的機場，約 5,300 筆。
 * 第一次打開飛行路線功能時才下載（gzip 後約 150 KB），之後 service worker 會快取。
 */
import { EN_AIRPORT_ALIASES, ZH_AIRPORT_ALIASES } from './zhAirportNames';

export interface Airport {
  iata: string;
  name: string;
  city: string;
  /** ISO 3166-1 國家代碼 */
  country: string;
  lat: number;
  lon: number;
  /** 3.5 大型（有定期航班）… 1.5 小型；排序用 */
  rank: number;
}

type Row = [string, string, string, string, number, number, number];

let db: Promise<Map<string, Airport>> | null = null;

export function loadAirports(): Promise<Map<string, Airport>> {
  if (!db) {
    db = fetch(`${import.meta.env.BASE_URL}airports.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`airports ${r.status}`);
        return r.json() as Promise<Row[]>;
      })
      .then((rows) => {
        const m = new Map<string, Airport>();
        for (const [iata, name, city, country, lat, lon, rank] of rows) m.set(iata, { iata, name, city, country, lat, lon, rank });
        return m;
      });
    db.catch(() => (db = null));
  }
  return db;
}

const zhRegion = (() => {
  try {
    return new Intl.DisplayNames(['zh-Hant-TW'], { type: 'region' });
  } catch {
    return null;
  }
})();
const countryCache = new Map<string, string>();

/** 國家代碼 → 繁體中文國名（瀏覽器內建翻譯，例如 TW → 台灣、JP → 日本） */
export function countryName(code: string): string {
  let v = countryCache.get(code);
  if (v === undefined) {
    try {
      v = zhRegion?.of(code) ?? code;
    } catch {
      v = code;
    }
    countryCache.set(code, v);
  }
  return v;
}

/** 城市名稱去掉括號裡的補充說明，例如 "Taipei (Songshan)" → "Taipei" */
export const shortCity = (a: Airport) => a.city.replace(/\s*\(.*\)\s*/, '').trim() || a.name;

const norm = (s: string) => s.trim().toLowerCase().replace(/臺/g, '台');

/**
 * 搜尋機場：IATA 三碼、機場名稱、城市（英文或常見中文名）、國家。
 * 排序：IATA 完全相符 > 中文城市名 > IATA 開頭 > 城市開頭 > 名稱開頭 > 包含 > 國家；同分時大機場優先。
 */
export function searchAirports(all: Map<string, Airport>, query: string, limit = 8): Airport[] {
  const q = norm(query);
  if (!q) return [];
  const qu = q.toUpperCase();
  const scores = new Map<string, number>();
  const bump = (code: string, s: number) => {
    const a = all.get(code);
    if (!a) return;
    const v = s + a.rank;
    if (v > (scores.get(code) ?? 0)) scores.set(code, v);
  };

  for (const [zh, codes] of [...ZH_AIRPORT_ALIASES, ...EN_AIRPORT_ALIASES]) {
    const z = norm(zh);
    const exact = z === q;
    if (exact || z.startsWith(q) || (q.length >= 2 && z.includes(q))) {
      codes.forEach((c, i) => bump(c, (exact ? 900 : 600) - i * 5));
    }
  }

  const ascii = /^[\x20-\x7e]+$/.test(q);
  for (const a of all.values()) {
    if (ascii) {
      if (a.iata === qu) bump(a.iata, 1000);
      else if (q.length <= 3 && a.iata.startsWith(qu)) bump(a.iata, 500);
      const city = a.city.toLowerCase();
      const name = a.name.toLowerCase();
      if (q.length >= 2) {
        if (city.startsWith(q)) bump(a.iata, 400);
        else if (name.startsWith(q) || name.includes(` ${q}`)) bump(a.iata, 300);
        else if (q.length >= 3 && (city.includes(q) || name.includes(q))) bump(a.iata, 150);
      }
    }
    if (q.length >= 2) {
      const c = norm(countryName(a.country));
      if (c === q || (!ascii && c.startsWith(q))) bump(a.iata, 50);
    }
  }

  return [...scores.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, limit)
    .map(([c]) => all.get(c)!);
}

/** 單一名稱 → 機場：IATA 三碼、或中英文城市別名（取主要機場） */
export function resolveAirport(all: Map<string, Airport>, token: string): Airport | null {
  const t = token.trim();
  if (/^[A-Za-z]{3}$/.test(t) && all.has(t.toUpperCase())) return all.get(t.toUpperCase())!;
  const n = norm(t);
  for (const [name, codes] of [...ZH_AIRPORT_ALIASES, ...EN_AIRPORT_ALIASES]) {
    if (norm(name) === n) {
      const a = codes.map((c) => all.get(c)).find(Boolean);
      if (a) return a;
    }
  }
  // 再比對 OurAirports 的城市名（英文，例如 Brisbane、Manila），同名取最大的機場
  let best: Airport | null = null;
  for (const a of all.values()) {
    if (norm(shortCity(a)) === n && (!best || a.rank > best.rank)) best = a;
  }
  return best;
}

/**
 * 快速輸入整段行程：「TPE MNL BNE TPE」「台北 → 馬尼拉 → 布里斯本」「Tokyo, Taipei」都可以。
 * 有箭頭、逗號或「-」就依它們切開（英文城市名可以有空白，例如 New York），否則依空白切。
 * 城市名取主要機場（台北 → TPE）；回傳找不到的名稱，讓畫面提示。
 */
export function parseItinerary(all: Map<string, Airport>, text: string): { codes: string[]; unknown: string[] } {
  const t = text.trim();
  const parts = /[→>,，、\-]/.test(t) ? t.split(/\s*(?:→|->|>|,|，|、|-)\s*/) : t.split(/\s+/);
  const codes: string[] = [];
  const unknown: string[] = [];
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    const a = resolveAirport(all, p);
    if (a) codes.push(a.iata);
    else unknown.push(p);
  }
  return { codes, unknown };
}
