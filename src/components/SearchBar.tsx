import { Loader2, MapPin, Search, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { GeocodeError, isAbort, searchPlaces, type GeoResult } from '../lib/geocode';

interface Props {
  onSelect: (r: GeoResult) => void;
  online: boolean;
}

/**
 * 左上角搜尋欄：按 Enter 查詢 → 自動飛往第一筆，其他結果列在下拉清單。
 * 也接受直接輸入座標，例如「25.0330, 121.5654」。
 */
export function SearchBar({ onSelect, online }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    // 按下搜尋就收起手機鍵盤，讓地圖與結果完整露出
    inputRef.current?.blur();
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    setOpen(true);
    try {
      const list = await searchPlaces(q, ctrl.signal);
      setResults(list);
      if (list.length === 0) {
        setError(`找不到「${q}」`);
      } else {
        setActiveId(list[0].id);
        onSelect(list[0]);
        // 自動飛往第一筆後收起清單；點搜尋欄可再展開其他結果
        setOpen(false);
      }
    } catch (err) {
      if (isAbort(err)) return;
      setResults([]);
      setError(err instanceof GeocodeError ? err.message : '搜尋失敗，請稍後再試');
    } finally {
      if (abortRef.current === ctrl) setLoading(false);
    }
  };

  const clear = () => {
    abortRef.current?.abort();
    setQuery('');
    setResults([]);
    setError(null);
    setOpen(false);
    setLoading(false);
  };

  return (
    <div ref={boxRef} className="absolute top-3 left-3 z-30 w-[calc(100vw-5.5rem)] max-w-[420px] sm:top-4 sm:left-4">
      <form onSubmit={submit} className="glass flex items-center gap-2 rounded-2xl px-3 py-2.5" role="search">
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => (results.length || error) && setOpen(true)}
          onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
          placeholder={online ? '搜尋國家、城市、景點或座標…' : '離線中：只能輸入座標'}
          className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-slate-400 focus:outline-none"
          aria-label="搜尋地點"
          enterKeyHint="search"
        />
        {loading ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-300" />
        ) : (
          results.length > 1 &&
          !open && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="shrink-0 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/20"
            >
              {results.length} 筆結果
            </button>
          )
        )}
        {!loading && query && (
            <button type="button" onClick={clear} className="text-slate-400 hover:text-white" aria-label="清除">
              <X className="h-4 w-4" />
            </button>
        )}
      </form>

      {open && (error || results.length > 0) && (
        <div className="glass mt-2 max-h-[50vh] overflow-y-auto rounded-2xl p-1.5">
          {error && <p className="px-3 py-2 text-sm text-amber-300">{error}</p>}
          {results.map((r) => (
            <button
              key={r.id}
              onClick={() => {
                inputRef.current?.blur();
                setActiveId(r.id);
                onSelect(r);
                setOpen(false);
              }}
              className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-white/10 ${
                r.id === activeId ? 'bg-white/5' : ''
              }`}
            >
              <MapPin className={`mt-0.5 h-4 w-4 shrink-0 ${r.id === activeId ? 'text-cyan-300' : 'text-slate-400'}`} />
              <span className="min-w-0">
                <span className="block truncate text-sm text-white">{r.name}</span>
                <span className="block truncate text-xs text-slate-400">{r.detail}</span>
              </span>
            </button>
          ))}
          <p className="px-3 pt-1 pb-0.5 text-[10px] text-slate-500">搜尋：OpenStreetMap Nominatim / Photon</p>
        </div>
      )}
    </div>
  );
}
