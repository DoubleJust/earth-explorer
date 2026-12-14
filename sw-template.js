/* Earth Explorer service worker（建置時由 vite.config.ts 填入版本與檔案清單）
 *
 * - 程式本體（index.html、JS、CSS、圖示）：安裝時一次預先快取，第二次起秒開、離線也能開。
 * - 地圖圖磚、樣式、字型、衛星影像、地形：看過的就存起來，下次直接從手機拿（有數量上限）。
 * - 搜尋（Nominatim / Photon）：一律走網路，不快取。
 */
const VERSION = '__VERSION__';
const PRECACHE = ['./', ...__ASSETS__];
const APP_CACHE = `app-${VERSION}`;
const TILE_CACHE = 'tiles-v1';
const STYLE_CACHE = 'styles-v1';
const MAX_TILES = 4000; // 約 100–200 MB 以內，超過就刪最舊的
const NAV_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('app-') && k !== APP_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

const isTile = (url) =>
  /tiles\.openfreemap\.org\/(planet|natural_earth)/.test(url) ||
  url.includes('/World_Imagery/MapServer/tile/') ||
  url.includes('elevation-tiles-prod/terrarium/');

const isStyleAsset = (url) =>
  url.startsWith('https://tiles.openfreemap.org/') && !isTile(url); // 樣式、TileJSON、字型、sprite

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = req.url;

  // 頁面：先試網路（最多等 3 秒，拿到就是最新版），不行就用快取
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req));
    return;
  }
  // 自家檔案（檔名含雜湊，不會變）：快取優先
  if (new URL(url).origin === self.location.origin) {
    // 忽略查詢字串（地圖 worker 會加 ?v=版本）與 Vary（<script crossorigin> 會帶 Origin 標頭）
    event.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req)));
    return;
  }
  if (isTile(url)) {
    event.respondWith(cacheFirst(req, TILE_CACHE, MAX_TILES));
    return;
  }
  if (isStyleAsset(url)) {
    event.respondWith(staleWhileRevalidate(req, STYLE_CACHE));
  }
  // 其他（搜尋 API 等）不攔截
});

async function networkFirst(req) {
  const cache = await caches.open(APP_CACHE);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS)),
    ]);
    if (res.ok) cache.put('./', res.clone());
    return res;
  } catch {
    return (await cache.match("./", { ignoreVary: true })) || Response.error();
  }
}

async function cacheFirst(req, name, max) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    cache.put(req, res.clone()).then(() => trim(name, max));
  }
  return res;
}

async function staleWhileRevalidate(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const update = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit || Response.error());
  return hit || update;
}

let trimming = false;
let lastTrim = 0;
async function trim(name, max) {
  const now = Date.now();
  if (trimming || now - lastTrim < 30000) return;
  trimming = true;
  lastTrim = now;
  try {
    const cache = await caches.open(name);
    const keys = await cache.keys();
    const extra = keys.length - max;
    for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
  } finally {
    trimming = false;
  }
}
