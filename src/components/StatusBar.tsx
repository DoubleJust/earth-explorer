import { useEffect, useRef } from 'react';
import { Crosshair, Mountain, Video, WifiOff } from 'lucide-react';
import type { CameraState, GeoPoint } from '../lib/engine';
import { fmtDistance, fmtLat, fmtLon } from '../lib/format';

interface Props {
  cursor: GeoPoint | null;
  camera: CameraState | null;
  online: boolean;
  loadingTiles: number;
}

/** 左下角：游標（手機為畫面中心）經緯度、地面海拔、攝影機高度 */
export function StatusBar({ cursor, camera, online, loadingTiles }: Props) {
  const p = cursor ?? camera?.center ?? null;
  const source = cursor ? '游標' : '中心';
  const ref = useRef<HTMLDivElement>(null);

  // 把狀態列的實際高度（手機上可能換成兩行）告訴其他元件，讓地點卡片停在它上面
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--status-h', `${el.offsetHeight}px`);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className="glass pointer-events-auto absolute bottom-[calc(var(--attrib-h,1.5rem)+0.5rem)] left-3 z-20 flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-3 py-2 font-mono text-xs text-slate-200 sm:bottom-7 sm:left-4 sm:text-xs">
      <span className="flex items-center gap-1.5" title={`${source}位置`}>
        <Crosshair className="h-3.5 w-3.5 text-cyan-300" />
        {p ? (
          <>
            <span className="w-[86px] sm:w-[92px]">{fmtLat(p.lat)}</span>
            <span className="w-[94px] sm:w-[100px]">{fmtLon(p.lon)}</span>
          </>
        ) : (
          <span className="text-slate-300">太空</span>
        )}
      </span>
      <span className="flex items-center gap-1.5" title="地面海拔">
        <Mountain className="h-3.5 w-3.5 text-emerald-300" />
        海拔 {p ? fmtDistance(p.height) : '—'}
      </span>
      <span className="flex items-center gap-1.5" title="攝影機高度">
        <Video className="h-3.5 w-3.5 text-violet-300" />
        視點 {camera ? fmtDistance(camera.height) : '—'}
      </span>
      {loadingTiles > 0 && (
        <span className="flex items-center gap-1.5 text-slate-300" title="載入中的圖塊">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300" />
          載入中
        </span>
      )}
      {!online && (
        <span className="flex items-center gap-1.5 text-amber-300">
          <WifiOff className="h-3.5 w-3.5" /> 離線
        </span>
      )}
    </div>
  );
}
