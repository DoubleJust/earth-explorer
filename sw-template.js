/* Earth Explorer service worker（建置時由 vite.config.ts 填入版本與檔案清單）
 *
 * - 程式本體（index.html、JS、CSS、圖示）：安裝時一次預先快取，第二次起秒開、離線也能開。
 * - 地圖樣式、sprite：先用存著的版本，背景再更新。
 * - 地圖圖磚、字型、衛星影像、地形：由網頁本身（src/lib/tileCache.ts）快取，這裡不處理，
 *   因為 iPhone Safari 不一定把地圖 Web Worker 的請求交給 service worker。
 * - 搜尋（Nominatim / Photon）：一律走網路，不快取。
 * - 手勢模式的 MediaPipe wasm 與手部模型（約 20 MB）：不預先快取，第一次開手勢模式時存起來，之後離線也能用。
 */
const VERSION = '__VERSION__';
const PRECACHE = ['./', ...__ASSETS__];
const APP_CACHE = `app-${VERSION}`;
const STYLE_CACHE = 'styles-v1';
const GESTURE_CACHE = '__GESTURE_CACHE__';
const NAV_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      // cache: 'reload'：跳過瀏覽器的 HTTP 快取，確保存進來的是這一版的檔案
      .then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => (k.startsWith('app-') && k !== APP_CACHE) || (k.startsWith('gesture-') && k !== GESTURE_CACHE) || k === 'tiles-v1').map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

// 樣式 JSON 與 sprite（圖示集）
const isStyleAsset = (url) => /^https:\/\/tiles\.openfreemap\.org\/(styles|sprites)\//.test(url);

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
    if (/\/(mediapipe\/|models\/hand_landmarker)/.test(url)) {
      event.respondWith(cacheFirst(req, GESTURE_CACHE));
      return;
    }
    // 忽略查詢字串（地圖 worker 會加 ?v=版本）與 Vary（<script crossorigin> 會帶 Origin 標頭）
    event.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req)));
    return;
  }
  if (isStyleAsset(url)) {
    event.respondWith(staleWhileRevalidate(req, STYLE_CACHE));
  }
  // 其他（圖磚走 cached:// 已在網頁端快取、搜尋 API 等）不攔截
});

async function networkFirst(req) {
  // 不把新的 index.html 存進目前這一版的快取：它要的新 JS 還沒存下來，這時斷網會整個白畫面。
  // 新版的首頁與檔案由新的 service worker 在安裝時一起存好才切換。
  const cache = await caches.open(APP_CACHE);
  try {
    const res = await Promise.race([
      // no-cache：每次都向伺服器確認有沒有新版（GitHub Pages 會讓瀏覽器把首頁存 10 分鐘）
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS)),
    ]);
    return res;
  } catch {
    return (await cache.match("./", { ignoreVary: true })) || Response.error();
  }
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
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
