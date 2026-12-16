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
        <div className="relative h-52 w-52">
          {/* 金屬地球：邊緣用放射狀遮罩淡進背景 */}
          <img
            src={`${import.meta.env.BASE_URL}loading-globe.jpg`}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            style={{
              animation: 'globe-float 4s ease-in-out infinite',
              maskImage: 'radial-gradient(circle at 50% 50%, #000 52%, transparent 71%)',
              WebkitMaskImage: 'radial-gradient(circle at 50% 50%, #000 52%, transparent 71%)',
            }}
          />
          {!error && (
            <div
              className="absolute inset-1 rounded-full border-2 border-transparent border-t-amber-200/70"
              style={{ animation: 'spin-slow 1.6s linear infinite' }}
            />
          )}
        </div>
        <div>
          <h1 className="text-xl font-semibold tracking-wide text-white">Earth Explorer</h1>
          {error ? (
            <p className="mt-2 text-sm leading-relaxed text-red-300">{error}</p>
          ) : (
            <p className="mt-2 text-sm text-slate-300">
              正在載入地圖…
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
