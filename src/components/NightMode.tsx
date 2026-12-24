import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ChevronsLeft, ChevronsRight, Clock, Moon, Pause, Play, Rewind, FastForward, Sun } from 'lucide-react';
import type { EarthEngine } from '../lib/engine';

/** 右上角：白天／夜景切換 */
export function DayNightToggle({ night, onChange }: { night: boolean; onChange: (night: boolean) => void }) {
  const item = (active: boolean) =>
    `flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
      active ? 'bg-white/15 text-white shadow-inner' : 'text-slate-300 hover:text-white'
    }`;
  return (
    <div
      className="glass absolute top-[4.25rem] left-3 z-20 flex gap-1 rounded-2xl p-1 sm:top-4 sm:right-4 sm:left-auto"
      role="radiogroup"
      aria-label="白天或夜景模式"
    >
      <button role="radio" aria-checked={!night} onClick={() => onChange(false)} className={item(!night)}>
        <Sun className="h-3.5 w-3.5 text-amber-300" /> 白天
      </button>
      <button role="radio" aria-checked={night} onClick={() => onChange(true)} className={item(night)}>
        <Moon className="h-3.5 w-3.5 text-indigo-300" /> 夜景
      </button>
    </div>
  );
}

const SPEEDS = [
  { v: 1, label: '即時' },
  { v: 60, label: '1 分/秒' },
  { v: 600, label: '10 分/秒' },
  { v: 3600, label: '1 小時/秒' },
];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const pad = (n: number) => String(n).padStart(2, '0');

