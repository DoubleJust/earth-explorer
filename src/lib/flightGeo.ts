/**
 * 飛行路線的幾何計算：大圓距離、大圓插值、弧線高度。
 * 全部用經緯度（Cartographic）計算，再換成 MapLibre 地球用的單位球座標與 Web Mercator 座標。
 */

const RAD = Math.PI / 180;
/** 平均地球半徑（公里），跟航空業常用的大圓距離算法一致 */
export const EARTH_RADIUS_KM = 6371.0088;
/** MapLibre 地球投影用的球半徑（公尺） */
const GLOBE_RADIUS_M = 6371008.8;
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6378137;

export interface LonLat {
  lon: number;
  lat: number;
}

/** 兩點的大圓距離（公里），haversine 公式 */
export function distanceKm(a: LonLat, b: LonLat): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

type V3 = [number, number, number];
const toVec = (p: LonLat): V3 => [
  Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD),
  Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD),
  Math.sin(p.lat * RAD),
];

/**
 * 沿大圓（地球表面最短路徑）取 n+1 個點，經度會「展開」不跳 ±180，
 * 跨換日線的航線（例如台北→洛杉磯）畫起來才連續。
 */
export function greatCircle(a: LonLat, b: LonLat, n: number): LonLat[] {
  const va = toVec(a);
  const vb = toVec(b);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  const out: LonLat[] = [];
  let prevLon = a.lon;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    let v: V3;
    if (omega < 1e-9) v = va;
    else {
      const s0 = Math.sin((1 - t) * omega) / Math.sin(omega);
      const s1 = Math.sin(t * omega) / Math.sin(omega);
      v = [s0 * va[0] + s1 * vb[0], s0 * va[1] + s1 * vb[1], s0 * va[2] + s1 * vb[2]];
    }
    const lat = Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD;
    let lon = Math.atan2(v[1], v[0]) / RAD;
    // 展開經度：跟上一點差不超過 180°
    while (lon - prevLon > 180) lon -= 360;
    while (lon - prevLon < -180) lon += 360;
    prevLon = lon;
    out.push({ lon, lat });
  }
  return out;
}

/** 弧線最高點的高度（公尺）：距離越遠飛越高，看起來像附圖那種拱形；上限 1,600 km 避免長程航線太誇張 */
export function arcApexMeters(km: number) {
  return Math.min(Math.max(km * 0.14, 40), 1600) * 1000;
}

/** 沿線位置 t（0→1）的高度：起降點貼地，中間最高（正弦曲線，起飛降落比較平順） */
export function arcHeight(t: number, apex: number) {
  return apex * Math.sin(Math.PI * t);
}

/** 點的取樣數：每 40 km 一點，至少 32、最多 256 */
export function sampleCount(km: number) {
  return Math.min(256, Math.max(32, Math.ceil(km / 40)));
}

/**
 * MapLibre 地球投影的單位球座標（跟它的著色器 projectToSphere 一致）：
 * x = sin(經度)·cos(緯度)、y = sin(緯度)、z = cos(經度)·cos(緯度)，高度讓半徑變成 1 + h/R。
 */
export function toSphere(p: LonLat, heightM: number): V3 {
  const r = 1 + heightM / GLOBE_RADIUS_M;
  const lat = p.lat * RAD;
  const lon = p.lon * RAD;
  return [Math.sin(lon) * Math.cos(lat) * r, Math.sin(lat) * r, Math.cos(lon) * Math.cos(lat) * r];
}

/** Web Mercator 座標（0..1）＋高度（Mercator 單位），給放大到平面地圖時用 */
export function toMercator(p: LonLat, heightM: number): V3 {
  const x = (p.lon + 180) / 360;
  const s = Math.sin(Math.max(-85.0511, Math.min(85.0511, p.lat)) * RAD);
  const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  const z = heightM / (EARTH_CIRCUMFERENCE_M * Math.cos(p.lat * RAD));
  return [x, y, z];
}

export const fmtKm = (km: number) => `${Math.round(km).toLocaleString('en-US')} km`;
export const fmtMi = (km: number) => `${Math.round(km * 0.621371).toLocaleString('en-US')} mi`;
