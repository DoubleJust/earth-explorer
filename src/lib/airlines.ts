/**
 * 航空公司：航班編號（例如 BR198、JX 800、EVA198）→ 航空公司名稱與 logo。
 * 名稱資料：OpenFlights airlines.dat（ODbL）＋手動更新的現役航空公司（scripts/build-airlines.py）。
 * Logo：pics.avs.io 圖片服務（只送出兩碼航空公司代碼，不含任何個人資料）。
 */
export interface Airline {
  iata: string;
  name: string;
  icao: string;
}

let db: Promise<{ byIata: Map<string, Airline>; byIcao: Map<string, Airline> }> | null = null;

export function loadAirlines() {
  if (!db) {
    db = fetch(`${import.meta.env.BASE_URL}airlines.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`airlines ${r.status}`);
        return r.json() as Promise<Record<string, [string, string]>>;
      })
      .then((data) => {
        const byIata = new Map<string, Airline>();
        const byIcao = new Map<string, Airline>();
        for (const [iata, [name, icao]] of Object.entries(data)) {
          const a = { iata, name, icao };
          byIata.set(iata, a);
          if (icao && !byIcao.has(icao)) byIcao.set(icao, a);
        }
        return { byIata, byIcao };
      });
    db.catch(() => (db = null));
  }
  return db;
}

export type AirlineDb = Awaited<ReturnType<typeof loadAirlines>>;

/** 航班編號正規化：去空白與連字號、轉大寫 */
export const normFlight = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

/** 由航班編號找航空公司：先試 ICAO 三碼（EVA198），再試 IATA 兩碼（BR198、5J812） */
export function airlineFromFlight(dbs: AirlineDb | null, flight: string | undefined): Airline | null {
  if (!dbs || !flight) return null;
  const f = normFlight(flight);
  const icao = /^([A-Z]{3})(\d{1,4}[A-Z]?)$/.exec(f);
  if (icao && dbs.byIcao.has(icao[1])) return dbs.byIcao.get(icao[1])!;
  const iata = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(f);
  if (iata && /[A-Z]/.test(iata[1])) return dbs.byIata.get(iata[1]) ?? null;
  return null;
}

/** 航空公司 logo（寬版字標，透明背景，建議放在白底上） */
export const airlineLogoUrl = (iata: string) => `https://pics.avs.io/200/70/${iata}.png`;
