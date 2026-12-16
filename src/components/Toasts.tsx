import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { Toast } from '../hooks/useToasts';

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none absolute top-[7rem] right-[4.25rem] left-3 z-40 flex flex-col gap-2 sm:top-4 sm:right-auto sm:left-1/2 sm:w-[420px] sm:-translate-x-1/2">
      {toasts.map((t) => {
        const Icon = t.tone === 'error' ? AlertTriangle : t.tone === 'success' ? CheckCircle2 : Info;
        const color = t.tone === 'error' ? 'text-amber-300' : t.tone === 'success' ? 'text-emerald-300' : 'text-cyan-300';
        return (
          <div key={t.id} role="status" className="glass pointer-events-auto flex items-start gap-3 rounded-xl px-4 py-3 text-sm">
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} />
            <span className="flex-1 text-slate-100">{t.message}</span>
            {t.action && (
              <button
                onClick={() => {
                  t.action!.run();
                  onDismiss(t.id);
                }}
                className="shrink-0 rounded-md bg-white/15 px-2 py-0.5 text-xs font-semibold text-cyan-200 hover:bg-white/25"
              >
                {t.action.label}
              </button>
            )}
            <button onClick={() => onDismiss(t.id)} className="text-slate-300 hover:text-white" aria-label="關閉">
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
