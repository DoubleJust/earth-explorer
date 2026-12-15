/**
 * 夜景模式：NASA Black Marble 夜間燈光 ＋ 依模擬時間計算的晨昏線。
 *
 * 做法：
 * 1. 底圖用白天的衛星影像（Esri World Imagery）。
 * 2. 上面疊一層 `night://` 圖磚：每張圖磚先取 NASA GIBS 的 Black Marble 原圖，
 *    再逐點算出該處的太陽高度角，把「白天」的地方變透明、「夜晚」的地方保留燈光，
 *    晨昏帶做平滑過渡。所以影像一定貼合地球表面，也會跟著時間移動。
 * 3. 時間改變時只換圖磚網址裡的時間參數，原圖從記憶體／本機快取拿，不重抓。
 */
import { addProtocol, type RequestParameters } from 'maplibre-gl';
import { cachedFetch } from './tileCache';

/**
 * NASA GIBS（Global Imagery Browse Services）的 Black Marble 2016 夜間燈光。
 * 免金鑰、允許跨網域讀取像素；Web Mercator 圖磚，最大 zoom 8（約 500 m 解析度）。
 */
const BLACK_MARBLE =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';
export const NIGHT_MAX_ZOOM = 8;
export const NIGHT_ATTRIBUTION =
  'Night lights: <a href="https://earthobservatory.nasa.gov/features/NightLights" target="_blank" rel="noopener">NASA Earth Observatory</a> Black Marble 2016 via <a href="https://www.earthdata.nasa.gov/gibs" target="_blank" rel="noopener">GIBS</a>';

const RAD = Math.PI / 180;
const SIZE = 256;

// ───────────────────────── 太陽位置 ─────────────────────────

/**
 * 直射點（太陽在正上方的經緯度）。
 * 採美國海軍天文台（USNO）的低精度太陽位置公式，誤差約 0.01°，對晨昏線綽綽有餘。
 */
export function subsolarPoint(ms: number): { lat: number; lon: number } {
  const d = (ms - Date.UTC(2000, 0, 1, 12)) / 86_400_000; // J2000 起算的日數
  const g = (357.529 + 0.98560028 * d) * RAD; // 平近點角
  const q = 280.459 + 0.98564736 * d; // 平黃經（度）
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD; // 視黃經
  const e = (23.439 - 0.00000036 * d) * RAD; // 黃赤交角
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / RAD; // 赤經（度）
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) / RAD; // 赤緯 = 直射點緯度
  const eqtMin = 4 * (((q - ra + 540) % 360) - 180); // 均時差（分鐘）
  const utcHours = (((ms / 3_600_000) % 24) + 24) % 24;
  let lon = -15 * (utcHours - 12 + eqtMin / 60);
  lon = ((lon + 540) % 360) - 180;
  return { lat: dec, lon };
}

/** 太陽高度角 → 夜晚程度（0 白天、1 全黑）；地平線上 3° 到地平線下 8° 之間平滑過渡 */
function nightness(sinElevation: number): number {
  const elev = Math.asin(Math.max(-1, Math.min(1, sinElevation))) / RAD;
  const t = Math.max(0, Math.min(1, (3 - elev) / 11));
  return t * t * (3 - 2 * t);
}

/** 某地點在某時刻的夜晚程度（0 白天、1 夜晚） */
export function nightnessAt(lat: number, lon: number, ms: number): number {
  const sun = subsolarPoint(ms);
  const sinElev =
    Math.sin(lat * RAD) * Math.sin(sun.lat * RAD) +
    Math.cos(lat * RAD) * Math.cos(sun.lat * RAD) * Math.cos((lon - sun.lon) * RAD);
  return nightness(sinElev);
}

// ───────────────────────── 圖磚 ─────────────────────────

/** 解碼後的 Black Marble 原圖（RGBA），最近用過的留在記憶體 */
const decoded = new Map<string, Promise<Uint8ClampedArray | null>>();
const MAX_DECODED = 96; // 約 25 MB

function loadBase(z: number, x: number, y: number) {
  const key = `${z}/${x}/${y}`;
  let p = decoded.get(key);
  if (p) {
    decoded.delete(key); // 移到最新
    decoded.set(key, p);
    return p;
  }
  p = (async () => {
    const url = BLACK_MARBLE.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
    // 不帶個別請求的取消訊號：同一張原圖會被好幾個圖磚請求共用（不同時間參數），
    // 一個請求因為地圖移動被取消時，不能連帶讓別的請求失敗、留下永久破洞。
    const res = await cachedFetch(url);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const canvas = makeCanvas();
    const g = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    g.drawImage(bmp, 0, 0, SIZE, SIZE);
    bmp.close();
    return g.getImageData(0, 0, SIZE, SIZE).data;
  })();
  p.catch(() => decoded.delete(key));
  decoded.set(key, p);
  while (decoded.size > MAX_DECODED) decoded.delete(decoded.keys().next().value!);
  return p;
}

function makeCanvas(): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(SIZE, SIZE);
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  return c;
}

/**
 * 亮度曲線：Black Marble 在大城市周圍會「暈開」（感測器約 750 m 解析度＋光害擴散），
 * 用 gamma 壓低中間亮度，讓暈開的部分變暗、市中心維持亮白，看起來比較不糊、不過曝。
 */
const GAMMA = 1.6;
const TONE = new Uint8ClampedArray(256);
for (let v = 0; v < 256; v++) TONE[v] = Math.round(255 * (v / 255) ** GAMMA);

