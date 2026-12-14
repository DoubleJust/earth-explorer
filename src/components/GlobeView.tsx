import { useEffect, useRef } from 'react';
import type { EarthEngine, EngineEvents } from '../lib/engine';

interface Props {
  events: EngineEvents;
  onReady: (engine: EarthEngine) => void;
  onFatal: (message: string) => void;
}

/** 掛載 MapLibre 地圖的容器；只建立一次，事件回呼透過 setEvents 更新 */
export function GlobeView({ events, onReady, onFatal }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<EarthEngine | null>(null);
  const eventsRef = useRef(events);
  eventsRef.current = events;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let engine: EarthEngine | null = null;
    let cancelled = false;
    // 地圖程式庫動態載入成獨立 chunk，讓 Loading 畫面先出現
    import('../lib/engine')
      .then(({ EarthEngine }) => {
        if (cancelled) return;
        engine = new EarthEngine(container, eventsRef.current);
        engineRef.current = engine;
        onReady(engine);
      })
      .catch((e: unknown) => {
        console.error(e);
        if (cancelled) return;
        onFatal(
          e instanceof TypeError && /fetch|import/i.test(e.message)
            ? '地圖程式下載失敗，請檢查網路後重新整理頁面。'
            : '無法啟動地圖。請確認瀏覽器支援並已開啟 WebGL（硬體加速），或改用最新版 Chrome / Edge / Firefox / Safari。',
        );
      });
    return () => {
      cancelled = true;
      engine?.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setEvents(events);
  }, [events]);

  // 用 inline style：maplibre-gl.css 會把容器設成 position: relative，蓋過 Tailwind 的 absolute
  return <div ref={containerRef} className="space-bg" style={{ position: "absolute", inset: 0 }} />;
}