function fmtUtc(ms: number) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
function fmtLocal(ms: number) {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 夜景模式的時間面板：模擬時間（UTC）、播放／暫停、速度、拖曳調整一天中的時刻。
 * 時間只存在這個元件裡，每 0.1 秒更新一次，不會讓整個 App 重繪。
 */
export function NightPanel({ engine, compact, locked }: { engine: EarthEngine; compact?: boolean; /** 手機上飛行路線面板開著：只能維持一行，兩個面板同時展開會互相擠壓 */ locked?: boolean }) {
  // 手機上時間面板預設收成一行（時間＋播放鍵），按展開才顯示完整面板
  const [expand, setExpand] = useState(false);
  useEffect(() => {
    if (!compact || locked) setExpand(false);
  }, [compact, locked]);
  const mini = compact && (!expand || locked);
  const [simTime, setSimTime] = useState(() => Date.now());
  // 預設停在現在的時間；要看晨昏線移動再按播放
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(600);
  const [allLights, setAllLights] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // 播放：每 0.1 秒把模擬時間往前推 speed 倍
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      setSimTime((t) => t + dt * speed);
    }, 100);
    return () => clearInterval(id);
  }, [playing, speed]);

  useEffect(() => engine.setSimTime(simTime), [engine, simTime]);
  useEffect(() => engine.setNightAllLights(allLights), [engine, allLights]);

  // 手機上把面板高度告訴地點卡片，讓卡片停在面板上方
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => root.setProperty('--night-h', `${el.offsetHeight + 8}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.setProperty('--night-h', '0px');
    };
    // 收合／展開時換成另一個元素，要重新量
  }, [mini]);

  // 手機上展開的面板若會碰到右側工具列（工具列長、螢幕矮時），面板右邊讓出工具列的寬度
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const check = () => {
      const el = ref.current;
      if (!el) return;
      if (window.innerWidth >= 640) return setNarrow(false);
      const toolB = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tool-b')) || 0;
      const top = el.getBoundingClientRect().top;
      // 已經讓開時多留一點距離才恢復全寬，避免高度變化來回切換
      setNarrow((was) => (was ? toolB > top - 48 : toolB > top - 8));
    };
    check();
    const ro = new ResizeObserver(check);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener('resize', check);
    window.addEventListener('earth-explorer:toolbar-resize', check);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', check);
      window.removeEventListener('earth-explorer:toolbar-resize', check);
    };
  }, [mini]);

  const dayStart = Math.floor(simTime / DAY) * DAY;
  const minuteOfDay = Math.floor((simTime - dayStart) / 60_000);
  const shift = (ms: number) => setSimTime((t) => t + ms);
  const btn = 'flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10';
  const togglePlay = () => {
    // 播放是看晨昏線移動，全球燈光會蓋掉晝夜差別，所以開始播放時自動取消
    if (!playing) setAllLights(false);
    setPlaying(!playing);
  };

  // 矮螢幕手機開著飛行路線面板時連這一行都收起（max-height），把空間留給清單
  if (mini) {
    return (
      <div
        ref={ref}
        className={`glass absolute bottom-[calc(var(--attrib-h,1.5rem)+var(--status-h,2.5rem)+1rem)] left-3 z-20 flex items-center gap-2 rounded-2xl px-3 py-1.5 text-slate-100 ${narrow ? 'right-[4.5rem]' : 'right-3'} ${locked ? '[@media(max-height:740px)]:hidden' : ''}`}
      >
        <Clock className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs">
          {fmtLocal(simTime)} <span className="text-slate-300">本地</span>
        </span>
        <button
          className="flex h-8 w-9 items-center justify-center rounded-lg bg-indigo-400/90 text-slate-900"
          onClick={togglePlay}
          aria-label={playing ? '暫停' : '播放'}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        {!locked && (
          <button className={btn} onClick={() => setExpand(true)} aria-label="展開時間面板" title="展開時間面板">
            <ChevronUp className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className={`glass absolute bottom-[calc(var(--attrib-h,1.5rem)+var(--status-h,2.5rem)+1rem)] left-3 z-20 rounded-2xl p-3 text-slate-100 sm:right-auto ${narrow ? 'right-[4.5rem]' : 'right-3'} sm:w-[380px] 2xl:bottom-7 2xl:left-1/2 2xl:-translate-x-1/2`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 font-mono text-sm">
            <Clock className="h-3.5 w-3.5 text-indigo-300" />
            {fmtUtc(simTime)} <span className="text-slate-300">UTC</span>
          </div>
          <div className="mt-0.5 font-mono text-xs text-slate-300">本地 {fmtLocal(simTime)}</div>
        </div>
        <div className="flex items-center gap-1">
        <select
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          className="rounded-lg bg-white/10 px-2 py-1 text-xs text-slate-100 focus:outline-none"
          aria-label="時間流動速度"
        >
          {SPEEDS.map((s) => (
            <option key={s.v} value={s.v} className="bg-slate-900">
              {s.label}
            </option>
          ))}
        </select>
        {compact && (
          <button className={btn} onClick={() => setExpand(false)} aria-label="收合時間面板" title="收合時間面板">
            <ChevronDown className="h-4 w-4" />
          </button>
        )}
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={1439}
        value={minuteOfDay}
        onChange={(e) => setSimTime(dayStart + Number(e.target.value) * 60_000)}
        className="mt-2 w-full accent-indigo-400"
        aria-label="一天中的時刻（UTC）"
      />

      <div className="mt-1 flex items-center justify-between">
        <div className="flex items-center gap-0.5">
          <button className={btn} onClick={() => shift(-DAY)} aria-label="前一天" title="前一天">
            <ChevronsLeft className="h-4 w-4" />
          </button>
          <button className={btn} onClick={() => shift(-HOUR)} aria-label="倒退 1 小時" title="倒退 1 小時">
            <Rewind className="h-4 w-4" />
          </button>
          <button
            className="flex h-8 w-10 items-center justify-center rounded-lg bg-indigo-400/90 text-slate-900 hover:bg-indigo-300"
            onClick={togglePlay}
            aria-label={playing ? '暫停' : '播放'}
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button className={btn} onClick={() => shift(HOUR)} aria-label="快轉 1 小時" title="快轉 1 小時">
            <FastForward className="h-4 w-4" />
          </button>
          <button className={btn} onClick={() => shift(DAY)} aria-label="後一天" title="後一天">
            <ChevronsRight className="h-4 w-4" />
          </button>
        </div>
        <button
          onClick={() => setSimTime(Date.now())}
          className="rounded-lg bg-white/10 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/20"
        >
          現在
        </button>
      </div>

      <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-300">
        <input
          type="checkbox"
          checked={allLights}
          onChange={(e) => {
            setAllLights(e.target.checked);
            if (e.target.checked) setPlaying(false);
          }}
          className="accent-indigo-400"
        />
        全球燈光（不分晝夜，類似 NASA Earth at Night 合成圖）
      </label>
      <p className="mt-1 text-xs text-slate-300">燈光影像：NASA Black Marble 2016（VIIRS）</p>
    </div>
  );
}
