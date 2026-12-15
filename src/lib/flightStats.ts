/** 沒填飛行時間時的估計：巡航約 800 km/h，加上起降約 30 分鐘 */
export const estimateMinutes = (km: number) => Math.round((km / 800) * 60 + 30);

/** 分鐘 → 「3h 20m」 */
export function fmtDuration(min: number) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

/** 分鐘 → 「4d 16h」（一天以上）或「12h 30m」 */
export function fmtLongDuration(min: number) {
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  return d ? `${d}d ${h}h` : fmtDuration(min);
}
