export function fmtLat(lat: number, digits = 4) {
  return `${Math.abs(lat).toFixed(digits)}° ${lat >= 0 ? 'N' : 'S'}`;
}
export function fmtLon(lon: number, digits = 4) {
  return `${Math.abs(lon).toFixed(digits)}° ${lon >= 0 ? 'E' : 'W'}`;
}
export function fmtLatLon(lat: number, lon: number, digits = 4) {
  return `${fmtLat(lat, digits)}, ${fmtLon(lon, digits)}`;
}
/** 高度：< 10 km 顯示公尺，以上顯示公里 */
export function fmtDistance(m: number) {
  if (!Number.isFinite(m)) return '—';
  if (Math.abs(m) < 10_000) return `${Math.round(m).toLocaleString()} m`;
  return `${(m / 1000).toLocaleString(undefined, { maximumFractionDigits: m < 100_000 ? 1 : 0 })} km`;
}
