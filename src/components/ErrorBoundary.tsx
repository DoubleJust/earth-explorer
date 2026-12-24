import { Component, type ReactNode } from 'react';
import { FLIGHTS_KEY, MARKERS_KEY } from '../lib/records';
import { corruptCopies } from '../lib/storedValue';

/** 畫面程式出錯時不要只剩白畫面：可以重新載入，也可以先把紀錄原封不動存成檔案 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  /** 直接存 localStorage 的內容，不經過任何可能出錯的處理；不含航班查詢金鑰 */
  private rescue = () => {
    const read = (k: string) => {
      const raw = localStorage.getItem(k);
      try {
        return raw ? (JSON.parse(raw) as unknown) : null;
      } catch {
        return raw;
      }
    };
    const flights = read(FLIGHTS_KEY);
    const data = {
      app: 'earth-explorer',
      kind: 'backup',
      version: 2,
      ...(flights && typeof flights === 'object' ? flights : { unreadableFlights: flights }),
      markers: read(MARKERS_KEY),
      unreadable: corruptCopies(localStorage),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'earth-explorer-backup-rescue.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const btn = 'rounded-lg px-4 py-2 text-sm font-semibold';
    return (
      <div className="grid h-full place-items-center p-6 text-center text-slate-100" role="alert">
        <div className="max-w-sm space-y-3">
          <p className="text-lg font-semibold">畫面發生錯誤</p>
          <p className="text-sm text-slate-300">你的航線與標記還存在這台裝置。先重新載入試試；如果還是一樣，請先匯出紀錄。</p>
          <div className="flex justify-center gap-2">
            <button className={`${btn} bg-cyan-400 text-slate-900`} onClick={() => location.reload()}>
              重新載入
            </button>
            <button className={`${btn} bg-white/10`} onClick={this.rescue}>
              匯出紀錄
            </button>
          </div>
        </div>
      </div>
    );
  }
}
