interface Props {
  visible: boolean;
  pending: number;
  error?: string | null;
}

export function LoadingScreen({ visible, error }: Props) {
  return (
    <div
      className={`absolute inset-0 z-50 grid place-items-center bg-[#05070d] transition-opacity duration-700 ${
        visible || error ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
      aria-hidden={!visible && !error}
    >
      <div className="flex max-w-sm flex-col items-center gap-6 px-6 text-center">
        <div className="relative h-24 w-24">
          <div className="absolute inset-0 rounded-full bg-gradient-to-br from-cyan-400/40 via-blue-600/30 to-indigo-900/40 blur-xl" />
          <div className="absolute inset-2 rounded-full border border-cyan-300/30 bg-gradient-to-br from-sky-500 via-blue-700 to-slate-900 shadow-[inset_-12px_-10px_30px_rgba(0,0,0,0.7)]" />
          {!error && (
            <div
              className="absolute -inset-1 rounded-full border-2 border-transparent border-t-cyan-300"
              style={{ animation: 'spin-slow 1.2s linear infinite' }}
            />
          )}
        </div>
        <div>
          <h1 className="text-xl font-semibold tracking-wide text-white">Earth Explorer</h1>
          {error ? (
            <p className="mt-2 text-sm leading-relaxed text-red-300">{error}</p>
          ) : (
            <p className="mt-2 text-sm text-slate-400">
              正在載入地圖…
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
