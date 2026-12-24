import { Hand, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { EarthEngine } from '../lib/engine';
import type { FlightSegment, PlayState } from '../lib/flightManager';
import { drawHands, GESTURE_LABELS, GestureController, nextLegIndex, type GestureState } from '../lib/gestures';

const HELP: [string, string][] = [
  ['🖐️', '張開手掌移動：轉動地球'],
  ['🤏', '捏合：縮小，重複捏就連續縮小'],
  ['👌', '捏住停一下再分開：放大，重複分開就連續放大'],
  ['🙌', '雙手張開拉開／靠近：放大／縮小'],
  ['☝️', '比食指左右揮：上一段／下一段航線（揮完手停一下再揮下一次）'],
  ['👍', '比讚：播放航線'],
  ['✊', '握拳：暫停（也可以先握拳再移動手，不會轉動地球）'],
];

interface Props {
  engine: EarthEngine;
  segments: FlightSegment[];
  play: PlayState;
  onClose: () => void;
  /** 手機上飛行路線面板開著：收起說明，讓出空間 */
  compact: boolean;
}

/** 手勢模式：角落的鏡頭預覽（含手部骨架）、目前辨識到的手勢與手勢說明 */
export function GesturePanel({ engine, segments, play, onClose, compact }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<GestureState>({ phase: 'loading', gesture: 'none', hands: 0 });
  // 手機畫面小，說明預設收起
  const [help, setHelp] = useState(() => !window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    if (compact) setHelp(false);
  }, [compact]);
  // 手勢觸發的動作會用到最新的航段與播放狀態
  const latest = useRef({ segments, play, focus: -1 });
  latest.current.segments = segments;
  latest.current.play = play;

  useEffect(() => {
    const video = videoRef.current!;
    const ctl = new GestureController(
      engine,
      video,
      {
        step: (dir) => {
          const l = latest.current;
          if (!l.segments.length) return null;
          const next = nextLegIndex(l.play, l.segments, l.focus, dir);
          l.focus = next;
          if (l.play.status !== 'idle') engine.flights.stop();
          engine.flights.select(l.segments[next].id);
          const seg = l.segments[next];
          engine.flights.flyToSegment(seg.id);
          return `${seg.from.iata} → ${seg.to.iata}（${next + 1}/${l.segments.length}）`;
        },
        play: () => {
          const l = latest.current;
          if (l.play.status === 'paused') engine.flights.resume();
          else if (l.play.status !== 'playing' && l.segments.length) {
            // 從剛才揮到的那段開始播到最後
            engine.flights.play(l.segments.slice(Math.max(0, l.focus)).map((s) => s.id));
          }
        },
        pause: () => engine.flights.pause(),
      },
      setState,
    );
    void ctl.start();

    // 骨架另外用 requestAnimationFrame 畫，不經過 React
    let raf = 0;
    let drawn: typeof ctl.lastLandmarks | null = null;
    const draw = () => {
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx && ctl.lastLandmarks !== drawn) {
        drawn = ctl.lastLandmarks;
        drawHands(ctx, drawn);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ctl.stop();
    };
  }, [engine]);

  const running = state.phase === 'running';
  return (
    <div
      className="glass absolute top-[7rem] left-3 z-20 flex max-h-[calc(100dvh-8rem-var(--flight-h,0px)-var(--night-h,0px)-var(--attrib-h,1.5rem)-var(--status-h,2.5rem))] w-40 flex-col overflow-hidden rounded-2xl text-slate-100 sm:top-20 sm:left-[calc(1rem+var(--flight-w,0px))] sm:max-h-[calc(100dvh-10rem)] sm:w-56"
      role="region"
      aria-label="手勢模式"
    >
      <div className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold">
        <Hand className="h-4 w-4 text-cyan-300" />
        <span className="flex-1">手勢模式</span>
        {/* 手機上飛行路線面板開著時沒有位置放說明 */}
        {!compact && (
          <button
            onClick={() => setHelp(!help)}
            className="rounded px-1.5 py-0.5 text-xs text-slate-300 hover:bg-white/10 hover:text-white"
            aria-expanded={help}
          >
            {help ? '收起' : '說明'}
          </button>
        )}
        <button onClick={onClose} className="rounded p-0.5 text-slate-300 hover:bg-white/10 hover:text-white" aria-label="關閉手勢模式">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="relative aspect-[4/3] shrink-0 bg-black/60">
        <video ref={videoRef} className="h-full w-full -scale-x-100 object-cover" muted playsInline />
        <canvas ref={canvasRef} width={320} height={240} className="absolute inset-0 h-full w-full" />
        {!running && (
          <div className="absolute inset-0 grid place-items-center p-2 text-center text-xs text-slate-200">
            <div className="flex flex-col items-center gap-1.5">
              {state.phase !== 'error' && <Loader2 className="h-5 w-5 animate-spin text-cyan-300" />}
              <span>{state.message}</span>
            </div>
          </div>
        )}
        {state.action && (
          <div className="absolute inset-x-0 bottom-1.5 text-center">
            <span className="rounded-full bg-cyan-400 px-2.5 py-0.5 text-xs font-semibold text-slate-900">{state.action}</span>
          </div>
        )}
      </div>
      {running && (
        <p className="px-2.5 py-1.5 text-xs text-slate-200" aria-live="polite">
          {GESTURE_LABELS[state.gesture]}
        </p>
      )}
      {help && (
        <ul className="min-h-0 space-y-1 overflow-y-auto border-t border-white/10 px-2.5 py-2 text-xs text-slate-300">
          {HELP.map(([icon, text]) => (
            <li key={text} className="flex gap-1.5">
              <span>{icon}</span>
              <span>{text}</span>
            </li>
          ))}
          <li className="pt-1 text-slate-400">影像只在這台裝置上分析，不會上傳。</li>
        </ul>
      )}
    </div>
  );
}
