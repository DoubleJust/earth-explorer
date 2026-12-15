/**
 * 地圖圖磚的本機快取（存在瀏覽器的 Cache Storage）。
 *
 * 為什麼不只靠 service worker：MapLibre 是在 Web Worker 裡下載圖磚，
 * iPhone 的 Safari 不一定會把 Web Worker 的請求交給 service worker，
 * 結果看過的地圖沒被存起來。這裡改用 MapLibre 的自訂協定 `cached://`：
 * 請求會轉回主執行緒，由這裡直接查快取、沒有才上網抓並存起來，任何瀏覽器都適用。
 */
import { addProtocol, type RequestParameters } from 'maplibre-gl';

const CACHE_NAME = 'tiles-v2';
/** 約 100–200 MB 以內；超過就刪最舊的 */
const MAX_ENTRIES = 4000;
const PREFIX = 'cached://';

let registered = false;
let putsSinceTrim = 0;
let trimming = false;

/** 把 https 網址改成走本機快取的網址 */
export const toCached = (url: string) => (url.startsWith('https://') ? PREFIX + url.slice(8) : url);
const toHttps = (url: string) => 'https://' + url.slice(PREFIX.length);

export const stats = { hits: 0, misses: 0, recentMisses: [] as string[] };
// 方便在瀏覽器主控台檢查快取命中率：__tileStats
(globalThis as Record<string, unknown>).__tileStats = stats;

const hasCacheApi = () => typeof caches !== 'undefined';

/** 先查快取，沒有才上網抓；成功的回應存起來 */
export async function cachedFetch(url: string, signal?: AbortSignal): Promise<Response> {
  if (!hasCacheApi()) return fetch(url, { signal });
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(url);
  if (hit) {
    stats.hits++;
    return hit;
  }
  stats.misses++;
  stats.recentMisses.push(url.replace(/^https:\/\//, ''));
  if (stats.recentMisses.length > 60) stats.recentMisses.shift();
  const res = await fetch(url, { signal });
  if (res.ok) {
    cache.put(url, res.clone()).then(maybeTrim, () => {});
  }
  return res;
}

async function maybeTrim() {
  if (++putsSinceTrim < 200 || trimming) return;
  putsSinceTrim = 0;
  trimming = true;
  try {
    const cache = await caches.open(CACHE_NAME);
    const keys = await cache.keys();
    for (let i = 0; i < keys.length - MAX_ENTRIES; i++) await cache.delete(keys[i]);
  } finally {
    trimming = false;
  }
}

/** TileJSON 裡的圖磚網址也要改成 cached://，否則圖磚本身不會經過快取 */
function rewriteTileJson(json: { tiles?: string[] }) {
  if (Array.isArray(json.tiles)) json.tiles = json.tiles.map(toCached);
  return json;
}

export function registerTileCache() {
  if (registered) return;
  registered = true;
  addProtocol('cached', async (params: RequestParameters, abort: AbortController) => {
    const res = await cachedFetch(toHttps(params.url), abort.signal);
    if (!res.ok) throw new Error(`${res.status} ${params.url}`);
    const meta = { cacheControl: res.headers.get('cache-control'), expires: res.headers.get('expires') };
    if (params.type === 'json') return { data: rewriteTileJson(await res.json()), ...meta };
    if (params.type === 'string') return { data: await res.text(), ...meta };
    return { data: await res.arrayBuffer(), ...meta };
  });
}

/** 舊版 service worker 用的圖磚快取，改版後不再使用 */
export function dropLegacyCache() {
  if (hasCacheApi()) caches.delete('tiles-v1').catch(() => {});
}

/** 本機儲存狀態（顯示在圖層選單底部，方便確認瀏覽器有沒有把資料留住） */
export async function storageStatus() {
  let tiles = 0;
  try {
    if (hasCacheApi()) tiles = (await (await caches.open(CACHE_NAME)).keys()).length;
  } catch {
    /* 略過 */
  }
  const persisted = (await navigator.storage?.persisted?.().catch(() => false)) ?? false;
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  return { tiles, persisted, mb: est?.usage ? Math.round(est.usage / 1048576) : 0 };
}
