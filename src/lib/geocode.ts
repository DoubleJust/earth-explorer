import { URLS } from './config';

/**
 * 地理編碼：主要用 OpenStreetMap Nominatim（免金鑰），失敗時改用 Photon（komoot，免金鑰）。
 * Nominatim 使用規範：每秒最多 1 次請求、不可做「邊打字邊查」的自動完成，
 * 所以這裡只在按下 Enter / 點擊時查詢，並在程式內節流。
 */

export interface GeoResult {
  id: string;
  name: string;
  detail: string;
  lat: number;
  lon: number;
  /** [west, south, east, north]（度） */
  bbox?: [number, number, number, number];
  kind?: string;
}

export interface ReverseResult {
  name: string;
  detail: string;
  country?: string;
}

const LANG = 'zh-TW,zh,en';
const TIMEOUT_MS = 8000;

export class GeocodeError extends Error {}

let lastNominatimCall = 0;
async function nominatimSlot(signal?: AbortSignal) {
  const wait = lastNominatimCall + 1100 - Date.now();
  lastNominatimCall = Math.max(Date.now(), lastNominatimCall + 1100);
  if (wait > 0) {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, wait);
      signal?.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  }
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) throw new GeocodeError('目前沒有網路連線');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('Timeout', 'TimeoutError')), TIMEOUT_MS);
  const onAbort = () => ctrl.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new GeocodeError(`服務回應 ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** 「25.03, 121.56」這類直接輸入的座標 */
export function parseCoordinates(q: string): GeoResult | null {
  const m = q.trim().match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { id: `coord:${lat},${lon}`, name: `${lat}, ${lon}`, detail: '座標', lat, lon, kind: 'coordinate' };
}

interface NominatimItem {
  place_id: number;
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  boundingbox?: [string, string, string, string]; // south, north, west, east
  type?: string;
  addresstype?: string;
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_id?: number;
    name?: string;
    city?: string;
    state?: string;
    country?: string;
    osm_value?: string;
    extent?: [number, number, number, number]; // minLon, maxLat, maxLon, minLat
  };
}

async function searchNominatim(q: string, signal?: AbortSignal): Promise<GeoResult[]> {
  await nominatimSlot(signal);
  const url = `${URLS.nominatim}/search?format=jsonv2&limit=10&dedupe=1&accept-language=${LANG}&q=${encodeURIComponent(q)}`;
  const items = await fetchJson<NominatimItem[]>(url, signal);
  return items.map((it) => {
    const bb = it.boundingbox?.map(Number);
    return {
      id: `n:${it.place_id}`,
      name: it.name || it.display_name.split(',')[0],
      detail: it.display_name,
      lat: Number(it.lat),
      lon: Number(it.lon),
      bbox: bb && bb.every(Number.isFinite) ? [bb[2], bb[0], bb[3], bb[1]] : undefined,
      kind: it.addresstype ?? it.type,
    };
  });
}

async function searchPhoton(q: string, signal?: AbortSignal, placesOnly = false): Promise<GeoResult[]> {
  const url = `${URLS.photon}/api/?limit=6&q=${encodeURIComponent(q)}${placesOnly ? '&osm_tag=place' : ''}`;
  const data = await fetchJson<{ features: PhotonFeature[] }>(url, signal);
  return data.features.map((f, i) => {
    const p = f.properties;
    const [lon, lat] = f.geometry.coordinates;
    return {
      id: `p:${p.osm_id ?? i}`,
      name: p.name ?? p.city ?? p.country ?? q,
      detail: [p.name, p.city, p.state, p.country].filter(Boolean).join(', '),
      lat,
      lon,
      bbox: p.extent ? [p.extent[0], p.extent[3], p.extent[2], p.extent[1]] : undefined,
      kind: p.osm_value,
    };
  });
}

/** 行政區、城市層級（搜尋同名時優先：搜「京都」先到京都市，不是京都車站） */
const SETTLEMENT = new Set(['country', 'state', 'province', 'region', 'city', 'town', 'municipality', 'county', 'village', 'city_district', 'island', 'archipelago']);

const nearKm = (a: GeoResult, b: GeoResult) => {
  const dLat = (a.lat - b.lat) * 111;
  const dLon = (a.lon - b.lon) * 111 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
};

/**
 * 合併結果：
 * 1. 名稱以查詢字開頭的城市／行政區排最前（Nominatim 有時只回傳同名車站，另用 Photon 補城市候選）。
 * 2. 同類、相距 1 km 內的重複項目（同一個車站的多個入口、中英文名各一筆）只留一筆。
 */
function mergeResults(q: string, main: GeoResult[], places: GeoResult[]): GeoResult[] {
  const norm = (s: string) => s.toLowerCase().replace(/[臺]/g, '台').replace(/\s+/g, '');
  const qq = norm(q);
  const matches = (r: GeoResult) => norm(r.name).startsWith(qq) || norm(r.name.split('/')[0]).startsWith(qq);
  const isPlace = (r: GeoResult) => SETTLEMENT.has(r.kind ?? '');
  const ordered = [
    ...main.filter((r) => isPlace(r) && matches(r)),
    ...places.filter((r) => isPlace(r) && matches(r)).slice(0, 2),
    ...main.filter((r) => !(isPlace(r) && matches(r))),
  ];
  const out: GeoResult[] = [];
  for (const r of ordered) {
    const dup = out.some((o) => (o.kind === r.kind || norm(o.name) === norm(r.name)) && nearKm(o, r) < 1);
    if (!dup) out.push(r);
  }
  return out.slice(0, 6);
}

export async function searchPlaces(q: string, signal?: AbortSignal): Promise<GeoResult[]> {
  const coord = parseCoordinates(q);
  if (coord) return [coord];
  // 城市候選（Photon，只取地名類）與主要搜尋同時進行；城市候選失敗不影響主要結果
  const places = searchPhoton(q, signal, true).catch(() => [] as GeoResult[]);
  try {
    const main = await searchNominatim(q, signal);
    return mergeResults(q, main, await places);
  } catch (e) {
    if (isAbort(e)) throw e;
    try {
      return await searchPhoton(q, signal);
    } catch (e2) {
      if (isAbort(e2)) throw e2;
      throw new GeocodeError(e2 instanceof GeocodeError ? e2.message : '搜尋服務暫時無法使用，請稍後再試');
    }
  }
}

/** 依攝影機高度決定反查精細度（Nominatim zoom 3 = 國家 … 18 = 建築） */
export function zoomForHeight(h: number) {
  if (h > 8e6) return 3;
  if (h > 2e6) return 5;
  if (h > 5e5) return 8;
  if (h > 1e5) return 10;
  if (h > 2e4) return 12;
  if (h > 5e3) return 14;
  return 16;
}

interface NominatimReverse {
  error?: string;
  name?: string;
  display_name?: string;
  address?: Record<string, string>;
}

export async function reverseGeocode(
  lat: number,
  lon: number,
  zoom: number,
  signal?: AbortSignal,
): Promise<ReverseResult | null> {
  try {
    await nominatimSlot(signal);
    const url = `${URLS.nominatim}/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=${zoom}&accept-language=${LANG}`;
    const r = await fetchJson<NominatimReverse>(url, signal);
    if (r.error || !r.display_name) return null;
    const a = r.address ?? {};
    return {
      name: r.name || a.city || a.town || a.county || a.state || a.country || r.display_name.split(',')[0],
      detail: r.display_name,
      country: a.country,
    };
  } catch (e) {
    if (isAbort(e)) throw e;
    const url = `${URLS.photon}/reverse?lat=${lat}&lon=${lon}`;
    const data = await fetchJson<{ features: PhotonFeature[] }>(url, signal);
    const p = data.features[0]?.properties;
    if (!p) return null;
    return {
      name: p.name ?? p.city ?? p.state ?? p.country ?? '',
      detail: [p.name, p.city, p.state, p.country].filter(Boolean).join(', '),
      country: p.country,
    };
  }
}