/** 依時間把原圖的白天部分變透明 */
function composite(base: Uint8ClampedArray, z: number, x: number, y: number, ms: number, allLights: boolean) {
  const out = new Uint8ClampedArray(base.length);
  const n = 2 ** z;
  const sun = subsolarPoint(ms);
  const sinDec = Math.sin(sun.lat * RAD);
  const cosDec = Math.cos(sun.lat * RAD);
  // 每一欄的 cos(經度差)
  const cosH = new Float32Array(SIZE);
  for (let px = 0; px < SIZE; px++) {
    const lon = ((x + (px + 0.5) / SIZE) / n) * 360 - 180;
    cosH[px] = Math.cos((lon - sun.lon) * RAD);
  }
  for (let py = 0; py < SIZE; py++) {
    const yn = (y + (py + 0.5) / SIZE) / n;
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * yn)));
    const a = Math.sin(lat) * sinDec;
    const b = Math.cos(lat) * cosDec;
    let i = py * SIZE * 4;
    for (let px = 0; px < SIZE; px++, i += 4) {
      const alpha = allLights ? 1 : nightness(a + b * cosH[px]);
      out[i] = TONE[base[i]];
      out[i + 1] = TONE[base[i + 1]];
      out[i + 2] = TONE[base[i + 2]];
      out[i + 3] = Math.round(base[i + 3] * alpha);
    }
  }
  return out;
}

// ───────────────────────── 夜晚底色 ─────────────────────────

/** 夜晚海面的顏色（跟燈光圖磚上海洋的顏色一致） */
export const NIGHT_SHADE_COLOR = '#000003'; // Black Marble 海面 (4,5,15) 套上 gamma 1.6 後的值
const SHADE_SIN = Math.sin(-9 * RAD); // 比燈光圖磚完全不透明的 -8° 再深 1°
const MAX_LAT = 85.06;

/**
 * 「深夜」區域的多邊形（太陽在地平線下 9° 以下）。墊在燈光圖磚底下，由 GPU 立即畫出：
 * 移動地球時，燈光圖磚還沒算好的地方會是暗的，而不是露出底下白天的衛星影像。
 * 圖磚算好後會完全蓋住它（那裡的圖磚本來就是不透明的），所以平常看不到這層。
 */
export function nightShade(ms: number, allLights: boolean) {
  const rects: number[][][][] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number) =>
    rects.push([[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]);
  if (allLights) {
    rect(-180, -MAX_LAT, 180, MAX_LAT);
  } else {
    const sun = subsolarPoint(ms);
    const sinDec = Math.sin(sun.lat * RAD);
    const cosDec = Math.cos(sun.lat * RAD);
    const sinE = (lat: number, lon: number) =>
      Math.sin(lat * RAD) * sinDec + Math.cos(lat * RAD) * cosDec * Math.cos((lon - sun.lon) * RAD);
    const DX = 2;
    const DY = 0.5;
    for (let x0 = -180; x0 < 180; x0 += DX) {
      const x1 = x0 + DX;
      let start: number | null = null;
      for (let y0 = -MAX_LAT; y0 < MAX_LAT; y0 += DY) {
        const y1 = Math.min(MAX_LAT, y0 + DY);
        // 四個角都夠暗才算深夜（保守，邊緣只會縮進、不會凸出到晨昏帶）
        const dark = Math.max(sinE(y0, x0), sinE(y0, x1), sinE(y1, x0), sinE(y1, x1)) < SHADE_SIN;
        if (dark && start === null) start = y0;
        if (!dark && start !== null) {
          rect(x0, start, x1, y0);
          start = null;
        }
      }
      if (start !== null) rect(x0, start, x1, MAX_LAT);
    }
  }
  return {
    type: 'FeatureCollection' as const,
    features: rects.length
      ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'MultiPolygon' as const, coordinates: rects } }]
      : [],
  };
}

/** 從圖磚網址取出量化後的時間，讓底色跟燈光圖磚用同一個時間 */
export function nightUrlTime(url: string) {
  const m = /\?t=(\d+)&all=([01])/.exec(url);
  return { t: m ? Number(m[1]) : Date.now(), all: m?.[2] === '1' };
}

let registered = false;

/** 圖磚網址：time 取整到 2 分鐘（晨昏線移動 0.5°），避免每一格動畫都重算 */
export function nightTileUrl(ms: number, allLights: boolean) {
  const t = Math.round(ms / 120_000) * 120_000;
  return `night://{z}/{x}/{y}?t=${allLights ? 0 : t}&all=${allLights ? 1 : 0}`;
}

export function registerNightLights() {
  if (registered) return;
  registered = true;
  addProtocol('night', async (params: RequestParameters, abort: AbortController) => {
    const m = /^night:\/\/(\d+)\/(\d+)\/(\d+)\?t=(\d+)&all=([01])/.exec(params.url);
    if (!m) throw new Error(`bad night url ${params.url}`);
    const [z, x, y, t] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    const base = await loadBase(z, x, y);
    if (abort.signal.aborted) throw new DOMException('aborted', 'AbortError');
    if (!base) throw new Error('night tile unavailable');
    const pixels = composite(base, z, x, y, t, m[5] === '1');
    const bitmap = await createImageBitmap(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, SIZE, SIZE));
    return { data: bitmap };
  });
}
