import { BookOpen, Download, ImagePlus, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Trip } from '../hooks/useFlights';
import type { AirlineDb } from '../lib/airlines';
import type { Airport } from '../lib/airports';
import { renderPassport } from '../lib/passport';

const NAME_KEY = 'earth-explorer.passport-name';

/**
 * 匯出飛行護照（英文版圖片）：選要算進去的旅行、輸入英文名字、可選頭像照片，產生 PNG 下載或分享。
 * 照片只在這次產生圖片時使用，不會存起來，也不會上傳。
 */
export function PassportDialog({
  trips,
  airports,
  airlines,
  onClose,
}: {
  trips: Trip[];
  airports: Map<string, Airport> | null;
  airlines: AirlineDb | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(trips.map((t) => t.id)));
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [preview, setPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // 開啟時把焦點移進對話框、Tab 只在對話框裡循環、Esc 關閉；關閉後焦點回到原來的按鈕
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const box = dialogRef.current;
    (box?.querySelector<HTMLElement>('input:not([type=file])') ?? box?.querySelector<HTMLElement>('button'))?.focus();
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !box) return;
      const items = [...box.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([type=file]), select, [tabindex]:not([tabindex="-1"])')];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', on);
    return () => {
      document.removeEventListener('keydown', on);
      prev?.focus?.();
    };
    // 只在開啟時執行一次（onClose 每次重繪都是新函式，不能放進依賴，否則打字時焦點會被搶走）
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* 略過 */
    }
  }, [name]);

  // 選項改變 0.4 秒後重畫預覽
  useEffect(() => {
    if (!airports) return;
    const chosen = trips.filter((t) => selected.has(t.id));
    if (!chosen.length) {
      setPreview(null);
      return;
    }
    let alive = true;
    const t = window.setTimeout(async () => {
      setBusy(true);
      setError('');
      try {
        const canvas = await renderPassport({ trips: chosen, airports, airlines, name, photo });
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
        if (!alive || !blob) return;
        setPreview((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(blob), blob };
        });
      } catch {
        if (alive) setError('護照圖片產生失敗，請檢查網路後再試一次');
      } finally {
        if (alive) setBusy(false);
      }
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [trips, selected, airports, airlines, name, photo]);

  // 關閉時釋放預覽圖
  const previewRef = useRef(preview);
  previewRef.current = preview;
  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current.url);
    },
    [],
  );

  const save = async () => {
    if (!preview) return;
    const file = new File([preview.blob], 'flight-passport.png', { type: 'image/png' });
    // 手機（觸控）：用分享選單，可以直接「儲存影像」到照片；電腦直接下載（Windows 的分享視窗不方便存檔）
    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    if (touch && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'My Flight Passport' });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = preview.url;
    a.download = 'flight-passport.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const pickPhoto = (file: File | undefined) => {
    if (!file) return;
    const img = new Image();
    img.onload = () => setPhoto(img);
    img.src = URL.createObjectURL(file);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3">
      <div
        className="glass flex max-h-full w-full max-w-[760px] flex-col overflow-y-auto rounded-2xl sm:overflow-hidden text-slate-100 sm:flex-row"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        ref={dialogRef}
        aria-label="匯出飛行護照"
      >
        <div className="flex flex-col gap-3 p-4 sm:min-h-0 sm:w-[300px] sm:shrink-0 sm:overflow-y-auto">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-indigo-300" />
            <span className="flex-1 text-sm font-semibold">匯出飛行護照（英文）</span>
            <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white/10" aria-label="關閉">
              <X className="h-4 w-4" />
            </button>
          </div>

          <label className="block text-xs text-slate-300">
            英文名字（印在護照下方）
            <input
              value={name}
              onChange={(e) => setName(e.target.value.replace(/[^A-Za-z\s-]/g, ''))}
              placeholder="DANIEL"
              autoCapitalize="characters"
              className="mt-1 w-full rounded-lg bg-white/10 px-2.5 py-2 text-sm text-slate-100 uppercase placeholder:text-slate-400 focus:ring-1 focus:ring-cyan-300/60 focus:outline-none"
            />
          </label>

          <div>
            <p className="text-xs text-slate-300">頭像（選填，只用在這張圖，不會儲存）</p>
            <div className="mt-1 flex gap-2">
              <button onClick={() => fileRef.current?.click()} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/10 py-1.5 text-xs hover:bg-white/20">
                <ImagePlus className="h-3.5 w-3.5" /> {photo ? '換照片' : '選照片'}
              </button>
              {photo && (
                <button onClick={() => setPhoto(null)} className="rounded-lg bg-white/10 px-3 text-xs hover:bg-white/20">
                  移除
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickPhoto(e.target.files?.[0])} />
          </div>

          <div>
            <p className="text-xs text-slate-300">要算進去的旅行</p>
            <div className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
              {trips.map((t) => (
                <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs hover:bg-white/5">
                  <input
                    type="checkbox"
                    checked={selected.has(t.id)}
                    onChange={(e) =>
                      setSelected((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.add(t.id);
                        else n.delete(t.id);
                        return n;
                      })
                    }
                    className="accent-cyan-400"
                  />
                  <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
                  <span className="truncate">{t.name}</span>
                  <span className="ml-auto shrink-0 text-slate-300">{t.legs.length} 段</span>
                </label>
              ))}
            </div>
          </div>

          {error && <p className="rounded-lg bg-red-500/15 px-2 py-1 text-xs text-red-200">{error}</p>}

          <button
            onClick={save}
            disabled={!preview || busy}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-cyan-400 py-2 text-sm font-semibold text-slate-900 hover:bg-cyan-300 disabled:opacity-40"
          >
            <Download className="h-4 w-4" /> 儲存圖片
          </button>
          <p className="text-xs leading-snug text-slate-300">
            圖片在這台裝置上產生，不會上傳。國旗圖片來自 flagcdn.com（只會送出國家代碼）。沒填飛行時間的航段用距離估計，數字前會標「≈」。
          </p>
        </div>

        <div className="relative flex min-h-[300px] shrink-0 items-center justify-center bg-black/30 p-3 sm:flex-1 sm:shrink">
          {preview ? (
            <img src={preview.url} alt="飛行護照預覽" className={`max-h-[70vh] w-auto rounded-lg shadow-2xl transition ${busy ? 'opacity-60' : ''}`} />
          ) : (
            <p className="text-xs text-slate-300">{selected.size ? '產生預覽中…' : '請至少選一趟旅行'}</p>
          )}
          {busy && <Loader2 className="absolute h-6 w-6 animate-spin text-cyan-300" />}
        </div>
      </div>
    </div>,
    document.body,
  );
}
