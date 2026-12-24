import { Pause, Play, Square } from 'lucide-react';
import type { FlightManager, PlayState } from '../lib/flightManager';

/** 飛行路線面板關著（或被資訊卡蓋住）但還在播放：畫面下方留一個小控制列，隨時可以暫停或停止 */
export function PlaybackPill({ play, flights }: { play: PlayState; flights: FlightManager }) {
  const playing = play.status === 'playing';
  const btn = 'grid h-9 w-9 place-items-center rounded-full hover:bg-white/15';
  return (
    <div className="glass absolute bottom-[calc(var(--attrib-h,1.5rem)+var(--status-h,2.5rem)+var(--night-h,0px)+1rem)] left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full py-1 pr-1 pl-4 text-xs whitespace-nowrap text-slate-100 sm:bottom-20">
      <span>
        {playing ? '播放中' : '已暫停'} · 第 {play.index + 1}/{play.total} 段
      </span>
      <button className={btn} onClick={() => (playing ? flights.pause() : flights.resume())} aria-label={playing ? '暫停播放' : '繼續播放'}>
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      </button>
      <button className={btn} onClick={() => flights.stop()} aria-label="停止播放">
        <Square className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
